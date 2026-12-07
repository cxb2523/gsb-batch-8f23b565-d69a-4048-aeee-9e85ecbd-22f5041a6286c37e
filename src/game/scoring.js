// ============================================================
//  CELADON — appraisal
//
//  Five marks out of a hundred. Form is the silhouette against the
//  archetype; Craft is what the hand did; Surface is the glazing;
//  Fire is what the kiln gave back; Brief is whether you made the
//  thing that was actually asked for.
// ============================================================

import { clamp, clamp01, lerp, smoothstep, roman } from '../core/util.js';
import { NS } from '../sim/clay.js';
import { proportions } from '../render/potMesh.js';
import { FORMS, BODIES } from './lore.js';

const GRADES = [
  { at: 96, g: 'I', name: 'Kiln-Blessed' },
  { at: 89, g: 'II', name: 'Exceptional' },
  { at: 80, g: 'III', name: 'Fine' },
  { at: 70, g: 'IV', name: 'Sound' },
  { at: 59, g: 'V', name: 'Serviceable' },
  { at: 46, g: 'VI', name: 'Passable' },
  { at: 32, g: 'VII', name: 'Poor' },
  { at: 16, g: 'VIII', name: 'Seconds' },
  { at: 0, g: 'IX', name: 'Shard' },
];

export function gradeFor(score) {
  for (const g of GRADES) if (score >= g.at) return g;
  return GRADES[GRADES.length - 1];
}

/** Sample the outer silhouette, normalised, for comparison with an archetype. */
export function silhouetteProfile(clay, n = 28) {
  const f = clay.floorSection();
  const out = new Float32Array(n);
  let maxR = 0;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const s = Math.min(NS - 1, Math.max(f, Math.floor(f + t * (NS - 1 - f))));
    out[i] = clay.ro[s];
    if (out[i] > maxR) maxR = out[i];
  }
  if (maxR > 1e-4) for (let i = 0; i < n; i++) out[i] /= maxR;
  return { p: out, maxR };
}

/* ------------------------------------------------------------------ */

/**
 * What a commission actually pays, as a multiple of its fee.
 *
 * Exported so the economy bench can weigh the books with the same
 * arithmetic the game pays out with, rather than a copy of it that can
 * drift.
 */
export function payMultiplier(total, briefOk) {
  return clamp(0.25 + (total / 100) ** 1.5 * 1.5, 0, 1.75) * (briefOk ? 1.15 : 0.7);
}

