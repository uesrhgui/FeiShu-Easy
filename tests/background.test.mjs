import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const core = require('../extension/core.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backgroundSource = fs.readFileSync(path.join(root, 'extension', 'background.js'), 'utf8');

function createHarness(initialTabs, options = {}) {
  const tabs = new Map(initialTabs.map((tab) => [tab.id, Object.assign({ status: 'complete', active: false }, tab)]));
  const injectedTabs = new Set(options.injected || []);
  const calls = {
    panelBehaviors: [],
    created: [],
    removed: [],
    injected: [],
    activated: [],
    badge: [],
    windowFocus: [],
  };
  let nextTabId = 100;
  let onMessage = null;

  const extractionResult = options.extractionResult || {
    ok: true,
    title: '测试文档',
    plainText: '测试正文',
    markdown: '# 测试文档\n\n测试正文\n',
    blocks: [{ type: 'paragraph', text: '测试正文' }],
    stats: { charCount: 4, paragraphCount: 1 },
    meta: { source: 'dom' },
  };

  const chrome = {
    runtime: {
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      onMessage: {
        addListener(listener) { onMessage = listener; },
      },
    },
    sidePanel: {
      async setPanelBehavior(value) { calls.panelBehaviors.push(value); },
    },
    action: {
      async setBadgeText(value) { calls.badge.push(value); },
      async setBadgeBackgroundColor() {},
    },
    tabs: {
      async query(query) {
        return Array.from(tabs.values()).filter((tab) => {
          if (query.windowId !== undefined && tab.windowId !== query.windowId) return false;
          if (query.active !== undefined && Boolean(tab.active) !== query.active) return false;
          return true;
        });
      },
      async get(tabId) {
        const tab = tabs.get(tabId);
        if (!tab) throw new Error('No tab with id');
        return Object.assign({}, tab);
      },
      async update(tabId, props) {
        const tab = tabs.get(tabId);
        if (!tab) throw new Error('No tab with id');
        if (props.active) calls.activated.push(tabId);
        Object.assign(tab, props);
        return Object.assign({}, tab);
      },
      async create(createOptions) {
        const id = nextTabId++;
        const tab = {
          id,
          windowId: createOptions.windowId || 1,
          url: options.createdTabUrl || createOptions.url,
          status: 'complete',
          active: Boolean(createOptions.active),
        };
        tabs.set(id, tab);
        calls.created.push(createOptions);
        return Object.assign({}, tab);
      },
      async remove(tabId) {
        calls.removed.push(tabId);
        tabs.delete(tabId);
      },
      async sendMessage(tabId, message) {
        if (message.type === 'FEISHU_EASY_PING') {
          if (!injectedTabs.has(tabId)) throw new Error('Could not establish connection.');
          return { ok: true, ready: true, login: false };
        }
        if (message.type === 'FEISHU_EASY_EXTRACT') {
          return JSON.parse(JSON.stringify(extractionResult));
        }
        throw new Error('Unknown message');
      },
    },
    scripting: {
      async executeScript(details) {
        calls.injected.push(details);
        injectedTabs.add(details.target.tabId);
      },
    },
    windows: {
      async update(windowId, props) { calls.windowFocus.push({ windowId, props }); },
    },
  };

  const sandbox = {
    chrome,
    URL,
    console,
    Promise,
    setTimeout: (callback) => {
      callback();
      return 0;
    },
    clearTimeout() {},
    importScripts(file) {
      if (file === 'core.js') sandbox.FeishuEasyCore = core;
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(backgroundSource, sandbox, { filename: 'background.js' });

  return {
    calls,
    tabs,
    injectedTabs,
    dispatch(message) {
      assert.ok(onMessage, 'background message listener should be registered');
      return new Promise((resolve) => {
        const asyncResponse = onMessage(message, {}, resolve);
        if (asyncResponse !== true) resolve(undefined);
      });
    },
  };
}

test('background configures side panel on startup', async () => {
  const harness = createHarness([]);
  await Promise.resolve();
  assert.equal(harness.calls.panelBehaviors.length, 1);
  assert.equal(harness.calls.panelBehaviors[0].openPanelOnActionClick, true);
});

test('background reuses and activates an existing doc tab in the same window', async () => {
  const url = 'https://team.feishu.cn/docx/Token_123';
  const harness = createHarness([{ id: 7, windowId: 10, url, active: false }], { injected: [7] });
  const result = await harness.dispatch({ type: 'FEISHU_EASY_EXTRACT_URL', url, windowId: 10 });
  assert.equal(result.ok, true);
  assert.equal(result.url, url);
  assert.equal(result.meta.requestedUrl, url);
  assert.deepEqual(harness.calls.activated, [7]);
  assert.equal(harness.calls.created.length, 0);
  assert.equal(harness.calls.removed.length, 0);
  assert.equal(harness.calls.injected.length, 0);
});

test('background creates, injects, extracts, then closes a temporary tab', async () => {
  const url = 'https://team.larksuite.com/wiki/WikiToken456';
  const harness = createHarness([], {});
  const result = await harness.dispatch({ type: 'FEISHU_EASY_EXTRACT_URL', url, windowId: 10 });
  assert.equal(result.ok, true);
  assert.equal(result.url, url);
  assert.equal(harness.calls.created.length, 1);
  assert.equal(harness.calls.created[0].windowId, 10);
  assert.equal(harness.calls.created[0].active, true);
  assert.equal(harness.calls.injected.length, 1);
  assert.deepEqual(Array.from(harness.calls.injected[0].files), ['core.js', 'extractor.js']);
  assert.equal(harness.calls.removed.length, 1);
});

test('background reports login redirects without closing the login tab', async () => {
  const url = 'https://team.feishu.cn/docx/PrivateToken';
  const harness = createHarness([], {
    createdTabUrl: 'https://accounts.feishu.cn/accounts/page/login?app_id=1',
  });
  const result = await harness.dispatch({ type: 'FEISHU_EASY_EXTRACT_URL', url, windowId: 10 });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'LOGIN_REQUIRED');
  assert.equal(harness.calls.removed.length, 0);
});

test('background extracts the active tab and validates non-Feishu tabs', async () => {
  const url = 'https://team.feishu.cn/docx/CurrentTabToken';
  const docHarness = createHarness([{ id: 3, windowId: 10, url, active: true }], { injected: [3] });
  const docResult = await docHarness.dispatch({ type: 'FEISHU_EASY_EXTRACT_CURRENT', windowId: 10 });
  assert.equal(docResult.ok, true);
  assert.equal(docResult.url, url);

  const otherHarness = createHarness([{ id: 4, windowId: 10, url: 'https://example.com/docx/abc', active: true }]);
  const otherResult = await otherHarness.dispatch({ type: 'FEISHU_EASY_EXTRACT_CURRENT', windowId: 10 });
  assert.equal(otherResult.ok, false);
  assert.equal(otherResult.error.code, 'NOT_FEISHU_TAB');
});
