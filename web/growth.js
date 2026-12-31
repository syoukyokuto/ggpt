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
// Adult ids that the firmware may substitute when both rare fields are set
// and the runtime planet's mapped field matches the save field.  Group 0 is
// index 0, group 1 is index 1.
export const V9_RARE_ADULT = Object.freeze([
  Object.freeze([4112, 4134, 4090]),
  Object.freeze([4066, 4067, 4068]),
]);
export const V9_GROWTH_TIMER_THRESHOLD = 0x189C0;
const V9_GROWTH_REGION_NAMES = Object.freeze([
  'Tropical', 'Glacier', 'Forest', 'Land', 'Water', 'Sky',
  'Sakura', 'Ocean', 'Star Forest', 'Snow Village', 'Future City',
]);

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

export function v9GrowthRegion(page) {
  if (page[0xFC1] === 0xB7 && page[0xFC0] >= 1 && page[0xFC0] <= 5) {
    return 5 + page[0xFC0];
  }
  return page[0x1F3] + (page[0xF04] ? 3 : 0);
}

export function v9ExtraRoute(page) {
  return page[0xFC1] === 0xB7 && page[0xFC0] >= 1 && page[0xFC0] <= 5 &&
    page[0x1F3] === 0 && page[0xF04] === 0;
}

export function v9EffectiveSign(page) {
  let sign = page[0xFC4];
  const body = U16(page, 0x118);
  if (body >= 4200 && body <= 4211) sign = body - 4199;
  return sign >= 1 && sign <= 12 ? sign : 0;
}

/**
 * The DNA majority helper normalises a pending six-field marker through the
 * stock initialiser before counting.  With the second native group selected,
 * old ids 0..2 are remapped to 3..5.  Return the ids the helper actually
 * counts; this never mutates the page.
 */
export function v9GrowthDnaIds(page) {
  const count = Math.min(12, page[0x135]);
  let ids = Array.from({ length: count }, (_, index) => page[0x136 + index]);
  const pending = page[0xF0F] !== 0x5A;
  if (pending && page[0xF04] === 1) {
    ids = ids.map((id) => (id <= 2 ? id + 3 : id));
  }
  return { ids, pending };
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
  const { ids } = v9GrowthDnaIds(page);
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
  if (v9ExtraRoute(page)) {
    const region = page[0xFC0] - 1;
    return { stage: 3, id: V9_EXTRA_KID[region], route: 'extra' };
  }
  return { stage: 3, id: (page[0xF04] ? V9_KID_G1 : V9_KID_G0)[majority], route: 'base' };
}

function predictYoung(page, tables, sign, diet) {
  if (sign) return { stage: 4, id: 3200 + sign - 1, route: 'sign' };
  if (v9ExtraRoute(page)) {
    const region = page[0xFC0] - 1;
    return { stage: 4, id: tables.extra[region].young[diet], route: 'extra' };
  }
  const table = page[0xF04] ? tables.youngG1 : tables.youngG0;
  return { stage: 4, id: table[page[0x1F3] * 4 + diet], route: 'base' };
}

