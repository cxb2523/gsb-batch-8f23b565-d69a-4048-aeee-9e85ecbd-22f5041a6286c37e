// Drive the video page as a viewer would: load, play, jump to each shot. Usage: node tools/video-check.mjs <url> <png> [width]
import puppeteer from 'puppeteer-core';
const [url, png, width = '1400'] = process.argv.slice(2);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  await page.setViewport({ width: Number(width), height: Number(width) > 800 ? 900 : 844 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} ${m.location().url ?? ''}`); });
  const res = await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => document.querySelector('video').readyState >= 1, { timeout: 60000 });
  const info = await page.$eval('video', (v) => `${v.videoWidth}x${v.videoHeight}, ${v.duration.toFixed(2)} s`);
  console.log(url, res.status(), info);
  await page.screenshot({ path: png });
  const seen = [];
  for (const button of await page.$$('button')) {
    await button.click();
    await wait(2500);
    seen.push(await page.$eval('video', (v) => `${v.currentTime.toFixed(1)}${v.paused ? ' paused' : ''}`));
  }
  console.log('2.5 s after each shot button, the player is at:', seen.join(', '));
  const q = await page.$eval('video', (v) => { const p = v.getVideoPlaybackQuality(); return { total: p.totalVideoFrames, dropped: p.droppedVideoFrames }; });
  console.log(errors.length ? `errors:\n${errors.join('\n')}` : 'no page errors', `| decoded ${q.total} frames, dropped ${q.dropped}`);
} finally {
  await browser.close();
}
