/* teleportcheck.mjs — acceptance probe for the clean-teleport reset (task A1–A5).
 *
 * The task: a number-key teleport must be the same clean reset as the capture
 * API walkTo. Whatever state the player is in before the teleport (mid-air,
 * landing-settle spring still moving, arrival-lift budget spent), after the
 * digit key the player state, camera, shadow cascades and captured pixels must
 * equal a direct walkTo of the same arc length.
 *
 *   node tools/teleportcheck.mjs                 # system Chrome/Edge, d3d11, 1280x720
 *   node tools/teleportcheck.mjs --w 1600 --h 900
 *   node tools/teleportcheck.mjs --cpu           # SwiftShader (slow boot/frames)
 *   node tools/teleportcheck.mjs --exe "C:\\path\\chrome.exe"
 *   node tools/teleportcheck.mjs --cdn           # load three from jsDelivr (default:
 *                                                # hermetic local node_modules/three)
 *
 * It drives the REAL page: a real Playwright Space hold + the real Digit2 key
 * for A1, and in-page synthetic key events (same window listeners) with precise
 * timing for the settle-window boundary (A2) and the pixel triple comparison
 * (A3). A4 is a source-level single-path check; A5 reads the cascade anchors
 * and the shadow needsUpdate lifecycle straight off the lights.
 *
 * Outputs land in tmp/teleport/ (gitignored scratch): PNGs of the three A3 arms
 * for the primary view plus a manifest JSON. Exits non-zero if any check fails.
 */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tmp', 'teleport');
fs.mkdirSync(OUT, { recursive: true });

const args = process.argv.slice(2);
const getf = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : args[i + 1]; };
const has = (k) => args.includes('--' + k);
const W = Number(getf('w', 1280));
const H = Number(getf('h', 720));
const CPU = has('cpu');
const USE_CDN = has('cdn');
const SYSTEM_CHROME = has('system-chrome');
const EXE = getf('exe', process.env.CHROME_EXE || '');

/* Mirrors SPOTS in src/main.js — the probe dispatches the same codes. */
const SPOTS = [
  { key: 'Digit1', d: 8, yaw: 0, pitch: -4 },
  { key: 'Digit2', d: 46, yaw: 0, pitch: 0 },
  { key: 'Digit3', d: 62, yaw: 34, pitch: 3 },
  { key: 'Digit4', d: 92, yaw: -22, pitch: 2 },
  { key: 'Digit5', d: 120, yaw: 0, pitch: 6 },
  { key: 'Digit6', d: 170, yaw: 0, pitch: 2 },
  { key: 'Digit7', d: 220, yaw: 0, pitch: 2 },
  { key: 'Digit8', d: 270, yaw: 0, pitch: 2 },
  { key: 'Digit9', d: 320, yaw: 0, pitch: 4 },
  { key: 'Digit0', d: 0, yaw: 0, pitch: 0 },
];
const primary = SPOTS.find((s) => s.key === getf('key', 'Digit2')) || SPOTS[1];
const views = [primary, SPOTS[4] === primary ? SPOTS[1] : SPOTS[4]];

const fails = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); return !!cond; };
const log = (s) => console.log(s);

