// Self-contained ROM art reader for the Tamagotchi Paradise asset archive.
//
// This module is deliberately pure JavaScript: no DOM, no network, no storage
// and no embedded game bytes.  The caller supplies a 16 MiB *flash* image (the
// H717 file with its 0x1d040-byte header removed), e.g. in a browser worker:
//
//   const flash = new Uint8Array(buffer);          // exactly 0x1000000 bytes
//   const art = openRomArt(flash);
//   const view = art.characterView(1001, 1001, 31);
//   // view.rgba is a Uint8ClampedArray(width * height * 4), ready for ImageData
//
// The standalone helpers (decodeSpriteCell(flash, ...), characterView(flash,
// ...), ...) reuse a parsed context for the same flash object through a
// WeakMap.  All offsets below are documentation of the on-flash structures;
// nothing is copied out of the ROM except the small arrays returned by calls.
//
// ---------------------------------------------------------------------------
// Flash layout used here
// ---------------------------------------------------------------------------
// 0x111000  ARC2 root.  Header: "ARC2", checksum, byte length, file count.
//           File 0 is the table file (0x111040 .. start of sprite pack).
// 0x111040  23 little-endian u32 values.  Value i is a u16 offset from this
//           address: T[i] = 0x111040 + 2 * u32(0x111040 + 4*i).
//           V9 tables move, so every table pointer is resolved through T[];
//           no historical absolute table address is used.
// T[11]     Character table: 30-byte records (V9: 225, V8: 201).
//           id u16@0, gfx/animation u16@2, name row u16@4, stage u16@6,
//           line u16@8, field u16@14.  Record 0 is the 0xffff sentinel and
//           record 1 is 1000; the following ids are ascending.
// T[15]     Action frame data.  T[16] is an array of u32 offsets in u16 units
//           into T[15]; frame j is T[15] + 2*T[16][j] .. T[15] + 2*T[16][j+1].
//           Frames are 8 bytes plus optional extra u16 fields (10/12 bytes
//           are the common forms): flags u8@0, shape u8@1, x s16@2, y s16@4
//           and the *final* u16 is the sprite id.  The extra middle words are
//           display/rig attributes and are not needed for a static view.
// T[16]     Frame offset table (u16 units, see above).
// T[17]     End of the frame offset table.
// T[18]     Action table, 216-byte rows indexed by gfx.  For a row, u16@4 is
//           the first frame and u16@6 is its frame count.  An ordinary first
//           action has three frames: body, eyes, mouth.  The first frame of a
//           sign action is the complete sign illustration.
// T[19]     End of the action table.
// T[21] == T[22]  Sprite pack.  The first u32 is the byte length of its offset
//           table; spriteCount = first/4 - 1 (the last offset is a sentinel).
//           Sprite i occupies P + u32(P+4*i) .. P + u32(P+4*(i+1)).
//
// Sprite entry (V9 characters use 4bpp, one palette set):
//   +0  u32 data length (informational; V8 has a few inconsistent values, so
//       pack entry bounds, not this word, are authoritative here)
//   +4  u8 flags: 0x80 XOR 0x53 payload, 0x20 byte RLE, 0x40 word RLE,
//       0x04 transparent index enabled, 0x08 LZ4 (not used by V9 art)
//   +5  u8 bpp (1 => 2 colours, 2 => 4bpp/16 colours, 3 => 8bpp)
//   +6  u16 frame/subimage-cell count
//   +8  u8 cell width, +9 u8 cell height
//   +12 u8 grid width, +13 u8 grid height (one subimage = iw*ih cells)
//   +15 u8 palette count, +16 u16 transparent index
//   +18 u16 palette offset, +20 u16 frame-data offset
//   +24 palette (one set = (1 << bpp) RGB565 words; 32 bytes for 4bpp)
//   At pixOffset, compressed sprites have (u32 offset, u32 byte length) pairs
//   for each cell; offsets are relative to pixOffset and the high bit of the
//   offset means "stored uncompressed".  Each byte is XORed with 0x53.  Byte
//   RLE is: control 0 = end, 0x80|n (n=1..127) = n literal bytes, 1..127 = a
//   run of that many copies of the next byte.  Pixels are unpacked LSB-first
//   within each byte, like ParamixCore's sprite decoder.
//
// Native rig: for the first action, frame0 is the body, frame1 the eyes and
// frame2 the mouth.  Relative to the body anchor, EyePos = [eye.x-body.x,
// eye.y-body.y+16] and MouthPos is computed identically.  The +16 matches the
// preview layout, whose eye and mouth images are anchored 16 pixels above
// their cell origin.
//
// The 16 native colour palettes are sixteen consecutive 32-byte records
// (16 RGB565 words each).  Each starts with 0x07e0, 0x000c and has its last
// eight words zero; the first eight words of each record are the eight
// colours used to tint body and mouth palette entries 0..7.

export const FLASH_SIZE = 0x1000000;

const ASSET_BASE = 0x111000;
const ARC2_MAGIC = 0x32435241; // "ARC2" little-endian
const TABLE_DIRECTORY = 0x111040;
const TABLE_COUNT = 23;
const CHARACTER_RECORD_BYTES = 30;
const ACTION_ROW_BYTES = 216;
const CHARACTER_TABLE_INDEX = 11;
const FRAME_DATA_INDEX = 15;
const FRAME_OFFSETS_INDEX = 16;
const FRAME_OFFSETS_END_INDEX = 17;
const ACTION_TABLE_INDEX = 18;
const ACTION_TABLE_END_INDEX = 19;
const SPRITE_PACK_INDEX = 22;
const SPRITE_PACK_MIRROR_INDEX = 21;

const F_TRANSPARENT = 0x04;
const F_RLE_WORD = 0x40;
const F_RLE_BYTE = 0x20;
const F_XOR = 0x80;
const F_LZ4 = 0x08;
const BPP_BITS = Object.freeze({ 0: 1, 1: 2, 2: 4, 3: 8 });

// Defensive limits.  Real V9 character sprites are 64x64 (occasionally 64x32
// or 32x32), one-palette, 4bpp entries, so these are far above real data.
const MAX_SPRITE_COUNT = 65536;
const MAX_CHARACTER_COUNT = 100000;
const MAX_SUBIMAGE_SIDE = 2048;
const MAX_SUBIMAGE_PIXELS = 1 << 20;
const MAX_CELLS_PER_SUBIMAGE = 4096;
const MAX_RLE_OUTPUT = 1 << 20;
const MAX_VIEW_SIDE = 256;
const SPRITE_CELL_CACHE_LIMIT = 512;
const VIEW_MIN_SIDE = 64;

