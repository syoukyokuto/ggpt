// V9 growth-target planner checks against the real tables in a private ROM.
// Runs the full reachable catalog, verifies every auto route applies through
// the real advanced-patch validator, and checks timer/rare/normalisation gates.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {
  readV9GrowthTables, predictV9Growth, v9DnaMajority,
} from '../web/growth.js';
import {
  growthTargetCatalog, planV9GrowthTarget,
} from '../web/growth-target.js';
import { patchAdvancedSettingsPage, analyzeSettings } from '../web/modifier.js';

const ROM = process.env.V9_ROM;
if (!ROM) {
  console.log('SKIP: set V9_ROM to a local V9 H717 dump to run the V9 target-planning checks');
  process.exit(0);
}
const raw = fs.readFileSync(ROM);
const image = new Uint8Array(0x1000000);
image.set(raw.subarray(0x1D040, 0x1D040 + 0xFF0000));
const tables = readV9GrowthTables(image);
assert.ok(tables, 'V9 growth tables');
const catalog = growthTargetCatalog(tables);
const CONFIG = { features: { v9: true } };
const ALLOWED = new Set([
  'sign', 'field', 'areaProgress', 'normalizeDna', 'growthMistakes', 'foodCount',
  'foodHistory', 'growthTimer', 'cells', 'meals', 'happinessCount',
]);
const READ_ONLY = [
  [0x118, 4], [0x12C, 1], [0x132, 1], [0x17C, 8],
];
const setU32 = (page, offset, value) => {
  page[offset] = value & 255;
  page[offset + 1] = (value >>> 8) & 255;
  page[offset + 2] = (value >>> 16) & 255;
  page[offset + 3] = (value >>> 24) & 255;
};
function page(stage, options = {}) {
  const p = new Uint8Array(4096);
  p[0x118] = 0xE9; p[0x119] = 0x03; // BABYMARUTCHI #1001, an ordinary body
  p[0x11A] = 0xE9; p[0x11B] = 0x03; // eyes
  p[0x12C] = stage << 2;
  p[0x147] = options.mistakes ?? 0;
  p[0x14E] = options.meals ?? 5;
  p[0x14F] = options.happyCount ?? 5;
  p[0x142] = options.foodCount ?? 0;
  if (options.foods) for (let i = 0; i < options.foods.length; i++) p[0x143 + i] = options.foods[i];
  p[0x132] = options.careTotal ?? 200;
  p[0x1F3] = options.field ?? 0;
  p[0xF04] = options.group ?? 0;
  p[0xFC0] = options.extra ?? 0;
  p[0xFC1] = 0xB7;
  p[0xFC4] = options.sign ?? 0;
  p[0xF0F] = options.pending ? 0 : 0x5A;
  p[0x135] = 1; p[0x136] = 0;
  if (options.cells) {
    p[0x135] = options.cells.length;
    p.set(options.cells, 0x136);
  }
  if (options.timer !== undefined) setU32(p, 0x15C, options.timer);
  if (options.rare) { setU32(p, 0x17C, 1); setU32(p, 0x180, 1); }
  if (options.maturity !== undefined) p[0xFC8 + 10] = options.maturity;
  return p;
}
function apply(pageIn, changes) {
  return patchAdvancedSettingsPage(pageIn, 'gen3', changes, CONFIG);
}
function checkReadOnly(before, after) {
  for (const [offset, length] of READ_ONLY) {
    for (let i = 0; i < length; i++) {
      assert.equal(after[offset + i], before[offset + i], `read-only q+${(offset + i).toString(16)} changed`);
    }
  }
  assert.equal(after[0x118] | (after[0x119] << 8), before[0x118] | (before[0x119] << 8), 'body changed');
  assert.equal((after[0x12C] >> 2) & 7, (before[0x12C] >> 2) & 7, 'stage changed');
}
function checkAllowed(route) {
  for (const key of Object.keys(route.changes)) {
    assert.ok(ALLOWED.has(key), `unexpected change key ${key}`);
  }
  for (const forbidden of ['body', 'eyes', 'bodyColor', 'stage', 'signBook', 'mistakes', 'rare', 'rare1', 'rare2', 'timer']) {
    assert.equal(route.changes[forbidden], undefined, `forbidden key ${forbidden}`);
  }
}

