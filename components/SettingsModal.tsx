import React, { useState, useEffect, useRef } from 'react';
import { X, Save, Bot, Key, Globe, Sparkles, PauseCircle, Wrench, Box, Copy, Check, LayoutTemplate, Info, Download, Sidebar, Keyboard, MousePointerClick, AlertTriangle, Package, Zap, Menu, Upload } from 'lucide-react';
import { AIConfig, LinkItem, Category, SiteSettings, CategoryLockPublicConfig } from '../types';
import type { ThemeMode, ThemePreset, ThemeBackground } from '../types';
import { generateLinkDescription } from '../services/geminiService';
import { THEME_PRESETS } from '../services/themePresets';
import { defaultTheme, normalizeSiteSettings } from '../services/siteSettings';
import JSZip from 'jszip';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: AIConfig;
  siteSettings: SiteSettings;
  onSave: (config: AIConfig, siteSettings: SiteSettings) => void;
  onSiteSettingsPreview?: (siteSettings: SiteSettings) => void;
  links: LinkItem[];
  categories: Category[];
  onUpdateLinks: (links: LinkItem[]) => void;
  authToken: string | null;
  categoryLockConfig: CategoryLockPublicConfig;
  onCategoryLockConfigChange: (config: CategoryLockPublicConfig) => void;
}


const SettingsModal: React.FC<SettingsModalProps> = ({ 
    isOpen, onClose, config, siteSettings, onSave, onSiteSettingsPreview, links, categories, onUpdateLinks, authToken, categoryLockConfig, onCategoryLockConfigChange
}) => {
  const [activeTab, setActiveTab] = useState<'site' | 'ai' | 'tools'>('site');
  const [localConfig, setLocalConfig] = useState<AIConfig>(config);
  
  const [localSiteSettings, setLocalSiteSettings] = useState<SiteSettings>(() => normalizeSiteSettings(siteSettings));
  
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const shouldStopRef = useRef(false);

  const [password, setPassword] = useState('');
  const [domain, setDomain] = useState('');
  const [browserType, setBrowserType] = useState<'chrome' | 'firefox'>('chrome');
  const [isZipping, setIsZipping] = useState(false);
  const [localCategoryLockEnabled, setLocalCategoryLockEnabled] = useState(categoryLockConfig.enabled);
  const [categoryLockPassword, setCategoryLockPassword] = useState('');
  const faviconUploadRef = useRef<HTMLInputElement>(null);
  const bgLightUploadRef = useRef<HTMLInputElement>(null);
  const bgDarkUploadRef = useRef<HTMLInputElement>(null);
  const openedSiteSettingsRef = useRef<SiteSettings | null>(null);
  
  const [copiedStates, setCopiedStates] = useState<{[key: string]: boolean}>({});

  useEffect(() => {
    if (!isOpen) {
      openedSiteSettingsRef.current = null;
      return;
    }

    setLocalConfig(config);
    openedSiteSettingsRef.current = siteSettings;
    setLocalSiteSettings(normalizeSiteSettings(siteSettings));
    setIsProcessing(false);
    setIsZipping(false);
    setLocalCategoryLockEnabled(categoryLockConfig.enabled);
    setCategoryLockPassword('');
    setProgress({ current: 0, total: 0 });
    shouldStopRef.current = false;
    setDomain(window.location.origin);
    const storedToken = localStorage.getItem('cloudnav_auth_token');
    if (storedToken) setPassword(storedToken);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setLocalConfig(config);
  }, [config, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setLocalCategoryLockEnabled(categoryLockConfig.enabled);
  }, [categoryLockConfig.enabled, isOpen]);

  const handleChange = (key: keyof AIConfig, value: string) => {
    setLocalConfig(prev => ({ ...prev, [key]: value }));
  };

  const handleSiteChange = async (key: keyof SiteSettings, value: any) => {
    setLocalSiteSettings(prev => {
        const next = { ...prev, [key]: value };
        if (key === 'favicon' && value !== prev.favicon) delete next.faviconThumbnail;
        
        // 如果是身份验证过期天数修改，立即保存到 KV 空间
        if (key === 'passwordExpiryDays' && authToken) {
            saveWebsiteConfigToKV(next);
        }
        
        return next;
    });
  };

  const previewSiteSettings = (next: SiteSettings) => {
    onSiteSettingsPreview?.(next);
  };

  const handleThemeChange = (patch: Partial<NonNullable<typeof localSiteSettings.theme>>) => {
    setLocalSiteSettings(prev => {
      const cur = prev.theme ?? defaultTheme();
      const nextTheme = { ...cur, ...patch };
      if (patch.preset === 'miku' && cur.preset !== 'miku') {
        nextTheme.mode = 'dark';
      }
      const nextSettings = { ...prev, theme: nextTheme };
      previewSiteSettings(nextSettings);
      return nextSettings;
    });
  };

  const handleBgChange = (patch: Partial<ThemeBackground>) => {
    setLocalSiteSettings(prev => {
      const t = prev.theme ?? defaultTheme();
      const nextSettings = {
        ...prev,
        theme: { ...t, background: { ...(t.background ?? {}), ...patch } as ThemeBackground }
      };
      previewSiteSettings(nextSettings);
      return nextSettings;
    });
  };

  const onPickBgFile = (file: File, mode: 'light' | 'dark') => {
    if (file.size > 1024 * 1024) {
      alert('图片需小于 1 MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      handleBgChange(mode === 'dark'
        ? { urlDark: String(reader.result), enabled: true }
        : { urlLight: String(reader.result), enabled: true }
      );
    };
    reader.readAsDataURL(file);
  };

  const handleBgFileInput = (mode: 'light' | 'dark') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onPickBgFile(file, mode);
    e.target.value = '';
  };

  const clearBgSlot = (mode: 'light' | 'dark') => {
    handleBgChange(mode === 'dark' ? { urlDark: '' } : { urlLight: '' });
  };

  const handleClose = () => {
    if (openedSiteSettingsRef.current) {
      onSiteSettingsPreview?.(openedSiteSettingsRef.current);
      openedSiteSettingsRef.current = null;
    }
    onClose();
  };

  // 保存网站配置到 KV 空间
  const saveWebsiteConfigToKV = async (siteSettings: SiteSettings) => {
    try {
        const authIssuedAt = localStorage.getItem('lastLoginTime');
        const response = await fetch('/api/storage', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-auth-password': authToken || '',
                ...(authIssuedAt ? { 'x-auth-issued-at': authIssuedAt } : {})
            },
            body: JSON.stringify({
                saveConfig: 'website',
                config: siteSettings
            })
        });
        
        if (!response.ok) {
            console.error('Failed to save website config to KV:', response.statusText);
        }
    } catch (error) {
        console.error('Error saving website config to KV:', error);
    }
  };

  const saveCategoryLockConfigToKV = async () => {
    if (!authToken) return true;

    try {
        const authIssuedAt = localStorage.getItem('lastLoginTime');
        const response = await fetch('/api/storage', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-auth-password': authToken || '',
                ...(authIssuedAt ? { 'x-auth-issued-at': authIssuedAt } : {})
            },
            body: JSON.stringify({
                saveConfig: 'categoryLock',
                config: {
                    enabled: localCategoryLockEnabled,
                    ...(categoryLockPassword.trim() ? { password: categoryLockPassword.trim() } : {})
                }
            })
        });

        if (response.ok) {
            const data = await response.json();
            onCategoryLockConfigChange({ enabled: !!data.enabled, hasPassword: !!data.hasPassword });
            setCategoryLockPassword('');
            return true;
        } else {
            console.error('Failed to save category lock config to KV:', response.statusText);
            return false;
        }
    } catch (error) {
        console.error('Error saving category lock config to KV:', error);
        return false;
    }
  };

  const handleSave = async () => {
    let nextSiteSettings = localSiteSettings;
    if (nextSiteSettings.favicon && !nextSiteSettings.faviconThumbnail) {
      const thumbnail = await generateIconCanvas(64);
      if (thumbnail) nextSiteSettings = { ...nextSiteSettings, faviconThumbnail: thumbnail.toDataURL('image/png') };
    }
    openedSiteSettingsRef.current = null;
    onSave(localConfig, nextSiteSettings);
    await saveCategoryLockConfigToKV();
    onClose();
  };

  const handleBulkGenerate = async () => {
    if (!localConfig.apiKey) {
        alert("请先配置并保存 API Key");
        return;
    }

    const missingLinks = links.filter(l => !l.description);
    if (missingLinks.length === 0) {
        alert("所有链接都已有描述！");
        return;
    }

    if (!confirm(`发现 ${missingLinks.length} 个链接缺少描述，确定要使用 AI 自动生成吗？这可能需要一些时间。`)) return;

    setIsProcessing(true);
    shouldStopRef.current = false;
    setProgress({ current: 0, total: missingLinks.length });
    
    let currentLinks = [...links];

    for (let i = 0; i < missingLinks.length; i++) {
        if (shouldStopRef.current) break;

        const link = missingLinks[i];
        try {
            const desc = await generateLinkDescription(link.title, link.url, localConfig);
            currentLinks = currentLinks.map(l => l.id === link.id ? { ...l, description: desc } : l);
            onUpdateLinks(currentLinks);
            setProgress({ current: i + 1, total: missingLinks.length });
        } catch (e) {
            console.error(`Failed to generate for ${link.title}`, e);
        }
    }

    setIsProcessing(false);
  };

  const handleCopy = (text: string, key: string) => {
      navigator.clipboard.writeText(text);
      setCopiedStates(prev => ({ ...prev, [key]: true }));
      setTimeout(() => {
          setCopiedStates(prev => ({ ...prev, [key]: false }));
      }, 2000);
  };

  const handleLocalFaviconUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      if (!file.type.startsWith('image/')) {
          alert('请上传图片文件');
          e.target.value = '';
          return;
      }

      const reader = new FileReader();
      reader.onload = () => {
          if (typeof reader.result === 'string') {
              handleSiteChange('favicon', reader.result);
          }
      };
      reader.readAsDataURL(file);
      e.target.value = '';
  };

  const handleDownloadFile = (filename: string, content: string) => {
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
  };

  const normalizeExtensionApiBase = (value: string) => {
      const trimmed = value.trim() || window.location.origin;
      const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      try {
          return new URL(withProtocol).origin;
      } catch {
          return window.location.origin;
      }
  };

  const extensionApiBase = normalizeExtensionApiBase(domain || window.location.origin);
  const extensionHostPermission = `${extensionApiBase}/*`;
  const extensionConfigJson = JSON.stringify({
      apiBase: extensionApiBase,
      password,
      authTimestamp: localStorage.getItem('lastLoginTime') || '',
      siteName: localSiteSettings.navTitle || 'MikuLab-Nav'
  }, null, 2);

  const getManifestJson = () => {
    const navName = localSiteSettings.navTitle || "CloudNav";
    const json: any = {
        manifest_version: 3,
        name: navName + " Pro",
        version: "7.6",
        minimum_chrome_version: "116",
        description: `${navName} - Side panel and popup bookmark assistant`,
        permissions: ["activeTab", "scripting", "sidePanel", "storage", "favicon", "contextMenus", "notifications", "tabs"],
        background: {
            service_worker: "background.js"
        },
        action: {
            default_title: `Open ${navName} popup`
        },
        options_page: "options.html",
        side_panel: {
            default_path: "sidebar.html"
        },
        icons: {
            "128": "icon.png"
        },
        host_permissions: [extensionHostPermission],
        commands: {
          "_execute_action": {
            "suggested_key": {
              "default": "Ctrl+Shift+E",
              "mac": "Command+Shift+E"
            },
            "description": `Open ${navName} popup`
          },
          "open_sidepanel": {
            "suggested_key": {
              "default": "Alt+Shift+E",
              "mac": "Option+Shift+E"
            },
            "description": `Open ${navName} side panel`
          }
        }
    };
    json.action.default_popup = "popup.html";
    
    if (browserType === 'firefox') {
        json.browser_specific_settings = {
            gecko: {
                id: "cloudnav@example.com",
                strict_min_version: "109.0"
            }
        };
    }
    
    return JSON.stringify(json, null, 2);
  };

