// Verified V9 growth-rule checks.  Set V9_ROM to a local private dump; without
// it this test skips cleanly so public CI never needs game data.
import fs from 'node:fs';
import {
  readV9GrowthTables, predictV9Growth, v9Diet, v9CareGrade, v9DnaMajority,
  V9_KID_G0, V9_KID_G1, V9_EXTRA_KID,
} from '../web/growth.js';

const ROM = process.env.V9_ROM;
if (!ROM) {
  console.log('SKIP: set V9_ROM to a local V9 H717 dump to run the V9 growth checks');
  process.exit(0);
}

const image = new Uint8Array(0x1000000);
const raw = fs.readFileSync(ROM);
image.set(raw.subarray(0x1D040, 0x1D040 + 0xFF0000));
const tables = readV9GrowthTables(image);
if (!tables) throw Error('V9 growth tables not recognized');

const expect = (actual, wanted, label) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(wanted);
  if (a !== b) throw Error(`${label}: expected ${b}, got ${a}`);
};
expect(tables.youngG0, [3092, 3093, 3094, 3095, 3114, 3116, 3115, 3117, 3070, 3071, 3072, 3073], 'base group0 Young table');
expect(tables.youngG1, [3005, 3006, 3007, 3008, 3009, 3010, 3011, 3012, 3013, 3014, 3015, 3016], 'base group1 Young table');
expect(tables.adultG0.slice(0, 4), [4096, 4097, 4098, 4099], 'base group0 adult start');
expect(tables.adultG1.slice(0, 4), [4018, 4019, 4020, 4021], 'base group1 adult start');
expect(tables.adultG0.slice(32, 36), [4074, 4075, 4076, 4077], 'base group0 field2 adult start');
expect(tables.adultG1.slice(32, 36), [4050, 4051, 4052, 4053], 'base group1 field2 adult start');
expect(tables.extra[0].kid, 2069, 'extra0 Kid');
expect(tables.extra[1].kid, 2003, 'extra1 Kid');
expect(tables.extra[2].kid, 2004, 'extra2 Kid');
expect(tables.extra[3].kid, 2113, 'extra3 Kid');
expect(tables.extra[4].kid, 2002, 'extra4 Kid');
expect(tables.extra.map((entry) => entry.young), [
  [3070, 3006, 3094, 3016],
  [3009, 3116, 3015, 3095],
  [3013, 3071, 3011, 3008],
  [3114, 3014, 3007, 3073],
  [3005, 3093, 3115, 3012],
], 'extra Young tables');
expect(tables.extra[0].adult.slice(0, 4), [4074, 4075, 4076, 4077], 'extra0 adult start');
expect(tables.extra[1].adult.slice(0, 4), [4034, 4035, 4037, 4041], 'extra1 adult start');
expect(tables.extra[2].adult.slice(0, 4), [4050, 4051, 4052, 4053], 'extra2 adult start');
expect(tables.extra[3].adult.slice(0, 4), [4119, 4118, 4120, 4121], 'extra3 adult start');
expect(tables.extra[4].adult.slice(0, 4), [4018, 4019, 4020, 4021], 'extra4 adult start');
if (tables.extra.some((entry) => entry.adult.length !== 48 || entry.mature.length !== 48)) {
  throw Error('extra adult table length wrong');
}
expect(V9_KID_G0, [2091, 2113, 2069], 'base Kid group0 constant');
expect(V9_KID_G1, [2002, 2003, 2004], 'base Kid group1 constant');
expect(V9_EXTRA_KID, [2069, 2003, 2004, 2113, 2002], 'extra Kid constants');

function makePage(stage, options = {}) {
  const page = new Uint8Array(4096);
  page[0x118] = 0xE9; // 1001
  page[0x119] = 0x03;
  page[0x12C] = stage << 2;
  page[0x147] = options.mistakes ?? 0;
  page[0x14E] = options.meals ?? 5;
  page[0x14F] = options.happyCount ?? 5;
  page[0x142] = options.foodCount ?? 1;
  page[0x143] = options.food ?? 0;
  if (options.field !== undefined) page[0x1F3] = options.field;
  if (options.group) page[0xF04] = 1;
  if (options.sign !== undefined) page[0xFC4] = options.sign;
  if (options.extra) {
    page[0xFC1] = 0xB7;
    page[0xFC0] = options.extra;
    page[0x1F3] = 0;
    page[0xF04] = 0;
  }
  if (options.cells) {
    page[0x135] = options.cells.length;
    page.set(options.cells, 0x136);
  }
  if (options.timer !== undefined) {
    page[0x15C] = options.timer & 0xFF;
    page[0x15D] = (options.timer >> 8) & 0xFF;
    page[0x15E] = (options.timer >> 16) & 0xFF;
    page[0x15F] = (options.timer >>> 24) & 0xFF;
  }
  if (options.body !== undefined) {
    page[0x118] = options.body & 0xFF;
    page[0x119] = options.body >> 8;
  }
  if (options.dnaMistakes !== undefined) page[0x132] = options.dnaMistakes;
  if (options.special) {
    page[0x17C] = 1;
    page[0x180] = 1;
  }
  if (options.maturity !== undefined) {
    const region = options.extra - 1;
    page[0xFC8 + region * 11 + 10] = options.maturity;
  }
  return page;
}

