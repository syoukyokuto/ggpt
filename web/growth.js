// Read-only growth prediction for the verified V9 firmware rules.
//
// Everything here is derived from the V9 H717 disassembly and Unicorn tests:
// the firmware's own tables are read from the user's local flash image, and
// only the small fixed Kid lists are constants.  No ROM bytes or game assets
// are shipped with the application.  This module never writes to the game.

const FLASH_XIP_DELTA = 0x11000;
const XIP_BASE = 0x10000000;

// Base-native tables that are small fixed lists.  The adult and Young tables
// are read from the ROM instead of being copied here.
export const V9_KID_G0 = Object.freeze([2091, 2113, 2069]);
export const V9_KID_G1 = Object.freeze([2002, 2003, 2004]);
export const V9_EXTRA_KID = Object.freeze([2069, 2003, 2004, 2113, 2002]);

export const V9_GROWTH_XIP = Object.freeze({
  youngG0: 0x10091314,
  adultG0: 0x1009132C,
  youngG1: 0x100FE500,
  adultG1: 0x100FE518,
  extraBase: 0x100F1900,
  extraStride: 0x80,
  extraYoung: 4,
  extraAdult: 28,
  extraMature: 0x300,
});

const U16 = (data, offset) => data[offset] | (data[offset + 1] << 8);
const U32 = (data, offset) => (
  data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)
) >>> 0;

function readWords(image, xip, count) {
  const flash = xip - XIP_BASE + FLASH_XIP_DELTA;
  if (flash < 0 || flash + count * 2 > image.length) return null;
  return Array.from({ length: count }, (_, index) => U16(image, flash + index * 2));
}

function validIds(ids, min, max) {
  return Array.isArray(ids) && ids.length > 0 && ids.every((id) => id >= min && id <= max);
}

/**
 * Decode the V9 evolution tables from a 16 MiB headerless flash image.
 * Returns null for another firmware or a truncated/unknown table layout, so
 * callers can disable prediction rather than display a confident wrong path.
 */
export function readV9GrowthTables(image) {
  if (!image || image.length !== 0x1000000) return null;
  const youngG0 = readWords(image, V9_GROWTH_XIP.youngG0, 12);
  const adultG0 = readWords(image, V9_GROWTH_XIP.adultG0, 48);
  const youngG1 = readWords(image, V9_GROWTH_XIP.youngG1, 12);
  const adultG1 = readWords(image, V9_GROWTH_XIP.adultG1, 48);
  if (!validIds(youngG0, 3000, 3220) || !validIds(youngG1, 3000, 3220) ||
      !validIds(adultG0, 4000, 4220) || !validIds(adultG1, 4000, 4220)) {
    return null;
  }
  const extra = [];
  for (let region = 0; region < 5; region++) {
    const base = V9_GROWTH_XIP.extraBase + V9_GROWTH_XIP.extraStride * region;
    const kid = readWords(image, base, 1);
    const young = readWords(image, base + V9_GROWTH_XIP.extraYoung, 4);
    const adult = readWords(image, base + V9_GROWTH_XIP.extraAdult, 48);
    const mature = readWords(image, base + V9_GROWTH_XIP.extraAdult + V9_GROWTH_XIP.extraMature, 48);
    if (!validIds(kid, 2000, 2220) || !validIds(young, 3000, 3220) ||
        !validIds(adult, 4000, 4220) || !validIds(mature, 4000, 4220)) {
      return null;
    }
    extra.push({
      kid: kid[0],
      young,
      adult,
      mature,
      bank: 0xFC8 + region * 11,
    });
  }
  return { youngG0, youngG1, adultG0, adultG1, extra };
}

function currentRegion(page) {
  if (page[0xFC1] === 0xB7 && page[0xFC0] >= 1 && page[0xFC0] <= 5) {
    return 5 + page[0xFC0];
  }
  return page[0x1F3] + (page[0xF04] ? 3 : 0);
}

