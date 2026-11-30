'use strict';
// "Back to default model" (T-31 0.2.8, owner 20-10). MAIN owns the default: its file name and full sha256 are constants
// here, the renderer only sends a no-argument request. The handler re-hashes the file on disk and writes ONLY
// { userModelPath, model: 'user' } -- a refusal ({ error }) touches no setting, and API keys / every other key stay as
// they were (saveSettings merges). The installer ships the file as <resources>/models (afterPack, scripts/lib/default-vrm.cjs); looked for in, in order:
// $ZUMI_DEFAULT_MODEL_DIR, <app>/assets/models, <resources>/models. No machine-specific path lives in the code.
const path = require('node:path');
const DEFAULT_MODEL_FILE = 'zumi-default-0910.vrm';
// The original 0910 outfit anh chose on 09-10 (recipe look3-hs2-b; the mesh and textures byte-identical to that export), restored 26-11
// at the owner's word: "hix khôi phục áo ban đầu như model gốc cho anh càng làm càng dị thế này". The file is the alpha.4-alpha.9 default
// (VRM meta: 3K FOREST CO.,LTD, corporation). The later passes baked into it (16-11 outfit shading pass, 19-11 jacket re-weight and
// rebuild, c8b80938) are dropped; clothing fixes now go to the model QC sandbox (T-31-MODELQC), never into this pin.
const DEFAULT_MODEL_SHA256 = 'd1183bcf27bac3a587de7e383bcd8f6f4e0068e0a7c56653fa3e731e1460c372';
const DEFAULT_MODEL_BYTES = 9141588; // same file; the cheap pre-check before hashing (PIN-MANIFEST.json agrees, check:default-sample)
// T-31-ROOM round 8 (owner 16-11): Zumi has TWO default models, both offered out of the box: the new outfit first, this 0910 look
// second. The Tauri stage puts the two pinned files into assets/models (scripts/lib/default-vrm.cjs) and the sidecar offers them
// in the picker (tauri/sidecar/default-pair.mjs): picking one puts its file into the 'user' slot, as "Back to default model"
// always did, and a fresh profile adopts the first. Electron keeps its one default, the 0910 look above. check:default-pair
// holds the places together.
// T-31-A15 P3: the outfit list is data. Each entry carries its own picker name: `labelKey` (src/renderer/i18n.js, every language) or a plain
// `label` (owner words, CoS 16-11: "Zumi"). A new default outfit is ONE entry in front of this list, plus its pin in PIN-MANIFEST.json and its
// name key; the first entry is the default a fresh profile adopts and the one tauri/sidecar/default-pair.mjs migrateToDefault moves to.
const DEFAULT_MODELS = [
  // OSS-02 0.3.9 (owner 30-11, CHAT 41930, via CoS f4fa47cef11c): look5, the one-piece outfit (3ed377d7; Fable FABLE-FINAL GO in alpha.15), is
  // the FRESH-INSTALL default: "Thử bộ mới đi ... bộ mới này anh nhìn có vẻ sẽ ko bị lỗi tay khi cử động". Named in every language
  // (model.zumiLook5: en "Zumi One-piece", vi "Zumi Liền thân", zh "Zumi 连体装"; CoS bb4665b03881). No movesProfiles: a profile keeps the outfit it has (look4 or the 0910 look stay
  // selectable). shadingPass false: the file ships as Fable reviewed it, without the round-9 outfit shading pass (check-default-pair row 5).
  { id: 'zumi-look5', file: 'zumi-default-look5.vrm', sha256: '3ed377d7f3861481ddcdeb74136d29f493687e76e9be9c04a2de84244b1895fd', bytes: 8632520, label: 'Zumi One-piece', labelKey: 'model.zumiLook5', shadingPass: false },
  // look4 ("Zumi"): the default until 0.3.9 look5; selectable, kept bundled.
  { id: 'zumi-look4', file: 'zumi-default-look4.vrm', sha256: 'c4ced5acfe1f10f4771edc5d92a0b888e4ddac2779b737b3957be7c7de240bcc', bytes: 9137164, label: 'Zumi' },
  // shadingPass false (26-11 restore): the original 09-10 file, as anh chose it, without the 16-11 outfit shading pass.
  { id: 'zumi-look3', file: DEFAULT_MODEL_FILE, sha256: DEFAULT_MODEL_SHA256, bytes: DEFAULT_MODEL_BYTES, label: 'Zumi classic', labelKey: 'model.zumiClassic', shadingPass: false },
];
// Every byte-identity of the VRoid sample that may sit on a user's disk: the shipped file plus the earlier builds
// (0.2.7 authors "Zumia", locked 09-10; 3K FOREST file before the pixiv meta credit, 24-10; the pixiv-credit file of 0.2.8-0.3.0-alpha.3), which an already-installed
// copy can still have as its user model. All are the sample; keep every old sha so those copies are still recognised.
const KNOWN_SAMPLES = [
  { sha256: DEFAULT_MODEL_SHA256, bytes: DEFAULT_MODEL_BYTES },
  { sha256: 'c8b80938584339a78d880c85079696224dcdb9fad9c4ccaf1eae268715c034ff', bytes: 9363180 }, // the default of 0.3.5-alpha.9.11 to alpha.17 (19-11 jacket rebuild), before the 26-11 restore
  { sha256: 'f9574148bb070b3c8783e50557fa523786aa814110d8f42f572ebdaea1886f0a', bytes: 9363312 }, // the default of 0.3.5-alpha.9.9 and 9.10 (round 9), before the 9.11 jacket rebuild
  { sha256: '310203381f11d5c045af5f3f37ae300d3c400916edf3484ba78c30c6a7eab0f1', bytes: 9141592 },
  { sha256: '7b28695a81cf53cd878ac25d19bd6c56e4310a50453968f4cdbd93234ec3d240', bytes: 9142044 },
  { sha256: 'd01f7273cd8480d28252bfac8f907d070bc10a8731e1b4def224c18387de4e8a', bytes: 9142032 },
];