const extBackgroundJs = `// background.js - ${localSiteSettings.navTitle || 'MikuLab-Nav'} Assistant v7.6
const CONFIG = ${extensionConfigJson};
const MODE_KEY = 'cloudnav_ui_mode';
const LANGUAGE_KEY = 'cloudnav_extension_language';
const POPUP_PATH = 'popup.html';

let linkCache = [];
let categoryCache = [];
let currentLanguage = 'en';

const I18N = {
    en: {
        saveTo: 'Save to',
        alreadyExists: 'Already exists - Save to',
        defaultCategory: 'MikuLab',
        saveFailed: 'Save failed',
        passwordMissing: 'Password is not configured. Regenerate the extension after signing in on the site.',
        saveSuccess: 'Saved',
        savedTo: 'Saved to',
        serverError: 'Server error',
        networkError: 'Network request failed'
    },
    zh: {
        saveTo: '保存到',
        alreadyExists: '已存在 - 保存到',
        defaultCategory: 'MikuLab',
        saveFailed: '保存失败',
        passwordMissing: '未配置密码，请先在网站登录后重新生成扩展。',
        saveSuccess: '保存成功',
        savedTo: '已保存到',
        serverError: '服务器错误',
        networkError: '网络请求错误'
    }
};

function t(key) {
    return (I18N[currentLanguage] && I18N[currentLanguage][key]) || I18N.en[key] || key;
}

async function loadLanguage() {
    const data = await chrome.storage.local.get(LANGUAGE_KEY);
    currentLanguage = data[LANGUAGE_KEY] === 'zh' ? 'zh' : 'en';
    return currentLanguage;
}

function getCategoryName(category) {
    if (!category) return t('defaultCategory');
    return currentLanguage === 'zh' ? (category.nameZh || category.name) : (category.nameEn || category.name);
}

async function getUiMode() {
    const data = await chrome.storage.local.get(MODE_KEY);
    return data[MODE_KEY] === 'sidepanel' ? 'sidepanel' : 'popup';
}

async function setUiMode(mode) {
    await chrome.storage.local.set({ [MODE_KEY]: mode });
    await chrome.action.setPopup({ popup: mode === 'popup' ? POPUP_PATH : '' });
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: mode === 'sidepanel' }).catch(() => {});
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  setUiMode('popup').catch(() => {});
  chrome.storage.local.get(LANGUAGE_KEY)
    .then((data) => data[LANGUAGE_KEY] ? null : chrome.storage.local.set({ [LANGUAGE_KEY]: 'en' }))
    .then(() => refreshCache())
    .then(buildMenus);
});

chrome.runtime.onStartup?.addListener(() => {
    getUiMode().then((mode) => setUiMode(mode)).catch(() => {});
});

chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.cloudnav_data) {
        refreshCache().then(buildMenus);
    }
    if (area === 'local' && changes[LANGUAGE_KEY]) {
        loadLanguage().then(buildMenus).catch(() => {});
    }
    if (area === 'local' && changes[MODE_KEY]) {
        setUiMode(changes[MODE_KEY].newValue === 'sidepanel' ? 'sidepanel' : 'popup').catch(() => {});
    }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'switch-to-sidepanel' || message?.type === 'switch-to-popup') {
        const mode = message.type === 'switch-to-sidepanel' ? 'sidepanel' : 'popup';
        setUiMode(mode).then(() => {
            sendResponse({ ok: true });
        }).catch((error) => {
            console.error('Failed to switch extension mode', error);
            sendResponse({ ok: false });
        });
        return true;
    }
    return false;
});

async function refreshCache() {
    const data = await chrome.storage.local.get('cloudnav_data');
    if (data && data.cloudnav_data) {
        linkCache = data.cloudnav_data.links || [];
        categoryCache = data.cloudnav_data.categories || [];
    }
    return;
}

const windowPorts = {};

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'cloudnav_sidebar') return;
  port.onMessage.addListener((msg) => {
    if (msg.type === 'init' && msg.windowId) {
      windowPorts[msg.windowId] = port;
      port.onDisconnect.addListener(() => {
        if (windowPorts[msg.windowId] === port) {
          delete windowPorts[msg.windowId];
        }
      });
    }
  });
});

chrome.commands.onCommand.addListener(async (command) => {
    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab?.windowId) return;
        if (command === 'open_sidepanel') {
            await setUiMode('sidepanel');
            await chrome.sidePanel.open({ windowId: tab.windowId });
            return;
        }
        if (command === '_execute_action') {
            await setUiMode('popup');
            await chrome.action.openPopup();
        }
    } catch (e) {
        console.error('Failed to handle command', e);
    }
});

async function buildMenus() {
    await loadLanguage();
    chrome.contextMenus.removeAll(() => {
        chrome.contextMenus.create({
            id: "cloudnav_root",
            title: \`⚡ \${t('saveTo')} \${CONFIG.siteName}\`,
            contexts: ["page", "link", "action"]
        });

        if (categoryCache.length > 0) {
            categoryCache.forEach(cat => {
                chrome.contextMenus.create({
                    id: \`save_to_\${cat.id}\`,
                    parentId: "cloudnav_root",
                    title: getCategoryName(cat),
                    contexts: ["page", "link", "action"]
                });
            });
        } else {
            chrome.contextMenus.create({
                id: "save_to_common",
                parentId: "cloudnav_root",
                title: t('defaultCategory'),
                contexts: ["page", "link", "action"]
            });
        }
    });
}

function updateMenuTitle(url) {
    if (!url) return;
    const cleanUrl = url.replace(/\\/$/, '').toLowerCase();
    const exists = linkCache.some(l => l.url && l.url.replace(/\\/$/, '').toLowerCase() === cleanUrl);
    const newTitle = exists ? \`⚠️ \${t('alreadyExists')} \${CONFIG.siteName}\` : \`⚡ \${t('saveTo')} \${CONFIG.siteName}\`;
    chrome.contextMenus.update("cloudnav_root", { title: newTitle }, () => {
        if (chrome.runtime.lastError) { }
    });
}

chrome.tabs.onActivated.addListener(async (activeInfo) => {
   try {
       const tab = await chrome.tabs.get(activeInfo.tabId);
       if (tab && tab.url) updateMenuTitle(tab.url);
   } catch(e){}
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
   if (changeInfo.status === 'complete' && tab.active && tab.url) {
       updateMenuTitle(tab.url);
   }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    if (String(info.menuItemId).startsWith("save_to_")) {
        const catId = String(info.menuItemId).replace("save_to_", "");
        const title = tab.title;
        const url = info.linkUrl || tab.url;
        const cleanUrl = url.replace(/\\/$/, '').toLowerCase();
        const exists = linkCache.some(l => l.url.replace(/\\/$/, '').toLowerCase() === cleanUrl);
        saveLink(title, url, catId);
    }
});

async function saveLink(title, url, categoryId, icon = '') {
    if (!CONFIG.password) {
        notify(t('saveFailed'), t('passwordMissing'));
        return;
    }

    if (!icon) {
        try {
            const u = new URL(url);
            icon = \`https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=\${encodeURIComponent(u.origin)}&size=128\`;
        } catch(e){}
    }

    try {
        const domain = new URL(url).hostname;
        const iconRes = await fetch(\`\${CONFIG.apiBase}/api/storage\`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-auth-password': CONFIG.password,
                ...(CONFIG.authTimestamp ? { 'x-auth-issued-at': CONFIG.authTimestamp } : {})
            },
            body: JSON.stringify({
                saveConfig: 'favicon',
                domain,
                icon
            })
        });

        if (iconRes.ok) {
            const iconData = await iconRes.json();
            icon = iconData.icon || icon;
        }
    } catch (e) {}

    try {
        const res = await fetch(\`\${CONFIG.apiBase}/api/link\`, {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json',
                'x-auth-password': CONFIG.password,
                ...(CONFIG.authTimestamp ? { 'x-auth-issued-at': CONFIG.authTimestamp } : {})
            },
            body: JSON.stringify({
                title: title || 'Untitled',
                url: url,
                categoryId: categoryId,
                icon: icon
            })
        });

        if (res.ok) {
            notify(t('saveSuccess'), \`\${t('savedTo')} \${CONFIG.siteName}\`);
            chrome.runtime.sendMessage({ type: 'refresh' }).catch(() => {});
            const newLink = { id: Date.now().toString(), title, url, categoryId, icon };
            linkCache.unshift(newLink);
            updateMenuTitle(url);
        } else {
            notify(t('saveFailed'), \`\${t('serverError')}: \${res.status}\`);
        }
    } catch (e) {
        notify(t('saveFailed'), t('networkError'));
    }
}

function notify(title, message) {
    chrome.notifications.create({
        type: 'basic',
        iconUrl: 'icon.png',
        title: title,
        message: message,
        priority: 1
    });
}
`;

const extSidebarHtml = `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <style>
        :root {
            --bg: #ffffff;
            --text: #1e293b;
            --border: #e2e8f0;
            --hover: #f1f5f9;
            --accent: #3b82f6;
            --muted: #64748b;
        }
        @media (prefers-color-scheme: dark) {
            :root {
                --bg: #0f172a;
                --text: #f1f5f9;
                --border: #334155;
                --hover: #1e293b;
                --accent: #60a5fa;
                --muted: #94a3b8;
            }
        }
        html, body { width: 100%; min-width: 0; max-width: 100%; overflow-x: hidden; }
        * { box-sizing: border-box; min-width: 0; }
        body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); padding-bottom: 20px; }
        body.theme-sync {
            --accent: #39C5BB;
        }
        body.theme-sync.dark {
            --accent: #39C5BB;
        }
        
        .header { position: sticky; top: 0; padding: 10px 12px; background: var(--bg); border-bottom: 1px solid var(--border); z-index: 10; display: flex; gap: 8px; min-width: 0; }
        .search-input { flex: 1; min-width: 0; width: 0; padding: 6px 10px; border-radius: 6px; border: 1px solid var(--border); background: var(--hover); color: var(--text); outline: none; font-size: 13px; }
        .search-input:focus { border-color: var(--accent); }
        
        .refresh-btn { width: 30px; display: flex; align-items: center; justify-content: center; border: 1px solid var(--border); background: var(--hover); border-radius: 6px; color: var(--muted); cursor: pointer; transition: all 0.2s; }
        .refresh-btn:hover { color: var(--accent); border-color: var(--accent); }
        .refresh-btn:active { transform: scale(0.95); }
        .rotating { animation: spin 1s linear infinite; }
        @keyframes spin { 100% { transform: rotate(360deg); } }

        .content { padding: 4px; min-width: 0; }
        .cat-group { margin-bottom: 2px; }
        .cat-header { 
            padding: 8px 10px; font-size: 13px; font-weight: 600; color: var(--text); 
            cursor: pointer; display: flex; items-center; gap: 8px; border-radius: 6px;
            user-select: none; transition: background 0.1s;
        }
        .cat-header span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .cat-header:hover { background: var(--hover); }
        .cat-arrow { width: 14px; height: 14px; color: var(--muted); transition: transform 0.2s; }
        .cat-header.active .cat-arrow { transform: rotate(90deg); color: var(--accent); }
        
        .cat-links { display: none; padding-left: 8px; margin-bottom: 8px; }
        .cat-header.active + .cat-links { display: block; }
        
        .link-item { display: flex; items-center; gap: 8px; padding: 6px 8px; border-radius: 6px; text-decoration: none; color: var(--text); transition: background 0.1s; border-left: 2px solid transparent; }
        .link-item:hover { background: var(--hover); border-left-color: var(--accent); }
        .link-icon { width: 16px; height: 16px; flex-shrink: 0; display: flex; items-center; justify-content: center; overflow: hidden; }
        .link-icon img { width: 100%; height: 100%; object-fit: contain; }
        .link-info { min-width: 0; flex: 1; }
        .link-title { font-size: 13px; font-weight: 400; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.2; }
        
        .empty { text-align: center; padding: 20px; color: var(--muted); font-size: 12px; }
        .loading { display: flex; justify-content: center; padding: 40px; color: var(--accent); font-size: 12px; }
    </style>
</head>
<body>
    <div class="header">
        <input type="text" id="search" class="search-input" placeholder="Search..." autocomplete="off">
        <button id="switchPopup" class="refresh-btn" title="Switch to popup">
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 4v16"/></svg>
        </button>
        <button id="refresh" class="refresh-btn" title="Sync latest data">
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>
        </button>
    </div>
    <div id="content" class="content">
        <div class="loading">Initializing...</div>
    </div>
    <script src="sidebar.js"></script>
</body>
</html>`;