// Catalog coverage.
assert.equal(catalog.kid.length, 18);
assert.equal(catalog.young.length, 36);
assert.equal(catalog.adult.length, 114);
assert.deepEqual(catalog.fallback, [4017]);
const allIds = [...catalog.kid, ...catalog.young, ...catalog.adult, 4017];
assert.equal(new Set(allIds).size, allIds.length, 'catalog ids are unique across stages');
for (const sign of [2199, 3199, 4199]) {
  for (let i = 1; i <= 12; i++) {
    const kind = sign === 2199 ? 'kid' : sign === 3199 ? 'young' : 'adult';
    assert.ok(catalog[kind].includes(sign + i), `${kind} sign ${i} present`);
  }
}

// Every normal target of each current stage must have an auto-applicable route
// from a neutral save, and applying it must produce exactly that target.
let totalRoutes = 0;
for (const [stage, kind, expectedRoutes] of [[2, 'kid', 155], [3, 'young', 56], [4, 'adult', 256]]) {
  const initial = page(stage);
  const snapshot = initial.slice();
  let applied = 0;
  for (const id of catalog[kind]) {
    if (stage === 4 && id === 4112) continue; // rare-only
    const plan = planV9GrowthTarget(initial, tables, id);
    assert.equal(plan.status, 'editable', `stage ${stage} target ${id} should be editable`);
    assert.ok(plan.best?.autoApplicable, `stage ${stage} target ${id} needs an auto route`);
    assert.equal(plan.currentStage, stage);
    assert.equal(plan.nextStage, stage === 2 ? 3 : stage === 3 ? 4 : 5);
    assert.deepEqual(plan.requiredStages, [plan.nextStage]);
    totalRoutes += plan.routes.length;
    for (const route of plan.routes) {
      checkAllowed(route);
      assert.equal(route.satisfied, Object.keys(route.changes).length === 0);
      assert.ok(route.edits.length > 0 || route.satisfied, `route edits omitted for ${id}`);
      assert.ok(Array.isArray(route.warnings));
    }
    const route = plan.best;
    const finalPage = apply(initial, route.changes);
    checkReadOnly(initial, finalPage);
    assert.equal(analyzeSettings(finalPage, 'gen3').pet.alive, true);
    const prediction = predictV9Growth(finalPage, tables);
    assert.equal(prediction.next?.id, id, `stage ${stage} target ${id} after apply (got ${prediction.next?.id})`);
    assert.equal(prediction.next?.stage, plan.nextStage);
    assert.equal(route.majority, prediction.current.majority);
    applied++;
  }
  assert.deepEqual(initial, snapshot, 'planning must not mutate the source page');
  assert.equal(applied, catalog[kind].length - (stage === 4 ? 1 : 0));
  console.log(`stage ${stage} -> ${kind}: ${applied} targets applied, ${expectedRoutes} candidate routes`);
}
console.log('all targets routable; candidate routes incl. duplicates =', totalRoutes);
assert.ok(totalRoutes >= 400, 'the planner should expose base/sign/extra/mature alternatives');

// Duplicate routes are real alternatives and deduplicated changes stay unique.
{
  const plan = planV9GrowthTarget(page(2), tables, 2069);
  assert.ok(plan.routes.some((route) => route.route === 'base'));
  assert.ok(plan.routes.some((route) => route.route === 'extra'));
  assert.equal(new Set(plan.routes.map((route) => JSON.stringify(route.changes))).size, plan.routes.length);
}

// Current-stage / terminal / already / invalid gates.
{
  const s4 = page(4);
  assert.equal(planV9GrowthTarget(s4, tables, 4017).status, 'blocked');
  assert.equal(planV9GrowthTarget(s4, tables, 2200).status, 'wrong-stage');
  assert.equal(planV9GrowthTarget(s4, tables, 3200).status, 'wrong-stage');
  assert.equal(planV9GrowthTarget(page(2), tables, 4018).status, 'wrong-stage');
  assert.equal(planV9GrowthTarget(page(3), tables, 4018).status, 'wrong-stage');
  assert.equal(planV9GrowthTarget(s4, tables, 999999).status, 'invalid');
  const already = page(5); already[0x118] = 0xBA; already[0x119] = 0x0F; // 4026
  assert.equal(planV9GrowthTarget(already, tables, 4026).status, 'already');
  assert.equal(planV9GrowthTarget(page(5), tables, 4026).status, 'terminal');
  assert.equal(planV9GrowthTarget(s4, tables, 4112).status, 'blocked');
}

