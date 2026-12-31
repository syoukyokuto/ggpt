// Strict H717SAV1 container inspection and history diffs.
//
// The header layout and checksum match the H717 firmware restore path:
//   0..8   "H717SAV1"
//   8      flash identity (u32 LE)
//   12     RTC seconds (u32 LE)
//   16     register count (u32 LE, <= 256)
//   20     page count (u32 LE, <= 64)
//   24     exact byte length (u32 LE)
//   28     crc32(bytes[0..28]) ^ crc32(bytes[32..]) (u32 LE)
//   32..   registers (key u32, value u32)
//   then   strictly ascending page index u32 + 4096 bytes

const HEADER = 32;
const PAGE = 4096;
const PAGE_RECORD = PAGE + 4;
const MAX_SAVE_PAGES = 64;
const MAX_REGISTERS = 256;
const MAX_SAVE_BYTES = 1024 * 1024;

let crcTable = null;
function crc32Bytes(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

const u32 = (bytes, offset) => (
  bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)
) >>> 0;
const u16 = (bytes, offset) => bytes[offset] | (bytes[offset + 1] << 8);

function asBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  throw new Error('存档数据不是二进制缓冲区');
}

/**
 * Strictly validate an H717SAV1 save and return its metadata, registers and
 * pages.  Throws on any condition the firmware's own restore path rejects.
 */
export function parseH717Save(input) {
  const bytes = asBytes(input);
  if (bytes.byteLength < HEADER || bytes.byteLength > MAX_SAVE_BYTES) {
    throw new Error('存档数据大小异常（必须在 32 B–1 MiB 之间）');
  }
  if (new TextDecoder().decode(bytes.subarray(0, 8)) !== 'H717SAV1') {
    throw new Error('不是有效的 H717 存档（H717SAV1 标识缺失）');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const identity = view.getUint32(8, true);
  const seconds = view.getUint32(12, true);
  const regCount = view.getUint32(16, true);
  const pageCount = view.getUint32(20, true);
  const length = view.getUint32(24, true);
  const checksum = view.getUint32(28, true);
  if (regCount > MAX_REGISTERS) throw new Error('存档寄存器数量超过 H717 上限');
  if (pageCount > MAX_SAVE_PAGES) throw new Error('存档页数超过 H717 上限（64 页）');
  const needed = HEADER + regCount * 8 + pageCount * PAGE_RECORD;
  if (needed !== bytes.byteLength) throw new Error('存档长度与寄存器/页表结构不符');
  if (length !== bytes.byteLength) throw new Error('存档长度字段与文件不符');
  const calculated = (crc32Bytes(bytes.subarray(0, 28)) ^ crc32Bytes(bytes.subarray(32))) >>> 0;
  if (checksum !== calculated) throw new Error('H717SAV1 外层 CRC32 校验失败');

  const registers = [];
  let cursor = HEADER;
  for (let i = 0; i < regCount; i++) {
    registers.push({ key: view.getUint32(cursor, true), value: view.getUint32(cursor + 4, true) });
    cursor += 8;
  }
  const pages = [];
  const pageByIndex = new Map();
  let previous = -1;
  for (let i = 0; i < pageCount; i++) {
    const pageIndex = view.getUint32(cursor, true);
    if (pageIndex >= 4096) throw new Error('存档页索引超出 4 KiB 页空间');
    if (pageIndex <= previous) throw new Error('存档页索引必须严格递增');
    previous = pageIndex;
    const data = bytes.subarray(cursor + 4, cursor + PAGE_RECORD);
    pages.push({ pageIndex, data });
    pageByIndex.set(pageIndex, data);
    cursor += PAGE_RECORD;
  }
  return {
    bytes, identity, seconds, regCount, pageCount, length, checksum,
    registers, pages, pageByIndex,
  };
}

export function pageBytes(parsed, pageIndex) {
  return parsed?.pageByIndex?.get(pageIndex) || null;
}

export function crc16arc(bytes, start = 0, end = bytes.length) {
  let value = 0;
  for (let i = start; i < end; i++) {
    value ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) {
      value = (value & 1) ? ((value >> 1) ^ 0xA001) : (value >> 1);
    }
  }
  return value & 0xFFFF;
}

export function settingsPageCrcOk(page) {
  if (!page || page.length !== PAGE) return false;
  const checksum = crc16arc(page, 4, PAGE);
  return u16(page, 0) === checksum && u16(page, 2) === ((~checksum) & 0xFFFF);
}

export const SAVE_IDENTITY_PAGE_FAMILIES = Object.freeze({
  classic: Object.freeze([0xEFE, 0xEFF]),
  neon: Object.freeze([0xD86, 0xD87, 0xD88, 0xD89, 0xD8A]),
});

/** Find the CRC-valid settings page the same way the worker does. */
export function findSettingsPageInSave(parsed, family = null) {
  if (!parsed) return null;
  const candidates = family === 'neon'
    ? SAVE_IDENTITY_PAGE_FAMILIES.neon
    : family ? SAVE_IDENTITY_PAGE_FAMILIES.classic
      : [...SAVE_IDENTITY_PAGE_FAMILIES.classic, ...SAVE_IDENTITY_PAGE_FAMILIES.neon];
  const found = [];
  for (const pageIndex of candidates) {
    const page = pageBytes(parsed, pageIndex);
    if (!page || !settingsPageCrcOk(page)) continue;
    found.push({ pageIndex, page, generation: family === 'neon' ? u32(page, 0xAD0) : 0, address: pageIndex * PAGE });
  }
  if (!found.length) return null;
  if (family === 'neon') {
    let best = found[0];
    for (const entry of found.slice(1)) if (entry.generation >= best.generation) best = entry;
    return best;
  }
  // Classic family and the unqualified import scan both use the firmware's
  // first-valid order (SET_A then SET_B).
  return found[0];
}

