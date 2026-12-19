import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = require('../extension/core.js');

test('parseFeishuUrl canonicalizes Feishu doc and wiki URLs', () => {
  const wiki = core.parseFeishuUrl('https://ls8sck0zrg.feishu.cn/wiki/HgKywl5uuiRGEfkJZEBc7hwCn2c?from=from_parent_docx#top');
  assert.equal(wiki.ok, true);
  assert.equal(wiki.canonical, 'https://ls8sck0zrg.feishu.cn/wiki/HgKywl5uuiRGEfkJZEBc7hwCn2c');
  assert.equal(wiki.pathType, 'wiki');

  const docx = core.parseFeishuUrl('team.larksuite.com/docx/AbC_123-xyz?sheet=abc');
  assert.equal(docx.ok, true);
  assert.equal(docx.canonical, 'https://team.larksuite.com/docx/AbC_123-xyz');

  const normalized = core.parseFeishuUrl('http://\u200bteam.feishu.cn/docx/AbC_123-xyz?from=share');
  assert.equal(normalized.ok, true);
  assert.equal(normalized.canonical, 'https://team.feishu.cn/docx/AbC_123-xyz');
  assert.equal(normalized.origin, 'https://team.feishu.cn');
});

test('parseFeishuUrl rejects unsupported hosts and resources', () => {
  assert.equal(core.parseFeishuUrl('https://example.com/docx/abc').error, 'UNSUPPORTED_HOST');
  assert.equal(core.parseFeishuUrl('https://team.feishu.cn/sheets/abc').error, 'UNSUPPORTED_PATH');
  assert.equal(core.parseFeishuUrl('').error, 'MISSING_URL');
});

test('cleanTitle removes invisible characters and site suffix', () => {
  assert.equal(core.cleanTitle('\u200b\u2060\uFEFF1. 系统架构设计 - 飞书云文档'), '1. 系统架构设计');
  assert.equal(core.cleanTitle('Architecture Notes | Lark Docs'), 'Architecture Notes');
  assert.equal(core.cleanTitle(''), '未命名文档');
});

test('buildMarkdown renders technical document blocks', () => {
  const blocks = [
    { type: 'heading', level: 1, text: '系统架构设计' },
    { type: 'paragraph', text: '介绍 **HTN** 与 `GOAP`。' },
    { type: 'heading', level: 2, text: '清单' },
    { type: 'bullet', text: '调度器', depth: 0 },
    { type: 'bullet', text: '行为树', depth: 1 },
    { type: 'ordered', text: '规划', index: 1, depth: 0 },
    { type: 'todo', text: '补充测试', checked: true, depth: 0 },
    { type: 'quote', text: '第一行\n第二行' },
    { type: 'code', language: 'ts', text: 'const x = `a`;\nrun(x);' },
    { type: 'table', rows: [['模块', '说明'], ['Planner', 'A | B']] },
    { type: 'divider' },
  ];

  const markdown = core.buildMarkdown(blocks, '系统架构设计');
  assert.match(markdown, /^# 系统架构设计\n/);
  assert.equal((markdown.match(/# 系统架构设计/g) || []).length, 1);
  assert.match(markdown, /## 清单/);
  assert.match(markdown, /- 调度器/);
  assert.match(markdown, /  - 行为树/);
  assert.match(markdown, /- \[x\] 补充测试/);
  assert.match(markdown, /> 第一行\n> 第二行/);
  assert.match(markdown, /```ts\nconst x = `a`;\nrun\(x\);\n```/);
  assert.match(markdown, /\| Planner \| A \\\| B \|/);
  assert.match(markdown, /---/);
});

test('buildPlainText and countStats summarize content', () => {
  const blocks = [
    { type: 'heading', level: 1, text: 'HTN 方案' },
    { type: 'paragraph', text: '使用 Blackboard 缓存世界状态。' },
    { type: 'bullet', text: '任务分解' },
    { type: 'table', rows: [['A', 'B'], ['1', '2']] },
  ];
  const title = 'HTN 方案';
  const plain = core.buildPlainText(blocks, title);
  const stats = core.countStats(blocks, plain);
  assert.match(plain, /HTN 方案/);
  assert.match(plain, /• 任务分解/);
  assert.match(plain, /A\tB/);
  assert.ok(stats.charCount > 15);
  assert.equal(stats.blockCount, 4);
  assert.equal(core.makeFileName('a/b:c*?"<>|'), 'a b c.md');
});
