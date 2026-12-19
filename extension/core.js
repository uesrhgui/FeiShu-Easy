/* Author: JunTroy | Website: https://www.junnote.cn */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.FeishuEasyCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FEISHU_HOST_SUFFIXES = ['.feishu.cn', '.larksuite.com', '.larkoffice.com'];
  const DOC_PATH_TYPES = new Set(['wiki', 'docx', 'docs', 'doc']);
  const INVISIBLE_TITLE_CHARS = /[\u200B-\u200F\u2060-\u206F\uFEFF]/g;

  function cleanTitle(value) {
    let title = String(value || '')
      .replace(INVISIBLE_TITLE_CHARS, '')
      .replace(/\s+/g, ' ')
      .trim();

    title = title
      .replace(/\s+[-_|]\s+(?:飞书云文档|飞书文档|Lark Docs|Feishu Docs|Feishu|Lark)$/i, '')
      .trim();

    return title || '未命名文档';
  }

  function isAllowedFeishuHost(hostname) {
    const host = String(hostname || '').toLowerCase();
    return host === 'feishu.cn'
      || host === 'larksuite.com'
      || host === 'larkoffice.com'
      || FEISHU_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
  }

  function parseFeishuUrl(input) {
    let raw = String(input || '').trim();
    if (!raw) {
      return { ok: false, error: 'MISSING_URL', message: '请粘贴飞书文档链接。' };
    }

    raw = raw.replace(INVISIBLE_TITLE_CHARS, '').replace(/\s+/g, '');
    if (!/^https?:\/\//i.test(raw)) {
      if (/^(?:[a-z0-9-]+\.)*(?:feishu\.cn|larksuite\.com|larkoffice\.com)\//i.test(raw)) {
        raw = 'https://' + raw;
      } else {
        return { ok: false, error: 'INVALID_URL', message: '链接格式不正确，请粘贴完整的 https:// 地址。' };
      }
    }

    let url;
    try {
      url = new URL(raw);
    } catch (_error) {
      return { ok: false, error: 'INVALID_URL', message: '无法解析这个链接，请检查后重试。' };
    }

    if (!isAllowedFeishuHost(url.hostname)) {
      return { ok: false, error: 'UNSUPPORTED_HOST', message: '目前只支持飞书 / Lark 文档链接。' };
    }

    const match = url.pathname.match(/^\/(wiki|docx|docs|doc)\/([A-Za-z0-9_-]+)/i);
    if (!match) {
      return { ok: false, error: 'UNSUPPORTED_PATH', message: '仅支持飞书文档和知识库链接（/docx/、/docs/、/doc/ 或 /wiki/）。' };
    }

    const pathType = match[1].toLowerCase();
    if (!DOC_PATH_TYPES.has(pathType)) {
      return { ok: false, error: 'UNSUPPORTED_PATH', message: '暂不支持这种飞书资源类型。' };
    }

    const token = match[2];
    const canonical = `https://${url.hostname}/${pathType}/${token}`;
    return {
      ok: true,
      hostname: url.hostname,
      origin: `https://${url.hostname}`,
      pathType,
      token,
      canonical,
      url: canonical,
    };
  }

  function normalizeBlockText(text) {
    return String(text || '')
      .replace(/\r\n?/g, '\n')
      .replace(/\u00a0/g, ' ')
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').replace(/^ +| +$/g, ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function indentForDepth(depth) {
    return '  '.repeat(Math.max(0, Math.min(8, Number(depth) || 0)));
  }

  function escapeTableCell(value) {
    return String(value || '')
      .replace(/\\/g, '\\\\')
      .replace(/\|/g, '\\|')
      .replace(/\r?\n/g, '<br>')
      .trim();
  }

  function normalizeRows(rows) {
    const cleanRows = (Array.isArray(rows) ? rows : [])
      .map((row) => (Array.isArray(row) ? row : []).map((cell) => normalizeBlockText(cell)))
      .filter((row) => row.some(Boolean));

    if (!cleanRows.length) return [];
    const width = Math.max(...cleanRows.map((row) => row.length));
    return cleanRows.map((row) => {
      const next = row.slice();
      while (next.length < width) next.push('');
      return next;
    });
  }

  function tableToMarkdown(rows) {
    const cleanRows = normalizeRows(rows);
    if (!cleanRows.length) return '';
    const header = cleanRows[0].map(escapeTableCell);
    const separator = header.map(() => '---');
    const body = cleanRows.slice(1).map((row) => row.map(escapeTableCell));
    return [header, separator, ...body]
      .map((row) => `| ${row.join(' | ')} |`)
      .join('\n');
  }

  function tableToPlainText(rows) {
    return normalizeRows(rows)
      .map((row) => row.join('\t').replace(/\t+$/g, ''))
      .join('\n');
  }

  function blockToMarkdown(block) {
    const text = normalizeBlockText(block && block.text);
    const type = String((block && block.type) || 'paragraph').toLowerCase();

    if (type === 'divider') return '---';

    if (type === 'table') {
      return tableToMarkdown(block.rows);
    }

    if (!text) return '';

    if (type === 'heading') {
      const level = Math.max(1, Math.min(6, Number(block.level) || 2));
      return `${'#'.repeat(level)} ${text.replace(/\n+/g, ' ')}`;
    }

    if (type === 'bullet') {
      return `${indentForDepth(block.depth)}- ${text.replace(/\n+/g, '\n  ')}`;
    }

    if (type === 'ordered') {
      const number = Math.max(1, Number(block.index) || 1);
      return `${indentForDepth(block.depth)}${number}. ${text.replace(/\n+/g, '\n   ')}`;
    }

    if (type === 'todo') {
      const mark = block.checked ? 'x' : ' ';
      return `${indentForDepth(block.depth)}- [${mark}] ${text.replace(/\n+/g, '\n  ')}`;
    }

    if (type === 'quote' || type === 'callout') {
      return text.split('\n').map((line) => `> ${line}`).join('\n');
    }

    if (type === 'code') {
      const longestFence = Math.max(2, ...(text.match(/`+/g) || []).map((run) => run.length));
      const fence = '`'.repeat(longestFence + 1);
      const language = String(block.language || '').trim().replace(/[^A-Za-z0-9_+.#-]/g, '');
      return `${fence}${language}\n${text}\n${fence}`;
    }

    return text;
  }

  function buildMarkdown(blocks, title, options) {
    const settings = options || {};
    const list = Array.isArray(blocks) ? blocks : [];
    const cleanDocTitle = cleanTitle(title);
    const parts = [];

    if (settings.includeTitle !== false) {
      parts.push(`# ${cleanDocTitle}`);
    }

    let skippedTitleBlock = false;
    for (const block of list) {
      const part = blockToMarkdown(block);
      if (!part) continue;

      const blockText = normalizeBlockText(block && block.text).replace(/\n+/g, ' ').replace(/^\*\*|\*\*$/g, '');
      if (!skippedTitleBlock
        && settings.includeTitle !== false
        && block
        && block.type === 'heading'
        && Number(block.level) === 1
        && blockText === cleanDocTitle) {
        skippedTitleBlock = true;
        continue;
      }

      parts.push(part);
    }

    return parts.join('\n\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  function blockToPlainText(block) {
    const text = normalizeBlockText(block && block.text);
    const type = String((block && block.type) || 'paragraph').toLowerCase();

    if (type === 'divider') return '────────';
    if (type === 'table') return tableToPlainText(block.rows);
    if (!text) return '';
    if (type === 'bullet') return `${indentForDepth(block.depth)}• ${text.replace(/\n+/g, '\n  ')}`;
    if (type === 'ordered') return `${indentForDepth(block.depth)}${Number(block.index) || 1}. ${text.replace(/\n+/g, '\n   ')}`;
    if (type === 'todo') return `${indentForDepth(block.depth)}[${block.checked ? 'x' : ' '}] ${text}`;
    if (type === 'quote' || type === 'callout') {
      return text.split('\n').map((line) => `  ${line}`).join('\n');
    }
    return text;
  }

  function buildPlainText(blocks, title, options) {
    const settings = options || {};
    const list = Array.isArray(blocks) ? blocks : [];
    const parts = [];
    const cleanDocTitle = cleanTitle(title);
    if (settings.includeTitle !== false) parts.push(cleanDocTitle);

    let skippedTitleBlock = false;
    for (const block of list) {
      const part = blockToPlainText(block);
      if (!part) continue;
      const blockText = normalizeBlockText(block && block.text).replace(/\n+/g, ' ');
      if (!skippedTitleBlock
        && settings.includeTitle !== false
        && block
        && block.type === 'heading'
        && Number(block.level) === 1
        && blockText === cleanDocTitle) {
        skippedTitleBlock = true;
        continue;
      }
      parts.push(part);
    }

    return parts.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function countStats(blocks, plainText) {
    const text = String(plainText || '');
    const compact = text.replace(/\s+/g, '');
    const cjkChars = (compact.match(/[\u3400-\u9FFF\uF900-\uFAFF]/g) || []).length;
    const latinWords = (text.match(/[A-Za-z0-9]+(?:['’_-][A-Za-z0-9]+)*/g) || []).length;
    const charCount = Array.from(compact).length;
    const paragraphCount = (Array.isArray(blocks) ? blocks : [])
      .filter((block) => block && (block.text || (block.rows && block.rows.length))).length;

    return {
      charCount,
      wordCount: cjkChars + latinWords,
      paragraphCount,
      blockCount: Array.isArray(blocks) ? blocks.length : 0,
      readingMinutes: charCount ? Math.max(1, Math.ceil(charCount / 500)) : 0,
    };
  }

  function makeFileName(title) {
    const safe = cleanTitle(title)
      .replace(/[\\/:*?"<>|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
    return `${safe || '飞书文档'}.md`;
  }

  function formatCount(value) {
    const number = Number(value) || 0;
    if (number >= 10000) return `${(number / 10000).toFixed(1).replace(/\.0$/, '')} 万`;
    return number.toLocaleString('zh-CN');
  }

  return {
    buildMarkdown,
    buildPlainText,
    cleanTitle,
    countStats,
    formatCount,
    isAllowedFeishuHost,
    makeFileName,
    normalizeBlockText,
    parseFeishuUrl,
  };
});
