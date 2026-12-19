/* Author: JunTroy | Website: https://www.junnote.cn */
(function () {
  'use strict';

  const core = globalThis.FeishuEasyCore;
  const $ = (id) => document.getElementById(id);
  const hasExtensionApi = Boolean(globalThis.chrome && chrome.runtime && chrome.runtime.id);
  const HISTORY_KEY = 'feishuEasyHistoryV1';
  const MAX_HISTORY = 8;
  const MAX_HISTORY_BYTES = 4 * 1024 * 1024;

  const els = {
    historyToggle: $('historyToggle'),
    historyCount: $('historyCount'),
    historyPanel: $('historyPanel'),
    historyList: $('historyList'),
    clearHistoryBtn: $('clearHistoryBtn'),
    urlForm: $('urlForm'),
    urlInput: $('urlInput'),
    urlHint: $('urlHint'),
    clearInputBtn: $('clearInputBtn'),
    extractBtn: $('extractBtn'),
    extractBtnLabel: $('extractBtnLabel'),
    currentBtn: $('currentBtn'),
    progressPanel: $('progressPanel'),
    progressText: $('progressText'),
    progressPercent: $('progressPercent'),
    progressBar: $('progressBar'),
    errorPanel: $('errorPanel'),
    errorTitle: $('errorTitle'),
    errorMessage: $('errorMessage'),
    dismissErrorBtn: $('dismissErrorBtn'),
    emptyPanel: $('emptyPanel'),
    workspace: $('workspace'),
    sourceLabel: $('sourceLabel'),
    docTime: $('docTime'),
    docTitle: $('docTitle'),
    docStats: $('docStats'),
    openSourceBtn: $('openSourceBtn'),
    viewTabs: Array.from(document.querySelectorAll('[data-view]')),
    copyMdBtn: $('copyMdBtn'),
    copyTextBtn: $('copyTextBtn'),
    downloadBtn: $('downloadBtn'),
    searchInput: $('searchInput'),
    matchCount: $('matchCount'),
    clearSearchBtn: $('clearSearchBtn'),
    prevMatchBtn: $('prevMatchBtn'),
    nextMatchBtn: $('nextMatchBtn'),
    preview: $('preview'),
    toast: $('toast'),
  };

  const state = {
    doc: null,
    view: 'reading',
    matches: [],
    currentMatch: -1,
    history: [],
    historyOpen: false,
    busy: false,
    windowId: null,
    searchTimer: 0,
    toastTimer: 0,
  };

  function showToast(message) {
    clearTimeout(state.toastTimer);
    els.toast.textContent = message;
    els.toast.hidden = false;
    state.toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 1800);
  }

  function showFieldHint(message) {
    els.urlHint.textContent = message || '';
    els.urlHint.hidden = !message;
  }

  function showError(error) {
    const code = (error && error.code) || 'UNKNOWN';
    const titles = {
      MISSING_URL: '请先粘贴链接',
      INVALID_URL: '链接格式不正确',
      UNSUPPORTED_HOST: '不是飞书链接',
      UNSUPPORTED_PATH: '暂不支持该链接',
      LOGIN_REQUIRED: '需要登录飞书',
      NO_PERMISSION: '没有阅读权限',
      DOC_NOT_FOUND: '文档不可用',
      NO_CONTENT: '未识别到正文',
      PAGE_NOT_READY: '页面加载超时',
      NOT_FEISHU_TAB: '当前不是飞书文档',
      TAB_CLOSED: '文档标签页已关闭',
      REQUEST_FAILED: '请求失败',
      NO_EXTENSION_API: '请通过 Chrome 扩展打开',
    };
    els.errorTitle.textContent = titles[code] || '提取失败';
    els.errorMessage.textContent = (error && error.message) || '请稍后重试。';
    els.errorPanel.hidden = false;
    syncEmptyPanel();
  }

  function hideError() {
    els.errorPanel.hidden = true;
    syncEmptyPanel();
  }

  function syncEmptyPanel() {
    els.emptyPanel.hidden = state.busy || Boolean(state.doc) || !els.errorPanel.hidden;
  }

  function setBusy(busy) {
    state.busy = busy;
    els.extractBtn.disabled = busy;
    els.currentBtn.disabled = busy;
    els.extractBtnLabel.textContent = busy ? '提取中' : '提取';
    if (busy) {
      els.progressBar.style.width = '8%';
    } else {
      els.progressPanel.hidden = true;
    }
    syncEmptyPanel();
  }

  function updateProgress(progress) {
    if (!state.busy) return;
    els.progressPanel.hidden = false;
    els.progressText.textContent = (progress && progress.message) || '正在提取文档…';
    const percent = Number(progress && progress.percent);
    const fallback = progress && progress.stage === 'formatting' ? 98 : progress && progress.stage === 'scrolling' ? 18 : 8;
    const shown = Number.isFinite(percent) ? Math.max(6, Math.min(100, percent)) : fallback;
    els.progressBar.style.width = `${shown}%`;
    els.progressPercent.textContent = percent ? `${Math.round(percent)}%` : '';
  }

  function formatDate(iso) {
    const date = iso ? new Date(iso) : new Date();
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('zh-CN', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  }

  function formatMetaLine(doc) {
    const stats = doc.stats || core.countStats(doc.blocks || [], doc.plainText || '');
    const pieces = [`${core.formatCount(stats.charCount)} 字`, `${core.formatCount(stats.paragraphCount)} 段`];
    if (stats.readingMinutes) pieces.push(`约 ${stats.readingMinutes} 分钟`);
    return pieces.join(' · ');
  }

  function safeParseDate(value) {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) ? date : null;
  }

  async function readHistory() {
    try {
      if (hasExtensionApi && chrome.storage && chrome.storage.local) {
        const result = await chrome.storage.local.get(HISTORY_KEY);
        return Array.isArray(result[HISTORY_KEY]) ? limitHistory(result[HISTORY_KEY]) : [];
      }
      const raw = localStorage.getItem(HISTORY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? limitHistory(parsed) : [];
    } catch (_error) {
      return [];
    }
  }

  async function writeHistory(history) {
    try {
      if (hasExtensionApi && chrome.storage && chrome.storage.local) {
        await chrome.storage.local.set({ [HISTORY_KEY]: history });
      } else {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
      }
    } catch (_error) {
      // History is a convenience; extraction must still succeed if storage is unavailable.
    }
  }

  function historyEntry(doc) {
    return {
      title: doc.title,
      url: doc.url,
      markdown: doc.markdown,
      plainText: doc.plainText,
      blocks: doc.blocks || [],
      stats: doc.stats || core.countStats(doc.blocks || [], doc.plainText || ''),
      meta: doc.meta || {},
    };
  }

  function historySize(entry) {
    try {
      return new TextEncoder().encode(JSON.stringify(entry)).length;
    } catch (_error) {
      return JSON.stringify(entry).length * 2;
    }
  }

  function limitHistory(items) {
    const out = [];
    let total = 0;
    for (const item of items) {
      const size = historySize(item);
      if (out.length >= MAX_HISTORY || total + size > MAX_HISTORY_BYTES) break;
      out.push(item);
      total += size;
    }
    return out;
  }

  async function rememberDocument(doc) {
    if (!doc || !doc.url) return;
    const incoming = historyEntry(doc);
    if (historySize(incoming) > MAX_HISTORY_BYTES) return;
    const next = limitHistory([incoming].concat(state.history.filter((item) => item.url !== incoming.url)));
    state.history = next;
    await writeHistory(next);
    renderHistory();
  }

  function renderHistory() {
    const count = state.history.length;
    els.historyCount.hidden = count === 0;
    els.historyCount.textContent = String(count);
    els.historyList.replaceChildren();

    if (!count) {
      const empty = document.createElement('div');
      empty.className = 'history-empty';
      empty.textContent = '还没有提取记录';
      els.historyList.append(empty);
      return;
    }

    for (const item of state.history) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'history-item';

      const copy = document.createElement('span');
      copy.className = 'history-item-copy';
      const title = document.createElement('span');
      title.className = 'history-item-title';
      title.textContent = item.title || '未命名文档';
      const meta = document.createElement('span');
      meta.className = 'history-item-meta';
      let hostname = '';
      try { hostname = new URL(item.url).hostname; } catch (_error) {}
      meta.textContent = [hostname, formatDate(item.meta && item.meta.extractedAt)].filter(Boolean).join(' · ');
      copy.append(title, meta);

      const stats = document.createElement('span');
      stats.className = 'history-item-stats';
      stats.textContent = `${core.formatCount(item.stats && item.stats.charCount)} 字`;

      button.append(copy, stats);
      button.addEventListener('click', () => {
        displayDocument(item);
        toggleHistory(false);
      });
      els.historyList.append(button);
    }
  }

  function toggleHistory(force) {
    const open = typeof force === 'boolean' ? force : !state.historyOpen;
    state.historyOpen = open;
    els.historyPanel.hidden = !open;
    els.historyToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function appendInline(parent, rawText) {
    const text = String(rawText || '');
    const pattern = /!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|`([^`\n]+)`|\*([^*\n]+)\*/g;
    let cursor = 0;
    let match;

    while ((match = pattern.exec(text))) {
      if (match.index > cursor) parent.append(document.createTextNode(text.slice(cursor, match.index)));
      if (match[1] !== undefined && match[2] !== undefined) {
        const token = document.createElement('span');
        token.className = 'image-token';
        token.textContent = `[${match[1] || '图片'}]`;
        token.title = match[2];
        parent.append(token);
      } else if (match[3] !== undefined && match[4] !== undefined) {
        const label = match[3];
        const href = match[4];
        if (/^(https?:|mailto:)/i.test(href)) {
          const link = document.createElement('a');
          link.href = href;
          link.target = '_blank';
          link.rel = 'noreferrer noopener';
          link.textContent = label;
          parent.append(link);
        } else {
          parent.append(document.createTextNode(label));
        }
      } else if (match[5] !== undefined) {
        const strong = document.createElement('strong');
        appendInline(strong, match[5]);
        parent.append(strong);
      } else if (match[6] !== undefined) {
        const del = document.createElement('del');
        appendInline(del, match[6]);
        parent.append(del);
      } else if (match[7] !== undefined) {
        const code = document.createElement('code');
        code.textContent = match[7];
        parent.append(code);
      } else if (match[8] !== undefined) {
        const em = document.createElement('em');
        appendInline(em, match[8]);
        parent.append(em);
      }
      cursor = pattern.lastIndex;
    }

    if (cursor < text.length) parent.append(document.createTextNode(text.slice(cursor)));
  }

  function appendRichText(parent, rawText) {
    const lines = String(rawText || '').split('\n');
    lines.forEach((line, index) => {
      if (index > 0) parent.append(document.createElement('br'));
      appendInline(parent, line);
    });
  }

  function renderTable(block) {
    const wrapper = document.createElement('div');
    wrapper.className = 'table-scroll';
    const table = document.createElement('table');
    const rows = Array.isArray(block.rows) ? block.rows : [];
    if (!rows.length) return wrapper;

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    rows[0].forEach((cell) => {
      const th = document.createElement('th');
      th.textContent = cell || '';
      headRow.append(th);
    });
    thead.append(headRow);
    table.append(thead);

    if (rows.length > 1) {
      const tbody = document.createElement('tbody');
      rows.slice(1).forEach((row) => {
        const tr = document.createElement('tr');
        row.forEach((cell) => {
          const td = document.createElement('td');
          td.textContent = cell || '';
          tr.append(td);
        });
        tbody.append(tr);
      });
      table.append(tbody);
    }

    wrapper.append(table);
    return wrapper;
  }

  function renderReadingView(container) {
    const blocks = state.doc.blocks || [];
    const wrapper = document.createElement('article');
    wrapper.className = 'reading-view';

    if (!blocks.length) {
      const fallback = document.createElement('pre');
      fallback.className = 'plain-view';
      fallback.textContent = state.doc.plainText || '';
      return fallback;
    }

    for (const block of blocks) {
      const type = block.type || 'paragraph';

      if (type === 'heading') {
        const level = Math.max(1, Math.min(6, Number(block.level) || 2));
        const heading = document.createElement(`h${Math.min(6, level + 1)}`);
        heading.className = `reading-block block-heading heading-${level}`;
        appendInline(heading, block.text || '');
        wrapper.append(heading);
        continue;
      }

      if (type === 'bullet' || type === 'ordered' || type === 'todo') {
        const row = document.createElement('div');
        row.className = 'reading-block block-list';
        row.style.setProperty('--depth', String(Math.max(0, Math.min(8, Number(block.depth) || 0))));
        const marker = document.createElement('span');
        const content = document.createElement('div');
        content.className = 'list-content';

        if (type === 'todo') {
          marker.className = `todo-box${block.checked ? ' checked' : ''}`;
          marker.textContent = block.checked ? '✓' : '';
          marker.setAttribute('aria-label', block.checked ? '已完成' : '未完成');
        } else {
          marker.className = 'list-marker';
          marker.textContent = type === 'ordered' ? `${Number(block.index) || 1}.` : '•';
        }

        appendRichText(content, block.text || '');
        row.append(marker, content);
        wrapper.append(row);
        continue;
      }

      if (type === 'quote' || type === 'callout') {
        const quote = document.createElement('blockquote');
        quote.className = 'reading-block block-quote';
        appendRichText(quote, block.text || '');
        wrapper.append(quote);
        continue;
      }

      if (type === 'code') {
        const codeBox = document.createElement('div');
        codeBox.className = 'reading-block block-code';
        const head = document.createElement('div');
        head.className = 'code-head';
        const language = document.createElement('span');
        language.textContent = block.language || 'code';
        const label = document.createElement('span');
        label.textContent = '代码';
        head.append(language, label);
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = block.text || '';
        pre.append(code);
        codeBox.append(head, pre);
        wrapper.append(codeBox);
        continue;
      }

      if (type === 'divider') {
        const divider = document.createElement('hr');
        divider.className = 'block-divider';
        wrapper.append(divider);
        continue;
      }

      if (type === 'table') {
        wrapper.append(renderTable(block));
        continue;
      }

      const paragraph = document.createElement('p');
      paragraph.className = 'reading-block block-paragraph';
      appendRichText(paragraph, block.text || '');
      wrapper.append(paragraph);
    }

    return wrapper;
  }

  function renderPreview(options) {
    const settings = options || {};
    const previousScroll = settings.preserveScroll ? els.preview.scrollTop : 0;
    els.preview.replaceChildren();
    state.matches = [];
    state.currentMatch = -1;

    if (!state.doc) return;

    if (state.view === 'reading') {
      els.preview.append(renderReadingView());
    } else {
      const pre = document.createElement('pre');
      pre.className = state.view === 'markdown' ? 'raw-view' : 'plain-view';
      pre.textContent = state.view === 'markdown' ? (state.doc.markdown || '') : (state.doc.plainText || '');
      els.preview.append(pre);
    }

    els.preview.scrollTop = previousScroll;
    applySearch(settings.query !== undefined ? settings.query : els.searchInput.value);
  }

  function clearHighlights() {
    els.preview.querySelectorAll('mark.search-hit').forEach((mark) => {
      const parent = mark.parentNode;
      if (!parent) return;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize();
    });
  }

  function setActiveMatch(index) {
    if (!state.matches.length) {
      state.currentMatch = -1;
      els.matchCount.textContent = '';
      els.prevMatchBtn.disabled = true;
      els.nextMatchBtn.disabled = true;
      return;
    }

    const normalized = (index + state.matches.length) % state.matches.length;
    state.matches.forEach((mark, matchIndex) => {
      mark.classList.toggle('current', matchIndex === normalized);
    });
    state.currentMatch = normalized;
    els.matchCount.textContent = `${normalized + 1}/${state.matches.length}`;
    els.prevMatchBtn.disabled = false;
    els.nextMatchBtn.disabled = false;
    state.matches[normalized].scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  }

  function applySearch(queryValue) {
    const query = String(queryValue || '').trim();
    els.clearSearchBtn.hidden = !String(queryValue || '');
    clearHighlights();
    state.matches = [];
    state.currentMatch = -1;

    if (!query) {
      els.matchCount.textContent = '';
      els.prevMatchBtn.disabled = true;
      els.nextMatchBtn.disabled = true;
      return;
    }

    const needle = query.toLowerCase();
    const walker = document.createTreeWalker(els.preview, 4, null);
    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) {
      if (!node.nodeValue || !node.nodeValue.trim()) continue;
      const parentTag = node.parentElement && node.parentElement.tagName;
      if (/^(SCRIPT|STYLE|MARK|TEXTAREA)$/.test(parentTag)) continue;
      if (node.nodeValue.toLowerCase().includes(needle)) textNodes.push(node);
    }

    let matchIndex = 0;
    for (const textNode of textNodes) {
      const value = textNode.nodeValue;
      const lower = value.toLowerCase();
      let cursor = 0;
      let found = lower.indexOf(needle, cursor);
      if (found === -1) continue;
      const fragment = document.createDocumentFragment();
      while (found !== -1) {
        if (found > cursor) fragment.append(document.createTextNode(value.slice(cursor, found)));
        const mark = document.createElement('mark');
        mark.className = 'search-hit';
        mark.dataset.matchIndex = String(matchIndex);
        mark.textContent = value.slice(found, found + needle.length);
        fragment.append(mark);
        matchIndex += 1;
        cursor = found + needle.length;
        found = lower.indexOf(needle, cursor);
      }
      if (cursor < value.length) fragment.append(document.createTextNode(value.slice(cursor)));
      textNode.parentNode.replaceChild(fragment, textNode);
    }

    state.matches = Array.from(els.preview.querySelectorAll('mark.search-hit'));
    if (state.matches.length) setActiveMatch(0);
    else {
      els.matchCount.textContent = '0/0';
      els.prevMatchBtn.disabled = true;
      els.nextMatchBtn.disabled = true;
    }
  }

  function scheduleSearch() {
    clearTimeout(state.searchTimer);
    const query = els.searchInput.value;
    state.searchTimer = setTimeout(() => {
      renderPreview({ query, preserveScroll: true });
    }, 110);
  }

  function setView(view) {
    state.view = view;
    els.viewTabs.forEach((tab) => {
      const active = tab.dataset.view === view;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    els.preview.scrollTop = 0;
    renderPreview({ query: els.searchInput.value });
  }

  function displayDocument(doc) {
    if (!doc) return;
    const normalized = Object.assign({}, doc);
    normalized.blocks = Array.isArray(normalized.blocks) ? normalized.blocks : [];
    if (!normalized.stats) normalized.stats = core.countStats(normalized.blocks, normalized.plainText || '');
    state.doc = normalized;
    hideError();
    els.emptyPanel.hidden = true;
    els.workspace.hidden = false;
    els.docTitle.textContent = normalized.title || '未命名文档';
    els.docStats.textContent = formatMetaLine(normalized);

    let hostname = '';
    try { hostname = new URL(normalized.url).hostname; } catch (_error) {}
    els.sourceLabel.textContent = hostname || '页面正文';
    els.docTime.textContent = normalized.meta && normalized.meta.extractedAt ? `${formatDate(normalized.meta.extractedAt)} 提取` : '';

    els.searchInput.value = '';
    els.matchCount.textContent = '';
    state.view = 'reading';
    els.viewTabs.forEach((tab) => {
      const active = tab.dataset.view === 'reading';
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    els.preview.scrollTop = 0;
    renderPreview({ query: '' });
    rememberDocument(normalized);
  }

  async function copyText(text, successMessage) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error('clipboard unavailable');
      }
    } catch (_error) {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      document.body.append(area);
      area.select();
      let copied = false;
      try { copied = document.execCommand('copy'); } catch (_copyError) {}
      area.remove();
      if (!copied) {
        showToast('复制失败，请手动选择正文复制');
        return;
      }
    }
    showToast(successMessage);
  }

  function downloadMarkdown() {
    if (!state.doc) return;
    const blob = new Blob([state.doc.markdown || ''], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = core.makeFileName(state.doc.title);
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('已下载 Markdown');
  }

  function openSourceDocument() {
    if (!state.doc || !state.doc.url) return;
    if (hasExtensionApi && chrome.tabs && chrome.tabs.create) {
      const options = { url: state.doc.url, active: true };
      if (Number.isInteger(state.windowId)) options.windowId = state.windowId;
      chrome.tabs.create(options);
    } else {
      window.open(state.doc.url, '_blank', 'noopener,noreferrer');
    }
  }

  async function runRequest(request, preparingMessage) {
    if (state.busy) return;
    hideError();
    showFieldHint('');
    setBusy(true);
    updateProgress({ stage: 'opening', message: preparingMessage, percent: 8 });

    try {
      const result = await request();
      if (result && result.ok) {
        displayDocument(result);
      } else {
        showError(result && result.error ? result.error : { code: 'UNKNOWN', message: '没有返回有效结果。' });
      }
    } catch (error) {
      showError({
        code: 'REQUEST_FAILED',
        message: error && error.message ? error.message : '无法连接扩展后台，请重新打开侧边栏后再试。',
      });
    } finally {
      setBusy(false);
    }
  }

  function extractFromInput() {
    if (state.busy) return;
    const parsed = core.parseFeishuUrl(els.urlInput.value);
    if (!parsed.ok) {
      showFieldHint(parsed.message);
      els.urlInput.focus();
      return;
    }
    if (!hasExtensionApi) {
      showError({ code: 'NO_EXTENSION_API', message: '请将本目录作为 Chrome 扩展加载后使用提取功能。' });
      return;
    }
    els.urlInput.value = parsed.canonical;
    updateClearInput();
    runRequest(
      () => chrome.runtime.sendMessage({ type: 'FEISHU_EASY_EXTRACT_URL', url: parsed.canonical, windowId: state.windowId }),
      '正在打开文档…'
    );
  }

  function extractFromCurrentTab() {
    if (state.busy) return;
    if (!hasExtensionApi) {
      showError({ code: 'NO_EXTENSION_API', message: '请将本目录作为 Chrome 扩展加载后使用提取功能。' });
      return;
    }
    runRequest(
      () => chrome.runtime.sendMessage({ type: 'FEISHU_EASY_EXTRACT_CURRENT', windowId: state.windowId }),
      '正在读取当前页面…'
    );
  }

  function updateClearInput() {
    els.clearInputBtn.hidden = !els.urlInput.value;
  }

  function bindEvents() {
    els.urlForm.addEventListener('submit', (event) => {
      event.preventDefault();
      extractFromInput();
    });
    els.urlInput.addEventListener('input', () => {
      updateClearInput();
      showFieldHint('');
    });
    els.clearInputBtn.addEventListener('click', () => {
      els.urlInput.value = '';
      updateClearInput();
      showFieldHint('');
      els.urlInput.focus();
    });
    els.currentBtn.addEventListener('click', extractFromCurrentTab);
    els.dismissErrorBtn.addEventListener('click', hideError);
    els.historyToggle.addEventListener('click', () => toggleHistory());
    els.clearHistoryBtn.addEventListener('click', async () => {
      state.history = [];
      await writeHistory([]);
      renderHistory();
      showToast('最近记录已清空');
    });

    els.viewTabs.forEach((tab) => tab.addEventListener('click', () => setView(tab.dataset.view)));
    els.copyMdBtn.addEventListener('click', () => {
      if (state.doc) copyText(state.doc.markdown || '', '已复制 Markdown');
    });
    els.copyTextBtn.addEventListener('click', () => {
      if (state.doc) copyText(state.doc.plainText || '', '已复制纯文本');
    });
    els.downloadBtn.addEventListener('click', downloadMarkdown);
    els.openSourceBtn.addEventListener('click', openSourceDocument);

    els.searchInput.addEventListener('input', scheduleSearch);
    els.searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (state.matches.length) setActiveMatch(state.currentMatch + (event.shiftKey ? -1 : 1));
      } else if (event.key === 'Escape') {
        els.searchInput.value = '';
        renderPreview({ query: '', preserveScroll: true });
        els.searchInput.blur();
      }
    });
    els.clearSearchBtn.addEventListener('click', () => {
      els.searchInput.value = '';
      renderPreview({ query: '', preserveScroll: true });
      els.searchInput.focus();
    });
    els.prevMatchBtn.addEventListener('click', () => setActiveMatch(state.currentMatch - 1));
    els.nextMatchBtn.addEventListener('click', () => setActiveMatch(state.currentMatch + 1));

    document.addEventListener('keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        els.searchInput.focus();
        els.searchInput.select();
      }
    });

    if (hasExtensionApi && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((message) => {
        if (message && message.type === 'FEISHU_EASY_PROGRESS') updateProgress(message);
      });
    }
  }

  function demoDocument() {
    const blocks = [
      { type: 'heading', level: 1, text: '基于 HTN 的 NPC 行为调度方案' },
      { type: 'paragraph', text: '本文说明如何把 **层次任务网络（HTN）** 与 GOAP 结合，在保持可解释性的同时，让 NPC 能在开放环境中重新规划行动。' },
      { type: 'heading', level: 2, text: '核心模块' },
      { type: 'bullet', text: '任务分解器：从复合任务生成原子动作序列。', depth: 0 },
      { type: 'bullet', text: '世界状态缓存：按帧同步关键事实，避免重复查询。', depth: 0 },
      { type: 'ordered', text: '收集当前目标与可用资源。', index: 1, depth: 0 },
      { type: 'ordered', text: '运行 HTN 规划并评估失败代价。', index: 2, depth: 0 },
      { type: 'todo', text: '补充行为树中断条件。', checked: true, depth: 0 },
      { type: 'quote', text: '规划器只负责生成候选行动，最终执行仍由行为树接管。' },
      { type: 'code', language: 'typescript', text: 'const plan = planner.solve(rootTask, worldState);\nif (!plan.ok) fallbackToUtilityAI(npc);' },
      { type: 'table', rows: [['模块', '职责', '刷新频率'], ['HTN Planner', '任务分解与回退', '事件驱动'], ['Blackboard', '共享世界状态', '每帧']] },
      { type: 'heading', level: 2, text: '落地建议' },
      { type: 'paragraph', text: '先接入 `Blackboard` 与任务分解器，再用录制回放验证复杂场景下的规划稳定性。' },
    ];
    const title = '基于 HTN 的 NPC 行为调度方案';
    const markdown = core.buildMarkdown(blocks, title);
    const plainText = core.buildPlainText(blocks, title);
    return {
      ok: true,
      title,
      url: 'https://example.feishu.cn/wiki/DemoTokenForPreview',
      markdown,
      plainText,
      blocks,
      stats: core.countStats(blocks, plainText),
      meta: { extractedAt: new Date().toISOString(), hostname: 'example.feishu.cn', source: 'demo' },
    };
  }

  async function init() {
    bindEvents();
    renderHistory();
    state.history = await readHistory();
    renderHistory();

    if (hasExtensionApi && chrome.windows && chrome.windows.getCurrent) {
      try {
        const win = await chrome.windows.getCurrent();
        state.windowId = win.id;
      } catch (_error) {}
    }

    if (new URLSearchParams(location.search).has('demo')) {
      displayDocument(demoDocument());
    }
  }

  globalThis.__feishuEasyLoadDemo = () => displayDocument(demoDocument());
  globalThis.__feishuEasyState = state;
  init();
})();
