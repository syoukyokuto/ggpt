// V9 region initialisation / native field-switch parity checks.
//
// `fixtures/v9-region-arm.json` is generated from the actual V9 H717 firmware
// by tools/v9-region-arm-reference.py through Unicorn.  It contains synthetic
// page patterns and hashes only (no ROM bytes or game assets).
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {
  V9_REGION_STRUCTURE, analyzeV9RegionInitialization, initializeV9RegionState,
  setV9Region, v9CurrentRegion, v9VisitRegion, patchAdvancedSettingsPage, settingsOk,
} from '../web/modifier.js';

const V9 = { v9: true };
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/v9-region-arm.json', import.meta.url)));

function pageWith({
  marker = 0xB7, extra = 0, field = 0, group = 0, sign = 0, f0f = 0x5A,
  dna = [6, 7, 8, 1], pet = true, banks = true,
} = {}) {
  const page = new Uint8Array(4096);
  // Synthetic native-group data and six-set buffer.
  for (const [start, length, base] of [[0x104, 6, 0x40], [0x162, 6, 0x50], [0x1AA, 72, 0x60], [0x1F8, 12, 0xA0]]) {
    for (let i = 0; i < length; i++) page[start + i] = base + i;
  }
  for (let i = 0; i < 96; i++) page[0xF10 + i] = 0x80 + (i % 0x40);
  page[0x89] = 0x01;
  page[0xF70] = 0x00;
  page[0xF0F] = f0f;
  page[0x1F3] = field;
  page[0xF04] = group;
  page[0xFC0] = extra;
  page[0xFC1] = marker;
  page[0xFC4] = sign;
  if (banks) {
    for (let j = 0; j < 5; j++) {
      for (let k = 0; k < 8; k++) page[0xFC8 + j * 11 + k] = 0x20 + j * 0x10 + k;
      page[0xFC8 + j * 11 + 8] = j % 2;
      page[0xFC8 + j * 11 + 9] = 4 + j;
      page[0xFC8 + j * 11 + 10] = j % 4;
    }
  }
  page[0x135] = dna.length;
  page.set(dna, 0x136);
  if (pet) {
    const body = 4130;
    page[0x118] = body & 0xFF;
    page[0x119] = body >> 8;
    page[0x11A] = 0x25;
    page[0x11B] = 0x10;
    page[0x11E] = 0x02;
    page[0x120] = 6;
    page[0x121] = 0;
    page[0x124] = 0;
    page[0x12C] = 5 << 2;
    page[0x12D] = 3;
    page[0x130] = 6;
    page[0x131] = 20;
    page[0x152] = 0;
  }
  return page;
}

// --- Native menu evidence: bank_ok refuses to extend a dirty, uninitialised bank.
const menu27 = fixture.menuCases;
const zeroBanks = menu27.find((c) => c.marker === 0 && c.bank0Visit === 0 && c.bank0Maturity === 0);
const visitsOnly = menu27.find((c) => c.marker === 0 && c.bank0Visit === 1 && c.bank0Maturity === 0);
const repaired = menu27.find((c) => c.marker === 0xB7 && c.bank0Visit === 1 && c.bank0Maturity === 2);
assert.equal(zeroBanks.menuCount, 11);
assert.equal(zeroBanks.markerAfter, 0xB7);
assert.equal(visitsOnly.menuCount, 6);
assert.equal(visitsOnly.markerAfter, 0);
assert.equal(repaired.menuCount, 11);
assert.equal(repaired.markerAfter, 0xB7);

// --- New save: marker missing, banks empty.
{
  const page = pageWith({ marker: 0, field: 2, group: 1, banks: false });
  const before = page.slice();
  const state = analyzeV9RegionInitialization(page, 'gen3', V9);
  assert.equal(state.status, 'pristine');
  assert.equal(state.canInitialize, true);
  assert.equal(state.needsRepair, false);
  assert.equal(state.currentRegion, 5);
  const after = initializeV9RegionState(page, 'gen3', V9);
  assert.equal(after.status, 'initialized');
  assert.equal(page[0xFC1], 0xB7);
  assert.equal(v9CurrentRegion(page), 5);
  // Only the marker changed.
  for (let i = 0; i < 4096; i++) if (i !== 0xFC1) assert.equal(page[i], before[i]);
  const again = page.slice();
  initializeV9RegionState(page, 'gen3', V9);
  assert.deepEqual(page, again);
}

