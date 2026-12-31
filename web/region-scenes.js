// Read-only V9 region backdrop extraction from a user-supplied flash image.
//
// V9 has eleven terrain atlases. Land, Water and Sky use shared payloads.
// The decoder verifies the group before following any tile offsets.
//
// The five added atlases are custom assets already present in the V9 ROM
// (V2-lineage replacements of native map slots); they are not official
// independent artwork.  No pixels, palettes or images are shipped here.  The
// 128x128 crop is a terrain-layer preview, not a complete gameplay frame:
// pets, weather, interactive scenery and HUD are composed at runtime.

import { openRomArt, rgb565ToRgb } from './romart.js';

const FLASH_SIZE = 0x1000000;
const DNA_TABLE = 0x103000;
const NATIVE_TABLE = 0x0A3E06;
const ALTERNATE_TABLE = 0x10F200;
const HOOK_TABLE = 0x102800;
const DNA_ICON_IDS = Object.freeze([1184, 1185, 1180, 1165, 1166, 1167, 1183, 1189, 1158, 1185, 1171]);
const PREVIEW_CROP = Object.freeze([0, 173, 128, 128]);

const u16 = (bytes, offset) => bytes[offset] | (bytes[offset + 1] << 8);

// Table rows and the base composite selected by the V9 picker / V7-V9 hook.
// The base-composite chain is then resolved through ARC2 data tables 4 and 5.
const BASE_ROWS = Object.freeze([
  { id: 0, key: 'tropical', name: 'Tropical', table: 'hook', row: 0, baseComposite: 788, mapSprite: 1134,
    status: 'available', provenance: 'native', selection: { field: 0, group: 0, extraIndex: 0 } },
  { id: 1, key: 'glacier', name: 'Glacier', table: 'native', row: 2, baseComposite: 821, mapSprite: 1148,
    status: 'available', provenance: 'native', selection: { field: 1, group: 0, extraIndex: 0 } },
  { id: 2, key: 'forest', name: 'Forest', table: 'native', row: 4, baseComposite: 755, mapSprite: 1120,
    status: 'available', provenance: 'native', selection: { field: 2, group: 0, extraIndex: 0 } },
  { id: 3, key: 'land', name: 'Land', table: 'alternate', row: 0, baseComposite: 1626, mapSprite: 2284,
    status: 'available', provenance: 'native', selection: { field: 0, group: 1, extraIndex: 0 } },
  { id: 4, key: 'water', name: 'Water', table: 'alternate', row: 2, baseComposite: 1635, mapSprite: 2291,
    status: 'available', provenance: 'native', selection: { field: 1, group: 1, extraIndex: 0 } },
  { id: 5, key: 'sky', name: 'Sky', table: 'alternate', row: 4, baseComposite: 1644, mapSprite: 2298,
    status: 'available', provenance: 'native', selection: { field: 2, group: 1, extraIndex: 0 } },
  { id: 6, key: 'sakura', name: 'Sakura', table: 'hook', row: 1, baseComposite: 789, mapSprite: 1132,
    status: 'available', provenance: 'custom-derived', selection: { field: 0, group: 0, extraIndex: 1 } },
  { id: 7, key: 'ocean', name: 'Ocean', table: 'hook', row: 2, baseComposite: 790, mapSprite: 1133,
    status: 'available', provenance: 'custom-derived', selection: { field: 0, group: 0, extraIndex: 2 } },
  { id: 8, key: 'star-forest', name: 'Star Forest', table: 'hook', row: 3, baseComposite: 793, mapSprite: 1136,
    status: 'available', provenance: 'custom-derived', selection: { field: 0, group: 0, extraIndex: 3 } },
  { id: 9, key: 'snow-village', name: 'Snow Village', table: 'hook', row: 4, baseComposite: 795, mapSprite: 1137,
    status: 'available', provenance: 'custom-derived', selection: { field: 0, group: 0, extraIndex: 4 } },
  { id: 10, key: 'future-city', name: 'Future City', table: 'hook', row: 5, baseComposite: 796, mapSprite: 1138,
    status: 'available', provenance: 'custom-derived', selection: { field: 0, group: 0, extraIndex: 5 } },
]);

const sceneCache = new WeakMap();

function validateTables(bytes, art) {
  if (!bytes || bytes.length !== FLASH_SIZE) return false;
  for (let region = 0; region < 11; region++) {
    if (u16(bytes, DNA_TABLE + region * 2) !== DNA_ICON_IDS[region]) return false;
  }
  const tableAddress = (name) => (
    name === 'native' ? NATIVE_TABLE : name === 'alternate' ? ALTERNATE_TABLE : HOOK_TABLE
  );
  const t4 = art.tables[4];
  const t5 = art.tables[5];
  if (!Number.isInteger(t4) || !Number.isInteger(t5) ||
      t4 < 0 || t5 < 0 || t4 + 2 > FLASH_SIZE || t5 + 2 > FLASH_SIZE) return false;
  for (const row of BASE_ROWS) {
    const address = tableAddress(row.table);
    if (address + row.row * 32 + 32 > FLASH_SIZE) return false;
    if (u16(bytes, address + row.row * 32) !== row.baseComposite) return false;
    const start = u16(bytes, t4 + row.baseComposite * 2);
    const end = u16(bytes, t4 + (row.baseComposite + 1) * 2);
    if (!(end > start && end - start >= 4)) return false;
    if (t5 + end * 2 > FLASH_SIZE) return false;
    const words = [];
    for (let i = start; i < start + 4; i++) words.push(u16(bytes, t5 + i * 2));
    if (words[0] !== 0x1007 || words[1] !== 64 || words[2] !== 64 ||
        words[3] !== row.mapSprite) return false;
    if (row.mapSprite >= art.spriteCount) return false;
  }
  return true;
}