// Diet classifier: every base region uses its own food group and ties map to 3.
{
  const tropical = makePage(4, { food: 12, meals: 5, happyCount: 5 });
  expect(v9Diet(tropical).diet, 0, 'Tropical food 12');
  expect(v9Diet(tropical).foodGroup, [12, 13, 14], 'Tropical food group');
  const glacier = makePage(4, { field: 1, food: 17 });
  expect(v9Diet(glacier).diet, 2, 'Glacier food 17');
  expect(v9Diet(glacier).foodGroup, [15, 16, 17], 'Glacier food group');
  const forest = makePage(4, { field: 2, food: 10 });
  expect(v9Diet(forest).diet, 1, 'Forest food 10');
  expect(v9Diet(forest).foodGroup, [9, 10, 11], 'Forest food group');
  const land = makePage(4, { group: true, food: 2 });
  expect(v9Diet(land).diet, 2, 'Land food 2');
  expect(v9Diet(land).foodGroup, [0, 1, 2], 'Land food group');
  const water = makePage(4, { group: true, field: 1, food: 3 });
  expect(v9Diet(water).diet, 0, 'Water food 3');
  expect(v9Diet(water).foodGroup, [3, 4, 5], 'Water food group');
  const sky = makePage(4, { group: true, field: 2, food: 7 });
  expect(v9Diet(sky).diet, 1, 'Sky food 7');
  expect(v9Diet(sky).foodGroup, [6, 7, 8], 'Sky food group');
  const tie = makePage(4, { foodCount: 2, food: 12 });
  tie[0x144] = 13;
  expect(v9Diet(tie).diet, 3, 'duplicate food tie');
  const none = makePage(4, { foodCount: 0 });
  expect(v9Diet(none).diet, 3, 'empty food history');
  const old = makePage(4, { foodCount: 5, food: 12 });
  for (let i = 1; i < 4; i++) old[0x143 + i] = 12;
  old[0x147] = 13; // fifth entry: outside the clamped window
  const oldResult = v9Diet(old);
  expect(oldResult.diet, 0, 'food window is clamped to four');
  expect(oldResult.history.length, 4, 'food history window length');
}

// Care grade reads q+0x147, not the total-care-mistakes byte q+0x132.
{
  expect(v9CareGrade(makePage(4, { mistakes: 0, meals: 5, happyCount: 5 })).grade, 0, 'care grade 0');
  expect(v9CareGrade(makePage(4, { mistakes: 0, meals: 4, happyCount: 5 })).grade, 1, 'care grade 1 (meals)');
  expect(v9CareGrade(makePage(4, { mistakes: 0, meals: 5, happyCount: 4 })).grade, 1, 'care grade 1 (joy)');
  expect(v9CareGrade(makePage(4, { mistakes: 1 })).grade, 1, 'care grade 1 (mistakes)');
  expect(v9CareGrade(makePage(4, { mistakes: 2 })).grade, 2, 'care grade 2');
  expect(v9CareGrade(makePage(4, { mistakes: 5 })).grade, 2, 'care grade 2 max');
  expect(v9CareGrade(makePage(4, { mistakes: 6 })).grade, 3, 'care grade 3');
  const ignoresTotal = makePage(4, { mistakes: 0, meals: 5, happyCount: 5, dnaMistakes: 255 });
  expect(v9CareGrade(ignoresTotal).grade, 0, 'care ignores q+0x132');
}

// DNA-majority gate and slot mapping.
{
  expect(v9DnaMajority(makePage(2, { cells: [0, 0, 0, 0] })), {
    majority: 0, fields: [0, 1, 2], counts: [4, 0, 0], ids: [0, 0, 0, 0],
  }, 'base DNA majority');
  expect(v9DnaMajority(makePage(2, { cells: [3, 3, 3, 3, 3], group: true })).majority, 0, 'group1 DNA slot mapping');
  expect(v9DnaMajority(makePage(2, { cells: [0, 1, 2, 1] })).majority, 3, 'no four-cell majority');
  // Last qualifying slot wins when two slots both have four or more cells.
  expect(v9DnaMajority(makePage(2, { cells: [0, 0, 0, 0, 1, 1, 1, 1] })).majority, 1, 'last majority slot');
}