// --- New save: only visits; only maturity; multiple banks; native-region state kept.
for (const [label, areaProgress] of [
  ['only visits', [[6, 9, 0]]],
  ['only maturity', [[7, 4, 3]]],
  ['multiple banks', [[8, 2, 1], [9, 255, 2], [10, 80, 3]]],
]) {
  const page = pageWith({ marker: 0, field: 2, group: 1, banks: false });
  const before = page.slice();
  const after = patchAdvancedSettingsPage(page, 'gen3', { areaProgress }, { features: V9 });
  assert.equal(settingsOk(after), true, label + ' CRC');
  assert.equal(after[0xFC1], 0xB7, label + ' marker');
  assert.equal(after[0x1F3], 2, label + ' native field');
  assert.equal(after[0xF04], 1, label + ' native group');
  for (const [region, visits, maturity] of areaProgress) {
    const bank = 0xFC8 + (region - 6) * 11;
    assert.equal(after[bank + 9], visits, label + ' visits');
    assert.equal(after[bank + 10], maturity, label + ' maturity');
  }
  // All untouched bytes (except CRC and marker) remain exactly as they were.
  for (let i = 4; i < 4096; i++) {
    if (i === 0xFC1) continue;
    let touched = false;
    for (const [region] of areaProgress) {
      const bank = 0xFC8 + (region - 6) * 11;
      if (i === bank + 9 || i === bank + 10) touched = true;
    }
    if (!touched) assert.equal(after[i], before[i], `${label} byte ${i.toString(16)}`);
  }
  assert.equal(analyzeV9RegionInitialization(after, 'gen3', V9).status, 'initialized');
  const again = patchAdvancedSettingsPage(after, 'gen3', { areaProgress: [[6, 9, 0]] }, { features: V9 });
  assert.equal(again[0xFC1], 0xB7);
  assert.equal(again[0xFC8 + 9], 9);
}

// --- Already initialised save is written without a redundant marker change.
{
  const page = pageWith({ marker: 0xB7, field: 1, group: 0 });
  page[0xFC8 + 2] = 0x55;
  const after = patchAdvancedSettingsPage(page, 'gen3', { areaProgress: [[6, 12, 1]] }, { features: V9 });
  assert.equal(after[0xFC1], 0xB7);
  assert.equal(after[0xFC8 + 2], 0x55);
  assert.equal(after[0xFC8 + 9], 12);
  assert.equal(after[0xFC8 + 10], 1);
}

// --- Dirty bank with missing marker (the old-modifier bug): safe marker repair.
{
  const page = pageWith({ marker: 0 });
  page[0xFC8 + 9] = 17;
  page[0xFC8 + 10] = 2;
  const before = page.slice();
  const state = analyzeV9RegionInitialization(page, 'gen3', V9);
  assert.equal(state.status, 'needs-repair');
  assert.equal(state.canInitialize, true);
  assert.equal(state.needsRepair, true);
  assert.ok(state.issues.some((text) => text.includes('初始化标记缺失')));
  initializeV9RegionState(page, 'gen3', V9);
  assert.equal(page[0xFC1], 0xB7);
  for (let i = 0; i < 4096; i++) if (i !== 0xFC1) assert.equal(page[i], before[i]);
  assert.equal(v9CurrentRegion(page), 0);
}

// --- Unknown / malformed layouts are refused without mutation.
{
  for (const make of [
    () => { const p = pageWith({ marker: 0 }); p[0xFC0] = 2; return p; },
    () => { const p = pageWith({ marker: 0 }); p[0xFC8 + 10] = 4; return p; },
    () => { const p = pageWith({ marker: 0 }); p[0xFC8 + 8] = 2; return p; },
    () => { const p = pageWith({ marker: 0x42 }); return p; },
    () => { const p = pageWith({ marker: 0xB7, extra: 6 }); return p; },
    () => { const p = pageWith({ marker: 0xB7, extra: 1, field: 1 }); return p; },
  ]) {
    const page = make();
    const before = page.slice();
    const state = analyzeV9RegionInitialization(page, 'gen3', V9);
    assert.equal(state.switchable, false);
    assert.throws(() => initializeV9RegionState(page, 'gen3', V9));
    assert.throws(() => setV9Region(page, 6, { features: V9, family: 'gen3' }));
    assert.deepEqual(page, before);
  }
}