// ---------------------------------------------------------------------------
// Small readers.  All callers bounds-check before using them.
// ---------------------------------------------------------------------------

const u16 = (bytes, offset) => bytes[offset] | (bytes[offset + 1] << 8);
const s16 = (bytes, offset) => {
  const value = bytes[offset] | (bytes[offset + 1] << 8);
  return value & 0x8000 ? value - 0x10000 : value;
};
const u32 = (bytes, offset) => (
  bytes[offset] |
  (bytes[offset + 1] << 8) |
  (bytes[offset + 2] << 16) |
  (bytes[offset + 3] << 24)
) >>> 0;
const hex = (value) => `0x${Number(value).toString(16)}`;

function toBytes(image) {
  if (image instanceof Uint8Array) return image;
  if (ArrayBuffer.isView(image)) {
    return new Uint8Array(image.buffer, image.byteOffset, image.byteLength);
  }
  if (image instanceof ArrayBuffer) return new Uint8Array(image);
  throw new TypeError('romart: flash image must be a Uint8Array, Buffer, DataView or ArrayBuffer');
}

function requireViewKey(image) {
  if (image instanceof ArrayBuffer || ArrayBuffer.isView(image)) return image;
  throw new TypeError('romart: flash image must be a Uint8Array, Buffer, DataView or ArrayBuffer');
}

/** Convert one RGB565 word to [r,g,b] in 0..255.
 *
 * Bits: rrrrrggggggbbbbb.  The scaling is the same integer truncation used by
 * ParamixCore: r*255/31, g*255/63, b*255/31.  Palette functions return raw
 * RGB565 words; render the returned RGBA through this helper if a caller
 * wants plain CSS pixels.
 */
export function rgb565ToRgb(value) {
  const v = value & 0xffff;
  return [
    ((v >> 11) & 31) * 255 / 31 | 0,
    ((v >> 5) & 63) * 255 / 63 | 0,
    (v & 31) * 255 / 31 | 0,
  ];
}

// ---------------------------------------------------------------------------
// Sign forms
// ---------------------------------------------------------------------------

const SIGN_FORMS = new Map();
for (let sign = 0; sign < 12; sign++) {
  SIGN_FORMS.set(2200 + sign, Object.freeze({ sign, age: 'kid', stage: 3, base: 2200 }));
  SIGN_FORMS.set(3200 + sign, Object.freeze({ sign, age: 'young', stage: 4, base: 3200 }));
  SIGN_FORMS.set(4200 + sign, Object.freeze({ sign, age: 'adult', stage: 5, base: 4200 }));
}

/** Sign-form description for the V9 ids, or null for an ordinary character.
 * The object is {sign: 0..11, age: 'kid'|'young'|'adult', stage: 3|4|5,
 * base: 2200|3200|4200}.  The data (gfx and sprite id) still comes from the
 * character/action tables; only the id ranges classify the form. */
export function signFormOf(id) {
  if (!Number.isInteger(id)) return null;
  return SIGN_FORMS.get(id) || null;
}

function toCharacterId(value) {
  if (typeof value === 'number') return Number.isInteger(value) ? value : NaN;
  if (typeof value === 'string' && /^[0-9]+$/.test(value)) {
    const id = Number(value);
    return Number.isSafeInteger(id) ? id : NaN;
  }
  return NaN;
}

// ---------------------------------------------------------------------------
// Native colour palette table
// ---------------------------------------------------------------------------

// Scan for 16 consecutive records of 16 RGB565 words:
//   [0x07e0, 0x000c, six colours, eight zero words]
// The table is found at 0x2f7ac4 in V9 and 0x2f591c in V8, but those addresses
// are never used: the structural signature is specific enough to locate the
// table in any edition that keeps the format.  Requiring at least eight
// distinct records avoids matching an accidental run of flat palette data.
function scanColorPaletteTable(bytes) {
  const recordBytes = 32;
  const span = recordBytes * 16;
  const last = bytes.length - span;
  for (let offset = 0; offset <= last; offset += 2) {
    if (bytes[offset] !== 0xe0 || bytes[offset + 1] !== 0x07 ||
        bytes[offset + 2] !== 0x0c || bytes[offset + 3] !== 0x00) continue;
    let good = true;
    const distinct = new Set();
    for (let record = 0; record < 16 && good; record++) {
      const base = offset + record * recordBytes;
      if (u16(bytes, base) !== 0x07e0 || u16(bytes, base + 2) !== 0x000c) {
        good = false;
        break;
      }
      for (let word = 8; word < 16; word++) {
        if (u16(bytes, base + word * 2) !== 0) {
          good = false;
          break;
        }
      }
      if (!good) break;
      let nonZero = false;
      let key = '';
      for (let word = 0; word < 8; word++) {
        const color = u16(bytes, base + word * 2);
        if (word >= 2 && color !== 0) nonZero = true;
        key += `${color},`;
      }
      if (!nonZero) {
        good = false;
        break;
      }
      distinct.add(key);
    }
    if (!good || distinct.size < 8) continue;
    const palettes = [];
    for (let record = 0; record < 16; record++) {
      const base = offset + record * recordBytes;
      const palette = new Array(8);
      for (let word = 0; word < 8; word++) palette[word] = u16(bytes, base + word * 2);
      palettes.push(palette);
    }
    return { offset, palettes };
  }
  return null;
}

const paletteTableCache = new WeakMap();

function cachedPaletteTable(image) {
  const key = requireViewKey(image);
  let table = paletteTableCache.get(key);
  if (table === undefined) {
    table = scanColorPaletteTable(toBytes(image));
    paletteTableCache.set(key, table); // null is cached too; treat flash as immutable
  }
  return table;
}

function clonePalettes(palettes) {
  return palettes.map((palette) => palette.slice());
}

/** Locate the native colour palette table and return
 * {offset, palettes: 16 x 8 raw RGB565 words}.  Returns null when the table is
 * absent.  The result is a fresh copy, so callers may mutate it. */
export function findColorPaletteTable(flashImage) {
  const table = cachedPaletteTable(flashImage);
  if (!table) return null;
  return { offset: table.offset, palettes: clonePalettes(table.palettes) };
}