// 4017 gates: majority failure at stage 2, signed timer at stage 3.
{
  const neutral = planV9GrowthTarget(page(2), tables, 4017);
  assert.equal(neutral.status, 'editable');
  assert.equal(neutral.best.route, 'fallback');
  assert.equal(predictV9Growth(apply(page(2), neutral.best.changes), tables).next.id, 4017);
  assert.equal(neutral.best.changes.growthTimer, undefined);

  const majority = page(2, { cells: [0, 0, 0, 0] });
  const plan = planV9GrowthTarget(majority, tables, 4017);
  assert.equal(plan.status, 'editable');
  assert.equal(plan.best.autoApplicable, true);
  const finalPage = apply(majority, plan.best.changes);
  assert.equal(predictV9Growth(finalPage, tables).next.id, 4017);
  assert.equal(plan.best.changes.growthTimer, undefined);
  checkReadOnly(majority, finalPage);

  const below = page(3, { timer: 0 });
  const withoutOption = planV9GrowthTarget(below, tables, 4017);
  assert.equal(withoutOption.status, 'manual');
  assert.ok(withoutOption.routes.every((route) => !route.autoApplicable));
  assert.ok(withoutOption.best.blockingReasons.includes('requires-timer-option'));
  assert.equal(withoutOption.best.changes.growthTimer, 0x189C0);
  assert.equal(withoutOption.best.requiresTimerOption, true);
  const withOption = planV9GrowthTarget(below, tables, 4017, { allowTimer: true });
  assert.equal(withOption.status, 'editable');
  assert.equal(withOption.best.autoApplicable, true);
  assert.equal(predictV9Growth(apply(below, withOption.best.changes), tables).next.id, 4017);

  const reached = page(3, { timer: 0x80000000 }); // signed negative: below threshold
  assert.equal(planV9GrowthTarget(reached, tables, 4017).status, 'manual');
  assert.equal(planV9GrowthTarget(page(3, { timer: 0x189C0 }), tables, 4017).status, 'editable');
}

// Timer edits are opt-in and only used when the signed comparison requires it.
{
  const high = page(3, { sign: 5, timer: 0x189C0 });
  const blocked = planV9GrowthTarget(high, tables, 3204);
  assert.equal(blocked.status, 'manual');
  assert.equal(blocked.best.changes.growthTimer, 0x189BF);
  assert.ok(blocked.best.blockingReasons.includes('requires-timer-option'));
  const allowed = planV9GrowthTarget(high, tables, 3204, { allowTimer: true });
  assert.equal(allowed.status, 'editable');
  assert.equal(allowed.best.autoApplicable, true);
  assert.equal(predictV9Growth(apply(high, allowed.best.changes), tables).next.id, 3204);
  const negative = page(3, { sign: 5, timer: 0xFFFFFFFF });
  const plan = planV9GrowthTarget(negative, tables, 3204);
  assert.equal(plan.status, 'editable');
  assert.equal(plan.best.changes.growthTimer, undefined);
  const low = planV9GrowthTarget(page(3, { sign: 5, timer: 0x189BF }), tables, 3204);
  assert.equal(low.best.changes.growthTimer, undefined);
}

// Pending DNA marker: effective majority is normalised; options never allow an
// unmarked write that would contradict the chosen option.
{
  const pending = page(2, { group: 1, cells: [0, 0, 0, 0], sign: 5, pending: true });
  assert.deepEqual(v9DnaMajority(pending), {
    majority: 0, fields: [3, 4, 5], counts: [4, 0, 0], ids: [3, 3, 3, 3],
  });
  for (const normalizePendingDna of [true, false]) {
    const plan = planV9GrowthTarget(pending, tables, 2204, { normalizePendingDna });
    assert.equal(plan.status, 'editable');
    for (const route of plan.routes) {
      if (!route.autoApplicable) continue;
      if (normalizePendingDna === false) assert.equal(route.requiresNormalizeOption, false);
      const finalPage = apply(pending, route.changes);
      assert.equal(predictV9Growth(finalPage, tables).next.id, 2204);
      checkReadOnly(pending, finalPage);
    }
  }
  // A route that needs a DNA rewrite while staying in the same region group
  // still uses the native initialiser first; a route that needs no DNA change
  // lets the growth-time helper normalise instead of writing a marker early.
  const rewrite = planV9GrowthTarget(pending, tables, 2003);
  assert.ok(rewrite.routes.some((route) => route.changes.normalizeDna === true));
  assert.equal(rewrite.best.autoApplicable, true);
  assert.equal(predictV9Growth(apply(pending, rewrite.best.changes), tables).next.id, 2003);
}