function extraRoute(page) {
  return page[0xFC1] === 0xB7 && page[0xFC0] >= 1 && page[0xFC0] <= 5 &&
    page[0x1F3] === 0 && page[0xF04] === 0;
}

function effectiveSign(page) {
  let sign = page[0xFC4];
  const body = U16(page, 0x118);
  if (body >= 4200 && body <= 4211) sign = body - 4199;
  return sign >= 1 && sign <= 12 ? sign : 0;
}

function foodIdsFor(logicalField) {
  const groups = [[12, 13, 14], [15, 16, 17], [9, 10, 11], [0, 1, 2], [3, 4, 5], [6, 7, 8]];
  return groups[logicalField] || groups[0];
}

/** V9 firmware diet helper 0x100FEE7C; return 0..2 is one unique leader, 3 is tie/none. */
export function v9Diet(page) {
  const counts = new Array(18).fill(0);
  const count = Math.min(4, page[0x142]);
  const history = [];
  for (let index = 0; index < count; index++) {
    const food = page[0x143 + index];
    history.push(food);
    if (food < 18) counts[food]++;
  }
  const logicalField = page[0x1F3] + (page[0xF04] ? 3 : 0);
  const group = foodIdsFor(logicalField);
  const values = group.map((id) => counts[id]);
  let diet = 3;
  if (values[0] > values[1] && values[0] > values[2]) diet = 0;
  else if (values[1] > values[0] && values[1] > values[2]) diet = 1;
  else if (values[2] > values[0] && values[2] > values[1]) diet = 2;
  return { diet, logicalField, foodGroup: group, counts: values, history };
}

/** V9 adult care grade, using the visible care-mistake byte at q+0x147. */
export function v9CareGrade(page) {
  const mistakes = page[0x147];
  const meals = page[0x14E];
  const happyCount = page[0x14F];
  let grade;
  if (mistakes === 0 && meals >= 5 && happyCount >= 5) grade = 0;
  else if (mistakes <= 1) grade = 1;
  else if (mistakes <= 5) grade = 2;
  else grade = 3;
  return { grade, mistakes, meals, happyCount };
}

/**
 * The V9 DNA-majority helper 0x10081C68.  It returns the last of the three
 * slots with at least four matching cells, or 3 when no slot qualifies.
 */
export function v9DnaMajority(page) {
  const count = Math.min(12, page[0x135]);
  const ids = Array.from({ length: count }, (_, index) => page[0x136 + index]);
  const extra = page[0xFC1] === 0xB7 && page[0xFC0] >= 1 && page[0xFC0] <= 5;
  const base = page[0xF04] ? [3, 4, 5] : [0, 1, 2];
  const fields = extra ? [5 + page[0xFC0], base[1], base[2]] : base;
  const counts = [0, 0, 0];
  for (const id of ids) {
    for (let slot = 0; slot < 3; slot++) if (id === fields[slot]) counts[slot]++;
  }
  let majority = 3;
  for (let slot = 0; slot < 3; slot++) if (counts[slot] >= 4) majority = slot;
  return { majority, fields, counts, ids };
}

function baseRoute(page, sign, majority) {
  if (sign) return { stage: 3, id: 2200 + sign - 1, route: 'sign' };
  if (extraRoute(page)) {
    const region = page[0xFC0] - 1;
    return { stage: 3, id: V9_EXTRA_KID[region], route: 'extra' };
  }
  return { stage: 3, id: (page[0xF04] ? V9_KID_G1 : V9_KID_G0)[majority], route: 'base' };
}

function predictYoung(page, tables, sign, diet) {
  if (sign) return { stage: 4, id: 3200 + sign - 1, route: 'sign' };
  if (extraRoute(page)) {
    const region = page[0xFC0] - 1;
    return { stage: 4, id: tables.extra[region].young[diet], route: 'extra' };
  }
  const table = page[0xF04] ? tables.youngG1 : tables.youngG0;
  return { stage: 4, id: table[page[0x1F3] * 4 + diet], route: 'base' };
}