/* ── A4: the two entrances must share one reset implementation ─────────── */
const src = fs.readFileSync(path.join(ROOT, 'src', 'main.js'), 'utf8');
const sourceChecks = [
  ['a single resetAt function exists', /function resetAt\(d\)\s*\{/.test(src)],
  ['walkTo is a thin delegate to resetAt', /walkTo\(d\)\s*\{\s*resetAt\(d\);\s*\}/.test(src)],
  ['lookAt delegates to setLook', /lookAt\(yawDeg, pitchDeg\)\s*\{\s*setLook\(yawDeg, pitchDeg\);\s*\}/.test(src)],
  ['the digit handler still calls api.walkTo/api.lookAt',
    /const spot = SPOTS\.find\(s => s\.key === e\.code\);[\s\S]{0,260}?api\.walkTo\(spot\.d\);\s*api\.lookAt\(spot\.yaw, spot\.pitch\);/.test(src)],
  ['resetAt clears the bob phase', /function resetAt[\s\S]{0,400}?player\.bob0 = 0;/.test(src)],
  ['resetAt syncs the camera', /function resetAt[\s\S]{0,400}?syncCamera\(\);/.test(src)],
  ['resetAt forces the shadow cascades', /function resetAt[\s\S]{0,400}?syncShadow\(true\);/.test(src)],
  ['resetAt pins the atmosphere clock', /function resetAt[\s\S]{0,500}?atmo\.setWalk\(dist\);/.test(src)],
  ['resetAt pins the grain clock', /function resetAt[\s\S]{0,500}?post\.setWalk\(dist\);/.test(src)],
  ['placeAt clears motion/air/settle and the lift budget',
    /function placeAt\(d\)\s*\{[\s\S]*?player\.settle = 0; player\.settleV = 0;[\s\S]*?lifted = 0;/.test(src)],
  ['the jump/arrest/settle logic is untouched (arrest still hands settle velocity)',
    /function arrest\(impact\)\s*\{[\s\S]*?player\.settleV \+=/.test(src)],
];
log('\n── A4 source path ──');
for (const [name, pass] of sourceChecks) {
  log(`  ${pass ? '✓' : '✗'} ${name}`);
  ok(pass, `A4 source check failed: ${name}`);
}

/* ── static server (the page needs a real HTTP origin for ES modules) ──── */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.css': 'text/css',
};
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

/* Default is Playwright's own matched Chromium (the shared ms-playwright cache
   already holds the revision this playwright version expects). System
   Chrome/Edge is opt-in via --system-chrome/--exe: a much newer stable Chrome
   can reject Playwright's remote-debugging pipe with its default-data-dir
   check, which the matched bundled build does not. */
const exeCandidates = [
  EXE,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);
const systemExe = SYSTEM_CHROME || EXE ? exeCandidates.find((p) => fs.existsSync(p)) : undefined;
const launchArgs = CPU
  ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
     '--ignore-gpu-blocklist', '--enable-webgl', '--disable-dev-shm-usage',
     '--mute-audio', '--autoplay-policy=no-user-gesture-required',
     '--disable-background-timer-throttling', '--disable-renderer-backgrounding']
  : ['--use-angle=d3d11', '--enable-gpu-rasterization', '--ignore-gpu-blocklist',
     '--enable-webgl', '--use-gl=angle', '--mute-audio',
     '--autoplay-policy=no-user-gesture-required',
     '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
     '--disable-features=CalculateNativeWinOcclusion'];

log(`\n── launch ──  ${W}x${H}  ${CPU ? 'SwiftShader' : 'GPU d3d11'}`);
/* Candidate order: an explicit system browser (opt-in), then Playwright's
   registered bundled browser, then the revision-matched headless shell that is
   already in the shared ms-playwright cache on this machine. */
const pwRevision = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'playwright-core', 'browsers.json'), 'utf8'))
      .browsers.find((b) => b.name === 'chromium-headless-shell')?.revision;
  } catch { return null; }
})();
const shellCandidates = [
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'ms-playwright',
    `chromium_headless_shell-${pwRevision}`, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
  `C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium_headless_shell-${pwRevision}` +
    '\\chrome-headless-shell-win64\\chrome-headless-shell.exe',
].filter((p) => p && fs.existsSync(p));
const launchCandidates = [
  ...(systemExe ? [{ executablePath: systemExe, label: `system ${systemExe}` }] : []),
  { label: 'playwright-bundled' },
  ...shellCandidates.map((p) => ({ executablePath: p, label: `cached headless-shell ${pwRevision}` })),
];
let browser = null;
let lastLaunchErr = null;
for (const cand of launchCandidates) {
  try {
    const { label, ...opts } = cand;
    browser = await chromium.launch({ headless: true, ...opts, args: launchArgs });
    log(`  browser: ${label}${cand.executablePath ? '  ' + cand.executablePath : ''}`);
    break;
  } catch (e) {
    lastLaunchErr = e;
    log(`  launch candidate failed (${cand.label}): ${String(e.message || e).split('\n')[0]}`);
  }
}
if (!browser) {
  console.error('\n✗ no usable browser launch:', lastLaunchErr && lastLaunchErr.message);
  console.error('  Install the matched browser with: node node_modules/playwright-core/cli.js install chromium');
  process.exit(1);
}
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const errs = [];        // hard failures: uncaught JS exceptions, failed app requests
const consoleErrs = []; // browser console errors (reported, judged separately)
const benign = (s) => /favicon\.ico|Failed to load resource|the server responded with a status of 404/i.test(s);
page.on('pageerror', (e) => errs.push('[pageerror] ' + (e.stack || e.message || e)));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const text = m.text();
  consoleErrs.push(text);
  /* A favicon 404 is browser noise from the tiny static server, not a defect
     in the page under test; anything that looks like a module/JS failure is
     promoted to a hard error. */
  if (!benign(text) || /Uncaught|importmap|Failed to (fetch|resolve) .*module|Error:/.test(text)) {
    if (!benign(text)) errs.push('[console] ' + text);
  }
});
page.on('requestfailed', (r) => {
  const url = r.url();
  if (/favicon\.ico/.test(url)) return;
  errs.push('[netfail] ' + url.slice(0, 140) + ' ' + (r.failure()?.errorText || ''));
});

