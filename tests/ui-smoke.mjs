import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const debugPort = 9337;
const screenshotPath = '/private/tmp/feishu-easy-ui-400.png';
const wideScreenshotPath = '/private/tmp/feishu-easy-ui-900.png';

async function waitForDebugger() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
      if (response.ok) return;
    } catch (_error) {}
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error('Chrome debugger did not start');
}

class CdpClient {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.opened = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
        return;
      }
      const handlers = this.listeners.get(message.method) || [];
      handlers.forEach((handler) => handler(message.params));
    });
  }

  on(method, handler) {
    const current = this.listeners.get(method) || [];
    current.push(handler);
    this.listeners.set(method, current);
  }

  async send(method, params = {}) {
    await this.opened;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const response = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (response.exceptionDetails) throw new Error(JSON.stringify(response.exceptionDetails));
    return response.result.value;
  }

  close() {
    this.ws.close();
  }
}

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-easy-ui-'));
const chrome = spawn(chromePath, [
  '--headless=new',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userDataDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-background-networking',
  '--disable-gpu',
  '--allow-file-access-from-files',
  'about:blank',
], { stdio: 'ignore' });

try {
  await waitForDebugger();
  const target = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((item) => item.type === 'page');
  const client = new CdpClient(target.webSocketDebuggerUrl);
  const errors = [];
  client.on('Runtime.exceptionThrown', (params) => errors.push(params.exceptionDetails.text || 'runtime exception'));
  client.on('Runtime.consoleAPICalled', (params) => {
    if (params.type === 'error') errors.push(params.args.map((arg) => arg.value || arg.description).join(' '));
  });

  await client.send('Page.enable');
  await client.send('Runtime.enable');
  const readerUrl = `file://${path.join(root, 'extension', 'reader.html')}?demo=1`;
  await client.send('Page.navigate', { url: readerUrl });
  await client.send('Emulation.setDeviceMetricsOverride', {
    width: 400,
    height: 820,
    deviceScaleFactor: 2,
    mobile: false,
  });
  let boot = null;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    boot = await client.evaluate(`({ href: location.href, ready: document.readyState, hasTitle: Boolean(document.getElementById('docTitle')), body: document.body ? document.body.innerText.slice(0, 120) : '' })`);
    if (boot.hasTitle) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  assert.equal(boot.hasTitle, true, JSON.stringify(boot));
  await new Promise((resolve) => setTimeout(resolve, 250));

  const initial = await client.evaluate(`(() => ({
    title: document.getElementById('docTitle').textContent,
    workspaceVisible: !document.getElementById('workspace').hidden,
    stats: document.getElementById('docStats').textContent,
    blocks: document.querySelectorAll('.reading-block').length,
    history: window.__feishuEasyState.history.length
  }))()`);
  assert.equal(initial.title, '基于 HTN 的 NPC 行为调度方案');
  assert.equal(initial.workspaceVisible, true);
  assert.ok(initial.blocks >= 10);
  assert.match(initial.stats, /字/);
  assert.equal(initial.history, 1);

  const attribution = await client.evaluate(`(() => {
    const footer = document.querySelector('.author-footer');
    const link = footer && footer.querySelector('a');
    const footerRect = footer.getBoundingClientRect();
    const previewRect = document.getElementById('preview').getBoundingClientRect();
    return {
      text: footer.textContent.replace(/\\s+/g, ' ').trim(),
      href: link ? link.href : '',
      previewAboveFooter: previewRect.bottom <= footerRect.top + 1,
      footerInViewport: footerRect.bottom <= window.innerHeight + 1,
    };
  })()`);
  assert.match(attribution.text, /作者：JunTroy/);
  assert.match(attribution.text, /了解我：www\.junnote\.cn/);
  assert.equal(attribution.href, 'https://www.junnote.cn/');
  assert.equal(attribution.previewAboveFooter, true);
  assert.equal(attribution.footerInViewport, true);

  const search = await client.evaluate(`(async () => {
    const input = document.getElementById('searchInput');
    input.value = 'HTN';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 220));
    return {
      count: document.querySelectorAll('mark.search-hit').length,
      label: document.getElementById('matchCount').textContent,
      current: document.querySelectorAll('mark.search-hit.current').length,
    };
  })()`);
  assert.ok(search.count >= 2);
  assert.equal(search.current, 1);
  assert.match(search.label, /^1\//);

  const markdownView = await client.evaluate(`(async () => {
    document.querySelector('[data-view="markdown"]').click();
    await new Promise((resolve) => setTimeout(resolve, 80));
    const raw = document.querySelector('.raw-view');
    return { exists: Boolean(raw), startsWithTitle: raw ? raw.textContent.startsWith('# 基于 HTN') : false };
  })()`);
  assert.equal(markdownView.exists, true);
  assert.equal(markdownView.startsWithTitle, true);

  await client.evaluate(`(() => {
    document.querySelector('[data-view="reading"]').click();
    const input = document.getElementById('searchInput');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await new Promise((resolve) => setTimeout(resolve, 220));

  const shot = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync(screenshotPath, Buffer.from(shot.data, 'base64'));

  await client.send('Emulation.setDeviceMetricsOverride', {
    width: 900,
    height: 820,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await new Promise((resolve) => setTimeout(resolve, 150));
  const wideShot = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync(wideScreenshotPath, Buffer.from(wideShot.data, 'base64'));

  await client.send('Page.navigate', { url: `file://${path.join(root, 'extension', 'reader.html')}` });
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const ready = await client.evaluate(`Boolean(document.getElementById('urlForm') && window.__feishuEasyState)`);
    if (ready) break;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  await new Promise((resolve) => setTimeout(resolve, 150));

  const errorFlow = await client.evaluate(`(async () => {
    const input = document.getElementById('urlInput');
    input.value = 'https://team.feishu.cn/docx/AbC_123-xyz';
    document.getElementById('urlForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 80));
    const whileError = {
      errorVisible: !document.getElementById('errorPanel').hidden,
      emptyVisible: !document.getElementById('emptyPanel').hidden,
    };
    document.getElementById('dismissErrorBtn').click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    return {
      whileError,
      afterDismiss: {
        errorVisible: !document.getElementById('errorPanel').hidden,
        emptyVisible: !document.getElementById('emptyPanel').hidden,
      },
    };
  })()`);
  assert.equal(errorFlow.whileError.errorVisible, true);
  assert.equal(errorFlow.whileError.emptyVisible, false);
  assert.equal(errorFlow.afterDismiss.errorVisible, false);
  assert.equal(errorFlow.afterDismiss.emptyVisible, true);

  assert.deepEqual(errors, []);
  console.log(`ui smoke passed: screenshots=${screenshotPath},${wideScreenshotPath}`);
  client.close();
} finally {
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 1200);
    chrome.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    chrome.kill('SIGTERM');
  });
  try {
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
  } catch (_error) {}
}
