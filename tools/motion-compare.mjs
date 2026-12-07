// Peak camera pan (deg/s) per half second, mock-up vs film. Usage: node tools/motion-compare.mjs
const [mock, film] = await Promise.all([import('../prototype-animatic/shots.js'), import('../film/src/timeline.js')]);
const dir = (c) => c.aim.clone().sub(c.pos).normalize();
const peaks = ({ cameraAt }) => {
  const out = {};
  for (let f = 1; f < 1350; f++) {
    const k = Math.floor(f / 15) / 2;
    const d = dir(cameraAt((f - 1) / 30)).angleTo(dir(cameraAt(f / 30))) * 180 / Math.PI * 30;
    out[k] = Math.max(out[k] || 0, d);
  }
  return out;
};
const a = peaks(mock), b = peaks(film);
for (const k of Object.keys(a).map(Number).sort((x, y) => x - y)) if (Math.max(a[k], b[k]) > 30) console.log(k.toFixed(1).padStart(5), 'mock', a[k].toFixed(0).padStart(5), ' film', b[k].toFixed(0).padStart(5));
