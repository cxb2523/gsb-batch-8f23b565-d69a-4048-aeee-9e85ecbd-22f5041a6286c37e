// Fighters must never be switched off, so squadrons that cross the wreck need a turn that takes them clear.
// Usage: node tools/fighter-clear.mjs          check the offsets in film/src/ships/fighterpaths.js
//        node tools/fighter-clear.mjs search   find the smallest offset for every squadron that needs one
import * as THREE from '../film/vendor/three.module.js';
const [{ fighterPaths, fighterAt, turned, NF, AWAY }, { cameraAt, battleTime }, { TARGETS }] = await Promise.all(
  [import('../film/src/ships/fighterpaths.js'), import('../film/src/timeline.js'), import('../film/src/gunnery.js')]);

const WRECK = 90;              // from the flagship's centre, once the clock is past 9 s
const frames = Array.from({ length: 1350 }, (_, f) => {
  const t = f / 30, tau = battleTime(t), c = cameraAt(t).pos;
  return { t, tau, s: turned(tau), cam: [c.x, c.y, c.z], near: t >= 14 && t < 28 ? 60 : 30 };
});
const others = ['T1', 'T3', 'K'].map((k) => TARGETS[k].p);
// distance to the flagship's spine
const hull = (x, y, z) => Math.hypot(x - Math.min(100, Math.max(-85, x)), y - 2, z);

// base positions of one squadron at every frame, then the worst shortfall of an offset against the rules
function squadron(paths, n) {
  const p = new THREE.Vector3();
  return paths.slice(n * 5, n * 5 + 5).map((path) => frames.map((f) => fighterAt(path, f.tau, p).toArray()));
}
function worst(base, d) {
  const m = { wreck: 1e9, cam: 1e9, hull: 1e9, ship: 1e9, ok: true };
  for (const track of base) {
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i], b = track[i];
      if (f.s === 0) continue;                       // before the turn nothing can differ
      const x = b[0] + d[0] * f.s, y = b[1] + d[1] * f.s, z = b[2] + d[2] * f.s;
      const cam = Math.hypot(x - f.cam[0], y - f.cam[1], z - f.cam[2]);
      const camWas = Math.hypot(b[0] - f.cam[0], b[1] - f.cam[1], b[2] - f.cam[2]);
      m.cam = Math.min(m.cam, cam);
      if (cam < Math.min(f.near, f.near === 60 ? 60 : camWas)) m.ok = false;
      if (f.tau >= 9) { const r = Math.hypot(x, y, z); m.wreck = Math.min(m.wreck, r); if (r < WRECK) m.ok = false; }
      if (f.tau < 10) { const h = hull(x, y, z); m.hull = Math.min(m.hull, h); if (h < Math.min(22, hull(...b))) m.ok = false; }
      for (const o of others) {
        const s = Math.hypot(x - o.x, y - o.y, z - o.z);
        m.ship = Math.min(m.ship, s);
        if (s < Math.min(45, Math.hypot(b[0] - o.x, b[1] - o.y, b[2] - o.z))) m.ok = false;
      }
      if (!m.ok && m.quick) return m;
    }
  }
  return m;
}

const search = process.argv[2] === 'search';
const dirs = Array.from({ length: 300 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 300, r = Math.sqrt(1 - y * y), a = i * 2.39996323;
  return [Math.cos(a) * r, y, Math.sin(a) * r];
});
const found = {};
for (const kind of ['friend', 'enemy']) {
  const plain = fighterPaths(kind, {}), used = fighterPaths(kind);
  for (let n = 0; n < NF / 5; n++) {
    const key = `${kind}${n}`, base = squadron(plain, n);
    // the squadrons the old rule would have switched off at some moment
    const crosses = base.some((track) => track.some((b, i) => frames[i].tau > 9 && Math.hypot(...b) < 75));
    if (!crosses) continue;
    if (search) {
      let best = null;
      for (let size = 20; size <= 240 && !best; size += 4) {
        for (const u of dirs) {
          const d = u.map((v) => Math.round(v * size));
          if (!worstQuick(base, d)) continue;
          best = d;
          break;
        }
      }
      found[key] = best;
      console.log(key, best ? `offset ${best.join(', ')}  length ${Math.hypot(...best).toFixed(0)}` : 'NOTHING FOUND');
    } else {
      const m = worst(squadron(used, n), [0, 0, 0]);
      const offset = AWAY[key];
      // the rules compare with the unturned path, so judge the offset against that
      const judged = worst(base, offset || [0, 0, 0]);
      console.log(`${key}  offset ${offset ? offset.join(',') : 'none'}  nearest: wreck ${m.wreck.toFixed(0)}, camera ${judged.cam.toFixed(0)}, flagship spine ${judged.hull.toFixed(0)}  ${judged.ok ? 'ok' : 'BREAKS A RULE'}`);
    }
  }
}
if (search) console.log(`export const AWAY = ${JSON.stringify(found)};`);

function worstQuick(base, d) {
  for (const track of base) {
    for (let i = 0; i < frames.length; i += 2) if (!passes(track[i], frames[i], d)) return false;
  }
  return worst(base, d).ok;
}
function passes(b, f, d) {
  if (f.s === 0) return true;
  const x = b[0] + d[0] * f.s, y = b[1] + d[1] * f.s, z = b[2] + d[2] * f.s;
  if (f.tau >= 9 && Math.hypot(x, y, z) < WRECK) return false;
  const cam = Math.hypot(x - f.cam[0], y - f.cam[1], z - f.cam[2]);
  if (cam < f.near && (f.near === 60 || cam < Math.hypot(b[0] - f.cam[0], b[1] - f.cam[1], b[2] - f.cam[2]))) return false;
  return !(f.tau < 10 && hull(x, y, z) < Math.min(22, hull(...b)));
}
