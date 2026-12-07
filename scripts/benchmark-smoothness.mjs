import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const outputPath = resolve(root, process.env.HOOKBLAST_BENCHMARK_OUTPUT ?? 'docs/smoothness-optimized.json');
const durationMs = Number(process.env.HOOKBLAST_BENCHMARK_MS ?? 15_000);
const port = Number(process.env.HOOKBLAST_BENCHMARK_PORT ?? 4173);

function findChrome() {
  const candidates = process.platform === 'win32'
    ? [
        process.env.HOOKBLAST_CHROME ?? '',
        join(process.env.PROGRAMFILES ?? '', 'Google/Chrome/Application/chrome.exe'),
        join(process.env['PROGRAMFILES(X86)'] ?? '', 'Google/Chrome/Application/chrome.exe'),
        join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
        join(process.env.PROGRAMFILES ?? '', 'Microsoft/Edge/Application/msedge.exe'),
        join(process.env['PROGRAMFILES(X86)'] ?? '', 'Microsoft/Edge/Application/msedge.exe'),
      ]
    : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  return candidates.find((candidate) => candidate && existsSync(candidate));
}

function waitForHttp(url, timeoutMs = 20_000) {
  const started = Date.now();
  return new Promise((resolveReady, reject) => {
    const probe = async () => {
      try {
        const response = await fetch(url);
        if (response.ok) return resolveReady();
      } catch {
        // Server still starting.
      }
      if (Date.now() - started > timeoutMs) return reject(new Error(`Preview did not start: ${url}`));
      setTimeout(probe, 100);
    };
    void probe();
  });
}

class Cdp {
  constructor(url) {
    this.socket = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
  }

  async open() {
    await new Promise((resolveOpen, reject) => {
      this.socket.addEventListener('open', resolveOpen, { once: true });
      this.socket.addEventListener('error', reject, { once: true });
    });
    this.socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    });
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    return new Promise((resolveResult, reject) => {
      this.pending.set(id, { resolve: resolveResult, reject });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  close() {
    this.socket.close();
  }
}

const chrome = findChrome();
if (!chrome) throw new Error('Chrome or Edge not found. Set browser installation before running smoothness benchmark.');

const profileDir = mkdtempSync(join(tmpdir(), 'hookblast-smoothness-'));
const preview = spawn(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(port)], {
  cwd: root,
  stdio: 'ignore',
});

let browser;
let cdp;
try {
  await waitForHttp(`http://127.0.0.1:${port}`);
  let devtoolsUrl = '';
  browser = spawn(chrome, [
    `--user-data-dir=${profileDir}`,
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--window-size=1920,1080',
    ...(process.env.HOOKBLAST_HEADLESS === '1' ? ['--headless=new'] : []),
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  await new Promise((resolveDevtools, reject) => {
    const timer = setTimeout(() => reject(new Error('Browser DevTools endpoint timed out')), 15_000);
    browser.stderr.setEncoding('utf8');
    browser.stderr.on('data', (chunk) => {
      const match = String(chunk).match(/DevTools listening on (ws:\/\/\S+)/);
      if (!match) return;
      clearTimeout(timer);
      devtoolsUrl = match[1];
      resolveDevtools();
    });
  });

  cdp = new Cdp(devtoolsUrl);
  await cdp.open();
  const { targetId } = await cdp.send('Target.createTarget', { url: `http://127.0.0.1:${port}/?benchmark=smoothness` });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Runtime.enable', {}, sessionId);
  await new Promise((resolveWait) => setTimeout(resolveWait, durationMs));
  const evaluation = await cdp.send('Runtime.evaluate', {
    expression: 'JSON.stringify({ telemetry: window.__HOOKBLAST_SMOOTHNESS__?.(), metadata: { userAgent: navigator.userAgent, dpr: devicePixelRatio, viewport: [innerWidth, innerHeight] } })',
    returnByValue: true,
  }, sessionId);
  const result = JSON.parse(evaluation.result.value ?? '{}');
  if (!result.telemetry || result.telemetry.sampleCount < 120) throw new Error('Benchmark produced too few visible frame samples');
  const telemetry = result.telemetry;
  result.pass = telemetry.missedFrameRate < 0.01
    && telemetry.frameWorkMs.p95 < telemetry.frameBudgetMs * 0.5
    && telemetry.frameIntervalMs.p99 <= telemetry.frameBudgetMs * 1.1
    && telemetry.longestTaskMs <= 50;
  writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ pass: result.pass, outputPath, telemetry }, null, 2));
  if (!result.pass) process.exitCode = 1;
} finally {
  cdp?.close();
  if (browser) {
    browser.kill();
    await new Promise((resolveExit) => {
      if (browser.exitCode !== null) resolveExit();
      else {
        browser.once('exit', resolveExit);
        setTimeout(resolveExit, 2_000);
      }
    });
  }
  preview.kill();
  const safePrefix = `${resolve(tmpdir())}${process.platform === 'win32' ? '\\' : '/'}`;
  if (resolve(profileDir).startsWith(safePrefix)) {
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      // Browser may keep profile files briefly; benchmark result remains valid.
    }
  }
}