/** The 16 native tint palettes as raw RGB565 words: 16 arrays of 8 colours.
 * V9 stores them at flash 0x2f7ac4 and V8 at 0x2f591c, but the table is found
 * by structure, not by those addresses.  Throws if it cannot be located. */
export function romColorPalettes(flashImage) {
  const table = cachedPaletteTable(flashImage);
  if (!table) throw new Error('romart: native colour palette table not found');
  return clonePalettes(table.palettes);
}

// ---------------------------------------------------------------------------
// ARC2 / table directory / characters / animation tables / sprite pack
// ---------------------------------------------------------------------------

function readArc2AndTables(bytes) {
  if (bytes.byteLength !== FLASH_SIZE) {
    throw new Error(
      `romart: expected a ${FLASH_SIZE}-byte (16 MiB) flash image, got ${bytes.byteLength}; ` +
      'strip the 0x1d040-byte H717 file header first',
    );
  }
  if (u32(bytes, ASSET_BASE) !== ARC2_MAGIC) {
    throw new Error(`romart: no ARC2 archive at ${hex(ASSET_BASE)} (is this a flash image?)`);
  }
  const archiveLength = u32(bytes, ASSET_BASE + 8);
  const fileCount = u32(bytes, ASSET_BASE + 12);
  const archiveBytes = 16 + archiveLength;
  if (fileCount < 1 || fileCount > 4096 ||
      archiveLength > bytes.length - ASSET_BASE - 16 ||
      fileCount > Math.floor(archiveLength / 16)) {
    throw new Error('romart: invalid ARC2 directory bounds');
  }
  let totalUncompressed = 0;
  for (let i = 0; i < fileCount; i++) {
    const entry = ASSET_BASE + 16 + 16 * i;
    const offset = u32(bytes, entry + 4);
    const compressed = u32(bytes, entry + 8);
    const uncompressed = u32(bytes, entry + 12);
    totalUncompressed += uncompressed;
    if (offset < 16 + 16 * fileCount ||
        offset + Math.max(compressed, uncompressed) > archiveBytes) {
      throw new Error(`romart: ARC2 file ${i} is outside the archive`);
    }
  }
  if (totalUncompressed > archiveLength - 16 * fileCount) {
    throw new Error('romart: ARC2 file sizes exceed its directory');
  }

  const file0Offset = u32(bytes, ASSET_BASE + 16 + 4);
  const file0Length = u32(bytes, ASSET_BASE + 16 + 12);
  if (file0Offset !== TABLE_DIRECTORY - ASSET_BASE) {
    throw new Error(`romart: ARC2 file 0 does not start at ${hex(TABLE_DIRECTORY)}`);
  }
  if (file0Length < TABLE_COUNT * 4 || file0Offset + file0Length > archiveBytes) {
    throw new Error('romart: table file is too small or outside ARC2');
  }
  const file0End = ASSET_BASE + file0Offset + file0Length;

  const tables = new Array(TABLE_COUNT);
  for (let i = 0; i < TABLE_COUNT; i++) {
    const units = u32(bytes, TABLE_DIRECTORY + 4 * i);
    const address = TABLE_DIRECTORY + 2 * units;
    if (!Number.isSafeInteger(address) || address < TABLE_DIRECTORY || address > bytes.length) {
      throw new Error(`romart: table pointer T[${i}] is outside the flash image`);
    }
    tables[i] = address;
  }
  for (let i = 1; i < TABLE_COUNT; i++) {
    if (tables[i] < tables[i - 1]) {
      throw new Error(`romart: table pointer T[${i}] moves backwards`);
    }
  }
  for (let i = 0; i <= 20; i++) {
    if (tables[i] > file0End) {
      throw new Error(`romart: table T[${i}] lies outside ARC2 file 0`);
    }
  }
  if (tables[SPRITE_PACK_MIRROR_INDEX] !== tables[SPRITE_PACK_INDEX]) {
    throw new Error('romart: sprite pack pointers T[21] and T[22] differ');
  }
  if (tables[SPRITE_PACK_INDEX] < file0End || tables[SPRITE_PACK_INDEX] + 4 > bytes.length) {
    throw new Error('romart: sprite pack pointer is outside the flash image');
  }
  return { tables, file0End };
}

function readCharacterTable(bytes, tables) {
  const start = tables[CHARACTER_TABLE_INDEX];
  const end = tables[CHARACTER_TABLE_INDEX + 1];
  if (!(start >= TABLE_DIRECTORY && end > start && end <= bytes.length)) {
    throw new Error('romart: character table bounds are invalid');
  }
  let position = start;
  if (!(u16(bytes, position) === 0xffff && u16(bytes, position + 30) === 1000)) {
    // Older format variants may keep a small header before the records; find
    // the 0xffff/1000 pair in a bounded prefix (never scan the whole ROM).
    let found = -1;
    const searchEnd = Math.min(end, bytes.length);
    for (let p = start; p + 60 <= searchEnd && p < start + 65536; p += 2) {
      if (u16(bytes, p) === 0xffff && u16(bytes, p + 30) === 1000) {
        found = p;
        break;
      }
    }
    if (found < 0) throw new Error('romart: character table not recognised');
    position = found;
  }
  const spanEnd = Math.min(end, bytes.length);
  const maxCount = Math.min(MAX_CHARACTER_COUNT, Math.floor((spanEnd - position) / 30));
  if (maxCount < 2) throw new Error('romart: character table has fewer than two records');

  const validCount = (count) => {
    if (count < 2 || count > maxCount) return false;
    if (u16(bytes, position) !== 0xffff || u16(bytes, position + 30) !== 1000) return false;
    let previous = 1000;
    for (let i = 2; i < count; i++) {
      const id = u16(bytes, position + i * 30);
      if (id <= previous) return false;
      previous = id;
    }
    return true;
  };

  // The normal case: T[12] is the next table, so the span is an exact number
  // of 30-byte records.  If an edition leaves padding after the records, walk
  // forward until the ascending-id sequence stops.
  let count = maxCount;
  if (!validCount(count)) {
    let previous = 1000;
    count = 2;
    while (count < maxCount) {
      const id = u16(bytes, position + count * 30);
      if (id <= previous) break;
      previous = id;
      count++;
    }
    if (!validCount(count)) throw new Error('romart: character records are not in ascending id order');
  }

  const records = [];
  for (let i = 0; i < count; i++) {
    const offset = position + i * 30;
    const id = u16(bytes, offset);
    records.push({
      index: i,
      offset,
      id,
      gfx: u16(bytes, offset + 2),
      nameRow: u16(bytes, offset + 4),
      stage: u16(bytes, offset + 6),
      line: u16(bytes, offset + 8),
      field: u16(bytes, offset + 14),
      sign: signFormOf(id),
    });
  }
  const characterById = new Map();
  for (const record of records) {
    if (record.id !== 0xffff) characterById.set(record.id, record); // ascending ids are unique
  }
  return { start: position, end, count, records, characterById };
}

