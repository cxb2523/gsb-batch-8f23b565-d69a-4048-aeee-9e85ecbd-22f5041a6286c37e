// Play every video on the preview-clip page as a viewer would. Usage: node tools/clips-check.mjs <url> <png> [width]
import puppeteer from 'puppeteer-core';
const [url, png, width = '1400'] = process.argv.slice(2);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: Number(width), height: Number(width) > 800 ? 900 : 844 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} ${m.location().url ?? ''}`); });
  const res = await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  console.log(url, res.status());
  for (const v of await page.$$('video')) {
    const r = await v.evaluate(async (v) => {
      v.scrollIntoView();
      v.muted = true; v.loop = false; v.currentTime = 0;
      await v.play();
      const ended = await new Promise((done) => { v.onended = () => done(true); setTimeout(() => done(false), 60000); });
      const q = v.getVideoPlaybackQuality();
      return `${v.currentSrc.split('/').pop().split('?')[0]} ${v.videoWidth}x${v.videoHeight} ${v.duration.toFixed(2)} s, played to end: ${ended}, dropped ${q.droppedVideoFrames}/${q.totalVideoFrames}`;
    });
    console.log(r);
  }
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: png });
  console.log(errors.length ? `errors:\n${errors.join('\n')}` : 'no page errors');
} finally {
  await browser.close();
}
