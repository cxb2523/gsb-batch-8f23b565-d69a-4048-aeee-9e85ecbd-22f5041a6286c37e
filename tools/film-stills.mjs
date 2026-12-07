// Stills from the production film through a running preview server.
// Usage: node tools/film-stills.mjs <baseUrl> <outDir> <specs.json> [width] [name-filter]
// specs.json: [{ "name": "hero", "cam": [x,y,z], "aim": [x,y,z], "fov": 40, "tau": 3, "samples": 24 } | { "name": "kill", "t": 10.4 }]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const [base, out, specFile, width = '1920', filter] = process.argv.slice(2);
let specs = JSON.parse(fs.readFileSync(specFile, 'utf8'));
if (filter) specs = specs.filter((s) => filter.split(',').some((f) => s.name.startsWith(f)));
fs.mkdirSync(out, { recursive: true });
const W = Number(width), H = Math.round((W * 9) / 16);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--force_high_performance_gpu', '--disable-gpu-watchdog', '--hide-scrollbars', '--mute-audio'],
  defaultViewport: { width: W, height: H },
  protocolTimeout: 900000,
});
let failed = false;
const errors = [];
try {
  const page = await browser.newPage();
  page.on('console', (m) => { if (['error', 'warning', 'warn'].includes(m.type())) errors.push(m.text().slice(0, 2500)); });
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 2500)));
  const t0 = Date.now();
  await page.goto(`${base}?capture=1&w=${W}`, { waitUntil: 'load' });
  try {
    await page.waitForFunction('window.film?.ready || window.filmError', { timeout: 180000 });
    const boot = await page.evaluate(() => ({ error: window.filmError, info: window.film?.info }));
    if (boot.error) throw new Error(boot.error);
    console.log(`loaded in ${((Date.now() - t0) / 1000).toFixed(1)} s`, JSON.stringify(boot.info));
    for (const spec of specs) {
      const t1 = Date.now();
      if (spec.eval) await page.evaluate(spec.eval);   // diagnostics: hide a layer before this still
      const url = await page.evaluate((spec) => {
        window.film.still(spec);
        return document.getElementById('view').toDataURL('image/jpeg', 0.93);
      }, spec);
      fs.writeFileSync(path.join(out, `${spec.name}.jpg`), Buffer.from(url.split(',')[1], 'base64'));
      console.log(`${spec.name}.jpg ${((Date.now() - t1) / 1000).toFixed(2)} s`);
    }
  } catch (e) {
    failed = true;
    console.error(String(e).slice(0, 2500));
  }
  if (errors.length) console.log('--- console ---\n' + [...new Set(errors)].slice(0, 8).join('\n'));
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
