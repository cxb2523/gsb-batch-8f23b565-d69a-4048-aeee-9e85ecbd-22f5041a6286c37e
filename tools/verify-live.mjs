// Drives the live animatic page with real clicks and keys, plays all 45 s, reports frame pacing and errors.
// Usage: node tools/verify-live.mjs <url> <outDir> [desktop|phone]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const [url, out, mode = 'desktop'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const phone = mode === 'phone';
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--force_high_performance_gpu', '--mute-audio'],
  defaultViewport: phone
    ? { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
    : { width: 1536, height: 864 },
  protocolTimeout: 600000,
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('console', (m) => { if (['error', 'warn', 'warning'].includes(m.type())) errors.push(m.text().slice(0, 600)); });
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 600)));
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction('document.getElementById("loading").hidden && document.getElementById("state").textContent.length > 0', { timeout: 60000 });
  console.log(`first frame after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const read = () => page.evaluate(() => ({
    state: document.getElementById('state').textContent, look: document.getElementById('vname').textContent,
    shot: document.querySelector('.seg.on b')?.textContent, url: location.search,
  }));
  const shot = (n) => page.screenshot({ path: path.join(out, `${mode}-${n}.png`) });

  // full playback from the start, with real timestamps
  await page.click('#restart');
  await page.evaluate(() => {
    window.__f = [];
    const tick = (n) => { const film = Number(document.getElementById('seek').value); window.__f.push([n, film]); if (film < 44.99) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  const marks = [3, 12, 17, 25, 33, 37, 43];
  const start = Date.now();
  for (const m of marks) {
    await wait(Math.max(0, m * 1000 - (Date.now() - start)));
    await shot(`play-${m}s`);
    const r = await read();
    console.log(`wall ${m}s -> ${r.state} | shot ${r.shot}`);
  }
  await wait(Math.max(0, 46500 - (Date.now() - start)));
  const f = await page.evaluate(() => window.__f);
  const gaps = f.slice(1).map((x, i) => ({ dt: x[0] - f[i][0], film: x[1] })).filter((g) => g.film > 0.5);
  console.log('stalls over 50 ms:', gaps.filter((g) => g.dt > 50).map((g) => `${g.dt.toFixed(0)}ms@${g.film.toFixed(1)}s`).join(' ') || 'none');
  const sorted = gaps.map((g) => g.dt).sort((a, b) => a - b);
  console.log(`frames ${gaps.length}, median ${sorted[sorted.length >> 1].toFixed(1)} ms, p95 ${sorted[Math.floor(sorted.length * 0.95)].toFixed(1)} ms, worst ${sorted.at(-1).toFixed(0)} ms`);
  for (const [a, b] of [[0, 7], [7, 14], [14, 21], [21, 28], [28, 36], [36, 45]]) {
    const g = gaps.filter((x) => x.film >= a && x.film < b);
    console.log(`  ${a}-${b}s: ${(1000 / (g.reduce((s, x) => s + x.dt, 0) / g.length)).toFixed(0)} fps`);
  }
  console.log('end:', (await read()).state);

  // controls
  await page.click('#next'); await wait(2500); console.log('click next ->', (await read()).look, (await read()).url);
  await page.click('.seg:nth-child(3)'); await wait(600); await shot('lookB-shot3'); console.log('click shot 3 ->', (await read()).state);
  if (!phone) {
    await page.keyboard.press('ArrowRight'); await wait(2500); await shot('lookC-shot3'); console.log('right arrow ->', (await read()).look);
    await page.keyboard.press('ArrowRight'); await wait(800); console.log('right arrow again (wraps) ->', (await read()).look);
    await page.keyboard.press('ArrowLeft'); await wait(800); console.log('left arrow ->', (await read()).look);
    await page.keyboard.press('Space'); await wait(1200); const a = (await read()).state;
    await page.keyboard.press('Space'); await wait(300); console.log('space play/pause ->', a);
  }
  await page.evaluate(() => { const s = document.getElementById('seek'); s.value = 32; s.dispatchEvent(new Event('input', { bubbles: true })); });
  await wait(600); console.log('scrub to 32 ->', (await read()).state);
  await shot('scrub-32');
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction('document.getElementById("loading").hidden && document.getElementById("state").textContent.length > 0', { timeout: 60000 });
  console.log('reload keeps look ->', (await read()).look);
  console.log(errors.length ? `console:\n${[...new Set(errors)].join('\n')}` : 'console: clean');
} finally {
  await browser.close();
}
