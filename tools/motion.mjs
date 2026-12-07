// Camera pan, roll and travel per second, flagging pans that would strobe at 30 fps.
// Usage: node tools/motion.mjs <baseUrl> [limitDegPerSec]
import puppeteer from 'puppeteer-core';

const [base, limit = '35'] = process.argv.slice(2);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--force_high_performance_gpu'],
  protocolTimeout: 900000,
});
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log(String(e)));
  await page.goto(`${base}?capture=1&w=320`);
  await page.waitForFunction('window.film?.ready || window.filmError', { timeout: 180000 });
  const rows = await page.evaluate(() => {
    const { cameraAt } = window.film.debug;
    const FPS = window.film.fps, N = window.film.frames, out = [];
    const dir = (c) => c.aim.clone().sub(c.pos).normalize();
    let a = cameraAt(0);
    for (let f = 1; f < N; f++) {
      const b = cameraAt(f / FPS);
      const pan = dir(a).angleTo(dir(b)) * 180 / Math.PI * FPS;
      out.push({ t: f / FPS, pan, roll: Math.abs((b.roll || 0) - (a.roll || 0)) * 180 / Math.PI * FPS, travel: a.pos.distanceTo(b.pos) * FPS, fov: b.fov });
      a = b;
    }
    return out;
  });
  const half = {};
  for (const r of rows) {
    const k = Math.floor(r.t * 2) / 2;
    const h = (half[k] ||= { pan: 0, roll: 0, travel: 0 });
    h.pan = Math.max(h.pan, r.pan); h.roll = Math.max(h.roll, r.roll); h.travel = Math.max(h.travel, r.travel);
  }
  console.log('  t     pan deg/s  roll deg/s  travel u/s');
  for (const k of Object.keys(half).map(Number).sort((x, y) => x - y)) {
    const h = half[k];
    console.log(`${k.toFixed(1).padStart(5)} ${h.pan.toFixed(1).padStart(9)} ${h.roll.toFixed(1).padStart(10)} ${h.travel.toFixed(0).padStart(10)}${h.pan > Number(limit) ? '  <-- fast' : ''}`);
  }
} finally {
  await browser.close();
}
