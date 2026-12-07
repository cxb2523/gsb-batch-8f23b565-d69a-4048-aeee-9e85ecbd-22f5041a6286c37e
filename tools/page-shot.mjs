// Screenshot any page and report broken images.  node tools/page-shot.mjs <url> <out.png>
import puppeteer from 'puppeteer-core';
const [url, out] = process.argv.slice(2);
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, defaultViewport: { width: 1400, height: 1000 } });
try {
  const p = await b.newPage();
  const res = await p.goto(url, { waitUntil: 'networkidle0' });
  const info = await p.evaluate(async () => {
    const imgs = [...document.images];
    imgs.forEach((i) => (i.loading = 'eager'));
    await Promise.all(imgs.map((i) => (i.complete && i.naturalWidth ? 0 : new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 30000); }))));
    return { images: imgs.length, broken: imgs.filter((i) => !i.naturalWidth).length };
  });
  console.log(res.status(), JSON.stringify(info));
  await p.screenshot({ path: out });
} finally {
  await b.close();
}