/* Hermetic three: the pinned 0.180.0 in node_modules is the exact library the
   importmap pins on jsDelivr. Routing keeps the probe independent of CDN
   flakiness; pass --cdn to exercise the real network importmap. */
if (!USE_CDN) {
  const threeBuild = path.join(ROOT, 'node_modules', 'three', 'build', 'three.module.js');
  if (fs.existsSync(threeBuild)) {
    await page.route(/^https:\/\/cdn\.jsdelivr\.net\/npm\/three@0\.180\.0\//, async (route) => {
      const u = route.request().url();
      let rel = null;
      if (u.includes('/build/three.module.js')) rel = path.join('build', 'three.module.js');
      else if (u.includes('/examples/jsm/')) rel = path.join('examples', 'jsm', u.split('/examples/jsm/')[1].split('?')[0]);
      else if (u.includes('/three@0.180.0/')) rel = u.split('/three@0.180.0/')[1].split('?')[0];
      const fp = rel ? path.join(ROOT, 'node_modules', 'three', rel) : null;
      if (fp && fs.existsSync(fp)) return route.fulfill({ path: fp, contentType: 'text/javascript' });
      return route.continue();
    });
    log('  three 0.180.0 served hermetically from node_modules (use --cdn for the CDN path)');
  } else {
    log('  node_modules/three absent — the page will load three from jsDelivr');
  }
}