function readAnimationTables(bytes, tables) {
  const dataStart = tables[FRAME_DATA_INDEX];
  const offsetsStart = tables[FRAME_OFFSETS_INDEX];
  const offsetsEnd = tables[FRAME_OFFSETS_END_INDEX];
  const actionStart = tables[ACTION_TABLE_INDEX];
  const actionEnd = tables[ACTION_TABLE_END_INDEX];
  if (!(dataStart < offsetsStart && offsetsStart < offsetsEnd && offsetsEnd <= actionStart &&
        actionStart < actionEnd && actionEnd <= bytes.length)) {
    throw new Error('romart: animation table bounds are invalid');
  }
  const dataBytes = offsetsStart - dataStart;
  const indexEntries = Math.floor((offsetsEnd - offsetsStart) / 4);
  if (indexEntries < 2) throw new Error('romart: frame offset table is empty');
  const frameCount = indexEntries - 1;
  let previous = 0;
  for (let i = 0; i < indexEntries; i++) {
    const offset = u32(bytes, offsetsStart + 4 * i);
    if (offset < previous || offset > Math.floor(dataBytes / 2)) {
      throw new Error(`romart: frame offset ${i} is invalid`);
    }
    previous = offset;
  }
  const rowCount = Math.floor((actionEnd - actionStart) / ACTION_ROW_BYTES);
  if (rowCount < 1) throw new Error('romart: action table is empty');
  return {
    dataStart, dataBytes, offsetsStart, indexEntries, frameCount,
    actionStart, actionEnd, rowCount,
  };
}

function readSpritePack(bytes, tables) {
  const packStart = tables[SPRITE_PACK_INDEX];
  const first = u32(bytes, packStart);
  if (first < 8 || first % 4 !== 0 || first > bytes.length - packStart) {
    throw new Error('romart: sprite pack offset table is invalid');
  }
  const spriteCount = first / 4 - 1;
  if (!Number.isInteger(spriteCount) || spriteCount < 1 || spriteCount > MAX_SPRITE_COUNT) {
    throw new Error('romart: sprite count is out of range');
  }
  const offsets = new Uint32Array(spriteCount + 1);
  let previous = first;
  for (let i = 0; i <= spriteCount; i++) {
    const offset = u32(bytes, packStart + 4 * i);
    if (offset < first || offset > bytes.length - packStart || offset < previous) {
      throw new Error(`romart: sprite ${i} offset is outside the pack`);
    }
    offsets[i] = offset;
    previous = offset;
  }
  return {
    packStart,
    firstTableBytes: first,
    spriteCount,
    offsets,
    byteLength: offsets[spriteCount],
    packEnd: packStart + offsets[spriteCount],
  };
}

// ---------------------------------------------------------------------------
// RLE and sprite-cell decoding
// ---------------------------------------------------------------------------

function xorBytes(bytes, start, length) {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = bytes[start + i] ^ 0x53;
  return out;
}

function rleDecodeBytes(data, maxOutput) {
  const out = new Uint8Array(maxOutput);
  let input = 0;
  let output = 0;
  let terminated = false;
  while (input < data.length) {
    const control = data[input++];
    if (control === 0) {
      terminated = true;
      break;
    }
    if (control & 0x80) {
      const count = control & 0x7f; // literal count 1..127 (0x80 is a harmless no-op)
      if (input + count > data.length) throw new Error('romart: RLE literal run exceeds its frame');
      if (output + count > maxOutput) throw new Error('romart: RLE output exceeds its bound');
      out.set(data.subarray(input, input + count), output);
      input += count;
      output += count;
    } else {
      if (input >= data.length) throw new Error('romart: RLE run is missing its value byte');
      const value = data[input++];
      if (output + control > maxOutput) throw new Error('romart: RLE output exceeds its bound');
      out.fill(value, output, output + control);
      output += control;
    }
  }
  if (!terminated) throw new Error('romart: RLE stream has no zero terminator');
  return out.subarray(0, output);
}

function rleDecodeWords(data, maxOutput) {
  const out = new Uint8Array(maxOutput);
  let input = 0;
  let output = 0;
  let terminated = false;
  while (input + 4 <= data.length) {
    const control = u32(data, input);
    input += 4;
    if (control === 0) {
      terminated = true;
      break;
    }
    if (control & 0x80000000) {
      const count = (control & 0x0fffffff) * 4;
      if (input + count > data.length) throw new Error('romart: word RLE literal run exceeds its frame');
      if (output + count > maxOutput) throw new Error('romart: word RLE output exceeds its bound');
      out.set(data.subarray(input, input + count), output);
      input += count;
      output += count;
    } else {
      if (input + 4 > data.length) throw new Error('romart: word RLE run is missing its value');
      const count = control * 4;
      if (output + count > maxOutput) throw new Error('romart: word RLE output exceeds its bound');
      const value = data.subarray(input, input + 4);
      for (let i = 0; i < control; i++) {
        out[output++] = value[0];
        out[output++] = value[1];
        out[output++] = value[2];
        out[output++] = value[3];
      }
      input += 4;
    }
  }
  if (!terminated) throw new Error('romart: word RLE stream has no zero terminator');
  return out.subarray(0, output);
}

function unpackFrame(frameBytes, bits, cellWidth, cellHeight, indices,
  subWidth, cellX, cellY) {
  const mask = (1 << bits) - 1;
  const pixelCount = cellWidth * cellHeight;
  for (let k = 0; k < pixelCount; k++) {
    const bit = k * bits;
    const byteIndex = bit >> 3;
    const value = byteIndex < frameBytes.length
      ? (frameBytes[byteIndex] >> (bit & 7)) & mask
      : 0;
    const x = cellX * cellWidth + (k % cellWidth);
    const y = cellY * cellHeight + Math.floor(k / cellWidth);
    indices[y * subWidth + x] = value;
  }
}