export function appraise(ctx) {
  const { clay, commission, glazeStats, fireResult, telemetry, schedule } = ctx;
  const req = commission?.require ?? {};
  const notes = [];

  const m = clay.metrics();
  const prop = proportions(clay);
  const form = FORMS[req.form] ?? FORMS.jar;

  /* ---------------- FORM ----------------
     measureForm() is the same measurement the live brief evaluator
     uses, so the Form score here and the live "A <form>" tick are one
     calculation, not two copies that can drift apart. */
  const { shapeScore, ratioScore, ratio } = measureForm(clay, req, form);

  const formScore = 100 * (0.52 * shapeScore + 0.28 * ratioScore + 0.20 * prop.grace);

  if (shapeScore > 0.82) notes.push({ good: 1, t: `The silhouette reads unmistakably as a ${form.name.toLowerCase()}.` });
  else if (shapeScore < 0.4) notes.push({ bad: 1, t: `It is not really a ${form.name.toLowerCase()}. The curve goes somewhere else.` });
  if (prop.grace < 0.35) notes.push({ bad: 1, t: 'The profile has kinks in it — the hand moved in steps, not in one pass.' });
  else if (prop.grace > 0.85) notes.push({ good: 1, t: 'One continuous curve from foot to lip. No hesitation anywhere in it.' });
  if (ratioScore < 0.35) {
    notes.push({ bad: 1, t: ratio > form.ratio ? 'Too tall for what it is.' : 'Too squat for what it is.' });
  }

  /* ---------------- CRAFT ---------------- */
  const thin = clamp01(smoothstep(0.85, 0.24, m.meanWall));
  const even = m.wallEven;
  const trueN = m.trueness;
  let scarSum = 0;
  for (let i = 0; i < NS; i++) scarSum += clay.scar[i];
  const scars = clamp01(1 - (scarSum / NS) * 2.6);
  const craftScore = 100 * clamp01(0.30 * thin + 0.30 * even + 0.24 * trueN + 0.16 * scars);

  if (m.meanWall < 0.34 && even > 0.6) notes.push({ good: 1, t: `A mean wall of ${m.meanWall.toFixed(2)} cm, held even. That is real throwing.` });
  if (m.meanWall > 0.75) notes.push({ bad: 1, t: 'Heavy. There is a lot of clay in there doing no work.' });
  if (even < 0.35) notes.push({ bad: 1, t: 'The wall is thick at the bottom and thin at the top. The lift never got under it.' });
  if (trueN < 0.55) notes.push({ bad: 1, t: 'It runs out of true. You can see the rim move when you turn it.' });
  else if (trueN > 0.93) notes.push({ good: 1, t: 'Dead true. Set it spinning and the rim does not move at all.' });
  if (scars < 0.5) notes.push({ bad: 1, t: 'Torn and dragged in places — the clay went dry under the hand.' });

  /* ---------------- SURFACE ---------------- */
  const gs = glazeStats ?? { totalCoverage: 0, evenness: 0, footClean: 1, meanThick: [0, 0, 0] };
  const cover = clamp01(gs.totalCoverage / 0.86);
  const evenGl = gs.evenness ?? 0;
  const foot = gs.footClean ?? 1;
  const thickOk = clamp01(1 - Math.abs(Math.max(...(gs.meanThick || [0])) - 0.13) / 0.16);
  const surfaceScore = 100 * clamp01(0.34 * cover + 0.28 * evenGl + 0.22 * thickOk + 0.16 * foot);

  if (cover < 0.4) notes.push({ bad: 1, t: 'Large areas went into the kiln bare.' });
  if (foot < 0.45) notes.push({ bad: 1, t: 'The foot was not wiped clean. That is how shelves get destroyed.' });
  else if (foot > 0.92 && cover > 0.6) notes.push({ good: 1, t: 'Glaze right down to a cleanly wiped foot ring.' });
  if (evenGl > 0.8 && cover > 0.6) notes.push({ good: 1, t: 'An even coat all the way round. Dipped in one motion, by the look of it.' });

  /* ---------------- FIRE ---------------- */
  const fr = fireResult ?? { maturity: 0, defects: [], destroyed: false, notes: [] };
  let fireScore;
  if (fr.destroyed) {
    fireScore = 0;
  } else {
    const defectPenalty = clamp01((fr.defects?.length ?? 0) * 0.19);
    const effects =
      clamp01(fr.crystal) * 0.9 + clamp01(fr.oilspot) * 0.85 + clamp01(fr.hare) * 0.6 +
      clamp01(fr.opal) * 0.7 + clamp01(fr.metal) * 0.6 + clamp01(fr.peel) * 0.6 +
      clamp01(fr.carbon) * 0.6;
    fireScore = 100 * clamp01(0.58 * (fr.maturity ?? 0) + 0.30 * clamp01(effects) + 0.12 - defectPenalty);
  }
  for (const n of fr.notes ?? []) notes.push({ good: n.good ? 1 : 0, bad: n.bad ? 1 : 0, t: n.t });

  /* ---------------- BRIEF ----------------
     Every requirement rule lives in evaluateRequirements() — the same
     function the live commission card renders through
     liveRequirements(). Appraise does not re-judge a single row: it
     counts the verdicts the shared evaluator produced from these exact
     artifacts. That is the structural fix for "the kiln card was all
     green but the Brief was deducted", and vice versa. */
  const brief = evaluateRequirements({
    clay,
    commission,
    glazeStats: gs,
    schedule: schedule ?? null,
    fireResult: fr,
    scheduleCommitted: true,
    fireComplete: true,
  });
  const met = brief.met;
  const reqTotal = brief.counted.length;
  const reqMet = brief.counted.filter((k) => met[k]?.ok === true).length;

  const briefScore = reqTotal === 0 ? 85 : 100 * (reqMet / reqTotal);

  /* ---------------- TOTAL ---------------- */
  let total = fr.destroyed
    ? Math.round(0.30 * formScore + 0.28 * craftScore + 0.12 * surfaceScore) * 0.28
    : Math.round(
      0.24 * formScore + 0.26 * craftScore + 0.16 * surfaceScore +
      0.20 * fireScore + 0.14 * briefScore
    );
  total = clamp(Math.round(total), 0, 100);

  if (req.minScore && total < req.minScore) {
    notes.push({ bad: 1, t: `The brief asked for at least ${req.minScore}. This is ${total}.` });
  }
  /* The grade floor is a gate on the final total rather than one of the
     counted requirement rows. Record its verdict beside the others so
     the report's Brief list and the acceptance flag tell the same story. */
  if (req.minScore) {
    met.minScore = { key: 'minScore', ok: total >= req.minScore, label: requirementLabel('minScore', req), gate: true };
  }

  const grade = gradeFor(total);
  /* briefOk is read off the exact met map the live card and the Brief
     row use — there is no second brief verdict for the pay formula. */
  const briefOk = reqTotal === 0 || brief.counted.every((k) => met[k]?.ok === true);
  const accepted = !fr.destroyed && total >= 40 && (!req.minScore || total >= req.minScore);

  /* A destroyed piece pays zero before the multiplier is consulted:
     the ruin path can never produce a payout, however the requirement
     rows landed, and an accepted piece can never be paid as a ruin. */
  const payMult = fr.destroyed ? 0 : payMultiplier(total, briefOk);
  const pay = Math.round((commission?.pay ?? 60) * payMult);
  const rep = Math.round((commission?.rep ?? 50) * (fr.destroyed ? 0.06 : payMult * 0.9));

  return {
    rows: [
      { k: 'Form', v: Math.round(formScore) },
      { k: 'Craft', v: Math.round(craftScore) },
      { k: 'Surface', v: Math.round(surfaceScore) },
      { k: 'Fire', v: Math.round(fireScore) },
      { k: 'Brief', v: Math.round(briefScore) },
    ],
    total, grade, notes, met, briefOk, accepted, pay, rep,
    destroyed: !!fr.destroyed,
    destroyReason: fr.destroyReason,
    title: fr.title,
    metrics: m,
  };
}