const extThemeSyncJs = `const THEME_SYNC_KEY = 'cloudnav_extension_theme_sync_with_homepage';
let homepageThemeRequest;

async function syncHomepageTheme(enabled) {
    homepageThemeRequest?.abort();
    if (enabled === false || !CONFIG.apiBase) {
        document.body.classList.remove('theme-sync', 'dark');
        return;
    }

    const request = new AbortController();
    homepageThemeRequest = request;
    try {
        const res = await fetch(CONFIG.apiBase + '/api/storage?getConfig=theme', { signal: request.signal });
        if (!res.ok) return;
        const { mode } = await res.json();
        if (request.signal.aborted || !['light', 'dark', 'system'].includes(mode)) return;
        const isDark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
        document.body.classList.toggle('dark', isDark);
        document.body.classList.add('theme-sync');
    } catch (_) {}
}`;

const extSiteIconJs = `const SITE_ICON_CACHE_KEY = 'cloudnav_site_icon';
const SITE_ICON_URL = /^https?:/i.test(CONFIG.apiBase) ? new URL('/api/storage?getConfig=siteIcon', CONFIG.apiBase).href : '';
let localSiteIcon;
let siteIconSyncing = false;

function isSiteIconLink(link) {
    return !!SITE_ICON_URL && link.icon === SITE_ICON_URL;
}

function siteIconSrc() {
    return localSiteIcon?.dataUrl || chrome.runtime.getURL('icon.png');
}

function useSiteIcon(entry) {
    if (entry?.url !== SITE_ICON_URL || !entry?.dataUrl?.startsWith('data:image/png;base64,')) return;
    localSiteIcon = entry;
    document.querySelectorAll('img[data-site-icon]').forEach(img => { img.src = entry.dataUrl; });
}

async function loadSiteIcon() {
    if (!SITE_ICON_URL) return;
    try {
        const stored = await chrome.storage.local.get(SITE_ICON_CACHE_KEY);
        useSiteIcon(stored[SITE_ICON_CACHE_KEY]);
        if (localSiteIcon) return;

        const seed = await fetch(chrome.runtime.getURL('site-icon.json'));
        if (seed.ok) useSiteIcon(await seed.json());
        if (localSiteIcon) {
            chrome.storage.local.set({ [SITE_ICON_CACHE_KEY]: localSiteIcon }).catch(() => {});
        }
    } catch (_) {}
}

async function syncSiteIcon(links) {
    if (siteIconSyncing || !links.some(isSiteIconLink)) return;
    siteIconSyncing = true;
    try {
        const headers = localSiteIcon?.etag ? { 'If-None-Match': localSiteIcon.etag } : {};
        const response = await fetch(SITE_ICON_URL, { headers, cache: 'no-cache', signal: AbortSignal.timeout(5000) });
        if (response.status === 304 || !response.ok) return;
        const etag = response.headers.get('ETag');
        if (!etag || etag === localSiteIcon?.etag || response.headers.get('Content-Type')?.split(';')[0] !== 'image/png') return;
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length < 24 || bytes.length > 32768) return;
        const dimensions = new DataView(bytes.buffer, 16, 8);
        if (dimensions.getUint32(0) !== 64 || dimensions.getUint32(4) !== 64) return;
        const dataUrl = 'data:image/png;base64,' + btoa(String.fromCharCode(...bytes));
        const entry = { url: SITE_ICON_URL, etag, dataUrl };
        useSiteIcon(entry);
        await chrome.storage.local.set({ [SITE_ICON_CACHE_KEY]: entry });
    } catch (_) {
        // A failed refresh leaves the local icon available offline.
    } finally {
        siteIconSyncing = false;
    }
}`;

const extSidebarJs = `const CONFIG = ${extensionConfigJson};
const CACHE_KEY = 'cloudnav_data';
const LANGUAGE_KEY = 'cloudnav_extension_language';
const OPEN_LINKS_IN_NEW_TAB_KEY = 'cloudnav_extension_open_links_in_new_tab';
${extThemeSyncJs}
${extSiteIconJs}

let currentLanguage = 'en';
let openLinksInNewTab = false;

const I18N = {
    en: {
        searchPlaceholder: 'Search...',
        switchPopup: 'Switch to popup',
        refresh: 'Sync latest data',
        missingApiBase: 'Site address is not configured. Regenerate the extension.',
        invalidApiBase: 'Invalid site address. Use a full address such as https://nav.mikulab.com.',
        missingPassword: 'Password is missing. Regenerate the extension after signing in on the site.',
        unauthorized: 'HTTP 401 Unauthorized',
        unauthorizedHint: 'Check whether the password is correct, or sign in on the site and regenerate the extension.',
        requestFailed: 'Request failed',
        noResults: 'No results',
        empty: 'No data yet',
        syncing: 'Syncing data...',
        loadFailed: 'Load failed',
        refreshHint: 'Click refresh in the top-right corner.'
    },
    zh: {
        searchPlaceholder: '搜索...',
        switchPopup: '切到小窗',
        refresh: '同步最新数据',
        missingApiBase: '未配置站点地址，请重新生成扩展。',
        invalidApiBase: '站点地址格式无效，请使用 https://nav.mikulab.com 这类完整地址。',
        missingPassword: '未写入访问密码，请先登录网页后重新生成扩展。',
        unauthorized: 'HTTP 401 未授权',
        unauthorizedHint: '请确认密码是否正确，或重新登录网页后重新生成扩展。',
        requestFailed: '请求失败',
        noResults: '无搜索结果',
        empty: '暂无数据',
        syncing: '同步数据中...',
        loadFailed: '加载失败',
        refreshHint: '请点击右上角刷新'
    }
};

function t(key) {
    return (I18N[currentLanguage] && I18N[currentLanguage][key]) || I18N.en[key] || key;
}

async function loadLanguage() {
    const data = await chrome.storage.local.get(LANGUAGE_KEY);
    currentLanguage = data[LANGUAGE_KEY] === 'zh' ? 'zh' : 'en';
    return currentLanguage;
}

async function loadLinkOpenMode() {
    const data = await chrome.storage.local.get(OPEN_LINKS_IN_NEW_TAB_KEY);
    openLinksInNewTab = Boolean(data[OPEN_LINKS_IN_NEW_TAB_KEY]);
    return openLinksInNewTab;
}

async function openLink(url) {
    if (openLinksInNewTab) {
        await chrome.tabs.create({ url, active: true });
        return;
    }

    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tab = tabs[0];

    if (tab?.id != null) {
        await chrome.tabs.update(tab.id, { url, active: true });
        if (tab.windowId != null) {
            await chrome.windows.update(tab.windowId, { focused: true });
        }
        return;
    }

    await chrome.tabs.create({ url, active: true });
}

function getCategoryName(category) {
    if (!category) return '';
    return currentLanguage === 'zh' ? (category.nameZh || category.name) : (category.nameEn || category.name);
}

let port = null;
try {
    port = chrome.runtime.connect({ name: 'cloudnav_sidebar' });
    chrome.windows.getCurrent((win) => {
        if (win && port) {
            port.postMessage({ type: 'init', windowId: win.id });
        }
    });

    port.onMessage.addListener((msg) => {
        if (msg.action === 'close_panel') {
            window.close();
        }
    });
} catch(e) {
    console.error('Connection failed', e);
}

document.addEventListener('DOMContentLoaded', async () => {
    const [, , themeSettings] = await Promise.all([
        loadLanguage(), loadLinkOpenMode(), chrome.storage.local.get(THEME_SYNC_KEY), loadSiteIcon()
    ]);
    const container = document.getElementById('content');
    const searchInput = document.getElementById('search');
    const refreshBtn = document.getElementById('refresh');
    const switchPopupBtn = document.getElementById('switchPopup');
    searchInput.placeholder = t('searchPlaceholder');
    refreshBtn.title = t('refresh');
    if (switchPopupBtn) switchPopupBtn.title = t('switchPopup');
    
    let allLinks = [];
    let allCategories = [];
    let expandedCats = new Set(); 

    const getArrowIcon = () => {
        return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="cat-arrow"><polyline points="9 18 15 12 9 6"></polyline></svg>';
    };

    const escapeHtml = (value) => String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    const getFaviconUrl = (pageUrl) => {
        try {
            const url = new URL(chrome.runtime.getURL("/_favicon/"));
            url.searchParams.set("pageUrl", pageUrl);
            url.searchParams.set("size", "32");
            return url.toString();
        } catch (e) {
            return '';
        }
    };

    const getConfigError = () => {
        if (!CONFIG.apiBase) return t('missingApiBase');
        if (!CONFIG.apiBase.startsWith('http://') && !CONFIG.apiBase.startsWith('https://')) return t('invalidApiBase');
        if (!CONFIG.password) return t('missingPassword');
        return '';
    };

    const parseApiError = async (res) => {
        let detail = '';
        try {
            const data = await res.clone().json();
            detail = data?.error || data?.message || '';
        } catch (e) {
            try {
                detail = await res.text();
            } catch (_) {}
        }
        const suffix = detail ? \": " + detail : '';
        if (res.status === 401) {
            return t('unauthorized') + suffix + '. ' + t('unauthorizedHint');
        }
        return 'HTTP ' + res.status + ' ' + (res.statusText || t('requestFailed')) + suffix;
    };

    const toggleCat = (id) => {
        const header = document.querySelector(\`.cat-header[data-id="\${id}"]\`);
        if (header) {
            header.classList.toggle('active');
            if (header.classList.contains('active')) {
                expandedCats.add(id);
            } else {
                expandedCats.delete(id);
            }
        }
    };

    container.addEventListener('click', (e) => {
        const header = e.target.closest('.cat-header');
        if (header) {
            toggleCat(header.dataset.id);
        }
    });

    content.addEventListener('click', async (event) => {
        const target = event.target instanceof Element ? event.target : null;
        const link = target?.closest('a.link-item');
        if (!link) return;
        event.preventDefault();
        try {
            await openLink(link.href);
        } catch (e) {
            console.error('Open link failed', e);
        }
    });

    const render = (filter = '') => {
        const q = filter.toLowerCase();
        let html = '';
        let hasContent = false;
        
        const isSearching = q.length > 0;

        allCategories.forEach(cat => {
            const catLinks = allLinks.filter(l => {
                const inCat = l.categoryId === cat.id;
                if (!inCat) return false;
                if (!q) return true;
                return l.title.toLowerCase().includes(q) || 
                       l.url.toLowerCase().includes(q) || 
                       (l.description && l.description.toLowerCase().includes(q));
            });

            if (catLinks.length === 0) return;
            hasContent = true;

            const isOpen = expandedCats.has(cat.id) || isSearching;
            const activeClass = isOpen ? 'active' : '';

            html += \`
            <div class="cat-group">
                <div class="cat-header \${activeClass}" data-id="\${cat.id}">
                    \${getArrowIcon()}
                    <span>\${escapeHtml(getCategoryName(cat))}</span>
                </div>
                <div class="cat-links">
            \`;
            
            catLinks.forEach(link => {
                const useLocalIcon = isSiteIconLink(link);
                const iconSrc = useLocalIcon ? siteIconSrc() : getFaviconUrl(link.url);
                html += \`
                    <a href="\${escapeHtml(link.url)}" class="link-item">
                        <div class="link-icon"><img \${useLocalIcon ? 'data-site-icon' : ''} src="\${escapeHtml(iconSrc)}" /></div>
                        <div class="link-info">
                            <div class="link-title">\${escapeHtml(link.title)}</div>
                        </div>
                    </a>
                \`;
            });

            html += \`</div></div>\`;
        });

        if (!hasContent) {
            container.innerHTML = filter ? '<div class="empty">' + t('noResults') + '</div>' : '<div class="empty">' + t('empty') + '</div>';
        } else {
            container.innerHTML = html;
        }
    };

    const loadData = async (forceRefresh = false) => {
        try {
            const configError = getConfigError();
            if (configError) throw new Error(configError);

            if (!forceRefresh) {
                const cached = await chrome.storage.local.get(CACHE_KEY);
                if (cached[CACHE_KEY]) {
                    const data = cached[CACHE_KEY];
                    allLinks = data.links || [];
                    allCategories = data.categories || [];
                    render(searchInput.value);
                    syncSiteIcon(allLinks);
                    return;
                }
            }

            refreshBtn.classList.add('rotating');
            container.innerHTML = '<div class="loading">' + t('syncing') + '</div>';
            
            const res = await fetch(\`\${CONFIG.apiBase}/api/storage\`, {
                headers: {
                    'x-auth-password': CONFIG.password,
                    ...(CONFIG.authTimestamp ? { 'x-auth-issued-at': CONFIG.authTimestamp } : {})
                }
            });
            
            if (!res.ok) throw new Error(await parseApiError(res));
            
            const data = await res.json();
            allLinks = data.links || [];
            allCategories = data.categories || [];
            
            render(searchInput.value);
            syncSiteIcon(allLinks);
            chrome.storage.local.set({ [CACHE_KEY]: data }).catch(error => console.error('Failed to cache bookmarks', error));
        } catch (e) {
            container.innerHTML = \`<div class="empty" style="color:#ef4444">\${t('loadFailed')}: \${escapeHtml(e.message)}<br>\${t('refreshHint')}</div>\`;
        } finally {
            refreshBtn.classList.remove('rotating');
        }
    };

    loadData();
    syncHomepageTheme(themeSettings[THEME_SYNC_KEY]);

    searchInput.addEventListener('input', (e) => render(e.target.value));
    refreshBtn.addEventListener('click', () => loadData(true));
    switchPopupBtn?.addEventListener('click', async () => {
        try {
            await chrome.runtime.sendMessage({ type: 'switch-to-popup' });
            window.close();
        } catch (e) {
            console.error('Switch to popup failed', e);
        }
    });

    chrome.runtime.onMessage.addListener((msg) => {
        if (msg.type === 'refresh') {
            loadData(true);
        }
    });

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[LANGUAGE_KEY]) {
            loadLanguage().then(() => {
                searchInput.placeholder = t('searchPlaceholder');
                refreshBtn.title = t('refresh');
                if (switchPopupBtn) switchPopupBtn.title = t('switchPopup');
                render(searchInput.value);
            });
        }
        if (area === 'local' && changes[THEME_SYNC_KEY]) {
            syncHomepageTheme(changes[THEME_SYNC_KEY].newValue);
        }
    });
});`;