// Decode exactly one subimage (`cell`, normally 0).  The enclosing pack entry
// is the hard bound for every header, palette, frame-table and RLE access.
function decodeSpriteCellAt(bytes, pack, spriteIndex, cell) {
  if (!Number.isInteger(spriteIndex) || spriteIndex < 0 || spriteIndex >= pack.spriteCount) {
    throw new RangeError(`romart: sprite index ${spriteIndex} is out of range (0..${pack.spriteCount - 1})`);
  }
  if (!Number.isInteger(cell) || cell < 0) {
    throw new RangeError('romart: sprite cell index must be a non-negative integer');
  }
  const start = pack.packStart + pack.offsets[spriteIndex];
  let end = pack.packStart + pack.offsets[spriteIndex + 1];
  // The three alternate V9 maps each share payloads across seven headers.
  // Only extend the first header within its verified group, excluding padding.
  if ([2284, 2291, 2298].includes(spriteIndex) && end - start === 1048 &&
      spriteIndex + 7 <= pack.spriteCount && u32(bytes, start + 4) === 0x004003a3) {
    const groupEnd = pack.packStart + pack.offsets[spriteIndex + 7];
    const size = u32(bytes, start);
    if (size <= 7 * 1048 || size > groupEnd - start || groupEnd - start - size > 3)
      throw new Error('romart: invalid shared map extent');
    for (let j = 1; j < 7; j++) {
      const header = start + j * 1048;
      if (pack.packStart + pack.offsets[spriteIndex + j] !== header ||
          header + u32(bytes, header) !== start + size)
        throw new Error('romart: inconsistent shared map headers');
    }
    end = start + size;
  }
  const length = end - start;
  if (length < 24) throw new Error(`romart: sprite ${spriteIndex} is shorter than its header`);

  const flags = bytes[start + 4];
  const bpp = bytes[start + 5];
  const frameCount = u16(bytes, start + 6);
  const cellWidth = bytes[start + 8];
  const cellHeight = bytes[start + 9];
  const gridWidth = Math.max(1, bytes[start + 12]);
  const gridHeight = Math.max(1, bytes[start + 13]);
  const transparentWord = u16(bytes, start + 16);
  const paletteOffset = u16(bytes, start + 18);
  const pixelOffset = u16(bytes, start + 20);
  const bits = BPP_BITS[bpp];
  if (!bits) throw new Error(`romart: sprite ${spriteIndex} uses unsupported bpp ${bpp}`);
  if (cellWidth === 0 || cellHeight === 0) {
    throw new Error(`romart: sprite ${spriteIndex} has a zero cell dimension`);
  }
  const colorCount = 1 << bits;
  const cellsPerSubimage = gridWidth * gridHeight;
  if (cellsPerSubimage > MAX_CELLS_PER_SUBIMAGE) {
    throw new Error(`romart: sprite ${spriteIndex} has an unreasonable cell grid`);
  }
  if (frameCount < 1) throw new Error(`romart: sprite ${spriteIndex} has no frames`);
  const subimageCount = Math.floor(frameCount / cellsPerSubimage);
  if (subimageCount < 1) {
    throw new Error(`romart: sprite ${spriteIndex} has no complete subimage`);
  }
  if (cell >= subimageCount) {
    throw new RangeError(`romart: sprite ${spriteIndex} has ${subimageCount} subimage(s); cell ${cell} is out of range`);
  }
  const width = cellWidth * gridWidth;
  const height = cellHeight * gridHeight;
  if (width > MAX_SUBIMAGE_SIDE || height > MAX_SUBIMAGE_SIDE ||
      width * height > MAX_SUBIMAGE_PIXELS) {
    throw new Error(`romart: sprite ${spriteIndex} subimage ${width}x${height} is too large`);
  }
  const paletteBytes = colorCount * 2;
  if (paletteOffset < 24 || paletteOffset + paletteBytes > length) {
    throw new Error(`romart: sprite ${spriteIndex} palette is outside its entry`);
  }
  if (pixelOffset < 24 || pixelOffset > length) {
    throw new Error(`romart: sprite ${spriteIndex} pixel data is outside its entry`);
  }
  const palette565 = new Uint16Array(colorCount);
  for (let i = 0; i < colorCount; i++) {
    palette565[i] = u16(bytes, start + paletteOffset + 2 * i);
  }
  const indices = new Uint8Array(width * height);
  const pixelCount = cellWidth * cellHeight;
  const neededBytes = Math.ceil(pixelCount * bits / 8);
  const firstFrame = cell * cellsPerSubimage;
  const compressed = flags & (F_RLE_BYTE | F_RLE_WORD);
  if (compressed) {
    for (let part = 0; part < cellsPerSubimage; part++) {
      const frame = firstFrame + part;
      const pair = start + pixelOffset + 8 * frame;
      if (pair + 8 > end) throw new Error(`romart: sprite ${spriteIndex} frame ${frame} table is truncated`);
      const offsetWord = u32(bytes, pair);
      const storedLength = u32(bytes, pair + 4);
      const storedUncompressed = (offsetWord & 0x80000000) !== 0;
      const payloadOffset = offsetWord & 0x7fffffff;
      if (payloadOffset > length - pixelOffset ||
          storedLength > length - pixelOffset - payloadOffset) {
        throw new Error(`romart: sprite ${spriteIndex} frame ${frame} is outside its entry`);
      }
      const absolute = start + pixelOffset + payloadOffset;
      let data = flags & F_XOR
        ? xorBytes(bytes, absolute, storedLength)
        : bytes.subarray(absolute, absolute + storedLength);
      if (!storedUncompressed) {
        const cap = Math.min(neededBytes * 4 + 1024, MAX_RLE_OUTPUT);
        data = (flags & F_RLE_WORD) ? rleDecodeWords(data, cap) : rleDecodeBytes(data, cap);
      }
      if (data.length < neededBytes) {
        throw new Error(`romart: sprite ${spriteIndex} frame ${frame} is shorter than ${neededBytes} bytes`);
      }
      unpackFrame(data, bits, cellWidth, cellHeight, indices, width,
        part % gridWidth, Math.floor(part / gridWidth));
    }
  } else {
    if (flags & F_LZ4) {
      throw new Error(`romart: sprite ${spriteIndex} uses LZ4 compression, which this art reader does not support`);
    }
    const frameBytes = neededBytes;
    const rawStart = pixelOffset + firstFrame * frameBytes;
    if (rawStart + cellsPerSubimage * frameBytes > length) {
      throw new Error(`romart: sprite ${spriteIndex} raw frames are outside its entry`);
    }
    for (let part = 0; part < cellsPerSubimage; part++) {
      const absolute = start + rawStart + part * frameBytes;
      const data = flags & F_XOR ? xorBytes(bytes, absolute, frameBytes)
        : bytes.subarray(absolute, absolute + frameBytes);
      unpackFrame(data, bits, cellWidth, cellHeight, indices, width,
        part % gridWidth, Math.floor(part / gridWidth));
    }
  }
  return {
    w: width,
    h: height,
    palette565,
    indices,
    transparentIndex: (flags & F_TRANSPARENT) ? transparentWord : -1,
  };
}

