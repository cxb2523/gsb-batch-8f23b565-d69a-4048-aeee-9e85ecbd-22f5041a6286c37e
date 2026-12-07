// Play the finished film from start to end in a real browser. Usage: node tools/final-check.mjs
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  await page.goto('http://localhost:8097/', { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('video').readyState >= 1, { timeout: 60000 });
  // play the whole film once, as a viewer would
  await page.$eval('video', (v) => v.play());
  await page.waitForFunction(() => document.querySelector('video').ended, { timeout: 90000, polling: 500 });
  console.log(await page.$eval('video', (v) => { const q = v.getVideoPlaybackQuality(); return `played to ${v.currentTime.toFixed(2)} s, ${q.totalVideoFrames} frames (${q.droppedVideoFrames} dropped), audio bytes ${v.webkitAudioDecodedByteCount}`; }));
  console.log('download link:', await page.$eval('a[download]', (a) => a.href));
} finally { await browser.close(); }