function paintAtlas(cell) {
  if (cell.w !== 512 || cell.h !== 512 ||
      cell.palette565.length < 256 ||
      cell.indices.length !== 512 * 512) {
    throw new Error('region-scenes: backdrop is not a 512x512 8bpp atlas');
  }
  const palette = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const [r, g, b] = rgb565ToRgb(cell.palette565[i]);
    palette[i * 3] = r;
    palette[i * 3 + 1] = g;
    palette[i * 3 + 2] = b;
  }
  const rgba = new Uint8ClampedArray(512 * 512 * 4);
  for (let i = 0; i < cell.indices.length; i++) {
    const index = cell.indices[i];
    const out = i * 4;
    rgba[out] = palette[index * 3];
    rgba[out + 1] = palette[index * 3 + 1];
    rgba[out + 2] = palette[index * 3 + 2];
    rgba[out + 3] = 255;
  }
  return rgba;
}

function cropBackdrop(atlasRgba) {
  const [x0, y0, width, height] = PREVIEW_CROP;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const source = ((y0 + y) * 512 + x0) * 4;
    rgba.set(atlasRgba.subarray(source, source + width * 4), y * width * 4);
  }
  return rgba;
}

/**
 * Verify and return the V9 scene catalog plus lazy atlas decoders.
 * Returns null for another firmware, a truncated image or an unexpected map
 * chain.  The returned pixel arrays are derived only from the supplied ROM
 * and are never persisted by this module.
 */
export function openRegionScenes(flashImage) {
  if (!flashImage || flashImage.length !== FLASH_SIZE) return null;
  if (sceneCache.has(flashImage)) return sceneCache.get(flashImage);
  let bytes;
  let art;
  try {
    bytes = flashImage;
    art = openRomArt(bytes);
    if (!validateTables(bytes, art)) return null;
  } catch (_) {
    return null;
  }
  const cells = new Map();
  const atlases = new Map();
  const backdrops = new Map();
  const catalog = BASE_ROWS.map((row) => {
    const customTerrain = row.provenance === 'custom-derived';
    return {
      id: row.id,
      key: row.key,
      name: row.name,
      status: row.status,
      provenance: row.provenance,
      reason: row.reason || null,
      table: row.table,
      row: row.row,
      baseComposite: row.baseComposite,
      mapSprite: row.mapSprite,
      selection: { ...row.selection },
      preview: row.status === 'available'
        ? { kind: 'terrain-preview', crop: [...PREVIEW_CROP], width: 128, height: 128 }
        : null,
      // V2-lineage atlas builders place the only 128x128 terrain artwork at
      // PREVIEW_CROP and fill the remaining 512x512 tile-sheet frames with
      // duplicated rows/columns and synthetic padding.  Those frames are not
      // gameplay scenes; only native sheets should be presented as tile atlases.
      fullMap: row.status === 'available'
        ? (customTerrain
          ? { kind: 'terrain-window', width: 128, height: 128, crop: [...PREVIEW_CROP] }
          : { kind: 'tile-atlas', width: 512, height: 512 })
        : null,
    };
  });
  const byId = new Map(catalog.map((entry) => [entry.id, entry]));

  function cellFor(entry) {
    if (!cells.has(entry.id)) {
      let cell;
      try {
        cell = art.decodeSpriteCell(entry.mapSprite, 0);
      } catch (_) {
        cell = null;
      }
      if (!cell) throw new Error(`region-scenes: cannot decode map sprite ${entry.mapSprite}`);
      cells.set(entry.id, cell);
    }
    return cells.get(entry.id);
  }

  // Decode dimensions once during validation so a later UI call cannot get a
  // half-usable catalog.
  try {
    for (const row of BASE_ROWS) {
      if (row.status !== 'available') continue;
      const cell = cellFor(row);
      if (cell.w !== 512 || cell.h !== 512 || cell.palette565.length < 256 ||
          cell.indices.length !== 512 * 512) return null;
    }
  } catch (_) {
    return null;
  }

  function atlasFor(entry) {
    if (entry.status !== 'available') return null;
    if (!atlases.has(entry.id)) {
      const rgba = paintAtlas(cellFor(entry));
      atlases.set(entry.id, rgba);
    }
    return atlases.get(entry.id);
  }

  const scenes = {
    flash: bytes,
    catalog,
    /** 512x512 RGBA tile atlas. */
    decodeAtlas(regionId) {
      const entry = byId.get(regionId);
      if (!entry) throw new RangeError('region-scenes: unknown region id');
      const rgba = atlasFor(entry);
      if (!rgba) return null;
      return {
        region: entry.id, mapSprite: entry.mapSprite,
        width: 512, height: 512, rgba: rgba.slice(), kind: 'tile-atlas',
      };
    },
    /**
     * 128x128 crop (0,173)-(128,301) of the tile atlas.  This is the clean
     * terrain layer only; it is not a screenshot of a complete game frame.
     */
    decodeBackdrop(regionId) {
      const entry = byId.get(regionId);
      if (!entry) throw new RangeError('region-scenes: unknown region id');
      if (entry.status !== 'available') return null;
      if (!backdrops.has(entry.id)) backdrops.set(entry.id, cropBackdrop(atlasFor(entry)));
      return {
        region: entry.id, mapSprite: entry.mapSprite,
        width: 128, height: 128, rgba: backdrops.get(entry.id).slice(),
        kind: 'terrain-preview', crop: [...PREVIEW_CROP],
      };
    },
  };
  sceneCache.set(flashImage, scenes);
  return scenes;
}
