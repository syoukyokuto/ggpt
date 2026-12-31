// Integration checks for the V9 Tama File / feature detection fixes.
// A private ROM is never committed: set V9_ROM (and optionally V7_ROM/V8_ROM)
// to a local dump.  Without V9_ROM the test exits 0 so public CI can still run.
import fs from 'node:fs';
import {
  editionIdFromImage, editionFamily, scanCharacterCatalog, detectModFeatures,
  buildBookRoster, patchAdvancedSettingsPage, analyzeAdvancedSettings, V9_REGION_NAMES,
  appearancePatchInfo, v9CurrentRegion, setV9Region,
} from '../web/modifier.js';

const V9_ROM = process.env.V9_ROM;
if (!V9_ROM) {
  console.log('SKIP: set V9_ROM to a local V9 H717 dump to run the V9 modifier checks');
  process.exit(0);
}

function flashImage(path) {
  const rom = fs.readFileSync(path);
  if (rom.length < 0x1d040 + 0xff0000) throw Error('not an H717 ROM: ' + path);
  const image = new Uint8Array(0x1000000);
  image.set(rom.subarray(0x1d040, 0x1d040 + 0xff0000));
  return image;
}

function open(path) {
  const image = flashImage(path);
  const edition = editionIdFromImage(image);
  const family = editionFamily(edition);
  const catalog = scanCharacterCatalog(image, edition);
  const features = detectModFeatures(image, catalog, family);
  return { image, edition, family, catalog, features };
}

const v9 = open(V9_ROM);
if (v9.edition !== 5 || v9.family !== 'gen3') throw Error('expected a Tropical/Gen3 V9 ROM');
if (v9.catalog.length !== 169) throw Error('unexpected V9 catalog size ' + v9.catalog.length);
for (const key of ['v9', 'signForms', 'signCode', 'signProfiles', 'zodiacBook', 'signAdults']) {
  if (!v9.features[key]) throw Error('V9 feature not detected: ' + key);
}
if (v9.features.mod !== 'v9' || v9.features.areaBanks !== 0xFC8) throw Error('wrong V9 mod/area bank feature');
const appearance = appearancePatchInfo(v9.image, 'gen3');
if (!appearance.supported || appearance.status !== 'native') {
  throw Error('V9 native appearance path not recognized: ' + JSON.stringify(appearance));
}

const page0 = new Uint8Array(4096);
const roster = buildBookRoster(v9.catalog, v9.family, page0, v9.features);
if (!roster.supported) throw Error('book roster unsupported: ' + roster.reason);
const counts = roster.fields.map((field) => `${field.title}:${field.count}`).join(',');
if (counts !== 'Tropical:26,Glacier:26,Forest:26,Zodiac:12') throw Error('wrong V9 book groups: ' + counts);
if (roster.entries.length !== 90) throw Error('expected 90 V9 book entries, got ' + roster.entries.length);
const bits = roster.entries.map((entry) => entry.bit);
const viewed = roster.entries.map((entry) => entry.viewed);
if (new Set(bits).size !== bits.length) throw Error('duplicate primary book registration bits remain');
if (new Set(viewed).size !== viewed.length) throw Error('duplicate viewed book registration bits remain');
if (roster.entries.some((entry) => (entry.id >= 2200 && entry.id <= 2211) || (entry.id >= 3200 && entry.id <= 3211))) {
  throw Error('Kid/Young forms must not be Tama File entries');
}
for (const id of [2200, 2211, 3200, 3211]) {
  if (!v9.catalog.some((entry) => entry.id === id)) throw Error('sign form missing from catalog: ' + id);
}

const native4210 = roster.entries.find((entry) => entry.id === 4210 && !entry.zodiac);
const native4130 = roster.entries.find((entry) => entry.id === 4130 && !entry.zodiac);
const zod4210 = roster.entries.find((entry) => entry.id === 4210 && entry.zodiac);
if (!native4210 || !native4130 || !zod4210) throw Error('required book entries missing');
if (native4130.bit !== 1233) throw Error('4130 native bit moved: ' + native4130.bit);
if (native4210.bit !== 1209) throw Error('4210 native bit moved: ' + native4210.bit);
if (zod4210.bit !== 31946 || zod4210.viewed !== 32138) throw Error('4210 Zodiac bits wrong');
if (native4210.bit === native4130.bit || native4210.bit === zod4210.bit) throw Error('registration bit collision remains');
for (let i = 0; i < 12; i++) {
  const entry = roster.entries.find((item) => item.zodiac && item.id === 4200 + i);
  if (!entry || entry.bit !== 0xF98 * 8 + i || entry.viewed !== 0xFB0 * 8 + i) {
    throw Error('Zodiac entry mapping wrong for sign ' + i);
  }
}
const noZodiac = buildBookRoster(v9.catalog, v9.family, page0, { ...v9.features, zodiacBook: false });
if (noZodiac.entries.length !== 78 || noZodiac.entries.some((entry) => entry.zodiac)) {
  throw Error('V9 Kid/Young exclusion failed without Zodiac pages');
}