// ---------------------------------------------------------------------------
// Bitmap composition
// ---------------------------------------------------------------------------

// Draw one indexed part.  `tintPalette` replaces indices 0..7 only; entries
// 8..15 stay as stored.  Transparency is an index property, not a palette
// property, so replacing entry 0 never turns the transparent colour opaque.
function drawPart(rgba, canvasWidth, canvasHeight, part, tintPalette, originX, originY) {
  const { w, h, indices, palette565, transparentIndex } = part;
  for (let y = 0; y < h; y++) {
    const targetY = originY + y;
    if (targetY < 0 || targetY >= canvasHeight) continue;
    for (let x = 0; x < w; x++) {
      const targetX = originX + x;
      if (targetX < 0 || targetX >= canvasWidth) continue;
      const index = indices[y * w + x];
      if (index === transparentIndex) continue;
      const word = (tintPalette && index < 8) ? tintPalette[index] : palette565[index];
      if (word === undefined) throw new Error('romart: sprite references a palette entry outside its palette');
      const rgb = rgb565ToRgb(word);
      const out = (targetY * canvasWidth + targetX) * 4;
      rgba[out] = rgb[0];
      rgba[out + 1] = rgb[1];
      rgba[out + 2] = rgb[2];
      rgba[out + 3] = 255;
    }
  }
}

function drawWholePart(part, canvasWidth, canvasHeight, tintPalette = null) {
  const rgba = new Uint8ClampedArray(canvasWidth * canvasHeight * 4);
  drawPart(rgba, canvasWidth, canvasHeight, part, tintPalette, 0, 0);
  return rgba;
}

// ---------------------------------------------------------------------------
// Per-flash parsed context
// ---------------------------------------------------------------------------

const contextCache = new WeakMap();

