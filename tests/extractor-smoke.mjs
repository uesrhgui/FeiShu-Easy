import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9335;
const debugPort = 9336;

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      const pathname = decodeURIComponent(new URL(request.url, `http://127.0.0.1:${port}`).pathname);
      const filePath = path.resolve(root, `.${pathname}`);
      if (!filePath.startsWith(root) || !fs.existsSync(filePath)) {
        response.writeHead(404).end('Not found');
        return;
      }
      response.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(response);
    });
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

async function waitForDebugger() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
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
    this.opened = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (!message.id || !this.pending.has(message.id)) return;
      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    });
  }

  async send(method, params = {}) {
    await this.opened;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.ws.close();
  }
}

const server = await startServer();
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-easy-smoke-'));
const chrome = spawn(chromePath, [
  '--headless=new',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userDataDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-background-networking',
  '--disable-gpu',
  'about:blank',
], { stdio: 'ignore' });

try {
  await waitForDebugger();
  const targetResponse = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(`http://127.0.0.1:${port}/tests/fixture.html`)}`, { method: 'PUT' });
  const target = await targetResponse.json();
  const client = new CdpClient(target.webSocketDebuggerUrl);
  await client.send('Page.enable');
  await client.send('Runtime.enable');
  await new Promise((resolve) => setTimeout(resolve, 700));

  const evaluation = await client.send('Runtime.evaluate', {
    expression: `FeishuEasyExtractor.extractDocument({ scroll: true, waitMs: 2000 })`,
    awaitPromise: true,
    returnByValue: true,
  });
  assert.equal(evaluation.exceptionDetails, undefined, JSON.stringify(evaluation.exceptionDetails));
  const result = evaluation.result.value;
  assert.equal(result.ok, true);
  assert.equal(result.title, '系统架构设计');
  assert.equal(result.blocks.length, 38);
  assert.equal(new Set(result.blocks.map((block) => block.text || JSON.stringify(block.rows))).size, result.blocks.length);
  assert.ok(result.blocks.some((block) => block.type === 'heading' && block.text === '核心流程'));
  assert.ok(result.blocks.some((block) => block.type === 'bullet' && block.depth === 1));
  assert.ok(result.blocks.some((block) => block.type === 'todo' && block.checked === true));
  assert.ok(result.blocks.some((block) => block.type === 'code' && block.language === 'typescript'));
  assert.ok(result.blocks.some((block) => block.type === 'table' && block.rows.length === 3));
  assert.ok(result.blocks.some((block) => block.text && block.text.includes('**HTN**')));
  assert.ok(result.blocks.some((block) => block.text && block.text.includes('[GOAP](https://example.com/goap)')));
  assert.ok(result.blocks.some((block) => block.text && block.text.includes('Recorded paragraph 24')));
  assert.ok(!result.plainText.includes('目录'));
  assert.ok(!result.plainText.includes('分享'));
  assert.ok(result.blocks.findIndex((block) => block.text && block.text.includes('Recorded paragraph 01')) < result.blocks.findIndex((block) => block.text && block.text.includes('Recorded paragraph 24')));
  assert.match(result.markdown, /## 核心流程/);
  assert.match(result.markdown, /\| HTN Planner \| 任务分解与回退 \| 事件驱动 \|/);
  assert.equal(result.meta.fallback, false);

  async function evaluate(expression) {
    const response = await client.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    assert.equal(response.exceptionDetails, undefined, JSON.stringify(response.exceptionDetails));
    return response.result.value;
  }

  const delayed = await evaluate(`(() => {
    document.title = '飞书云文档';
    document.body.innerHTML = '<div id="app-shell">' + '正在加载文档，请稍候。'.repeat(18) + '</div>';
    setTimeout(() => {
      document.body.innerHTML = '<main><div data-block-id="d1" data-block-type="heading1">延迟加载标题</div><div data-block-id="d2" data-block-type="text">正文块在延迟后出现，且不应被应用外壳替代。</div></main>';
    }, 500);
    return FeishuEasyExtractor.extractDocument({ scroll: false, waitMs: 4000 });
  })()`);
  assert.equal(delayed.ok, true);
  assert.equal(delayed.title, '延迟加载标题');
  assert.ok(delayed.blocks.some((block) => block.text === '延迟加载标题'));
  assert.ok(delayed.blocks.some((block) => block.text.includes('正文块在延迟后出现')));
  assert.ok(!delayed.plainText.includes('正在加载文档'));

  const forbidden = await evaluate(`(() => {
    document.title = '飞书云文档';
    document.body.innerHTML = '<main><h1>无权限访问</h1><p>你暂无权限访问该文档，请联系文档所有者申请访问权限。</p></main>';
    return FeishuEasyExtractor.extractDocument({ scroll: false, waitMs: 1500 });
  })()`);
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.error.code, 'NO_PERMISSION');

  const missing = await evaluate(`(() => {
    document.title = '飞书云文档';
    document.body.innerHTML = '<main><div class="error-page">这篇文档不存在或已被删除。</div></main>';
    return FeishuEasyExtractor.extractDocument({ scroll: false, waitMs: 1500 });
  })()`);
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, 'DOC_NOT_FOUND');

  const login = await evaluate(`(() => {
    document.title = '飞书 - 登录';
    document.body.innerHTML = '<main>扫码登录飞书</main>';
    return FeishuEasyExtractor.extractDocument({ scroll: false, waitMs: 800 });
  })()`);
  assert.equal(login.ok, false);
  assert.equal(login.error.code, 'LOGIN_REQUIRED');

  const semantic = await evaluate(`(() => {
    document.title = '标准 HTML 文档 - 飞书云文档';
    document.body.innerHTML = '<article><h1>标准 HTML 文档</h1><p>用于验证没有 data 属性时的语义提取。</p><ul><li>父级条目<ul><li>子级条目</li></ul></li><li>第二个条目</li></ul></article>';
    return FeishuEasyExtractor.extractDocument({ scroll: false, waitMs: 1200 });
  })()`);
  assert.equal(semantic.ok, true);
  assert.equal(semantic.title, '标准 HTML 文档');
  assert.ok(semantic.blocks.some((block) => block.type === 'bullet' && block.text === '父级条目' && block.depth === 0));
  assert.ok(semantic.blocks.some((block) => block.type === 'bullet' && block.text === '子级条目' && block.depth === 1));
  assert.ok(!semantic.blocks.some((block) => block.text.includes('父级条目\n子级条目')));
  assert.ok(semantic.blocks.some((block) => block.type === 'paragraph' && block.text.includes('没有 data 属性')));

  const loginTopicDoc = await evaluate(`(() => {
    document.title = '飞书 - 登录流程设计 - 飞书云文档';
    document.body.innerHTML = '<article><h1>飞书 - 登录流程设计</h1><p>用户没有权限访问时，需要重新登录飞书并刷新令牌。</p><pre>login(provider, token)</pre></article>';
    return FeishuEasyExtractor.extractDocument({ scroll: false, waitMs: 900 });
  })()`);
  assert.equal(loginTopicDoc.ok, true);
  assert.equal(loginTopicDoc.title, '飞书 - 登录流程设计');
  assert.ok(loginTopicDoc.blocks.some((block) => block.type === 'paragraph' && block.text.includes('重新登录飞书')));

  console.log(`extractor smoke passed: fixture=${result.blocks.length} blocks/${result.stats.charCount} chars, delayed, permission, missing, login, semantic, false-positive guards`);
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
  server.close();
  try {
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
  } catch (_error) {}
}
