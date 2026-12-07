const HOOK_LENGTH = 380;
const BODY_HALF = 14;

export function fail(message) {
  throw new Error(`[compile-maps] ${message}`);
}

function assertNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label} must be a finite number`);
  return value;
}

function assertRect(rect, label) {
  assertNumber(rect.x, `${label}.x`);
  assertNumber(rect.y, `${label}.y`);
  assertNumber(rect.width, `${label}.width`);
  assertNumber(rect.height, `${label}.height`);
  if (rect.width <= 0 || rect.height <= 0) fail(`${label} must have positive size`);
}

/** Shared gameplay geometry checks for compiled arenas. */
export function assertGameplayGeometry(gameplay, tileSize) {
  const { id, width, height, fallDeathY, solids, spawnPoints } = gameplay;
  if (solids.length === 0) fail(`${id}: no solid collision`);
  if (spawnPoints.length === 0) fail(`${id}: no spawn points`);
  const minGap = tileSize * 3;
  const minSolid = tileSize * 2;

  for (const [index, solid] of solids.entries()) {
    assertRect(solid, `solid[${index}]`);
    if ([solid.x, solid.y, solid.width, solid.height].some((value) => value % tileSize !== 0)) {
      fail(`${id}: solid[${index}] must align to ${tileSize}px grid`);
    }
    if (solid.width < minSolid || solid.height < minSolid) {
      fail(`${id}: solid[${index}] must be at least ${minSolid}x${minSolid} (2x2 tiles)`);
    }
    if (solid.x < 0 || solid.y < 0 || solid.x + solid.width > width || solid.y + solid.height > height) {
      fail(`${id}: solid[${index}] outside arena bounds`);
    }
    if (solid.y + solid.height >= fallDeathY) fail(`${id}: solid[${index}] reaches or passes fallDeathY`);
  }

  for (let i = 0; i < solids.length; i += 1) {
    for (let j = i + 1; j < solids.length; j += 1) {
      const a = solids[i];
      const b = solids[j];
      const overlapX = a.x < b.x + b.width && b.x < a.x + a.width;
      const overlapY = a.y < b.y + b.height && b.y < a.y + a.height;
      if (overlapX && overlapY) fail(`${id}: solid[${i}] overlaps solid[${j}]`);
      if (overlapY) {
        const gapX = Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width);
        if (gapX > 0 && gapX < minGap) fail(`${id}: solids have forbidden ${gapX}px horizontal gap`);
      }
      if (overlapX) {
        const gapY = Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height);
        if (gapY > 0 && gapY < minGap) fail(`${id}: solids have forbidden ${gapY}px vertical gap`);
      }
    }
  }

  for (const [index, spawn] of spawnPoints.entries()) {
    assertNumber(spawn.x, `spawn[${index}].x`);
    assertNumber(spawn.y, `spawn[${index}].y`);
    if (spawn.x <= 0 || spawn.x >= width || spawn.y >= fallDeathY) fail(`${id}: spawn[${index}] out of bounds`);
    const supported = solids.some((solid) => spawn.x >= solid.x && spawn.x <= solid.x + solid.width
      && spawn.y + BODY_HALF <= solid.y + 8 && spawn.y + BODY_HALF + 8 >= solid.y);
    if (!supported) fail(`${id}: spawn[${index}] has no supporting floor within 8px`);
  }

  const lowestTerrain = Math.max(...solids.map((solid) => solid.y + solid.height));
  const recoveryMargin = fallDeathY - lowestTerrain;
  // Open maps use ~hookLength for edge recovery; death pits may use a tight margin
  // so falling out of a shaft kills immediately.
  if (recoveryMargin <= 0 || recoveryMargin > HOOK_LENGTH + 20) {
    fail(`${id}: fallDeathY margin ${recoveryMargin} must be 1..${HOOK_LENGTH + 20}`);
  }
}