// Is this file the bundled sample (current or 0.2.7 build)? Identity is the BYTES (size, then sha256 against KNOWN_SAMPLES),
// never the name or folder: renaming or moving the file does not turn the sample into a user model. Sync + cached by
// path/mtime/size so listModels() can call it freely; the 9 MB hash runs only for a file of exactly a known size, once per change.
// samples / expectedSha256+expectedBytes are test seams (they replace the list); main.js never passes them.
function createDefaultSampleDetector({ fs, crypto, samples: samplesOverride, expectedSha256, expectedBytes }) {
  const samples = samplesOverride
    || (expectedSha256 !== undefined || expectedBytes !== undefined ? [{ sha256: expectedSha256, bytes: expectedBytes }] : KNOWN_SAMPLES);
  const cache = new Map();
  function isDefaultSample(file) {
    if (!file) return false;
    let st;
    try { st = fs.statSync(file); } catch { return false; }
    if (!st.isFile()) return false;
    const candidates = samples.filter((x) => x.bytes === st.size);
    if (!candidates.length) return false;
    const key = `${st.mtimeMs}:${st.size}`;
    const hit = cache.get(file);
    if (hit && hit.key === key) return hit.value;
    let value = false;
    try { const h = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); value = candidates.some((x) => x.sha256 === h); } catch { /* unreadable: not provably the sample, and not usable as a model either */ }
    cache.set(file, { key, value });
    return value;
  }
  return { isDefaultSample };
}

function defaultModelDirs({ env = {}, modelsDir, resourcesPath }) {
  return [env.ZUMI_DEFAULT_MODEL_DIR, modelsDir, resourcesPath && path.join(resourcesPath, 'models')].filter(Boolean);
}

// Streamed, so a 9 MB .vrm never blocks the main process.
function sha256File(fs, crypto, file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('error', reject);
    s.on('data', (c) => h.update(c));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

// The ONE resolution of the bundled default: first <dir>/zumi-default-0910.vrm found, re-hashed against the pin. Used by the
// "Back to default model" channel and by the first-run adoption below, so both accept exactly the same file.
// Returns { file } or { error: 'missing' | 'unreadable' | 'sha_mismatch' }.
async function resolveVerifiedDefault({ fs, crypto, dirs, wantSha = DEFAULT_MODEL_SHA256, wantFile = DEFAULT_MODEL_FILE }) {
  const file = dirs.map((d) => path.join(d, wantFile)).find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } });
  if (!file) return { error: 'missing' };
  let sha;
  try { sha = await sha256File(fs, crypto, file); } catch { return { error: 'unreadable' }; }
  if (sha !== wantSha) return { error: 'sha_mismatch' };
  return { file };
}

// deps: { ipcMain, fs, crypto, saveSettings, listModels, sayEvent, dirs: string[], expectedSha256? } -- expectedSha256 is a
// test seam only; main.js never passes it, so production always pins DEFAULT_MODEL_SHA256.
function registerRestoreDefault(deps) {
  const { ipcMain, fs, crypto, saveSettings, listModels, sayEvent, dirs } = deps;
  const wantSha = deps.expectedSha256 || DEFAULT_MODEL_SHA256;
  // NO handler arguments are read: the channel can only ever restore the one locked file.
  ipcMain.handle('models:restore-default', async () => {
    const r = await resolveVerifiedDefault({ fs, crypto, dirs, wantSha });
    if (r.error) return { error: r.error };
    saveSettings({ userModelPath: r.file, model: 'user' });
    sayEvent('look');
    return listModels();
  });
}

// First run (T-31 0.2.8): a profile whose settings.json has NO `model` key at all (never picked, never restored) starts on the
// bundled default instead of an empty stage. Same rule as rooms: only an absent key adopts. Any saved value -- a bundled id, 'user'
// (the user's own file OR an earlier default), even null, even when its file is gone -- is an explicit state and is never touched
// (a missing saved file keeps today's behaviour: no avatar until the user picks one). A test model (--model) skips it, and a
// bundled manifest default already gives an avatar, so neither is overridden. A missing/changed default file changes nothing.
// Returns 'adopted' | 'kept' | { error }.
// `first`: { file, sha256 } of the default to adopt instead (round 8, Tauri: the first of the pair); when that file is not there the
// 0910 look is adopted as before.
async function adoptDefaultIfNoModelKey({ fs, crypto, loadSettings, saveSettings, listModels, dirs, hasTestModel = false, expectedSha256, first = null }) {
  if (Object.prototype.hasOwnProperty.call(loadSettings(), 'model')) return 'kept';
  if (hasTestModel || listModels().selected) return 'kept';
  let r = first ? await resolveVerifiedDefault({ fs, crypto, dirs, wantSha: first.sha256, wantFile: first.file }) : { error: 'missing' };
  if (r.error === 'missing') r = await resolveVerifiedDefault({ fs, crypto, dirs, wantSha: expectedSha256 || DEFAULT_MODEL_SHA256 });
  if (r.error) return { error: r.error };
  saveSettings({ userModelPath: r.file, model: 'user' });
  return 'adopted';
}

module.exports = { DEFAULT_MODEL_FILE, DEFAULT_MODEL_SHA256, DEFAULT_MODEL_BYTES, DEFAULT_MODELS, KNOWN_SAMPLES, defaultModelDirs, registerRestoreDefault, adoptDefaultIfNoModelKey, createDefaultSampleDetector };
