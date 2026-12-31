// V9 region backdrop extraction checks.  Requires V9_ROM pointing at a local
// H717 dump; no ROM bytes, palettes or derived images are stored in the repo.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { openRegionScenes } from '../web/region-scenes.js';

const ROM = process.env.V9_ROM;
if (!ROM) {
  console.log('SKIP: set V9_ROM to a local V9 H717 dump to run region-scene checks');
  process.exit(0);
}
const raw = fs.readFileSync(ROM);
const flash = new Uint8Array(0x1000000);
flash.set(raw.subarray(0x1D040, 0x1D040 + 0xFF0000));
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const scenes = openRegionScenes(flash);
if (!scenes) throw Error('V9 region scenes were not recognized');
if (scenes.catalog.length !== 11) throw Error('expected 11 region entries');
const byId = new Map(scenes.catalog.map((entry) => [entry.id, entry]));
const expected = [
  ['Tropical', 0, 788, 1134, 'available', 'native'],
  ['Glacier', 1, 821, 1148, 'available', 'native'],
  ['Forest', 2, 755, 1120, 'available', 'native'],
  ['Land', 3, 1626, 2284, 'available', 'native'],
  ['Water', 4, 1635, 2291, 'available', 'native'],
  ['Sky', 5, 1644, 2298, 'available', 'native'],
  ['Sakura', 6, 789, 1132, 'available', 'custom-derived'],
  ['Ocean', 7, 790, 1133, 'available', 'custom-derived'],
  ['Star Forest', 8, 793, 1136, 'available', 'custom-derived'],
  ['Snow Village', 9, 795, 1137, 'available', 'custom-derived'],
  ['Future City', 10, 796, 1138, 'available', 'custom-derived'],
];
for (const [name, id, base, sprite, status, provenance] of expected) {
  const entry = byId.get(id);
  if (!entry || entry.name !== name || entry.baseComposite !== base ||
      entry.mapSprite !== sprite || entry.status !== status || entry.provenance !== provenance) {
    throw Error(`region ${id} metadata mismatch: ${JSON.stringify(entry)}`);
  }
}
const beforeHash = sha(flash);
const atlasHashes = new Set();
const backdropHashes = new Set();
for (const entry of scenes.catalog) {
  if (entry.status !== 'available') {
    if (scenes.decodeAtlas(entry.id) !== null || scenes.decodeBackdrop(entry.id) !== null) {
      throw Error(`unavailable region ${entry.id} produced pixels`);
    }
    continue;
  }
  const atlas = scenes.decodeAtlas(entry.id);
  const backdrop = scenes.decodeBackdrop(entry.id);
  if (!atlas || atlas.width !== 512 || atlas.height !== 512 ||
      atlas.rgba.length !== 512 * 512 * 4 || atlas.kind !== 'tile-atlas') {
    throw Error(`bad atlas for region ${entry.id}`);
  }
  if (!backdrop || backdrop.width !== 128 || backdrop.height !== 128 ||
      backdrop.rgba.length !== 128 * 128 * 4 || backdrop.kind !== 'terrain-preview' ||
      backdrop.crop.join(',') !== '0,173,128,128') {
    throw Error(`bad backdrop for region ${entry.id}`);
  }
  if (entry.provenance === 'custom-derived') {
    // The five V2-lineage maps are built from 128x128 art.  Their 512x512
    // tile sheet is padding outside that window and must never be presented
    // as a complete map.  The UI follows this fullMap descriptor.
    if (!entry.fullMap || entry.fullMap.kind !== 'terrain-window' ||
        entry.fullMap.width !== 128 || entry.fullMap.height !== 128 ||
        entry.fullMap.crop.join(',') !== '0,173,128,128') {
      throw Error(`custom map ${entry.id} must expose only its 128x128 terrain window`);
    }
    // Record the packing pattern so a later change cannot silently classify
    // the padding frames as artwork again: rows 0..172 repeat source row 0,
    // and tile columns 2..7 duplicate the left/right halves in columns 0..1.
    const rowBytes = 512 * 4;
    for (let y = 1; y < 173; y++) {
      if (sha(atlas.rgba.subarray(y * rowBytes, (y + 1) * rowBytes)) !==
          sha(atlas.rgba.subarray(0, rowBytes))) {
        throw Error(`custom map ${entry.id} has non-padding rows before the terrain window`);
      }
    }
    for (let tileX = 2; tileX < 8; tileX++) {
      for (let y = 0; y < 512; y++) {
        const source = (y * 512 + (tileX % 2) * 64) * 4;
        const target = (y * 512 + tileX * 64) * 4;
        for (let x = 0; x < 64 * 4; x++) {
          if (atlas.rgba[target + x] !== atlas.rgba[source + x]) {
            throw Error(`custom map ${entry.id} tile columns no longer follow the padding layout`);
          }
        }
      }
    }
  } else if (!entry.fullMap || entry.fullMap.kind !== 'tile-atlas' ||
      entry.fullMap.width !== 512 || entry.fullMap.height !== 512) {
    throw Error(`native map ${entry.id} lost its tile-atlas descriptor`);
  }
  // The crop must be the documented rectangle of the full atlas.
  for (let y = 0; y < 128; y++) {
    const source = ((173 + y) * 512) * 4;
    const target = y * 128 * 4;
    for (let x = 0; x < 128 * 4; x++) {
      if (backdrop.rgba[target + x] !== atlas.rgba[source + x]) {
        throw Error(`backdrop crop mismatch region ${entry.id} row ${y}`);
      }
    }
  }
  // Reject a uniform placeholder masquerading as a usable scene.
  let different = 0;
  const first = atlas.rgba.subarray(0, 4);
  for (let i = 4; i < atlas.rgba.length; i += 4 * 997) {
    if (atlas.rgba[i] !== first[0] || atlas.rgba[i + 1] !== first[1] ||
        atlas.rgba[i + 2] !== first[2]) different++;
  }
  if (different < 50) throw Error(`available atlas ${entry.id} looks uniform`);
  atlasHashes.add(sha(atlas.rgba));
  backdropHashes.add(sha(backdrop.rgba));
  // Repeat decoding must be deterministic.
  if (sha(scenes.decodeAtlas(entry.id).rgba) !== sha(atlas.rgba)) {
    throw Error(`non-deterministic atlas ${entry.id}`);
  }
}
if (atlasHashes.size !== 11 || backdropHashes.size !== 11) {
  throw Error(`expected 11 distinct atlases and 11 distinct previews, got ${atlasHashes.size}/${backdropHashes.size}`);
}
if (sha(flash) !== beforeHash) throw Error('scene extraction mutated the flash image');
let unknownThrew = false;
try { scenes.decodeAtlas(999); } catch (_) { unknownThrew = true; }
if (!unknownThrew) throw Error('unknown region should throw');

// Fingerprint failures must fail closed instead of displaying wrong scenes.
const corruptedDna = new Uint8Array(flash);
corruptedDna[0x103000] ^= 0xFF;
if (openRegionScenes(corruptedDna) !== null) throw Error('corrupted DNA fingerprint was accepted');
// Reject shared map records that could read past their own seven-header group.
for (const id of [2284, 2291, 2298]) {
  const bad = flash.slice();
  const view = new DataView(bad.buffer);
  const pack = 0x111000 + view.getUint32(0x111024, true);
  const start = pack + view.getUint32(pack + id * 4, true);
  view.setUint32(start, 0xffffffff, true);
  if (openRegionScenes(bad)) throw Error('out-of-bounds shared map accepted');
  bad.set(flash);
  bad[start + 1048] ^= 1;
  if (openRegionScenes(bad)) throw Error('inconsistent shared map group accepted');
}
const zeros = new Uint8Array(0x1000000);
if (openRegionScenes(zeros) !== null) throw Error('zero image was accepted');
if (openRegionScenes(flash.subarray(0, 0x100000)) !== null) throw Error('truncated flash was accepted');

console.log('V9 region scene tests OK: 11/11 usable atlases, crop + fingerprints verified');