function buildContext(bytes) {
  const { tables } = readArc2AndTables(bytes);
  const characterTable = readCharacterTable(bytes, tables);
  const characterById = characterTable.characterById;
  const animation = readAnimationTables(bytes, tables);
  const pack = readSpritePack(bytes, tables);
  const cellCache = new Map();
  const rigCache = new Map();
  const signCache = new Map();

  function firstAction(gfx) {
    if (!Number.isInteger(gfx) || gfx < 0 || gfx >= animation.rowCount) {
      throw new RangeError(`romart: gfx ${gfx} is outside the action table`);
    }
    const row = animation.actionStart + ACTION_ROW_BYTES * gfx;
    const start = u16(bytes, row + 4);
    const count = u16(bytes, row + 6);
    if (count < 1 || start >= animation.frameCount || count > animation.frameCount - start) {
      throw new Error(`romart: gfx ${gfx} has an invalid first action (start ${start}, count ${count})`);
    }
    return { gfx, start, count };
  }

  function frameAt(index) {
    if (!Number.isInteger(index) || index < 0 || index >= animation.frameCount) {
      throw new RangeError(`romart: frame ${index} is outside the frame table`);
    }
    const first = u32(bytes, animation.offsetsStart + 4 * index);
    const next = u32(bytes, animation.offsetsStart + 4 * (index + 1));
    const frameStart = animation.dataStart + 2 * first;
    const frameEnd = animation.dataStart + 2 * next;
    if (frameEnd > animation.dataStart + animation.dataBytes ||
        frameEnd - frameStart < 8) {
      throw new Error(`romart: frame ${index} has invalid data bounds`);
    }
    const sprite = u16(bytes, frameEnd - 2);
    if (sprite >= pack.spriteCount) {
      throw new Error(`romart: frame ${index} references sprite ${sprite}, outside the pack`);
    }
    return {
      index,
      flags: bytes[frameStart],
      shape: bytes[frameStart + 1],
      x: s16(bytes, frameStart + 2),
      y: s16(bytes, frameStart + 4),
      sprite,
      byteLength: frameEnd - frameStart,
    };
  }

  function rigForGfx(gfx) {
    if (rigCache.has(gfx)) return rigCache.get(gfx);
    const action = firstAction(gfx);
    if (action.count < 3) {
      throw new Error(`romart: gfx ${gfx} first action has only ${action.count} frame(s); body/eyes/mouth need 3`);
    }
    const frames = [
      frameAt(action.start),
      frameAt(action.start + 1),
      frameAt(action.start + 2),
    ];
    const [body, eyes, mouth] = frames;
    const rig = {
      gfx,
      start: action.start,
      count: action.count,
      frames,
      eyePos: [eyes.x - body.x, eyes.y - body.y + 16],
      mouthPos: [mouth.x - body.x, mouth.y - body.y + 16],
    };
    rigCache.set(gfx, rig);
    return rig;
  }

  function signMainForGfx(gfx) {
    if (signCache.has(gfx)) return signCache.get(gfx);
    const action = firstAction(gfx);
    const frame = frameAt(action.start);
    const result = { gfx, start: action.start, count: action.count, frame, main: frame.sprite };
    signCache.set(gfx, result);
    return result;
  }

  function decodeCell(spriteIndex, cell = 0) {
    if (!Number.isInteger(spriteIndex) || spriteIndex < 0 || spriteIndex >= pack.spriteCount) {
      throw new RangeError(`romart: sprite index ${spriteIndex} is out of range (0..${pack.spriteCount - 1})`);
    }
    if (!Number.isInteger(cell) || cell < 0) {
      throw new RangeError('romart: sprite cell index must be a non-negative integer');
    }
    const key = `${spriteIndex}:${cell}`;
    if (cellCache.has(key)) return cellCache.get(key);
    const result = decodeSpriteCellAt(bytes, pack, spriteIndex, cell);
    if (cellCache.size >= SPRITE_CELL_CACHE_LIMIT) {
      // Simple FIFO bound: thumbnails only need recent cells after a full pass.
      cellCache.delete(cellCache.keys().next().value);
    }
    cellCache.set(key, result);
    return result;
  }

  function paletteTable() {
    return cachedPaletteTable(bytes);
  }

  function tintPaletteFor(color) {
    if (!Number.isInteger(color) || color < 0 || color > 15) return null;
    const table = paletteTable();
    if (!table) throw new Error('romart: native colour palette table not found for tinting');
    return table.palettes[color];
  }

  function signView(record, requestedEyesId) {
    const info = signMainForGfx(record.gfx);
    const part = decodeCell(info.main, 0);
    const width = Math.max(VIEW_MIN_SIDE, part.w);
    const height = Math.max(VIEW_MIN_SIDE, part.h);
    if (width > MAX_VIEW_SIDE || height > MAX_VIEW_SIDE) {
      throw new RangeError(`romart: sign view ${width}x${height} exceeds the ${MAX_VIEW_SIDE}px limit`);
    }
    // Signs are complete fixed illustrations: no tinting and no eye overlay.
    const rgba = drawWholePart(part, width, height, null);
    const eyesDiffer = requestedEyesId !== record.id;
    return {
      kind: 'sign',
      width,
      height,
      rgba,
      fixedPalette: true,
      bodyId: record.id,
      requestedEyesId,
      effectiveEyesId: record.id,
      color: 31,
      tint: null,
      paletteApplied: false,
      fallback: eyesDiffer,
      fallbackReason: eyesDiffer ? 'body-is-sign' : null,
      gfx: record.gfx,
      stage: record.stage,
      sign: record.sign ? record.sign.sign : null,
      age: record.sign ? record.sign.age : null,
      sprites: { main: info.main },
      offsets: null,
      drawOffset: [0, 0],
      forcedNative: false,
    };
  }

  function nativeView(record, requestedEyesId, color, forceNative) {
    const rig = rigForGfx(record.gfx);
    const bodyFrame = rig.frames[0];
    const mouthFrame = rig.frames[2];
    let eyeFrame = rig.frames[1];
    let effectiveEyesId = record.id;
    let fallback = false;
    let fallbackReason = null;
    if (requestedEyesId !== record.id) {
      if (signFormOf(requestedEyesId)) {
        fallback = true;
        fallbackReason = 'eyes-is-sign';
      } else {
        const other = characterById.get(requestedEyesId);
        if (!other) {
          fallback = true;
          fallbackReason = 'eyes-missing';
        } else {
          eyeFrame = rigForGfx(other.gfx).frames[1];
          effectiveEyesId = requestedEyesId;
        }
      }
    }
    const bodyPart = decodeCell(bodyFrame.sprite, 0);
    const eyePart = decodeCell(eyeFrame.sprite, 0);
    const mouthPart = decodeCell(mouthFrame.sprite, 0);
    const [eyePos, mouthPos] = [rig.eyePos, rig.mouthPos];
    // This mirrors preview.js: shift the whole composition so no rig anchor is
    // negative, then size the canvas to the largest part plus that shift.
    const drawOffset = [
      Math.max(0, -eyePos[0], -mouthPos[0]),
      Math.max(0, -eyePos[1], -mouthPos[1]),
    ];
    const width = Math.max(bodyPart.w, eyePart.w, mouthPart.w) + drawOffset[0];
    const height = Math.max(bodyPart.h, eyePart.h, mouthPart.h) + drawOffset[1];
    if (width < 1 || height < 1 || width > MAX_VIEW_SIDE || height > MAX_VIEW_SIDE) {
      throw new RangeError(`romart: composed view ${width}x${height} exceeds the ${MAX_VIEW_SIDE}px limit`);
    }
    const tintPalette = tintPaletteFor(color);
    const tint = tintPalette ? color : null;
    const rgba = new Uint8ClampedArray(width * height * 4);
    drawPart(rgba, width, height, bodyPart, tintPalette, drawOffset[0], drawOffset[1]);
    drawPart(rgba, width, height, eyePart, null,
      drawOffset[0] + eyePos[0], drawOffset[1] + eyePos[1]);
    drawPart(rgba, width, height, mouthPart, tintPalette,
      drawOffset[0] + mouthPos[0], drawOffset[1] + mouthPos[1]);
    return {
      kind: 'native',
      width,
      height,
      rgba,
      fixedPalette: false,
      bodyId: record.id,
      requestedEyesId,
      effectiveEyesId,
      color: tint === null ? 31 : tint,
      tint,
      paletteApplied: tint !== null,
      fallback,
      fallbackReason,
      gfx: record.gfx,
      stage: record.stage,
      sign: record.sign ? record.sign.sign : null,
      age: record.sign ? record.sign.age : null,
      sprites: {
        body: bodyFrame.sprite,
        eyes: eyeFrame.sprite,
        mouth: mouthFrame.sprite,
      },
      offsets: { eyePos: eyePos.slice(), mouthPos: mouthPos.slice() },
      drawOffset,
      forcedNative: Boolean(forceNative && record.sign),
    };
  }

  function characterViewImpl(bodyId, eyesId, color, options) {
    const id = toCharacterId(bodyId);
    const record = Number.isFinite(id) ? characterById.get(id) : undefined;
    if (!record) throw new RangeError(`romart: character ${bodyId} is not in this ROM`);
    const requestedEyesRaw = eyesId === undefined || eyesId === null ? id : eyesId;
    const requestedEyes = toCharacterId(requestedEyesRaw);
    // An invalid/missing eyes id is treated like a non-ordinary request and
    // falls back to the body's own eyes; the result records that fact.
    const requestedEyesId = Number.isFinite(requestedEyes) ? requestedEyes : requestedEyesRaw;
    const forceNative = Boolean(options && options.forceNative);
    if (record.sign && !forceNative) {
      return signView(record, requestedEyesId);
    }
    return nativeView(record, requestedEyesId, color, forceNative);
  }

  function spriteIdsForCharacterImpl(characterId) {
    const id = toCharacterId(characterId);
    const record = Number.isFinite(id) ? characterById.get(id) : undefined;
    if (!record) throw new RangeError(`romart: character ${characterId} is not in this ROM`);
    if (record.sign) {
      const main = signMainForGfx(record.gfx);
      return {
        kind: 'sign',
        id: record.id,
        gfx: record.gfx,
        stage: record.stage,
        sign: record.sign.sign,
        age: record.sign.age,
        main: main.main,
        frames: [main.frame],
        actionStart: main.start,
        actionCount: main.count,
      };
    }
    const rig = rigForGfx(record.gfx);
    return {
      kind: 'native',
      id: record.id,
      gfx: record.gfx,
      stage: record.stage,
      sign: null,
      age: null,
      body: rig.frames[0].sprite,
      eyes: rig.frames[1].sprite,
      mouth: rig.frames[2].sprite,
      frames: rig.frames,
      eyePos: rig.eyePos.slice(),
      mouthPos: rig.mouthPos.slice(),
      actionStart: rig.start,
      actionCount: rig.count,
    };
  }

  function spriteIdsForGfxImpl(gfx) {
    const action = firstAction(gfx);
    const take = Math.min(3, action.count);
    const frames = [];
    for (let j = 0; j < take; j++) frames.push(frameAt(action.start + j));
    const [body, eyes, mouth] = frames;
    return {
      gfx,
      actionStart: action.start,
      actionCount: action.count,
      frames,
      spriteIds: frames.map((frame) => frame.sprite),
      body: body ? body.sprite : null,
      eyes: eyes ? eyes.sprite : null,
      mouth: mouth ? mouth.sprite : null,
      eyePos: body && eyes ? [eyes.x - body.x, eyes.y - body.y + 16] : null,
      mouthPos: body && mouth ? [mouth.x - body.x, mouth.y - body.y + 16] : null,
    };
  }

  const art = {
    flash: bytes,
    tables: tables.slice(),
    characterTable: { start: characterTable.start, end: characterTable.end, count: characterTable.count },
    records: characterTable.records,
    // Real records (the 0xffff sentinel is excluded).  This still includes
    // the V9 id 9000+ stage-0 helper records, whose gfx rows have no first
    // action; characterView() throws for those 21 records by design.
    characters: characterTable.records.filter((record) => record.id !== 0xffff),
    characterById: characterTable.characterById,
    recordCount: characterTable.count,
    spriteCount: pack.spriteCount,
    spritePack: { offset: pack.packStart, byteLength: pack.byteLength, tableBytes: pack.firstTableBytes },
    frameCount: animation.frameCount,
    actionCount: animation.rowCount,

    hasCharacter(id) {
      const numeric = toCharacterId(id);
      return Number.isFinite(numeric) && characterById.has(numeric);
    },
    character(id) {
      const numeric = toCharacterId(id);
      return Number.isFinite(numeric) ? characterById.get(numeric) || null : null;
    },
    /** Decode one subimage (cell 0 by default) into indexed form. */
    decodeSpriteCell: decodeCell,
    /** Compose a native Tama or return the fixed illustration of a sign form. */
    characterView(bodyId, eyesId = bodyId, color = 31, options = {}) {
      return characterViewImpl(bodyId, eyesId, color, options);
    },
    /** Sprite ids used by a character's first action (or sign main image). */
    spriteIdsForCharacter: spriteIdsForCharacterImpl,
    /** First-action frame records and their body/eyes/mouth sprite ids. */
    spriteIdsForGfx: spriteIdsForGfxImpl,
    /** Copy of the 16 native tint palettes (raw RGB565). */
    colorPalettes() {
      const table = paletteTable();
      if (!table) throw new Error('romart: native colour palette table not found');
      return clonePalettes(table.palettes);
    },
    colorPaletteOffset() {
      const table = paletteTable();
      return table ? table.offset : null;
    },
  };
  return art;
}