// Stage 4 → Adult (base group 0 / group 1 / sign / extra / maturity).
{
  const base0 = predictV9Growth(makePage(4, { food: 12, meals: 5, happyCount: 5 }), tables);
  expect(base0.next, { stage: 5, id: 4096, route: 'base' }, 'base adult group0');
  expect([base0.current.diet, base0.current.care], [0, 0], 'base adult inputs');

  const base1 = predictV9Growth(makePage(4, {
    field: 1, group: true, food: 4, mistakes: 2,
  }), tables);
  expect(base1.next, { stage: 5, id: 4040, route: 'base' }, 'base adult group1');
  expect([base1.current.diet, base1.current.care], [1, 2], 'group1 adult inputs');

  const noCareCounts = predictV9Growth(makePage(4, {
    food: 12, meals: 4, happyCount: 5, mistakes: 0,
  }), tables);
  expect(noCareCounts.next.id, 4097, 'adult care1 when meals below five');

  const tiePage = makePage(4, { foodCount: 2, food: 12 });
  tiePage[0x144] = 13;
  const tie = predictV9Growth(tiePage, tables);
  expect(tie.current.diet, 3, 'adult sees diet tie as index 3');
  expect(tie.next.id, tables.adultG0[12], 'adult tie branch uses table index 12');

  const sign = predictV9Growth(makePage(4, { food: 12, sign: 5 }), tables);
  expect(sign.next, { stage: 5, id: 4204, route: 'sign' }, 'sign adult');

  const signOverride = predictV9Growth(makePage(4, {
    food: 12, sign: 2, body: 4208,
  }), tables);
  expect(signOverride.current.sign, 9, 'adult body overrides stored sign for profile');
  expect(signOverride.next.id, 4208, 'adult body-sign override');

  const extra = predictV9Growth(makePage(4, {
    extra: 3, food: 12, mistakes: 0, meals: 5, happyCount: 5,
  }), tables);
  expect(extra.next.route, 'extra', 'extra region adult route');
  expect(extra.next.id, tables.extra[2].adult[0], 'extra region adult id');

  const mature = predictV9Growth(makePage(4, {
    extra: 3, food: 12, mistakes: 3, maturity: 3,
  }), tables);
  expect(mature.next.route, 'extra-mature', 'extra mature route');
  expect(mature.next.id, tables.extra[2].mature[2], 'extra mature adult id');
  expect(mature.current.extraMaturity, 3, 'extra maturity input');

  const matureIgnored = predictV9Growth(makePage(4, {
    extra: 3, food: 12, mistakes: 0, meals: 5, happyCount: 5, maturity: 2,
  }), tables);
  expect(matureIgnored.next.route, 'extra', 'maturity below three selects normal table');

  const rare = predictV9Growth(makePage(4, { food: 12, special: true }), tables);
  if (!rare.warnings.some((text) => text.includes('稀有分支'))) {
    throw Error('rare growth branch was not reported as uncertain');
  }
}

// Stage 2 → Kid, including the 4017 gate that sign cannot bypass.
{
  const major = predictV9Growth(makePage(2, { cells: [0, 0, 0, 0] }), tables);
  expect(major.next, { stage: 3, id: 2091, route: 'base' }, 'base Kid group0');
  const noMajor = predictV9Growth(makePage(2, { cells: [0, 0, 0], sign: 5 }), tables);
  expect(noMajor.next, { stage: 5, id: 4017, route: 'fallback' }, 'Kid majority gate');
  if (!noMajor.warnings.length) throw Error('Kid fallback warning missing');
  const signed = predictV9Growth(makePage(2, { cells: [0, 0, 0, 0], sign: 5 }), tables);
  expect(signed.next, { stage: 3, id: 2204, route: 'sign' }, 'signed Kid');
  const group1 = predictV9Growth(makePage(2, {
    cells: [3, 3, 3, 3], group: true,
  }), tables);
  expect(group1.next.id, 2002, 'base Kid group1');
  const extra = predictV9Growth(makePage(2, {
    cells: [7, 7, 7, 7], extra: 2,
  }), tables);
  expect(extra.current.majoritySlots, [7, 1, 2], 'extra Kid DNA slot fields');
  expect(extra.next, { stage: 3, id: 2003, route: 'extra' }, 'extra Kid');
}