const extPopupHtml = `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
        :root {
            --bg: #f8fafc;
            --card: rgba(255,255,255,0.88);
            --text: #0f172a;
            --muted: #64748b;
            --line: rgba(148,163,184,0.22);
            --accent: #2563eb;
            --accent-soft: rgba(37,99,235,0.12);
        }
        @media (prefers-color-scheme: dark) {
            :root {
                --bg: #020617;
                --card: rgba(15,23,42,0.86);
                --text: #e2e8f0;
                --muted: #94a3b8;
                --line: rgba(148,163,184,0.18);
                --accent: #60a5fa;
                --accent-soft: rgba(96,165,250,0.16);
            }
        }
        * { box-sizing: border-box; }
        html, body { margin: 0; width: 388px; min-width: 388px; max-width: 388px; background:
          radial-gradient(circle at top, rgba(59,130,246,0.16), transparent 34%),
          linear-gradient(180deg, rgba(255,255,255,0.4), transparent 40%),
          var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
        body { padding: 14px; }
        body.theme-sync {
            --accent: #39C5BB;
            --accent-soft: rgba(57,197,187,0.12);
        }
        body.theme-sync.dark {
            --accent: #39C5BB;
            --accent-soft: rgba(57,197,187,0.16);
        }
        .shell { display: flex; flex-direction: column; gap: 12px; max-height: 580px; }
        .hero { padding: 14px; border-radius: 18px; background: var(--card); backdrop-filter: blur(16px); border: 1px solid var(--line); box-shadow: 0 18px 60px rgba(15,23,42,0.10); }
        .hero-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
        .hero h1 { margin: 0; font-size: 16px; line-height: 1.2; }
        .hero p { margin: 4px 0 0; font-size: 12px; color: var(--muted); }
        .refresh-btn { width: 34px; height: 34px; border-radius: 12px; border: 1px solid var(--line); background: transparent; color: var(--muted); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
        .refresh-btn:hover { color: var(--accent); border-color: rgba(37,99,235,0.28); background: var(--accent-soft); }
        .rotating { animation: spin 1s linear infinite; }
        @keyframes spin { 100% { transform: rotate(360deg); } }
        .search { margin-top: 12px; width: 100%; border: 1px solid var(--line); background: rgba(255,255,255,0.58); color: var(--text); border-radius: 14px; padding: 11px 13px; outline: none; font-size: 13px; }
        @media (prefers-color-scheme: dark) { .search { background: rgba(15,23,42,0.8); } }
        .chips { display: flex; gap: 8px; overflow-x: auto; padding: 2px 2px 0; }
        .chip { white-space: nowrap; border: 1px solid var(--line); background: transparent; color: var(--muted); border-radius: 999px; padding: 7px 11px; font-size: 12px; cursor: pointer; }
        .chip.active { color: white; background: var(--accent); border-color: transparent; box-shadow: 0 10px 28px rgba(37,99,235,0.25); }
        .results { display: flex; flex-direction: column; gap: 10px; }
        .card { display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: 16px; background: var(--card); border: 1px solid var(--line); text-decoration: none; color: inherit; backdrop-filter: blur(12px); }
        .card:hover { transform: translateY(-1px); border-color: rgba(37,99,235,0.28); box-shadow: 0 14px 34px rgba(37,99,235,0.10); }
        .icon { width: 38px; height: 38px; border-radius: 12px; background: rgba(148,163,184,0.12); display: flex; align-items: center; justify-content: center; overflow: hidden; flex-shrink: 0; }
        .icon img { width: 100%; height: 100%; object-fit: cover; }
        .meta { min-width: 0; flex: 1; }
        .title { font-size: 13px; font-weight: 600; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .url { margin-top: 3px; font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .badge { margin-top: 8px; display: inline-flex; padding: 4px 8px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-size: 11px; }
        .empty { text-align: center; color: var(--muted); padding: 28px 12px; font-size: 12px; }
    </style>
</head>
<body>
    <div class="shell">
        <section class="hero">
            <div class="hero-top">
                <div>
                    <h1 id="popupTitle"></h1>
                    <p id="popupSubtitle"></p>
                </div>
                <div style="display:flex; gap:8px;">
                    <button id="openSidepanel" class="refresh-btn" title="Open side panel" disabled>
                        <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/></svg>
                    </button>
                    <button id="refresh" class="refresh-btn" title="Sync latest data">
                        <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>
                    </button>
                </div>
            </div>
            <input id="search" class="search" type="text" placeholder="Search title, URL, or description" autocomplete="off">
        </section>
        <div id="chips" class="chips"></div>
        <div id="content" class="results">
            <div class="empty">Initializing...</div>
        </div>
    </div>
    <script src="popup.js"></script>
</body>
</html>`;

