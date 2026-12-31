// Real V9 character action-pose extraction.
//
// T[18] rows contain two 27-entry action banks.  The "big" bank (entries
// 1..20) holds the full-figure field poses used here.  Each action is a set of
// layer records (body, eyes, mouth and an optional extra) decoded from
// T[15]/T[16]; it is a single pose, not a timed animation.  The firmware
// stores no duration or loop data, so any sequence/cadence is app-defined and
// is labelled as such by the UI.
//
// Semantic names below follow Paramix Studio 1.7.8 BODY_POSE_MAP.  They are
// community-tool labels, not firmware strings.  No ROM bytes or images are
// stored here; everything is decoded from the caller's local flash image.

const ACTION_ROW_BYTES = 216;
const BIG_ACTION_LIMIT = 20;
const BIG_BANK_ENTRY = 1;
const BIG_BANK_BASE_ACTION = 1;
const FRAME_LIMIT = 256;

export const V9_ACTION_LABELS = Object.freeze([
  '', 'idle1', 'idle2', 'walk1', 'happy', 'idle1', 'walk2', 'idle2', 'idle1',
  'happy', 'run1', 'run2', 'attack', 'train1', 'dodge', 'sleep', 'sleep',
  'train2', 'dodge', 'idle1', 'idle2',
]);

export const V9_ACTION_GROUPS = Object.freeze([
  Object.freeze({ key: 'idle', labelKeys: Object.freeze(['idle1', 'idle2']) }),
  Object.freeze({ key: 'walk', labelKeys: Object.freeze(['walk1', 'walk2']) }),
  Object.freeze({ key: 'run', labelKeys: Object.freeze(['run1', 'run2']) }),
  Object.freeze({ key: 'happy', labelKeys: Object.freeze(['happy']) }),
  Object.freeze({ key: 'sleep', labelKeys: Object.freeze(['sleep']) }),
  Object.freeze({ key: 'attack', labelKeys: Object.freeze(['attack']) }),
  Object.freeze({ key: 'train', labelKeys: Object.freeze(['train1', 'train2']) }),
  Object.freeze({ key: 'dodge', labelKeys: Object.freeze(['dodge']) }),
  Object.freeze({ key: 'all', labelKeys: null }),
]);

// Requested by the product but absent from the V9 named action table.
export const V9_MISSING_ACTION_KEYS = Object.freeze([
  'jump', 'cry', 'angry', 'eat', 'sick', 'back', 'blink',
]);

const cache = new WeakMap();
const boundsCache = new WeakMap();
const u16 = (bytes, offset) => bytes[offset] | (bytes[offset + 1] << 8);
const s16 = (bytes, offset) => {
  const value = u16(bytes, offset);
  return value & 0x8000 ? value - 0x10000 : value;
};
const u32 = (bytes, offset) => (
  bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)
) >>> 0;

