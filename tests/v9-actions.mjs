// V9 real-pose action checks against a private local ROM.  No ROM bytes,
// sprites or rendered images are written into the repository.
import fs from 'node:fs';
import crypto from 'node:crypto';
import {
  openRomArt,
} from '../web/romart.js';
import {
  V9_ACTION_LABELS, V9_ACTION_GROUPS, V9_MISSING_ACTION_KEYS,
  characterActionInfo, characterActionFrames,
} from '../web/character-actions.js';

const ROM = process.env.V9_ROM;
if (!ROM) {
  console.log('SKIP: set V9_ROM to a local V9 H717 dump to run action checks');
  process.exit(0);
}
const raw = fs.readFileSync(ROM);
const flash = new Uint8Array(0x1000000);
flash.set(raw.subarray(0x1D040, 0x1D040 + 0xFF0000));
const art = openRomArt(flash);
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

// Labels are aligned to the Paramix Studio 1.7.8 BODY_POSE_MAP.  The ROM has
// no firmware strings, durations, loops or state machine for these poses.
if (V9_ACTION_LABELS[1] !== 'idle1' || V9_ACTION_LABELS[3] !== 'walk1' ||
    V9_ACTION_LABELS[14] !== 'dodge' || V9_ACTION_LABELS[20] !== 'idle2') {
  throw Error('BODY_POSE_MAP alignment changed');
}
if (V9_MISSING_ACTION_KEYS.join(',') !== 'jump,cry,angry,eat,sick,back,blink') {
  throw Error('requested-missing action list changed');
}
if (!V9_ACTION_GROUPS.some((group) => group.key === 'idle') ||
    !V9_ACTION_GROUPS.some((group) => group.key === 'all')) {
  throw Error('action groups missing');
}

// Every clean ordinary or sign-adult record gets all 20 big-bank poses.
const all = art.characters.filter((record) => record.stage >= 1 && record.stage <= 5);
let supported = 0;
let staticSign = 0;
for (const record of all) {
  const info = characterActionInfo(art, record.id);
  if (record.sign && record.sign.age !== 'adult') {
    if (info.supported || info.kind !== 'sign-static-only') {
      throw Error(`sign ${record.id} should be static-only`);
    }
    staticSign++;
    continue;
  }
  if (!info.supported) throw Error(`ordinary/adult record ${record.id} has no actions: ${info.reason}`);
  const valid = info.actions.filter((action) => action.valid);
  if (valid.length !== 20 ||
      valid.some((action) => action.label !== V9_ACTION_LABELS[action.index])) {
    throw Error(`record ${record.id} does not expose exactly actions 1..20`);
  }
  supported++;
}
if (supported !== 147 || staticSign !== 24) {
  throw Error(`expected 147 supported and 24 static-sign records, got ${supported}/${staticSign}`);
}
for (const id of [9000, 9001, 65535]) {
  if (characterActionInfo(art, id).supported) throw Error(`helper/nonexistent ${id} should not be supported`);
}
if (characterActionInfo(art, 2204).supported || characterActionInfo(art, 3204).supported) {
  throw Error('V9 sign Kid/Young must remain static-only');
}

// Real frames: sample every clean class and both request banks of data.
const samples = [
  [1000, 'egg/ordinary'], [1001, 'baby/ordinary'], [3005, 'young/ordinary'],
  [4018, 'adult/ordinary'], [4200, 'adult sign Aries'], [4211, 'adult sign Pisces'],
];
for (const [id] of samples) {
  const info = characterActionInfo(art, id);
  for (const group of ['idle', 'walk', 'all']) {
    const actions = info.groups.find((entry) => entry.key === group).actions;
    const rendered = characterActionFrames(art, id, actions, { color: 31 });
    if (!rendered.supported) throw Error(`record ${id} group ${group}: ${rendered.reason}`);
    if (rendered.frames.length !== actions.length) throw Error(`record ${id} group ${group} frame count`);
    for (const frame of rendered.frames) {
      if (frame.width !== rendered.width || frame.height !== rendered.height ||
          frame.width < 1 || frame.height < 1 ||
          frame.rgba.length !== rendered.width * rendered.height * 4) {
        throw Error(`record ${id} group ${group} frame dimensions`);
      }
      let opaque = 0;
      for (let i = 3; i < frame.rgba.length; i += 4) if (frame.rgba[i]) opaque++;
      if (opaque < 40) throw Error(`record ${id} action ${frame.action} is almost empty`);
    }
  }
}