/* ------------------------------------------------------------------ */

function dominantGlaze(gs) {
  if (!gs?.slotIds) return null;
  let best = null, bv = 0;
  for (let i = 0; i < gs.slotIds.length; i++) {
    const v = (gs.coverage?.[i] ?? 0) * (gs.meanThick?.[i] ?? 0);
    if (v > bv) { bv = v; best = gs.slotIds[i]; }
  }
  return bv > 0.0004 ? best : null;
}

function glazeName(id) {
  return {
    ash: 'Ninth Ash', celadon: 'Kingfisher Celadon', tenmoku: 'Tenmoku',
    shino: 'Carbon-Trap Shino', oxblood: 'Oxblood', chun: 'Chun Blue',
    crystal: 'Zinc Flower', nuka: 'Nuka', kaki: 'Persimmon Kaki',
    cobalt: 'Guild Blue', salt: 'Salt Vapour', raku: 'Raku Copper Matte',
  }[id] ?? id;
}

/** Read from BODIES rather than copied out of it, so a renamed clay
 *  cannot leave this saying the old thing. */
function bodyName(id) {
  return BODIES.find((b) => b.id === id)?.name ?? id;
}

function effectName(e) {
  return {
    crystal: 'crystal growth', oilspot: 'oil spots', hare: "hare's fur",
    copperRed: 'a true copper red', carbon: 'carbon trapping', craze: 'a craze net',
    peel: 'orange-peel vapour', opal: 'opalescence', metal: 'a metallic lustre',
  }[e] ?? e;
}

function hasEffect(fr, e) {
  if (!fr || fr.destroyed) return false;
  switch (e) {
    case 'crystal': return (fr.crystal ?? 0) > 0.4;
    case 'oilspot': return (fr.oilspot ?? 0) > 0.3;
    case 'hare': return (fr.hare ?? 0) > 0.4;
    case 'carbon': return (fr.carbon ?? 0) > 0.4;
    case 'craze': return (fr.craze ?? 0) > 0.45;
    case 'peel': return (fr.peel ?? 0) > 0.4;
    case 'opal': return (fr.opal ?? 0) > 0.45;
    case 'metal': return (fr.metal ?? 0) > 0.4;
    case 'copperRed':
      return (fr.slots ?? []).some((s) => s.glaze?.needRed && s.colA[0] > 0.32 && s.colA[1] < 0.30 && s.melt > 0.5);
    default: return false;
  }
}

export { dominantGlaze, glazeName, effectName };

/* ------------------------------------------------------------------ */
/*  The brief, judged in one place                                     */
/* ------------------------------------------------------------------ */