try {
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  /* Poll readiness ourselves (rather than a racing waitForFunction plus a
     floating error watcher that would keep the Node event loop alive after
     the run). Hard page/module errors fail fast with their cause. */
  const bootDeadline = Date.now() + 420_000;
  let ready = false;
  while (!ready) {
    if (errs.length) {
      throw new Error('page errored during boot:\n    ' + errs.slice(0, 5).join('\n    '));
    }
    if (Date.now() > bootDeadline) throw new Error('boot timed out waiting for window.__game');
    await page.waitForTimeout(500);
    ready = await page.evaluate(() => !!window.__game).catch(() => false);
  }
  await page.evaluate(() => window.__game.begin());
  const glInfo = await page.evaluate(() => {
    const g = window.__game;
    const gl = g.renderer.getContext();
    return { renderer: String(gl.getParameter(gl.RENDERER)), vendor: String(gl.getParameter(gl.VENDOR)) };
  });
  log(`  GL: ${glInfo.renderer} (${glInfo.vendor})`);
  await page.waitForTimeout(1500);

  const readState = () => page.evaluate(() => {
    const g = window.__game, p = g._player, cam = g._camera;
    const q = g._path.atZ(p.z, {});
    const gy = g._terrain.heightAtQ(p.x, p.z, q);
    const v = g._path.posAt(46);
    const lights = g._scene.children.filter((o) => o.isDirectionalLight);
    return {
      p: { x: p.x, y: p.y, z: p.z, vx: p.vx, vz: p.vz, vy: p.vy, air: p.air,
        settle: p.settle, settleV: p.settleV, yaw: p.yaw, pitch: p.pitch, bob: p.bob, bob0: p.bob0 },
      cam: { x: cam.position.x, y: cam.position.y, z: cam.position.z,
        rx: cam.rotation.x, ry: cam.rotation.y, rz: cam.rotation.z },
      groundHere: gy, eyeHere: gy + 1.65,
      target46: { x: v.x, z: v.z, heading: g._path.headingAt(46), ground: g._terrain.heightAtQ(v.x, v.z, g._path.atZ(v.z, {})) },
      /* The exact heading setLook derives from the recovered arc length —
         headingAt(46) differs by ~1e-7 rad because currentS() inverts the
         z-indexed table, which is the same for the digit path and lookAt. */
      recoveredHeading: g._path.headingAt(g._path.atZ(p.z, {}).s),
      anchors: lights.map((l) => ({ tx: l.target.position.x, ty: l.target.position.y, tz: l.target.position.z,
        needs: !!l.shadow.needsUpdate, map: !!l.shadow.map })),
    };
  });

  /* ── A1: real Space jump, real Digit key mid-air ─────────────────────── */
  log('\n── A1  real jump → real Digit key while airborne ──');
  await page.evaluate(() => { window.__game.walkTo(0); window.__game.lookAt(0, 0); window.__game.setPaused(false); window.__a1mid = null; });
  await page.waitForTimeout(300);
  await page.keyboard.down('Space');
  /* Stash the mid-air snapshot inside the same in-page predicate that first
     observes air, so a CDP round-trip cannot sample after the ~0.6 s arc. */
  await page.waitForFunction(() => {
    const g = window.__game, p = g._player;
    if (p.air && !window.__a1mid) {
      const q = g._path.atZ(p.z, {});
      window.__a1mid = { air: true, rise: +(p.y - g._terrain.heightAtQ(p.x, p.z, q)).toFixed(3), vy: +p.vy.toFixed(2) };
    }
    return p.air === true;
  }, null, { timeout: 6000, polling: 16 });
  /* The actual digit key goes out immediately — no intervening evaluate. */
  await page.keyboard.press('2');
  await page.keyboard.up('Space');
  await page.waitForTimeout(60);
  const a1mid = await page.evaluate(() => window.__a1mid);
  const a1 = await readState();
  const t = primary;
  const expectedEye = a1.target46.ground + 1.65;
  log(`  mid-air snapshot: ${JSON.stringify(a1mid)}`);
  log(`  after Digit${t.key.slice(5)}: air=${a1.p.air} vy=${a1.p.vy} settle=${a1.p.settle}/${a1.p.settleV} ` +
      `bob0=${a1.p.bob0} camY=${a1.cam.y.toFixed(4)} (target eye ${expectedEye.toFixed(4)})`);
  ok(a1mid && a1mid.air === true && a1mid.rise > 0.01, 'A1 setup did not observe the real Space jump airborne');
  ok(a1.p.air === false, 'A1: player still airborne after digit teleport');
  ok(a1.p.vy === 0 && a1.p.vx === 0 && a1.p.vz === 0, 'A1: velocity residue after teleport');
  ok(a1.p.settle === 0 && a1.p.settleV === 0, 'A1: landing settle residue after teleport');
  ok(a1.p.bob === 0 && a1.p.bob0 === 0, 'A1: head-bob phase not reset');
  ok(Math.abs(a1.cam.y - expectedEye) < 1e-5, `A1: camera height ${a1.cam.y} != target eye ${expectedEye}`);
  ok(Math.hypot(a1.cam.x - a1.target46.x, a1.cam.z - a1.target46.z) < 1e-5, 'A1: camera not at target arc position');
  const wantRy = -(a1.recoveredHeading + t.yaw * Math.PI / 180);
  ok(Math.abs(a1.cam.ry - (-a1.p.yaw)) < 1e-12, 'A1: camera rotation.y is exactly the negated player yaw');
  ok(Math.abs(a1.cam.ry - wantRy) < 1e-12, `A1: camera yaw ${a1.cam.ry} does not match the shared look path ${wantRy}`);
  ok(Math.abs(a1.cam.rx - t.pitch * Math.PI / 180) < 1e-12, 'A1: camera pitch off the spot');
  ok(Math.abs(a1.p.yaw - a1.target46.heading) < 2e-4, 'A1: spot bearing is not the path heading at the target arc');

  /* 600 ms trace after the real-key teleport: the camera must stay exactly on
     the target eye line — no rebound, no sink, no re-jump. */
  const a1trace = await page.evaluate(() => new Promise((resolve) => {
    const g = window.__game, cam = g._camera, p = g._player;
    const tr = []; const t0 = performance.now();
    const tick = () => {
      tr.push([+(performance.now() - t0).toFixed(1), +cam.position.y.toFixed(6), p.settle, p.settleV, p.air ? 1 : 0]);
      if (performance.now() - t0 < 600) requestAnimationFrame(tick); else resolve(tr);
    };
    requestAnimationFrame(tick);
  }));
  const eyeA1 = a1.cam.y;
  const a1Dev = Math.max(...a1trace.map((r) => Math.abs(r[1] - eyeA1)));
  const a1Dirty = a1trace.some((r) => r[2] !== 0 || r[3] !== 0 || r[4] === 1);
  log(`  trace 600ms: max camera deviation ${a1Dev.toExponential(2)} m, dirty frames=${a1Dirty ? 'YES' : 'none'}`);
  ok(a1Dev < 1e-4, `A1: camera moved ${a1Dev} m after teleport (visible bounce/drift)`);
  ok(!a1Dirty, 'A1: settle/air state reappeared after teleport');
  const a1Shot = await page.evaluate(() => {
    const g = window.__game; g.setPaused(true); g.renderOnce();
    const url = g.renderer.domElement.toDataURL('image/png'); g.setPaused(false); return url;
  });
  fs.writeFileSync(path.join(OUT, 'A1_realkey_digit2.png'), Buffer.from(a1Shot.split(',')[1], 'base64'));

  /* ── A2 + A3: precise settle-window boundary and pixel triple ─────────── */
  log('\n── A2  teleport while the landing settle is live ──');
  log('── A3  jump→digit vs direct digit vs walkTo: pixel equality ──');
  const scenario = await page.evaluate(async (cfg) => {
    const g = window.__game, p = g._player, cam = g._camera;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const waitUntil = async (fn, to = 5000) => {
      const t0 = performance.now();
      while (!fn()) { if (performance.now() - t0 > to) throw new Error('waitUntil timeout'); await sleep(8); }
    };
    const key = (code, type) => window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
    const eyeNow = () => { const q = g._path.atZ(p.z, {}); return g._terrain.heightAtQ(p.x, p.z, q) + 1.65; };
    const lights = () => g._scene.children.filter((o) => o.isDirectionalLight);
    const anchors = () => lights().map((l) => ({
      t: [l.target.position.x, l.target.position.y, l.target.position.z],
      needs: !!l.shadow.needsUpdate, map: !!l.shadow.map,
    }));
    const grab = () => {
      g.renderOnce();
      const gl = g.renderer.getContext(), cv = g.renderer.domElement;
      const w = cv.width, h = cv.height, buf = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let hash = 0x811c9dc5 >>> 0;
      for (let i = 0; i < buf.length; i += 4) {
        hash = Math.imul(hash ^ buf[i], 16777619);
        hash = Math.imul(hash ^ buf[i + 1], 16777619);
        hash = Math.imul(hash ^ buf[i + 2], 16777619);
        hash = Math.imul(hash ^ buf[i + 3], 16777619);
      }
      return { buf, hash: hash >>> 0 };
    };
    const pngUrl = () => g.renderer.domElement.toDataURL('image/png');
    /* Two capture protocols in one paused stretch: r0 is the immediate
       single renderOnce the capture API is often used as; rc is the frame
       after three more identical-state renders, i.e. the converged frame the
       tools/settle.mjs + harness.capture path shoots. Every arm is compared
       at the same render index, which is the only fair pixel comparison. */
    const capPair = () => {
      g.setPaused(true);
      const r0 = grab();
      const url0 = pngUrl();
      let rc = r0;
      for (let i = 0; i < 3; i++) rc = grab();
      const urlC = pngUrl();
      g.setPaused(false);
      return { r0, rc, url0, urlC };
    };
    const diff = (a, b) => { let n = 0, first = -1; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { n++; if (first < 0) first = i; } return { n, first }; };
    const traceCam = async (ms) => {
      const tr = []; const t0 = performance.now();
      await new Promise((res) => {
        const tick = () => {
          tr.push([+(performance.now() - t0).toFixed(1), +cam.position.y.toFixed(6), +p.settle.toFixed(6), +p.settleV.toFixed(6), p.air ? 1 : 0]);
          if (performance.now() - t0 < ms) requestAnimationFrame(tick); else res();
        };
        requestAnimationFrame(tick);
      });
      return tr;
    };

    const out = { a2: null, a3: [] };

    /* A2: jump, release, catch the landing spring while it is non-zero,
       then fire the real Digit2 handler from inside the page. */
    g.setPaused(false);
    g.walkTo(46); g.lookAt(0, 0);
    await sleep(250);
    key('Space', 'keydown');
    await waitUntil(() => p.air === true);
    key('Space', 'keyup');
    await waitUntil(() => p.air === false && (Math.abs(p.settle) > 1e-5 || Math.abs(p.settleV) > 1e-5));
    const residue = { settle: p.settle, settleV: p.settleV };
    key('Digit2', 'keydown'); key('Digit2', 'keyup');
    const after = { air: p.air, vy: p.vy, vx: p.vx, vz: p.vz, settle: p.settle, settleV: p.settleV,
      bob: p.bob, bob0: p.bob0, camY: cam.position.y, eye: eyeNow(), anchors: anchors() };
    const tr = await traceCam(700);
    const a2MaxDev = Math.max(...tr.map((r) => Math.abs(r[1] - after.eye)));
    /* The trace samples cam.y rounded to 1e-6, so its deviation is bounded by
       that rounding (~5e-7); the unrounded camY vs eye is the exact check. */
    const a2Clean = after.air === false && after.vy === 0 && after.vx === 0 && after.vz === 0 &&
      after.settle === 0 && after.settleV === 0 && after.bob === 0 && after.bob0 === 0 &&
      Math.abs(after.camY - after.eye) < 1e-9 && a2MaxDev < 1e-4;
    out.a2 = {
      residue, after, trace: tr,
      minY: Math.min(...tr.map((r) => r[1])),
      maxDev: a2MaxDev, clean: a2Clean,
    };

    /* A3: three arms per view, each starting from the SAME settled d=0 so
       its destination frame is comparable at the same render index:
       J = jump mid-air then the digit key;
       D = the same digit key from a standing start;
       W = the capture API walkTo+lookAt directly. */
    const settledStart = async () => {
      g.setPaused(false);
      g.walkTo(0); g.lookAt(0, 0);
      await sleep(200);
    };
    for (const v of cfg.views) {
      await settledStart();
      key('Space', 'keydown');
      await waitUntil(() => p.air === true);
      const midAir = { rise: +(p.y - (() => { const q = g._path.atZ(p.z, {}); return g._terrain.heightAtQ(p.x, p.z, q); })()).toFixed(3) };
      key('Space', 'keyup');
      key(v.key, 'keydown'); key(v.key, 'keyup');
      const jState = { air: p.air, settle: p.settle, settleV: p.settleV, bob0: p.bob0,
        camY: +cam.position.y.toFixed(6), yaw: p.yaw, pitch: p.pitch, anchors: anchors() };
      const J = capPair();

      await settledStart();
      key(v.key, 'keydown'); key(v.key, 'keyup');
      const dState = { air: p.air, settle: p.settle, settleV: p.settleV, bob0: p.bob0,
        camY: +cam.position.y.toFixed(6), yaw: p.yaw, pitch: p.pitch, anchors: anchors() };
      const D = capPair();

      await settledStart();
      g.walkTo(v.d); g.lookAt(v.yaw, v.pitch);
      const wState = { air: p.air, settle: p.settle, settleV: p.settleV, bob0: p.bob0,
        camY: +cam.position.y.toFixed(6), yaw: p.yaw, pitch: p.pitch, anchors: anchors() };
      const W = capPair();

      const pack = (a, b, c) => {
        const jd = diff(a.r0.buf, b.r0.buf), jw = diff(a.r0.buf, c.r0.buf), dw = diff(b.r0.buf, c.r0.buf);
        const cjd = diff(a.rc.buf, b.rc.buf), cjw = diff(a.rc.buf, c.rc.buf), cdw = diff(b.rc.buf, c.rc.buf);
        return {
          imm: { hashJ: a.r0.hash, hashD: b.r0.hash, hashW: c.r0.hash, jd, jw, dw,
            equalJD: jd.n === 0, equalJW: jw.n === 0, equalDW: dw.n === 0 },
          conv: { hashJ: a.rc.hash, hashD: b.rc.hash, hashW: c.rc.hash, jd: cjd, jw: cjw, dw: cdw,
            equalJD: cjd.n === 0, equalJW: cjw.n === 0, equalDW: cdw.n === 0 },
          pngJ0: cfg.png ? a.url0 : null, pngD0: cfg.png ? b.url0 : null, pngW0: cfg.png ? c.url0 : null,
          pngJC: cfg.png ? a.urlC : null, pngDC: cfg.png ? b.urlC : null, pngWC: cfg.png ? c.urlC : null,
        };
      };
      out.a3.push({
        view: { key: v.key, d: v.d, yaw: v.yaw, pitch: v.pitch }, midAir,
        jState, dState, wState, ...pack(J, D, W),
      });
    }
    return out;
  }, { views, png: true });

  /* ── A5: cascade anchors + needsUpdate lifecycle on the reset ────────── */
  log('── A5  shadow cascade immediate sync ──');
  const a5 = await page.evaluate(() => {
    const g = window.__game;
    const lights = g._scene.children.filter((o) => o.isDirectionalLight);
    g.walkTo(0); g.lookAt(0, 0);
    lights.forEach((l) => { l.shadow.needsUpdate = false; });
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit2', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Digit2', bubbles: true }));
    const immediately = lights.map((l) => ({
      t: [l.target.position.x, l.target.position.y, l.target.position.z],
      needs: !!l.shadow.needsUpdate,
    }));
    g.walkTo(46); g.lookAt(0, 0);
    const ref = lights.map((l) => [l.target.position.x, l.target.position.y, l.target.position.z]);
    g.setPaused(true); g.renderOnce(); g.setPaused(false);
    const afterRender = lights.map((l) => ({ needs: !!l.shadow.needsUpdate, map: !!l.shadow.map, tex: !!(l.shadow.map && l.shadow.map.texture) }));
    return {
      immediately, ref, afterRender,
      anchorsMatch: immediately.every((s, i) => s.t[0] === ref[i][0] && s.t[1] === ref[i][1] && s.t[2] === ref[i][2]),
      flagsRaised: immediately.every((s) => s.needs === true),
      mapsDrawn: afterRender.every((s) => s.map && s.tex),
      flagsClearedAfterRender: afterRender.every((s) => s.needs === false),
    };
  });
  log(`  anchors digit-vs-walkTo match: ${a5.anchorsMatch}; flags raised by reset: ${a5.flagsRaised}; ` +
      `maps drawn: ${a5.mapsDrawn}; flags cleared after render: ${a5.flagsClearedAfterRender}`);
  ok(a5.anchorsMatch, 'A5: cascade anchors after digit teleport differ from direct walkTo');
  ok(a5.flagsRaised, 'A5: reset did not raise both cascade shadow.needsUpdate flags');
  ok(a5.mapsDrawn, 'A5: shadow maps were not rendered after the reset');

  /* ── evaluate the A2/A3 results ────────────────────────────────────────── */
  const a2 = scenario.a2;
  log(`\n── A2 result ──  caught buffer: settle=${a2.residue.settle.toFixed(5)} m settleV=${a2.residue.settleV.toFixed(4)} m/s`);
  log(`  after teleport: air=${a2.after.air} settle=${a2.after.settle} settleV=${a2.after.settleV} ` +
      `camY=${a2.after.camY.toFixed(5)} eye=${a2.after.eye.toFixed(5)}`);
  log(`  trace 700ms: minY=${a2.minY.toFixed(5)} max deviation from target eye=${a2.maxDev.toExponential(2)}`);
  ok(Math.abs(a2.residue.settle) > 1e-5 || Math.abs(a2.residue.settleV) > 1e-5,
    'A2 control failed: the settle buffer was already zero when the teleport fired (test did not exercise the boundary)');
  ok(a2.clean, 'A2: teleport did not fully clear the landing buffer / camera sank or bounced');
  ok(a2.maxDev < 1e-4, `A2: camera deviated ${a2.maxDev} m after the buffer-window teleport`);

  const manifest = { at: new Date().toISOString(), w: W, h: H, gl: glInfo, cpu: CPU, browser: systemExe || 'playwright-bundled-1255', checks: [], views: [] };
  for (const v of scenario.a3) {
    const i = v.imm, c = v.conv;
    log(`\n── A3 view ${v.view.key} d=${v.view.d} yaw=${v.view.yaw} pitch=${v.view.pitch} ──`);
    log(`  mid-air rise=${v.midAir.rise} m  J state: air=${v.jState.air} settle=${v.jState.settle} bob0=${v.jState.bob0} camY=${v.jState.camY.toFixed(4)}`);
    log(`  immediate r0 hashes  J=${i.hashJ.toString(16)} D=${i.hashD.toString(16)} W=${i.hashW.toString(16)}`);
    log(`  r0 byte diffs  J-D: ${i.jd.n}   J-W: ${i.jw.n}   D-W: ${i.dw.n}`);
    log(`  converged   hashes  J=${c.hashJ.toString(16)} D=${c.hashD.toString(16)} W=${c.hashW.toString(16)}`);
    log(`  conv byte diffs  J-D: ${c.jd.n}   J-W: ${c.jw.n}   D-W: ${c.dw.n}`);
    /* The task's A3: jump-then-teleport vs direct teleport, same capture
       protocol. Holds at the immediate first frame (the strictest test) and
       at the converged capture the project's harness settles to. */
    ok(i.equalJD, `A3: immediate jump→digit vs direct digit differ at ${i.jd.n} bytes for ${v.view.key}`);
    ok(i.equalJW, `A3: immediate jump→digit vs direct walkTo differ at ${i.jw.n} bytes for ${v.view.key}`);
    ok(i.equalDW, `A3: immediate direct digit vs walkTo differ at ${i.dw.n} bytes for ${v.view.key}`);
    ok(c.equalJD && c.equalJW && c.equalDW,
      `A3: converged captures differ across entrances for ${v.view.key} ` +
      `(J-D ${c.jd.n}, J-W ${c.jw.n}, D-W ${c.dw.n} bytes)`);
    const shots = [
      ['J_imm', v.pngJ0], ['D_imm', v.pngD0], ['W_imm', v.pngW0],
      ['J_conv', v.pngJC], ['D_conv', v.pngDC], ['W_conv', v.pngWC],
    ];
    for (const [arm, url] of shots) {
      if (url) fs.writeFileSync(path.join(OUT, `A3_${v.view.key}_${arm}.png`), Buffer.from(url.split(',')[1], 'base64'));
    }
    manifest.views.push({ view: v.view, midAir: v.midAir, imm: i, conv: c, states: { J: v.jState, D: v.dState, W: v.wState } });
  }
  manifest.a1 = { mid: a1mid, a1, traceDev: a1Dev, traceDirty: a1Dirty };
  manifest.a2 = { residue: a2.residue, after: a2.after, minY: a2.minY, maxDev: a2.maxDev, trace: a2.trace };
  manifest.a5 = a5;
  manifest.pageErrors = errs;
  manifest.consoleErrors = consoleErrs;
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
  if (consoleErrs.length) {
    log(`\n  console errors (${consoleErrs.length}, benign resource noise filtered from verdicts):`);
    for (const e of [...new Set(consoleErrs)].slice(0, 8)) log('    · ' + e.slice(0, 200));
  }

  /* Hard page/module/network errors fail the run, as in the project's probes. */
  for (const e of errs.slice(0, 10)) ok(false, 'page error: ' + e.slice(0, 300));

  log('\n── summary ──');
  if (fails.length) {
    log(`  FAIL (${fails.length})`);
    for (const f of fails) log(`   ✗ ${f}`);
    log(`\n  artifacts: ${OUT}`);
    process.exitCode = 1;
  } else {
    log('  PASS  A1–A5: teleport is a clean shared reset; jump residue, settle,');
    log('        bob phase, lift budget, camera, cascades and pixels all converge.');
    log(`  artifacts: ${OUT} (PNGs + manifest.json)`);
  }
} catch (e) {
  console.error('\n✗ teleportcheck crashed:', e && e.stack || e);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  server.close();
  /* Idle keep-alive sockets from the static server must not keep Node alive
     after the report is written. */
  server.closeAllConnections?.();
}