// Toggle seen/viewed independently on a synthetic settings page.
let page = page0;
const nativeBit = native4210.bit;
const nativeViewed = native4210.viewed;
page = patchAdvancedSettingsPage(page, 'gen3', {
  book: [[zod4210.bit, true]],
  bookViewed: [[zod4210.viewed, true]],
});
let after = buildBookRoster(v9.catalog, v9.family, page, v9.features);
let entry4210 = after.entries.find((entry) => entry.id === 4210 && !entry.zodiac);
let zodiac4210 = after.entries.find((entry) => entry.id === 4210 && entry.zodiac);
if (!zodiac4210.unlocked || !zodiac4210.viewedUnlocked) throw Error('Zodiac seen/viewed toggle failed');
if (entry4210.unlocked || entry4210.viewedUnlocked) throw Error('Zodiac toggle leaked into the native entry');
// Native state is independent from Zodiac state.
page = patchAdvancedSettingsPage(page, 'gen3', {
  book: [[nativeBit, true]],
  bookViewed: [[nativeViewed, true]],
});
after = buildBookRoster(v9.catalog, v9.family, page, v9.features);
entry4210 = after.entries.find((entry) => entry.id === 4210 && !entry.zodiac);
zodiac4210 = after.entries.find((entry) => entry.id === 4210 && entry.zodiac);
if (!entry4210.unlocked || !entry4210.viewedUnlocked) throw Error('native seen/viewed toggle failed');
if (!zodiac4210.unlocked || !zodiac4210.viewedUnlocked) throw Error('native toggle changed the Zodiac entry');
// Locking is represented by seen=false + viewed=false; both states clear.
page = patchAdvancedSettingsPage(page, 'gen3', {
  book: [[zod4210.bit, false]],
  bookViewed: [[zod4210.viewed, false]],
});
after = buildBookRoster(v9.catalog, v9.family, page, v9.features);
zodiac4210 = after.entries.find((entry) => entry.id === 4210 && entry.zodiac);
entry4210 = after.entries.find((entry) => entry.id === 4210 && !entry.zodiac);
if (zodiac4210.unlocked || zodiac4210.viewedUnlocked) throw Error('Zodiac lock failed');
if (!entry4210.unlocked || !entry4210.viewedUnlocked) throw Error('Zodiac lock leaked into native entry');
// All-acquire toggle reaches every distinct native/Zodiac bit.
const allBook = roster.entries.map((entry) => [entry.bit, true]);
page = patchAdvancedSettingsPage(page, 'gen3', { book: allBook });
after = buildBookRoster(v9.catalog, v9.family, page, v9.features);
if (after.entries.some((entry) => !entry.unlocked)) throw Error('unlock-all did not reach every entry');
if (new Set(after.entries.map((entry) => entry.bit)).size !== 90) throw Error('unlock-all created duplicate ids');
if (after.entries.every((entry) => entry.unlocked) !== true) throw Error('unlock-all state mismatch');

// V9 sign gene: only writable when the V9 feature set is proven; writes the
// single q+0xFC4 byte and leave body/eyes/colour untouched.
const signBase = new Uint8Array(4096);
signBase[0x118] = 0x72;
signBase[0x119] = 0x10;
signBase[0x11A] = 0x60;
signBase[0x11B] = 0xEA;
signBase[0x12D] = 6;
const signPage = patchAdvancedSettingsPage(signBase, 'gen3', { sign: 11 }, { features: v9.features });
if (signPage[0xFC4] !== 11) throw Error('V9 sign write failed');
if (signPage[0x118] !== 0x72 || signPage[0x119] !== 0x10 || signPage[0x11A] !== 0x60 ||
    signPage[0x11B] !== 0xEA || signPage[0x12D] !== 6) throw Error('sign write changed eye/colour/body genes');
const cleared = patchAdvancedSettingsPage(signPage, 'gen3', { sign: 0 }, { features: v9.features });
if (cleared[0xFC4] !== 0) throw Error('V9 sign clear failed');
let blockedSign = false;
try {
  patchAdvancedSettingsPage(signBase, 'gen3', { sign: 5 }, { features: { ...v9.features, v9: false } });
} catch (_) { blockedSign = true; }
if (!blockedSign) throw Error('sign write was not blocked without a verified V9 ROM');

// V9 Field DNA/Cell: all eleven region IDs are independent, total stays <= 11.
const dnaPage = new Uint8Array(4096);
dnaPage[0x135] = 11;
dnaPage.set(Array.from({ length: 11 }, (_, i) => i), 0x136);
const dna = analyzeAdvancedSettings(dnaPage, 'gen3', v9.features);
if (!dna.cells || dna.cells.counts.length !== 11 || dna.cells.total !== 11) {
  throw Error('V9 Field DNA/Cell did not expose the eleven regions');
}
if (dna.cells.names.join(',') !== V9_REGION_NAMES.join(',')) throw Error('V9 DNA region names wrong');
const dnaEdit = patchAdvancedSettingsPage(dnaPage, 'gen3', {
  cells: [[3, 2], [6, 1], [10, 0]],
}, { features: v9.features });
const dnaAfter = analyzeAdvancedSettings(dnaEdit, 'gen3', v9.features);
const countOf = (adv, id) => adv.cells.counts.find((entry) => entry.id === id)?.count;
if (countOf(dnaAfter, 3) !== 2 || countOf(dnaAfter, 6) !== 1 || countOf(dnaAfter, 10) !== 0) {
  throw Error('V9 independent DNA counts failed');
}
if (dnaAfter.cells.total > 11) throw Error('V9 DNA total exceeded the native limit');
let blockedDna = false;
try {
  patchAdvancedSettingsPage(dnaPage, 'gen3', { cells: [[3, 2], [6, 1]] }, { features: v9.features });
} catch (_) { blockedDna = true; }
if (!blockedDna) throw Error('V9 DNA total over 11 was not rejected');

