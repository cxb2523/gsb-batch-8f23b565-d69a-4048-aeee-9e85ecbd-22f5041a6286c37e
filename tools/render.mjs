// Render the film to numbered 1920x1080 PNG frames. Frames already on disk are skipped, so it can be stopped
// and rerun; delete a range of frames to render just those again.
// Usage: node tools/render.mjs <baseUrl> <framesDir> [first] [last]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const [base, out, first = '0', last = '1349'] = process.argv.slice(2);
const W = 1920, FPS = 30;
// more samples where things cross the frame fastest, so the motion blur stays smooth (the skim past the
// aft hull at 21-23.5 s speckles badly below about 128)
const samplesAt = (t) => {
  if (t >= 21 && t < 23.5) return 128;
  return (t >= 26 && t < 27) || (t >= 30 && t < 35.5) ? 64 : 48;
};
const file = (i) => path.join(out, `${String(i).padStart(4, '0')}.png`);
const todo = () => {
  const list = [];
  for (let i = Number(first); i <= Number(last); i++) if (!fs.existsSync(file(i))) list.push(i);
  return list;
};
fs.mkdirSync(out, { recursive: true });

async function session(frames) {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--force_high_performance_gpu', '--disable-gpu-watchdog'],
    defaultViewport: { width: W, height: (W * 9) / 16 },
    protocolTimeout: 900000,
  });
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.log(String(e).slice(0, 500)));
    page.on('console', (m) => { if (m.type() === 'error') console.log(m.text().slice(0, 500)); });
    await page.goto(`${base}?capture=1&w=${W}`);
    await page.waitForFunction('window.film?.ready || window.filmError', { timeout: 180000 });
    const start = Date.now();
    let done = 0;
    for (const i of frames) {
      const r = await page.evaluate((i, samples) => {
        window.film.renderFrame(i, { samples });
        const view = document.getElementById('view');
        const url = view.toDataURL('image/png');
        return { url, error: window.filmError, lost: view.getContext('webgl2').isContextLost() };
      }, i, samplesAt(i / FPS));
      if (r.lost || r.error) throw new Error(r.error || 'graphics context lost');
      fs.writeFileSync(`${file(i)}.part`, Buffer.from(r.url.slice(r.url.indexOf(',') + 1), 'base64'));
      fs.renameSync(`${file(i)}.part`, file(i));
      done++;
      if (done % 50 === 0 || done === frames.length) {
        const each = (Date.now() - start) / 1000 / done;
        console.log(`frame ${i}: ${done}/${frames.length} done, ${each.toFixed(2)} s each, ${(((frames.length - done) * each) / 60).toFixed(0)} min left`);
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }
}

for (let attempt = 1; todo().length; attempt++) {
  if (attempt > 5) { console.log(`gave up with ${todo().length} frames left`); process.exit(1); }
  try { await session(todo()); } catch (e) { console.log(`attempt ${attempt} stopped: ${String(e).slice(0, 500)}`); }
}
console.log('all frames done');