const extPopupJs = `const CONFIG = ${extensionConfigJson};
const CACHE_KEY = 'cloudnav_data';
const LANGUAGE_KEY = 'cloudnav_extension_language';
const OPEN_LINKS_IN_NEW_TAB_KEY = 'cloudnav_extension_open_links_in_new_tab';
${extThemeSyncJs}
${extSiteIconJs}

let currentLanguage = 'en';
let openLinksInNewTab = false;

const I18N = {
    en: {
        titleSuffix: 'Extension Popup',
        subtitle: 'Quickly search and save links.',
        openSidepanel: 'Open side panel',
        refresh: 'Sync latest data',
        searchPlaceholder: 'Search title, URL, or description',
        initializing: 'Initializing...',
        all: 'All',
        uncategorized: 'Uncategorized',
        missingApiBase: 'Site address is not configured. Regenerate the extension.',
        invalidApiBase: 'Invalid site address. Use a full address such as https://nav.mikulab.com.',
        missingPassword: 'Password is missing. Regenerate the extension after signing in on the site.',
        unauthorized: 'HTTP 401 Unauthorized',
        unauthorizedHint: 'Check whether the password is correct, or sign in on the site and regenerate the extension.',
        requestFailed: 'Request failed',
        empty: 'No matching links yet',
        loadFailed: 'Load failed'
    },
    zh: {
        titleSuffix: '扩展弹窗',
        subtitle: '点这里能快速搜和存',
        openSidepanel: '打开侧边栏',
        refresh: '同步最新数据',
        searchPlaceholder: '搜标题、网址、描述',
        initializing: '初始化中...',
        all: '全部',
        uncategorized: '未分类',
        missingApiBase: '未配置站点地址，请重新生成扩展。',
        invalidApiBase: '站点地址格式无效，请使用 https://nav.mikulab.com 这类完整地址。',
        missingPassword: '未写入访问密码，请先登录网页后重新生成扩展。',
        unauthorized: 'HTTP 401 未授权',
        unauthorizedHint: '请确认密码是否正确，或重新登录网页后重新生成扩展。',
        requestFailed: '请求失败',
        empty: '这里还没有符合条件的链接',
        loadFailed: '加载失败'
    }
};

function t(key) {
    return (I18N[currentLanguage] && I18N[currentLanguage][key]) || I18N.en[key] || key;
}

async function loadLanguage() {
    const data = await chrome.storage.local.get(LANGUAGE_KEY);
    currentLanguage = data[LANGUAGE_KEY] === 'zh' ? 'zh' : 'en';
    return currentLanguage;
}

async function loadLinkOpenMode() {
    const data = await chrome.storage.local.get(OPEN_LINKS_IN_NEW_TAB_KEY);
    openLinksInNewTab = Boolean(data[OPEN_LINKS_IN_NEW_TAB_KEY]);
    return openLinksInNewTab;
}

async function openLink(url) {
    if (openLinksInNewTab) {
        await chrome.tabs.create({ url, active: true });
        return;
    }

    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tab = tabs[0];

    if (tab?.id != null) {
        await chrome.tabs.update(tab.id, { url, active: true });
        if (tab.windowId != null) {
            await chrome.windows.update(tab.windowId, { focused: true });
        }
        return;
    }

    await chrome.tabs.create({ url, active: true });
}

function getCategoryName(category) {
    if (!category) return '';
    return currentLanguage === 'zh' ? (category.nameZh || category.name) : (category.nameEn || category.name);
}

document.addEventListener('DOMContentLoaded', async () => {
    const [, , themeSettings] = await Promise.all([
        loadLanguage(), loadLinkOpenMode(), chrome.storage.local.get(THEME_SYNC_KEY), loadSiteIcon()
    ]);
    const content = document.getElementById('content');
    const chips = document.getElementById('chips');
    const searchInput = document.getElementById('search');
    const refreshBtn = document.getElementById('refresh');
    const openSidepanelBtn = document.getElementById('openSidepanel');
    const popupTitle = document.getElementById('popupTitle');
    const popupSubtitle = document.getElementById('popupSubtitle');
    popupTitle.textContent = CONFIG.siteName + ' ' + t('titleSuffix');
    popupSubtitle.textContent = t('subtitle');
    searchInput.placeholder = t('searchPlaceholder');
    refreshBtn.title = t('refresh');
    openSidepanelBtn.title = t('openSidepanel');

    let popupWindowId;
    chrome.windows.getCurrent().then((currentWindow) => {
        popupWindowId = currentWindow.id;
        openSidepanelBtn.disabled = popupWindowId == null;
    }).catch((error) => {
        console.error('Failed to get popup window', error);
    });

    let allLinks = [];
    let allCategories = [];
    let activeCategory = 'all';

    const escapeHtml = (value) => String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    const getFaviconUrl = (link) => {
        if (link.icon) return link.icon;
        try {
            const url = new URL(chrome.runtime.getURL('/_favicon/'));
            url.searchParams.set('pageUrl', link.url);
            url.searchParams.set('size', '64');
            return url.toString();
        } catch (e) {
            return '';
        }
    };

    const getHostname = (rawUrl) => {
        try {
            return new URL(rawUrl).hostname.replace(/^www\\./, '');
        } catch (e) {
            return rawUrl;
        }
    };

    const getConfigError = () => {
        if (!CONFIG.apiBase) return t('missingApiBase');
        if (!CONFIG.apiBase.startsWith('http://') && !CONFIG.apiBase.startsWith('https://')) return t('invalidApiBase');
        if (!CONFIG.password) return t('missingPassword');
        return '';
    };

    const parseApiError = async (res) => {
        let detail = '';
        try {
            const data = await res.clone().json();
            detail = data?.error || data?.message || '';
        } catch (e) {
            try {
                detail = await res.text();
            } catch (_) {}
        }
        const suffix = detail ? ': ' + detail : '';
        if (res.status === 401) {
            return t('unauthorized') + suffix + '. ' + t('unauthorizedHint');
        }
        return 'HTTP ' + res.status + ' ' + (res.statusText || t('requestFailed')) + suffix;
    };

    const renderChips = () => {
        const fallbackCategories = allCategories.length > 0
            ? allCategories
            : Array.from(new Set(allLinks.map((link) => link.categoryId)))
                .filter(Boolean)
                .map((categoryId) => ({ id: categoryId, name: categoryId }));
        const items = [{ id: 'all', name: t('all') }, ...fallbackCategories.map(category => ({ ...category, name: getCategoryName(category) }))];
        chips.innerHTML = items.map((category) => \`
            <button class="chip \${activeCategory === category.id ? 'active' : ''}" data-id="\${category.id}">
                \${escapeHtml(category.name)}
            </button>
        \`).join('');
    };

    const render = () => {
        const query = searchInput.value.trim().toLowerCase();
        const filteredLinks = allLinks.filter((link) => {
            if (activeCategory !== 'all' && link.categoryId !== activeCategory) return false;
            if (!query) return true;
            return link.title.toLowerCase().includes(query) ||
                link.url.toLowerCase().includes(query) ||
                (link.description && link.description.toLowerCase().includes(query));
        });

        if (filteredLinks.length === 0) {
            content.innerHTML = '<div class="empty">' + t('empty') + '</div>';
            return;
        }

        content.innerHTML = filteredLinks.map((link) => {
            const category = allCategories.find((item) => item.id === link.categoryId);
            const useLocalIcon = isSiteIconLink(link);
            const iconSrc = useLocalIcon ? siteIconSrc() : getFaviconUrl(link);
            return \`
                <a class="card" href="\${escapeHtml(link.url)}">
                    <div class="icon"><img \${useLocalIcon ? 'data-site-icon' : ''} src="\${escapeHtml(iconSrc)}" alt=""></div>
                    <div class="meta">
                        <div class="title">\${escapeHtml(link.title)}</div>
                        <div class="url">\${escapeHtml(getHostname(link.url))}</div>
                        <div class="badge">\${escapeHtml(category ? getCategoryName(category) : t('uncategorized'))}</div>
                    </div>
                </a>
            \`;
        }).join('');
    };

    content.addEventListener('click', async (event) => {
        const target = event.target instanceof Element ? event.target : null;
        const link = target?.closest('a.card');
        if (!link) return;
        event.preventDefault();
        try {
            await openLink(link.href);
        } catch (e) {
            console.error('Open link failed', e);
        }
    });

    searchInput.addEventListener('input', render);
    chips.addEventListener('click', (event) => {
        const chip = event.target.closest('.chip');
        if (!chip) return;
        activeCategory = chip.dataset.id || 'all';
        renderChips();
        render();
    });
    openSidepanelBtn?.addEventListener('click', async () => {
        try {
            // Call open before any await so Chrome can use the button's user gesture.
            await chrome.sidePanel.open({ windowId: popupWindowId });
            const result = await chrome.runtime.sendMessage({ type: 'switch-to-sidepanel' });
            if (!result?.ok) throw new Error('Failed to switch to side panel mode');
            window.close();
        } catch (e) {
            console.error('Open side panel failed', e);
        }
    });

    const loadData = async (forceRefresh = false) => {
        try {
            const configError = getConfigError();
            if (configError) throw new Error(configError);

            if (!forceRefresh) {
                const cached = await chrome.storage.local.get(CACHE_KEY);
                if (cached[CACHE_KEY]) {
                    allLinks = cached[CACHE_KEY].links || [];
                    allCategories = cached[CACHE_KEY].categories || [];
                    renderChips();
                    render();
                    syncSiteIcon(allLinks);
                    return;
                }
            }

            refreshBtn.classList.add('rotating');
            const res = await fetch(\`\${CONFIG.apiBase}/api/storage\`, {
                headers: {
                    'x-auth-password': CONFIG.password,
                    ...(CONFIG.authTimestamp ? { 'x-auth-issued-at': CONFIG.authTimestamp } : {})
                }
            });
            if (!res.ok) throw new Error(await parseApiError(res));

            const data = await res.json();
            allLinks = data.links || [];
            allCategories = data.categories || [];
            renderChips();
            render();
            syncSiteIcon(allLinks);
            chrome.storage.local.set({ [CACHE_KEY]: data }).catch(error => console.error('Failed to cache bookmarks', error));
        } catch (e) {
            content.innerHTML = \`<div class="empty" style="color:#ef4444">\${t('loadFailed')}<br>\${escapeHtml(e.message)}</div>\`;
        } finally {
            refreshBtn.classList.remove('rotating');
        }
    };

    refreshBtn.addEventListener('click', () => loadData(true));

    chrome.runtime.onMessage.addListener((msg) => {
        if (msg.type === 'refresh') {
            loadData(true);
        }
    });

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[LANGUAGE_KEY]) {
            loadLanguage().then(() => {
                popupTitle.textContent = CONFIG.siteName + ' ' + t('titleSuffix');
                popupSubtitle.textContent = t('subtitle');
                searchInput.placeholder = t('searchPlaceholder');
                refreshBtn.title = t('refresh');
                openSidepanelBtn.title = t('openSidepanel');
                renderChips();
                render();
            });
        }
        if (area === 'local' && changes[THEME_SYNC_KEY]) {
            syncHomepageTheme(changes[THEME_SYNC_KEY].newValue);
        }
    });

    loadData();
    syncHomepageTheme(themeSettings[THEME_SYNC_KEY]);
});`;

const extOptionsHtml = `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
        :root { color-scheme: light dark; }
        body { margin: 0; min-width: 320px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; }
        @media (prefers-color-scheme: dark) { body { background: #020617; color: #e2e8f0; } .card { background: #0f172a; border-color: #334155; } select { background: #020617; color: #e2e8f0; border-color: #334155; } }
        .wrap { max-width: 520px; margin: 0 auto; padding: 24px; }
        .card { border: 1px solid #e2e8f0; border-radius: 18px; background: white; padding: 20px; box-shadow: 0 18px 60px rgba(15,23,42,0.08); }
        h1 { margin: 0; font-size: 20px; }
        p { margin: 6px 0 18px; color: #64748b; font-size: 13px; line-height: 1.5; }
        label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 8px; }
        select { width: 100%; border: 1px solid #cbd5e1; border-radius: 12px; padding: 10px 12px; font-size: 14px; }
        .row { margin-top: 16px; }
        .status { min-height: 18px; margin-top: 10px; color: #16a34a; font-size: 12px; }
    </style>
</head>
<body>
    <div class="wrap">
        <div class="card">
            <h1>Extension Settings</h1>
            <p>Choose the language used by the popup, side panel, and context menu. English is the default.</p>
            <label for="language">Language</label>
            <select id="language">
                <option value="en">English</option>
                <option value="zh">中文</option>
            </select>
            <div class="row">
                <label for="linkOpenMode">Link opening</label>
                <select id="linkOpenMode">
                    <option value="current">Open in current tab</option>
                    <option value="newtab">Open in new tab</option>
                </select>
            </div>
            <div class="row">
                <label for="themeSync">Panel theme</label>
                <select id="themeSync">
                    <option value="on">Sync with homepage</option>
                    <option value="off">Use local panel theme</option>
                </select>
            </div>
            <div id="status" class="status"></div>
        </div>
    </div>
    <script src="options.js"></script>
</body>
</html>`;