function contextFor(art) {
  const key = art;
  if (cache.has(key)) return cache.get(key);
  const bytes = art.flash;
  const tables = art.tables;
  if (!bytes || bytes.length !== 0x1000000 || !Array.isArray(tables)) {
    throw new Error('character-actions: invalid art context');
  }
  const frameData = tables[15];
  const frameOffsets = tables[16];
  const actionStart = tables[18];
  const actionEnd = tables[19];
  if (!(frameData < frameOffsets && frameOffsets <= tables[17] &&
        actionStart < actionEnd && actionEnd <= bytes.length)) {
    throw new Error('character-actions: animation table bounds are invalid');
  }
  const poseCache = new Map();
  const infoCache = new Map();

  function parseFrame(index) {
    if (!Number.isInteger(index) || index < 0 || index >= art.frameCount) {
      throw new Error(`character-actions: frame ${index} is outside the table`);
    }
    const start = frameData + 2 * u32(bytes, frameOffsets + 4 * index);
    const end = frameData + 2 * u32(bytes, frameOffsets + 4 * (index + 1));
    if (end - start < 2 || end > frameOffsets) {
      throw new Error(`character-actions: frame ${index} has invalid bounds`);
    }
    const mask = u16(bytes, start);
    if (mask & ~0x07FF) throw new Error(`character-actions: frame ${index} has unsupported layer mask`);
    const layer = { mask, x: 0, y: 0, sub: 0, type: 0, img: -1 };
    let at = start + 2;
    for (let bit = 0; bit <= 10; bit++) {
      if (!(mask & (1 << bit))) continue;
      if (at + 2 > end) throw new Error(`character-actions: frame ${index} is truncated`);
      const value = u16(bytes, at);
      at += 2;
      if (bit === 0) layer.x = s16(bytes, at - 2);
      else if (bit === 1) layer.y = s16(bytes, at - 2);
      else if (bit === 2) layer.sub = value;
      else if (bit === 9) layer.type = value;
      else if (bit === 10) layer.img = value;
    }
    if (at !== end) throw new Error(`character-actions: frame ${index} has trailing data`);
    return layer;
  }

  function poseFor(gfx, action) {
    if (!Number.isInteger(action) || action < BIG_BANK_BASE_ACTION || action > BIG_ACTION_LIMIT) {
      return { ok: false, reason: `动作 ${action} 不在此预览支持的 1–${BIG_ACTION_LIMIT} 范围内`, layers: [] };
    }
    const cacheKey = `${gfx}:${action}`;
    if (poseCache.has(cacheKey)) return poseCache.get(cacheKey);
    let result;
    try {
      if (!Number.isInteger(gfx) || gfx < 0 || gfx >= art.actionCount) {
        throw new Error(`动作表索引 ${gfx} 越界`);
      }
      const row = actionStart + gfx * ACTION_ROW_BYTES;
      if (row + ACTION_ROW_BYTES > actionEnd) throw new Error('动作表行越界');
      // The big-figure bank starts with action 1 at entry 1.  Entries 21..26
      // are padding, and the second 27-entry bank is the small figure.
      const entry = row + 4 * (BIG_BANK_ENTRY + action - BIG_BANK_BASE_ACTION);
      const start = u16(bytes, entry);
      const count = u16(bytes, entry + 2);
      if (start === 0xFFFF || count === 0 || count > 64 ||
          start + count > art.frameCount) {
        throw new Error('动作姿势范围无效');
      }
      const layers = [];
      const omitted = new Set();
      for (let i = 0; i < count; i++) {
        const layer = parseFrame(start + i);
        if (layer.img < 0 || layer.img >= art.spriteCount) {
          // The engine still draws every other valid layer; keep the order of
          // the remaining layers and remember that one was invalid.
          omitted.add(layer.type);
          continue;
        }
        if (!Number.isInteger(layer.sub) || layer.sub < 0) {
          omitted.add(layer.type);
          continue;
        }
        layers.push(layer);
      }
      if (!layers.some((layer) => layer.type === 0)) throw new Error('动作没有身体图层');
      result = { ok: true, layers, omitted: [...omitted], action, label: V9_ACTION_LABELS[action] || `action${action}`, start, count };
    } catch (error) {
      result = { ok: false, reason: error.message || String(error), layers: [], omitted: [], action };
    }
    poseCache.set(cacheKey, result);
    return result;
  }

  function characterInfo(bodyId) {
    const id = Number(bodyId);
    if (!Number.isInteger(id) || !art.characterById.has(id)) {
      return { supported: false, reason: '当前 ROM 没有这个角色编号。', bodyId: id, actions: [], groups: [] };
    }
    if (infoCache.has(id)) return infoCache.get(id);
    const record = art.characterById.get(id);
    const isSign = Boolean(record.sign);
    const signAge = record.sign ? record.sign.age : null;
    if (isSign && signAge !== 'adult') {
      const result = {
        supported: false, bodyId: id, gfx: record.gfx, stage: record.stage,
        kind: 'sign-static-only',
        reason: 'V9 的星座幼年/少年记录只支持静态立绘；它们在 ROM 中的姿势行是重复整图的滑移，不是可用动作层，因此不提供动作播放。',
        actions: [], groups: [], missingRequested: V9_MISSING_ACTION_KEYS,
      };
      infoCache.set(id, result);
      return result;
    }
    const actions = [];
    for (let action = BIG_BANK_BASE_ACTION; action <= BIG_ACTION_LIMIT; action++) {
      const pose = poseFor(record.gfx, action);
      actions.push({
        index: action, label: V9_ACTION_LABELS[action],
        valid: pose.ok, layerCount: pose.ok ? pose.layers.length : 0,
        omittedLayerTypes: pose.omitted,
        reason: pose.ok ? null : pose.reason,
      });
    }
    const valid = actions.filter((action) => action.valid);
    const groups = V9_ACTION_GROUPS.map((group) => ({
      key: group.key,
      actions: valid.filter((action) => group.labelKeys === null || group.labelKeys.includes(action.label))
        .map((action) => action.index),
    }));
    const result = {
      supported: valid.length > 0,
      bodyId: id, gfx: record.gfx, stage: record.stage,
      kind: isSign ? 'sign-adult' : 'ordinary',
      reason: valid.length ? null : '当前角色没有可用的 64×64 主体动作姿势。',
      actions, groups,
      missingRequested: V9_MISSING_ACTION_KEYS,
      labelSource: 'Paramix Studio 1.7.8 BODY_POSE_MAP（社区工具语义名，并非固件字符串）',
      timingNote: 'T[15]/T[16] 给出的是每个姿势的图层；ROM 没有动作时长、循环或状态机数据。播放节奏由本工具定义，不是原版时序。',
      bank: 'big',
    };
    infoCache.set(id, result);
    return result;
  }

  return { bytes, poseFor, characterInfo };
}

