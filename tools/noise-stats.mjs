// Percentiles of the shared 3D noise channels, for calibrating shaders. Usage: node tools/noise-stats.mjs
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync('film/src/gfx/noise.js', 'utf8').replace("from 'three'", `from '${pathToFileURL(path.resolve('film/vendor/three.module.js'))}'`);
const tmp = path.resolve('tools/.noise-tmp.mjs');
fs.writeFileSync(tmp, src);
const { noise3D } = await import(pathToFileURL(tmp));
const d = noise3D().image.data;
fs.unlinkSync(tmp);
for (let c = 0; c < 4; c++) {
  const v = [];
  for (let i = c; i < d.length; i += 4 * 7) v.push(d[i] / 255);
  v.sort((a, b) => a - b);
  console.log('RGBA'[c], [0.02, 0.1, 0.25, 0.5, 0.75, 0.9, 0.98].map((q) => `${q}:${v[Math.floor(q * (v.length - 1))].toFixed(2)}`).join('  '));
}
