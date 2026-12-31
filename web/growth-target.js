// V9 growth-target planning.  The planner never changes the current character
// or stage: it only derives minimal edits to growth inputs and a few V9 DNA /
// region fields that the game itself uses when the next growth event fires.
//
// Every route is replayed through patchAdvancedSettingsPage and
// predictV9Growth before it is returned.  The caller must still confirm the
// explicit timer / rare / destructive options at the UI layer.

import {
  V9_KID_G0, V9_KID_G1, V9_EXTRA_KID, V9_RARE_ADULT, V9_GROWTH_TIMER_THRESHOLD,
  v9Diet, v9CareGrade, v9DnaMajority, v9EffectiveSign, v9ExtraRoute, v9GrowthRegion,
  predictV9Growth,
} from './growth.js';
import { patchAdvancedSettingsPage, V9_REGION_NAMES, MAX_CELLS } from './modifier.js';

const V9_CONFIG = { features: { v9: true } };
const STAGE_NAMES = { 2: '幼体', 3: '幼年期', 4: '少年期', 5: '成年期' };
const U16 = (data, offset) => data[offset] | (data[offset + 1] << 8);
const U32 = (data, offset) => (
  data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)
) >>> 0;

function signIndexForId(id) {
  if (id >= 2200 && id <= 2211) return id - 2199;
  if (id >= 3200 && id <= 3211) return id - 3199;
  if (id >= 4200 && id <= 4211) return id - 4199;
  return 0;
}

function regionMeta(region) {
  if (!Number.isInteger(region) || region < 0 || region > 10) return null;
  if (region >= 6) {
    return { region, extra: true, extraIndex: region - 5, group: 0, field: 0 };
  }
  return { region, extra: false, extraIndex: 0, group: region >= 3 ? 1 : 0, field: region % 3 };
}

function targetStageForKind(kind) {
  if (kind === 'kid') return 3;
  if (kind === 'young') return 4;
  if (kind === 'adult' || kind === 'fallback') return 5;
  return null;
}

function targetKindFromCatalog(catalog, id) {
  if (!Number.isInteger(id)) return 'invalid';
  if (catalog.fallback.includes(id)) return 'fallback';
  if (catalog.kid.includes(id)) return 'kid';
  if (catalog.young.includes(id)) return 'young';
  if (catalog.adult.includes(id)) return 'adult';
  return 'invalid';
}

/** All ids that the V9 tables can produce for each life stage. */
export function growthTargetCatalog(tables) {
  if (!tables) return { kid: [], young: [], adult: [], fallback: [4017] };
  const kid = new Set([...V9_KID_G0, ...V9_KID_G1, ...V9_EXTRA_KID]);
  const young = new Set([...tables.youngG0, ...tables.youngG1]);
  const adult = new Set([...tables.adultG0, ...tables.adultG1]);
  for (const entry of tables.extra) {
    for (const id of entry.young) young.add(id);
    for (const id of entry.adult) adult.add(id);
    for (const id of entry.mature) adult.add(id);
  }
  for (let sign = 1; sign <= 12; sign++) {
    kid.add(2199 + sign);
    young.add(3199 + sign);
    adult.add(4199 + sign);
  }
  for (const group of V9_RARE_ADULT) for (const id of group) adult.add(id);
  adult.delete(4017);
  return {
    kid: [...kid].sort((a, b) => a - b),
    young: [...young].sort((a, b) => a - b),
    adult: [...adult].sort((a, b) => a - b),
    fallback: [4017],
  };
}

function applyRaw(page, changes) {
  if (!changes || !Object.keys(changes).length) return new Uint8Array(page);
  return patchAdvancedSettingsPage(page, 'gen3', changes, V9_CONFIG);
}

function edit(key, text) {
  return { key, text };
}

function planSign(page, targetSign) {
  const body = U16(page, 0x118);
  const locked = body >= 4200 && body <= 4211;
  if (locked) {
    if (v9EffectiveSign(page) !== targetSign) {
      return {
        possible: false,
        reason: `当前身体 #${body} 是成年星座形态，游戏会用身体固定星座血统；不能在不更换身体的情况下改为 ${targetSign || '无血统'}。`,
        changes: {}, edits: [],
      };
    }
    return { possible: true, changes: {}, edits: [] };
  }
  if (page[0xFC4] === targetSign) return { possible: true, changes: {}, edits: [] };
  return {
    possible: true,
    changes: { sign: targetSign },
    edits: [edit('sign', `星座血统 ${page[0xFC4]} → ${targetSign}`)],
  };
}

