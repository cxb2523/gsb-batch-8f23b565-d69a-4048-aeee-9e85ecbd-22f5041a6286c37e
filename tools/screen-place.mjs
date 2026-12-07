// World position that lands on a given pixel (1920x1080) at film time t, at a distance from the camera.
// Usage: node tools/screen-place.mjs t px py dist [t px py dist ...]
import * as THREE from '../film/vendor/three.module.js';
import { cameraAt } from '../film/src/timeline.js';
const a = process.argv.slice(2).map(Number);
const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 20000);
for (let i = 0; i < a.length; i += 4) {
  const [t, px, py, dist] = a.slice(i, i + 4), c = cameraAt(t);
  cam.fov = c.fov; cam.position.copy(c.pos); cam.up.set(0, 1, 0); cam.lookAt(c.aim); cam.rotateZ(c.roll || 0);
  cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
  const ray = new THREE.Vector3(px / 960 - 1, 1 - py / 540, 0.5).unproject(cam).sub(c.pos).normalize();
  console.log(`t=${t} (${px},${py}) @${dist} -> [${c.pos.clone().addScaledVector(ray, dist).toArray().map((x) => Math.round(x))}]`);
}
