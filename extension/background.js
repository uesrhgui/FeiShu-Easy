/* Author: JunTroy | Website: https://www.junnote.cn */
importScripts('core.js');

const core = globalThis.FeishuEasyCore;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function configureSidePanel() {
  try {
    if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    }
  } catch (_error) {
    // Older Chromium builds may not support this behavior flag.
  }
}

chrome.runtime.onInstalled.addListener(configureSidePanel);
chrome.runtime.onStartup.addListener(configureSidePanel);
configureSidePanel();

function errorResult(code, message, extra) {
  return { ok: false, error: Object.assign({ code, message }, extra || {}) };
}

function isLoginTab(tab) {
  if (!tab || !tab.url) return false;
  try {
    const url = new URL(tab.url);
    return (url.hostname.toLowerCase().startsWith('accounts.') && core.isAllowedFeishuHost(url.hostname))
      || /accounts\/page\/login/i.test(url.pathname);
  } catch (_error) {
    return false;
  }
}

async function setBadge(tabId, text, color) {
  try {
    await chrome.action.setBadgeText({ tabId, text: text || '' });
    if (color) await chrome.action.setBadgeBackgroundColor({ tabId, color });
  } catch (_error) {}
}

function canonicalTabMatch(tab, parsed) {
  if (!tab || !tab.url) return false;
  const candidate = core.parseFeishuUrl(tab.url);
  return candidate.ok && candidate.canonical === parsed.canonical;
}

async function findExistingTab(parsed, windowId) {
  const query = Number.isInteger(windowId) ? { windowId } : {};
  const tabs = await chrome.tabs.query(query);
  return tabs.find((tab) => canonicalTabMatch(tab, parsed)) || null;
}

async function injectExtractor(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['core.js', 'extractor.js'],
  });
}

async function waitAndExtract(tabId) {
  const startedAt = Date.now();
  let injected = false;
  let lastPing = null;

  while (Date.now() - startedAt < 24000) {
    let tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch (_error) {
      return errorResult('TAB_CLOSED', '文档标签页已关闭，请重新提取。');
    }

    if (isLoginTab(tab)) {
      try { await chrome.tabs.update(tabId, { active: true }); } catch (_error) {}
      return errorResult('LOGIN_REQUIRED', '当前 Chrome 尚未登录飞书，请在打开的登录页完成登录后再提取。', { tabId });
    }

    try {
      lastPing = await chrome.tabs.sendMessage(tabId, { type: 'FEISHU_EASY_PING' });
      if (lastPing && lastPing.login) {
        try { await chrome.tabs.update(tabId, { active: true }); } catch (_error) {}
        return errorResult('LOGIN_REQUIRED', '当前 Chrome 尚未登录飞书，请先完成登录。', { tabId });
      }
      if (lastPing && lastPing.ready) break;
    } catch (_error) {
      if (tab.status === 'complete' && !injected) {
        try {
          await injectExtractor(tabId);
          injected = true;
        } catch (_injectError) {
          // Retry while the tab finishes navigating.
        }
      }
    }
    await delay(350);
  }

  if (!lastPing || !lastPing.ready) {
    return errorResult('PAGE_NOT_READY', '页面加载超时。请确认文档能在当前 Chrome 中正常打开，然后点击“提取当前页”。', { tabId });
  }

  await setBadge(tabId, '…', '#d94f38');
  try {
    const result = await chrome.tabs.sendMessage(tabId, {
      type: 'FEISHU_EASY_EXTRACT',
      options: { scroll: true, waitMs: 15000 },
    });
    return result || errorResult('EMPTY_RESPONSE', '页面没有返回提取结果，请重试。');
  } catch (error) {
    return errorResult('EXTRACT_FAILED', error && error.message ? error.message : '提取失败，请刷新页面后重试。');
  } finally {
    await setBadge(tabId, '', '#d94f38');
  }
}

async function extractFromUrl(message) {
  const parsed = core.parseFeishuUrl(message.url);
  if (!parsed.ok) return errorResult(parsed.error, parsed.message);

  let tab = await findExistingTab(parsed, message.windowId);
  let autoCreated = false;

  if (tab) {
    // Inactive tabs can suspend rendering or virtualized scrolling, so make the source tab visible first.
    try { await chrome.tabs.update(tab.id, { active: true }); } catch (_error) {}
    if (!Number.isInteger(message.windowId) && Number.isInteger(tab.windowId)) {
      try { await chrome.windows.update(tab.windowId, { focused: true }); } catch (_error) {}
    }
  }

  if (!tab) {
    const createOptions = {
      url: parsed.canonical,
      active: true,
    };
    if (Number.isInteger(message.windowId)) createOptions.windowId = message.windowId;
    tab = await chrome.tabs.create(createOptions);
    autoCreated = true;
  }

  const result = await waitAndExtract(tab.id);
  if (result.ok && autoCreated) {
    setTimeout(() => { chrome.tabs.remove(tab.id).catch(() => {}); }, 120);
  }

  if (result.ok) {
    result.url = parsed.canonical;
    result.meta = Object.assign({}, result.meta || {}, {
      extractedAt: new Date().toISOString(),
      requestedUrl: parsed.canonical,
    });
  }
  return result;
}

async function extractFromCurrentTab(message) {
  const query = { active: true };
  if (Number.isInteger(message.windowId)) query.windowId = message.windowId;
  else query.lastFocusedWindow = true;

  const tabs = await chrome.tabs.query(query);
  const tab = tabs[0];
  if (!tab) return errorResult('NO_ACTIVE_TAB', '没有找到当前标签页。');
  if (!tab.url || !core.isAllowedFeishuHost(new URL(tab.url).hostname)) {
    return errorResult('NOT_FEISHU_TAB', '当前标签页不是飞书文档。请先切到一篇飞书文档，再点击“提取当前页”。');
  }
  if (isLoginTab(tab)) {
    return errorResult('LOGIN_REQUIRED', '当前页面是飞书登录页，请先登录并打开文档。');
  }
  const parsed = core.parseFeishuUrl(tab.url);
  if (!parsed.ok) return errorResult(parsed.error, parsed.message);

  const result = await waitAndExtract(tab.id);
  if (result.ok) {
    result.url = parsed.canonical;
    result.meta = Object.assign({}, result.meta || {}, {
      extractedAt: new Date().toISOString(),
      requestedUrl: parsed.canonical,
    });
  }
  return result;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;
  if (message.type === 'FEISHU_EASY_EXTRACT_URL') {
    extractFromUrl(message).then(sendResponse).catch((error) => {
      sendResponse(errorResult('BACKGROUND_ERROR', error && error.message ? error.message : '提取服务发生错误。'));
    });
    return true;
  }
  if (message.type === 'FEISHU_EASY_EXTRACT_CURRENT') {
    extractFromCurrentTab(message).then(sendResponse).catch((error) => {
      sendResponse(errorResult('BACKGROUND_ERROR', error && error.message ? error.message : '提取服务发生错误。'));
    });
    return true;
  }
  return false;
});