function planRegion(page, region) {
  const current = v9GrowthRegion(page);
  if (current === region) return { changes: {}, edits: [] };
  return {
    changes: { field: region },
    edits: [edit('region', `当前区域 ${V9_REGION_NAMES[current] || current} → ${V9_REGION_NAMES[region]}`)],
  };
}

function planTimer(page, mode) {
  const signed = U32(page, 0x15C) | 0;
  const reached = signed >= V9_GROWTH_TIMER_THRESHOLD;
  if (mode === 'below' && reached) {
    return {
      changes: { growthTimer: V9_GROWTH_TIMER_THRESHOLD - 1 },
      edits: [edit('timer', `成长计时器 ${signed} → ${V9_GROWTH_TIMER_THRESHOLD - 1}（低于阈值）`)],
    };
  }
  if (mode === 'reached' && !reached) {
    return {
      changes: { growthTimer: V9_GROWTH_TIMER_THRESHOLD },
      edits: [edit('timer', `成长计时器 ${signed} → ${V9_GROWTH_TIMER_THRESHOLD}（达到 4017 阈值）`)],
    };
  }
  return { changes: {}, edits: [] };
}

function planCare(page, grade) {
  const info = v9CareGrade(page);
  if (info.grade === grade) return { changes: {}, edits: [] };
  const changes = {};
  const edits = [];
  if (grade === 0) {
    if (page[0x147] !== 0) {
      changes.growthMistakes = 0;
      edits.push(edit('growthMistakes', `成长判定失误计数 ${page[0x147]} → 0`));
    }
    if (page[0x14E] < 5) {
      changes.meals = 5;
      edits.push(edit('meals', `进餐计数 ${page[0x14E]} → 5`));
    }
    if (page[0x14F] < 5) {
      changes.happinessCount = 5;
      edits.push(edit('happinessCount', `照顾计数 ${page[0x14F]} → 5`));
    }
  } else {
    const value = grade === 1 ? 1 : grade === 2 ? 2 : 6;
    if (page[0x147] !== value) {
      changes.growthMistakes = value;
      edits.push(edit('growthMistakes', `成长判定失误计数 ${page[0x147]} → ${value}`));
    }
  }
  return { changes, edits };
}

function categoryOf(food, group) {
  const index = group.indexOf(food);
  return index >= 0 ? index : 3;
}

/**
 * Find a small change to the recent-food window that makes the firmware's
 * diet helper return targetDiet.  Only q+0x142..q+0x146 are touched.
 */
function planDiet(page, targetDiet) {
  const current = v9Diet(page);
  if (current.diet === targetDiet) return { changes: {}, edits: [] };
  const group = current.foodGroup;
  if (targetDiet === 3) {
    return {
      changes: { foodCount: 0 },
      edits: [edit('diet', `最近饮食计数 ${page[0x142]} → 0（使用并列/无记录分支）`)],
    };
  }
  const effective = Math.min(4, page[0x142]);
  const currentFoods = current.history.slice(0, effective);
  const outsider = Array.from({ length: 18 }, (_, id) => id).find((id) => !group.includes(id));
  const newFoodFor = (category, index) => {
    if (category < 3) return group[category];
    const food = currentFoods[index];
    return Number.isInteger(food) && food >= 0 && food <= 17 && !group.includes(food) ? food : outsider;
  };
  let best = null;
  for (let length = 1; length <= 4; length++) {
    const totalPatterns = 4 ** length;
    for (let code = 0; code < totalPatterns; code++) {
      let value = code;
      const pattern = [];
      for (let i = 0; i < length; i++) {
        pattern.push(value % 4);
        value = Math.floor(value / 4);
      }
      const counts = [0, 0, 0];
      for (const category of pattern) if (category < 3) counts[category]++;
      let leader = 3;
      const maximum = Math.max(...counts);
      const leaders = counts.map((count, slot) => ({ count, slot })).filter((entry) => entry.count === maximum);
      if (maximum > 0 && leaders.length === 1) leader = leaders[0].slot;
      if (leader !== targetDiet) continue;
      const foods = pattern.map((category, index) => newFoodFor(category, index));
      let changedCells = 0;
      for (let i = 0; i < length; i++) {
        if (i >= effective || currentFoods[i] !== foods[i]) changedCells++;
      }
      const countChange = effective !== length ? 1 : 0;
      const cost = countChange + changedCells;
      if (!best || cost < best.cost ||
          (cost === best.cost && changedCells < best.changedCells) ||
          (cost === best.cost && changedCells === best.changedCells &&
            Math.abs(length - effective) < Math.abs(best.length - effective)) ||
          (cost === best.cost && changedCells === best.changedCells &&
            Math.abs(length - effective) === Math.abs(best.length - effective) && length < best.length)) {
        best = { cost, changedCells, length, foods };
      }
    }
  }
  if (!best) throw new Error('无法找到达到目标饮食分支的记录组合');
  const changes = {};
  const notes = [];
  if (effective !== best.length) {
    changes.foodCount = best.length;
    notes.push(edit('foodCount', `最近饮食计数 ${effective} → ${best.length}`));
  }
  let changedCells = 0;
  for (let i = 0; i < best.length; i++) {
    if (i >= effective || currentFoods[i] !== best.foods[i]) changedCells++;
  }
  if (changedCells > 0) {
    changes.foodHistory = best.foods;
    notes.push(edit('diet', `最近饮食记录 [${currentFoods.join(', ') || '无'}] → [${best.foods.join(', ')}]（饮食分支 ${current.diet} → ${targetDiet}）`));
  }
  if (!notes.length) {
    notes.push(edit('diet', `饮食分支 ${current.diet} → ${targetDiet}`));
  }
  return { changes, edits: notes };
}

