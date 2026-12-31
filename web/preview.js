// Local-only character, palette and region thumbnails.
//
// Everything is decoded from the user's own ROM inside the simulator worker.
// No game art, save, key or derived image is uploaded, persisted or bundled.
// The provider is installed by app.js and survives for one worker generation.

import { rgb565ToRgb } from './romart.js';

// Game colour IDs 0..15, plus 31 = original palette.  Names follow the game /
// ParaLab's palette labels (the generator's English names differ slightly).
export const COLOR_NAMES = [
  '红色', '粉红色', '洋红色', '紫色', '蓝色', '青色', '绿色', '黄色',
  '橘色', '玫瑰色', '薰衣草紫', '天蓝色', '莱姆绿', '奶油色', '白色', '灰色',
];

let provider = null;
let colorEntriesCache = null;
let regionCache = null;
let viewQueue = [];
let viewScheduled = false;

/** Install a worker-backed provider.  Called for every new worker so caches
 * from a previously loaded ROM (V8/V9 may share a flash identity) are dropped. */
export function setLocalArtProvider(value) {
  for (const item of viewQueue) item.reject(new Error('本地 ROM 已切换或卸载'));
  provider = value || null;
  colorEntriesCache = null;
  regionCache = null;
  viewQueue = [];
  viewScheduled = false;
}

function ensureProvider() {
  if (!provider || typeof provider.characterViews !== 'function') {
    throw new Error('本地 ROM 素材尚未就绪');
  }
}

async function flushViews() {
  viewScheduled = false;
  const batch = viewQueue;
  viewQueue = [];
  if (!batch.length) return;
  try {
    ensureProvider();
    const views = await provider.characterViews(batch.map((item) => item.request));
    if (!Array.isArray(views) || views.length !== batch.length) {
      throw new Error('本地 ROM 预览返回格式不正确');
    }
    batch.forEach((item, index) => item.resolve(views[index]));
  } catch (error) {
    for (const item of batch) item.reject(error);
  }
}

function requestView(request) {
  return new Promise((resolve, reject) => {
    viewQueue.push({ request, resolve, reject });
    if (!viewScheduled) {
      viewScheduled = true;
      queueMicrotask(() => { void flushViews(); });
    }
  });
}

/** Draw any romart view into a canvas, preserving transparency. */
export function paintArtView(canvas, view) {
  if (!canvas || !view) return;
  canvas.width = view.width;
  canvas.height = view.height;
  const context = canvas.getContext('2d');
  context.imageSmoothingEnabled = false;
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (!view.rgba) return;
  const pixels = new Uint8ClampedArray(view.rgba);
  context.putImageData(new ImageData(pixels, view.width, view.height), 0, 0);
}

/**
 * Draw one character view.  Requests made in the same turn (for example a
 * whole Tama File page) are combined into one worker message and one decode
 * pass.  Sign forms automatically use their complete fixed illustration.
 */
export async function renderTama(canvas, bodyId, eyesId, colorValue = 31) {
  if (!canvas) return null;
  const view = await requestView({
    bodyId,
    eyesId: eyesId ?? bodyId,
    color: colorValue,
  });
  paintArtView(canvas, view);
  return view;
}

/** A Tama using its own body, eyes and mouth (Tama File / picker thumbnail). */
export async function renderThumbnail(canvas, id) {
  return renderTama(canvas, id, id, 31);
}

function swatchGradient(colors) {
  if (!colors || !colors.length) {
    return 'conic-gradient(from 45deg, #ff8a80, #ffd180, #ffff8d, #b9f6ca, #80d8ff, #b388ff, #ff8a80)';
  }
  const stops = [];
  for (const index of [2, 3, 4, 5, 7]) {
    const offset = index * 4;
    if (offset + 2 < colors.length) stops.push(`rgb(${colors[offset]}, ${colors[offset + 1]}, ${colors[offset + 2]})`);
  }
  return stops.length ? `linear-gradient(135deg, ${stops.join(', ')})` : 'conic-gradient(from 45deg, #ff8a80, #ffd180, #b9f6ca, #80d8ff, #b388ff, #ff8a80)';
}

/** Color choices with real game palette swatches.  Value 31 is the original
 * palette; 0..15 are the sixteen tint palettes in game order. */
export async function colorEntries() {
  if (colorEntriesCache) return colorEntriesCache;
  ensureProvider();
  const palettes = await provider.colorPalettes();
  if (!Array.isArray(palettes) || palettes.length < 16) {
    throw new Error('本地 ROM 没有可用的调色板');
  }
  const entries = [{
    value: 31,
    name: '原色',
    colors: [],
    style: swatchGradient([]),
  }];
  for (let value = 0; value < 16; value++) {
    const raw = Array.isArray(palettes[value]) ? palettes[value] : Array.from(palettes[value] || []);
    const colors = raw.flatMap((word) => rgb565ToRgb(word));
    entries.push({
      value,
      name: COLOR_NAMES[value],
      colors,
      style: swatchGradient(colors),
    });
  }
  colorEntriesCache = entries;
  return entries;
}

/** The eleven V9 region thumbnails from the ROM's DNA icon table. */
export async function regionThumbnails() {
  if (regionCache) return regionCache;
  ensureProvider();
  if (typeof provider.regionThumbnails !== 'function') {
    throw new Error('本地 ROM 不支持区域缩略图');
  }
  regionCache = await provider.regionThumbnails();
  return regionCache;
}

export function previewAvailable() {
  return !!provider;
}