// --- Native six-field group swaps: active data <-> q+0xF10 buffer.
{
  const page = pageWith({ marker: 0xB7, f0f: 0x5A });
  const initial = page.slice();
  const a0 = page.slice();
  setV9Region(page, 3, { features: V9, family: 'gen3' });
  assert.equal(v9CurrentRegion(page), 3);
  assert.equal(page[0x1F3], 0);
  assert.equal(page[0xF04], 1);
  assert.equal(page[0xFC0], 0);
  for (const [start, length, buffer] of [[0x104, 6, 0xF10], [0x162, 6, 0xF16], [0x1AA, 72, 0xF1C], [0x1F8, 12, 0xF64]]) {
    for (let i = 0; i < length; i++) {
      assert.equal(page[start + i], a0[buffer + i], 'native swap take');
      assert.equal(page[buffer + i], a0[start + i], 'native swap store');
    }
  }
  // Same native group (Land -> Water): only q+0x1F3 changes; data stays put.
  const land = page.slice();
  setV9Region(page, 4, { features: V9, family: 'gen3' });
  for (let i = 0; i < 4096; i++) {
    if (i !== 0x1F3) assert.equal(page[i], land[i], 'same-group switch changed byte ' + i.toString(16));
  }
  assert.equal(v9CurrentRegion(page), 4);
  // Return to native group 0: both native data groups restore.
  setV9Region(page, 0, { features: V9, family: 'gen3' });
  for (let i = 0; i < 4096; i++) {
    if (i !== 0x1F3 && i !== 0xF04) assert.equal(page[i], initial[i], 'native round-trip byte ' + i.toString(16));
  }
  assert.equal(v9CurrentRegion(page), 0);
}

// --- 11 regions, 10 rounds.  Direct modifier switches must not manufacture visits.
{
  const page = pageWith({ marker: 0xB7, f0f: 0x5A });
  const initial = page.slice();
  const beforeVisits = Array.from({ length: 5 }, (_, j) => page[0xFC8 + j * 11 + 9]);
  const beforeMaturity = Array.from({ length: 5 }, (_, j) => page[0xFC8 + j * 11 + 10]);
  const dna = Array.from(page.subarray(0x136, 0x13A));
  let last = v9CurrentRegion(page);
  for (let round = 0; round < 10; round++) {
    for (let region = 0; region < 11; region++) {
      const changed = setV9Region(page, region, { features: V9, family: 'gen3' });
      if (region === last) assert.equal(changed, false);
      last = v9CurrentRegion(page);
      assert.equal(last, region, `round ${round} region ${region}`);
      assert.equal(page[0xFC1], 0xB7);
      for (let j = 0; j < 5; j++) {
        assert.equal(page[0xFC8 + j * 11 + 9], beforeVisits[j], 'visit counter changed');
        assert.equal(page[0xFC8 + j * 11 + 10], beforeMaturity[j], 'maturity changed');
      }
    }
  }
  // Revisit a currently active extra is a byte-for-byte no-op.
  const same = page.slice();
  assert.equal(setV9Region(page, 10, { features: V9, family: 'gen3' }), false);
  assert.deepEqual(page, same);
  // All extra banks and native data return after leaving every extra region.
  setV9Region(page, 0, { features: V9, family: 'gen3' });
  for (let j = 0; j < 5; j++) {
    const bank = 0xFC8 + j * 11;
    assert.deepEqual(page.subarray(bank, bank + 8), initial.subarray(bank, bank + 8), 'extra bank data not restored');
    assert.equal(page[bank + 8], initial[bank + 8], 'extra unlock state not restored');
  }
  for (const i of [0x89, 0xF70, ...V9_REGION_STRUCTURE.activeExtraBytes]) {
    assert.equal(page[i], initial[i], 'active state not restored at ' + i.toString(16));
  }
  assert.deepEqual(Array.from(page.subarray(0x136, 0x13A)), dna, 'DNA changed during ordinary region cycle');
  assert.equal(page[0x118] | (page[0x119] << 8), 4130, 'body changed');
  assert.equal(page[0xFC4], 0, 'sign changed');
}
// Direct switch does not count a visit; optional ARM-equivalent behaviour does.
{
  const quiet = pageWith({ marker: 0xB7, f0f: 0x5A, extra: 0 });
  const noisy = quiet.slice();
  setV9Region(quiet, 6, { features: V9, family: 'gen3' });
  setV9Region(noisy, 6, { features: V9, family: 'gen3', countVisit: true });
  assert.equal(quiet[0xFC8 + 9], 4);
  assert.equal(quiet[0xFC8 + 10], 0);
  assert.equal(noisy[0xFC8 + 9], 5);
  assert.equal(noisy[0xFC8 + 10], 1);
  // Only visit and maturity differ; all exchange/selector bytes agree.
  for (let i = 0; i < 4096; i++) {
    if (i === 0xFC8 + 9 || i === 0xFC8 + 10) continue;
    assert.equal(quiet[i], noisy[i], 'counting visit changed unrelated byte ' + i.toString(16));
  }
}