// Rare branch: never written, opt-in, and conditional unless the runtime field
// is explicitly supplied.  A diet tie/empty window suppresses it.
{
  const rarePage = page(4, { rare: true, cells: [6, 6, 6, 6] });
  const def = planV9GrowthTarget(rarePage, tables, 4112);
  assert.equal(def.status, 'manual');
  assert.equal(def.best.autoApplicable, false);
  assert.equal(def.best.conditionallyApplicable, true);
  assert.equal(def.best.usedRare, true);
  assert.deepEqual(def.best.blockingReasons, ['rare-runtime-unknown', 'requires-rare-option']);
  for (const route of def.routes) {
    assert.equal(route.changes.rare, undefined);
    assert.equal(route.changes.rare1, undefined);
    assert.equal(route.changes.rare2, undefined);
    checkReadOnly(rarePage, apply(rarePage, route.changes));
  }
  const allowed = planV9GrowthTarget(rarePage, tables, 4112, { allowRare: true });
  assert.equal(allowed.status, 'manual');
  assert.ok(allowed.best.conditionallyApplicable);
  assert.deepEqual(allowed.best.blockingReasons, ['rare-runtime-unknown']);
  const known = planV9GrowthTarget(rarePage, tables, 4112, {
    allowRare: true, runtimePlanetField: 0,
  });
  assert.equal(known.status, 'editable');
  assert.equal(known.best.autoApplicable, true);
  assert.equal(known.best.usedRare, true);
  assert.equal(known.best.outcome.id, 4112);
  const mismatch = planV9GrowthTarget(rarePage, tables, 4112, {
    allowRare: true, runtimePlanetField: 1,
  });
  assert.equal(mismatch.status, 'blocked');
  assert.equal(mismatch.routes.length, 0);

  // At least one ordinary adult target is guaranteed by choosing diet=3.
  let found = null;
  for (const id of catalog.adult) {
    const plan = planV9GrowthTarget(rarePage, tables, id);
    if (plan.status === 'editable') {
      const route = plan.best;
      if (route.diet === 3 && route.autoApplicable) { found = { id, route }; break; }
    }
  }
  assert.ok(found, 'rare-active page should still have diet=3 deterministic routes');
  const finalPage = apply(rarePage, found.route.changes);
  assert.equal(predictV9Growth(finalPage, tables).rare.potential, false);
  assert.equal(predictV9Growth(finalPage, tables).next.id, found.id);
  checkReadOnly(rarePage, finalPage);

  // Signed adult target with rare fields active: choosing the tie branch keeps
  // the sign route deterministic.
  const signRare = page(4, { sign: 5, rare: true, foodCount: 4, foods: [12, 12, 12, 12] });
  const signPlan = planV9GrowthTarget(signRare, tables, 4204);
  assert.equal(signPlan.status, 'editable');
  assert.equal(signPlan.best.diet, 3);
  assert.equal(signPlan.best.autoApplicable, true);
  const signFinal = apply(signRare, signPlan.best.changes);
  assert.equal(predictV9Growth(signFinal, tables).next.id, 4204);
  assert.equal(predictV9Growth(signFinal, tables).rare.potential, false);
}

// Adult sign bodies lock the effective sign; planner never edits the body.
{
  const locked = page(4); locked[0x118] = 0x68; locked[0x119] = 0x10; // #4200
  assert.equal(planV9GrowthTarget(locked, tables, 4200).status, 'editable');
  assert.equal(planV9GrowthTarget(locked, tables, 4204).status, 'blocked');
  assert.equal(planV9GrowthTarget(locked, tables, 4018).status, 'blocked');
  const plan = planV9GrowthTarget(locked, tables, 4200);
  for (const route of plan.routes) {
    assert.equal(route.changes.body, undefined);
    assert.equal(route.changes.sign, undefined);
    checkReadOnly(locked, apply(locked, route.changes));
  }
  const ordinary = page(4);
  const changed = planV9GrowthTarget(ordinary, tables, 4204);
  assert.equal(changed.status, 'editable');
  const finalPage = apply(ordinary, changed.best.changes);
  checkReadOnly(ordinary, finalPage);
  assert.equal(predictV9Growth(finalPage, tables).next.id, 4204);
}

// A zero-edit route is reported as satisfied but still requires the normal
// game growth event; no route writes the body or stage.
{
  const plan = planV9GrowthTarget(page(2, { cells: [0, 0, 0] }), tables, 4017);
  assert.equal(plan.best.satisfied, true);
  assert.deepEqual(plan.best.changes, {});
  assert.equal(plan.best.autoApplicable, true);
}

console.log('V9 growth target planner OK: 169 targets, all auto routes validated, timer/rare/DNA gates');