// V9 regions: all eleven selectors round-trip without touching pet bytes; the
// extra-area progress banks are writable only for regions 6..10.
const regionBase = new Uint8Array(4096);
regionBase.set([0x72, 0x10, 0x60, 0xEA], 0x118);
regionBase[0x12D] = 6;
regionBase[0xFC1] = 0xB7;
regionBase[0xFC0] = 1;
if (v9CurrentRegion(regionBase) !== 6) throw Error('V9 extra region decode failed');
const regionPage = new Uint8Array(regionBase);
for (let region = 0; region < 11; region++) {
  setV9Region(regionPage, region, { features: v9.features, family: 'gen3' });
  if (v9CurrentRegion(regionPage) !== region) throw Error('V9 region round-trip failed: ' + region);
  if (regionPage[0x118] !== 0x72 || regionPage[0x119] !== 0x10 ||
      regionPage[0x11A] !== 0x60 || regionPage[0x11B] !== 0xEA) {
    throw Error('V9 region switch changed body genes');
  }
  if (regionPage[0xFC1] !== 0xB7) throw Error('V9 region switch cleared the bank magic');
}
const progressPage = patchAdvancedSettingsPage(regionBase, 'gen3', {
  field: 8,
  areaProgress: [[8, 42, 2], [10, 255, 3]],
}, { features: v9.features });
if (progressPage[0xFC8 + 2 * 11 + 9] !== 42 || progressPage[0xFC8 + 2 * 11 + 10] !== 2 ||
    progressPage[0xFC8 + 4 * 11 + 9] !== 255 || progressPage[0xFC8 + 4 * 11 + 10] !== 3) {
  throw Error('V9 extra-area progress write failed');
}
if (v9CurrentRegion(progressPage) !== 8) throw Error('V9 field+progress batch changed the region');
const regionAdv = analyzeAdvancedSettings(progressPage, 'gen3', v9.features);
if (regionAdv.field?.value !== 8 || regionAdv.regions?.length !== 11) {
  throw Error('V9 region analysis failed');
}
if (regionAdv.regions[5].visits !== null || regionAdv.regions[8].visits !== 42 ||
    regionAdv.regions[8].maturity !== 2) {
  throw Error('V9 region progress analysis failed');
}
let blockedBaseProgress = false;
try {
  patchAdvancedSettingsPage(regionBase, 'gen3', { areaProgress: [[4, 1, 1]] }, { features: v9.features });
} catch (_) { blockedBaseProgress = true; }
if (!blockedBaseProgress) throw Error('V9 base-region progress write was not rejected');

// Optional local V7/V8 regression checks when their ROMs are provided.
if (process.env.V7_ROM) {
  const v7 = open(process.env.V7_ROM);
  if (v7.features.v9 || v7.features.zodiacBook) throw Error('V7 detected as V8/V9');
  const r7 = buildBookRoster(v7.catalog, v7.family, page0, v7.features);
  if (r7.entries.length !== 78 || new Set(r7.entries.map((entry) => entry.bit)).size !== 78) {
    throw Error('V7 native roster regression');
  }
  console.log('V7 regression OK:', r7.entries.length, 'entries');
}
if (process.env.V8_ROM) {
  const v8 = open(process.env.V8_ROM);
  if (v8.features.v9 || !v8.features.zodiacBook || v8.features.signForms) throw Error('V8 feature detection failed');
  const appearance8 = appearancePatchInfo(v8.image, 'gen3');
  if (appearance8.status !== 'native') throw Error('V8 native appearance path not recognized');
  const r8 = buildBookRoster(v8.catalog, v8.family, page0, v8.features);
  if (r8.entries.length !== 90 || new Set(r8.entries.map((entry) => entry.bit)).size !== 90) {
    throw Error('V8 native+Zodiac roster regression');
  }
  if (r8.entries.some((entry) => (entry.id >= 2200 && entry.id <= 2211) || (entry.id >= 3200 && entry.id <= 3211))) throw Error('V8 roster has unexpected V9 forms');
  console.log('V8 regression OK:', r8.entries.length, 'entries');
}
console.log('V9 book roster OK: 26+26+26 native + 12 Zodiac = 90 entries, 90 unique primary bits, 90 unique viewed bits');
console.log('4210 native bit', native4210.bit, 'Zodiac bit', zod4210.bit, '4130 native bit', native4130.bit);
