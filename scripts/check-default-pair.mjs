// T-31-ROOM round 8 (owner 16-11: "2 model trong hình model cũ và model quần áo mới là 2 model mặc định của Zumi luôn nhé").
// Zumi ships TWO default models, both selectable out of the box: the new outfit first (the one a fresh profile starts on), the
// 0910 look second. Both carry the outfit shading pass (tools/outfit-shade/shade_pass.py): material values checked here.
//   - the Tauri stage puts the two pinned files into assets/models and the sidecar offers them in front of the model list
//     (tauri/sidecar/default-pair.mjs); picking one puts its file into the 'user' slot, so the asset route and the room pack's
//     avatar follow with no host change; assets/models/models.json stays empty (no bundled-manifest model);
//   - a fresh profile adopts the first; a pick of the second holds; a changed file is refused before any write;
//   - the bundle gate refuses a stage without either file;
//   - "Back to default model" hides while the picker already offers the defaults; Electron keeps its one default.
//   node scripts/check-default-pair.mjs   (plain Node; needs the two source files of the owner build, like check:rig)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => { if (cond) pass++; else fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${!cond && detail ? '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`); };
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const tmp = fs.mkdtempSync(path.join(process.env.CHECK_TMP_BASE || os.tmpdir(), 'zumi-pair-'));
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp only */ } });

const dm = require('../src/main/default-model.js');
const vrmLib = require('./lib/default-vrm.cjs');
const { createModels } = require('../src/main/models-core.js');
const pin = JSON.parse(fs.readFileSync(path.join(ROOT, 'resources-pinned/default-model/PIN-MANIFEST.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/models/models.json'), 'utf8'));
const pairMod = await import('../tauri/sidecar/default-pair.mjs').catch(() => ({}));
const bootMod = await import('../tauri/sidecar/default-model-boot.mjs');
const LOOK4 = 'zumi-default-look4.vrm', LOOK3 = 'zumi-default-0910.vrm';

// ---- 1. the pair is pinned once and the places agree ----
const pair = Array.isArray(dm.DEFAULT_MODELS) ? dm.DEFAULT_MODELS : [];
// T-31-A15 P3: the outfit list is data. A new default outfit (P5) is one entry in FRONT of this list plus its pin and its name key; nothing else
// changes. look4 and the 0910 look stay selectable behind it, the 0910 look last.
const look3 = pair.find((m) => m.id === 'zumi-look3'), look4 = pair.find((m) => m.id === 'zumi-look4');
ok(pair.length >= 2 && look4 && look4.file === LOOK4 && look3 && look3.file === LOOK3 && pair[pair.length - 1] === look3 && new Set(pair.map((m) => m.id)).size === pair.length && new Set(pair.map((m) => m.file)).size === pair.length,
  'default-model.js DEFAULT_MODELS: every bundled outfit once, the default first, look4 and the 0910 look in it, the 0910 look last', pair.map((m) => m.file));
ok(look3 && look3.sha256 === dm.DEFAULT_MODEL_SHA256 && look3.bytes === dm.DEFAULT_MODEL_BYTES && dm.DEFAULT_MODEL_FILE === LOOK3, 'the 0910 look is the file "Back to default model" restores (Electron keeps its one default)');
ok(pair.every((m) => (typeof m.label === 'string' && m.label.trim()) || typeof m.labelKey === 'string'), 'every outfit entry carries its own name (label or labelKey): the picker has no name table of its own', pair.map((m) => [m.id, m.label, m.labelKey]));
const pins = [pin, ...(Array.isArray(pin.pair) ? pin.pair : [])];
ok(pins.length === pair.length && pair.every((m) => pins.some((p) => p.file === m.file && p.sha256 === m.sha256 && p.bytes === m.bytes)), 'PIN-MANIFEST.json pins exactly the listed outfits (size + sha256)', pins.map((p) => [p.file, p.bytes]));
ok(Array.isArray(manifest.models) && manifest.models.length === 0, 'assets/models/models.json stays empty: the defaults are not bundled-manifest models');
ok(dm.KNOWN_SAMPLES.some((x) => x.sha256 === 'd1183bcf27bac3a587de7e383bcd8f6f4e0068e0a7c56653fa3e731e1460c372' && x.bytes === 9141588) && dm.KNOWN_SAMPLES.some((x) => x.sha256 === dm.DEFAULT_MODEL_SHA256),
  'the 0910 look before the shading pass is still recognised as the sample on a user\'s disk');