export function settingsPageLabel(pageIndex) {
  if (pageIndex === 0xEFE) return '设置页 A';
  if (pageIndex === 0xEFF) return '设置页 B';
  if (pageIndex >= 0xD86 && pageIndex <= 0xD8A) return `Neon 设置页 ${pageIndex - 0xD86 + 1}`;
  return `Flash 页 0x${pageIndex.toString(16).toUpperCase()}`;
}

/**
 * Parse and report soft compatibility warnings.  Structural/CRC errors throw
 * unless `{safe:true}`, in which case the caller receives `{valid:false}`.
 */
export function inspectH717Save(input, options = {}) {
  let parsed;
  try {
    parsed = parseH717Save(input);
  } catch (error) {
    if (options.safe) return { valid: false, error: error?.message || String(error), warnings: [] };
    throw error;
  }
  if (Number.isFinite(options.flashIdentity) && parsed.identity !== (options.flashIdentity >>> 0)) {
    const error = new Error('存档的 Flash 校验与当前 ROM 不匹配');
    if (options.safe) return { valid: false, error: error.message, warnings: [] };
    throw error;
  }
  const warnings = [];
  const family = options.family || null;
  const candidates = family === 'neon'
    ? SAVE_IDENTITY_PAGE_FAMILIES.neon
    : family ? SAVE_IDENTITY_PAGE_FAMILIES.classic
      : [...SAVE_IDENTITY_PAGE_FAMILIES.classic, ...SAVE_IDENTITY_PAGE_FAMILIES.neon];
  const presentPages = candidates.filter((index) => parsed.pageByIndex.has(index));
  const invalidPages = presentPages.filter((index) => !settingsPageCrcOk(parsed.pageByIndex.get(index)));
  const settings = findSettingsPageInSave(parsed, family);
  if (!settings) {
    if (presentPages.length) warnings.push('存档包含设置页，但设置页 CRC16 校验无效；游戏可能忽略这份设置。');
    else warnings.push('存档没有写入设置页；游戏将使用 ROM 中的原始设置。修改器无法读取该存档的设置页。');
  } else if (invalidPages.length) {
    const list = invalidPages.map((index) => `0x${index.toString(16).toUpperCase()}`).join('、');
    warnings.push(`设置页 CRC16 校验失败（${list}），但 ${settingsPageLabel(settings.pageIndex)} 可用；游戏会使用可用的设置页，另一份设置页将不会生效。`);
  }
  const features = options.features;
  if (settings && features && typeof features === 'object') {
    const v9Marker = settings.page[0xFC1] === 0xB7;
    if (v9Marker && !features.v9) {
      warnings.push('存档含有 V9 区域扩展标记（0xB7），但当前 ROM 未通过 V9 结构验证；不会迁移这些字段。');
    }
  }
  return {
    valid: true, parsed, settings, warnings,
    summary: {
      identity: parsed.identity,
      seconds: parsed.seconds,
      registers: parsed.regCount,
      pages: parsed.pageCount,
      bytes: parsed.bytes.byteLength,
      settingsPage: settings ? settings.pageIndex : null,
    },
  };
}

/**
 * Compare two H717SAV1 snapshots for the safety-center change details.
 * This is intentionally a container/byte-level diff; user-facing operation
 * labels are supplied by the caller.
 */
export function diffH717Saves(beforeInput, afterInput) {
  const before = parseH717Save(beforeInput);
  const after = parseH717Save(afterInput);
  const registerMap = (parsed) => new Map(parsed.registers.map((entry) => [entry.key, entry.value]));
  const rb = registerMap(before);
  const ra = registerMap(after);
  const registerChanges = [];
  for (const key of new Set([...rb.keys(), ...ra.keys()])) {
    const oldValue = rb.get(key);
    const newValue = ra.get(key);
    if (oldValue !== newValue) registerChanges.push({ key, before: oldValue ?? null, after: newValue ?? null });
  }
  const pageChanges = [];
  const allPages = [...new Set([...before.pageByIndex.keys(), ...after.pageByIndex.keys()])].sort((a, b) => a - b);
  let totalChangedBytes = 0;
  for (const pageIndex of allPages) {
    const a = before.pageByIndex.get(pageIndex);
    const b = after.pageByIndex.get(pageIndex);
    if (!a || !b) {
      pageChanges.push({
        pageIndex, status: a ? 'removed' : 'added', changedBytes: PAGE, label: settingsPageLabel(pageIndex),
      });
      totalChangedBytes += PAGE;
      continue;
    }
    let changed = 0;
    for (let i = 0; i < PAGE; i++) if (a[i] !== b[i]) changed++;
    if (changed) {
      pageChanges.push({ pageIndex, status: 'changed', changedBytes: changed, label: settingsPageLabel(pageIndex) });
      totalChangedBytes += changed;
    }
  }
  const headerChanges = [];
  if (before.identity !== after.identity) headerChanges.push({ field: 'flashIdentity', before: before.identity, after: after.identity });
  if (before.seconds !== after.seconds) headerChanges.push({ field: 'seconds', before: before.seconds, after: after.seconds });
  if (before.bytes.byteLength !== after.bytes.byteLength) {
    headerChanges.push({ field: 'bytes', before: before.bytes.byteLength, after: after.bytes.byteLength });
  }
  return {
    same: !pageChanges.length && !registerChanges.length && !headerChanges.length &&
      before.bytes.byteLength === after.bytes.byteLength,
    pageChanges,
    registerChanges,
    headerChanges,
    totalChangedBytes,
  };
}

export function copySaveBuffer(input) {
  const bytes = asBytes(input);
  return bytes.slice().buffer;
}
