// Regression check for the T-31-combined-0710 room pin (coordinator, 2026-10-07): a PACKAGED owner build must
// resolve its default room-v2 from the bundled resources-pinned/room-v2/ copy, never live-read the room repo
// working tree on D: (another task may switch that repo to a different branch mid-session). Headless,
// Electron-free, plain Node -- mirrors main.js's roomV2DefaultPath()/roomV2PinnedPath() decision (reproduced
// below verbatim in shape, since main.js itself requires('electron') and can't be imported outside a real app)
// and then runs the real, dependency-injected checker (room-check.mjs) against the actual bundled files, so this
// proves both "the decision picks the pinned path when packaged" and "the pinned files the decision points at
// are real and pass validation" -- not just one or the other.
//   node scripts/check-room-v2-pin.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { checkRoomJsonFile } from '../src/main/room-check.mjs';
import { ownerPath } from './lib/owner-paths.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const PIN_DIR = path.join(ROOT, 'resources-pinned', 'room-v2');
const MANIFEST_PATH = path.join(PIN_DIR, 'PIN-MANIFEST.json');

let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${detail}`); } };

// ---- 1: main.js's packaged-vs-dev decision, reproduced verbatim in shape (no Electron import possible here).
// roomV2DefaultPath() = env override -> settings override -> (packaged ? roomV2PinnedPath() : LIVE_D_FALLBACK)
// the dev-run path main.js reads (src/main/room-paths.js): the owner values' roomV2Dir, else the repo's pinned copy
const LIVE_D_FALLBACK = ownerPath('roomV2Dir', null) ? `${ownerPath('roomV2Dir')}/room.json` : path.join(PIN_DIR, 'room.json');
function roomV2DefaultPathDecision({ env, settingsPath, isPackaged, resourcesPath }) {
  if (env) return path.resolve(env);
  if (settingsPath) return path.resolve(settingsPath);
  return isPackaged ? path.join(resourcesPath, 'resources-pinned', 'room-v2', 'room.json') : LIVE_D_FALLBACK;
}
const fakeResourcesPath = 'C:/fake-app/resources';
const packagedNoOverride = roomV2DefaultPathDecision({ env: null, settingsPath: null, isPackaged: true, resourcesPath: fakeResourcesPath });
ok(packagedNoOverride === path.join(fakeResourcesPath, 'resources-pinned', 'room-v2', 'room.json'), 'packaged build with no override resolves to the bundled pinned path', packagedNoOverride);
ok(!packagedNoOverride.toLowerCase().includes('_material'), 'packaged resolution never points at the material room repo', packagedNoOverride);
const devNoOverride = roomV2DefaultPathDecision({ env: null, settingsPath: null, isPackaged: false, resourcesPath: fakeResourcesPath });
ok(devNoOverride === LIVE_D_FALLBACK, 'dev (unpackaged) build with no override still live-reads the room repo', devNoOverride);

// ---- 2: the real bundled files exist where that decision points (relative to a packaged app's resources dir,
// extraResources lands resources-pinned/ directly under process.resourcesPath -- see package.json build.extraResources).
ok(fs.existsSync(PIN_DIR), 'resources-pinned/room-v2 directory exists in the repo (what electron-builder packages as extraResources)');
const ROOM_JSON = path.join(PIN_DIR, 'room.json');
ok(fs.existsSync(ROOM_JSON), 'pinned room.json exists');

// ---- 3: every file PIN-MANIFEST.json claims to have pinned is present with the recorded sha256 (catches a
// stale manifest or a file silently re-touched after pinning).
ok(fs.existsSync(MANIFEST_PATH), 'PIN-MANIFEST.json exists');
if (fs.existsSync(MANIFEST_PATH)) {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  ok(manifest.roomRepoPinCommit === '98d3a2f3e7414e4f280a8374d84fd3e360f51c80', 'manifest records the expected pin commit (98d3a2f)');
  for (const [rel, entry] of Object.entries(manifest.files || {})) {
    const abs = path.join(PIN_DIR, rel);
    if (!fs.existsSync(abs)) { ok(false, `manifest entry has a file on disk: ${rel}`, 'MISSING'); continue; }
    const got = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
    ok(got === entry.sha256, `sha256 matches manifest for ${rel}`, `want ${entry.sha256} got ${got}`);
  }
}

// ---- 4: the real checker (room-check.mjs, the same one main.js runs at warm-up) passes the pinned room.json,
// including its plates -- proves the bundle is not just present but VALID (checkRoomJsonFile reads room.json
// plus every plate PNG it references, siblings by relative path, same resolution the bundle uses since
// everything is pinned flat in one directory).
if (fs.existsSync(ROOM_JSON)) {
  const check = checkRoomJsonFile(ROOM_JSON);
  ok(check.ok === true, 'checkRoomJsonFile accepts the pinned room.json + plates', JSON.stringify(check.refused || check.warnings));
}

// ---- 5: Night City's nochair variants (plateNoChair) are never consumed: no loader in src/ reads the key, and the one reader
// (OSS-02 0.3.9, GATE-REV2 C10: tauri/sidecar/boot-reads.mjs roomNoChairPlate) uses a room's plateNoChair only when that file is
// in the room's validated copy -- which holds only the model and the plates (referencedAssets), so Night City's absent variants can
// never be served and their absence from the pinned bundle stays a non-issue. The Cozy base names its own plate (the same file).
function grepTree(dir, needle) {
  const hits = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { hits.push(...grepTree(p, needle)); continue; }
    if (!/\.(js|mjs|cjs)$/.test(e.name) || p === path.join(HERE, 'check-room-v2-pin.mjs')) continue;
    if (fs.readFileSync(p, 'utf8').includes(needle)) hits.push(p);
  }
  return hits;
}
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const nochairHits = [...grepTree(path.join(ROOT, 'src'), 'plateNoChair'), ...grepTree(path.join(ROOT, 'tauri', 'sidecar'), 'plateNoChair'), ...grepTree(path.join(ROOT, 'scripts'), 'plateNoChair')].map(rel);
// the only readers allowed: the sidecar's room-owned chair plate, and the check that builds the Cozy fixture
ok(nochairHits.every((h) => ['tauri/sidecar/boot-reads.mjs', 'scripts/check-cozy-default.mjs'].includes(h)) && nochairHits.includes('tauri/sidecar/boot-reads.mjs'), 'plateNoChair is read only by the sidecar\'s room-owned chair plate (boot-reads.mjs) and no src/ loader', JSON.stringify(nochairHits));
const brSrc = fs.readFileSync(path.join(ROOT, 'tauri', 'sidecar', 'boot-reads.mjs'), 'utf8');
ok(/isRegularFile\(path\.join\(path\.dirname\(served\), rel\)\)/.test(brSrc), 'that reader serves a plateNoChair only when the file is in the room\'s validated copy (Night City\'s variants never are)');
if (fs.existsSync(ROOM_JSON)) {
  const nc = JSON.parse(fs.readFileSync(ROOM_JSON, 'utf8'));
  const missing = Object.values(nc.views).map((v) => v.plateNoChair).filter((f) => f && !fs.existsSync(path.join(PIN_DIR, f)));
  ok(missing.length === Object.values(nc.views).filter((v) => v.plateNoChair).length, 'Night City\'s plateNoChair variants are not in the pinned bundle (so no copy can hold them)', JSON.stringify(missing));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