/**
 * The order the commission card prints requirements in. The HUD's HTML
 * labels, the live map and the appraisal's met rows all key off this
 * list, so a requirement cannot be added to one surface and forgotten
 * on another.
 */
export const BRIEF_KEY_ORDER = [
  'form', 'minH', 'maxH', 'minD', 'maxD', 'maxWall',
  'glaze', 'body', 'effect', 'atmos', 'minPeak', 'maxPeak',
  'noDefects', 'minScore',
];

/** The keys a commission actually states, in card order. */
export function briefKeys(req = {}) {
  return BRIEF_KEY_ORDER.filter((k) => req[k] !== undefined && req[k] !== null && req[k] !== false);
}

/** Plain sentence-form label for a requirement — the wording the
 *  appraisal's Brief list and the headless acceptance script assert. */
export function requirementLabel(key, req = {}) {
  const form = FORMS[req.form] ?? FORMS.jar;
  switch (key) {
    case 'form': return `A ${form.name.toLowerCase()}`;
    case 'minH': return `At least ${req.minH} cm tall`;
    case 'maxH': return `No taller than ${req.maxH} cm`;
    case 'minD': return `At least ${req.minD} cm across`;
    case 'maxD': return `No wider than ${req.maxD} cm`;
    case 'maxWall': return `Wall under ${req.maxWall} cm`;
    case 'glaze': return `Glazed in ${glazeName(req.glaze)}`;
    case 'body': return `Thrown in ${bodyName(req.body)}`;
    case 'effect': return `Show ${effectName(req.effect)}`;
    case 'atmos': return req.atmos === 'reduction' ? 'Fired in reduction' : 'Fired in oxidation';
    case 'minPeak': return `Peak at least ${req.minPeak}°C`;
    case 'maxPeak': return `Peak no more than ${req.maxPeak}°C`;
    case 'noDefects': return 'No faults at all';
    case 'minScore': return `Graded at least ${req.minScore}`;
    default: return key;
  }
}

/**
 * The silhouette/ratio measurement behind the form requirement and the
 * Form mark. One implementation for both, so "reads as a cup" means the
 * same thing on the wheel card and in the appraisal.
 */
export function measureForm(clay, req = {}, form = FORMS[req.form] ?? FORMS.jar) {
  const m = clay.metrics();
  const { p: sil } = silhouetteProfile(clay, 28);
  let err = 0;
  for (let i = 0; i < 28; i++) {
    const t = i / 27;
    err += (sil[i] - clamp(form.profile(t), 0.05, 1.25)) ** 2;
  }
  err = Math.sqrt(err / 28);
  const shapeScore = clamp01(1 - err / (form.tol ?? 0.26));
  const ratio = m.height / Math.max(0.6, m.diameter);
  const ratioScore = clamp01(1 - Math.abs(ratio - form.ratio) / Math.max(0.25, form.ratio * 0.55));
  return { form, m, shapeScore, ratioScore, ratio };
}

/**
 * Judge every requirement in a commission against one snapshot of the
 * work. THIS is the single fact source the task asks for: appraise()
 * counts these verdicts for the Brief mark, briefOk and pay, and the
 * live commission card renders the same map through liveRequirements().
 *
 * Verdicts are tri-state:
 *   true  — the work meets the requirement from the evidence given;
 *   false — the work violates it;
 *   null  — the evidence does not exist yet (no glaze statistics, no
 *           committed kiln schedule, no opened firing). The UI shows
 *           these as PENDING instead of borrowing a verdict from a
 *           factory placeholder schedule or an unfinished firing.
 *
 * Readiness is explicit because the same object means different things
 * at different stages: the default schedule in the glaze room is a
 * placeholder, not the plan this commission will fire on, and the
 * mid-firing analytic result is not the opened kiln.
 *
 * Returns `{ met, order, counted, total, metCount, pendingCount,
 * briefOk }`. `counted` is the list of rows that feed the Brief score
 * and briefOk; `minScore` is a final-grade gate and carries `gate: true`.
 */