function cacheKey(image) {
  return requireViewKey(image);
}

/** Validate a 16 MiB flash image and return an art context.  Parsing checks
 * ARC2 and its directory, resolves all 23 table pointers, checks character,
 * frame, action and sprite-pack bounds, then caches small decodes for this
 * context only.  Nothing is written to storage. */
export function openRomArt(flashImage) {
  const key = cacheKey(flashImage);
  const bytes = toBytes(flashImage);
  const context = buildContext(bytes);
  contextCache.set(key, context);
  return context;
}

function getContext(flashImage) {
  const key = cacheKey(flashImage);
  let context = contextCache.get(key);
  if (!context) {
    context = openRomArt(flashImage);
  }
  return context;
}

/** Decode one subimage of sprite `spriteIndex` (cell 0 = first/primary cell).
 * Returns {w, h, palette565: Uint16Array, indices: Uint8Array,
 * transparentIndex}.  palette565 contains raw RGB565 words (16 for 4bpp);
 * transparentIndex is -1 when the sprite does not enable transparency. */
export function decodeSpriteCell(flashImage, spriteIndex, cell = 0) {
  return getContext(flashImage).decodeSpriteCell(spriteIndex, cell);
}

/** Compose a character at cell 0 of the first action:
 *  - a sign form (ids 2200-2211, 3200-3211, 4200-4211) renders the first
 *    action's main sprite with its own fixed palette and never overlays eyes;
 *  - an ordinary character draws body + eyes + mouth, using the body rig's
 *    eye/mouth offsets, optionally tinting body and mouth entries 0..7 with
 *    native palette `color` (0..15; 31 or any other value leaves it original).
 * `eyesId` may name another ordinary character for its eye sprite.  A sign
 * `eyesId`, or any non-ordinary `eyesId`, falls back to the body's own eyes
 * and reports that through `fallback`/`fallbackReason`.  Passing
 * `{forceNative:true}` as the fifth argument composes a sign id through the
 * ordinary body/eyes/mouth rig (useful for previews and tests). */
export function characterView(flashImage, bodyId, eyesId = bodyId, color = 31, options = {}) {
  return getContext(flashImage).characterView(bodyId, eyesId, color, options);
}

/** First-action sprite ids for a character id, without decoding pixels. */
export function spriteIdsForCharacter(flashImage, characterId) {
  return getContext(flashImage).spriteIdsForCharacter(characterId);
}

/** First-action frame records and body/eyes/mouth ids for a gfx row. */
export function spriteIdsForGfx(flashImage, gfx) {
  return getContext(flashImage).spriteIdsForGfx(gfx);
}