function cellsEntries(beforeIds, afterIds) {
  const before = new Map();
  const after = new Map();
  for (const id of beforeIds) before.set(id, (before.get(id) || 0) + 1);
  for (const id of afterIds) after.set(id, (after.get(id) || 0) + 1);
  const entries = [];
  for (let id = 0; id <= 10; id++) {
    const was = before.get(id) || 0;
    const now = after.get(id) || 0;
    if (was !== now) entries.push([id, now]);
  }
  return entries;
}

/**
 * Plan a DNA change so the next majority helper produces the desired result.
 * spec: { type: 'any' } | { type: 'exact', slot } | { type: 'none' }.
 * The page must already have the six-field marker (the caller normalises a
 * pending marker first for stage 2).
 */
function planDna(page, spec) {
  if (page[0xF0F] !== 0x5A) return null;
  const count = page[0x135];
  if (count > MAX_CELLS) return null;
  const info = v9DnaMajority(page);
  const fields = info.fields;
  const beforeIds = Array.from({ length: count }, (_, index) => page[0x136 + index]);
  const ids = beforeIds.slice();
  const slotCount = (slot) => ids.reduce((n, id) => n + (id === fields[slot] ? 1 : 0), 0);
  const beforeSlots = [0, 1, 2].map(slotCount);
  const majority = beforeSlots[2] >= 4 ? 2 : beforeSlots[1] >= 4 ? 1 : beforeSlots[0] >= 4 ? 0 : 3;
  let targetSlot = null;
  if (spec.type === 'exact') {
    targetSlot = spec.slot;
  } else if (spec.type === 'any') {
    if (majority !== 3) return { changes: {}, edits: [] };
    let best = 0;
    for (let slot = 1; slot < 3; slot++) if (beforeSlots[slot] > beforeSlots[best]) best = slot;
    targetSlot = best;
  } else if (spec.type !== 'none') {
    return null;
  }
  if (spec.type === 'none') {
    const outsider = Array.from({ length: 11 }, (_, id) => id).find((id) => !fields.includes(id));
    for (let slot = 0; slot < 3; slot++) {
      while (slotCount(slot) > 3) {
        const index = ids.lastIndexOf(fields[slot]);
        ids[index] = outsider;
      }
    }
  } else {
    for (let slot = 2; slot > targetSlot; slot--) {
      while (slotCount(slot) > 3) {
        const index = ids.lastIndexOf(fields[slot]);
        ids[index] = fields[targetSlot];
      }
    }
    while (slotCount(targetSlot) < 4) {
      if (ids.length < MAX_CELLS) {
        ids.push(fields[targetSlot]);
        continue;
      }
      const knownOutside = Array.from({ length: 11 }, (_, id) => id)
        .filter((id) => id !== fields[0] && id !== fields[1] && id !== fields[2]);
      const lower = [0, 1, 2].filter((slot) => slot < targetSlot).map((slot) => fields[slot]);
      const higher = [2, 1, 0].filter((slot) => slot > targetSlot).map((slot) => fields[slot]);
      const source = [...knownOutside, ...lower, ...higher].find((id) => ids.includes(id));
      if (source === undefined) return null;
      ids[ids.lastIndexOf(source)] = fields[targetSlot];
    }
  }
  const afterSlots = [0, 1, 2].map(slotCount);
  const entries = cellsEntries(beforeIds, ids);
  const changes = entries.length ? { cells: entries } : {};
  const afterMajority = afterSlots[2] >= 4 ? 2 : afterSlots[1] >= 4 ? 1 : afterSlots[0] >= 4 ? 0 : 3;
  const expectedMajority = spec.type === 'none' ? 3 : spec.type === 'exact' ? spec.slot : targetSlot;
  if (afterMajority !== expectedMajority) return null;
  if (spec.type === 'any' && afterMajority === 3) return null;
  if (!entries.length) return { changes: {}, edits: [] };
  const edits = [edit(
    'dna',
    `区域DNA 生态项计数 [${beforeSlots.join(', ')}] → [${afterSlots.join(', ')}]，总单元 ${beforeIds.length} → ${ids.length}`
      + (spec.type === 'none' ? '（没有任何生态项达到 4 个）' : `（多数项 ${expectedMajority + 1}）`),
  )];
  return { changes, edits };
}

