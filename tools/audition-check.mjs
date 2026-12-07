// Use the listening page as a listener would. Usage: node tools/audition-check.mjs <url> <png> [width]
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
  console.log(url, res.status());
  await page.waitForFunction(() => document.querySelector('video').readyState >= 1, { timeout: 60000 });
  await page.screenshot({ path: png });
  await page.$eval('video', (v) => { v.currentTime = 9; return v.play(); });
  await wait(2500);
  for (const b of await page.$$('.m')) {
    await b.click();
    await wait(3000);
    console.log(await b.evaluate((b) => b.textContent), '->', await page.$eval('video', (v) =>
      `${v.currentSrc.split('/').pop().split('?')[0]} at ${v.currentTime.toFixed(1)} s${v.paused ? ' paused' : ''}, audio bytes decoded ${v.webkitAudioDecodedByteCount}`));
  }
  for (const a of await page.$$('audio')) {
    console.log(await a.evaluate(async (a) => {
      a.muted = true;
      await a.play();
      await new Promise((r) => setTimeout(r, 600));
      a.pause();
      return `${a.currentSrc.split('/').pop().split('?')[0]} ${a.duration.toFixed(1)} s, played to ${a.currentTime.toFixed(1)}`;
    }));
  }
  console.log(errors.length ? `errors:\n${errors.join('\n')}` : 'no page errors');
} finally {
  await browser.close();
}
