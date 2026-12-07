// When is the camera inside an explosion? Usage: node tools/inside-fire.mjs
const [{ EXPLOSIONS }, { cameraAt, battleTime }] = await Promise.all([import('../film/src/fx/fire.js'), import('../film/src/timeline.js')]);
const spans = new Map();
for (let f = 0; f < 1350; f++) {
  const t = f / 30, tau = battleTime(t), cam = cameraAt(t).pos;
  EXPLOSIONS.forEach((b, i) => {
    const age = tau - b.t;
    if (age <= 0.01 || age >= (b.light ? 11 : 6)) return;
    const radius = b.R * 1.3 * (1 - Math.exp(-age * 3)) * (1 + age * 0.09) + 0.2;
    const d = Math.hypot(...[0, 1, 2].map((k) => cam.getComponent(k) - (b.c[k] + (b.drift?.[k] || 0) * age)));
    if (d > radius) return;
    const s = spans.get(i) || { from: t, to: t, deepest: 1, radius };
    s.to = t; s.deepest = Math.min(s.deepest, d / radius); spans.set(i, s);
  });
}
for (const [i, s] of spans) console.log(`boom ${i} c=${EXPLOSIONS[i].c} R=${s.radius.toFixed(1)}  inside ${s.from.toFixed(2)}-${s.to.toFixed(2)} s, deepest ${s.deepest.toFixed(2)} of radius`);
if (!spans.size) console.log('camera never inside a fireball');