function predictAdult(page, tables, sign, diet, care) {
  if (sign) return { stage: 5, id: 4200 + sign - 1, route: 'sign' };
  if (extraRoute(page)) {
    const region = page[0xFC0] - 1;
    const entry = tables.extra[region];
    const mature = (page[entry.bank + 10] & 0xFF) === 3;
    return {
      stage: 5,
      id: (mature ? entry.mature : entry.adult)[diet * 4 + care],
      route: mature ? 'extra-mature' : 'extra',
      maturity: page[entry.bank + 10],
    };
  }
  const table = page[0xF04] ? tables.adultG1 : tables.adultG0;
  return {
    stage: 5,
    id: table[page[0x1F3] * 16 + diet * 4 + care],
    route: 'base',
  };
}

/**
 * Predict the next life stage from the current save.  This follows the
 * firmware's selection rules, but does not imply when the external growth
 * event will fire.
 */
export function predictV9Growth(page, tables) {
  if (!page || page.length !== 4096) throw new Error('V9 growth prediction needs a 4 KiB settings page');
  if (!tables) return { supported: false, reason: '当前 ROM 的 V9 成长表无法识别，已禁用预测。' };
  const stage = (page[0x12C] >> 2) & 7;
  if (stage < 2 || stage > 5) {
    return { supported: false, reason: `当前阶段 ${stage} 不在可预测范围。` };
  }
  const bodyId = U16(page, 0x118);
  const sign = effectiveSign(page);
  const region = currentRegion(page);
  const dietInfo = v9Diet(page);
  const careInfo = v9CareGrade(page);
  const majority = v9DnaMajority(page);
  const extra = extraRoute(page);
  const current = {
    bodyId,
    stage,
    sign,
    storedSign: page[0xFC4],
    region,
    logicalField: dietInfo.logicalField,
    diet: dietInfo.diet,
    foodGroup: dietInfo.foodGroup,
    foodCounts: dietInfo.counts,
    foodHistory: dietInfo.history,
    care: careInfo.grade,
    careInputs: { mistakes: careInfo.mistakes, meals: careInfo.meals, happyCount: careInfo.happyCount },
    majority: majority.majority,
    majoritySlots: majority.fields,
    majorityCounts: majority.counts,
    extraRoute: extra,
    extraRegion: extra ? page[0xFC0] - 1 : null,
    extraMaturity: extra ? page[0xFC8 + (page[0xFC0] - 1) * 11 + 10] : null,
  };
  const warnings = [];
  let next = null;
  if (stage === 2) {
    if (majority.majority === 3) {
      next = { stage: 5, id: 4017, route: 'fallback' };
      warnings.push('当前 field DNA 没有任一 slot 达到 4 个；V9 会走 4017 路径，星座血统也不能绕过。');
    } else {
      next = baseRoute(page, sign, majority.majority);
    }
  } else if (stage === 3) {
    if (U32(page, 0x15C) >= 0x189C0) {
      next = { stage: 5, id: 4017, route: 'fallback' };
      warnings.push('成长计时已达到 V9 的 0x189C0 阈值；下一阶段会是 4017，星座血统也不能绕过。');
    } else {
      next = predictYoung(page, tables, sign, dietInfo.diet);
    }
  } else if (stage === 4) {
    next = predictAdult(page, tables, sign, dietInfo.diet, careInfo.grade);
    if (dietInfo.diet !== 3 && U32(page, 0x17C) !== 0 && U32(page, 0x180) !== 0) {
      warnings.push('存档中的稀有分支触发字段非零；实际成人可能被运行时分支覆盖，预测仅供参考。');
    }
  }
  return {
    supported: true,
    current,
    next,
    warnings,
    timing: '预测只说明当前存档满足条件时的下一形态；V9 由外部成长事件触发，无法从存档字节推算还需要多久。',
  };
}

/** Convenience wrapper used by the worker with the local flash image. */
export function predictV9GrowthFromImage(page, image) {
  const tables = readV9GrowthTables(image);
  return predictV9Growth(page, tables);
}
