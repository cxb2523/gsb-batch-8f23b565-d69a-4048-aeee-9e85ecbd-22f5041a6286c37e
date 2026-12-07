// Stills from the animatic through a running preview server.
// Usage: node tools/stills.mjs <baseUrl> <outDir> "A:3,A:10.6" [width]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const [base, out, list, width = '1280'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const W = Number(width), H = Math.round((W * 9) / 16);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--force_high_performance_gpu', '--disable-gpu-watchdog', '--hide-scrollbars', '--mute-audio'],
  defaultViewport: { width: W, height: H },
  protocolTimeout: 600000,
});
let failed = false;
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning' || m.type() === 'warn') errors.push(m.text().slice(0, 1500)); });
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 1500)));
  const t0 = Date.now();
  await page.goto(`${base}?capture=1&w=${W}`, { waitUntil: 'load' });
  try {
    await page.waitForFunction('window.proto?.ready || window.protoError', { timeout: 90000 });
    console.log(`loaded in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    console.log(await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const e = gl.getExtension('WEBGL_debug_renderer_info');
      return gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    }));
    for (const item of list.split(',')) {
      const [variant, t, name] = item.split(':');
      const t1 = Date.now();
      const url = await page.evaluate((variant, t) => {
        window.proto.still({ variant, t });
        return document.getElementById('view').toDataURL('image/jpeg', 0.92);
      }, variant, t);
      const file = name || `${variant}_${t}.jpg`;
      fs.writeFileSync(path.join(out, file), Buffer.from(url.split(',')[1], 'base64'));
      console.log(`${file} ${((Date.now() - t1) / 1000).toFixed(2)} s`);
    }
  } catch (e) {
    failed = true;
    console.error(String(e).slice(0, 1500));
  }
  if (errors.length) console.log('--- console ---\n' + [...new Set(errors)].slice(0, 10).join('\n'));
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
