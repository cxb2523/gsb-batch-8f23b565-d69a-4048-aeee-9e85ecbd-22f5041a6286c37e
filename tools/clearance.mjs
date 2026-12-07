// How close does the film camera come to solid geometry? Usage: node tools/clearance.mjs <baseUrl> [from] [to] [step]
import puppeteer from 'puppeteer-core';

const [base, from = '14', to = '28', step = '0.25'] = process.argv.slice(2);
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
  const out = await page.evaluate((from, to, step) => {
    const { world, cameraAt, battleTime } = window.film.debug;
    const THREE_V = cameraAt(0).pos.constructor;
    const rows = [];
    const p = new THREE_V(), m = new (world.scene.matrixWorld.constructor)();
    for (let t = from; t <= to + 1e-6; t += step) {
      world.update(battleTime(t), t);
      world.scene.updateMatrixWorld(true);
      const cam = cameraAt(t).pos;
      let best = 1e9, what = '';
      world.scene.traverseVisible((o) => {
        if (!o.isMesh || o.geometry.isInstancedBufferGeometry || o.material.depthTest === false) return;
        const label = () => `${o.isInstancedMesh ? 'part' : 'mesh'} ${o.parent?.parent?.position.toArray().map((x) => x.toFixed(0))}`;
        if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        if (o.isInstancedMesh) {
          for (let i = 0; i < o.count; i++) {
            o.getMatrixAt(i, m);
            m.premultiply(o.matrixWorld);
            p.setFromMatrixPosition(m);
            const d = p.distanceTo(cam) - m.getMaxScaleOnAxis() * 0.5;
            if (d < best) { best = d; what = label(); }
          }
        } else {
          p.copy(o.geometry.boundingSphere.center).applyMatrix4(o.matrixWorld);
          if (p.distanceTo(cam) - o.geometry.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis() > best) return;
          const a = o.geometry.attributes.position;
          for (let i = 0; i < a.count; i++) {
            p.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld);
            const d = p.distanceTo(cam);
            if (d < best) { best = d; what = label(); }
          }
        }
      });
      rows.push(`${t.toFixed(2)}  cam ${cam.toArray().map((x) => x.toFixed(0)).join(',')}  nearest ${best.toFixed(1)}  ${what}`);
    }
    return rows.join('\n');
  }, Number(from), Number(to), Number(step));
  console.log(out);
} finally {
  await browser.close();
}