function rareRouteCandidates(page, tables, targetId, stage) {
  if (stage !== 4) return [];
  if (U32(page, 0x17C) === 0 || U32(page, 0x180) === 0) return [];
  const pairs = [];
  for (let group = 0; group < 2; group++) {
    for (let field = 0; field < 3; field++) {
      if (V9_RARE_ADULT[group][field] === targetId) pairs.push({ group, field });
    }
  }
  const results = [];
  for (const pair of pairs) {
    try {
      const region = pair.group ? 3 + pair.field : pair.field;
      const regionPlan = planRegion(page, region);
      const afterRegion = applyRaw(page, regionPlan.changes);
      const currentDiet = v9Diet(afterRegion).diet;
      const desiredDiet = currentDiet !== 3 ? currentDiet : 0;
      const dietPlan = planDiet(afterRegion, desiredDiet);
      const changes = { ...regionPlan.changes, ...dietPlan.changes };
      const edits = [...regionPlan.edits, ...dietPlan.edits];
      results.push({ changes, edits, meta: { route: 'rare' } });
    } catch (_) {
      // A malformed region cannot be switched; leave this candidate out.
    }
  }
  return results;
}

function outcomeWithRare(predicted, finalPage, targetId, stage, options) {
  const normalId = predicted.next ? predicted.next.id : null;
  if (stage !== 4 || !predicted.rare?.potential) {
    return { id: normalId, conditional: false, usedRare: false, rareId: null };
  }
  const rareId = predicted.rare.candidateId;
  const runtime = options.runtimePlanetField;
  if (runtime === null || runtime === undefined) {
    if (normalId !== targetId && rareId !== targetId) return null;
    if (normalId === targetId && rareId === targetId) {
      return { id: targetId, conditional: false, usedRare: false, rareId };
    }
    return {
      id: targetId, conditional: true,
      usedRare: rareId === targetId && normalId !== targetId, rareId,
    };
  }
  if (runtime === predicted.rare.field) {
    if (rareId !== targetId) return null;
    return {
      id: rareId, conditional: false,
      usedRare: rareId !== normalId, rareId,
    };
  }
  if (normalId !== targetId) return null;
  return { id: normalId, conditional: false, usedRare: false, rareId };
}

