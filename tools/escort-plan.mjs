// Where the camera is during the ride back, to place the escorts. Usage: node tools/escort-plan.mjs
import * as THREE from '../film/vendor/three.module.js';
import { cameraAt, GUN, HIT, battleTime } from '../film/src/timeline.js';
const line = new THREE.Line3(GUN, HIT);
const f2 = (v) => v.toArray().map((x) => +x.toFixed(1)).join(',');
for (const t of [33, 33.4, 33.8, 34.2, 34.6]) {
  const c = cameraAt(t);
  const fwd = c.aim.clone().sub(c.pos).normalize();
  const right = fwd.clone().cross(new THREE.Vector3(0, 1, 0)).normalize();
  const up = right.clone().cross(fwd).normalize();
  const near = line.closestPointToPoint(c.pos, false, new THREE.Vector3());
  console.log(t, 'tau', battleTime(t).toFixed(2), 'pos', f2(c.pos), 'right', f2(right), 'up', f2(up), 'off-line', f2(c.pos.clone().sub(near)), 'speed', (cameraAt(t + 0.05).pos.distanceTo(c.pos) / 0.05).toFixed(0));
}