// Body tint affects ordinary body/mouth layers, never fixed sign-adult art.
{
  const ordinary31 = characterActionFrames(art, 3005, [1], { color: 31 });
  const ordinary5 = characterActionFrames(art, 3005, [1], { color: 5 });
  if (ordinary31.tintApplied || !ordinary5.tintApplied) throw Error('ordinary tint flags wrong');
  if (sha(ordinary31.frames[0].rgba) === sha(ordinary5.frames[0].rgba)) throw Error('ordinary color tint did not change pose');
  const sign31 = characterActionFrames(art, 4200, [1], { color: 31 });
  const sign5 = characterActionFrames(art, 4200, [1], { color: 5 });
  if (sign31.tintApplied || sign5.tintApplied) throw Error('sign adult should not be tinted');
  if (sha(sign31.frames[0].rgba) !== sha(sign5.frames[0].rgba)) throw Error('sign art changed with body color');
}

// Stable figure bounds keep relative movement between groups, and real poses
// differ from one another (no icon substitution / fabricated fallback).
{
  const info = characterActionInfo(art, 3005);
  const groups = Object.fromEntries(info.groups.map((group) => [group.key, group.actions]));
  const idle = characterActionFrames(art, 3005, groups.idle, { color: 31 });
  const walk = characterActionFrames(art, 3005, groups.walk, { color: 31 });
  const allPoses = characterActionFrames(art, 3005, info.actions.map((action) => action.index), { color: 31 });
  if (idle.width !== walk.width || idle.height !== walk.height ||
      idle.width !== allPoses.width || idle.height !== allPoses.height) {
    throw Error('pose crops are not stable across groups');
  }
  const hashes = new Set(allPoses.frames.map((frame) => sha(frame.rgba)));
  if (hashes.size < 10) throw Error('too few distinct real poses');
  for (const frame of allPoses.frames) {
    if (frame.omittedLayerTypes.length) throw Error(`clean action ${frame.action} omitted layers`);
  }
}

// Type-16 extras (8x8) and rare type-3 underlays are valid layers and must be
// present in the corresponding poses (no skipped valid types).
{
  const baby = characterActionFrames(art, 1001, [5], { color: 31 });
  if (!baby.supported || baby.frames[0].omittedLayerTypes.length ||
      baby.frames[0].layerCount !== 4) {
    throw Error('type-16 pose was not rendered as a real 4-layer pose');
  }
  const rare = characterActionFrames(art, 4128, [8], { color: 31 });
  if (!rare.supported || rare.frames[0].omittedLayerTypes.length ||
      rare.frames[0].layerCount !== 5) {
    throw Error('type-3 pose was not rendered as a real 5-layer pose');
  }
}

// Invalid/unsupported requests fail closed and never substitute another pose.
{
  if (characterActionFrames(art, 1001, [21], { color: 31 }).supported) throw Error('action 21 accepted');
  if (characterActionFrames(art, 1001, [], { color: 31 }).supported) throw Error('empty sequence accepted');
  if (characterActionFrames(art, 1001, [1, 1], { color: 31 }).supported) throw Error('duplicate action accepted');
  if (characterActionFrames(art, 3204, [1], { color: 31 }).supported) throw Error('static sign accepted as animated');
}

console.log('V9 action pose tests OK: 147 clean records x 20 big-bank poses, 24 static sign records, real layer tint/crops');