// Stage 3 → Young, including the timer gate and signed paths.
{
  const base = predictV9Growth(makePage(3, { food: 13 }), tables);
  expect(base.next, { stage: 4, id: 3093, route: 'base' }, 'base Young group0');
  const base1 = predictV9Growth(makePage(3, {
    field: 2, group: true, food: 8,
  }), tables);
  expect(base1.next, { stage: 4, id: 3015, route: 'base' }, 'base Young group1');
  const extra = predictV9Growth(makePage(3, { extra: 1, food: 14 }), tables);
  expect(extra.next, { stage: 4, id: 3094, route: 'extra' }, 'extra Young');
  const signed = predictV9Growth(makePage(3, { food: 13, sign: 2 }), tables);
  expect(signed.next, { stage: 4, id: 3201, route: 'sign' }, 'signed Young');
  const timedOut = predictV9Growth(makePage(3, {
    food: 13, sign: 2, timer: 0x189C0,
  }), tables);
  expect(timedOut.next, { stage: 5, id: 4017, route: 'fallback' }, 'Young timer gate');
  if (!timedOut.warnings.length) throw Error('Young fallback warning missing');
}

// Stage 5 has no next stage; unsupported tables disable the prediction.
{
  const adult = predictV9Growth(makePage(5, { food: 12 }), tables);
  expect(adult.next, null, 'adult has no next stage');
  expect(adult.current.sign, 0, 'no sign');
  const unsupported = predictV9Growth(makePage(4), null);
  expect(unsupported.supported, false, 'missing table disables prediction');
}

// The V9 timer comparison is signed: bit 31 set is below the positive
// threshold, not a huge positive timer.
for (const [timer, below] of [
  [0, true], [0x189BF, true], [0x189C0, false], [0x7FFFFFFF, false],
  [0x80000000, true], [0xFFFFFFFF, true],
]) {
  const result = predictV9Growth(makePage(3, { food: 12, sign: 5, timer }), tables);
  expect(result.next.id, below ? 3204 : 4017, `signed timer ${timer.toString(16)}`);
  expect(result.timer.reached, !below, `timer reached flag ${timer.toString(16)}`);
  const timerCondition = result.conditions.find((entry) => entry.key === 'timer');
  expect(timerCondition.status, below ? 'ok' : 'fail', `timer condition ${timer.toString(16)}`);
}

// Pending old DNA ids are normalised by the majority helper before counting.
{
  const pending = makePage(2, { cells: [0, 0, 0, 0], group: true, sign: 5 });
  pending[0xF0F] = 0;
  expect(v9DnaMajority(pending), {
    majority: 0, fields: [3, 4, 5], counts: [4, 0, 0], ids: [3, 3, 3, 3],
  }, 'pending group-1 DNA normalisation');
  const predicted = predictV9Growth(pending, tables);
  expect(predicted.next, { stage: 3, id: 2204, route: 'sign' }, 'normalised majority allows signed Kid');
  expect(predicted.current.normalizationPending, true, 'pending marker reported');
  expect(predicted.conditions.find((entry) => entry.key === 'normalization').status, 'warn', 'normalisation condition');
  expect(predicted.conditions.find((entry) => entry.key === 'dna').status, 'ok', 'normalised DNA condition');
}

// The rare adult override is conditional on a runtime planet field.  A tie or
// empty recent-food window suppresses it, and the condition is explicit.
{
  const rare = predictV9Growth(makePage(4, { food: 12, special: true }), tables);
  expect(rare.next.id, 4096, 'rare fields alone do not change the save-only prediction');
  expect(rare.rare.potential, true, 'rare potential with unique diet');
  expect(rare.rare.candidateId, 4112, 'rare candidate for group0 field0');
  expect(rare.conditions.find((entry) => entry.key === 'rare').status, 'warn', 'rare condition warning');
  const tiePage = makePage(4, { foodCount: 2, food: 12, special: true });
  tiePage[0x144] = 13;
  const tie = predictV9Growth(tiePage, tables);
  expect(tie.current.diet, 3, 'rare tie diet');
  expect(tie.rare.potential, false, 'tie suppresses rare override');
  expect(tie.next.id, tables.adultG0[12], 'tie still uses the normal diet=3 branch');
  expect(tie.conditions.find((entry) => entry.key === 'rare').status, 'ok', 'rare condition suppressed');
}

// The stage-2 majority failure is shown as a failing condition, not only as a
// warning, and the stage-5 panel has no next-stage requirement.
{
  const failing = predictV9Growth(makePage(2, { cells: [0, 0, 0], sign: 5 }), tables);
  expect(failing.conditions.find((entry) => entry.key === 'dna').status, 'fail', 'DNA condition failure');
  const adult = predictV9Growth(makePage(5, { food: 12 }), tables);
  if (!Array.isArray(adult.conditions) || adult.conditions.some((entry) => entry.status === 'fail')) {
    throw Error('adult informational conditions should not fail');
  }
}

console.log('V9 growth prediction OK: diet/care/DNA-majority, base Kid/Young/Adult, sign and extra-area routes');
