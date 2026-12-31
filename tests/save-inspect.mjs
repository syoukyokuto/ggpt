// H717SAV1 structure / checksum / history diff tests.  These are synthetic
// pages and contain no ROM, save, device key or game asset data.
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  parseH717Save, inspectH717Save, diffH717Saves, copySaveBuffer,
  findSettingsPageInSave, settingsPageCrcOk, settingsPageLabel,
} from '../web/save-inspect.js';
import { sealSettings } from '../web/modifier.js';

const PAGE = 4096;
function saveBuffer({ identity = 0x12345678, password = 1, seconds = 100, pages, registers = [[1, 2]] }) {
  const length = 32 + registers.length * 8 + pages.length * (PAGE + 4);
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('H717SAV1'), 0);
  view.setUint32(8, identity, true);
  view.setUint32(12, seconds, true);
  view.setUint32(16, registers.length, true);
  view.setUint32(20, pages.length, true);
  view.setUint32(24, length, true);
  let at = 32;
  for (const [key, value] of registers) {
    view.setUint32(at, key, true);
    view.setUint32(at + 4, value, true);
    at += 8;
  }
  for (const page of pages) {
    view.setUint32(at, page.index, true);
    bytes.set(page.data, at + 4);
    at += PAGE + 4;
  }
  // Include the header fields, identity, clock, sizes and page table.
  view.setUint32(28, (zlib.crc32(bytes.subarray(0, 28)) ^ zlib.crc32(bytes.subarray(32))) >>> 0, true);
  return bytes;
}

const pageA = sealSettings(new Uint8Array(PAGE));
const pageB = sealSettings(new Uint8Array(PAGE));
pageB[0x10] = 0x42;
pageB[0x12C] = 4 << 2; // stage 4
sealSettings(pageB);
const validBytes = saveBuffer({
  pages: [{ index: 0xEFE, data: pageA }, { index: 0xEFF, data: pageB }],
});
const parsed = parseH717Save(validBytes);
assert.equal(parsed.identity, 0x12345678);
assert.equal(parsed.seconds, 100);
assert.equal(parsed.regCount, 1);
assert.equal(parsed.pageCount, 2);
assert.equal(parsed.pages[0].pageIndex, 0xEFE);
assert.equal(parsed.pageByIndex.get(0xEFF)[0x10], 0x42);
assert.equal(settingsPageCrcOk(parsed.pageByIndex.get(0xEFF)), true);
assert.equal(findSettingsPageInSave(parsed, 'gen3').pageIndex, 0xEFE);
assert.equal(findSettingsPageInSave(parsed, 'neon'), null);
assert.equal(settingsPageLabel(0xEFF), '设置页 B');
assert.deepEqual(inspectH717Save(validBytes, { family: 'gen3' }).warnings, []);
assert.equal(inspectH717Save(validBytes, { safe: true, flashIdentity: 0x99999999 }).valid, false);
assert.equal(copySaveBuffer(validBytes) instanceof ArrayBuffer, true);
assert.ok(copySaveBuffer(validBytes) !== validBytes.buffer);

// Every container-level rejection the firmware restore path performs.
{
  const bad = new Uint8Array(validBytes);
  bad[100] ^= 1;
  assert.throws(() => parseH717Save(bad), /CRC32/);
  const badLength = new Uint8Array(validBytes);
  new DataView(badLength.buffer).setUint32(24, badLength.length - 1, true);
  assert.throws(() => parseH717Save(badLength), /长度/);
  const badMagic = new Uint8Array(validBytes);
  badMagic[0] = 0;
  assert.throws(() => parseH717Save(badMagic), /H717SAV1/);
  const badRegs = new Uint8Array(validBytes);
  new DataView(badRegs.buffer).setUint32(16, 257, true);
  assert.throws(() => parseH717Save(badRegs), /寄存器/);
  const badPages = new Uint8Array(validBytes);
  new DataView(badPages.buffer).setUint32(20, 65, true);
  assert.throws(() => parseH717Save(badPages), /页数/);
  assert.throws(() => parseH717Save(validBytes.subarray(0, 40)), /长度/);
}

// Page ordering is strictly increasing; the page index is 0..4095.
{
  const a = sealSettings(new Uint8Array(PAGE));
  const unsorted = saveBuffer({
    pages: [{ index: 0xEFF, data: a }, { index: 0xEFE, data: a }],
  });
  assert.throws(() => parseH717Save(unsorted), /递增/);
  const duplicate = saveBuffer({
    pages: [{ index: 0xEFE, data: a }, { index: 0xEFE, data: a }],
  });
  assert.throws(() => parseH717Save(duplicate), /递增/);
}

// Missing settings page and V9-marker-vs-non-V9 compatibility warnings.
{
  const plain = saveBuffer({ pages: [{ index: 0x10, data: pageA }] });
  const missing = inspectH717Save(plain, { family: 'gen3' });
  assert.ok(missing.warnings.some((text) => text.includes('没有写入设置页')));
  const broken = sealSettings(new Uint8Array(PAGE));
  broken[10] = 1;
  const corrupted = saveBuffer({ pages: [{ index: 0xEFE, data: broken }] });
  const brokenResult = inspectH717Save(corrupted, { family: 'gen3' });
  assert.ok(brokenResult.warnings.some((text) => text.includes('CRC16')));
  const v9 = sealSettings(new Uint8Array(PAGE));
  v9[0xFC1] = 0xB7;
  sealSettings(v9);
  const v9Save = saveBuffer({ pages: [{ index: 0xEFE, data: v9 }] });
  const mismatch = inspectH717Save(v9Save, { family: 'gen3', features: { v9: false } });
  assert.ok(mismatch.warnings.some((text) => text.includes('0xB7')));
  // One redundant copy can be corrupt while the other is used by the game.
  const aCorrupt = new Uint8Array(pageA);
  aCorrupt[0x123] ^= 0x08;
  const redundant = saveBuffer({
    pages: [{ index: 0xEFE, data: aCorrupt }, { index: 0xEFF, data: pageB }],
  });
  const redundancy = inspectH717Save(redundant, { family: 'gen3' });
  assert.equal(redundancy.settings.pageIndex, 0xEFF);
  assert.ok(redundancy.warnings.some((text) => text.includes('CRC16') && text.includes('0xEFE')));
}

// History diff reports changed pages, changed bytes, registers and clocks.
{
  const afterPage = new Uint8Array(pageB);
  afterPage[0x20] = 0x99;
  afterPage[0x21] = 0x98;
  const after = saveBuffer({
    seconds: 140,
    registers: [[1, 2], [2, 3]],
    pages: [{ index: 0x200, data: pageA }, { index: 0xEFE, data: pageA }, { index: 0xEFF, data: afterPage }],
  });
  const diff = diffH717Saves(validBytes, after);
  assert.equal(diff.same, false);
  assert.equal(diff.pageChanges.length, 2);
  const changed = diff.pageChanges.find((page) => page.pageIndex === 0xEFF);
  assert.equal(changed.changedBytes, 2);
  assert.equal(diff.pageChanges.find((page) => page.pageIndex === 0x200).status, 'added');
  assert.ok(diff.headerChanges.some((change) => change.field === 'seconds' && change.before === 100 && change.after === 140));
  assert.ok(diff.registerChanges.some((change) => change.key === 2 && change.before === null && change.after === 3));
  assert.equal(diffH717Saves(validBytes, validBytes).same, true);
}

console.log('H717SAV1 inspection tests OK: CRC32, page order, sizes, settings CRC16, compatibility, history diffs');
