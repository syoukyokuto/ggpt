// Offline integration checks for web/romart.js against a real ROM dump.
//
//   V9_ROM=/path/to/V9-Lv5.h717rom node tests/romart.mjs
//   V8_ROM=/path/to/V8.h717rom V9_ROM=... node tests/romart.mjs   # optional V8
//
// No ROM, preview PNG or generated image is written to the repository and no
// network request is made.  Without V9_ROM the test skips with exit code 0 so
// public CI does not need private game data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  FLASH_SIZE, openRomArt, decodeSpriteCell, characterView, romColorPalettes,
  findColorPaletteTable, spriteIdsForCharacter, spriteIdsForGfx, signFormOf,
  rgb565ToRgb,
} from '../web/romart.js';

const V9_ROM = process.env.V9_ROM;
if (!V9_ROM) {
  console.log('SKIP: set V9_ROM to a local V9 H717 dump to run the ROM art checks');
  process.exit(0);
}
const V8_ROM = process.env.V8_ROM;
const H717_HEADER = 0x1d040;

// The .h717rom file is a 0x1d040-byte header followed by flash.  The art
// reader takes the flash image exactly as the device sees it.
function loadFlash(path) {
  const rom = fs.readFileSync(path);
  if (rom.length < H717_HEADER) throw new Error(`not an H717 ROM (header missing): ${path}`);
  const flash = new Uint8Array(FLASH_SIZE);
  const body = rom.subarray(H717_HEADER, H717_HEADER + FLASH_SIZE);
  flash.set(body); // zero-pads if a dump is shorter than a whole 16 MiB flash
  return flash;
}

function writeU32(bytes, offset, value) {
  bytes[offset] = value & 255;
  bytes[offset + 1] = (value >>> 8) & 255;
  bytes[offset + 2] = (value >>> 16) & 255;
  bytes[offset + 3] = (value >>> 24) & 255;
}

function opaquePixels(rgba) {
  let count = 0;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 0) count++;
  return count;
}

function differingBytes(a, b) {
  if (a.length !== b.length) return Infinity;
  let count = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) count++;
  return count;
}

function pixelAt(view, x, y) {
  assert.ok(x >= 0 && y >= 0 && x < view.width && y < view.height, 'pixel outside view');
  const o = (y * view.width + x) * 4;
  return Array.from(view.rgba.subarray(o, o + 4));
}