function predictAdult(page, tables, sign, diet, care) {
  if (sign) return { stage: 5, id: 4200 + sign - 1, route: 'sign' };
  if (v9ExtraRoute(page)) {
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

function growthCondition(key, label, actual, expected, status, detail = '') {
  return { key, label, actual: String(actual), expected: String(expected), status, detail };
}

function buildGrowthConditions(page, context) {
  const {
    stage, sign, region, dietInfo, careInfo, majority, extra,
    next, timerSigned, normalizationPending, rareActive, rarePotential, rareCandidateId,
  } = context;
  const conditions = [];
  const stageText = { 2: '幼体', 3: '幼年期', 4: '少年期', 5: '成年期' }[stage] || String(stage);
  conditions.push(growthCondition(
    'stage', '成长阶段', `${stage}（${stageText}）`,
    next ? `下一形态阶段 ${next.stage}` : '已成年，无下一阶段', 'ok',
    next ? '' : '当前已是成年期；修改器不会用目标规划直接替换角色。',
  ));
  conditions.push(growthCondition(
    'sign', '有效星座血统',
    sign ? `星座 ${sign}` : '无',
    '星座血统优先于区域路线',
    sign ? 'ok' : 'ok',
    context.adultBodySign ? '当前身体是成年星座形态；游戏会用身体编号覆盖已保存星座。'
      : (context.storedSign !== sign ? '当前保存的星座血统与有效血统不同。' : ''),
  ));
  conditions.push(growthCondition(
    'region', '当前区域', `${region + 1}. ${V9_GROWTH_REGION_NAMES[region] || region}`,
    extra ? '新区域成长路线' : '原版区域成长路线', 'ok',
    extra ? '新区域的 Kid/Young/Adult 使用独立路线；成人成熟生态需要该区域成熟度 3。' : '',
  ));
  const majorityText = majority.majority === 3
    ? '没有生态项达到 4 个'
    : `生态项 ${majority.majority + 1}（${majority.counts[majority.majority]} 个）`;
  conditions.push(growthCondition(
    'dna', '区域DNA多数',
    majorityText, stage === 2 ? '至少一个生态项达到 4 个' : '幼体阶段才会使用',
    stage === 2 ? (majority.majority !== 3 ? 'ok' : 'fail') : 'ok',
    stage === 2 && majority.majority === 3
      ? '满足这项才能进入 Kid 路线，否则会先变成 4017，星座血统也不能绕过。'
      : (stage === 2 ? '已满足幼体到少年前阶段的 DNA 多数门槛。' : '当前阶段不检查区域DNA多数。'),
  ));
  conditions.push(growthCondition(
    'diet', '最近饮食分支',
    dietInfo.diet === 3 ? '并列或无记录' : `食物 ${dietInfo.foodGroup[dietInfo.diet]} 唯一最多`,
    '0–2 为唯一最多，3 为并列/无记录',
    stage === 3 || stage === 4 ? (dietInfo.diet === 3 ? 'warn' : 'ok') : 'ok',
    `最近记录 [${dietInfo.history.join(', ') || '无'}]；当前饮食分组 [${dietInfo.foodGroup.join(', ')}]。`
      + (stage === 3 || stage === 4 ? '' : '当前阶段不使用这项查表。'),
  ));
  conditions.push(growthCondition(
    'care', '成长照顾等级',
    careInfo.grade, '0–1 良好，2–3 需注意',
    stage === 4 ? (careInfo.grade <= 1 ? 'ok' : 'warn') : 'ok',
    `成长失误 ${careInfo.mistakes}，进餐计数 ${careInfo.meals}，照顾计数 ${careInfo.happyCount}。`
      + (stage === 4 ? '成人查表使用这个等级；等级 0 还要求失误 0 且两项计数至少 5。' : '当前阶段不参与成人照顾等级判定。'),
  ));
  if (stage === 3) {
    conditions.push(growthCondition(
      'timer', '成长计时器',
      timerSigned >= V9_GROWTH_TIMER_THRESHOLD ? '已达到阈值' : '低于阈值',
      `有符号值低于 ${V9_GROWTH_TIMER_THRESHOLD}`,
      timerSigned >= V9_GROWTH_TIMER_THRESHOLD ? 'fail' : 'ok',
      timerSigned >= V9_GROWTH_TIMER_THRESHOLD
        ? '达到阈值会先变成 4017，星座血统和区域路线都会被覆盖。若要用目标规划改回少年路线，需明确允许设置成长计时器。'
        : '尚未达到阈值，按星座/区域路线进入下一阶段；计时器之后仍可能变化。',
    ));
  }
  if (stage === 4) {
    const rareStatus = rarePotential ? 'warn' : 'ok';
    conditions.push(growthCondition(
      'rare', '稀有分支覆盖',
      rarePotential ? '可能触发（取决于运行时星球）' : (rareActive ? '不会触发（饮食并列/无记录）' : '触发字段未同时非零'),
      '无覆盖，或确认目标就是稀有分支',
      rareStatus,
      rarePotential
        ? `两个稀有触发字段都非零，且当前饮食不是并列/无记录；运行时映射字段若与当前字段一致，会覆盖为 #${rareCandidateId ?? '?'}。修改器不会改写这两个字段；使用饮食并列/无记录可让这项不触发。`
        : '只从存档无法读取运行时星球；即使满足条件，也要由运行时映射字段确认。',
    ));
    if (extra) {
      conditions.push(growthCondition(
        'maturity', '区域成熟度',
        context.extraMaturity,
        '0–2 普通成人分支 / 3 成熟生态分支', 'ok',
        '只有当前在新区域时才使用；成熟度由到访和照顾条件提升，修改器直接切换不计到访。',
      ));
    }
  }
  if (normalizationPending) {
    conditions.push(growthCondition(
      'normalization', '旧区域DNA规范化', '待处理',
      '下次DNA多数判定前自动按原生规则规范化', 'warn',
      '旧的原生区域标记尚未建立；本预测已按游戏规范化后的编号计算。目标规划默认会按原生规则整理标记，不改变 DNA 总数。',
    ));
  }
  return conditions;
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
  const sign = v9EffectiveSign(page);
  const region = v9GrowthRegion(page);
  const dietInfo = v9Diet(page);
  const careInfo = v9CareGrade(page);
  const majority = v9DnaMajority(page);
  const extra = v9ExtraRoute(page);
  const storedSign = page[0xFC4];
  const adultBodySign = bodyId >= 4200 && bodyId <= 4211;
  const timerSigned = U32(page, 0x15C) | 0;
  const timerReached = timerSigned >= V9_GROWTH_TIMER_THRESHOLD;
  const normalizationPending = page[0xF0F] !== 0x5A;
  const rareActive = U32(page, 0x17C) !== 0 && U32(page, 0x180) !== 0;
  const rareGroup = page[0xF04] === 1 ? 1 : 0;
  const rareField = page[0x1F3] >= 0 && page[0x1F3] <= 2 ? page[0x1F3] : null;
  const rareCandidateId = rareField === null ? null : V9_RARE_ADULT[rareGroup][rareField];
  const rarePotential = stage === 4 && rareActive && dietInfo.diet !== 3;
  const extraMaturity = extra ? page[0xFC8 + (page[0xFC0] - 1) * 11 + 10] : null;
  const current = {
    bodyId,
    stage,
    sign,
    storedSign,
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
    extraMaturity,
    timerSigned,
    timerReached,
    normalizationPending,
    rareFieldsActive: rareActive,
    rarePotential,
    rareGroup,
    rareField,
    rareCandidateId,
  };
  const warnings = [];
  let next = null;
  if (stage === 2) {
    if (majority.majority === 3) {
      next = { stage: 5, id: 4017, route: 'fallback' };
      warnings.push('当前区域DNA没有任一生态项达到 4 个；V9 会走 4017 路径，星座血统也不能绕过。');
    } else {
      next = baseRoute(page, sign, majority.majority);
    }
  } else if (stage === 3) {
    if (timerReached) {
      next = { stage: 5, id: 4017, route: 'fallback' };
      warnings.push('成长计时（按有符号数比较）已达到 V9 的阈值；下一阶段会是 4017，星座血统也不能绕过。');
    } else {
      next = predictYoung(page, tables, sign, dietInfo.diet);
    }
  } else if (stage === 4) {
    next = predictAdult(page, tables, sign, dietInfo.diet, careInfo.grade);
    if (rarePotential) {
      warnings.push(`存档中的稀有分支触发字段非零且饮食不是并列/无记录；运行时星球映射字段若与当前字段一致，成人可能被覆盖为 #${rareCandidateId ?? '?'}，预测仅供参考。`);
    }
  }
  if (normalizationPending && stage === 2) {
    warnings.push('区域DNA的原生初始化标记待处理；本预测已按游戏会执行的旧编号规范化计算多数结果。');
  }
  const conditions = buildGrowthConditions(page, {
    stage, sign, region, dietInfo, careInfo, majority, extra, next,
    timerSigned, normalizationPending, rareActive, rarePotential, rareCandidateId,
    adultBodySign, storedSign, extraMaturity,
  });
  const rare = {
    fieldsActive: rareActive, potential: rarePotential, group: rareGroup,
    field: rareField, candidateId: rareCandidateId, runtimeKnown: false,
  };
  return {
    supported: true,
    current,
    next,
    warnings,
    conditions,
    rare,
    timer: { signed: timerSigned, reached: timerReached, threshold: V9_GROWTH_TIMER_THRESHOLD },
    normalizationPending,
    timing: '预测只说明当前存档满足条件时的下一形态；V9 由外部成长事件触发，无法从存档字节推算还需要多久。',
  };
}

/** Convenience wrapper used by the worker with the local flash image. */
export function predictV9GrowthFromImage(page, image) {
  const tables = readV9GrowthTables(image);
  return predictV9Growth(page, tables);
}
