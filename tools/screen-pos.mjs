// Where do points of the battle land on screen? Usage: node tools/screen-pos.mjs [t1,t2,...]
// Prints pixel position at 1920x1080 and distance for each named point ("-" = behind the camera or out of frame).
import * as THREE from '../film/vendor/three.module.js';
import { cameraAt, GUN } from '../film/src/timeline.js';

const times = (process.argv[2] || '1,3,5,7,8.5,9.6,38.6,40,42,44').split(',').map(Number);
const points = {
  flagship: [0, 0, 0], bow: [98, 0, 0], stern: [-80, 0, 0], eA: [322, 40, -515], eB: [-420, 62, -600], eC: [62, -48, -800],
  eD: [-520, -8, 150], eE: [420, 92, 62], gun: GUN.toArray(), ...JSON.parse(process.env.EXTRA || '{}'),
};
const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 20000);
for (const t of times) {
  const c = cameraAt(t);
  cam.fov = c.fov; cam.position.copy(c.pos); cam.up.set(0, 1, 0); cam.lookAt(c.aim); cam.rotateZ(c.roll || 0);
  cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
  const row = Object.entries(points).map(([name, p]) => {
    const v = new THREE.Vector3(...p), d = v.distanceTo(c.pos);
    v.project(cam);
    const on = v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1;
    return `${name} ${on ? `${Math.round((v.x + 1) * 960)},${Math.round((1 - v.y) * 540)}` : '-'} (${d.toFixed(0)})`;
  });
  console.log(`t=${t}: ${row.join(' | ')}`);
}