/** Metadata: valid big-figure poses, semantic groups and missing requested actions. */
export function characterActionInfo(art, bodyId) {
  return contextFor(art).characterInfo(bodyId);
}

function rgb565ToRgb8(word) {
  return [
    Math.round(((word >> 11) & 31) * 255 / 31),
    Math.round(((word >> 5) & 63) * 255 / 63),
    Math.round((word & 31) * 255 / 31),
  ];
}

function collectDraws(art, pose) {
  const draws = [];
  const omitted = [];
  for (const layer of pose.layers) {
    let part;
    try {
      part = art.decodeSpriteCell(layer.img, layer.sub);
    } catch (_) {
      omitted.push(layer.type);
      continue;
    }
    draws.push({
      part,
      type: layer.type,
      // Layer x/y are picture centres.  Top-left is therefore centre minus
      // half the subimage size.  This generic form covers the ordinary 64x64
      // body (eyes/mouth 64x32 get +16), 32x32 egg body, 8x8 extras with +28,
      // and the rare type-3 underlays without per-sprite special cases.
      x: layer.x - part.w / 2,
      y: layer.y - part.h / 2,
    });
  }
  return { draws, omitted };
}

function figureBounds(art, context, info) {
  let perArt = boundsCache.get(art);
  if (!perArt) {
    perArt = new Map();
    boundsCache.set(art, perArt);
  }
  if (perArt.has(info.gfx)) return perArt.get(info.gfx);
  let bounds = null;
  for (let action = BIG_BANK_BASE_ACTION; action <= BIG_ACTION_LIMIT; action++) {
    const pose = context.poseFor(info.gfx, action);
    if (!pose.ok) continue;
    const collected = collectDraws(art, pose);
    if (!collected.draws.some((draw) => draw.type === 0)) continue;
    for (const draw of collected.draws) {
      if (!bounds) {
        bounds = { minX: draw.x, minY: draw.y, maxX: draw.x + draw.part.w, maxY: draw.y + draw.part.h };
      } else {
        bounds.minX = Math.min(bounds.minX, draw.x);
        bounds.minY = Math.min(bounds.minY, draw.y);
        bounds.maxX = Math.max(bounds.maxX, draw.x + draw.part.w);
        bounds.maxY = Math.max(bounds.maxY, draw.y + draw.part.h);
      }
    }
  }
  perArt.set(info.gfx, bounds);
  return bounds;
}