const extOptionsJs = `const LANGUAGE_KEY = 'cloudnav_extension_language';
const OPEN_LINKS_IN_NEW_TAB_KEY = 'cloudnav_extension_open_links_in_new_tab';
const THEME_SYNC_KEY = 'cloudnav_extension_theme_sync_with_homepage';

document.addEventListener('DOMContentLoaded', async () => {
    const languageSelect = document.getElementById('language');
    const linkOpenModeSelect = document.getElementById('linkOpenMode');
    const themeSyncSelect = document.getElementById('themeSync');
    const status = document.getElementById('status');
    const data = await chrome.storage.local.get([LANGUAGE_KEY, OPEN_LINKS_IN_NEW_TAB_KEY, THEME_SYNC_KEY]);
    languageSelect.value = data[LANGUAGE_KEY] === 'zh' ? 'zh' : 'en';
    linkOpenModeSelect.value = data[OPEN_LINKS_IN_NEW_TAB_KEY] ? 'newtab' : 'current';
    themeSyncSelect.value = data[THEME_SYNC_KEY] === false ? 'off' : 'on';

    languageSelect.addEventListener('change', async () => {
        await chrome.storage.local.set({ [LANGUAGE_KEY]: languageSelect.value === 'zh' ? 'zh' : 'en' });
        status.textContent = languageSelect.value === 'zh' ? '已保存' : 'Saved';
        window.setTimeout(() => { status.textContent = ''; }, 1500);
    });

    linkOpenModeSelect.addEventListener('change', async () => {
        await chrome.storage.local.set({ [OPEN_LINKS_IN_NEW_TAB_KEY]: linkOpenModeSelect.value === 'newtab' });
        status.textContent = languageSelect.value === 'zh' ? '已保存' : 'Saved';
        window.setTimeout(() => { status.textContent = ''; }, 1500);
    });

    themeSyncSelect.addEventListener('change', async () => {
        await chrome.storage.local.set({ [THEME_SYNC_KEY]: themeSyncSelect.value !== 'off' });
        status.textContent = languageSelect.value === 'zh' ? '已保存' : 'Saved';
        window.setTimeout(() => { status.textContent = ''; }, 1500);
    });
});`;

  const renderCodeBlock = (filename: string, code: string) => (
    <div className="rounded-lg border border-border-default overflow-hidden shrink-0">
        <div className="flex justify-between items-center bg-surface-muted px-3 py-2 border-b border-border-default">
            <span className="text-xs font-mono font-medium text-fg-muted">{filename}</span>
            <div className="flex items-center gap-2">
                <button 
                    onClick={() => handleDownloadFile(filename, code)}
                    className="text-xs flex items-center gap-1 text-fg-muted hover:text-accent hover:underline"
                    title="下载文件"
                >
                    <Download size={12}/>
                    Download
                </button>
                <div className="w-px h-3 bg-border-default"></div>
                <button 
                    onClick={() => handleCopy(code, filename)}
                    className="text-xs flex items-center gap-1 text-accent hover:underline"
                >
                    {copiedStates[filename] ? <Check size={12}/> : <Copy size={12}/>}
                    {copiedStates[filename] ? 'Copied' : 'Copy'}
                </button>
            </div>
        </div>
        <div className="bg-surface-elevated p-3 overflow-x-auto">
            <pre className="text-[10px] md:text-xs font-mono text-fg-subtle leading-relaxed whitespace-pre">
                {code}
            </pre>
        </div>
    </div>
  );

  const generateIconCanvas = async (size: number): Promise<HTMLCanvasElement | null> => {
     const iconUrl = localSiteSettings.favicon;
     if (!iconUrl) return null;

     try {
         const img = new Image();
         img.crossOrigin = "anonymous";
         img.src = iconUrl;

         const timer = window.setTimeout(() => img.removeAttribute('src'), 3000);
         try {
             await img.decode();
         } finally {
             window.clearTimeout(timer);
         }

         const canvas = document.createElement('canvas');
         canvas.width = size;
         canvas.height = size;
         const ctx = canvas.getContext('2d');
         if (!ctx) throw new Error('Canvas error');

         ctx.imageSmoothingQuality = 'high';
         ctx.drawImage(img, 0, 0, size, size);
         return canvas;
     } catch (e) {
         console.error(e);
         return null;
     }
  };

  const generateIconBlob = async (): Promise<Blob | null> => {
    const canvas = await generateIconCanvas(128);
    return canvas ? new Promise(resolve => canvas.toBlob(resolve, 'image/png')) : null;
  };

  const handleDownloadIcon = async () => {
    const blob = await generateIconBlob();
    if (!blob) {
        alert("生成图片失败 (可能是跨域限制)。\n\n请尝试右键点击下方的预览图片，选择 '图片另存为...' 保存。");
        return;
    }
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = "icon.png";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  };

  const handleDownloadZip = async () => {
    setIsZipping(true);
    try {
        const zip = new JSZip();
        
        zip.file("manifest.json", getManifestJson());
        zip.file("background.js", extBackgroundJs);
        zip.file("sidebar.html", extSidebarHtml);
        zip.file("sidebar.js", extSidebarJs);
        zip.file("popup.html", extPopupHtml);
        zip.file("popup.js", extPopupJs);
        zip.file("options.html", extOptionsHtml);
        zip.file("options.js", extOptionsJs);
        
        const [iconBlob, bundledSiteIcon] = await Promise.all([generateIconBlob(), getBundledSiteIcon()]);
        if (bundledSiteIcon) zip.file('site-icon.json', JSON.stringify(bundledSiteIcon));
        if (iconBlob) {
            zip.file("icon.png", iconBlob);
        } else {
            console.warn("Could not generate icon for zip");
            zip.file("icon_missing.txt", "Icon generation failed due to CORS. Please save the icon manually.");
        }

        const content = await zip.generateAsync({ type: "blob" });
        const url = window.URL.createObjectURL(content);
        const a = document.createElement('a');
        a.href = url;
        a.download = "CloudNav-MikuLab-Ext.zip";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
        
    } catch(e) {
        console.error(e);
        alert("打包下载失败");
    } finally {
        setIsZipping(false);
    }
  };

  const getBundledSiteIcon = async () => {
    try {
      const url = new URL('/api/storage?getConfig=siteIcon', extensionApiBase).href;
      const response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(5000) });
      const etag = response.headers.get('ETag');
      if (!response.ok || !etag || response.headers.get('Content-Type')?.split(';')[0] !== 'image/png') return null;
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length < 24 || bytes.length > 32768) return null;
      const dimensions = new DataView(bytes.buffer, 16, 8);
      if (dimensions.getUint32(0) !== 64 || dimensions.getUint32(4) !== 64) return null;
      return { url, etag, dataUrl: 'data:image/png;base64,' + btoa(String.fromCharCode(...bytes)) };
    } catch {
      return null;
    }
  };

  if (!isOpen) return null;

  const tabs = [
    { id: 'site', label: '网站设置', icon: LayoutTemplate },
    { id: 'ai', label: 'AI 设置', icon: Bot },
    { id: 'tools', label: '扩展工具', icon: Wrench },
  ];

  const currentTheme = localSiteSettings.theme ?? defaultTheme();
  const currentBg = currentTheme.background ?? defaultTheme().background!;
  const currentMode = currentTheme.mode === 'dark' ? 'dark' : 'light';
  const currentBgLight = currentBg.urlLight || '';
  const currentBgDark = currentBg.urlDark || currentBg.url || '';
  const currentBgPreview = currentMode === 'dark' ? currentBgDark : currentBgLight;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div className="bg-surface-elevated rounded-2xl shadow-2xl w-full max-w-4xl overflow-hidden border border-border-default flex max-h-[90vh] flex-col md:flex-row frost">
        
        <div className="w-full md:w-48 bg-surface-muted/50 border-r border-border-default flex flex-row md:flex-col p-2 gap-1 overflow-x-auto shrink-0">
            {tabs.map(tab => (
                <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id as any)}
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                        activeTab === tab.id 
                        ? 'bg-accent/10 text-accent' 
                        : 'text-fg-muted hover:bg-surface-muted'
                    }`}
                >
                    <tab.icon size={18} />
                    {tab.label}
                </button>
            ))}
        </div>

        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-surface-elevated">
             <div className="flex justify-between items-center p-4 border-b border-border-default shrink-0">
                <h3 className="text-lg font-semibold text-fg">设置</h3>
                <button onClick={handleClose} className="p-1 hover:bg-surface-muted rounded-full transition-colors">
                    <X className="w-5 h-5 text-fg-subtle" />
                </button>
            </div>
            
            <div className="flex-1 overflow-y-auto p-6 pb-12">
                
                {activeTab === 'site' && (
                    <div className="space-y-6 animate-in fade-in duration-300">
                        <div className="space-y-4">
                            <div>
                                <label className="block text-sm font-medium text-fg-muted mb-1">网页标题 (Title)</label>
                                <input 
                                    type="text" 
                                    value={localSiteSettings.title}
                                    onChange={(e) => handleSiteChange('title', e.target.value)}
                                    className="w-full p-2 rounded-lg border border-border-default bg-surface text-fg outline-none focus:ring-2 focus:ring-accent"
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-fg-muted mb-1">导航栏标题</label>
                                <input 
                                    type="text" 
                                    value={localSiteSettings.navTitle}
                                    onChange={(e) => handleSiteChange('navTitle', e.target.value)}
                                    className="w-full p-2 rounded-lg border border-border-default bg-surface text-fg outline-none focus:ring-2 focus:ring-accent"
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-fg-muted mb-1">网站图标 (Favicon URL)</label>
                                <div className="flex gap-3 items-center">
                                    <div className="w-10 h-10 rounded-xl bg-surface-muted flex items-center justify-center overflow-hidden border border-border-default">
                                        {localSiteSettings.favicon ? <img src={localSiteSettings.favicon} className="w-full h-full object-cover rounded-xl"/> : <Globe size={20} className="text-fg-subtle"/>}
                                    </div>
                                    <input 
                                        type="text" 
                                        value={localSiteSettings.favicon}
                                        onChange={(e) => handleSiteChange('favicon', e.target.value)}
                                        placeholder="https://example.com/favicon.ico"
                                        className="flex-1 p-2 rounded-lg border border-border-default bg-surface text-fg outline-none focus:ring-2 focus:ring-accent"
                                    />
                                </div>
                                <div className="mt-2 flex items-center gap-2">
                                    <input
                                        ref={faviconUploadRef}
                                        type="file"
                                        accept="image/*"
                                        className="hidden"
                                        onChange={handleLocalFaviconUpload}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => faviconUploadRef.current?.click()}
                                        className="inline-flex items-center gap-1 rounded-lg border border-border-default px-3 py-1.5 text-xs text-fg-muted hover:border-accent hover:text-accent transition-colors"
                                    >
                                        <Upload size={12} />
                                        本地上传
                                    </button>
                                    <p className="text-xs text-fg-subtle">会直接存成图片数据，不用图床。</p>
                                </div>
                            </div>
                            <div>
                                <div className="flex items-center justify-between gap-4 rounded-2xl border border-border-default bg-surface-muted/80 px-4 py-3">
                                    <div>
                                        <label className="block text-sm font-medium text-fg-muted">访问时先验密</label>
                                        <p className="text-xs text-fg-subtle mt-1">打开后，访问网站就先输密码。关闭后，只有点设置这些操作才验密。</p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => handleSiteChange('requirePasswordOnVisit', !localSiteSettings.requirePasswordOnVisit)}
                                        className={`relative inline-flex h-8 w-14 items-center rounded-full border transition-all duration-200 ${
                                            localSiteSettings.requirePasswordOnVisit
                                              ? 'border-accent bg-accent text-accent-fg shadow-[0_0_0_4px_rgb(var(--color-accent-rgb)/0.12)]'
                                              : 'border-border-default bg-surface'
                                        }`}
                                        aria-pressed={localSiteSettings.requirePasswordOnVisit}
                                    >
                                        <span
                                            className={`inline-flex h-6 w-6 items-center justify-center rounded-full bg-white shadow-sm transition-transform duration-200 ${
                                                localSiteSettings.requirePasswordOnVisit ? 'translate-x-7' : 'translate-x-1'
                                            }`}
                                        >
                                            <span className={`h-2.5 w-2.5 rounded-full ${localSiteSettings.requirePasswordOnVisit ? 'bg-accent' : 'bg-fg-subtle'}`} />
                                        </span>
                                    </button>
                                </div>
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-fg-muted mb-1">身份验证过期天数</label>
                                <div className="relative">
                                    <input 
                                        type="number" 
                                        min="0"
                                        value={localSiteSettings.passwordExpiryDays}
                                        onChange={(e) => handleSiteChange('passwordExpiryDays', parseInt(e.target.value) || 0)}
                                        className="w-full p-2 rounded-lg border border-border-default bg-surface text-fg outline-none focus:ring-2 focus:ring-accent"
                                    />
                                </div>
                                <p className="text-xs text-fg-subtle mt-1">设置为 0 表示永久不退出，默认 7 天后自动退出</p>
                            </div>
                            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 space-y-3">
                                <div className="flex items-center justify-between gap-4">
                                    <div>
                                        <label className="block text-sm font-medium text-fg-muted">导航分类统一锁</label>
                                        <p className="text-xs text-fg-subtle mt-1">开启后，被标记为受保护的分类会共用一个密码；解锁过期时间与上方身份验证过期天数一致。</p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setLocalCategoryLockEnabled(!localCategoryLockEnabled)}
                                        className={`relative inline-flex h-8 w-14 items-center rounded-full border transition-all duration-200 ${
                                            localCategoryLockEnabled
                                              ? 'border-amber-500 bg-amber-500 shadow-[0_0_0_4px_rgba(245,158,11,0.12)]'
                                              : 'border-border-default bg-surface'
                                        }`}
                                        aria-pressed={localCategoryLockEnabled}
                                    >
                                        <span
                                            className={`inline-flex h-6 w-6 items-center justify-center rounded-full bg-white shadow-sm transition-transform duration-200 ${
                                                localCategoryLockEnabled ? 'translate-x-7' : 'translate-x-1'
                                            }`}
                                        >
                                            <span className={`h-2.5 w-2.5 rounded-full ${localCategoryLockEnabled ? 'bg-amber-500' : 'bg-fg-subtle'}`} />
                                        </span>
                                    </button>
                                </div>
                                <div>
                                    <label className="block text-xs font-medium text-fg-muted mb-1">统一解锁密码</label>
                                    <input
                                        type="password"
                                        value={categoryLockPassword}
                                        onChange={(e) => setCategoryLockPassword(e.target.value)}
                                        placeholder={categoryLockConfig.hasPassword ? '留空则不修改已有密码' : '首次开启请设置密码'}
                                        className="w-full p-2 rounded-lg border border-border-default bg-surface text-fg outline-none focus:ring-2 focus:ring-accent"
                                    />
                                    <p className="text-xs text-fg-subtle mt-1">关闭统一锁会保留已有密码；留空保存不会清除旧密码。</p>
                                </div>
                            </div>
                            <section className="rounded-2xl border border-border-default bg-surface-elevated text-fg px-4 py-4 space-y-5">
                                <div className="flex items-center justify-between gap-4 border-b border-border-default pb-3">
                                    <div>
                                        <h4 className="text-sm font-semibold text-fg">外观</h4>
                                        <p className="text-xs text-fg-muted mt-1">切换主题模式、Miku 青预设和背景图。</p>
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <div className="text-sm font-medium text-fg">主题模式</div>
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                        {([
                                            ['light', '浅色'],
                                            ['dark', '深色'],
                                            ['system', '跟随系统'],
                                        ] as Array<[ThemeMode, string]>).map(([mode, label]) => (
                                            <button
                                                key={mode}
                                                type="button"
                                                onClick={() => handleThemeChange({ mode })}
                                                  className={`rounded-xl border px-3 py-2 text-left text-sm transition-colors ${
                                                    currentTheme.mode === mode
                                                      ? 'border-accent bg-accent/10 text-fg shadow-[0_0_0_3px_rgb(var(--color-accent-rgb)/0.15)]'
                                                    : 'border-border-default bg-surface text-fg-muted hover:border-accent hover:text-fg'
                                                }`}
                                            >
                                                <span className="inline-flex items-center gap-2">
                                                    <span className={`h-3 w-3 rounded-full border ${currentTheme.mode === mode ? 'border-accent bg-accent' : 'border-border-strong'}`} />
                                                    {label}
                                                </span>
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <div className="text-sm font-medium text-fg">主题预设</div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        {THEME_PRESETS.map((preset) => (
                                            <button
                                                key={preset.id}
                                                type="button"
                                                onClick={() => handleThemeChange({ preset: preset.id as ThemePreset })}
                                                    className={`rounded-xl border px-3 py-3 text-left transition-colors ${
                                                     currentTheme.preset === preset.id
                                                       ? 'border-accent bg-accent/10 text-fg shadow-[0_0_0_3px_rgb(var(--color-accent-rgb)/0.15)]'
                                                       : 'border-border-default bg-surface text-fg-muted hover:border-accent hover:text-fg'
                                                 }`}
                                            >
                                                <span className="flex items-center gap-3">
                                                    <span className="h-4 w-4 rounded-full border border-border-default" style={{ backgroundColor: preset.accentSwatch }} />
                                                    <span>
                                                        <span className="block text-sm font-medium">{preset.name.zh}</span>
                                                        {preset.description?.zh && <span className="block text-xs text-fg-muted mt-0.5">{preset.description.zh}</span>}
                                                    </span>
                                                </span>
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="space-y-3">
                                    <div className="flex items-center justify-between gap-4">
                                        <div>
                                            <div className="text-sm font-medium text-fg">背景图</div>
                                            <p className="text-xs text-fg-muted mt-1">浅色和深色模式可分别配置。</p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => handleBgChange({ enabled: !currentBg.enabled })}
                                            className={`relative inline-flex h-8 w-14 items-center rounded-full border transition-all duration-200 ${
                                                currentBg.enabled
                                                  ? 'border-accent bg-accent shadow-[0_0_0_4px_var(--color-accent-soft)]'
                                                  : 'border-border-default bg-surface-muted'
                                            }`}
                                            aria-pressed={currentBg.enabled}
                                        >
                                            <span className={`inline-flex h-6 w-6 rounded-full bg-accent-fg shadow-sm transition-transform duration-200 ${currentBg.enabled ? 'translate-x-7' : 'translate-x-1'}`} />
                                        </button>
                                    </div>

                                    {currentBg.enabled && (
                                        <div className="space-y-4 border-t border-border-default pt-4">
                                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                                                {([['light', '浅色模式背景图'], ['dark', '深色模式背景图']] as const).map(([mode, label]) => {
                                                  const uploadRef = mode === 'dark' ? bgDarkUploadRef : bgLightUploadRef;
                                                  const value = mode === 'dark' ? currentBgDark : currentBgLight;
                                                  return (
                                                    <div key={mode} className="space-y-2 rounded-xl border border-border-default bg-surface-muted p-4">
                                                      <div className="flex items-center justify-between gap-3">
                                                        <div>
                                                          <div className="text-sm font-medium text-fg">{label}</div>
                                                          <p className="text-xs text-fg-muted mt-1">各自独立上传或 URL，支持 1 MB 以内图片。</p>
                                                        </div>
                                                        <button
                                                          type="button"
                                                          onClick={() => clearBgSlot(mode)}
                                                          className="px-3 py-1.5 text-xs rounded-md bg-surface text-fg-muted hover:bg-surface-elevated transition-colors"
                                                        >
                                                          清除当前模式
                                                        </button>
                                                      </div>
                                                      <input
                                                        ref={uploadRef}
                                                        type="file"
                                                        accept="image/*"
                                                        className="hidden"
                                                        onChange={handleBgFileInput(mode)}
                                                      />
                                                      <div className="grid grid-cols-1 md:grid-cols-[auto_1fr_auto] gap-3 items-center">
                                                        <button
                                                          type="button"
                                                          onClick={() => uploadRef.current?.click()}
                                                          className="inline-flex items-center justify-center gap-2 rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg hover:border-accent hover:text-accent transition-colors"
                                                        >
                                                          <Upload size={14} />
                                                          上传图片
                                                        </button>
                                                        <div className="flex items-center gap-2 min-w-0">
                                                          <span className="text-xs text-fg-muted shrink-0">或 URL</span>
                                                          <input
                                                            type="text"
                                                            value={value}
                                                            onChange={(e) => handleBgChange(mode === 'dark' ? { urlDark: e.target.value, enabled: true } : { urlLight: e.target.value, enabled: true })}
                                                            placeholder={mode === 'dark' ? '深色模式图片 URL' : '浅色模式图片 URL'}
                                                            className="w-full min-w-0 rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg outline-none focus:ring-2 focus:ring-accent"
                                                          />
                                                        </div>
                                                        <div
                                                          className="h-[60px] w-24 rounded-lg border border-border-default bg-surface-muted bg-center bg-cover"
                                                          style={{ backgroundImage: value ? `url("${value.replace(/"/g, '\\"')}")` : 'none' }}
                                                        />
                                                      </div>
                                                    </div>
                                                  );
                                                })}
                                            </div>

                                            <div className="space-y-3">
                                                <label className="grid grid-cols-[72px_1fr_52px] items-center gap-3 text-sm text-fg-muted">
                                                    <span>模糊</span>
                                                    <input
                                                        type="range"
                                                        min="0"
                                                        max="30"
                                                        value={currentBg.blur ?? 8}
                                                        onChange={(e) => handleBgChange({ blur: Number(e.target.value) })}
                                                        className="w-full accent-[var(--color-accent)]"
                                                    />
                                                    <span className="text-right text-fg">{currentBg.blur ?? 8} px</span>
                                                </label>
                                                <label className="grid grid-cols-[72px_1fr_52px] items-center gap-3 text-sm text-fg-muted">
                                                    <span>图片显示度</span>
                                                    <input
                                                        type="range"
                                                        min="0"
                                                        max="100"
                                                        value={Math.round((currentBg.opacity ?? 0.35) * 100)}
                                                        onChange={(e) => handleBgChange({ opacity: Number(e.target.value) / 100 })}
                                                        className="w-full accent-[var(--color-accent)]"
                                                    />
                                                    <span className="text-right text-fg">{Math.round((currentBg.opacity ?? 0.35) * 100)}%</span>
                                                </label>
                                            </div>

                                            <div className="space-y-2">
                                                <div className="text-xs font-medium text-fg-muted">适配方式</div>
                                                <div className="grid grid-cols-2 gap-2">
                                                    {(['cover', 'contain'] as const).map((position) => (
                                                        <button
                                                            key={position}
                                                            type="button"
                                                            onClick={() => handleBgChange({ position })}
                                                            className={`rounded-lg border px-3 py-2 text-sm transition-colors ${
                                                                (currentBg.position ?? 'cover') === position
                                                                  ? 'border-accent bg-accent/10 text-fg'
                                                                  : 'border-border-default bg-surface text-fg-muted hover:border-accent hover:text-fg'
                                                            }`}
                                                        >
                                                            {position === 'cover' ? 'Cover' : 'Contain'}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>

                                            <button
                                                type="button"
                                                onClick={() => handleBgChange({ enabled: false, urlLight: '', urlDark: '', url: '' })}
                                                className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-muted hover:border-danger hover:text-danger transition-colors"
                                            >
                                                清除背景图
                                            </button>
                                            <div className="flex items-center justify-between pt-3 border-t border-border-default">
                                                <span className="text-xs text-fg-subtle">出问题了？一键回到默认主题（不影响其它设置）</span>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setLocalSiteSettings((prev) => ({
                                                            ...prev,
                                                            theme: defaultTheme(),
                                                        }));
                                                    }}
                                                    className="px-3 py-1.5 text-xs rounded-md bg-surface-muted text-fg-muted hover:bg-surface-elevated transition-colors"
                                                >
                                                    恢复默认主题
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </section>
                        </div>
                    </div>
                )}

                {activeTab === 'ai' && (
                    <div className="space-y-6 animate-in fade-in duration-300">
                        <div>
                                        <label className="block text-sm font-medium text-fg-muted mb-1">AI 提供商</label>
                            <select 
                                value={localConfig.provider}
                                onChange={(e) => handleChange('provider', e.target.value)}
                                 className="w-full p-2 rounded-lg border border-border-default bg-surface text-fg outline-none focus:ring-2 focus:ring-accent"
                            >
                                <option value="gemini">Google Gemini</option>
                                <option value="openai">OpenAI Compatible (ChatGPT, DeepSeek, Claude...)</option>
                            </select>
                        </div>
                        
                        <div>
                            <label className="block text-sm font-medium text-fg-muted mb-1">API Key</label>
                            <div className="relative">
                                <Key size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
                                <input 
                                    type="password" 
                                    value={localConfig.apiKey}
                                    onChange={(e) => handleChange('apiKey', e.target.value)}
                                    placeholder="sk-..."
                                    className="w-full pl-10 p-2 rounded-lg border border-border-default bg-surface text-fg outline-none focus:ring-2 focus:ring-accent font-mono"
                                />
                            </div>
                            <p className="text-xs text-fg-subtle mt-1">Key 仅存储在本地浏览器缓存中，不会发送到我们的服务器。</p>
                        </div>

                        {localConfig.provider === 'openai' && (
                            <div>
                                <label className="block text-sm font-medium text-fg-muted mb-1">Base URL (API 地址)</label>
                                <input 
                                    type="text" 
                                    value={localConfig.baseUrl}
                                    onChange={(e) => handleChange('baseUrl', e.target.value)}
                                    placeholder="https://api.openai.com/v1"
                                        className="w-full p-2 rounded-lg border border-border-default bg-surface text-fg outline-none focus:ring-2 focus:ring-accent"
                                />
                            </div>
                        )}

                        <div>
                            <label className="block text-sm font-medium text-fg-muted mb-1">模型名称 (Model Name)</label>
                            <input 
                                type="text" 
                                value={localConfig.model}
                                onChange={(e) => handleChange('model', e.target.value)}
                                placeholder={localConfig.provider === 'gemini' ? "gemini-2.5-flash" : "gpt-3.5-turbo"}
                                className="w-full p-2 rounded-lg border border-border-default bg-surface text-fg outline-none focus:ring-2 focus:ring-accent"
                            />
                        </div>

                        <div className="pt-4 border-t border-border-default">
                            <h4 className="text-sm font-semibold mb-2 text-fg">批量操作</h4>
                            {isProcessing ? (
                                <div className="space-y-2">
                                    <div className="flex justify-between text-xs text-fg-muted">
                                        <span>正在生成描述... ({progress.current}/{progress.total})</span>
                                        <button onClick={() => { shouldStopRef.current = true; setIsProcessing(false); }} className="text-red-500 flex items-center gap-1 hover:underline">
                                            <PauseCircle size={12}/> 停止
                                        </button>
                                    </div>
                                    <div className="w-full h-2 bg-surface-muted rounded-full overflow-hidden">
                                        <div className="h-full bg-accent transition-all duration-300" style={{ width: `${(progress.current / progress.total) * 100}%` }}></div>
                                    </div>
                                </div>
                            ) : (
                                <button 
                                    onClick={handleBulkGenerate}
                                    className="flex items-center gap-2 text-sm text-accent hover:bg-accent/10 px-3 py-2 rounded-lg transition-colors border border-accent/30"
                                >
                                    <Sparkles size={16} /> 一键补全所有缺失的描述
                                </button>
                            )}
                        </div>
                    </div>
                )}

                {activeTab === 'tools' && (
                    <div className="space-y-8 animate-in fade-in duration-300">
                        
                        <div className="space-y-3">
                            <h4 className="font-medium text-fg flex items-center gap-2">
                                <span className="flex items-center justify-center w-6 h-6 rounded-full bg-accent/10 text-accent text-xs font-bold">1</span>
                                扩展地址
                            </h4>
                            <div className="bg-surface-muted p-4 rounded-xl border border-border-default">
                                <div>
                                    <label className="text-xs text-fg-subtle mb-1 block">API 域名 (自动获取)</label>
                                    <code className="block w-full p-2 bg-surface border border-border-default rounded text-xs text-fg-muted font-mono truncate">
                                        {domain}
                                    </code>
                                </div>
                            </div>
                        </div>

                        <div className="space-y-3">
                            <h4 className="font-medium text-fg flex items-center gap-2">
                                <span className="flex items-center justify-center w-6 h-6 rounded-full bg-accent/10 text-accent text-xs font-bold">2</span>
                                选择浏览器类型
                            </h4>
                            <div className="grid grid-cols-2 gap-4">
                                <button 
                                    onClick={() => setBrowserType('chrome')}
                                    className={`p-4 rounded-xl border-2 transition-all flex flex-col items-center gap-2 ${browserType === 'chrome' ? 'border-accent bg-accent/10 text-fg' : 'border-border-default bg-surface hover:border-accent'}`}
                                >
                                    <span className="font-semibold">Chrome / Edge</span>
                                </button>
                                <button 
                                    onClick={() => setBrowserType('firefox')}
                                    className={`p-4 rounded-xl border-2 transition-all flex flex-col items-center gap-2 ${browserType === 'firefox' ? 'border-accent bg-accent/10 text-fg' : 'border-border-default bg-surface hover:border-accent'}`}
                                >
                                    <span className="font-semibold">Mozilla Firefox</span>
                                </button>
                            </div>
                        </div>

                        <div className="space-y-4">
                            <h4 className="font-medium text-fg flex items-center gap-2">
                                <span className="flex items-center justify-center w-6 h-6 rounded-full bg-accent/10 text-accent text-xs font-bold">3</span>
                                配置步骤与代码
                            </h4>
                            
                            <div className="bg-surface-muted p-5 rounded-xl border border-border-default">
                                <h5 className="font-semibold text-sm mb-3 text-fg">
                                    安装指南 ({browserType === 'chrome' ? 'Chrome/Edge' : 'Firefox'} / 双模式插件):
                                </h5>
                                <ol className="list-decimal list-inside text-sm text-fg-muted space-y-2 leading-relaxed">
                                    <li>在电脑上新建文件夹 <code className="bg-surface px-1.5 py-0.5 rounded border border-border-default font-mono text-xs">CloudNav-MikuLab-Pro</code>。</li>
                                    <li><strong>[重要]</strong> 将下方图标保存为 <code className="bg-surface px-1.5 py-0.5 rounded border border-border-default font-mono text-xs">icon.png</code>。</li>
                                    <li>获取插件代码文件：
                                        <ul className="list-disc list-inside ml-4 mt-1 space-y-1 text-fg-subtle">
                                            <li><strong>方式一 (推荐)：</strong>点击下方的 <span className="text-accent font-bold">"📦 一键下载所有文件"</span> 按钮，解压到该文件夹。</li>
                                            <li><strong>方式二 (备用)：</strong>分别点击下方代码块的 <Download size={12} className="inline"/> 按钮下载或复制 <code className="bg-surface px-1 rounded">manifest.json</code>, <code className="bg-surface px-1 rounded">background.js</code> 等文件到该文件夹。</li>
                                        </ul>
                                    </li>
                                    <li>
                                        打开浏览器扩展管理页面 
                                        {browserType === 'chrome' ? (
                                            <> (Chrome: <code className="select-all bg-surface px-1 rounded">chrome://extensions</code>)</>
                                        ) : (
                                            <> (Firefox: <code className="select-all bg-surface px-1 rounded">about:debugging</code>)</>
                                        )}。
                                    </li>
                                      <li className="text-accent font-bold">操作关键点：</li>
                                     <li>1. 开启右上角的 "开发者模式" (Chrome)。</li>
                                     <li>2. 点击 "加载已解压的扩展程序"，选择包含上述文件的文件夹。</li>
                                      <li>3. 前往 <code className="select-all bg-surface px-1 rounded">chrome://extensions/shortcuts</code>。</li>
                                     <li>4. 点浏览器右上角插件图标，默认先弹出小窗。</li>
                                     <li>5. 在弹窗右上角点侧边栏按钮，就能切到侧边栏。</li>
                                     <li>6. 插件默认英文；需要中文时请在浏览器扩展详情页打开 "扩展程序选项" 修改语言。</li>
                                      <li>7. <strong>[重要]</strong> 找到 "Open CloudNav popup" 和 "Open CloudNav side panel" 两个快捷键，按你习惯自己设。</li>
                                </ol>
                                
                                <div className="mt-4 mb-4">
                                    <button 
                                        onClick={handleDownloadZip}
                                        disabled={isZipping}
                                        className="w-full flex items-center justify-center gap-2 bg-accent hover:opacity-90 disabled:opacity-70 disabled:cursor-not-allowed text-accent-fg font-bold py-3 px-4 rounded-xl transition-colors shadow-lg shadow-accent/20"
                                    >
                                        <Package size={20} />
                                        {isZipping ? '打包中...' : '📦 一键下载所有文件 (v7.6 Pro)'}
                                    </button>
                                </div>
                                
                                <div className="p-3 bg-green-50 dark:bg-green-900/20 text-green-800 dark:text-green-200 rounded border border-green-200 dark:border-green-900/50 text-sm space-y-2">
                                    <div className="font-bold flex items-center gap-2"><Zap size={16}/> 当前方案 (双模式):</div>
                                    <ul className="list-disc list-inside text-xs space-y-1">
                                        <li><strong>点扩展图标:</strong> 直接弹出小窗。</li>
                                        <li><strong>弹窗右上角按钮:</strong> 一下切到侧边栏。</li>
                                        <li><strong>网页右键:</strong> 直接展示分类列表 (支持判重警告)。</li>
                                        <li><strong>图标右键:</strong> 同上，统一为级联菜单，直接保存。</li>
                                    </ul>
                                </div>
                            </div>

                            <div className="p-4 bg-surface-elevated border border-border-default rounded-xl flex items-center justify-between">
                                <div className="flex items-center gap-4">
                                     <div className="w-12 h-12 rounded-lg bg-surface-muted flex items-center justify-center overflow-hidden border border-border-default">
                                        {localSiteSettings.favicon ? <img src={localSiteSettings.favicon} className="w-full h-full object-cover"/> : <Globe size={24} className="text-fg-subtle"/>}
                                    </div>
                                    <div>
                                        <div className="font-medium text-sm text-fg">插件图标 (icon.png)</div>
                                        <div className="text-xs text-fg-subtle">请保存此图片为 icon.png</div>
                                    </div>
                                </div>
                                <button 
                                    onClick={handleDownloadIcon}
                                    className="flex items-center gap-2 px-3 py-2 text-sm font-medium text-accent bg-accent/10 hover:bg-accent/15 rounded-lg transition-colors"
                                >
                                    <Download size={16} /> 下载图标
                                </button>
                            </div>

                            <div className="space-y-4">
                                <div className="flex items-center gap-2 text-sm font-medium text-fg pt-2 border-t border-border-default">
                                    <Sidebar size={18} className="text-accent"/> 核心配置
                                </div>
                                {renderCodeBlock('manifest.json', getManifestJson())}
                                {renderCodeBlock('background.js', extBackgroundJs)}
                                
                                <div className="flex items-center gap-2 text-sm font-medium text-fg pt-2 border-t border-border-default">
                                    <Keyboard size={18} className="text-success"/> 扩展弹窗界面
                                </div>
                                {renderCodeBlock('popup.html', extPopupHtml)}
                                {renderCodeBlock('popup.js', extPopupJs)}

                                <div className="flex items-center gap-2 text-sm font-medium text-fg pt-2 border-t border-border-default">
                                    <Wrench size={18} className="text-accent"/> 扩展设置页
                                </div>
                                {renderCodeBlock('options.html', extOptionsHtml)}
                                {renderCodeBlock('options.js', extOptionsJs)}

                                <div className="flex items-center gap-2 text-sm font-medium text-fg pt-2 border-t border-border-default">
                                    <Sidebar size={18} className="text-purple-500"/> 侧边栏界面
                                </div>
                                {renderCodeBlock('sidebar.html', extSidebarHtml)}
                                {renderCodeBlock('sidebar.js', extSidebarJs)}
                            </div>
                        </div>
                    </div>
                )}

            </div>

            <div className="p-4 border-t border-border-default flex justify-end bg-surface-muted shrink-0">
                <button 
                    onClick={handleSave}
                    className="flex items-center gap-2 bg-accent hover:opacity-90 text-accent-fg px-6 py-2 rounded-lg font-medium transition-colors shadow-lg shadow-accent/20"
                >
                    <Save size={18} /> 保存更改
                </button>
            </div>
        </div>
      </div>
    </div>
  );
};

export default SettingsModal;