export function evaluateRequirements(input = {}) {
  const { clay, commission } = input;
  const req = commission?.require ?? {};
  const glazeStats = input.glazeStats ?? null;
  const schedule = input.schedule ?? null;
  const fireResult = input.fireResult ?? null;
  const scheduleReady = input.scheduleCommitted === true && !!schedule;
  const fireReady = input.fireComplete === true && !!fireResult;

  const m = clay?.metrics?.() ?? { height: 0, diameter: 0, meanWall: 0 };
  const met = {};
  const counted = [];
  let metCount = 0;
  let pendingCount = 0;

  const put = (key, ok, label, extra = {}) => {
    const entry = { key, ok, label: label ?? requirementLabel(key, req), ...extra };
    if (ok === null) {
      entry.pending = true;
      pendingCount++;
    }
    met[key] = entry;
    if (!extra.gate) {
      counted.push(key);
      if (ok === true) metCount++;
    }
  };

  for (const key of briefKeys(req)) {
    const label = requirementLabel(key, req);
    switch (key) {
      case 'form': {
        const { shapeScore, ratioScore } = measureForm(clay, req);
        put(key, shapeScore > 0.46 && ratioScore > 0.34, label);
        break;
      }
      case 'minH':
        put(key, m.height >= req.minH, label);
        break;
      case 'maxH':
        put(key, m.height <= req.maxH, label);
        break;
      case 'minD':
        put(key, m.diameter >= req.minD, label);
        break;
      case 'maxD':
        put(key, m.diameter <= req.maxD, label);
        break;
      case 'maxWall':
        put(key, m.meanWall <= req.maxWall, label);
        break;
      case 'body':
        put(key, clay?.bodyDef?.id === req.body, label);
        break;
      case 'glaze':
        /* The same dominantGlaze() appraise uses on the post-fire
           statistics; with no survey yet the row is pending. */
        put(key, glazeStats ? dominantGlaze(glazeStats) === req.glaze : null, label);
        break;
      case 'atmos':
        if (!scheduleReady) put(key, null, label);
        else {
          const red = schedule.reduction ?? 0;
          put(key, req.atmos === 'reduction' ? red > 0.5 : red < 0.25, label);
        }
        break;
      case 'minPeak':
        if (!scheduleReady) put(key, null, label);
        else put(key, (schedule.peak ?? 0) >= req.minPeak, label);
        break;
      case 'maxPeak':
        if (!scheduleReady) put(key, null, label);
        else put(key, (schedule.peak ?? 9999) <= req.maxPeak, label);
        break;
      case 'effect':
        /* Effects are what the kiln gives back. Until the firing is
           complete there is no verdict — never a silent false. */
        put(key, fireReady ? hasEffect(fireResult, req.effect) : null, label);
        break;
      case 'noDefects':
        put(key, fireReady ? (fireResult.defects?.length ?? 0) === 0 && !fireResult.destroyed : null, label);
        break;
      case 'minScore':
        /* A gate on the final total; the live card has no total yet. */
        put(key, input.total == null ? null : input.total >= req.minScore, label, { gate: true });
        break;
      default:
        put(key, null, label);
    }
  }

  const briefOk = counted.length === 0 || counted.every((k) => met[k]?.ok === true);
  return {
    met,
    order: briefKeys(req),
    counted,
    total: counted.length,
    metCount,
    pendingCount,
    briefOk,
  };
}

/* ------------------------------------------------------------------ */
/*  Live checks shown on the commission card while you are working     */
/* ------------------------------------------------------------------ */

/**
 * The card's view of the brief. A thin adapter over
 * evaluateRequirements() that preserves the five-argument call the game
 * and the benches have always used and translates the stage evidence:
 *
 *   liveRequirements(clay, commission)                 // the wheel:
 *                                                      // geometry only
 *   liveRequirements(clay, commission, glazeStats)     // the glaze room:
 *                                                      // + glaze verdict
 *   liveRequirements(clay, commission, gs, schedule,
 *                    null, { scheduleCommitted: true }) // the kiln:
 *                                                      // + plan verdicts
 *   liveRequirements(clay, commission, gs, schedule,
 *                    fireResult)                        // after the open:
 *                                                      // every verdict
 *
 * The returned map is keyed by requirement key with `{ ok, pending,
 * label }`; `ok` is true/false/null (null = PENDING).
 */
export function liveRequirements(clay, commission, glazeStats = null, schedule = null, fireResult = null, opts = {}) {
  const { met } = evaluateRequirements({
    clay,
    commission,
    glazeStats,
    schedule,
    fireResult,
    scheduleCommitted: opts.scheduleCommitted ?? schedule != null,
    fireComplete: opts.fireComplete ?? fireResult != null,
  });
  return met;
}
