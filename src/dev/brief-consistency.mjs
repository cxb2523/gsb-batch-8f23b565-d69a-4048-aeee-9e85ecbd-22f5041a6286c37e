// ============================================================
//  ACCEPTANCE — one commission, one verdict, three stages.
//
//  The wheel card, the glaze card, the kiln card and the opened-kiln
//  appraisal used to judge the same brief with three copies of the
//  rules, so a row could be green live and deducted in the report (or
//  the reverse), and pay could be computed from a different brief
//  verdict than the one appraise returned.
//
//  This script builds two real pieces with the real Clay, the real
//  GlazeField survey (dip + wipe + stats), the real fire() and the real
//  appraise():
//
//    P  a vase that satisfies EVERY requirement (shape, sizes, wall,
//       body, glaze, crystal effect, reduction, peak bounds, no faults,
//       grade floor) on the Guild schedule the game would set;
//    V  the same brief and the same work, fired in oxidation instead
//       of reduction — exactly one requirement (atmos) is violated.
//
//  For each it asserts the four-way agreement the task asks for:
//
//      live requirement state  ==  appraise met[]  ==  Brief score
//                                                 ==  pay chain
//
//  and separately that fire-dependent rows (effect, and the not-yet
//  committed atmosphere/peak plan) are PENDING (ok === null) before the
//  firing is complete, never pass/fail. A third, catastrophic coat
//  covers the destructive path: zero pay and not accepted.
//
//  No GPU, no browser: three is only used for CPU DataTexture objects.
//  Run:  node src/dev/brief-consistency.mjs   (also part of `npm test`)
// ============================================================

import { Clay } from '../sim/clay.js';
import { ProfileBuffer } from '../render/potMesh.js';
import { GlazeField } from '../sim/glazeField.js';
import { GLAZE_BY_ID, guildSchedule, fire, safeCoat } from '../sim/glaze.js';
import { BODIES, FORMS } from '../game/lore.js';
import {
  appraise, liveRequirements, evaluateRequirements, payMultiplier,
} from '../game/scoring.js';
import { HUD, describeRequirements } from '../ui/hud.js';