// --- Native ARM parity: 10 full rounds with committed-visit semantics.
for (const testCase of fixture.cases) {
  const page = Buffer.from(testCase.initialPage, 'hex');
  for (const [index, step] of testCase.steps.entries()) {
    setV9Region(page, step.region, { features: V9, family: 'gen3', countVisit: true });
    assert.equal(page[0xFC0], step.state, `${testCase.name} step ${index} state`);
    assert.equal(page[0xFC1], step.marker, `${testCase.name} step ${index} marker`);
    assert.equal(page[0xF04], step.group, `${testCase.name} step ${index} group`);
    assert.equal(page[0x1F3], step.field, `${testCase.name} step ${index} field`);
    assert.equal(sha256(page), step.sha256, `${testCase.name} step ${index} page hash`);
  }
  assert.equal(sha256(page), sha256(Buffer.from(testCase.finalPage, 'hex')), `${testCase.name} final page`);
}
// The second ARM case proves the native one-time DNA field-ID canonicalisation
// (group 1 -> 0 while the six-field marker is not yet 0x5A).  It is exposed as
// a warning so the UI can disclose it.
{
  const page = pageWith({ marker: 0xB7, field: 1, group: 1, f0f: 0 });
  page[0x135] = 5;
  page.set([0, 1, 2, 6, 10], 0x136);
  const state = analyzeV9RegionInitialization(page, 'gen3', V9);
  assert.equal(state.dnaNormalizationPending, true);
  setV9Region(page, 0, { features: V9, family: 'gen3' });
  assert.deepEqual(Array.from(page.subarray(0x136, 0x13B)), [3, 4, 5, 6, 10]);
  assert.equal(page[0xF0F], 0x5A);
}

// --- Field confirmation / combined form keeps pet and signs; CRC is valid.
{
  const page = pageWith({ marker: 0, field: 0, group: 0, sign: 9, banks: false });
  const after = patchAdvancedSettingsPage(page, 'gen3', {
    field: 6, areaProgress: [[6, 42, 2]],
  }, { features: V9 });
  assert.equal(settingsOk(after), true);
  assert.equal(after[0xFC1], 0xB7);
  assert.equal(v9CurrentRegion(after), 6);
  assert.equal(after[0xFC8 + 9], 42);
  assert.equal(after[0xFC8 + 10], 2);
  assert.equal(after[0xFC4], 9, 'sign changed');
  assert.equal(after[0x118] | (after[0x119] << 8), 4130, 'body changed');
  assert.deepEqual(Array.from(after.subarray(0x136, 0x13A)), [6, 7, 8, 1]);
  // The marker alone can be created with no other field changes.
  const repaired = pageWith({ marker: 0, banks: false });
  repaired[0xFC8 + 9] = 7;
  const before = repaired.slice();
  const fixed = patchAdvancedSettingsPage(repaired, 'gen3', { regionInit: true }, { features: V9 });
  assert.equal(settingsOk(fixed), true);
  assert.equal(fixed[0xFC1], 0xB7);
  for (let i = 4; i < 4096; i++) if (i !== 0xFC1) assert.equal(fixed[i], before[i]);
  assert.throws(() => setV9Region(pageWith(), 6, { family: 'gen3' }), /V9/);
}

console.log('V9 region tests OK: init marker, dirty-bank repair, swaps, 10 rounds, ARM parity');