// ---- 2. the picker: both offered out of the box, a fresh profile starts on the first, a pick holds ----
const dir = path.join(tmp, 'models'); fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'models.json'), JSON.stringify(manifest));
const A4 = crypto.randomBytes(3000), A3 = crypto.randomBytes(2000);
fs.writeFileSync(path.join(dir, LOOK4), A4); fs.writeFileSync(path.join(dir, LOOK3), A3);
const names = (m) => (m ? { label: m.label, labelKey: m.labelKey } : {}); // the shipped entries' own names (section 1), on stand-in bytes
const fake = [{ id: 'zumi-look4', file: LOOK4, sha256: sha(A4), bytes: A4.length, ...names(look4) }, { id: 'zumi-look3', file: LOOK3, sha256: sha(A3), bytes: A3.length, ...names(look3) }];
let settings = {}; const saved = [];
const save = (patch) => { saved.push(patch); settings = { ...settings, ...patch }; };
const core = createModels({ modelsDir: dir, loadSettings: () => settings, urlPrefix: 'app://zumi/' });
const has = typeof pairMod.withDefaultPair === 'function' && typeof pairMod.pickDefault === 'function';
ok(has, 'tauri/sidecar/default-pair.mjs exports withDefaultPair and pickDefault');
const listNow = () => (has ? pairMod.withDefaultPair(core.listModels(), { modelsDir: dir, pins: fake }) : core.listModels());
let list = listNow();
ok(list.models.slice(0, 2).map((m) => m.id).join() === 'zumi-look4,zumi-look3' && list.models.slice(0, 2).every((m) => m.source === 'default') && list.models[0].isDefault === true && list.models[1].isDefault !== true,
  'models:list offers both defaults in front, the new outfit first and marked default', list.models.map((m) => [m.id, m.source]));
ok(list.selected === null && list.models.length === 2, 'a fresh profile has nothing selected yet and no user entry', [list.selected, list.models.length]);
const adopt = await dm.adoptDefaultIfNoModelKey({ fs, crypto, loadSettings: () => settings, saveSettings: save, listModels: listNow, dirs: [dir], first: fake[0] });
list = listNow();
ok(adopt === 'adopted' && settings.model === 'user' && path.basename(settings.userModelPath || '') === LOOK4 && list.selected === 'zumi-look4' && list.models.length === 2 && typeof list.models[0].url === 'string' && /external\/user\.vrm/.test(list.models[0].url),
  'first start adopts the new outfit into the user slot; the list shows it selected, with the slot\'s url, and no separate user entry', { adopt, selected: list.selected, n: list.models.length, url: list.models[0] && list.models[0].url });
ok(has && pairMod.pickDefault('zumi-look3', { modelsDir: dir, saveSettings: save, pins: fake }) === true && path.basename(settings.userModelPath) === LOOK3 && settings.model === 'user' && listNow().selected === 'zumi-look3',
  'picking the 0910 look puts its file into the user slot and holds', settings);