function paintFrame(draws, bounds, tint) {
  const { width, height, minX, minY } = bounds;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (const draw of draws) {
    const { part, type, x, y } = draw;
    const palette = part.palette565;
    const tintPalette = tint && (type === 0 || type === 15) ? tint : null;
    for (let py = 0; py < part.h; py++) {
      const targetY = y - minY + py;
      if (targetY < 0 || targetY >= height) continue;
      for (let px = 0; px < part.w; px++) {
        const targetX = x - minX + px;
        if (targetX < 0 || targetX >= width) continue;
        const index = part.indices[py * part.w + px];
        if (index === part.transparentIndex) continue;
        const word = (tintPalette && index < 8) ? tintPalette[index] : palette[index];
        if (word === undefined) continue;
        const [r, g, b] = rgb565ToRgb8(word);
        const at = (targetY * width + targetX) * 4;
        rgba[at] = r;
        rgba[at + 1] = g;
        rgba[at + 2] = b;
        rgba[at + 3] = 255;
      }
    }
  }
  return rgba;
}

/**
 * Render one or more real ROM poses with a shared crop so playback keeps
 * relative body movement.  `options.color` 0..15 applies the ordinary-body
 * tint palette to body and mouth layers; sign adult layers stay untinted.
 */
export function characterActionFrames(art, bodyId, requestedActions, options = {}) {
  const info = characterActionInfo(art, bodyId);
  if (!info.supported) return { supported: false, reason: info.reason, frames: [] };
  if (!Array.isArray(requestedActions) || !requestedActions.length || requestedActions.length > 32) {
    return { supported: false, reason: '动作序列为空或过长', frames: [] };
  }
  const context = contextFor(art);
  const poses = [];
  for (const action of requestedActions) {
    const pose = context.poseFor(info.gfx, Number(action));
    if (!pose.ok) return { supported: false, reason: `动作 ${action}：${pose.reason}`, frames: [] };
    if (poses.some((entry) => entry.action === pose.action)) {
      return { supported: false, reason: `动作 ${action} 在序列中重复`, frames: [] };
    }
    poses.push(pose);
  }
  const record = art.characterById.get(info.bodyId);
  let tint = null;
  if (!record.sign && Number.isInteger(options.color) && options.color >= 0 && options.color <= 15) {
    const palettes = art.colorPalettes();
    tint = palettes[options.color] || null;
  }
  // A shared crop over every supported pose of the figure keeps relative body
  // movement stable while switching actions/groups; the requested sequence
  // only decides which frames are returned.
  const bounds = figureBounds(art, context, info);
  if (!bounds) return { supported: false, reason: '当前角色没有可合成的有效姿势', frames: [] };
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  if (width < 1 || height < 1 || width > FRAME_LIMIT || height > FRAME_LIMIT) {
    return { supported: false, reason: '合成后的动作尺寸超出限制', frames: [] };
  }
  const frames = [];
  for (const pose of poses) {
    const collected = collectDraws(art, pose);
    if (!collected.draws.some((draw) => draw.type === 0)) {
      return { supported: false, reason: `动作 ${pose.action} 缺少可绘制的身体图层`, frames: [] };
    }
    frames.push({
      pose,
      draws: collected.draws,
      omitted: [...new Set([...pose.omitted, ...collected.omitted])],
    });
  }
  const common = { width, height, minX: bounds.minX, minY: bounds.minY };
  const output = frames.map(({ pose, draws, omitted }) => ({
    action: pose.action, label: pose.label,
    width, height,
    rgba: paintFrame(draws, common, tint),
    layerCount: pose.layers.length,
    omittedLayerTypes: omitted,
    source: 'rom-action-layers',
  }));
  return {
    supported: true,
    bodyId: info.bodyId, kind: info.kind,
    width, height,
    tintApplied: Boolean(tint),
    frames: output,
    timing: 'app-defined',
    poseSource: 'ROM T[18] big-bank action layers',
    timingNote: info.timingNote,
  };
}
