// check:first-run-card-clear (OSS-02 0.3.9, Fable FIX-FIRST must-fix 1, 29-11): the first-run setup card (soul.js maybeShowSoulOnboarding)
// must never cover Zumi's face. The official first launch showed the card centred on her, 720 px wide: a headless figure at 1366x768
// and at 1920x1080. Headless Chromium (Playwright) over an OFFICIAL stage dir and a frontendDist, a fresh profile whose soul store
// (src/main/soul-prefs.js createSoulStore, the store the sidecar serves) is not onboarded yet, so the real card opens over the Cozy room.
// The harness is check:first-launch-cozy's (the real sidecar boot reads answer window.zumi; app:// is served from the stage).
// At each size, with Zumi seated in the Cozy study, every one of 8 samples 250 ms apart (she types: the head moves) must give:
//   F1 card step 1 rect  ∩  face box = 0 px²;   F2 the same on step 2 (Next);   F3 the card is whole inside the window.
// And (Fable should-fix 1) P1: the public "no AI key" placeholder of the message box fits the box whole, in en, vi and zh: its text
// width (canvas measureText in the box's own computed font) <= the box's content width. The text is what the page under test shows,
// switched with the card's own language picker (never this tree's i18n.js). The harness host has voice input (zumi.stt) and no AI key
// (talk.status enabled false), as a fresh official install, so the Dictate button takes its share of the row.
// The face box is the one the app itself uses to keep cards off her face (app.js deskFaceBox, check:desk-dock faceBox): the head bone
// +-0.11 m (times the model scale), projected with the stage camera onto #stage-canvas.
//   node scripts/check-first-run-card-clear.mjs --stage <official stage dir> [--ui <frontendDist, default tauri/ui>]
//     [--sizes 1366x768,1920x1080] [--shots <dir>]
//   An official stage: tauri\build.ps1 -Flavour official -StageOnly (or the bundle/ dir of an official build).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ownerPath } from './lib/owner-paths.mjs';
import { checkOutDir } from './lib/check-out-dir.mjs';
import { createBootReads } from '../tauri/sidecar/boot-reads.mjs';
import { APP_ORIGIN } from '../tauri/sidecar/adapters.mjs';
import { adoptDefaultOnBoot, migrateOutfitOnBoot } from '../tauri/sidecar/default-model-boot.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { createSoulStore } = require('../src/main/soul-prefs.js');
const args = process.argv.slice(2);
const arg = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : null);
let pass = 0, fail = 0;
const ok = (c, name, detail = '') => { if (c) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name}${detail !== '' ? `  ${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 600)}` : ''}`); } };
const STAGE = arg('--stage') ? path.resolve(arg('--stage')) : null;
if (!STAGE || !fs.existsSync(STAGE)) { console.log('ZUMI-CHECK-NOT-RUN: precondition - needs --stage <official stage dir> (tauri\\build.ps1 -Flavour official -StageOnly)'); process.exit(3); }
const UI = path.resolve(arg('--ui') || path.join(ROOT, 'tauri', 'ui'));
const SIZES = (arg('--sizes') || '1366x768,1920x1080').split(',').map((x) => x.split('x').map(Number));
const shotsDir = arg('--shots') ? path.resolve(arg('--shots')) : null;
if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });
const out = checkOutDir('check-first-run-card-clear');

// ---------- one fresh profile per size: the sidecar reads over the official stage + a soul store that is not onboarded ----------
process.env.ZUMI_ROOMS_VIDEO_DIR = path.join(STAGE, 'rooms-video');
delete process.env.ZUMI_ROOM_V2_DEFAULT_PATH;
const modelsDir = [path.join(STAGE, 'assets', 'models'), path.join(STAGE, 'models'), path.join(UI, 'models')].find((d) => fs.existsSync(d)) || path.join(STAGE, 'assets', 'models');
async function freshProfile(tag) {
  const dataDir = path.join(out, `data-${tag}`); fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'settings.json');
  const settings = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
  const saveSettings = (p) => { fs.writeFileSync(file, JSON.stringify({ ...settings(), ...p })); return settings(); };
  const boot = createBootReads({ dataDir, settings, saveSettings, dirs: { resourceRoot: STAGE, models: modelsDir, scenesManifest: path.join(STAGE, 'assets', 'rooms-video', 'rooms.json'), chairsManifest: path.join(STAGE, 'assets', 'chair3d', 'chairs.json') } });
  await adoptDefaultOnBoot({ settings, saveSettings, listModels: () => boot.listModels(), modelsDir });
  await migrateOutfitOnBoot({ settings, saveSettings, modelsDir });
  const soul = createSoulStore({ settings, saveSettings, dataDir });
  return { boot, soul, settings };
}

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.glb': 'model/gltf-binary', '.vrm': 'application/octet-stream', '.vrma': 'application/octet-stream', '.mp4': 'video/mp4', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
/** app:// (the Tauri origin) -> a file, from the places the Rust asset route answers (check:first-launch-cozy fileFor); null = 404. */
function fileFor(p, { boot, settings }) {
  const inside = (base, rel) => { const f = path.resolve(base, rel); return f.startsWith(path.resolve(base) + path.sep) ? f : null; };
  const served = boot.servedRoomV2Json(), roomDir = served ? path.dirname(served) : null, chairsDir = path.join(STAGE, 'assets', 'chair3d');
  if (p.startsWith('/rooms/default-v2/')) return roomDir ? inside(roomDir, p.slice('/rooms/default-v2/'.length)) : null;
  if (p.startsWith('/scenes/')) { const a = boot.resolveAsset(p.slice(1)); return a ? a.path : null; }
  if (p === '/chair3d/plate-nochair.png') { try { return path.join(chairsDir, JSON.parse(fs.readFileSync(path.join(chairsDir, 'chairs.json'), 'utf8')).noChairPlate.file); } catch { return null; } }
  if (p.startsWith('/chair3d/')) { try { const c = JSON.parse(fs.readFileSync(path.join(chairsDir, 'chairs.json'), 'utf8')).chairs.find((x) => `/chair3d/${x.id}.glb` === p); return c ? path.join(chairsDir, c.file) : null; } catch { return null; } }
  if (p.startsWith('/models/')) return inside(modelsDir, p.slice('/models/'.length)) || inside(UI, p.slice(1));
  if (p === '/external/user.vrm') return settings().userModelPath || null;
  return inside(UI, p === '/' ? 'index.html' : p.slice(1));
}
// what tauri/sidecar/main.mjs app:info answers for a stranger's (public or official) build, except packaged: false, because app.js
// exposes window.__zumiScene (the camera and the model the face box needs) only to an unpackaged page (check:first-launch-cozy does the same)
const info = { version: '0.3.9-check', packaged: false, publicBuild: true, ownerAdmin: false, disabledViews: [], boardPartition: 'preview-board', demo: false, selftest: false };
const STUB = `(() => {
  const deep = () => new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : deep()), apply: () => Promise.resolve(deep()) });
  const withFallback = (o) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : (k === 'then' || k === 'memory' || k === 'stt' ? undefined : deep())) });
  const side = (n, a) => window.__side(n, a);
  window.zumi = withFallback({ info: async () => (${JSON.stringify(info)}), listModels: () => side('listModels'), selectModel: (id) => side('listModels'), listClips: () => side('listClips'),
    rooms: withFallback({ list: () => side('listRooms') }), scenes: withFallback({ list: () => side('listScenes'), select: (id) => side('selectScene', id) }),
    chairs: withFallback({ list: () => side('listChairs'), select: (id) => side('selectChair', id) }), ui: withFallback({ getLang: async () => 'en', setLang: async (l) => l }),
    soul: withFallback({ get: () => side('soulGet'), save: (p) => side('soulSave', p) }),
    stt: { state: async () => ({ engines: [], engine: '' }), ptt: async () => ({ ok: false }), audio: async () => ({ ok: false }), onEvent: () => () => {} },
    talk: withFallback({ status: async () => ({ enabled: false }), getSpeakTypedWhenMicOff: async () => true, setSpeakTypedWhenMicOff: async () => true }),
    board: withFallback({ state: async () => ({ ok: false, reason: 'unconfigured' }), status: async () => ({ configured: false, mode: 'local' }) }),
    hud: withFallback({ getPrefs: async () => ({ style: 'a' }), setPrefs: async (p) => ({ style: p.style }), ready: async () => {}, onFeed: () => () => {} }), update: null });
  HTMLElement.prototype.loadURL = function () { return Promise.resolve(); };
})();`;

// The card rect and the face box in client px (the face box exactly as app.js deskFaceBox builds it).
const MEASURE = () => {
  const s = window.__zumiScene, vrm = s && s.getModel(), card = document.querySelector('.nb-onboard-card');
  const r = card ? card.getBoundingClientRect() : null;
  let face = null;
  const node = vrm && vrm.humanoid && vrm.humanoid.getRawBoneNode('head'), cv = document.getElementById('stage-canvas');
  if (node && cv) {
    const cr = cv.getBoundingClientRect(), hb = 0.11 * ((vrm.scale && vrm.scale.x) || 1), p = node.getWorldPosition(new s.THREE.Vector3());
    const pts = [[-hb, -hb], [hb, -hb], [hb, hb], [-hb, hb]].map(([dx, dy]) => { const q = p.clone(); q.x += dx; q.y += dy; q.project(s.camera); return { x: cr.left + ((q.x + 1) / 2) * cr.width, y: cr.top + ((1 - q.y) / 2) * cr.height }; });
    face = { left: Math.min(...pts.map((q) => q.x)), top: Math.min(...pts.map((q) => q.y)), right: Math.max(...pts.map((q) => q.x)), bottom: Math.max(...pts.map((q) => q.y)) };
  }
  return { card: r && r.width ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null, face, vw: innerWidth, vh: innerHeight };
};
const inter = (a, b) => (a && b ? Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) : NaN);
const round = (r) => r && Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round(v)]));

async function samples(page, n = 8) {
  const all = [];
  for (let i = 0; i < n; i++) { all.push(await page.evaluate(MEASURE)); await page.waitForTimeout(250); }
  return all;
}

if (!fs.existsSync(path.join(UI, 'index.html'))) ok(false, `P0 the frontendDist has an index.html (${UI})`);
else {
  const { chromium } = require(process.env.ZUMI_PLAYWRIGHT_DIR || ownerPath('playwrightDir', 'node_modules/playwright'));
  const browser = await chromium.launch({ executablePath: process.env.ZUMI_CHROMIUM || ownerPath('chromiumExe', 'local/chrome.exe'), headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'], timeout: 60000 });
  for (const [w, h] of SIZES) {
    const at = `${w}x${h}`;
    const prof = await freshProfile(at);
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    const bad = []; page.on('pageerror', (e) => bad.push(String(e.message).split('\n')[0]));
    await page.route(`${APP_ORIGIN}/**`, (route) => {
      const p = decodeURIComponent(new URL(route.request().url()).pathname);
      if (p === '/zumi-shim.js') return route.fulfill({ status: 200, contentType: 'text/javascript', body: '// check:first-run-card-clear: window.zumi is the harness bridge' });
      const f = fileFor(p, prof);
      if (!f || !fs.existsSync(f)) return route.fulfill({ status: 404, body: 'not found' });
      return route.fulfill({ status: 200, contentType: types[path.extname(f).toLowerCase()] || 'application/octet-stream', body: fs.readFileSync(f) });
    });
    await page.exposeFunction('__side', async (n, a) => {
      const { boot, soul } = prof;
      if (n === 'listRooms') return boot.listRooms();
      if (n === 'listScenes') return boot.listScenes();
      if (n === 'selectScene') return boot.selectScene(a);
      if (n === 'listChairs') return boot.listChairs();
      if (n === 'selectChair') return boot.selectChair(a);
      if (n === 'listModels') return boot.listModels();
      if (n === 'listClips') return boot.listClips();
      if (n === 'soulGet') return soul.get();
      if (n === 'soulSave') { const { onboarding, ...rest } = a || {}; return soul.save(rest); }
      return null;
    });
    await page.addInitScript(STUB);
    await page.goto(`${APP_ORIGIN}/index.html`, { waitUntil: 'load' });
    const card = await page.waitForSelector('.nb-onboard-card', { timeout: 90000 }).then(() => true, () => false);
    ok(card, `${at}: F0 a fresh profile opens the first-run setup card`);
    // check:first-launch-cozy's waits (SwiftShader is slow on a cold start): the room and its video first, then her seat
    const up = await page.waitForFunction(() => { const s = window.__zumiScene; return s && s.director.room && s.director.scene && s.director.scene.ready; }, null, { timeout: 120000 }).then(() => true, () => false);
    const seated = up && await page.waitForFunction(() => { const s = window.__zumiScene; const st = s && s.seated && s.seated(); return st && st.active && st.motion; }, null, { timeout: 90000 }).then(() => true, () => false);
    ok(seated, `${at}: F0 Zumi is seated in the Cozy study behind the card`, { roomUp: up });
    await page.waitForTimeout(3000); // the floating chat row takes its width once the stage has settled
    // P: the no-key placeholder in each language, read from the page itself (the card's language picker repaints the app)
    const PH = () => {
      const m = document.getElementById('msg'); if (!m || !m.offsetParent) return null;
      const cs = getComputedStyle(m), c = document.createElement('canvas').getContext('2d'); c.font = cs.font;
      return { text: m.placeholder, textPx: c.measureText(m.placeholder).width, box: m.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), mic: Boolean(document.getElementById('voice-mic')) };
    };
    const NAMES = { en: /AI & Usage/, vi: /AI & Sử dụng/, zh: /AI 与用量/ }; // the public no-key line names its Settings tab (check:public-first-run C2)
    for (const l of card && seated ? ['vi', 'zh', 'en'] : []) {
      await page.selectOption('.nb-onboard-card select[data-field="uiLang"]', l); await page.waitForTimeout(800);
      const ph = await page.evaluate(PH);
      ok(ph && ph.mic && NAMES[l].test(ph.text), `${at}: P0 ${l}: the message box shows the public no-key placeholder, next to the Dictate button`, ph);
      ok(ph && ph.textPx <= ph.box, `${at}: P1 ${l} placeholder fits the message box whole ("${ph && ph.text}": ${ph ? Math.ceil(ph.textPx) : '?'} px <= ${ph ? Math.floor(ph.box) : '?'} px)`);
    }
    if (card && seated) {
      for (const step of [1, 2]) {
        if (step === 2) { await page.click('.nb-onboard-card [data-act="next"]'); await page.waitForTimeout(400); }
        const ss = await samples(page);
        const worst = ss.reduce((m, s) => (inter(s.card, s.face) > inter(m.card, m.face) || Number.isNaN(inter(m.card, m.face)) ? s : m), ss[0]);
        const area = Math.max(...ss.map((s) => inter(s.card, s.face)));
        ok(ss.every((s) => s.card && s.face) && area === 0, `${at}: F${step} step ${step}: the card and Zumi's face box overlap = 0 px² (max of ${ss.length} samples)`, { overlapPx2: Math.round(area), card: round(worst.card), face: round(worst.face) });
        const inWin = ss.every((s) => s.card && s.card.left >= 0 && s.card.top >= 0 && s.card.right <= s.vw && s.card.bottom <= s.vh);
        ok(inWin, `${at}: F3 step ${step}: the card is whole inside the window`, round(worst.card));
        console.log(`  ${at} step ${step}: card ${JSON.stringify(round(worst.card))} face ${JSON.stringify(round(worst.face))}`);
        if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `first-run-card-${at}-step${step}.png`) });
      }
    }
    ok(!bad.length, `${at}: no page error`, bad.slice(0, 4).join(' | '));
    await page.close();
  }
  await browser.close();
}
console.log(`check:first-run-card-clear: ${pass} passed, ${fail} failed (stage ${STAGE}; ui ${UI}; scratch ${out})`);
process.exit(fail ? 1 : 0);
