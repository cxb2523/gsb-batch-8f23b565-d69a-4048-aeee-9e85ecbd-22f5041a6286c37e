// Drive the live player the way a viewer would: load, watch, pause, seek, jump shot, space.
// Usage: node tools/live-check.mjs <baseUrl> <outDir>
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const [base, out = 'stills-work/live'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--force_high_performance_gpu'],
  protocolTimeout: 600000,
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 820 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warn') errors.push(m.text()); });
  const t0 = Date.now();
  await page.goto(base);
  await page.waitForFunction('window.film?.ready || window.filmError', { timeout: 180000 });
  console.log(`ready in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const state = () => page.$eval('#state', (e) => e.textContent);
  const shot = async (name) => { await page.screenshot({ path: `${out}/${name}.png` }); console.log(name.padEnd(12), await state()); };
  const fps = () => page.evaluate(() => new Promise((done) => {
    let n = 0; const start = performance.now();
    const tick = () => { n++; if (performance.now() - start < 3000) requestAnimationFrame(tick); else done(n / ((performance.now() - start) / 1000)); };
    requestAnimationFrame(tick);
  }));
  await wait(1500); await shot('playing');
  console.log(`frames per second while playing the opening: ${(await fps()).toFixed(0)}`);
  await page.click('#play'); await wait(800); await shot('paused');
  await page.$eval('#seek', (e) => { e.value = 20; e.dispatchEvent(new Event('input')); }); await wait(2000); await shot('seek-20');
  await page.click('#play'); console.log(`frames per second in the fire fly-through: ${(await fps()).toFixed(0)}`); await shot('fly');
  const buttons = await page.$$('#shots button');
  await buttons[4].click(); await wait(2000); await shot('shot-5');
  await page.keyboard.press('Space'); await wait(1500); await shot('space');
  console.log(errors.length ? `console:\n${errors.join('\n')}` : 'no console errors or warnings');
} finally {
  await browser.close();
}
