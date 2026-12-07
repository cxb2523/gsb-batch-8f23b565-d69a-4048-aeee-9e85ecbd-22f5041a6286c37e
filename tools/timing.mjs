// Render time per film frame, from frames spread through the film.
// Usage: node tools/timing.mjs <baseUrl> [width] [samples] [frames]
import puppeteer from 'puppeteer-core';

const [base, width = '1920', samples = '48', count = '30'] = process.argv.slice(2);
const W = Number(width), H = Math.round((W * 9) / 16);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--force_high_performance_gpu', '--disable-gpu-watchdog'],
  defaultViewport: { width: W, height: H },
  protocolTimeout: 900000,
});
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log(String(e)));
  await page.goto(`${base}?capture=1&w=${W}`);
  await page.waitForFunction('window.film?.ready || window.filmError', { timeout: 180000 });
  const times = [];
  for (let k = 0; k < Number(count); k++) {
    const frame = Math.floor(((k + 0.5) / Number(count)) * 1350);
    const t0 = Date.now();
    // reading the picture back forces the GPU to finish before the clock stops
    await page.evaluate((frame, samples) => {
      window.film.renderFrame(frame, { samples });
      document.getElementById('view').toDataURL('image/png');
    }, frame, Number(samples));
    times.push({ t: frame / 30, s: (Date.now() - t0) / 1000 });
  }
  times.shift();   // the first frame also compiles shaders
  const mean = times.reduce((a, b) => a + b.s, 0) / times.length;
  const worst = [...times].sort((a, b) => b.s - a.s).slice(0, 3);
  console.log(`${W}x${H}, ${samples} samples: mean ${mean.toFixed(2)} s per frame, whole film about ${((mean * 1350) / 60).toFixed(0)} min`);
  console.log('slowest', worst.map((x) => `${x.t.toFixed(1)} s of film: ${x.s.toFixed(2)} s`).join('; '));
} finally {
  await browser.close();
}
