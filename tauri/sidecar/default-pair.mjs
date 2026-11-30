// T-31-ROOM round 8 (owner 16-11: "2 model trong hình model cũ và model quần áo mới là 2 model mặc định của Zumi luôn nhé").
// Zumi's TWO default models, both offered in the model picker out of the box: the new outfit first (a fresh profile starts on
// it), the 0910 look second. The pinned files sit in <resources>/assets/models (scripts/lib/default-vrm.cjs stages both).
//
// They are NOT a new kind of model for the host: picking one puts its file into the existing 'user' slot
// ({ userModelPath, model: 'user' }), exactly as "Back to default model" always did. So the Rust asset route (external/user.vrm,
// re-checked against settings) and the room pack's avatar (pack_host::current_avatar reads userModelPath) follow the pick with no
// change, and Electron, which does not use this module, keeps its one default. This module only shapes the list and the pick.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DEFAULT_MODELS } = require('../../src/main/default-model.js');

// Names come from each pin entry (default-model.js DEFAULT_MODELS: `label` and/or `labelKey`; the renderer's modelLabel prefers the key).
// The first entry also gets the picker's "(default)" suffix (isDefault).
// The settings key that records the one-time move onto the default outfit (migrateToDefault), holding that default's id.
export const MOVED_KEY = 'outfitMovedTo';
const samePath = (a, b) => path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase();

/** The pinned defaults present in `modelsDir`, in order. Present = a regular file of exactly the pinned size (the sha256 is checked on pick). */
export function presentDefaults(modelsDir, pins = DEFAULT_MODELS) {
  const out = [];
  for (const m of pins) {
    const file = path.join(modelsDir, m.file);
    let st = null;
    try { st = fs.lstatSync(file); } catch { /* absent */ }
    if (st && st.isFile() && st.size === m.bytes) out.push({ ...m, path: file });
  }
  return out;
}

/**
 * models:list with the defaults in front. `list` is models-core's answer ({ models, selected, bundledCount }).
 * The default whose file is in the 'user' slot right now carries that slot's url and stands in for the 'user' entry; the others
 * have no url until they are picked (the renderer loads a model only after models:select answered with the new list).
 */
export function withDefaultPair(list, { modelsDir, pins = DEFAULT_MODELS }) {
  const present = presentDefaults(modelsDir, pins);
  if (!present.length || !list || !Array.isArray(list.models)) return list;
  const user = list.models.find((m) => m && m.id === 'user');
  const active = user && user.path ? present.find((d) => samePath(d.path, user.path)) : null;
  const entries = present.map((d) => ({
    id: d.id, label: d.label || d.id, ...(d.labelKey ? { labelKey: d.labelKey } : {}), source: 'default', file: d.file, bytes: d.bytes, isDefault: d.id === pins[0].id,
    url: active === d ? user.url : null,
  }));
  return {
    ...list,
    models: [...entries, ...list.models.filter((m) => !(active && m.id === 'user'))],
    selected: active && list.selected === 'user' ? active.id : list.selected,
  };
}

/** Is `id` one of the defaults present in `modelsDir`? */
export const isDefaultId = (id, modelsDir, pins = DEFAULT_MODELS) => presentDefaults(modelsDir, pins).some((d) => d.id === id);

/**
 * models:select for a default: re-hash the file against its pin BEFORE any write, then { userModelPath, model: 'user' } only.
 * @returns {true | { error: 'missing' | 'unreadable' | 'sha_mismatch' }}
 */
export function pickDefault(id, { modelsDir, saveSettings, pins = DEFAULT_MODELS }) {
  const d = presentDefaults(modelsDir, pins).find((x) => x.id === id);
  if (!d) return { error: 'missing' };
  let sha;
  try { sha = crypto.createHash('sha256').update(fs.readFileSync(d.path)).digest('hex'); } catch { return { error: 'unreadable' }; }
  if (sha !== d.sha256) return { error: 'sha_mismatch' };
  saveSettings({ userModelPath: d.path, model: 'user' });
  return true;
}

// The same outfit at another path (an older install folder, a copied data dir): size first, then the pinned sha256.
function sameBytes(file, present) {
  let size;
  try { size = fs.statSync(file).size; } catch { return null; }
  const bySize = present.filter((d) => d.bytes === size);
  if (!bySize.length) return null;
  let sha;
  try { sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return null; }
  return bySize.find((d) => d.sha256 === sha) || null;
}

/**
 * T-31-A15 P3 (owner 22-11): a profile that sits on a bundled outfit which is no longer the default moves onto the default ONCE. The move is
 * recorded under MOVED_KEY with the default's id, so a later pick of an older outfit holds, and the next new default (one entry in front of
 * DEFAULT_MODELS) moves such profiles once more. A profile on its own VRM file keeps it (only the record is written, so a later pick of an
 * outfit is never undone); an empty profile is left to the first-run adoption. The default is re-hashed before any write (pickDefault).
 * Only a default that asks for it (`movesProfiles: true` on its DEFAULT_MODELS entry) moves anyone: until the new one-piece outfit lands with
 * the flag, nobody is moved and no record is written (T-31-A16-INT, 24-11: the owner keeps his outfit), so that outfit still moves him once.
 * @returns {'moved' | 'kept' | 'done-before' | 'off' | { error: 'missing' | 'unreadable' | 'sha_mismatch' }}
 */
export function migrateToDefault({ settings, saveSettings, modelsDir, pins = DEFAULT_MODELS }) {
  const s = (typeof settings === 'function' ? settings() : settings) || {};
  const target = pins[0];
  if (!target.movesProfiles) return 'off';
  if (s[MOVED_KEY] === target.id) return 'done-before';
  if (!s.userModelPath) return 'kept';
  const present = presentDefaults(modelsDir, pins);
  const on = s.model === 'user' ? present.find((d) => samePath(d.path, s.userModelPath)) || sameBytes(s.userModelPath, present) : null;
  if (!on || on.id === target.id) { saveSettings({ [MOVED_KEY]: target.id }); return 'kept'; }
  const picked = pickDefault(target.id, { modelsDir, saveSettings, pins });
  if (picked !== true) return picked; // the default is missing or changed: nothing written, the move waits for the next start
  saveSettings({ [MOVED_KEY]: target.id });
  return 'moved';
}
