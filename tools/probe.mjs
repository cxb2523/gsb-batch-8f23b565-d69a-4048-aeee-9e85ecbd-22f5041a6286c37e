// which explosion volumes is the camera inside, over the film?  node tools/probe.mjs
import fs from 'node:fs';
import { cameraAt, battleTime } from '../prototype-animatic/shots.js';
const src = fs.readFileSync(new URL('../prototype-animatic/battle.js', import.meta.url), 'utf8');
const list = eval(src.slice(src.indexOf('const EXPLOSIONS = [') + 'const EXPLOSIONS = '.length, src.indexOf('];', src.indexOf('const EXPLOSIONS = [')) + 1));
const worst = new Map();
for (let t = 0; t <= 45; t += 0.25) {
  const tau = battleTime(t), p = cameraAt(t).pos;
  list.forEach((e, i) => {
    const age = tau - e.t;
    if (age <= 0.01 || age >= 11) return;
    const R = e.R * (1 - Math.exp(-age * 3.4)) * (1 + age * 0.09) + 0.2;
    const c = e.c.map((v, k) => v + (e.drift?.[k] ?? 0) * age);
    const inside = Math.hypot(p.x - c[0], p.y - c[1], p.z - c[2]) / R;
    if (inside < 1.25 && (!worst.has(i) || inside < worst.get(i)[1])) worst.set(i, [t, inside, R]);
  });
}
for (const [i, [t, d, R]] of worst) console.log(`volume ${i} c=${list[i].c} : closest t=${t} at ${d.toFixed(2)} radii (R=${R.toFixed(1)})`);
console.log([17.5, 19.5, 23].map((t) => `${t}: ${cameraAt(t).pos.toArray().map((v) => v.toFixed(1))}`).join(' | '));