function finalizeRoute(page, tables, route, options, context) {
  const { targetId, targetKind, targetStage, stage, originalChanges, edits, meta } = route;
  let finalPage;
  try {
    finalPage = applyRaw(page, originalChanges);
  } catch (_) {
    return null;
  }
  const predicted = predictV9Growth(finalPage, tables);
  if (!predicted.supported) return null;
  const outcome = outcomeWithRare(predicted, finalPage, targetId, stage, options);
  if (!outcome) return null;
  if (outcome.id !== targetId) return null;
  if (outcome.usedRare && targetStage !== 5) return null;
  if (!outcome.conditional && !outcome.usedRare &&
      (!predicted.next || predicted.next.stage !== targetStage)) return null;
  const changes = originalChanges;
  const timerEdited = changes.growthTimer !== undefined;
  const normalizeEdited = changes.normalizeDna === true;
  const requiresRareOption = outcome.usedRare && !options.allowRare;
  const requiresTimerOption = timerEdited && !options.allowTimer;
  const requiresNormalizeOption = normalizeEdited && options.normalizePendingDna === false;
  const blockingReasons = [];
  if (outcome.conditional) blockingReasons.push('rare-runtime-unknown');
  if (requiresRareOption) blockingReasons.push('requires-rare-option');
  if (requiresTimerOption) blockingReasons.push('requires-timer-option');
  if (requiresNormalizeOption) blockingReasons.push('requires-dna-normalization');
  const autoApplicable = blockingReasons.length === 0;
  const destructive = targetId === 4017 && stage === 2 && changes.cells !== undefined;
  const warnings = [];
  if (outcome.conditional) {
    warnings.push('运行时星球映射字段无法从存档读取；若它与当前字段一致，成人会被稀有分支覆盖。当前路线结果取决于运行时条件。');
  }
  if (outcome.usedRare) {
    warnings.push('这条路线依赖稀有分支覆盖；修改器不会写入两个稀有触发字段。需要明确允许将其计入目标规划。');
  }
  if (timerEdited) {
    warnings.push('将修改成长计时器；它随后仍可能被游戏进程改变，这里不承诺触发时机。');
  }
  if (destructive) {
    warnings.push('为了从幼体走入 4017 分支，需要重新分配区域DNA，使没有任何生态项达到 4 个；这是会影响DNA的编辑。');
  }
  if (normalizeEdited) {
    warnings.push('将按游戏原生规则规范化旧区域DNA标记；旧编号可能按当前区域组整理。');
  }
  const implicitNormalization = page[0xF0F] !== 0x5A && finalPage[0xF0F] === 0x5A &&
    changes.normalizeDna !== true;
  if (implicitNormalization) {
    warnings.push('切换区域时游戏原生流程已经建立旧区域DNA标记，并可能按切换前的区域组整理旧编号。');
  }
  if (changes.field !== undefined) {
    warnings.push('切换区域会按原生规则交换区域生态数据；不会替换当前角色、阶段或图鉴。');
  }
  const activeEdits = edits.filter(Boolean);
  if (implicitNormalization) {
    activeEdits.push(edit(
      'dna-normalization',
      '切换区域时按原生规则建立旧区域DNA标记（按切换前的区域组整理旧编号）',
    ));
  }
  let score = activeEdits.length * 10;
  if (!autoApplicable) score += 1000;
  if (outcome.conditional) score += 200;
  if (outcome.usedRare) score += 80;
  if (timerEdited) score += 60;
  if (destructive) score += 50;
  if (changes.cells) score += 5;
  if (meta.route === 'sign' && targetKind !== 'fallback') score -= 2;
  return {
    targetId,
    targetKind,
    targetStage,
    route: outcome.usedRare ? 'rare' : meta.route,
    region: v9GrowthRegion(finalPage),
    group: finalPage[0xF04],
    field: finalPage[0x1F3],
    sign: predicted.current.sign,
    majority: predicted.current.majority,
    majorityCounts: predicted.current.majorityCounts,
    diet: predicted.current.diet,
    care: predicted.current.care,
    maturity: predicted.current.extraMaturity,
    next: predicted.next,
    outcome,
    changes,
    edits: activeEdits,
    warnings,
    autoApplicable,
    conditionallyApplicable: outcome.conditional,
    destructive,
    satisfied: Object.keys(changes).length === 0,
    usedRare: outcome.usedRare,
    requiresRareOption,
    requiresTimerOption,
    requiresNormalizeOption,
    timerEdited,
    normalizeEdited,
    requiresConfirmation: destructive || timerEdited || outcome.usedRare || outcome.conditional,
    blockingReasons,
    score,
  };
}

/**
 * Plan a route to the next growth target.  `options.allowTimer` and
 * `options.allowRare` default to false.  `runtimePlanetField` is the field
 * (0..2) chosen by the running game, never a save field; pass null when it is
 * unknown.  `normalizePendingDna` defaults to true.
 */
