// check:first-launch-cozy (OSS-02 0.3.9; owner 28-11: "cho mặc định phòng Cozy thôi các phòng kia cài mới có"). What a new user of the
// official installer sees on the first launch: the Cozy study drawn, Zumi seated and typing at the desk (idle not frozen), no black stage,
// the Room and View pickers there. Headless Chromium (Playwright) over an OFFICIAL stage dir and its frontendDist, an empty data dir, and the
// REAL sidecar reads (tauri/sidecar/boot-reads.mjs) over that stage as the window.zumi answers; the app:// origin is answered from the same
// places the Rust asset route serves (the served room copy, the video folder, the chairs folder, the models). No network, no key. The shots
// (--shots) then go to Fable, whose question is CoS decision 7: "is this what a new public user should see on first launch?", side by side
// with the approved a191 Cozy shot (gate C12). The harness pattern is check:video-seated's (scripts/check-video-seated.mjs).
//   node scripts/check-first-launch-cozy.mjs --stage <official stage dir> [--ui <frontendDist, default tauri/ui>] [--sizes 1366x768,1844x980]
//     [--seconds 20] [--shots <dir>]
//   An official stage: tauri\build.ps1 -Flavour official -StageOnly (or ZUMI_STAGE_DIR=<dir> node tauri/stage-bundle.mjs --flavour official).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ownerPath } from './lib/owner-paths.mjs';
import { checkOutDir } from './lib/check-out-dir.mjs';
import { createBootReads } from '../tauri/sidecar/boot-reads.mjs';
import { APP_ORIGIN } from '../tauri/sidecar/adapters.mjs';
import { adoptDefaultOnBoot, migrateOutfitOnBoot } from '../tauri/sidecar/default-model-boot.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const arg = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : null);
let pass = 0, fail = 0;
const ok = (c, name, detail = '') => { if (c) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name}${detail !== '' ? `  ${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 600)}` : ''}`); } };
const STAGE = arg('--stage') ? path.resolve(arg('--stage')) : null;
if (!STAGE || !fs.existsSync(STAGE)) { console.log('ZUMI-CHECK-NOT-RUN: precondition - needs --stage <official stage dir> (tauri\\build.ps1 -Flavour official -StageOnly)'); process.exit(3); }
const UI = path.resolve(arg('--ui') || path.join(ROOT, 'tauri', 'ui'));
const SIZES = (arg('--sizes') || '1366x768,1844x980').split(',').map((x) => x.split('x').map(Number));
const SECONDS = Number(arg('--seconds') || 20);
const shotsDir = arg('--shots') ? path.resolve(arg('--shots')) : null;
if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });
const TYPING = ['type', 'backspace', 'pause', 'space', 'glance']; // check:video-seated's typing behaviours
const out = checkOutDir('check-first-launch-cozy');

// ---------- the sidecar over the official stage, a fresh profile ----------
const dataDir = path.join(out, 'data'); fs.mkdirSync(dataDir, { recursive: true });
const settingsFile = path.join(dataDir, 'settings.json');
const settings = () => { try { return JSON.parse(fs.readFileSync(settingsFile, 'utf8')); } catch { return {}; } };
const saveSettings = (p) => fs.writeFileSync(settingsFile, JSON.stringify({ ...settings(), ...p }));
process.env.ZUMI_ROOMS_VIDEO_DIR = path.join(STAGE, 'rooms-video'); // = <resources>/rooms-video of the packaged app
delete process.env.ZUMI_ROOM_V2_DEFAULT_PATH;
const modelsDir = [path.join(STAGE, 'assets', 'models'), path.join(STAGE, 'models'), path.join(UI, 'models')].find((d) => fs.existsSync(d)) || path.join(STAGE, 'assets', 'models');
const boot = createBootReads({ dataDir, settings, saveSettings, dirs: { resourceRoot: STAGE, models: modelsDir, scenesManifest: path.join(STAGE, 'assets', 'rooms-video', 'rooms.json'), chairsManifest: path.join(STAGE, 'assets', 'chair3d', 'chairs.json') } });
// the sidecar's own first-run step (main.mjs): a fresh profile adopts the bundled default model, then moves onto the default outfit
const firstModel = await adoptDefaultOnBoot({ settings, saveSettings, listModels: () => boot.listModels(), modelsDir });
await migrateOutfitOnBoot({ settings, saveSettings, modelsDir });
const models0 = boot.listModels();
ok(Boolean(models0.selected), 'S0 a fresh profile starts on the bundled default model (first-run adopt)', JSON.stringify({ adopt: firstModel, selected: models0.selected }));
const rooms = await boot.listRooms();
const v2 = rooms.rooms.find((r) => r.id === 'default-v2');
ok(rooms.selected === 'default-v2' && v2 && v2.label === 'Cozy study', 'S1 the official stage starts on the Cozy base room (default-v2, "Cozy study")', JSON.stringify({ selected: rooms.selected, rooms: rooms.rooms.map((r) => [r.id, r.label]) }));
const scenes = boot.listScenes();
ok(scenes.selected === 'cozy-study' && boot.resolveAsset('scenes/cozy-study.mp4'), 'S2 the scene is cozy-study and its video is in the stage (pinned)', JSON.stringify({ selected: scenes.selected, rooms: scenes.rooms.map((r) => r.id) }));
ok(scenes.rooms.map((r) => r.id).join() === 'cozy-study', 'S3 no other video room ships (the others come from the Marketplace)', scenes.rooms.map((r) => r.id).join());

// ---------- the page ----------
const served = boot.servedRoomV2Json();
const roomDir = served ? path.dirname(served) : null;
const chairsDir = path.join(STAGE, 'assets', 'chair3d');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.glb': 'model/gltf-binary', '.vrm': 'application/octet-stream', '.vrma': 'application/octet-stream', '.mp4': 'video/mp4', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const requested = [];
/** app:// (the Tauri origin) -> a file, from the places the Rust asset route answers; null = 404. */
function fileFor(p) {
  const inside = (base, rel) => { const f = path.resolve(base, rel); return f.startsWith(path.resolve(base) + path.sep) ? f : null; };
  if (p.startsWith('/rooms/default-v2/')) return roomDir ? inside(roomDir, p.slice('/rooms/default-v2/'.length)) : null;
  if (p.startsWith('/scenes/')) { const a = boot.resolveAsset(p.slice(1)); return a ? a.path : null; }
  if (p === '/chair3d/plate-nochair.png') { try { return path.join(chairsDir, JSON.parse(fs.readFileSync(path.join(chairsDir, 'chairs.json'), 'utf8')).noChairPlate.file); } catch { return null; } }
  if (p.startsWith('/chair3d/')) { try { const c = JSON.parse(fs.readFileSync(path.join(chairsDir, 'chairs.json'), 'utf8')).chairs.find((x) => `/chair3d/${x.id}.glb` === p); return c ? path.join(chairsDir, c.file) : null; } catch { return null; } }
  if (p.startsWith('/models/')) return inside(modelsDir, p.slice('/models/'.length)) || inside(UI, p.slice(1));
  if (p === '/external/user.vrm') return settings().userModelPath || null; // asset_route.rs: exactly settings.json's userModelPath
  return inside(UI, p === '/' ? 'index.html' : p.slice(1));
}
const info = { version: '0.3.9-check', packaged: false, disabledViews: [], ownerAdmin: false, boardPartition: 'persist:check', demo: false, selftest: false };
const STUB = `(() => {
  const deep = () => new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : deep()), apply: () => Promise.resolve(deep()) });
  const withFallback = (o) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : (k === 'then' || k === 'memory' || k === 'stt' ? undefined : deep())) });
  window.__plates = []; window.__zumiPlateProbe = (p) => { window.__plates.push(p.kind); if (window.__plates.length > 4000) window.__plates.shift(); };
  const side = (n, a) => window.__side(n, a);
  window.zumi = withFallback({ info: async () => (${JSON.stringify(info)}), listModels: () => side('listModels'), selectModel: (id) => side('listModels'), listClips: () => side('listClips'),
    rooms: withFallback({ list: () => side('listRooms') }), scenes: withFallback({ list: () => side('listScenes'), select: (id) => side('selectScene', id) }),
    chairs: withFallback({ list: () => side('listChairs'), select: (id) => side('selectChair', id) }), ui: withFallback({ getLang: async () => 'en', setLang: async () => {} }),
    board: withFallback({ state: async () => ({ ok: false, reason: 'unconfigured' }), status: async () => ({ configured: false, mode: 'local' }) }),
    hud: withFallback({ getPrefs: async () => ({ style: 'a' }), setPrefs: async (p) => ({ style: p.style }), ready: async () => {}, onFeed: () => () => {} }), update: null });
  HTMLElement.prototype.loadURL = function () { return Promise.resolve(); };
})();`;

/** Mean luma (0-255) of a PNG screenshot (8-bit RGB or RGBA, non-interlaced: what Chromium writes). */
function meanLuma(png) {
  let o = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (o < png.length) { const len = png.readUInt32BE(o), type = png.toString('latin1', o + 4, o + 8), d = png.subarray(o + 8, o + 8 + len); if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; } else if (type === 'IDAT') idat.push(d); o += 12 + len; }
  const bpp = ct === 6 ? 4 : 3, raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp; let prev = Buffer.alloc(stride), sum = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) { const a = i >= bpp ? line[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0; const pr = (() => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; })(); line[i] = (line[i] + [0, a, b, (a + b) >> 1, pr][f]) & 255; }
    for (let x = 0; x < w; x++) sum += 0.2126 * line[x * bpp] + 0.7152 * line[x * bpp + 1] + 0.0722 * line[x * bpp + 2];
    prev = line;
  }
  return sum / (w * h);
}

const SAMPLE = (secs) => new Promise((resolve) => {
  const s = window.__zumiScene, fr = [], t0 = performance.now();
  const tick = () => {
    const st = s.seated ? s.seated() : null, vrm = s.getModel();
    if (st && st.active && vrm) { const w = (n) => vrm.humanoid.getRawBoneNode(n).getWorldPosition(new s.THREE.Vector3()).toArray(); fr.push({ beh: st.motion && st.motion.behaviour, l: w('leftHand'), r: w('rightHand'), hip: w('hips'), column: (() => { const seat = s.director.room && s.director.room.views && s.director.room.views.talk && s.director.room.views.talk.seat; return seat && seat.pos ? [seat.pos[0], seat.pos[2]] : null; })() }); }
    if (performance.now() - t0 < secs * 1000) requestAnimationFrame(tick); else resolve(fr);
  };
  requestAnimationFrame(tick);
});

if (!fs.existsSync(path.join(UI, 'index.html'))) ok(false, `P0 the frontendDist has an index.html (${UI})`);
else {
  const { chromium } = require(process.env.ZUMI_PLAYWRIGHT_DIR || ownerPath('playwrightDir', 'node_modules/playwright'));
  const browser = await chromium.launch({ executablePath: process.env.ZUMI_CHROMIUM || ownerPath('chromiumExe', 'local/chrome.exe'), headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'], timeout: 60000 });
  for (const [w, h] of SIZES) {
    const at = `${w}x${h}`;
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    const bad = []; page.on('pageerror', (e) => bad.push(String(e.message).split('\n')[0]));
    page.on('console', (m) => { if (m.type() === 'error') bad.push(`console: ${m.text().split('\n')[0]}`); });
    await page.route(`${APP_ORIGIN}/**`, (route) => {
      const p = decodeURIComponent(new URL(route.request().url()).pathname); requested.push(p);
      // the Tauri shim routes window.zumi to the host's invoke; here the stub above is window.zumi, answered by the real sidecar reads
      if (p === '/zumi-shim.js') return route.fulfill({ status: 200, contentType: 'text/javascript', body: '// check:first-launch-cozy: window.zumi is the harness bridge' });
      const f = fileFor(p);
      if (!f || !fs.existsSync(f)) return route.fulfill({ status: 404, body: 'not found' });
      return route.fulfill({ status: 200, contentType: types[path.extname(f).toLowerCase()] || 'application/octet-stream', body: fs.readFileSync(f) });
    });
    await page.exposeFunction('__side', async (n, a) => {
      if (n === 'listRooms') return boot.listRooms();
      if (n === 'listScenes') return boot.listScenes();
      if (n === 'selectScene') return boot.selectScene(a);
      if (n === 'listChairs') return boot.listChairs();
      if (n === 'selectChair') return boot.selectChair(a);
      if (n === 'listModels') return boot.listModels();
      if (n === 'listClips') return boot.listClips();
      return null;
    });
    await page.addInitScript(STUB);
    await page.goto(`${APP_ORIGIN}/index.html`, { waitUntil: 'load' });
    const up = await page.waitForFunction(() => { const s = window.__zumiScene; return s && s.director.room && s.director.scene && s.director.scene.ready; }, null, { timeout: 90000 }).then(() => true, () => false);
    ok(!bad.length, `${at}: R0 the app boots with no page error`, bad.slice(0, 4).join(' | '));
    ok(up, `${at}: R1 the Cozy video is drawn into the base room's talk plate (director has the room and a ready scene)`, await page.evaluate(() => { const s = window.__zumiScene; return s ? { room: Boolean(s.director.room), scene: Boolean(s.director.scene), ready: Boolean(s.director.scene && s.director.scene.ready) } : 'no __zumiScene'; }));
    ok(await page.evaluate(() => document.getElementById('scene-select').value) === 'cozy-study', `${at}: R2 the Room picker reads cozy-study`);
    // the plate is redrawn on change, not every frame: judge the steady state, i.e. the draws from 2 s after the scene was ready on
    // (none since = the last draw stands), never the boot's first not-ready draws
    const sinceAt = await page.evaluate(() => window.__plates.length);
    await page.waitForTimeout(2000);
    const kinds = await page.evaluate((n) => { const all = window.__plates; return all.length > n ? all.slice(n) : all.slice(-1); }, sinceAt);
    ok(kinds.length && kinds.filter((k) => k === 'video').length / kinds.length >= 0.9, `${at}: R3 the talk plate shows the video (plateProbe kind 'video' on >= 90% of the last frames)`, JSON.stringify(kinds.reduce((m, k) => ({ ...m, [k]: (m[k] || 0) + 1 }), {})));
    const box = await page.locator('#stage-canvas').boundingBox().catch(() => null);
    const luma = box ? meanLuma(await page.screenshot({ clip: box })) : 0;
    ok(luma > 18, `${at}: R4 no black stage (mean luma of the stage > 18 after 2 s)`, luma.toFixed(1));
    const seated = await page.waitForFunction(() => { const s = window.__zumiScene; const st = s && s.seated && s.seated(); return st && st.active && st.motion; }, null, { timeout: 60000 }).then(() => true, () => false);
    ok(seated, `${at}: R5 Zumi is seated by the video-room controller (the official build carries room/src/seated.js)`);
    const fr = seated ? await page.evaluate(SAMPLE, SECONDS) : [];
    const typing = fr.length ? fr.filter((f) => TYPING.includes(f.beh)).length / fr.length : 0;
    const travel = (k) => fr.slice(1).reduce((d, f, i) => d + Math.hypot(...f[k].map((v, j) => v - fr[i][k][j])), 0);
    ok(fr.length >= 20 && typing >= 0.6, `${at}: R6 she types by default (typing behaviours >= 60% of ${fr.length} frames in ${SECONDS} s)`, `${(100 * typing).toFixed(1)}%`);
    ok(fr.length >= 20 && travel('l') >= 0.005 && travel('r') >= 0.005, `${at}: R7 the idle is not frozen (each wrist moves >= 5 mm)`, fr.length ? `${(1000 * travel('l')).toFixed(1)} / ${(1000 * travel('r')).toFixed(1)} mm` : 'no frames');
    const hipOff = fr.length && fr[0].column ? Math.max(...fr.map((f) => Math.hypot(f.hip[0] - f.column[0], f.hip[2] - f.column[1]))) : Infinity;
    ok(hipOff < 0.2, `${at}: R8 her hips stay on the talk seat (within 0.2 m of the seat column)`, String(hipOff));
    const pick = await page.evaluate(() => ({ room: !document.getElementById('scene-picker').hidden, view: !document.getElementById('room-view-picker').hidden }));
    ok(pick.room && pick.view, `${at}: R9 the Room and View pickers are shown`, pick);
    const chair = await page.evaluate(() => { const s = window.__zumiScene; return s ? { drawChair: s.sceneVideo.drawChair, attached: Boolean(s.chair3d && s.chair3d.entry) } : { drawChair: null, attached: false, stage: 'no __zumiScene' }; });
    ok(!chair.attached || chair.drawChair === false, `${at}: R10 with the 3D chair on, the painted cut-out (chair-talk.png) is not drawn (gate C12)`, chair);
    ok(!requested.includes('/chair3d/plate-nochair.png'), `${at}: R11 the Night City no-chair plate is never asked for (gate C8 e)`);
    ok(!bad.length, `${at}: no page error`, bad.join(' | '));
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `first-launch-cozy-${at}.png`) });
    await page.close();
  }
  await browser.close();
}
console.log(`check:first-launch-cozy: ${pass} passed, ${fail} failed (stage ${STAGE}; scratch ${out})`);
process.exit(fail ? 1 : 0);
