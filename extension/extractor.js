/* Author: JunTroy | Website: https://www.junnote.cn */
(function () {
  if (globalThis.__FEISHU_EASY_LOADED__) return;
  globalThis.__FEISHU_EASY_LOADED__ = true;

  const core = globalThis.FeishuEasyCore;
  const UI_TAGS = new Set([
    'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE',
    'SVG', 'CANVAS', 'VIDEO', 'AUDIO'
  ]);
  const UI_ROLES = /^(toolbar|navigation|menu|menubar|menuitem|dialog|alertdialog|tooltip|tablist|tab|complementary)$/i;
  const UI_CLASS_RE = /(?:^|[\s_-])(toolbar|sidebar|outline|catalog|comments?|breadcrumb|popover|dropdown|modal|dialog|navigation|titlebar|tooltip|avatar|user-info|floating-menu|editor-toolbar|doc-header|wiki-header)(?:[\s_-]|$)/i;
  const BLOCK_CLASS_RE = /(?:^|[\s_-])(docx|editor|doc|page)[\s_-]*(?:block|paragraph|line)|(?:^|[\s_-])(heading[1-9]|bullet|ordered|quote|code-block|todo|list-item|callout|divider|table-block)(?:[\s_-]|$)/i;
  const NUMERIC_BLOCK_TYPES = {
    1: 'page', 2: 'paragraph', 3: 'heading:1', 4: 'heading:2', 5: 'heading:3',
    6: 'heading:4', 7: 'heading:5', 8: 'heading:6', 9: 'heading:7', 10: 'heading:8',
    11: 'heading:9', 12: 'bullet', 13: 'ordered', 14: 'code', 15: 'quote', 17: 'todo',
    22: 'divider', 27: 'image', 31: 'table'
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function postProgress(payload) {
    try {
      if (globalThis.chrome && chrome.runtime && chrome.runtime.id) {
        const pending = chrome.runtime.sendMessage(Object.assign({ type: 'FEISHU_EASY_PROGRESS' }, payload));
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      }
    } catch (_error) {
      // Progress reporting is optional.
    }
  }

  function isLoginPage() {
    const host = location.hostname.toLowerCase();
    const title = String(document.title || '').trim();
    return (host.startsWith('accounts.') && core.isAllowedFeishuHost(host))
      || /accounts\/page\/login/i.test(location.pathname)
      || /^(?:飞书|Feishu|Lark)\s*[-–—|]\s*(?:登录|Log\s*in)$/i.test(title)
      || /^(?:登录|Log\s*in)\s*[-–—|]\s*(?:飞书|Feishu|Lark)$/i.test(title);
  }

  function getDocuments() {
    const docs = [];
    const visit = (doc) => {
      if (!doc || docs.includes(doc)) return;
      docs.push(doc);
      let frames = [];
      try { frames = Array.from(doc.querySelectorAll('iframe')); } catch (_error) {}
      for (const frame of frames) {
        try {
          if (frame.contentDocument) visit(frame.contentDocument);
        } catch (_error) {
          // Cross-origin frame: the declared content script handles it separately if needed.
        }
      }
    };
    visit(document);
    return docs;
  }

  function walkElements(root, callback) {
    if (!root) return;
    const doc = root.ownerDocument || root;
    if (!doc || typeof doc.createTreeWalker !== 'function') return;
    let walker;
    try {
      walker = doc.createTreeWalker(root, 1);
    } catch (_error) {
      return;
    }

    let node = walker.currentNode;
    while (node) {
      if (node !== root) callback(node);
      if (node.shadowRoot) walkElements(node.shadowRoot, callback);
      node = walker.nextNode();
    }
  }

  function getStyle(el) {
    try {
      const win = el.ownerDocument && el.ownerDocument.defaultView;
      return win ? win.getComputedStyle(el) : null;
    } catch (_error) {
      return null;
    }
  }

  function isHidden(el) {
    if (!el || el.hidden || el.getAttribute('aria-hidden') === 'true') return true;
    const style = getStyle(el);
    return Boolean(style && (style.display === 'none' || style.visibility === 'hidden'));
  }

  function isUiElement(el) {
    if (!el) return true;
    if (UI_TAGS.has(el.tagName)) return true;
    const role = el.getAttribute && (el.getAttribute('role') || '');
    if (UI_ROLES.test(role)) return true;
    const tag = el.tagName;
    if (tag === 'ASIDE' || tag === 'NAV' || tag === 'HEADER' || tag === 'FOOTER') return true;
    const idClass = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''}`;
    return UI_CLASS_RE.test(idClass);
  }

  function isInsideUi(el, stopAt) {
    let current = el;
    while (current && current !== stopAt) {
      if (isUiElement(current) || isHidden(current)) return true;
      current = current.parentElement;
    }
    return false;
  }

  function getAttr(el, names) {
    if (!el || typeof el.getAttribute !== 'function') return '';
    for (const name of names) {
      const value = el.getAttribute(name);
      if (value !== null && value !== '') return String(value);
    }
    return '';
  }

  function getBlockId(el) {
    return getAttr(el, ['data-block-id', 'data-node-id', 'data-record-id', 'data-blockid']);
  }

  function getRawBlockType(el) {
    let raw = getAttr(el, ['data-block-type', 'data-node-type', 'data-type', 'data-blocktype']).toLowerCase();
    if (NUMERIC_BLOCK_TYPES[raw]) raw = NUMERIC_BLOCK_TYPES[raw];
    if (raw) return raw;

    const tokenText = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''}`.toLowerCase();
    const headingClass = tokenText.match(/(?:heading|head)[\s_-]*([1-9])/);
    if (headingClass) return `heading:${headingClass[1]}`;
    if (/code[\s_-]*block|codeblock/.test(tokenText)) return 'code';
    if (/quote[\s_-]*block|blockquote/.test(tokenText)) return 'quote';
    if (/todo[\s_-]*block|task[\s_-]*list/.test(tokenText)) return 'todo';
    if (/ordered[\s_-]*block|numbered[\s_-]*list/.test(tokenText)) return 'ordered';
    if (/bullet[\s_-]*block|unordered[\s_-]*list/.test(tokenText)) return 'bullet';
    if (/table[\s_-]*(?:block|wrapper|container)/.test(tokenText)) return 'table';
    if (/divider|separator/.test(tokenText)) return 'divider';
    return '';
  }

  function isStrongBlock(el) {
    if (!el || isUiElement(el)) return false;
    if (getBlockId(el)) return true;
    const raw = getRawBlockType(el);
    if (raw) return true;
    const role = (el.getAttribute('role') || '').toLowerCase();
    if (/^(heading|listitem|code|blockquote|table|row|cell|paragraph)$/.test(role)) return true;
    return BLOCK_CLASS_RE.test(typeof el.className === 'string' ? el.className : '');
  }

  function isSemanticBlock(el) {
    if (isUiElement(el)) return false;
    const tag = el.tagName;
    if (/^H[1-6]$/.test(tag) || tag === 'P' || tag === 'PRE' || tag === 'BLOCKQUOTE' || tag === 'TABLE' || tag === 'LI') return true;
    const role = (el.getAttribute('role') || '').toLowerCase();
    return /^(heading|listitem|code|blockquote|table)$/.test(role);
  }

  function findFallbackRoot(doc) {
    let best = null;
    let bestScore = 0;
    walkElements(doc, (el) => {
      if (isUiElement(el) || isHidden(el)) return;
      if (!/^(MAIN|ARTICLE|SECTION|DIV)$/.test(el.tagName)) return;
      const rect = el.getBoundingClientRect();
      if (rect.width < 240 || rect.height < 120) return;
      const text = (el.innerText || el.textContent || '').trim();
      if (text.length < 60) return;
      const tokenText = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''}`;
      const hint = /(?:doc|editor|article|content|page|reader)[\s_-]*(?:body|content|container|main)?/i.test(tokenText) ? 3000 : 0;
      const controls = el.querySelectorAll('button,input,textarea,select').length;
      const links = el.querySelectorAll('a').length;
      const score = text.length + hint - controls * 60 - links * 8;
      if (score > bestScore && el !== doc.body && el !== doc.documentElement) {
        best = el;
        bestScore = score;
      }
    });
    return best || doc.body || doc.documentElement;
  }

  function findContentRoot(doc) {
    const strong = [];
    const semantic = [];
    walkElements(doc, (el) => {
      if (isUiElement(el) || isHidden(el)) return;
      if (isStrongBlock(el)) strong.push(el);
      else if (isSemanticBlock(el)) semantic.push(el);
    });

    const pool = strong.length ? strong : semantic;
    if (!pool.length) {
      return { doc, root: findFallbackRoot(doc), strongCount: 0, poolCount: 0, fallback: true };
    }

    const counts = new Map();
    const add = (el, weight, depth) => {
      const prev = counts.get(el) || { count: 0, weight: 0, depth };
      prev.count += 1;
      prev.weight += weight;
      if (depth < prev.depth) prev.depth = depth;
      counts.set(el, prev);
    };

    for (const block of pool) {
      const weight = Math.max(1, Math.min(1000, (block.innerText || block.textContent || '').trim().length));
      let current = block;
      for (let depth = 0; current && depth < 12; depth += 1) {
        if (current !== doc.body && current !== doc.documentElement) add(current, weight, depth);
        current = current.parentElement;
      }
    }

    let best = null;
    let bestScore = -1;
    for (const [el, info] of counts.entries()) {
      if (isUiElement(el) || el === doc.body || el === doc.documentElement) continue;
      const tokenText = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''}`;
      const hint = /(?:doc|editor|article|content|page|reader|editor-kap)/i.test(tokenText) ? 2200 : 0;
      const score = info.count * 100000 + Math.min(info.weight, 40000) + hint - info.depth * 80;
      if (score > bestScore) {
        best = el;
        bestScore = score;
      }
    }

    return {
      doc,
      root: best || findFallbackRoot(doc),
      strongCount: strong.length,
      poolCount: pool.length,
      fallback: !strong.length,
    };
  }

  function cleanInlineText(text) {
    return String(text || '')
      .replace(/[\u200B-\u200F\u2060-\u206F\uFEFF]/g, '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function resolveUrl(href, base) {
    try {
      const url = new URL(href, base);
      if (/^(https?:|mailto:)$/i.test(url.protocol)) return url.href;
    } catch (_error) {}
    return '';
  }

  function getImageSource(img) {
    if (!img) return '';
    const direct = img.currentSrc || img.src || img.getAttribute('src') || '';
    if (/^(https?:|data:image\/)/i.test(direct)) return direct;
    const lazy = img.getAttribute('data-src')
      || img.getAttribute('data-original')
      || img.getAttribute('data-lazy-src')
      || '';
    if (/^(https?:|data:image\/)/i.test(lazy)) return lazy;
    const srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset') || '';
    const first = srcset.split(',')[0].trim().split(/\s+/)[0] || '';
    return /^(https?:|data:image\/)/i.test(first) ? first : '';
  }

  function inlineMarkdown(el, skipSet) {
    const skip = skipSet || new Set();

    const walk = (node, insideCode) => {
      if (!node) return '';
      if (node.nodeType === 3) {
        return String(node.nodeValue || '').replace(/\u00a0/g, ' ');
      }
      if (node.nodeType !== 1) return '';
      if (node !== el && (skip.has(node) || isUiElement(node) || isHidden(node))) return '';

      const tag = node.tagName;
      const children = () => Array.from(node.childNodes).map((child) => walk(child, insideCode || tag === 'CODE' || tag === 'PRE')).join('');

      if (tag === 'BR') return '\n';
      if (tag === 'UL' || tag === 'OL') return '';
      if (tag === 'IMG') {
        const src = getImageSource(node);
        const alt = node.getAttribute('alt') || '图片';
        if (src) return `![${alt.replace(/]/g, '')}](${src})`;
        return `[${alt || '图片'}]`;
      }

      const inner = children();
      if (!inner.trim()) return inner;

      if (tag === 'A') {
        const href = resolveUrl(node.getAttribute('href') || node.href || '', node.ownerDocument.baseURI);
        const label = cleanInlineText(inner);
        if (!href || !label || label === href) return inner;
        return `[${label.replace(/[[\]]/g, '\\$&')}](${href})`;
      }
      if (!insideCode && /^(STRONG|B)$/.test(tag)) return `**${inner}**`;
      if (!insideCode && /^(EM|I)$/.test(tag)) return `*${inner}*`;
      if (!insideCode && /^(DEL|S|STRIKE)$/.test(tag)) return `~~${inner}~~`;
      if (!insideCode && tag === 'CODE') return `\`${inner.replace(/`/g, '\\`')}\``;
      if (!insideCode && /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(tag)) return '';

      const display = (getStyle(node) || {}).display;
      if (node !== el && /^(block|flex|grid|list-item|table-row)$/.test(display || '') && !/^[ \n]*$/.test(inner)) {
        return `${inner}\n`;
      }
      return inner;
    };

    return cleanInlineText(Array.from(el.childNodes).map((child) => walk(child, false)).join(''));
  }

  function detectType(el) {
    const raw = getRawBlockType(el);
    const role = (el.getAttribute('role') || '').toLowerCase();
    const tag = el.tagName;

    if (raw) {
      if (/^(page|root|document|container)$/.test(raw)) return { type: 'container' };
      if (/^heading/.test(raw)) {
        const match = raw.match(/([1-9])/);
        return { type: 'heading', level: match ? Number(match[1]) : 2 };
      }
      if (/bullet|unordered/.test(raw)) return { type: 'bullet' };
      if (/ordered|number/.test(raw)) return { type: 'ordered' };
      if (/todo|task|check/.test(raw)) return { type: 'todo' };
      if (/code/.test(raw)) return { type: 'code', language: getAttr(el, ['data-language', 'data-lang']) };
      if (/quote|callout/.test(raw)) return { type: raw.includes('callout') ? 'callout' : 'quote' };
      if (/divider|separator|line/.test(raw)) return { type: 'divider' };
      if (/table/.test(raw)) return { type: 'table' };
      if (/image|img|picture/.test(raw)) return { type: 'image' };
      if (/file|attachment|sheet|bitable|mind|whiteboard|diagram/.test(raw)) return { type: raw };
      if (/text|paragraph|body/.test(raw)) return { type: 'paragraph' };
    }

    if (/^H[1-6]$/.test(tag) || role === 'heading') {
      const level = Number(el.getAttribute('aria-level')) || (tag.match(/\d/) ? Number(tag.match(/\d/)[0]) : 2);
      return { type: 'heading', level: Math.max(1, Math.min(9, level)) };
    }
    if (tag === 'PRE' || role === 'code') return { type: 'code', language: getAttr(el, ['data-language', 'data-lang']) };
    if (tag === 'BLOCKQUOTE' || role === 'blockquote') return { type: 'quote' };
    if (tag === 'TABLE' || /^(table|grid)$/.test(role)) return { type: 'table' };
    if (tag === 'HR') return { type: 'divider' };
    if (tag === 'LI' || role === 'listitem') {
      const list = el.closest && el.closest('ol,ul,[role="list"]');
      if (el.querySelector && el.querySelector('input[type="checkbox"],[role="checkbox"]')) return { type: 'todo' };
      if (list && list.tagName === 'OL') return { type: 'ordered' };
      return { type: 'bullet' };
    }

    const tokenText = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''}`.toLowerCase();
    if (/todo|task|checkbox/.test(tokenText)) return { type: 'todo' };
    if (/code/.test(tokenText)) return { type: 'code', language: getAttr(el, ['data-language', 'data-lang']) };
    if (/quote|callout/.test(tokenText)) return { type: tokenText.includes('callout') ? 'callout' : 'quote' };
    if (/divider|separator/.test(tokenText)) return { type: 'divider' };

    const style = getStyle(el);
    const fontSize = style ? parseFloat(style.fontSize) || 0 : 0;
    const weight = style ? Number(style.fontWeight) || (style.fontWeight === 'bold' ? 700 : 0) : 0;
    if (fontSize >= 22 && weight >= 600) return { type: 'heading', level: 1 };
    if (fontSize >= 18 && weight >= 600) return { type: 'heading', level: 2 };
    return { type: 'paragraph' };
  }

  function estimateDepth(el, root, blockType) {
    if (!/^(bullet|ordered|todo)$/.test(blockType)) return 0;
    const explicit = Number(getAttr(el, ['data-indent', 'data-level', 'data-depth']));
    if (Number.isFinite(explicit) && explicit > 0) return Math.min(8, explicit);
    let depth = 0;
    let current = el.parentElement;
    let guard = 0;
    while (current && current !== root && guard < 20) {
      if ((isStrongBlock(current) || isSemanticBlock(current)) && !isUiElement(current)) {
        const type = detectType(current).type;
        if (/^(bullet|ordered|todo)$/.test(type)) depth += 1;
      }
      current = current.parentElement;
      guard += 1;
    }
    return Math.min(8, depth);
  }

  function extractTable(el) {
    let rows = [];
    const table = el.tagName === 'TABLE' ? el : el.querySelector('table');
    if (table) {
      rows = Array.from(table.querySelectorAll('tr')).map((tr) => Array.from(tr.querySelectorAll(':scope > th, :scope > td')).map((cell) => cleanInlineText(cell.innerText || cell.textContent || '')));
    }
    if (!rows.length) {
      const rowEls = Array.from(el.querySelectorAll('[role="row"],[data-row-id]')).filter((row) => !isUiElement(row));
      rows = rowEls.map((row) => {
        const cells = Array.from(row.querySelectorAll('[role="cell"],[role="columnheader"],[role="gridcell"],[data-cell-id]'));
        const source = cells.length ? cells : Array.from(row.children || []);
        return source.map((cell) => cleanInlineText(cell.innerText || cell.textContent || ''));
      }).filter((row) => row.some(Boolean));
    }
    if (!rows.length) {
      const text = cleanInlineText(el.innerText || el.textContent || '');
      rows = text ? text.split('\n').map((line) => [line.trim()]) : [];
    }
    const width = Math.max(1, ...rows.map((row) => row.length));
    return rows.filter((row) => row.some(Boolean)).map((row) => {
      const copy = row.slice(0, width);
      while (copy.length < width) copy.push('');
      return copy;
    });
  }

  function extractImage(el) {
    const img = el.tagName === 'IMG' ? el : el.querySelector('img');
    if (!img) return '[图片]';
    const src = getImageSource(img);
    const alt = (img.getAttribute('alt') || '图片').replace(/]/g, '');
    if (src) return `![${alt}](${src})`;
    return '[图片]';
  }

  function getBlockPosition(el, scrollContext) {
    try {
      const rect = el.getBoundingClientRect();
      if (scrollContext.kind === 'window') return window.scrollY + rect.top;
      const base = scrollContext.element.getBoundingClientRect().top;
      return scrollContext.element.scrollTop + rect.top - base;
    } catch (_error) {
      return 0;
    }
  }

  function serializeBlock(el, root, blockSet, scrollContext, order) {
    const detected = detectType(el);
    if (detected.type === 'container') return null;

    let block = {
      type: detected.type,
      text: '',
      level: detected.level || 0,
      depth: 0,
      top: getBlockPosition(el, scrollContext),
      order,
      id: getBlockId(el) || '',
    };

    if (detected.type === 'table') {
      block.rows = extractTable(el);
      if (!block.rows.length) return null;
      return block;
    }

    if (detected.type === 'divider') return block;
    if (detected.type === 'image') {
      block.text = extractImage(el);
      block.type = 'paragraph';
      return block;
    }
    if (detected.type === 'code') {
      block.language = detected.language || '';
      block.text = cleanInlineText(el.innerText || el.textContent || '');
      return block.text ? block : null;
    }
    if (!['paragraph', 'heading', 'bullet', 'ordered', 'quote', 'callout', 'todo'].includes(detected.type)) {
      const fallbackText = cleanInlineText(el.innerText || el.textContent || '');
      if (!fallbackText) return null;
      block.type = 'paragraph';
      block.text = fallbackText;
      return block;
    }

    block.text = inlineMarkdown(el, blockSet);
    if (detected.type === 'heading') {
      block.level = Math.max(1, Math.min(9, detected.level || 2));
      block.text = block.text.replace(/^\*\*([\s\S]+)\*\*$/, '$1').replace(/\n+/g, ' ');
    } else if (detected.type === 'bullet') {
      block.text = block.text.replace(/^[•·▪◦-]\s+/, '');
    } else if (detected.type === 'ordered') {
      block.text = block.text.replace(/^\d+[.)、]\s*/, '');
    } else if (detected.type === 'todo') {
      block.text = block.text.replace(/^\[[ xX]\]\s*|^[☐☑✓✔]\s*/, '');
      const checkbox = el.querySelector && el.querySelector('input[type="checkbox"],[role="checkbox"]');
      block.checked = Boolean(checkbox && (checkbox.checked || checkbox.getAttribute('aria-checked') === 'true'));
    }

    block.depth = estimateDepth(el, root, detected.type);
    return block.text || block.type === 'divider' ? block : null;
  }

  function scanState(state, scrollContext) {
    const root = state.root;
    if (!root || !root.isConnected) return [];

    const all = [];
    const strong = [];
    const semantic = [];
    walkElements(root, (el) => {
      if (isUiElement(el) || isHidden(el) || isInsideUi(el, root)) return;
      all.push(el);
      if (isStrongBlock(el)) strong.push(el);
      else if (isSemanticBlock(el)) semantic.push(el);
    });

    const strongSet = new Set(strong);
    const descendantCounts = new Map();
    for (const block of strong) {
      let parent = block.parentElement;
      let guard = 0;
      while (parent && guard < 60) {
        if (strongSet.has(parent)) {
          descendantCounts.set(parent, (descendantCounts.get(parent) || 0) + 1);
        }
        parent = parent.parentElement;
        guard += 1;
      }
    }

    const typeCache = new Map();
    const typeOf = (el) => {
      let detected = typeCache.get(el);
      if (!detected) {
        detected = detectType(el);
        typeCache.set(el, detected);
      }
      return detected;
    };
    const tableSet = new Set(strong.filter((el) => typeOf(el).type === 'table'));
    const insideTable = (el) => {
      let parent = el.parentElement;
      let guard = 0;
      while (parent && guard < 60) {
        if (tableSet.has(parent)) return true;
        parent = parent.parentElement;
        guard += 1;
      }
      return false;
    };

    let blocks = strong
      .filter((el) => typeOf(el).type !== 'container')
      .filter((el) => !insideTable(el))
      .filter((el) => {
        const type = typeOf(el).type;
        if (type === 'table') return true;
        const descendants = descendantCounts.get(el) || 0;
        return descendants < 6 || Boolean(inlineMarkdown(el, strongSet));
      });

    if (!blocks.length && semantic.length) {
      const semanticSet = new Set(semantic);
      blocks = semantic.filter((el) => {
        if (el.tagName === 'TABLE') return true;
        if (el.tagName === 'LI' && !el.querySelector('pre,blockquote,table')) return true;
        const hasBlockChild = Array.from(el.querySelectorAll('h1,h2,h3,h4,h5,h6,p,pre,blockquote,table,li')).some((child) => semanticSet.has(child));
        return !hasBlockChild;
      });
    }

    return blocks.map((el, index) => {
      const serialized = serializeBlock(el, root, strongSet, scrollContext, index);
      if (serialized && !serialized.text) {
        if ((serialized.type === 'heading' || serialized.type === 'paragraph') && !descendantCounts.get(el)) {
          serialized.text = cleanInlineText(el.innerText || el.textContent || '');
        }
      }
      return serialized;
    }).filter(Boolean);
  }

  function findScrollContext(root) {
    const win = root.ownerDocument && root.ownerDocument.defaultView;
    const doc = root.ownerDocument || document;
    const candidates = [];

    walkElements(doc, (el) => {
      if (!el || isUiElement(el) || isHidden(el)) return;
      const style = getStyle(el);
      if (!style || !/(auto|scroll|overlay)/.test(style.overflowY || style.overflow || '')) return;
      if (el.scrollHeight <= el.clientHeight + 60 || el.clientHeight < 160) return;
      const containsRoot = el === root || el.contains(root);
      const rect = el.getBoundingClientRect();
      if (rect.width < 240 || rect.height < 160) return;
      candidates.push({ element: el, containsRoot, scrollHeight: el.scrollHeight, area: rect.width * rect.height, rect });
    });

    candidates.sort((a, b) => {
      if (a.containsRoot !== b.containsRoot) return a.containsRoot ? -1 : 1;
      if (a.scrollHeight !== b.scrollHeight) return b.scrollHeight - a.scrollHeight;
      return a.area - b.area;
    });

    if (candidates.length) {
      const selected = candidates[0];
      return { kind: 'element', element: selected.element, rect: selected.rect };
    }

    const scrolling = doc.scrollingElement || doc.documentElement;
    if (scrolling && scrolling.scrollHeight > (win ? win.innerHeight : 0) + 60) {
      return { kind: 'window' };
    }
    return { kind: 'none' };
  }

  function scrollContextMetrics(context) {
    if (context.kind === 'window') {
      const doc = document.scrollingElement || document.documentElement;
      return { scrollTop: window.scrollY, clientHeight: window.innerHeight, scrollHeight: doc.scrollHeight };
    }
    if (context.kind === 'element') {
      return {
        scrollTop: context.element.scrollTop,
        clientHeight: context.element.clientHeight,
        scrollHeight: context.element.scrollHeight,
      };
    }
    return { scrollTop: 0, clientHeight: 1, scrollHeight: 1 };
  }

  function setScrollTop(context, value) {
    if (context.kind === 'window') {
      window.scrollTo(0, value);
    } else if (context.kind === 'element') {
      context.element.scrollTop = value;
      try { context.element.dispatchEvent(new Event('scroll', { bubbles: false })); } catch (_error) {}
    }
  }

  function classifyPageIssue(state) {
    if (isLoginPage()) {
      return { code: 'LOGIN_REQUIRED', message: '当前浏览器尚未登录飞书，请先完成登录。' };
    }
    if (!state || !state.root) return null;
    if (!state.fallback && state.strongCount > 0) return null;

    const bodyText = String((document.body && (document.body.innerText || document.body.textContent)) || '');
    const bodyCompact = cleanInlineText(bodyText);
    const titleText = cleanInlineText(document.title || '');
    const pageText = `${titleText}\n${bodyCompact}`;
    if (!pageText) return null;

    // A long page or a page with a real document title and semantic content is a document, not an error surface.
    const genericTitle = !titleText || /^(?:飞书云文档|飞书文档|Lark Docs|Feishu Docs|飞书|Feishu|Lark)$/i.test(titleText);
    const errorTitle = /(?:无权限|权限不足|无权访问|访问受限|文档不存在|已删除|无法访问|出错了|not\s+found|access\s+denied|deleted)/i.test(titleText);
    if (bodyCompact.length > 320) return null;
    if (!genericTitle && !errorTitle && state.poolCount > 0) return null;

    if (/(?:权限不足|无权(?:访问|查看|阅读)|没有(?:访问|阅读|查看)?权限|暂无(?:访问|阅读|查看)?权限|无法访问(?:该|此)?文档|申请(?:访问|阅读)?权限|请求访问权限|request\s+access|(?:don'?t|do\s+not)\s+have\s+(?:permission|access)|access\s+denied|permission\s+denied)/i.test(pageText)) {
      return {
        code: 'NO_PERMISSION',
        message: '无法读取这篇文档。请确认当前 Chrome 账号有阅读权限，或联系文档所有者开通权限。',
      };
    }

    if (/(?:文档不存在|文档已删除|内容已被删除|链接已失效|链接无效|无法找到(?:该|此)?文档|document\s+(?:not\s+found|doesn'?t\s+exist|has\s+been\s+deleted)|link\s+(?:is\s+)?invalid)/i.test(pageText)) {
      return {
        code: 'DOC_NOT_FOUND',
        message: '这篇文档不存在、已被删除，或链接已经失效。请检查链接是否正确。',
      };
    }

    if (/(?:扫码登录|验证码登录|登录飞书|飞书登录|使用飞书登录|Lark\s*Log\s*in|Sign\s+in\s+to\s+Lark)/i.test(pageText)) {
      return {
        code: 'LOGIN_REQUIRED',
        message: '当前浏览器尚未登录飞书，请先完成登录。',
      };
    }

    return null;
  }

  async function waitForContent(timeoutMs) {
    const started = Date.now();
    let state = null;
    let fallbackSince = 0;
    while (Date.now() - started < timeoutMs) {
      if (isLoginPage()) return { login: true };
      state = findContentRoot(document);
      if (!state.fallback && state.strongCount > 0) {
        const sample = (state.root.innerText || state.root.textContent || '').trim();
        if (sample.length > 10) return state;
      }

      const issue = classifyPageIssue(state);
      if (issue) return Object.assign({}, state, { issue });

      if (state.fallback && state.root) {
        const fallbackText = (state.root.innerText || state.root.textContent || '').trim();
        if (fallbackText.length > 100) {
          if (!fallbackSince) fallbackSince = Date.now();
          // App shells can contain >100 characters before the editor mounts. Give the real blocks a short grace period.
          if (Date.now() - fallbackSince >= 1600) return state;
        } else {
          fallbackSince = 0;
        }
      } else {
        fallbackSince = 0;
      }
      await sleep(300);
    }
    return state || findContentRoot(document);
  }

  function mergeBlocks(map, blocks) {
    for (const block of blocks) {
      if (!block) continue;
      const contentKey = block.type === 'table'
        ? JSON.stringify(block.rows || [])
        : `${block.type}|${block.level || 0}|${block.depth || 0}|${(block.text || '').slice(0, 120)}`;
      const key = block.id ? `id:${block.id}` : `${contentKey}|${Math.round(block.top / 3)}`;
      const previous = map.get(key);
      if (!previous || block.top < previous.top || (block.top === previous.top && contentKey.length > (previous._contentKey || '').length)) {
        block._contentKey = contentKey;
        map.set(key, block);
      }
    }
  }

  function finalizeBlocks(map) {
    const blocks = Array.from(map.values()).sort((a, b) => {
      if (Math.abs(a.top - b.top) > 1) return a.top - b.top;
      return a.order - b.order;
    });

    const result = [];
    for (const block of blocks) {
      const copy = Object.assign({}, block);
      delete copy.top;
      delete copy.order;
      delete copy.id;
      delete copy._contentKey;
      const previous = result[result.length - 1];
      const sameTable = block.type === 'table' && previous && previous.type === 'table' && JSON.stringify(block.rows) === JSON.stringify(previous.rows);
      const sameText = block.type !== 'table' && previous && previous.type === block.type && previous.text === block.text
        && Math.abs((block.top || 0) - ((previous._lastTop) || Infinity)) < 4;
      if (!sameTable && !sameText) {
        copy._lastTop = block.top;
        result.push(copy);
      }
    }

    result.forEach((block) => delete block._lastTop);
    return result;
  }

  function fallbackExtract(state) {
    const root = state && state.root;
    if (!root) return [];
    const text = cleanInlineText(root.innerText || root.textContent || '');
    if (!text) return [];
    const lines = text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
    const blocks = [];
    const seen = new Set();
    for (const line of lines) {
      const compact = line.replace(/\s+/g, ' ');
      if (!compact || seen.has(compact)) continue;
      if (/^(分享|评论|编辑|更多|目录|登录|复制链接|撤销|重做|搜索)$/.test(compact)) continue;
      seen.add(compact);
      blocks.push({ type: 'paragraph', text: compact });
    }
    return blocks;
  }

  function chooseTitle(blocks) {
    const genericTitle = /^(飞书云文档|飞书文档|Lark Docs|Feishu Docs|未命名文档)$/i;
    let title = core.cleanTitle(document.title);
    if (!title || genericTitle.test(title)) {
      const firstHeading = blocks.find((block) => block.type === 'heading' && block.text);
      title = firstHeading ? core.cleanTitle(firstHeading.text) : '未命名文档';
    }
    return core.cleanTitle(title);
  }

  async function extractDocument(options) {
    const settings = options || {};
    const startedAt = Date.now();
    if (isLoginPage()) {
      return {
        ok: false,
        error: {
          code: 'LOGIN_REQUIRED',
          message: '当前浏览器尚未登录飞书，请先在打开的页面完成登录。',
        },
      };
    }

    postProgress({ stage: 'loading', message: '正在等待正文加载…' });
    const state = await waitForContent(Number(settings.waitMs) || 15000);
    if (state && state.login) {
      return { ok: false, error: { code: 'LOGIN_REQUIRED', message: '当前浏览器尚未登录飞书，请先完成登录。' } };
    }
    if (state && state.issue) {
      return { ok: false, error: state.issue };
    }

    const finalIssue = classifyPageIssue(state);
    if (finalIssue) {
      return { ok: false, error: finalIssue };
    }

    const scrollContext = findScrollContext(state.root);
    const collected = new Map();
    const collect = () => mergeBlocks(collected, scanState(state, scrollContext));

    collect();
    if (settings.scroll !== false && scrollContext.kind !== 'none') {
      const originalScroll = scrollContextMetrics(scrollContext).scrollTop;
      let position = 0;
      let stableBottomPasses = 0;
      let iterations = 0;
      const maxIterations = Math.max(20, Math.min(140, Number(settings.maxScrollSteps) || 100));

      postProgress({ stage: 'scrolling', message: '正在滚动加载整篇文档…', percent: 5 });
      while (iterations < maxIterations) {
        const metrics = scrollContextMetrics(scrollContext);
        const maxScroll = Math.max(0, metrics.scrollHeight - metrics.clientHeight - 2);
        if (position > maxScroll) position = maxScroll;
        setScrollTop(scrollContext, position);
        await sleep(iterations === 0 ? 180 : 130);
        collect();

        const updated = scrollContextMetrics(scrollContext);
        const updatedMax = Math.max(0, updated.scrollHeight - updated.clientHeight - 2);
        const percent = updatedMax > 0 ? Math.min(96, 5 + Math.round((position / updatedMax) * 90)) : 96;
        if (iterations % 2 === 0 || position >= updatedMax) {
          postProgress({ stage: 'scrolling', message: '正在滚动加载整篇文档…', percent });
        }

        if (position >= updatedMax - 2) {
          stableBottomPasses += 1;
          position = updatedMax;
          if (stableBottomPasses >= 2) break;
        } else {
          stableBottomPasses = 0;
          const step = Math.max(280, Math.floor(updated.clientHeight * 0.72));
          position = Math.min(updatedMax, position + step);
        }
        iterations += 1;
      }

      setScrollTop(scrollContext, Math.max(0, scrollContextMetrics(scrollContext).scrollHeight));
      await sleep(220);
      collect();
      setScrollTop(scrollContext, originalScroll);
    }

    let blocks = finalizeBlocks(collected);
    let plainText = core.buildPlainText(blocks, chooseTitle(blocks), { includeTitle: false });
    const compactLength = plainText.replace(/\s/g, '').length;
    if (blocks.length === 0 || compactLength < 80) {
      const fallbackBlocks = fallbackExtract(state);
      const fallbackText = core.buildPlainText(fallbackBlocks, '', { includeTitle: false });
      const fallbackCompact = fallbackText.replace(/\s/g, '').length;
      const fallbackClearlyRicher = blocks.length === 0
        || (fallbackBlocks.length > blocks.length && fallbackCompact > compactLength * 1.2);
      if (fallbackClearlyRicher) {
        blocks = fallbackBlocks;
      }
    }

    if (!blocks.length) {
      return {
        ok: false,
        error: {
          code: 'NO_CONTENT',
          message: '页面已打开，但没有识别到可提取的正文。请确认链接指向一篇有内容的文档。',
        },
      };
    }

    postProgress({ stage: 'formatting', message: '正在整理标题、列表与表格…', percent: 98 });
    const title = chooseTitle(blocks);
    const markdown = core.buildMarkdown(blocks, title);
    plainText = core.buildPlainText(blocks, title);
    const stats = core.countStats(blocks, plainText);

    return {
      ok: true,
      title,
      url: location.href,
      markdown,
      plainText,
      blocks,
      stats,
      meta: {
        source: 'dom',
        pageTitle: document.title,
        hostname: location.hostname,
        extractedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        fallback: Boolean(state.fallback),
      },
    };
  }

  const api = { extractDocument, ready: true, isLoginPage };
  globalThis.FeishuEasyExtractor = api;

  if (globalThis.chrome && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message.type !== 'string') return false;
      if (message.type === 'FEISHU_EASY_PING') {
        sendResponse({ ok: true, ready: true, login: isLoginPage(), href: location.href });
        return false;
      }
      if (message.type === 'FEISHU_EASY_EXTRACT') {
        extractDocument(message.options).then(sendResponse).catch((error) => {
          sendResponse({
            ok: false,
            error: {
              code: 'EXTRACT_FAILED',
              message: error && error.message ? error.message : '提取文档时发生未知错误。',
            },
          });
        });
        return true;
      }
      return false;
    });
  }
})();