function hashRgba(rgba) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < rgba.length; i++) {
    hash ^= rgba[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return `${hash >>> 0}:${rgba.length}`;
}

function partOpaque(part, x, y) {
  return x >= 0 && y >= 0 && x < part.w && y < part.h &&
    part.indices[y * part.w + x] !== part.transparentIndex;
}

// Find a body pixel with `predicate(index)` that is not covered by the eye or
// mouth layers in a native view (preview draw order is body, eyes, mouth).
function findUncoveredBodyPixel(view, body, eyes, mouth, predicate) {
  const [shiftX, shiftY] = view.drawOffset;
  const [eyeX, eyeY] = view.offsets.eyePos;
  const [mouthX, mouthY] = view.offsets.mouthPos;
  for (let y = 0; y < body.h; y++) {
    for (let x = 0; x < body.w; x++) {
      const index = body.indices[y * body.w + x];
      if (index === body.transparentIndex || !predicate(index)) continue;
      const canvasX = shiftX + x;
      const canvasY = shiftY + y;
      if (canvasX < 0 || canvasY < 0 || canvasX >= view.width || canvasY >= view.height) continue;
      if (partOpaque(eyes, canvasX - shiftX - eyeX, canvasY - shiftY - eyeY)) continue;
      if (partOpaque(mouth, canvasX - shiftX - mouthX, canvasY - shiftY - mouthY)) continue;
      return { x: canvasX, y: canvasY, index };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// V9
// ---------------------------------------------------------------------------
const flash = loadFlash(V9_ROM);
const art = openRomArt(flash);

assert.equal(FLASH_SIZE, 0x1000000);
assert.equal(art.flash, flash, 'the art context should not copy the 16 MiB image');
assert.equal(art.records.length, 225, 'V9 character table should contain 225 records');
assert.equal(art.recordCount, 225);
assert.equal(art.records[0].id, 0xffff, 'record 0 is the sentinel');
assert.equal(art.records[1].id, 1000, 'record 1 starts the real character ids');
assert.equal(art.characters.length, 224, '225 records include the 0xffff sentinel');
assert.ok(art.records.some((record) => record.id === 1001 && record.gfx === 32 && record.stage === 2));
assert.ok(art.records.some((record) => record.id === 4210 && record.gfx === 232 && record.stage === 5));
assert.equal(art.spriteCount, 2424, 'V9 sprite pack count excludes the sentinel');
assert.equal(art.tables[21], art.tables[22], 'the two sprite-pack pointers should agree');
assert.equal(art.frameCount, 24240);
assert.equal(art.actionCount, 259);
assert.equal('palette565' in decodeSpriteCell(flash, 268, 0), true);
console.log('ok - V9 archive: 225 character records, 2424 sprites');

// Character-table fields and sign mappings read from T[11], not old absolute
// addresses.  The gfx/animation id and first-action main sprite are data from
// the action tables; these expected values pin the V9 layout.
for (let sign = 0; sign < 12; sign++) {
  const forms = [
    { age: 'kid', id: 2200 + sign, gfx: 234 + 2 * sign, main: 2376 + 4 * sign, stage: 3 },
    { age: 'young', id: 3200 + sign, gfx: 235 + 2 * sign, main: 2378 + 4 * sign, stage: 4 },
    { age: 'adult', id: 4200 + sign, gfx: 222 + sign, main: 2305 + 6 * sign, stage: 5 },
  ];
  for (const form of forms) {
    const record = art.character(form.id);
    assert.ok(record, `missing sign record ${form.id}`);
    assert.equal(record.gfx, form.gfx, `gfx of ${form.id}`);
    assert.equal(record.stage, form.stage, `stage of ${form.id}`);
    assert.deepEqual(signFormOf(form.id), {
      sign, age: form.age, stage: form.stage, base: form.id - form.id % 100,
    });
    const ids = art.spriteIdsForCharacter(form.id);
    assert.equal(ids.kind, 'sign');
    assert.equal(ids.main, form.main, `main sprite of ${form.id}`);
    assert.equal(ids.sign, sign);
    const view = art.characterView(form.id);
    assert.equal(view.kind, 'sign');
    assert.equal(view.width, 64, `${form.id} canvas width`);
    assert.equal(view.height, 64, `${form.id} canvas height`);
    assert.equal(view.rgba.constructor, Uint8ClampedArray);
    assert.equal(view.rgba.length, 64 * 64 * 4);
    assert.equal(view.fixedPalette, true);
    assert.equal(view.paletteApplied, false);
    assert.equal(view.tint, null);
    assert.equal(view.sprites.main, form.main);
    assert.equal(view.fallback, false);
    assert.ok(opaquePixels(view.rgba) > 0, `${form.id} should contain visible pixels`);
  }
}
assert.equal(signFormOf(1001), null);
console.log('ok - V9 sign ids, gfx mapping, first-action sprite ids and 36 fixed-palette views');

// Every sign image must be different from the other signs of the same age.
for (const [base, label] of [[2200, 'kid'], [3200, 'young'], [4200, 'adult']]) {
  const hashes = new Set();
  for (let sign = 0; sign < 12; sign++) {
    hashes.add(hashRgba(art.characterView(base + sign).rgba));
  }
  assert.equal(hashes.size, 12, `${label} sign illustrations should be distinct`);
}

// Sign forms are fixed illustrations: the native tint and eye choices must
// not change them, even when an ordinary eyesId and a tint colour are passed.
const aries = art.characterView(4200, 4200, 31);
const ariesForcedEyes = art.characterView(4200, 1001, 5);
assert.equal(differingBytes(aries.rgba, ariesForcedEyes.rgba), 0, 'a sign must ignore tint and eye overlay');
assert.equal(ariesForcedEyes.fallback, true);
assert.equal(ariesForcedEyes.fallbackReason, 'body-is-sign');
assert.equal(ariesForcedEyes.effectiveEyesId, 4200);
assert.equal(aries.sprites.main, 2305);
const ariesCell = decodeSpriteCell(flash, 2305, 0);
let signPixelChecked = false;
for (let y = 0; y < ariesCell.h && !signPixelChecked; y++) {
  for (let x = 0; x < ariesCell.w; x++) {
    const index = ariesCell.indices[y * ariesCell.w + x];
    if (index === ariesCell.transparentIndex) continue;
    assert.deepEqual(pixelAt(aries, x, y),
      [...rgb565ToRgb(ariesCell.palette565[index]), 255], 'sign must use its own palette');
    signPixelChecked = true;
    break;
  }
}
assert.equal(signPixelChecked, true, 'the sign should contain at least one opaque pixel');
console.log('ok - sign images are distinct, fixed-palette and never recoloured/overlaid');

// Native 1001 (BABYMARUTCHI).  EyePos/MouthPos match TamaParaGenerator's
// local preview metadata for 1001: [0,30] and [0,32].  The test deliberately
// uses those constants without fetching anything.
const native31 = art.characterView(1001, 1001, 31);
const native5 = art.characterView(1001, 1001, 5);
assert.equal(native31.kind, 'native');
assert.equal(native31.fixedPalette, false);
assert.equal(native31.width, 64);
assert.equal(native31.height, 64);
assert.equal(native31.rgba.constructor, Uint8ClampedArray);
assert.equal(native31.rgba.length, 64 * 64 * 4);
assert.deepEqual(native31.sprites, { body: 268, eyes: 269, mouth: 270 });
assert.deepEqual(native31.offsets, { eyePos: [0, 30], mouthPos: [0, 32] });
assert.equal(native31.fallback, false);
assert.equal(native31.paletteApplied, false);
assert.equal(native31.color, 31);
assert.ok(opaquePixels(native31.rgba) > 0);
assert.equal(native5.kind, 'native');
assert.equal(native5.fixedPalette, false);
assert.equal(native5.paletteApplied, true);
assert.equal(native5.tint, 5);
assert.equal(native5.color, 5);
assert.equal(native5.width, native31.width);
assert.equal(native5.height, native31.height);
assert.ok(differingBytes(native31.rgba, native5.rgba) > 0, 'native tint must change visible pixels');
const invalidTint = art.characterView(1001, 1001, 99);
assert.equal(invalidTint.paletteApplied, false);
assert.equal(invalidTint.color, 31);
assert.equal(differingBytes(native31.rgba, invalidTint.rgba), 0, 'invalid tint means the original palette');

// Eye sprite palette (entry 11 here) must stay untouched by body tinting.
const ids1001 = art.spriteIdsForCharacter(1001);
const eyePart = decodeSpriteCell(flash, ids1001.eyes, 0);
const mouthPart = decodeSpriteCell(flash, ids1001.mouth, 0);
let eyePixel = null;
{
  const [shiftX, shiftY] = native31.drawOffset;
  const [eyeX, eyeY] = native31.offsets.eyePos;
  const [mouthX, mouthY] = native31.offsets.mouthPos;
  for (let y = 0; y < eyePart.h && !eyePixel; y++) {
    for (let x = 0; x < eyePart.w; x++) {
      const index = eyePart.indices[y * eyePart.w + x];
      if (index === eyePart.transparentIndex) continue;
      const canvasX = shiftX + eyeX + x;
      const canvasY = shiftY + eyeY + y;
      if (canvasX < 0 || canvasY < 0 || canvasX >= native31.width || canvasY >= native31.height) continue;
      if (partOpaque(mouthPart, canvasX - shiftX - mouthX, canvasY - shiftY - mouthY)) continue;
      eyePixel = { x: canvasX, y: canvasY, index };
      break;
    }
  }
}
assert.ok(eyePixel, 'expected a visible eye pixel not covered by the mouth');
assert.deepEqual(pixelAt(native31, eyePixel.x, eyePixel.y), pixelAt(native5, eyePixel.x, eyePixel.y),
  'eye pixels must not be recoloured');
assert.deepEqual(pixelAt(native5, eyePixel.x, eyePixel.y),
  [...rgb565ToRgb(eyePart.palette565[eyePixel.index]), 255],
  'eye pixels must keep the eye sprite palette');

// Body palette entries 8..15 must survive tinting.  Character 4018 uses
// indices 10..12 in addition to tintable indices 0..7.
const ids4018 = art.spriteIdsForCharacter(4018);
const native4018 = art.characterView(4018, 4018, 31);
const tinted4018 = art.characterView(4018, 4018, 2);
const body4018 = decodeSpriteCell(flash, ids4018.body, 0);
const eyes4018 = decodeSpriteCell(flash, ids4018.eyes, 0);
const mouth4018 = decodeSpriteCell(flash, ids4018.mouth, 0);
assert.ok(differingBytes(native4018.rgba, tinted4018.rgba) > 0);
const highBodyPixel = findUncoveredBodyPixel(native4018, body4018, eyes4018, mouth4018, (index) => index >= 8);
assert.ok(highBodyPixel, 'expected an uncovered body pixel using palette entry 8 or higher');
assert.deepEqual(pixelAt(native4018, highBodyPixel.x, highBodyPixel.y),
  pixelAt(tinted4018, highBodyPixel.x, highBodyPixel.y),
  'body palette entries 8..15 must remain original');

// Mouth palette entries 0..7 are tinted too.  Character 4019's mouth uses
// indices 5..7, so colour 2 changes visible mouth pixels.
const ids4019 = art.spriteIdsForCharacter(4019);
const native4019 = art.characterView(4019, 4019, 31);
const tinted4019 = art.characterView(4019, 4019, 2);
const mouth4019 = decodeSpriteCell(flash, ids4019.mouth, 0);
let tintedMouthPixel = null;
{
  const [shiftX, shiftY] = native4019.drawOffset;
  const [mouthX, mouthY] = native4019.offsets.mouthPos;
  for (let y = 0; y < mouth4019.h && !tintedMouthPixel; y++) {
    for (let x = 0; x < mouth4019.w; x++) {
      const index = mouth4019.indices[y * mouth4019.w + x];
      if (index === mouth4019.transparentIndex || index < 2 || index >= 8) continue;
      const canvasX = shiftX + mouthX + x;
      const canvasY = shiftY + mouthY + y;
      if (canvasX < 0 || canvasY < 0 || canvasX >= native4019.width || canvasY >= native4019.height) continue;
      if (native4019.rgba[(canvasY * native4019.width + canvasX) * 4 + 3] === 0) continue;
      if (differingBytes(new Uint8Array(pixelAt(native4019, canvasX, canvasY)),
        new Uint8Array(pixelAt(tinted4019, canvasX, canvasY))) > 0) {
        tintedMouthPixel = { x: canvasX, y: canvasY, index };
        break;
      }
    }
  }
}
assert.ok(tintedMouthPixel, 'expected a mouth pixel tinted by native palette colour 2');
console.log('ok - native 1001 composition, tint differences, eye/high-palette entries preserved, mouth tint');

// Another ordinary character's eyes may be used with the body rig's EyePos.
const otherEyes = art.characterView(1001, 2002, 31);
assert.equal(otherEyes.kind, 'native');
assert.equal(otherEyes.fallback, false);
assert.equal(otherEyes.effectiveEyesId, 2002);
assert.deepEqual(otherEyes.offsets, native31.offsets, 'another character\'s eyes use the body rig offset');
assert.notEqual(otherEyes.sprites.eyes, native31.sprites.eyes);
assert.ok(differingBytes(native31.rgba, otherEyes.rgba) > 0);

// A sign eyesId is not an ordinary eye source: fall back to the body's eyes
// and report it.  The resulting pixels equal the ordinary body-eye view.
const fallbackEyes = art.characterView(1001, 2200, 5);
assert.equal(fallbackEyes.kind, 'native');
assert.equal(fallbackEyes.fallback, true);
assert.equal(fallbackEyes.fallbackReason, 'eyes-is-sign');
assert.equal(fallbackEyes.effectiveEyesId, 1001);
assert.equal(differingBytes(fallbackEyes.rgba, native5.rgba), 0);
console.log('ok - alternate ordinary eyes and sign-eyes fallback');

// 4210 is a zodiac adult sign id (fixed illustration, main sprite 2365), but
// its gfx row also has an ordinary body/eyes/mouth rig.  The optional
// forceNative switch exposes that rig for tests/thumbnail experiments.
assert.equal(characterView(flash, 4210).kind, 'sign');
assert.equal(characterView(flash, 4210).sprites.main, 2365);
const capricorn31 = art.characterView(4210, 4210, 31, { forceNative: true });
assert.equal(capricorn31.kind, 'native');
assert.equal(capricorn31.fixedPalette, false);
assert.equal(capricorn31.forcedNative, true);
assert.deepEqual(capricorn31.sprites, { body: 2365, eyes: 2366, mouth: 2367 });
assert.deepEqual(capricorn31.offsets, { eyePos: [-6, 17], mouthPos: [0, 26] });
assert.equal(capricorn31.width, 70, 'native 4210 needs the preview left shift');
assert.equal(capricorn31.height, 64);
assert.ok(opaquePixels(capricorn31.rgba) > 0);
const capricorn2 = art.characterView(4210, 4210, 2, { forceNative: true });
assert.equal(capricorn2.paletteApplied, true);
assert.ok(differingBytes(capricorn31.rgba, capricorn2.rgba) > 0);
console.log('ok - 4210 is a fixed sign by default; forceNative composes its 70x64 native rig');

// Helpers intended for worker thumbnail batches.
const gfx32 = art.spriteIdsForGfx(32);
assert.deepEqual(gfx32.spriteIds, [268, 269, 270]);
assert.equal(gfx32.body, 268);
assert.equal(gfx32.eyes, 269);
assert.equal(gfx32.mouth, 270);
assert.deepEqual(gfx32.eyePos, [0, 30]);
assert.deepEqual(gfx32.mouthPos, [0, 32]);
assert.equal(gfx32.frames.length, 3);
assert.deepEqual(spriteIdsForGfx(flash, 32).spriteIds, gfx32.spriteIds);
const ids1000 = art.spriteIdsForCharacter(1000);
assert.equal(ids1000.kind, 'native');
assert.equal(ids1000.gfx, 31);
assert.equal(ids1000.body, 262);
const ids2200 = spriteIdsForCharacter(flash, 2200);
assert.equal(ids2200.kind, 'sign');
assert.equal(ids2200.gfx, 234);
assert.equal(ids2200.main, 2376);

// Sprite-cell API shape: only one subimage, raw RGB565 palette, indexed
// pixels, and an explicit transparent index.
const bodyCell = decodeSpriteCell(flash, 268, 0);
assert.equal(bodyCell.w, 64);
assert.equal(bodyCell.h, 64);
assert.ok(bodyCell.palette565 instanceof Uint16Array);
assert.equal(bodyCell.palette565.length, 16);
assert.equal(bodyCell.palette565[0], 0x07e0);
assert.equal(bodyCell.palette565[1], 0x000c);
assert.ok(bodyCell.indices instanceof Uint8Array);
assert.equal(bodyCell.indices.length, 64 * 64);
assert.equal(bodyCell.transparentIndex, 0);
assert.ok(Array.from(bodyCell.indices).some((index) => index !== bodyCell.transparentIndex));
const signCell = decodeSpriteCell(flash, 2376, 0);
assert.equal(signCell.w, 64);
assert.equal(signCell.h, 64);
assert.equal(signCell.palette565.length, 16);
assert.equal(signCell.indices.length, 64 * 64);
assert.equal(signCell.transparentIndex, 0);
assert.ok(Array.from(signCell.indices).some((index) => index !== signCell.transparentIndex));
assert.deepEqual(rgb565ToRgb(0x07e0), [0, 255, 0]);
assert.deepEqual(rgb565ToRgb(0x000c), [0, 0, 98]);
assert.deepEqual(rgb565ToRgb(0xffff), [255, 255, 255]);
assert.deepEqual(rgb565ToRgb(0x0000), [0, 0, 0]);

// Type/range rejection must leave the cache usable.
assert.throws(() => decodeSpriteCell(flash, -1), RangeError);
assert.throws(() => decodeSpriteCell(flash, art.spriteCount), RangeError);
assert.throws(() => decodeSpriteCell(flash, 268, -1), RangeError);
assert.throws(() => decodeSpriteCell(flash, 268, 1.5), RangeError);
assert.throws(() => decodeSpriteCell(flash, 268, 20), RangeError);
assert.throws(() => characterView(flash, 123456), RangeError);
assert.equal(decodeSpriteCell(flash, 268, 0).w, 64);
console.log('ok - decodeSpriteCell shape, types and range checks');

// Native tint palette table: 16 records x 8 RGB565 colours.  The scan finds
// the V9 table at 0x2f7ac4; the address is asserted only in the test.
const paletteTable = findColorPaletteTable(flash);
assert.ok(paletteTable);
assert.equal(paletteTable.offset, 0x2f7ac4, 'V9 native colour palette table should be found by structure');
const palettes = romColorPalettes(flash);
assert.equal(palettes.length, 16);
for (const palette of palettes) {
  assert.ok(Array.isArray(palette));
  assert.equal(palette.length, 8);
  assert.equal(palette[0], 0x07e0);
  assert.equal(palette[1], 0x000c);
  assert.ok(palette.every((color) => Number.isInteger(color) && color >= 0 && color <= 0xffff));
}
assert.equal(new Set(palettes.map((palette) => palette.join(','))).size, 16);
assert.equal(art.colorPaletteOffset(), 0x2f7ac4);
assert.deepEqual(art.colorPalettes(), palettes);
console.log('ok - 16 native colour palettes parsed (x8 RGB565 colours)');

// Wrong image sizes and broken structural fields must be rejected.
assert.throws(() => openRomArt(flash.subarray(0, flash.length - 1)), /16 MiB/);
assert.throws(() => openRomArt(new Uint8Array(FLASH_SIZE)), /ARC2/);
const badMagic = flash.slice();
badMagic[0x111000] = 0;
assert.throws(() => openRomArt(badMagic), /ARC2/);
const badTable = flash.slice();
writeU32(badTable, 0x111040 + 4 * 11, 0x7fffffff);
assert.throws(() => openRomArt(badTable), /table pointer/);
assert.equal(openRomArt(flash).records.length, 225, 'a failed open must not poison later opens');
console.log('ok - malformed image/table bounds rejected; cache remains usable');

// ---------------------------------------------------------------------------
// Optional V8 (same table mechanism, 201 records, 2376 sprites, moved tables)
// ---------------------------------------------------------------------------
if (V8_ROM) {
  const flash8 = loadFlash(V8_ROM);
  const art8 = openRomArt(flash8);
  assert.equal(art8.records.length, 201, 'V8 character table should contain 201 records');
  assert.equal(art8.spriteCount, 2376, 'V8 sprite pack count');
  assert.equal(findColorPaletteTable(flash8).offset, 0x2f591c, 'V8 palette table address');
  assert.equal(art8.character(4210).gfx, 232);
  const aries8 = art8.characterView(4200);
  assert.equal(aries8.kind, 'sign');
  assert.equal(aries8.sprites.main, 2305);
  assert.equal(aries8.width, 64);
  assert.ok(opaquePixels(aries8.rgba) > 0);
  const native8 = art8.characterView(1001, 1001, 31);
  assert.equal(native8.kind, 'native');
  assert.equal(native8.width, 64);
  assert.equal(native8.height, 64);
  assert.deepEqual(native8.sprites, { body: 268, eyes: 269, mouth: 270 });
  assert.deepEqual(native8.offsets, { eyePos: [0, 30], mouthPos: [0, 32] });
  assert.ok(opaquePixels(native8.rgba) > 0);
  const tint8 = art8.characterView(1001, 1001, 5);
  assert.ok(differingBytes(native8.rgba, tint8.rgba) > 0, 'V8 native tint must differ');
  const cap8 = art8.characterView(4210, 4210, 31, { forceNative: true });
  assert.equal(cap8.kind, 'native');
  assert.deepEqual(cap8.sprites, { body: 2365, eyes: 2366, mouth: 2367 });
  assert.equal(cap8.width, 70);
  assert.equal(cap8.height, 64);
  console.log('ok - V8 archive: 201 records, 2376 sprites, palette table and native/sign views');
} else {
  console.log('SKIP: set V8_ROM to additionally run the V8 regression checks');
}

console.log('PASS: romart checks completed');