export function planV9GrowthTarget(page, tables, targetId, options = {}) {
  if (!page || page.length !== 4096) throw new Error('V9 target planning needs a 4 KiB settings page');
  if (!tables) return { supported: false, reason: '当前 ROM 的 V9 成长表无法识别。' };
  const opts = {
    allowTimer: options.allowTimer === true,
    allowRare: options.allowRare === true,
    runtimePlanetField: Number.isInteger(options.runtimePlanetField) &&
      options.runtimePlanetField >= 0 && options.runtimePlanetField <= 2
      ? options.runtimePlanetField : null,
    normalizePendingDna: options.normalizePendingDna !== false,
  };
  const prediction = predictV9Growth(page, tables);
  const catalog = growthTargetCatalog(tables);
  const targetKind = targetKindFromCatalog(catalog, targetId);
  const targetStage = targetStageForKind(targetKind);
  const base = {
    supported: true, targetId, targetKind, targetStage,
    currentStage: prediction.supported ? prediction.current.stage : null,
    requiredStages: targetStage ? [targetStage] : [],
    nextStage: targetStage,
    current: prediction.supported ? prediction.current : null,
    options: opts,
    note: '目标规划只修改列出的成长条件字段，不直接替换角色、阶段、身体、眼睛、颜色或图鉴。',
  };
  if (!prediction.supported) {
    return { ...base, status: 'blocked', routes: [], best: null,
      warnings: [prediction.reason || '当前存档的成长阶段无法预测。'] };
  }
  if (targetKind === 'invalid') {
    return { ...base, status: 'invalid', routes: [], best: null,
      warnings: ['目标编号不属于当前 ROM 的 V9 幼年/少年/成人表或 4017 特殊分支。'] };
  }
  const stage = prediction.current.stage;
  const currentRegion = v9GrowthRegion(page);
  if (!regionMeta(currentRegion)) {
    return { ...base, status: 'blocked', routes: [], best: null,
      warnings: ['当前区域结构无法验证，禁止生成区域或成长路线。'] };
  }
  if (stage === targetStage && prediction.current.bodyId === targetId) {
    return { ...base, status: 'already', routes: [], best: null,
      warnings: [`当前角色已经是目标 #${targetId}（阶段 ${targetStage}）。`] };
  }
  if (stage === 5) {
    return { ...base, status: 'terminal', routes: [], best: null,
      warnings: ['当前已经是成年期，V9 没有下一成长阶段；目标规划不会直接替换角色。'] };
  }
  if (targetId === 4017) {
    if (stage !== 2 && stage !== 3) {
      return { ...base, status: 'blocked', routes: [], best: null,
        warnings: ['4017 只能由幼体的 DNA 多数门槛失败或幼年期的成长计时阈值产生，不能从少年期出现。'] };
    }
  } else if (targetKind !== (stage === 2 ? 'kid' : stage === 3 ? 'young' : 'adult')) {
    return { ...base, status: 'wrong-stage', routes: [], best: null,
      warnings: [`目标 #${targetId} 是${STAGE_NAMES[targetStage] || targetStage}形态，当前阶段的一次成长不能到达；规划器只处理下一次成长。`] };
  }
  const routes = [];
  const planWarnings = [];
  const rareActive = U32(page, 0x17C) !== 0 && U32(page, 0x180) !== 0;
  if (targetKind === 'adult' && rareActive) {
    planWarnings.push('当前两个稀有触发字段都非零。修改器不会改写它们；把饮食设为并列/无记录可以避免该分支触发。');
  }
  const push = (changes, edits, meta) => {
    const route = finalizeRoute(page, tables, {
      targetId, targetKind, targetStage, stage,
      originalChanges: changes, edits, meta,
    }, opts, {});
    if (route) routes.push(route);
  };

  const targetSign = targetId === 4017 ? 0 : signIndexForId(targetId);
  const prepareStage2 = (commonChanges, commonEdits) => {
    let pageAfter = applyRaw(page, commonChanges);
    const edits = [...commonEdits];
    let normalization = false;
    if (pageAfter[0xF0F] !== 0x5A) {
      commonChanges.normalizeDna = true;
      normalization = true;
      edits.push(edit('dna-normalization', '建立旧区域DNA的原生初始化标记（按游戏规则整理旧编号，不减少DNA总数）'));
      pageAfter = applyRaw(page, commonChanges);
    }
    return { pageAfter, edits, normalization };
  };
  // If the majority helper will do the normalisation at growth time anyway and
  // the route needs no DNA rewrite, do not write the marker merely for
  // planning.  Remove it from the candidate and let final verification prove
  // that the pending marker still produces the target.
  const pushStage2 = (commonChanges, prepared, dna, meta) => {
    const changes = { ...commonChanges, ...dna.changes };
    let routeEdits = [...prepared.edits, ...dna.edits];
    if (prepared.normalization && !dna.changes.cells) {
      delete changes.normalizeDna;
      routeEdits = routeEdits.filter((entry) => entry.key !== 'dna-normalization');
    }
    push(changes, routeEdits, meta);
  };

  if (stage === 2) {
    if (targetId === 4017) {
      for (let region = 0; region < 11; region++) {
        const regionPlan = planRegion(page, region);
        const commonChanges = { ...regionPlan.changes };
        const edits = [...regionPlan.edits];
        const prepared = prepareStage2(commonChanges, edits);
        const dna = planDna(prepared.pageAfter, { type: 'none' });
        if (!dna) continue;
        pushStage2(commonChanges, prepared, dna, { route: 'fallback' });
      }
    } else if (targetSign > 0) {
      const signPlan = planSign(page, targetSign);
      if (signPlan.possible) {
        for (let region = 0; region < 11; region++) {
          const regionPlan = planRegion(page, region);
          const commonChanges = { ...signPlan.changes, ...regionPlan.changes };
          const edits = [...signPlan.edits, ...regionPlan.edits];
          const prepared = prepareStage2(commonChanges, edits);
          const dna = planDna(prepared.pageAfter, { type: 'any' });
          if (!dna) continue;
          pushStage2(commonChanges, prepared, dna, { route: 'sign', sign: targetSign });
        }
      }
    } else {
      const signPlan = planSign(page, 0);
      if (signPlan.possible) {
        for (let region = 0; region < 11; region++) {
          const info = regionMeta(region);
          let spec;
          let routeName;
          if (info.extra) {
            if (V9_EXTRA_KID[info.extraIndex - 1] !== targetId) continue;
            spec = { type: 'any' };
            routeName = 'extra';
          } else {
            const list = info.group ? V9_KID_G1 : V9_KID_G0;
            const majoritySlot = list.indexOf(targetId);
            if (majoritySlot < 0) continue;
            spec = { type: 'exact', slot: majoritySlot };
            routeName = 'base';
          }
          const regionPlan = planRegion(page, region);
          const commonChanges = { ...signPlan.changes, ...regionPlan.changes };
          const edits = [...signPlan.edits, ...regionPlan.edits];
          const prepared = prepareStage2(commonChanges, edits);
          const dna = planDna(prepared.pageAfter, spec);
          if (!dna) continue;
          pushStage2(commonChanges, prepared, dna, { route: routeName, sign: 0 });
        }
      }
    }
  } else if (stage === 3) {
    if (targetId === 4017) {
      const timerPlan = planTimer(page, 'reached');
      const edits = [...timerPlan.edits];
      push({ ...timerPlan.changes }, edits, { route: 'fallback' });
    } else {
      const signPlan = planSign(page, targetSign);
      if (signPlan.possible) {
        const timerPlan = planTimer(page, 'below');
        const baseChanges = { ...signPlan.changes, ...timerPlan.changes };
        const baseEdits = [...signPlan.edits, ...timerPlan.edits];
        if (targetSign > 0) {
          push({ ...baseChanges }, baseEdits, { route: 'sign', sign: targetSign });
        } else {
          for (let region = 0; region < 11; region++) {
            const info = regionMeta(region);
            for (let diet = 0; diet < 4; diet++) {
              let expected;
              if (info.extra) {
                expected = tables.extra[info.extraIndex - 1].young[diet];
              } else {
                const table = info.group ? tables.youngG1 : tables.youngG0;
                expected = table[info.field * 4 + diet];
              }
              if (expected !== targetId) continue;
              const regionPlan = planRegion(page, region);
              const commonChanges = { ...baseChanges, ...regionPlan.changes };
              const commonEdits = [...baseEdits, ...regionPlan.edits];
              try {
                const pageAfter = applyRaw(page, commonChanges);
                const dietPlan = planDiet(pageAfter, diet);
                push({ ...commonChanges, ...dietPlan.changes },
                  [...commonEdits, ...dietPlan.edits],
                  { route: info.extra ? 'extra' : 'base', diet });
              } catch (_) { /* candidate not representable */ }
            }
          }
        }
      }
    }
  } else if (stage === 4) {
    if (targetSign > 0) {
      const signPlan = planSign(page, targetSign);
      if (signPlan.possible) {
        const currentDiet = v9Diet(page).diet;
        const diets = new Set([currentDiet]);
        if (rareActive && currentDiet !== 3) diets.add(3);
        for (const diet of diets) {
          try {
            const pageAfter = applyRaw(page, signPlan.changes);
            const dietPlan = planDiet(pageAfter, diet);
            push({ ...signPlan.changes, ...dietPlan.changes },
              [...signPlan.edits, ...dietPlan.edits],
              { route: 'sign', sign: targetSign, diet });
          } catch (_) { /* candidate not representable */ }
        }
      }
    } else {
      const signPlan = planSign(page, 0);
      if (signPlan.possible) {
        for (let region = 0; region < 11; region++) {
          const info = regionMeta(region);
          const regionPlan = planRegion(page, region);
          const commonChanges = { ...signPlan.changes, ...regionPlan.changes };
          const commonEdits = [...signPlan.edits, ...regionPlan.edits];
          for (let diet = 0; diet < 4; diet++) {
            for (let care = 0; care < 4; care++) {
              if (info.extra) {
                const entry = tables.extra[info.extraIndex - 1];
                const index = diet * 4 + care;
                const candidates = [];
                const bank = entry.bank;
                const currentMaturity = page[bank + 10];
                if (entry.adult[index] === targetId) {
                  candidates.push({ mature: false, maturity: currentMaturity < 3 ? currentMaturity : 0 });
                }
                if (entry.mature[index] === targetId) {
                  candidates.push({ mature: true, maturity: 3 });
                }
                for (const candidate of candidates) {
                  try {
                    const pageAfter = applyRaw(page, commonChanges);
                    const dietPlan = planDiet(pageAfter, diet);
                    const carePlan = planCare(pageAfter, care);
                    const changes = {
                      ...commonChanges, ...dietPlan.changes, ...carePlan.changes,
                    };
                    const edits = [
                      ...commonEdits, ...dietPlan.edits, ...carePlan.edits,
                    ];
                    const beforeMaturity = pageAfter[bank + 10];
                    if (candidate.maturity !== beforeMaturity) {
                      changes.areaProgress = [[region, pageAfter[bank + 9], candidate.maturity]];
                      edits.push(edit(
                        'maturity',
                        `${V9_REGION_NAMES[region]} 区域成熟度 ${beforeMaturity} → ${candidate.maturity}`,
                      ));
                    }
                    push(changes, edits, {
                      route: candidate.mature ? 'extra-mature' : 'extra',
                      diet, care, maturity: candidate.maturity,
                    });
                  } catch (_) { /* candidate not representable */ }
                }
              } else {
                const table = info.group ? tables.adultG1 : tables.adultG0;
                if (table[info.field * 16 + diet * 4 + care] !== targetId) continue;
                try {
                  const pageAfter = applyRaw(page, commonChanges);
                  const dietPlan = planDiet(pageAfter, diet);
                  const carePlan = planCare(pageAfter, care);
                  push({ ...commonChanges, ...dietPlan.changes, ...carePlan.changes },
                    [...commonEdits, ...dietPlan.edits, ...carePlan.edits],
                    { route: 'base', diet, care });
                } catch (_) { /* candidate not representable */ }
              }
            }
          }
        }
      }
    }
    for (const candidate of rareRouteCandidates(page, tables, targetId, stage)) {
      push(candidate.changes, candidate.edits, candidate.meta);
    }
  }
  const seen = new Set();
  const unique = [];
  for (const route of routes) {
    const key = JSON.stringify(route.changes);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(route);
  }
  unique.sort((a, b) => a.score - b.score || a.edits.length - b.edits.length);
  const best = unique.find((route) => route.autoApplicable) || unique[0] || null;
  let status = 'blocked';
  if (best) status = unique.some((route) => route.autoApplicable) ? 'editable' : 'manual';
  if (!unique.length) {
    if (targetSign > 0 || targetKind !== 'fallback') {
      planWarnings.push('没有找到可应用或可参考的路线；可能由当前身体固定星座、区域/成长结构异常或条件组合不可达导致。');
    }
  }
  return {
    ...base, status, routes: unique, best, warnings: planWarnings,
  };
}