let bad = 0;
const NL = String.fromCharCode(10);
const ok = (c, m) => { console.log(`   ${c ? 'ok  ' : 'FAIL'}  ${m}`); if (!c) bad++; };
const eq = (a, b, m) => ok(a === b, `${m}  (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

/* The acceptance brief deliberately stacks every kind of requirement
   the three stages display, including the fire-dependent ones. */
const COM = {
  id: 'accept-brief-consistency',
  title: 'Acceptance — the whole brief at once',
  from: 'the verification bench',
  pay: 200, rep: 100,
  require: {
    form: 'vase',
    minH: 18, maxH: 26,
    minD: 12, maxD: 20,
    maxWall: 0.6,
    body: 'ashstone',
    glaze: 'crystal',
    effect: 'crystal',
    atmos: 'reduction',
    minPeak: 1200, maxPeak: 1280,
    noDefects: true,
    minScore: 40,
  },
};
const COUNTED = ['form', 'minH', 'maxH', 'minD', 'maxD', 'maxWall', 'body',
  'glaze', 'effect', 'atmos', 'minPeak', 'maxPeak', 'noDefects'];

/** A deterministic vase thrown-by-sculpt to the brief's archetype and
 *  target ratio. Sculpt is the same Clay constructor path the game uses
 *  for backdrop and shelf pieces; the metrics it produces are the real
 *  ones appraise reads. */
function buildVase() {
  const c = new Clay({ mass: 1400, seed: 777, wobble: 0.1 });
  c.bodyDef = BODIES.find((b) => b.id === 'ashstone');
  const H = 22;
  const D = H / FORMS.vase.ratio;
  c.sculpt(FORMS.vase.profile, H, D, 0.42, 0.7);
  return c;
}

/** Run the REAL glaze application and survey: bind the field to the
 *  real profile buffer, dip the guided coat, wipe the foot exactly as
 *  the sponge tool does, then read field.stats(). */
function glazeReal(c, thickness) {
  const pb = new ProfileBuffer();
  pb.update(c);
  const field = new GlazeField();
  field.bindProfile(pb);
  const g = GLAZE_BY_ID[COM.require.glaze];
  field.dip(1.0, 0, thickness);   // depthFrac 1 = coat from the foot up
  field.upload();
  field.wipeFoot(0.75);           // game.js _glazeAction('wipe') argument
  const gs = field.stats();
  gs.slotIds = [g.id, null, null];
  return { field, gs, g };
}

/** Assemble one complete work through the real chain. `reductionOverride`
 *  replaces the Guild atmosphere (pass 0 for a deliberately oxidising
 *  plan — note 0 must be checked with != null, not truthiness). */
function assemble({ coatOverride = null, reductionOverride = null } = {}) {
  const c = buildVase();
  const m = c.metrics();
  const g = GLAZE_BY_ID[COM.require.glaze];

  // In Guild mode the coat dial is capped at 0.88 * safeCoat(); mirror
  // that so the perfect piece is built at a coat the guided game offers.
  const cap = safeCoat(g, m, COM.require);
  const coat = coatOverride ?? Math.min(0.13, 0.88 * cap);
  const { gs } = glazeReal(c, coat);

  const sched = guildSchedule([g], m, COM.require);
  if (reductionOverride != null) sched.reduction = reductionOverride;

  // The same layer extraction game.js does at the mid-firing check.
  const layers = [{
    glaze: g,
    coverage: gs.coverage[0],
    meanThick: gs.meanThick[0],
  }].filter((L) => gs.coverage[0] > 0.012 && gs.meanThick[0] > 0.004);

  const fr = fire(layers, sched, m);
  const rep = appraise({ clay: c, commission: COM, glazeStats: gs, fireResult: fr, schedule: sched });

  // The live maps the commission card would show at each stage, all
  // produced by the same liveRequirements() adapter the game calls.
  const wheelLive = liveRequirements(c, COM);
  const glazeLive = liveRequirements(c, COM, gs);
  const kilnLive = liveRequirements(c, COM, gs, sched, null, { scheduleCommitted: true });
  const finalLive = liveRequirements(c, COM, gs, sched, fr);
  const core = evaluateRequirements({
    clay: c, commission: COM, glazeStats: gs, schedule: sched, fireResult: fr,
    scheduleCommitted: true, fireComplete: true,
  });

  return { c, m, gs, g, sched, fr, rep, wheelLive, glazeLive, kilnLive, finalLive, core };
}

/** The four-way agreement every finished piece must satisfy. */
function assertFourWay(label, a, { expectBriefOk, expectFalseKeys }) {
  console.log(NL + `  ── ${label} ──`);

  // 1. The post-fire LIVE map (the card's final verdict path) and the
  //    appraisal `met` map are the same judgements, key by key.
  for (const k of COUNTED) {
    eq(a.finalLive[k]?.ok, a.rep.met[k]?.ok, `[${label}] live['${k}'] === met['${k}']`);
  }
  // The core evaluator appraise actually called agrees with the report.
  eq(a.core.briefOk, a.rep.briefOk, `[${label}] evaluator.briefOk === report.briefOk`);
  for (const k of COUNTED) {
    eq(a.core.met[k]?.ok, a.rep.met[k]?.ok, `[${label}] core.met['${k}'] === report.met['${k}']`);
  }

  // 2. The Brief score row is the counted met ratio of THAT same met.
  const countedEntries = Object.values(a.rep.met).filter((m) => !m.gate);
  const metN = countedEntries.filter((m) => m.ok === true).length;
  const wantBriefV = Math.round(100 * (metN / countedEntries.length));
  const briefRow = a.rep.rows.find((r) => r.k === 'Brief');
  eq(briefRow.v, wantBriefV, `[${label}] Brief row ${briefRow.v} === round(100 * ${metN}/${countedEntries.length})`);

  // 3. briefOk is literally "every counted met row is true".
  const briefOkFromMet = COUNTED.every((k) => a.rep.met[k]?.ok === true);
  eq(a.rep.briefOk, briefOkFromMet, `[${label}] report.briefOk is derived from the same met map`);
  eq(a.rep.briefOk, expectBriefOk, `[${label}] expected briefOk=${expectBriefOk}`);

  // 4. Pay is the commission fee times payMultiplier(total, briefOk) —
  //    the SAME briefOk the met map produced; destroyed ware is zero
  //    before the multiplier is consulted.
  const wantPay = a.rep.destroyed
    ? 0
    : Math.round((COM.pay ?? 60) * payMultiplier(a.rep.total, a.rep.briefOk));
  eq(a.rep.pay, wantPay, `[${label}] pay === fee * payMultiplier(total, briefOk)`);
  const wantAccepted = !a.rep.destroyed && a.rep.total >= 40 &&
    (!COM.require.minScore || a.rep.total >= COM.require.minScore);
  eq(a.rep.accepted, wantAccepted, `[${label}] accepted follows destroyed/score/minScore only`);

  // 5. The deliberately violated rows are exactly the expected ones.
  const falseKeys = COUNTED.filter((k) => a.rep.met[k]?.ok === false);
  eq(JSON.stringify(falseKeys), JSON.stringify(expectFalseKeys),
    `[${label}] violated rows are exactly ${expectFalseKeys.join(',') || '(none)'}`);

  console.log(`     total=${a.rep.total} grade=${a.rep.grade.g} Brief=${briefRow.v} ` +
    `briefOk=${a.rep.briefOk} accepted=${a.rep.accepted} destroyed=${a.rep.destroyed} pay=${a.rep.pay}`);
}

/* ================================================================== */

console.log('\n  BRIEF CONSISTENCY ACCEPTANCE (headless, no GPU)\n');

/* ---- P: the piece that satisfies the whole brief ------------------ */
const P = assemble();
ok(!P.fr.destroyed && P.fr.defects.length === 0,
  `P fires intact with no defects (crystal=${P.fr.crystal.toFixed(2)}, maturity=${P.fr.maturity.toFixed(2)})`);
ok(P.rep.total >= COM.require.minScore, `P clears the minScore gate (${P.rep.total} >= ${COM.require.minScore})`);
assertFourWay('P — every requirement met', P, { expectBriefOk: true, expectFalseKeys: [] });
eq(P.rep.rows.find((r) => r.k === 'Brief').v, 100, 'P — the Brief row is a full 100');
eq(P.rep.pay, 357, 'P — deterministic full-brief payout pin (200 * multiplier(91,true))');
ok(P.rep.accepted === true, 'P — the perfect piece is accepted');

/* ---- pending states BEFORE the firing completes ------------------- */
console.log(NL + '  ── pending before the kiln opens ──');
// Wheel stage: only the thrown geometry/body is knowable.
for (const k of ['form', 'minH', 'maxH', 'minD', 'maxD', 'maxWall', 'body']) {
  eq(P.wheelLive[k]?.ok, true, `wheel-stage live['${k}'] is decided true from the clay`);
}
for (const k of ['glaze', 'atmos', 'minPeak', 'maxPeak', 'effect', 'noDefects', 'minScore']) {
  eq(P.wheelLive[k]?.ok, null, `wheel-stage live['${k}'] is PENDING (ok=null)`);
  ok(P.wheelLive[k]?.pending === true, `wheel-stage live['${k}'] carries pending:true`);
}
// Glaze stage: the real survey decides glaze; the kiln plan and the
// fire outcomes are still unknown (and the placeholder default schedule
// must not be used to verdict atmos/peak).
eq(P.glazeLive.glaze?.ok, true, 'glaze-stage live["glaze"] agrees with the real field survey');
eq(P.glazeLive.glaze?.ok, P.rep.met.glaze?.ok, 'glaze-stage glaze verdict === final met.glaze');
for (const k of ['atmos', 'minPeak', 'maxPeak', 'effect', 'noDefects']) {
  eq(P.glazeLive[k]?.ok, null, `glaze-stage live['${k}'] stays PENDING`);
}
// Kiln stage with the committed schedule: atmos/peak are live and must
// already equal the post-appraisal verdicts; effect is still pending
// because the door is shut.
for (const k of ['atmos', 'minPeak', 'maxPeak']) {
  eq(P.kilnLive[k]?.ok, P.rep.met[k]?.ok,
    `kiln-stage live['${k}'] (${P.kilnLive[k]?.ok}) already equals final met['${k}'] (${P.rep.met[k]?.ok})`);
}
eq(P.kilnLive.effect?.ok, null, 'kiln-stage effect is PENDING before firing completes');
ok(P.kilnLive.effect?.pending === true, 'kiln-stage effect entry is flagged pending');
eq(P.kilnLive.noDefects?.ok, null, 'kiln-stage noDefects is PENDING until the open');

/* ---- V: the same work, wrong atmosphere ---------------------------- */
const V = assemble({ reductionOverride: 0 });   // oxidising plan vs reduction brief
ok(!V.fr.destroyed, 'V still survives the firing (the violation is the plan, not the pot)');
assertFourWay('V — one violated requirement (atmos)', V, {
  expectBriefOk: false,
  expectFalseKeys: ['atmos'],
});
eq(V.rep.met.atmos?.ok, false, 'V — appraise judges atmos unmet');
eq(V.kilnLive.atmos?.ok, false, 'V — the kiln card already showed atmos unmet (no green-to-red surprise)');
eq(V.kilnLive.effect?.ok, null, 'V — effect was PENDING on the kiln card before the open');
eq(V.finalLive.effect?.ok, true, 'V — the crystal effect itself still fired (the only miss is atmosphere)');
eq(V.rep.rows.find((r) => r.k === 'Brief').v, 92, 'V — Brief row is 92 = round(100*12/13)');
eq(V.rep.pay, 214, 'V — deterministic reduced-brief payout pin (200 * multiplier(90,false))');
ok(V.rep.pay < P.rep.pay, `V — the unmet brief is paid less than the full one (${V.rep.pay} < ${P.rep.pay})`);
ok(V.rep.accepted === true, 'V — a strong piece can still be accepted while the brief docks pay');
/* The exact contradiction the task names is now structurally impossible:
   the pay flag and the Brief score come from the same met map. */
ok(V.rep.briefOk === false && V.rep.pay === Math.round(COM.pay * payMultiplier(V.rep.total, false)),
  'V — pay used the unmet-brief multiplier, never the full-brief one');

/* ---- D: destructive result keeps zero pay -------------------------- */
console.log(NL + '  ── D — catastrophic run ──');
const D = assemble({ coatOverride: 0.30 });
ok(D.fr.destroyed === true, `D — the heavy coat welds the piece to the shelf (run=${D.fr.run.toFixed(2)})`);
ok(D.rep.destroyed === true, 'D — appraise reports destruction');
eq(D.rep.pay, 0, 'D — destroyed ware pays exactly zero');
eq(D.rep.accepted, false, 'D — destroyed ware is not accepted');
const dWantPay = D.rep.destroyed
  ? 0
  : Math.round(COM.pay * payMultiplier(D.rep.total, D.rep.briefOk));
eq(D.rep.pay, dWantPay, 'D — the settlement applies the destroyed zero guard before the multiplier');

/* ---- HUD rendering of the tri-state contract (DOM stub, no browser) - */
console.log(NL + '  ── HUD commission rows ──');
{
  const fakeClassList = () => ({ add() {}, remove() {}, toggle() {}, contains() { return false; } });
  const fakeEl = (tag) => ({
    tagName: tag, className: '', innerHTML: '', textContent: '', title: '',
    children: [], style: {}, dataset: {},
    classList: fakeClassList(),
    appendChild(child) { this.children.push(child); return child; },
    addEventListener() {},
  });
  const els = {};
  globalThis.document = {
    querySelector(sel) {
      if (sel === '#commission') return els.commission ??= fakeEl('aside');
      if (sel === '#com-reqs') return els.reqs ??= fakeEl('ul');
      if (sel === '#com-title') return els.title ??= fakeEl('div');
      if (sel === '#com-from') return els.from ??= fakeEl('div');
      if (sel === '#com-text') return els.text ??= fakeEl('p');
      return fakeEl('div');
    },
    createElement: (tag) => fakeEl(tag),
    addEventListener() {},
  };

  const hud = Object.create(HUD.prototype);
  hud._measure = () => {};

  // P's kiln-stage map: schedule rows decided, effect pending.
  hud.setCommission(COM, P.kilnLive);
  const reqs = describeRequirements(COM.require);
  eq(els.reqs.children.length, reqs.length, 'HUD — one row per described requirement');
  const rowState = (key) => {
    const i = reqs.findIndex((r) => r.key === key);
    return els.reqs.children[i]?.className;
  };
  eq(rowState('glaze'), 'met', 'HUD — met row gets the met class');
  eq(rowState('atmos'), 'met', 'HUD — kiln-decided reduction row is met');
  eq(rowState('effect'), 'pending', 'HUD — undecided effect row gets the pending class');
  const effectLi = els.reqs.children[reqs.findIndex((r) => r.key === 'effect')];
  ok(effectLi.innerHTML.includes('PENDING'), 'HUD — pending row shows the PENDING word');
  ok(!effectLi.innerHTML.includes('NOT MET'), 'HUD — pending row is not labelled failed');

  // V's kiln map carries the false atmos verdict.
  els.reqs.children.length = 0;
  hud.setCommission(COM, V.kilnLive);
  const atmosLi = els.reqs.children[reqs.findIndex((r) => r.key === 'atmos')];
  eq(atmosLi.className, 'unmet', 'HUD — violated row gets the unmet class');
  ok(atmosLi.innerHTML.includes('NOT MET'), 'HUD — violated row shows the NOT MET word');

  // The final appraisal met map renders every P row as met, gate included.
  els.reqs.children.length = 0;
  hud.setCommission(COM, P.rep.met);
  const allMet = els.reqs.children.every((li) => li.className === 'met');
  ok(allMet, 'HUD — the final met map renders every row (incl. minScore gate) as met');
}

/* ---- summary ------------------------------------------------------- */
console.log(bad ? NL + `  ${bad} ACCEPTANCE CHECK(S) FAILED` + NL
                : NL + '  brief is the single source of truth across wheel, glaze, kiln and pay' + NL);
process.exit(bad ? 1 : 0);
