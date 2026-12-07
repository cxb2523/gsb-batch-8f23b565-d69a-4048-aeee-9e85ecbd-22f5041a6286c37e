// Open a review page, scroll it, count loaded pictures, screenshot. Usage: node tools/page-check.mjs <url> <png> [width]
import puppeteer from 'puppeteer-core';
const [url, png, width = '1400'] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: Number(width), height: 900 });
  const res = await page.goto(url, { waitUntil: 'networkidle0', timeout: 120000 });
  await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } });
  // a dropped request shows as complete but empty until the page retries it, so give the retries time
  await page.waitForFunction(() => [...document.images].every((i) => i.naturalWidth > 0), { timeout: 60000 }).catch(() => {});
  const n = await page.evaluate(() => ({ all: document.images.length, ok: [...document.images].filter((i) => i.naturalWidth > 0).length }));
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: png });
  console.log(url, res.status(), `pictures loaded ${n.ok}/${n.all}`);
} finally { await browser.close(); }