const keys = saved.flatMap((x) => Object.keys(x)).filter((k) => k !== 'userModelPath' && k !== 'model');
ok(keys.length === 0, 'picks write userModelPath and model only', keys);
fs.writeFileSync(path.join(dir, LOOK4), crypto.randomBytes(3000)); // same size, other bytes
const before = JSON.stringify(settings);
const refused = has ? pairMod.pickDefault('zumi-look4', { modelsDir: dir, saveSettings: save, pins: fake }) : null;
ok(refused && refused.error === 'sha_mismatch' && JSON.stringify(settings) === before, 'a changed file under a default\'s name is refused before any write', refused);
fs.writeFileSync(path.join(dir, LOOK4), A4);
const own = path.join(tmp, 'my-own.vrm'); fs.writeFileSync(own, crypto.randomBytes(500));
settings = { model: 'user', userModelPath: own };
list = listNow();
ok(list.selected === 'user' && list.models.map((m) => m.id).join() === 'zumi-look4,zumi-look3,user' && list.models[0].url === null, 'a user\'s own model stays selected, listed after the two defaults (which carry no url until picked)', list.models.map((m) => m.id));
fs.rmSync(path.join(dir, LOOK4)); settings = {};
list = listNow();
ok(list.models.map((m) => m.id).join() === 'zumi-look3', 'without the first file only the 0910 look is offered', list.models.map((m) => m.id));
const adopt2 = await dm.adoptDefaultIfNoModelKey({ fs, crypto, loadSettings: () => settings, saveSettings: save, listModels: listNow, dirs: [dir], first: fake[0], expectedSha256: sha(A3) });
ok(adopt2 === 'adopted' && path.basename(settings.userModelPath || '') === LOOK3, 'and a fresh profile then adopts the 0910 look, as before the pair', adopt2);
ok(/first: expectedSha256 \? null : DEFAULT_MODELS\[0\]/.test(fs.readFileSync(path.join(ROOT, 'tauri/sidecar/default-model-boot.mjs'), 'utf8')) && typeof bootMod.adoptDefaultOnBoot === 'function', 'the sidecar\'s first-run adoption asks for the first of the pair');
const lib = fs.readFileSync(path.join(ROOT, 'tauri/sidecar/library.mjs'), 'utf8'), br = fs.readFileSync(path.join(ROOT, 'tauri/sidecar/boot-reads.mjs'), 'utf8');
ok(/picked\.source === 'default'/.test(lib) && /boot\.pickDefaultModel\(id\)/.test(lib) && /withDefaultPair\(appUrls\(models\.listModels\(\)\)/.test(br), 'models:list and models:select in the sidecar go through the pair');

// ---- 2b. the names in the picker (CoS 16-11): "Zumi", and "Zumi cổ điển" (vi) / "Zumi classic" (en) ----
const { TABLES } = await import('../src/renderer/i18n.js');
const { modelLabel, pickerLabelKey } = await import('../src/renderer/default-model.js');
fs.writeFileSync(path.join(dir, LOOK4), A4); settings = {};
const named = listNow().models;
const tr = (lang) => (key) => TABLES[lang][key];
ok(named.length === 2 && modelLabel(named[0], tr('vi')) === 'Zumi' && modelLabel(named[0], tr('en')) === 'Zumi', 'the new outfit is named "Zumi" in every language', named[0]);
ok(named.length === 2 && named[1].labelKey === 'model.zumiClassic' && modelLabel(named[1], tr('vi')) === 'Zumi cổ điển' && modelLabel(named[1], tr('en')) === 'Zumi classic',
  'the 0910 look is named "Zumi cổ điển" in Vietnamese and "Zumi classic" in English', named[1] && [named[1].labelKey, named[1].label]);
ok(Object.keys(TABLES).every((l) => typeof TABLES[l]['model.zumiClassic'] === 'string' && TABLES[l]['model.zumiClassic'].trim() !== ''), 'every language table has the name', Object.keys(TABLES));

// ---- 2c. T-31-A15 P3 (owner 22-11: "anh cũng chưa swap được bộ quần áo khác"): a third outfit in front is listed with the others, by its own name ----
{
  const C = crypto.randomBytes(2500);
  fs.writeFileSync(path.join(dir, 'zumi-default-look5.vrm'), C); fs.writeFileSync(path.join(dir, LOOK4), A4);
  const three = [{ id: 'zumi-look5', file: 'zumi-default-look5.vrm', sha256: sha(C), bytes: C.length, labelKey: 'model.zumiTest', movesProfiles: true }, { ...fake[0], label: 'Zumi' }, { ...fake[1], labelKey: 'model.zumiClassic' }];
  settings = {};
  const l3 = has ? pairMod.withDefaultPair(core.listModels(), { modelsDir: dir, pins: three }) : { models: [] };
  ok(l3.models.map((m) => m.id).join() === 'zumi-look5,zumi-look4,zumi-look3' && l3.models[0].isDefault === true && l3.models.filter((m) => m.isDefault).length === 1,
    'three outfits are listed in pin order, the first one marked default and only it', l3.models.map((m) => [m.id, m.isDefault]));
  ok(l3.models[0] && l3.models[0].labelKey === 'model.zumiTest' && l3.models[1].label === 'Zumi' && l3.models[2].labelKey === 'model.zumiClassic', 'each outfit is named from its own entry', l3.models.map((m) => [m.id, m.label, m.labelKey]));
  const pickerKey = typeof pickerLabelKey === 'function' ? pickerLabelKey(l3.models) : null;
  ok(pickerKey === 'zumi.outfitLabel', 'with the bundled outfits listed the picker is labelled as outfits', pickerKey);
  ok(typeof pickerLabelKey === 'function' && pickerLabelKey([{ id: 'user', source: 'user' }]) === 'zumi.modelLabel', 'with only a user model (Electron, a public build) it stays "Model"');
  ok(TABLES.vi['zumi.outfitLabel'] === 'Trang phục' && TABLES.en['zumi.outfitLabel'] === 'Outfit' && Object.keys(TABLES).every((l) => TABLES[l]['zumi.outfitLabel'] && TABLES[l]['zumi.outfitPickerAria']),
    'the outfit label exists in every language ("Trang phục" / "Outfit")', Object.keys(TABLES).map((l) => [l, TABLES[l]['zumi.outfitLabel']]));

  // ---- 2d. the one-time move onto the default outfit ----
  const mig = pairMod.migrateToDefault;
  ok(typeof mig === 'function', 'tauri/sidecar/default-pair.mjs exports migrateToDefault');
  if (typeof mig === 'function') {
    const run = () => mig({ settings, saveSettings: save, modelsDir: dir, pins: three });
    settings = { model: 'user', userModelPath: path.join(dir, LOOK3), uiLang: 'vi' };
    const r1 = run();
    ok(r1 === 'moved' && path.basename(settings.userModelPath) === 'zumi-default-look5.vrm' && settings.model === 'user' && settings.outfitMovedTo === 'zumi-look5' && settings.uiLang === 'vi',
      'a profile on a bundled outfit that is not the default moves onto the default once, and records it', { r1, settings });
    pairMod.pickDefault('zumi-look3', { modelsDir: dir, saveSettings: save, pins: three });
    const r2 = run();
    ok(r2 === 'done-before' && path.basename(settings.userModelPath) === LOOK3, 'a later pick of an older outfit holds: the move never runs twice', { r2, file: path.basename(settings.userModelPath) });
    const copied = path.join(tmp, 'old-install', LOOK3); fs.mkdirSync(path.dirname(copied), { recursive: true }); fs.writeFileSync(copied, A3);
    settings = { model: 'user', userModelPath: copied };
    const rc = run();
    ok(rc === 'moved' && path.basename(settings.userModelPath) === 'zumi-default-look5.vrm', 'the same bundled outfit at another path (an older install folder) is recognised by its bytes and moved', { rc, file: settings.userModelPath });
    settings = { model: 'user', userModelPath: own };
    const r3 = run();
    ok(r3 === 'kept' && settings.userModelPath === own && settings.model === 'user', 'a profile on its own VRM file keeps it', { r3, settings });
    settings = { model: 'user', userModelPath: path.join(dir, 'zumi-default-look5.vrm') };
    ok(run() === 'kept' && settings.outfitMovedTo === 'zumi-look5', 'a profile already on the default keeps it and is marked done');
    settings = {};
    ok(run() === 'kept' && !settings.userModelPath, 'a fresh profile is left to the first-run adoption');
    fs.writeFileSync(path.join(dir, 'zumi-default-look5.vrm'), crypto.randomBytes(2500)); // same size, other bytes
    settings = { model: 'user', userModelPath: path.join(dir, LOOK4) };
    const r6 = run();
    ok(r6 && r6.error === 'sha_mismatch' && path.basename(settings.userModelPath) === LOOK4 && settings.outfitMovedTo === undefined, 'a changed default file is refused before any write and the move waits for the next start', { r6, settings });
    fs.rmSync(path.join(dir, 'zumi-default-look5.vrm'));
    // T-31-A16-INT (CoS 24-11: the new one-piece outfit is not in this build; keep anh's current outfit): only a default that asks for the
    // move (movesProfiles) moves profiles. The shipped first entry is look4, which does not: a profile on look3 stays on it and no marker is
    // written, so the one-piece default, when it lands with the flag, still moves it once.
    ok(!pair[0].movesProfiles, 'the shipped default (DEFAULT_MODELS[0]) does not ask profiles to move onto it', pair[0] && pair[0].id);
    const shipped = [{ ...fake[0], movesProfiles: pair[0].movesProfiles }, fake[1]];
    settings = { model: 'user', userModelPath: path.join(dir, LOOK3), uiLang: 'vi' };
    const r7 = mig({ settings, saveSettings: save, modelsDir: dir, pins: shipped });
    ok(r7 === 'off' && path.basename(settings.userModelPath) === LOOK3 && settings.outfitMovedTo === undefined,
      'a default without movesProfiles moves nobody and writes no marker (his look3 stays)', { r7, settings });
  }
  const bootSrc = fs.readFileSync(path.join(ROOT, 'tauri/sidecar/default-model-boot.mjs'), 'utf8'), mainSrc = fs.readFileSync(path.join(ROOT, 'tauri/sidecar/main.mjs'), 'utf8');
  ok(/migrateToDefault\(/.test(bootSrc) && /migrateOutfitOnBoot\(/.test(mainSrc) && mainSrc.indexOf('migrateOutfitOnBoot(') > mainSrc.indexOf('adoptDefaultOnBoot({'), 'the sidecar runs the move at start, after the first-run adoption and before the first request');
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/migration/data-schema.json'), 'utf8'));
  ok((schema.settingsKeys || []).some((k) => k.key === 'outfitMovedTo'), 'docs/migration/data-schema.json documents the outfitMovedTo key');
}

// ---- 2e. OSS-02 0.3.9 look5 default (owner 30-11, CHAT 41930: "Thử bộ mới đi bộ cũ cho vào marketplace để thay đổi lại nếu cần bộ mới
// này anh nhìn có vẻ sẽ ko bị lỗi tay khi cử động"; CoS f4fa47cef11c): look5, the one-piece outfit, is the first entry (the fresh-install
// default) under a real name in every language; look4 ("Zumi") and the 0910 look ("Zumi classic") stay bundled and selectable. Pins are
// unchanged and nobody is moved: a profile keeps the outfit it has. On the SHIPPED list (DEFAULT_MODELS), with stand-in bytes per entry.
// (Was alpha.15 final, CoS fadbfe3adaa8 B: look5 third and named "Bộ thử 5".)
{
  const L4_SHA = 'c4ced5acfe1f10f4771edc5d92a0b888e4ddac2779b737b3957be7c7de240bcc', L3_SHA = 'd1183bcf27bac3a587de7e383bcd8f6f4e0068e0a7c56653fa3e731e1460c372'; // 26-11 restore: the original 09-10 outfit (was c8b80938, the 9.11 jacket file)
  ok(pair.map((m) => m.id).join() === 'zumi-look5,zumi-look4,zumi-look3', 'look5 default: three outfits, look5 first (the fresh-install default), look4, the 0910 look last', pair.map((m) => m.id));
  const l5 = pair.find((m) => m.id === 'zumi-look5');
  ok(l5 && l5.file === 'zumi-default-look5.vrm' && /^[0-9a-f]{64}$/.test(l5.sha256 || '') && l5.bytes > 0 && pins.some((p) => p.file === l5.file && p.sha256 === l5.sha256 && p.bytes === l5.bytes),
    'look5 is pinned like the others (file, size, sha256 in default-model.js and PIN-MANIFEST.json)', l5);
  ok(look4 && look4.sha256 === L4_SHA && look4.bytes === 9137164 && look3 && look3.sha256 === L3_SHA && look3.bytes === 9141588, 'look4 keeps its pin (c4ced5ac...); look3 is the original 09-10 outfit (d1183bcf..., restored 26-11)', [look4 && look4.sha256, look3 && look3.sha256]);
  ok(pair.every((m) => !m.movesProfiles), 'no outfit asks profiles to move (nothing changes silently)', pair.filter((m) => m.movesProfiles).map((m) => m.id));
  ok(l5 && l5.labelKey && Object.keys(TABLES).every((l) => typeof TABLES[l][l5.labelKey] === 'string' && TABLES[l][l5.labelKey].trim() !== ''), 'look5 has its name in every language table', l5 && l5.labelKey);
  const NAME5 = { en: 'Zumi One-piece', vi: 'Zumi Liền thân', zh: 'Zumi 连体装' }; // CoS bb4665b03881 (anh QC pass 30-11)
  ok(l5 && l5.label === NAME5.en && Object.keys(TABLES).every((l) => TABLES[l][l5.labelKey] === NAME5[l]), 'look5 has its own name in every language (en "Zumi One-piece", vi "Zumi Liền thân", zh "Zumi 连体装"), no "Bộ thử 5" left', l5 && Object.keys(TABLES).map((l) => [l, TABLES[l][l5.labelKey]]));
  ok(Object.keys(TABLES).every((l) => !Object.values(TABLES[l]).includes('Bộ thử 5')), 'no language table still says "Bộ thử 5"');
  const d5 = path.join(tmp, 'final'); fs.mkdirSync(d5, { recursive: true });
  const bytesOf = {}; const shipped = pair.map((m, i) => { const b = crypto.randomBytes(3000 + i); bytesOf[m.id] = b; fs.writeFileSync(path.join(d5, m.file), b); return { ...m, sha256: sha(b), bytes: b.length }; });
  settings = {};
  const lf = has ? pairMod.withDefaultPair(core.listModels(), { modelsDir: d5, pins: shipped }) : { models: [] };
  ok(lf.models.slice(0, 3).map((m) => m.id).join() === 'zumi-look5,zumi-look4,zumi-look3' && lf.models[0].isDefault === true && lf.models.filter((m) => m.isDefault).length === 1,
    'the picker shows 3 entries, look5 marked default and only it', lf.models.map((m) => [m.id, m.isDefault]));
  ok(has && pairMod.pickDefault('zumi-look5', { modelsDir: d5, saveSettings: save, pins: shipped }) === true && path.basename(settings.userModelPath || '') === 'zumi-default-look5.vrm' && settings.model === 'user'
    && fs.readFileSync(settings.userModelPath).equals(bytesOf['zumi-look5']), 'picking look5 puts the look5 file into the user slot', settings);
  const mig5 = pairMod.migrateToDefault;
  settings = { model: 'user', userModelPath: path.join(d5, LOOK3), uiLang: 'vi' };
  const rU = typeof mig5 === 'function' ? mig5({ settings, saveSettings: save, modelsDir: d5, pins: shipped }) : null;
  ok(rU === 'off' && path.basename(settings.userModelPath) === LOOK3 && settings.outfitMovedTo === undefined && settings.uiLang === 'vi', 'upgrade: a profile on look3 keeps it, no marker written', { rU, settings });
  settings = { model: 'user', userModelPath: path.join(d5, LOOK4) };
  const r4 = typeof mig5 === 'function' ? mig5({ settings, saveSettings: save, modelsDir: d5, pins: shipped }) : null;
  ok(r4 === 'off' && path.basename(settings.userModelPath) === LOOK4 && settings.outfitMovedTo === undefined, 'upgrade: a profile on look4 (the 0.3.9 first-launch outfit) keeps it, no marker written', { r4, settings });
  // a fresh install adopts the first entry (default-model-boot.mjs adoptDefaultOnBoot: first = DEFAULT_MODELS[0])
  const bootSrcL5 = fs.readFileSync(path.join(ROOT, 'tauri/sidecar/default-model-boot.mjs'), 'utf8');
  ok(/first: expectedSha256 \? null : DEFAULT_MODELS\[0\]/.test(bootSrcL5) && pair[0].id === 'zumi-look5', 'a fresh install adopts look5 (DEFAULT_MODELS[0])', pair[0] && pair[0].id);
  settings = { model: 'user', userModelPath: own };
  const rO = typeof mig5 === 'function' ? mig5({ settings, saveSettings: save, modelsDir: d5, pins: shipped }) : null;
  ok(rO === 'off' && settings.userModelPath === own, 'upgrade: a profile on its own VRM file keeps it', { rO, settings });
}

// ---- 3. the bundle gate ----
const notice = fs.readFileSync(path.join(ROOT, 'resources-pinned/default-model', pin.licenceNoticeFile), 'utf8');
const A = Buffer.from('fake look3'), B = Buffer.from('fake look4');
const fakePin = { file: LOOK3, bytes: A.length, sha256: sha(A), licenceNoticeFile: pin.licenceNoticeFile, pair: [{ file: LOOK4, bytes: B.length, sha256: sha(B) }] };
const stage = (name, files) => { const d = path.join(tmp, name, 'assets', 'models'); fs.mkdirSync(d, { recursive: true }); for (const [f, b] of Object.entries(files)) fs.writeFileSync(path.join(d, f), b); return path.join(tmp, name); };
const full = { [LOOK3]: A, [LOOK4]: B, [pin.licenceNoticeFile]: notice };
const v = (root) => vrmLib.verifyStagedDefaultModel(root, fakePin);
ok(v(stage('ok', full)).length === 0, 'bundle gate: a stage with both files and the notice passes', v(stage('ok2', full)));
const no4 = { ...full }; delete no4[LOOK4];
ok(v(stage('no4', no4)).some((p) => p.includes(LOOK4)), 'bundle gate: a stage without the new outfit is refused, and the refusal names the file', v(stage('no4b', no4)));
ok(v(stage('bad4', { ...full, [LOOK4]: Buffer.from('other bytes') })).some((p) => p.includes(LOOK4)), 'bundle gate: a different file under the new outfit\'s name is refused');
ok(pair.every((m) => notice.includes(m.file)), 'the licence notice names every model file', pair.map((m) => m.file));

// ---- 4. "Back to default model" hides while the picker offers the defaults ----
const { isDefaultModelActive } = await import('../src/renderer/default-model.js');
ok(isDefaultModelActive({ models: [{ id: 'zumi-look4', source: 'default', isDefault: true }, { id: 'zumi-look3', source: 'default' }, { id: 'user', source: 'user', path: 'C:/x/my.vrm' }], selected: 'user' }) === true, 'the restore item hides when the list offers the defaults');
ok(isDefaultModelActive({ models: [{ id: 'user', source: 'user', path: 'C:/x/my.vrm' }], selected: 'user' }) === false, 'the restore item still shows for a user model when no default is offered (Electron, public build)');

// ---- 5. the two shipped files: the pins, and the shading pass on the clothes only ----
const KEEP = /SKIN|FACE|EYE|HAIR|Brow|Lash|Mouth|Halo|Glow|Tips|Drone|Fin/i;
const glbJson = (file) => { const b = fs.readFileSync(file); return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8')); };
const sources = typeof vrmLib.resolveSources === 'function' ? vrmLib.resolveSources() : [];
ok(sources.length === pair.length && sources.every((s) => s.src && fs.existsSync(s.src)), 'every outfit\'s source file is known on this machine (owner values or the env vars)', sources.map((s) => s.src));
for (const s of sources) {
  if (!s.src || !fs.existsSync(s.src)) continue;
  const buf = fs.readFileSync(s.src), p = pins.find((x) => x.file === s.file);
  const noPass = pair.some((m) => m.file === s.file && m.shadingPass === false); // alpha.15 final: look5 ships as reviewed, without the pass (said in the row)
  ok(p && buf.length === p.bytes && sha(buf) === p.sha256, `${s.file}: the source file is the pinned one (size + sha256)`, { bytes: buf.length });
  ok(buf.length <= 9.6e6, `${s.file}: within the 9.6 MB budget`, buf.length);
  const j = glbJson(s.src), mt = (m) => (m.extensions || {}).VRMC_materials_mtoon;
  const cloth = j.materials.filter((m) => mt(m) && !KEEP.test(m.name || '')), rest = j.materials.filter((m) => mt(m) && KEEP.test(m.name || ''));
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  const satin = (m) => { const t = mt(m).matcapTexture; return t && j.images[j.textures[t.index].source].name === 'Zumia_SatinMatcap'; };
  const bad = cloth.filter((m) => !(near(mt(m).shadingToonyFactor, 0.5) && near(mt(m).shadingShiftFactor, -0.12) && near(mt(m).parametricRimFresnelPowerFactor, 3.5) && near(mt(m).rimLightingMixFactor, 0.7) && satin(m) && [0.42, 0.13].some((x) => near(mt(m).matcapFactor[0], x))));
  if (noPass) console.log(`NOTE ${s.file}: shadingPass false in DEFAULT_MODELS - the round-9 outfit shading pass is not applied (${bad.length} of ${cloth.length} cloth materials without it); not judged`);
  else ok(cloth.length >= 8 && bad.length === 0, `${s.file}: every cloth material carries the material pass (round 9: soft toon edge 0.5, shift -0.12, rim power 3.5, satin matcap 0.42 or 0.13)`, { cloth: cloth.length, bad: bad.map((m) => m.name) });
  const touched = rest.filter((m) => satin(m) || near(mt(m).shadingToonyFactor, 0.5));
  ok(rest.length >= 8 && touched.length === 0, `${s.file}: face, skin, hair, eyes, halo, drones and fins are not touched by it`, { rest: rest.length, touched: touched.map((m) => m.name) });
}

console.log(`check:default-pair ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
