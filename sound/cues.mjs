// Every event that should make a sound, read from the film itself: node sound/cues.mjs http://localhost:8086/
// Writes sound/events.json: battle-clock times and places, plus the clock and camera for every frame.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const base = process.argv[2] || 'http://localhost:8086/';
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11'],
  protocolTimeout: 300000,
});
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log(String(e)));
  await page.goto(`${base}?capture=1&w=320`);
  await page.waitForFunction('window.film?.ready || window.filmError', { timeout: 180000 });
  const data = await page.evaluate(async () => {
    const [G, { buildFlagship }, { EXPLOSIONS }, TL] = await Promise.all(
      ['./src/gunnery.js', './src/ships/flagship.js', './src/fx/fire.js', './src/timeline.js'].map((m) => import(new URL(m, location.href).href)));
    const THREE = await import('three');
    const events = [];
    const add = (kind, tau, p, size = 1) => events.push({ kind, tau, p: [p.x ?? p[0], p.y ?? p[1], p.z ?? p[2]], size });
    for (const sv of G.salvos(buildFlagship(TL.T_HIT).guns)) {
      add('gun', sv.t, sv.shells[1].s, sv.size);
      add('shellhit', sv.shells[1].hit, sv.shells[1].e, sv.size);
    }
    // one cue per burst: the rounds of a burst leave 60 ms apart
    for (const [kind, shots, gap] of [['pointdefence', G.pointDefence(), 0.1], ['enemyfire', G.returnFire(), 0.25]]) {
      let last = null;
      for (const s of shots) {
        if (!last || s.s.distanceTo(last.s) > 1 || s.t0 - last.t0 > gap) add(kind, s.t0, s.s);
        last = s;
      }
    }
    for (const b of EXPLOSIONS) add('boom', b.t, b.c, b.R);
    add('slugfire', TL.T_FIRE, TL.GUN);
    add('slughit', TL.T_HIT, TL.HIT);
    const frames = [];
    const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 20000);
    for (let f = 0; f <= TL.DURATION * 30; f++) {
      const t = f / 30, c = TL.cameraAt(t);
      cam.position.copy(c.pos); cam.up.set(0, 1, 0); cam.lookAt(c.aim); cam.rotateZ(c.roll || 0); cam.updateMatrixWorld(true);
      const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
      frames.push({ tau: TL.battleTime(t), pos: c.pos.toArray(), right: right.toArray() });
    }
    return { events, frames, duration: TL.DURATION };
  });
  fs.writeFileSync(new URL('./events.json', import.meta.url), JSON.stringify(data));
  const count = {};
  for (const e of data.events) count[e.kind] = (count[e.kind] || 0) + 1;
  console.log(JSON.stringify(count), `${data.frames.length} frames`);
} finally {
  await browser.close();
}
