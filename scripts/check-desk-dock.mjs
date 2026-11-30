#!/usr/bin/env node
// check:desk-dock (T-31-DESK holo cards, owner shot 24-11): the front desk card and the board decision card float over the stage as hologram
// panels, docked in its bottom-right corner, instead of filling the chat block under the room. Real Chromium (Playwright) on a SCRATCH build of
// the renderer (the check-cards-ui harness: a stub of the preload bridge, its desk and cards fixtures) with the owner's layout: the real default
// avatar seated in the painted v2 room, HUD style A with a fixture feed (Task updates + Waiting on you), one desk reply and one board card.
// At 1920x1017 and 1424x861, dark (blue) and light (white). Fails when:
//   - a card is not in the stage dock (#desk-dock in #stage) or does not wear the HUD panel look (.hud-panel);
//   - the dock leaves the stage, or overlaps the model box or a HUD panel;
//   - one of her arms passes over a shown dock card (the entrance waves both hands: the dock must step aside, like the HUD groups);
//   - a dock button is covered at its centre (elementFromPoint), a click on it does not reach the host, or Tab never reaches the dock
//     (Enter / Space on a dock button must act);
//   - the stage keeps less than 75% of the window height;
//   - the "I understand..." analysis box (real AI on) overlaps a dock card or leaves the stage when both show (-analysis.png shots, dark);
//   - a dock text or button is under 4.5:1 against its panel, or a focused dock button has no 2 px ring at 3:1 (dark and light);
//   - Tab does not visit every dock button in DOM order, one after the other, or Enter / Space on one does not press it;
//   - an expanded card (More, Later, Answer differently, See all) leaves the stage, covers a HUD panel or the model box, or leaves its own
//     buttons off the stage (the column may scroll: every other dock button must come on top once scrolled to); -{more,later,other,seeall}.png;
//   - an expanded state leaves a dock button cut by the column's edge (half shown): it must be whole or out of view (Fable should-fix 1);
//   - a verdict button (Duyệt / Chưa đạt) outranks Bỏ qua: every non-main dock button has the same colour, border and fill (the one main
//     button rule; Fable should-fix 2);
//   - a two-line subtitle with the dock shown overlaps a dock card or is clipped (-subtitle.png);
//   - forced arm: with the dock moved over her arm it does not step aside, or it steps aside while a dock button has focus or the pointer is
//     on a card, or it does not come back (-arm-near.png);
//   --texts <json>: real board words for the cards (scratchpad board-texts.mjs over `cos-board.mjs state`; kept outside the repo).
//   --gpu: run every page headed and GPU-rendered (no SwiftShader), muted, closed by pid.
//   --gpu-idle <s>: no asserts; a headed, GPU-rendered (no SwiftShader) page at --sizes, logging both hands' x/y and the dock's opacity
//     every frame for <s> seconds after the entrance; writes --json and prints the share of frames the dock was hidden.
//   - the cards stay over the stage while the 3D room's native guest or the Brain card is on (they go back to the chat block).
// The model box: every humanoid bone of the live, posed avatar projected with the stage camera (head extended to the top of the hair, each
// point grown by the body's half-thickness), the smallest of 3 frames 400 ms apart (the rest pose), grown by 8 px (modelBox below); a
// -box.png shot outlines it. An arm in motion (the entrance wave, an idle stretch) is checked frame by frame instead: the dock must step aside.
//   node scripts/check-desk-dock.mjs [--shots <dir>] [--tag <name>] [--src <renderer dir>] [--json <file>] [--measure-only] [--keep]
//   [--model <file.vrm>] [--room <dir with room.json>] [--scene <video room id>] [--chair <chair3d id>] [--sizes 1920x1017,1424x861] [--themes dark,light]
//   --room / --chair: the painted v2 room folder and a shipped 3D chair (assets/chair3d/chairs.json), e.g. from a sanitized profile COPY.
//   --model / --scene: another outfit and one of the shipped video rooms (assets/rooms-video/rooms.json, videos from the owner value
//   roomsVideoDir) for owner-look shots; the asserts still run.
//   --src: build another renderer tree (e.g. `git archive <base> src/renderer` unpacked) for the before shots; --measure-only: report, never fail.
// Playwright: $ZUMI_PLAYWRIGHT_DIR; Chromium: $ZUMI_CHROMIUM; avatar: owner value defaultAvatarSource; room: owner value roomV2Dir.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ownerPath } from './lib/owner-paths.mjs';

const require = createRequire(import.meta.url);
const { notRun } = require('./lib/check-outcome.cjs');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PW = process.env.ZUMI_PLAYWRIGHT_DIR || ownerPath('playwrightDir', 'node_modules/playwright');
const EXE = process.env.ZUMI_CHROMIUM || ownerPath('chromiumExe', 'local/chrome.exe');
const args = process.argv.slice(2);
const arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const keep = args.includes('--keep');
const measureOnly = args.includes('--measure-only');
const shotsDir = arg('--shots') ? path.resolve(arg('--shots')) : null;
const tag = arg('--tag') || 'after';
const srcRenderer = path.resolve(arg('--src') || path.join(ROOT, 'src', 'renderer'));
const jsonOut = arg('--json') ? path.resolve(arg('--json')) : null;
const TEXTS = arg('--texts') ? JSON.parse(fs.readFileSync(path.resolve(arg('--texts')), 'utf8')) : null;
const GPU_IDLE = arg('--gpu-idle') ? Number(arg('--gpu-idle')) : 0;
const GPU = GPU_IDLE > 0 || args.includes('--gpu'); // headed, GPU-rendered: the owner-look runs (a video room under SwiftShader draws 2-7 frames in 9 s)
const MODEL = arg('--model') ? path.resolve(arg('--model')) : require('./lib/default-vrm.cjs').resolveSource();
const SCENE = arg('--scene');
const SCENES = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'rooms-video', 'rooms.json'), 'utf8'));
const VIDEO_DIR = ownerPath('roomsVideoDir', null);
const ROOM = arg('--room') ? path.resolve(arg('--room')) : ownerPath('roomV2Dir', null);
const CHAIR = arg('--chair');
const CHAIRS = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'chair3d', 'chairs.json'), 'utf8'));
const SCRATCH = `${ownerPath('scratchRoot', os.tmpdir())}/desk-dock-check-${process.pid}`;
const SIZES = arg('--sizes') ? arg('--sizes').split(',').map((x) => x.split('x').map(Number)) : process.env.DESK_DOCK_DEBUG ? [[1424, 861]] : [[1920, 1017], [1424, 861]];
const THEMES = arg('--themes') ? arg('--themes').split(',').map((t) => [t, t === 'light' ? 'white' : 'blue']) : process.env.DESK_DOCK_DEBUG ? [['dark', 'blue']] : [['dark', 'blue'], ['light', 'white']];
const MARGIN = 8; // px around the model box
let pass = 0, fail = 0;
const detailText = (d) => (typeof d === 'string' ? d : (() => { try { return JSON.stringify(d); } catch { return String(d); } })());
const ok = (cond, name, detail = '') => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${detailText(detail)}`); } };

function makeScratch() {
  fs.rmSync(SCRATCH, { recursive: true, force: true });
  fs.mkdirSync(path.join(SCRATCH, 'scripts'), { recursive: true });
  for (const f of ['build-renderer.mjs', 'rig-version.mjs', 'seat-offset.mjs']) fs.copyFileSync(path.join(ROOT, 'scripts', f), path.join(SCRATCH, 'scripts', f));
  fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(SCRATCH, 'package.json'));
  fs.cpSync(srcRenderer, path.join(SCRATCH, 'src', 'renderer'), { recursive: true });
  fs.mkdirSync(path.join(SCRATCH, 'src', 'main'), { recursive: true });
  for (const f of ['providers.js', 'free-key-routes.js']) fs.copyFileSync(path.join(ROOT, 'src', 'main', f), path.join(SCRATCH, 'src', 'main', f));
  fs.cpSync(path.join(ROOT, 'src', 'next-tokens'), path.join(SCRATCH, 'src', 'next-tokens'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'vendor', 'laneboard', 'public'), path.join(SCRATCH, 'vendor', 'laneboard', 'public'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(SCRATCH, 'node_modules'), 'junction');
}
const removeScratch = () => { try { fs.unlinkSync(path.join(SCRATCH, 'node_modules')); } catch { /* none */ } fs.rmSync(SCRATCH, { recursive: true, force: true }); };

// The build, plus /model/zumi.vrm (the default avatar) and /room/* (the painted v2 room), read-only from the owner's material folders.
function serve(buildDir) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.glb': 'model/gltf-binary', '.vrm': 'application/octet-stream', '.vrma': 'application/octet-stream', '.mp4': 'video/mp4' };
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
    let file; let base;
    if (p === '/tokens.css') { file = path.join(ROOT, 'vendor', 'laneboard', 'public', 'tokens.css'); base = path.dirname(file); }
    else if (p === '/model/zumi.vrm') { file = MODEL; base = path.dirname(MODEL); }
    else if (p.startsWith('/room/')) { base = ROOM; file = path.join(ROOM, p.slice(6)); }
    else if (p.startsWith('/clips/')) { base = path.join(ROOT, 'assets', 'clips'); file = path.join(base, p.slice(7)); }
    else if (p === '/chair3d/plate-nochair.png') { base = path.join(ROOT, 'assets', 'chair3d'); file = path.join(base, CHAIRS.noChairPlate.file); }
    else if (p.startsWith('/chair3d/')) { const c = CHAIRS.chairs.find((x) => `/chair3d/${x.id}.glb` === p); base = path.join(ROOT, 'assets', 'chair3d'); file = path.join(base, c ? c.file : '__none__'); }
    else if (p === '/scenes/chair') { base = path.join(ROOT, 'assets', 'rooms-video'); file = path.join(base, SCENES.chair.file); }
    else if (p.startsWith('/scenes/') && VIDEO_DIR) { const r = SCENES.rooms.find((x) => `/scenes/${x.id}.mp4` === p); base = VIDEO_DIR; file = r ? path.join(VIDEO_DIR, r.file) : path.join(VIDEO_DIR, '__none__'); }
    else { base = buildDir; file = path.join(buildDir, p === '/' ? 'index.html' : p); }
    if (!path.resolve(file).startsWith(path.resolve(base))) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (e, buf) => {
      if (e) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); res.end(buf);
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

// The owner's layout (fixture words, no board data): 5 task updates, 4 waiting asks, the front desk with 18 replies (one shown, "+17") and one
// board card, 1 / 5. window.__cardCalls / __deskCalls record what reaches the host.
const FIXTURE = String.raw`(() => {
  const T = window.__texts || null;
  const at = Date.now() - 6 * 60000;
  const iso = (m) => new Date(Date.now() - m * 60000).toISOString();
  window.__cardCalls = []; window.__deskCalls = []; window.__talkSends = [];
  const steps = Array.from({ length: 22 }, (_, i) => ({ id: 's' + i, label: 'Step ' + (i + 1), state: i < 21 ? 'done' : 'active', sub: '' }));
  window.__hudFeed = { style: 'a', feed: {
    updates: [
      { id: 'V-03', title: 'Render the H3 video in the cloud queue', step: 'Run the H3 video in the queue', stepState: 'active', at: iso(2), health: 'green', steps, stepTotal: 22, stepId: 's21' },
      { id: 'C-59', title: 'Studio: documents from the boss go on the board', step: 'Plan + review', stepState: 'active', at: iso(2), health: 'green' },
      { id: 'H-03', title: 'Hunter tool: scan a test run', step: 'Sign in to the remote box', stepState: 'waiting', at: iso(6), health: 'yellow' },
      { id: 'T-31-DESK', title: 'Zumi says the answer out loud', step: 'Read the answer and the decision', stepState: 'blocked', at: iso(8), health: 'red' },
      { id: 'J-05', title: 'Task board: open source release', step: 'Put the new strip on the real board', stepState: 'blocked', at: iso(10), health: 'red' },
    ],
    waitingCount: 21,
    waiting: [
      { key: 'ask:w1', kind: 'ask', taskId: 'T-31-STREAM', title: 'Zumi stream', step: '', text: 'Pick the video Zumi makes on her own', since: iso(22 * 1440), refs: [], id: 'w1', rev: 1, options: [] },
      { key: 'ask:w2', kind: 'ask', taskId: 'L-01-COURT', title: 'Court', step: '', text: 'Look at the second draft of the ruling', since: iso(18 * 1440), refs: [], id: 'w2', rev: 1, options: [] },
      { key: 'ask:w3', kind: 'ask', taskId: 'OSS-03', title: 'Open source', step: '', text: 'Approve how the Discord works', since: iso(8 * 1440), refs: [], id: 'w3', rev: 1, options: [] },
      { key: 'ask:w4', kind: 'ask', taskId: 'J-06', title: 'Workers', step: '', text: 'Turn on the paid workers', since: iso(5 * 1440), refs: [], id: 'w4', rev: 1, options: [] },
    ],
  } };
  window.__cfg = window.__cfg || {};
  window.__cfg.hud = {
    getPrefs: async () => ({ style: 'a' }), setPrefs: async (p) => ({ style: p.style }), ready: async () => {},
    onFeed: (cb) => { setTimeout(() => cb(window.__hudFeed), 50); return () => {}; },
  };
  window.__deskItems = Array.from({ length: 18 }, (_, i) => ({ key: 'fb-' + (100 + i), kind: 'reply', task_id: 'C-59', task_title: 'Studio: documents from the boss go on the board, then the web update + the video fix', say: 'A client task has news.', text: 'Done: the board has the documents.\n\n- Step 1 web update\n- Step 2 video fix', at: new Date(at + i * 1000).toISOString() }));
  if (T && T.desk) for (const it of window.__deskItems) Object.assign(it, { task_title: T.desk.task_title, say: T.desk.say, text: T.desk.text });
  const dsubs = [];
  window.__cfg.desk = {
    list: async () => ({ ok: true, items: window.__deskItems.slice(), board: { ok: true, reason: null } }),
    askback: async (a) => { window.__deskCalls.push(JSON.stringify(a)); return { ok: true }; },
    onChange: (cb) => { dsubs.push(cb); return () => {}; },
  };
  const card = { id: 'c-0000eeee', kind: 'ask', source: { type: 'board', ref: 'C-60/ask-500@1' }, title: 'PICK THE FIRST CHARACTER FOR THE MASCOT BAND? Default: a round apricot hamster playing a ukulele (picture 1). Option 2: a pink mochi playing keys...', context: 'Default: the hamster (picture 1)', options: [{ id: 'approve', label: 'Duyệt' }, { id: 'reject', label: 'Chưa đạt' }], recommended: null, allowText: true, goal: '', state: 'open', createdAt: at, snoozedUntil: null, staleAt: at + 7 * 86400000, answer: null };
  if (T && T.card) Object.assign(card, { title: T.card.title, context: T.card.context || '' });
  const more = [1, 2, 3, 4].map((n) => ({ ...card, id: 'c-0000eee' + n, source: { type: 'board', ref: 'C-60/ask-50' + n + '@1' }, title: (T && T.more && T.more[n - 1] && T.more[n - 1].title) || 'Another decision ' + n }));
  window.__cfg.cards = {
    list: async () => { const o = [card, ...more].filter((c) => c.state === 'open'); return { ok: true, items: JSON.parse(JSON.stringify(o)), shown: o[0] ? JSON.parse(JSON.stringify(o[0])) : null, count: o.length }; },
    answer: async (id, a) => { window.__cardCalls.push('answer:' + JSON.stringify([id, a])); return { ok: false, error: 'locked' }; },
    snooze: async (id, w) => { window.__cardCalls.push('snooze:' + JSON.stringify([id, w])); return { ok: false, error: 'closed' }; },
    dismiss: async (id) => { window.__cardCalls.push('dismiss:' + JSON.stringify([id])); return { ok: false, error: 'closed' }; },
    onChange: () => () => {},
  };
})();`;

function stubScript() {
  const chair = CHAIR ? CHAIRS.chairs.find((c) => c.id === CHAIR) : null;
  const chairs = chair ? { selected: chair.id, noChairPlateUrl: '/chair3d/plate-nochair.png', hideOccluders: CHAIRS.hideOccluders || [], chairs: [{ id: chair.id, label: chair.label, url: `/chair3d/${chair.id}.glb`, seat: chair.seat, reclineDeg: chair.reclineDeg, look: chair.look || {} }], error: null } : { chairs: [], selected: null };
  const sceneRoom = SCENE ? SCENES.rooms.find((r) => r.id === SCENE) : null;
  const scenes = sceneRoom ? { selected: sceneRoom.id, geometry: { plateSize: SCENES.plateSize, videoSize: SCENES.videoSize, identity: SCENES.identity, pivot: SCENES.pivot, chair: { url: '/scenes/chair', x: SCENES.chair.x, y: SCENES.chair.y } }, rooms: [{ id: sceneRoom.id, label: sceneRoom.label, status: sceneRoom.status, url: `/scenes/${sceneRoom.id}.mp4`, framing: sceneRoom.framing }] } : { rooms: [], geometry: null, selected: null };
  const clips = fs.readdirSync(path.join(ROOT, 'assets', 'clips')).map((f) => /^([\w.-]{1,64})\.(vrma|fbx)$/i.exec(f)).filter(Boolean).map((m) => ({ name: m[1], url: `/clips/${encodeURIComponent(m[0])}` })); // main.js listClips over the shipped clips
  const info = { version: '0.0.0-check', packaged: false, disabledViews: [], ownerAdmin: false, boardPartition: 'persist:check', demo: false, selftest: false };
  return `(() => {
    const deep = () => new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : deep()), apply: () => Promise.resolve(deep()) });
    const withFallback = (o) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : (k === 'then' || k === 'memory' || k === 'stt' || k === 'cards' || k === 'desk' ? undefined : deep())) });
    const talk = withFallback({ send: (text) => { window.__talkSends.push(text); return Promise.resolve(); }, onSay: () => {} });
    const models = { models: [{ id: 'zumi', file: 'zumi.vrm', url: '/model/zumi.vrm', label: 'Zumi' }], selected: 'zumi' };
    const rooms = { rooms: [{ id: 'default-v2', source: 'default-v2', schemaVersion: 2, label: 'Room', hasManifest: true, url: location.origin + '/room/room.json', warnings: [], stats: null }], selected: 'default-v2', geometry: null };
    window.zumi = withFallback({ info: async () => (${JSON.stringify(info)}), listModels: async () => models, listClips: async () => (${JSON.stringify(clips)}),
      rooms: withFallback({ list: async () => rooms }), scenes: withFallback({ list: async () => (${JSON.stringify(scenes)}) }),
      chairs: withFallback({ list: async () => (${JSON.stringify(chairs)}) }), wardrobe: withFallback({ canUndo: async () => false }), ui: withFallback({ getLang: async () => 'en', setLang: async () => {} }),
      board: withFallback({ state: async () => ({ ok: false, reason: 'unconfigured' }), status: async () => ({ configured: false, mode: 'local' }) }), talk,
      hud: withFallback(window.__cfg.hud) });
    window.zumi.cards = window.__cfg.cards;
    window.zumi.desk = window.__cfg.desk;
    HTMLElement.prototype.loadURL = function () { return Promise.resolve(); };
  })();`;
}

async function pageFor(browser, server, [w, h], theme) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const bad = [];
  page.on('pageerror', (e) => { bad.push(`pageerror: ${String(e.message).split('\n')[0]}`); if (process.env.DESK_DOCK_DEBUG) console.log(`DEBUG ${e.stack}`); });
  page.on('console', (m) => { if (m.type() === 'error') bad.push(`console: ${m.text().split('\n')[0]}`); });
  page.on('response', (r) => { if (r.status() >= 400) bad.push(`http ${r.status()}: ${r.url()}`); });
  await page.addInitScript(`try { localStorage.setItem('zumi.theme', ${JSON.stringify(theme)}); } catch {}`);
  // A clean holo store per scenario: a remembered drag from an earlier page/run must never leak in and pin a card over the model.
  await page.addInitScript(`try { localStorage.removeItem('zumi.desk.holo'); } catch {}`);
  if (TEXTS) await page.addInitScript(`window.__texts = ${JSON.stringify(TEXTS)};`);
  await page.addInitScript(FIXTURE);
  await page.addInitScript(stubScript());
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.getElementById('app-version') && document.getElementById('app-version').textContent.startsWith('v0.0.0'), null, { timeout: 30000 });
  await page.waitForFunction(() => document.getElementById('loading').hidden && document.getElementById('empty-model').hidden, null, { timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById('hud').hidden && document.querySelectorAll('#hud-updates .hud-item').length > 0, null, { timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => { const s = document.getElementById('card-strip'), d = document.getElementById('desk-bubbles'); return s && !s.hidden && d && !d.hidden; }, null, { timeout: 15000 }).catch(() => {});
  // The arm watch: from the model's first frames (the entrance waves both hands) to the end of the settle, every frame an arm sample
  // (upper arm .. finger tip) inside a dock card's box (+10 px, clearance.js's margin) while the dock is still shown is a violation.
  await page.evaluate(() => {
    const w = { frames: 0, near: 0, hits: [] }; window.__armWatch = w;
    const chain = ['UpperArm', 'LowerArm', 'Hand', 'MiddleProximal', 'MiddleDistal'];
    const until = performance.now() + 9000;
    const tick = () => {
      if (performance.now() > until) return; requestAnimationFrame(tick);
      const s = window.__zumiScene, vrm = s && s.getModel(), dock = document.getElementById('desk-dock'); if (!vrm || !dock) return;
      const cr = document.getElementById('stage-canvas').getBoundingClientRect();
      const dockShown = parseFloat(getComputedStyle(dock).opacity) > 0.15;
      const cards = [...dock.children].filter((el) => !el.hidden).map((el) => ({ el, box: el.getBoundingClientRect() })).filter(({ box }) => box.width > 0); if (!cards.length) return;
      w.frames++;
      for (const side of ['left', 'right']) for (const b of chain) {
        const n = vrm.humanoid.getRawBoneNode(side + b); if (!n) continue;
        const q = n.getWorldPosition(new s.THREE.Vector3()).project(s.camera); const x = cr.left + ((q.x + 1) / 2) * cr.width, y = cr.top + ((1 - q.y) / 2) * cr.height;
        const near = cards.filter(({ box: r }) => x > r.left - 10 && x < r.right + 10 && y > r.top - 10 && y < r.bottom + 10);
        if (near.length) { w.near++; if (dockShown && near.some(({ el }) => parseFloat(getComputedStyle(el).opacity) > 0.15) && w.hits.length < 10) w.hits.push(`${side}${b}@${Math.round(x)},${Math.round(y)}`); }
      }
    };
    requestAnimationFrame(tick);
  });
  await page.waitForTimeout(9500); // the entrance (a bounce, a two-hand wave) is over and the seat settles; the HUD's panel fits its line
  if (process.env.DESK_DOCK_DEBUG) console.log('DEBUG state', JSON.stringify(await page.evaluate(() => ({ room: Boolean(window.__zumiScene && window.__zumiScene.director.room), view: window.__zumiScene && window.__zumiScene.director.view }))), bad.join(' | '));
  return { page, bad };
}

// The avatar's on-screen box (client px): every humanoid bone of the live, posed VRM (window.__zumiScene, the dev seam) projected with the
// stage camera (the legs left out: the talk camera frames her from the hips up), the head extended to the top of the hair, each point grown
// by the body's half-thickness (px per metre at the chest's depth), cut to the stage; of 7 frames 300 ms apart the smallest (her rest
// pose: an arm passing by is the arm watch's case, pageFor; the wider window spans a whole idle gesture, which 3 frames can all land
// inside, growing the box over the dock and failing a run for nothing). Grown by MARGIN. Bones, not pixels: the room's props and the
// chair share the canvas.
async function modelBox(page) {
  let box = null;
  for (let i = 0; i < 7; i++) {
    if (i) await page.waitForTimeout(300);
    const b = await page.evaluate(() => {
      const s = window.__zumiScene; const vrm = s && s.getModel(); if (!vrm || !vrm.humanoid) return null;
      const { THREE, camera } = s; const cr = document.getElementById('stage-canvas').getBoundingClientRect();
      vrm.scene.updateMatrixWorld(true); camera.updateMatrixWorld(true);
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      const toScreen = (p) => { const q = p.clone().project(camera); return { x: cr.left + ((q.x + 1) / 2) * cr.width, y: cr.top + ((1 - q.y) / 2) * cr.height }; };
      const R = 0.11; // m: arm / torso half-thickness, the sleeve and the jacket included
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, n = 0;
      // px per metre at the chest's depth: a hand resting on the lap sits close to the lens, and its own depth would blow its radius up
      const chest = vrm.humanoid.getRawBoneNode('chest') || vrm.humanoid.getRawBoneNode('spine');
      const c0 = chest.getWorldPosition(new THREE.Vector3()), s0 = toScreen(c0), s1 = toScreen(c0.clone().addScaledVector(right, 1));
      const pxPerM = Math.hypot(s1.x - s0.x, s1.y - s0.y);
      const add = (p, r) => { const c = toScreen(p), d = r * pxPerM; x0 = Math.min(x0, c.x - d); x1 = Math.max(x1, c.x + d); y0 = Math.min(y0, c.y - d); y1 = Math.max(y1, c.y + d); n++; };
      for (const name of Object.keys(vrm.humanoid.humanBones)) {
        if (/Leg|Foot|Toes/.test(name)) continue; // the talk camera frames her from the hips up: the seated legs reach toward the lens under the stage's bottom edge
        const node = vrm.humanoid.getRawBoneNode(name); if (!node) continue;
        const p = node.getWorldPosition(new THREE.Vector3());
        add(p, R);
        if (name === 'head') add(p.clone().add(new THREE.Vector3(0, 0.2, 0)), 0.16); // the top of the hair and the headset, 0.16 m wide each side
      }
      return n ? { left: Math.max(x0, cr.left), top: Math.max(y0, cr.top), right: Math.min(x1, cr.right), bottom: Math.min(y1, cr.bottom), bones: n } : null; // the part on the stage
    });
    if (b && (!box || area(b) < area(box))) box = b; // the rest pose: the smallest of the frames (an idle stretch or wave is the arm watch's case)
  }
  if (!box) return null;
  return { left: box.left - MARGIN, top: box.top - MARGIN, right: box.right + MARGIN, bottom: box.bottom + MARGIN, bones: box.bones };
}

/** A shot with the model box and the dock outlined (QC evidence for the overlap verdict). */
async function boxShot(page, model, file) {
  await page.evaluate((m) => {
    const d = document.createElement('div'); d.id = '__modelbox';
    Object.assign(d.style, { position: 'fixed', left: `${m.left}px`, top: `${m.top}px`, width: `${m.right - m.left}px`, height: `${m.bottom - m.top}px`, outline: '2px dashed #ff00ff', zIndex: 99999, pointerEvents: 'none' });
    document.body.appendChild(d);
    const dock = document.getElementById('desk-dock'); if (dock) dock.style.outline = '2px dashed #00ff66';
  }, model);
  await page.screenshot({ path: file });
  await page.evaluate(() => { document.getElementById('__modelbox').remove(); const dock = document.getElementById('desk-dock'); if (dock) dock.style.outline = ''; });
}

// What covers the stage: the HUD panels and the dock's panels (client px rects), plus the stage and window rects.
const layout = (page) => page.evaluate(() => {
  const r = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; };
  const shown = (el) => el && el.getClientRects().length > 0 && !el.closest('[hidden]') && getComputedStyle(el).visibility !== 'hidden';
  const stage = document.getElementById('stage');
  const dock = document.getElementById('desk-dock');
  const hud = [...document.querySelectorAll('#hud .hud-panel')].filter(shown).map((el) => ({ id: el.id || el.className.split(' ').slice(0, 2).join('.'), ...r(el) }));
  const d = dock && shown(dock) ? r(dock) : null;
  const clip = (b) => (d ? { left: Math.max(b.left, d.left), top: Math.max(b.top, d.top), right: Math.min(b.right, d.right), bottom: Math.min(b.bottom, d.bottom) } : b);
  const deskPanels = dock ? [...dock.children].filter(shown).map((el) => ({ id: el.id, ...clip(r(el)) })).filter((b) => b.bottom > b.top && b.right > b.left) : [];
  const desk = document.getElementById('desk-bubbles'), strip = document.getElementById('card-strip');
  return {
    win: { w: innerWidth, h: innerHeight }, stage: r(stage), dock: dock && shown(dock) ? r(dock) : null, hud, deskPanels,
    deskIn: desk ? (desk.closest('#desk-dock') ? 'dock' : desk.closest('footer.composer') ? 'chat' : 'other') : 'none',
    stripIn: strip ? (strip.closest('#desk-dock') ? 'dock' : strip.closest('footer.composer') ? 'chat' : 'other') : 'none',
    holo: Boolean(strip && strip.classList.contains('hud-panel')),
    dockInStage: Boolean(dock && dock.parentElement === stage),
    cardsShown: shown(desk) && shown(strip),
  };
});

const inter = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
/** Area (px^2, 2 px grid) of `box` not covered by the union of `covers`. */
function freeArea(box, covers) {
  const G = 2; let free = 0;
  for (let y = box.top; y < box.bottom; y += G) for (let x = box.left; x < box.right; x += G) {
    if (!covers.some((c) => x >= c.left && x < c.right && y >= c.top && y < c.bottom)) free += G * G;
  }
  return free;
}
const area = (b) => Math.max(0, b.right - b.left) * Math.max(0, b.bottom - b.top);

// Every visible dock button: on screen and the topmost element at its centre.
// Hit-test every dock button at its centre. The dock legitimately steps aside (opacity 0, pointer-events none) while one of Zumi's arms
// passes over a card, so wait -- as a user would -- for it to be back before asking what is on top; a dock that never returns still fails.
const buttonsReachable = async (page) => {
  await page.waitForFunction(() => {
    const d = document.getElementById('desk-dock');
    return d && !d.classList.contains('yield') && parseFloat(getComputedStyle(d).opacity) > 0.15;
  }, null, { timeout: 5000 }).catch(() => {});
  return page.evaluate(() => {
    const dock = document.getElementById('desk-dock'); if (!dock) return { n: 0, bad: ['no dock'] };
    const btns = [...dock.querySelectorAll('button')].filter((b) => b.getClientRects().length && !b.closest('[hidden]'));
    const bad = [];
    for (const b of btns) {
      const r = b.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const top = document.elementFromPoint(x, y);
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight || !(top === b || b.contains(top))) bad.push(`${b.dataset.act || b.textContent}@${Math.round(x)},${Math.round(y)} -> ${top && (top.id || top.className || top.tagName)}`);
    }
    return { n: btns.length, bad };
  });
};

// Contrast (WCAG 2.1) of every dock text and button against its panel's own background colour, composited over black and over white (the
// room behind a 90 % panel; the worse of the two counts). Colours as the engine computes them: rgb(), rgba() or color(srgb ...).
const contrastProbe = (page) => page.evaluate(() => {
  const parse = (c) => {
    let m = /^rgba?\(([^)]+)\)/.exec(c);
    if (m) { const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [v[0] / 255, v[1] / 255, v[2] / 255, v.length > 3 ? v[3] : 1]; }
    m = /^color\(srgb ([^)]+)\)/.exec(c);
    if (m) { const v = m[1].split(/[ /]+/).filter(Boolean).map(Number); return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1]; }
    return null;
  };
  const over = (fg, bg) => [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
  const lum = (c) => { const f = (x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const out = [];
  for (const panel of document.querySelectorAll('#desk-dock > .desk-holo:not([hidden])')) {
    const bg = parse(getComputedStyle(panel).backgroundColor); if (!bg) { out.push({ sel: panel.id, bad: 'no bg' }); continue; }
    const grounds = [over(bg, [0, 0, 0]), over(bg, [1, 1, 1])];
    const nodes = [...panel.querySelectorAll('.desk-label, .desk-extra, .desk-title, .desk-say, .card-label, .card-count, .card-title, .card-context, button')].filter((e) => e.getClientRects().length && !e.closest('[hidden]'));
    for (const e of nodes) {
      const cs = getComputedStyle(e); const fg = parse(cs.color); if (!fg) continue;
      const own = parse(cs.backgroundColor);
      const r = Math.min(...grounds.map((g) => { const back = own && own[3] > 0 ? over(own, g) : g; return ratio(over(fg, back), back); }));
      out.push({ sel: `${panel.id} ${e.className || e.tagName}${e.dataset.act ? `[${e.dataset.act}]` : ''}`, ratio: Math.round(r * 100) / 100, size: cs.fontSize });
    }
  }
  return out;
});

// Show the "I understand..." box as a real-AI turn leaves it (the talk code's own nodes, filled here: no talk code runs).
const showAnalysis = (page) => page.evaluate(() => {
  const set = (id, t) => { const e = document.getElementById(id); e.textContent = t; };
  set('an-understood', 'Anh wants the mascot band to start with one character, and asks which one goes first.');
  set('an-plan', 'Show the two pictures side by side and keep the hamster as the default pick.');
  set('an-why', 'The board card already has a default; a second look costs one tap.');
  document.getElementById('an-lines').hidden = false; document.getElementById('an-missing').hidden = true;
  document.getElementById('analysis').hidden = false;
});
const hideAnalysis = (page) => page.evaluate(() => { document.getElementById('analysis').hidden = true; });
const rectOf = (page, id) => page.evaluate((i) => { const e = document.getElementById(i); if (!e || !e.getClientRects().length || e.closest('[hidden]')) return null; const b = e.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; }, id);

// Expanded states: the card's own buttons on top as they are; every other dock button on top once scrolled to (the column scrolls).
const expandedReach = (page, activeId) => page.evaluate((active) => {
  const dock = document.getElementById('desk-dock'); if (!dock) return { n: 0, bad: ['no dock'] };
  const onTop = (b) => { const r = b.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const t = document.elementFromPoint(x, y); return x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight && (t === b || b.contains(t)); };
  const btns = [...dock.querySelectorAll('button')].filter((b) => b.getClientRects().length && !b.closest('[hidden]'));
  const own = btns.filter((b) => b.closest(`#${active}`)), other = btns.filter((b) => !b.closest(`#${active}`));
  const bad = own.filter((b) => !onTop(b)).map((b) => `own:${b.dataset.act || b.textContent}`);
  const keep = dock.scrollTop;
  for (const b of other) { b.scrollIntoView({ block: 'nearest' }); if (!onTop(b)) bad.push(`other:${b.dataset.act || b.textContent}`); }
  dock.scrollTop = keep; document.getElementById(active).scrollIntoView({ block: 'nearest' });
  return { n: btns.length, own: own.length, bad, scrolls: dock.scrollHeight > dock.clientHeight + 1 };
}, activeId);

const EXPANDED = [
  { name: 'later', card: 'card-strip', open: '#card-strip [data-act="later"]', close: '#card-strip [data-act="later"]', ready: () => !document.querySelector('#desk-dock .card-snooze').hidden },
  { name: 'other', card: 'card-strip', open: '#card-strip [data-act="other"]', close: '#card-reply-chip [data-act="cancel-reply"]', ready: () => !document.getElementById('card-reply-chip').hidden },
  { name: 'seeall', card: 'card-all', open: '#card-strip [data-act="all"]', close: '#card-all [data-act="close-all"]', ready: () => !document.getElementById('card-all').hidden },
];

async function expandedStates(page, label, themeName, size) {
  for (const st of EXPANDED) {
    const L = `${label} ${st.name}`;
    await page.click(st.open);
    await page.waitForFunction(st.ready, null, { timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(400); // the stage refits (the chip shrinks it) and the dock brings the card into view
    const lay = await layout(page);
    const model = await modelBox(page);
    const st_ = lay.stage;
    ok(lay.dock && lay.dock.top >= st_.top && lay.dock.bottom <= st_.bottom + 0.5 && lay.dock.left >= st_.left && lay.dock.right <= st_.right + 0.5, `${L}: the dock stays inside the stage`, JSON.stringify({ dock: lay.dock, st: st_ }));
    const hitHud = lay.deskPanels.flatMap((p) => lay.hud.filter((h) => inter(p, h) > 0).map((h) => `${p.id}x${h.id}`));
    ok(!hitHud.length, `${L}: no dock card overlaps a HUD panel`, JSON.stringify(hitHud));
    const covers = [...lay.hud, ...lay.deskPanels];
    ok(model && freeArea(model, covers) >= area(model) - 8, `${L}: the model box stays 100% visible`, JSON.stringify({ model, free: model && freeArea(model, covers), area: model && area(model) }));
    const cut = await page.evaluate(() => {
      const d = document.getElementById('desk-dock').getBoundingClientRect();
      return [...document.querySelectorAll('#desk-dock button')].filter((b) => b.getClientRects().length && !b.closest('[hidden]')).map((b) => ({ b, r: b.getBoundingClientRect() }))
        .filter(({ r }) => r.bottom > d.top + 0.5 && r.top < d.bottom - 0.5 && (r.top < d.top - 0.5 || r.bottom > d.bottom + 0.5)).map(({ b, r }) => `${b.dataset.act || b.textContent}@${Math.round(r.top)}-${Math.round(r.bottom)} in ${Math.round(d.top)}-${Math.round(d.bottom)}`);
    });
    ok(!cut.length, `${L}: no dock button is cut by the column's edge (whole, or out of view)`, JSON.stringify(cut));
    // one card open at a time: an open card shows its buttons; the reply, the decision and the See all list never show theirs together
    const open = await page.evaluate(() => {
      const shows = (sel) => [...document.querySelectorAll(sel)].some((b) => b.getClientRects().length && !b.closest('[hidden]'));
      return [shows('#desk-dock .desk-bubble button') && 'reply', shows('#desk-dock #card-strip button') && 'decision', shows('#desk-dock #card-all button') && 'list'].filter(Boolean);
    });
    const want = { more: 'reply', later: 'decision', other: 'decision', seeall: 'list' }[st.name];
    ok(open.length === 1 && open[0] === want, `${L}: only one card is open at a time (${want})`, JSON.stringify(open));
    const reach = await expandedReach(page, st.card);
    ok(reach.own >= 1 && !reach.bad.length, `${L}: the card's own buttons are on top; every other dock button comes on top once scrolled to (${reach.scrolls ? 'the column scrolls' : 'no scroll'})`, JSON.stringify(reach));
    if (shotsDir && themeName === 'dark') await page.screenshot({ path: path.join(shotsDir, `${tag}-${themeName}-${size[0]}x${size[1]}-${st.name}.png`) });
    await page.click(st.close).catch(() => {});
    await page.waitForTimeout(200);
  }
}

// A two-line Vietnamese subtitle (the say-line node, filled here: no speech code runs) with the dock shown.
async function subtitleCase(page, label, themeName, size) {
  const text = (TEXTS && TEXTS.more && TEXTS.more[1] && TEXTS.more[2] && `${TEXTS.more[1].title} ${TEXTS.more[2].title}`) || 'Em đã gửi bản dựng mới lên bảng, anh xem thử phần giới thiệu và phần giá rồi duyệt giúp em trước tối nay nhé, còn phần video em làm tiếp ngày mai.';
  const sub = await page.evaluate((t) => {
    const el = document.getElementById('say-line'); el.textContent = t; el.hidden = false;
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    const range = document.createRange(); range.selectNodeContents(el);
    const lines = new Set([...range.getClientRects()].map((q) => Math.round(q.top))).size; // one line box per distinct top
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, lines, font: cs.fontSize, clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 };
  }, text);
  const lay = await layout(page);
  const hit = lay.deskPanels.filter((p) => inter(p, sub) > 0).map((p) => p.id);
  ok(!hit.length && !sub.clipped && sub.lines >= 2 && sub.left >= lay.stage.left && sub.right <= lay.stage.right + 0.5 && sub.bottom <= lay.stage.bottom + 0.5, `${label}: a ${sub.lines}-line subtitle and the dock do not overlap; the subtitle is not clipped`, JSON.stringify({ sub, hit }));
  if (shotsDir && themeName === 'dark') await page.screenshot({ path: path.join(shotsDir, `${tag}-${themeName}-${size[0]}x${size[1]}-subtitle.png`) });
  await page.evaluate(() => { const el = document.getElementById('say-line'); el.textContent = ''; el.hidden = true; });
}

// Forced arm: ONE card is moved over her arm (inline style), so a real projected arm sample is inside its zone. That card must step
// aside and the other card must stay visible (the yield is per card); a card in use stays shown; it comes back when moved home; and
// the toggle's on click clears any yield state, so no card is ever left stuck invisible (alpha.16 shots d2/e2).
async function forcedArm(page, label, themeName, size, model) {
  const L = `${label} forced arm`;
  const state = (id) => page.evaluate((i) => {
    const d = document.getElementById(i), dock = document.getElementById('desk-dock');
    return d ? { yield: d.classList.contains('yield'), own: parseFloat(getComputedStyle(d).opacity), opacity: parseFloat(getComputedStyle(d).opacity) * parseFloat(getComputedStyle(dock).opacity) } : null;
  }, id);
  const dockState = () => page.evaluate(() => { const d = document.getElementById('desk-dock'); return { yield: d.classList.contains('yield'), opacity: parseFloat(getComputedStyle(d).opacity) }; });
  const arm = await page.evaluate(() => { const s = window.__zumiScene, vrm = s.getModel(); const cr = document.getElementById('stage-canvas').getBoundingClientRect(); const q = vrm.humanoid.getRawBoneNode('leftLowerArm').getWorldPosition(new s.THREE.Vector3()).project(s.camera); return { x: cr.left + ((q.x + 1) / 2) * cr.width, y: cr.top + ((1 - q.y) / 2) * cr.height }; });
  const settle = async (want, id) => { const end = Date.now() + 8000; let v = await state(id); while (!want(v) && Date.now() < end) { await page.waitForTimeout(150); v = await state(id); } return v; };
  const placeOverArm = (id) => page.evaluate(({ i, a }) => { const el = document.getElementById(i); const r = el.getBoundingClientRect(); el.classList.add('desk-pos'); el.style.position = 'fixed'; el.style.width = `${r.width}px`; el.style.left = `${Math.round(a.x - 40)}px`; el.style.top = `${Math.round(a.y - 120)}px`; }, { i: id, a: arm });
  const placeHome = (id) => page.evaluate((i) => { const el = document.getElementById(i); el.style.cssText = ''; el.classList.remove('desk-pos'); }, id);
  await placeOverArm('card-strip');
  const near = await settle((v) => v && v.yield && v.opacity < 0.15, 'card-strip');
  const other = await state('desk-bubbles');
  ok(near && near.yield && near.opacity < 0.15, `${L}: a card over the arm yields`, JSON.stringify({ arm, near }));
  ok(other && !other.yield && other.opacity > 0.5, `${L}: the other card stays visible (the yield is per card, not the whole dock)`, JSON.stringify(other));
  if (shotsDir && themeName === 'dark') await page.screenshot({ path: path.join(shotsDir, `${tag}-${themeName}-${size[0]}x${size[1]}-arm-near.png`) });
  await page.evaluate(() => { const b = document.querySelector('#card-strip button'); if (b) b.focus(); });
  const focused = await settle((v) => v && !v.yield && v.opacity > 0.9, 'card-strip');
  ok(focused && !focused.yield && focused.opacity > 0.9, `${L}: a card with a focused button stays shown, arm or not`, JSON.stringify(focused));
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await settle((v) => v && v.yield, 'card-strip');
  const box = await page.evaluate(() => { const b = document.getElementById('card-strip').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + 12 }; });
  await page.mouse.move(box.x, box.y);
  const hovered = await settle((v) => v && !v.yield && v.opacity > 0.9, 'card-strip');
  ok(hovered && !hovered.yield && hovered.opacity > 0.9, `${L}: the pointer on the card keeps it shown, arm or not`, JSON.stringify(hovered));
  await page.mouse.move(5, 5);
  await placeHome('card-strip');
  const home = await settle((v) => v && !v.yield && v.opacity > 0.9, 'card-strip');
  const homeOther = await state('desk-bubbles');
  ok(home && !home.yield && home.opacity > 0.9 && homeOther && homeOther.opacity > 0.5, `${L}: moved home, away from the arm, both cards are back`, JSON.stringify({ home, homeOther }));
  // Toggle off then on while the card is still over the arm: the on click resets the yield state at once (effective opacity: the
  // dock and the card together), so the user never flips the toggle and sees nothing.
  await placeOverArm('card-strip');
  await settle((v) => v && v.yield, 'card-strip');
  await page.evaluate(() => { const t = document.getElementById('desk-holo-toggle'); t.click(); t.click(); });
  await page.waitForTimeout(300); // the on click clears the yield at once; the card fades back in over .2 s
  const toggled = await page.evaluate(() => {
    const d = document.getElementById('desk-dock'); const el = document.getElementById('card-strip');
    const dc = getComputedStyle(d), ec = getComputedStyle(el);
    return { hidden: d.hidden, dockYield: d.classList.contains('yield'), cardYield: el.classList.contains('yield'), effectiveOpacity: parseFloat(dc.opacity) * parseFloat(ec.opacity), dockOpacity: parseFloat(dc.opacity), cardOpacity: parseFloat(ec.opacity), yielded: [...d.children].filter((e) => e.classList.contains('yield')).map((e) => e.id) };
  });
  ok(!toggled.hidden && !toggled.dockYield && !toggled.cardYield && !toggled.yielded.length && toggled.effectiveOpacity > 0.5,
    `${L}: turning the cards on clears the yield state at once (no card left invisible)`, JSON.stringify(toggled));
  await placeHome('card-strip');
  const back = await settle((v) => v && !v.yield && v.opacity > 0.9, 'card-strip');
  const backOther = await state('desk-bubbles');
  ok(back && back.opacity > 0.9 && backOther && backOther.opacity > 0.5 && (await dockState()).opacity > 0.9, `${L}: after the toggle both cards are visible again`, JSON.stringify({ back, backOther }));
}

// Installed-build regression (alpha.16 shots d2/e2, 26-11): a card released over Zumi's face used to snap to the stage bottom, over her
// arms; the dock's arm-yield then faded the WHOLE dock, so both cards vanished and stayed gone through toggle off/on. At the two sizes
// of the owner shots the released card must land outside the face box AND the arm zone the yield uses (each projected arm sample grown
// by the HUD's 90 px reach), the other card must stay visible, and toggle off/on must show both again.
async function holoFaceDrop(page, [w, h], bad) {
  const L = `face drop ${w}x${h}`;
  const stageRect = () => page.evaluate(() => { const b = document.getElementById('stage').getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; });
  const cardBox = (id) => page.evaluate((i) => {
    const el = document.getElementById(i); if (!el) return null;
    const r = el.getBoundingClientRect(); const hd = el.querySelector('.desk-head, .card-head');
    if (!hd) return null; const hr = hd.getBoundingClientRect();
    return { x: Math.round(hr.left + Math.min(24, hr.width / 2)), y: Math.round(hr.top + hr.height / 2), rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } };
  }, id);
  const faceBox = () => page.evaluate(() => {
    const s = window.__zumiScene, vrm = s && s.getModel(); if (!vrm) return null;
    const node = vrm.humanoid.getRawBoneNode('head'); if (!node) return null;
    const cr = document.getElementById('stage-canvas').getBoundingClientRect();
    const sc = (vrm.scale && vrm.scale.x) || 1, hb = 0.11 * sc;
    const p = node.getWorldPosition(new s.THREE.Vector3());
    const pts = [[-hb, -hb], [hb, -hb], [hb, hb], [-hb, hb]].map(([dx, dy]) => { const q = p.clone(); q.x += dx; q.y += dy; q.project(s.camera); return { x: cr.left + ((q.x + 1) / 2) * cr.width, y: cr.top + ((1 - q.y) / 2) * cr.height }; });
    return { left: Math.min(...pts.map((q) => q.x)), top: Math.min(...pts.map((q) => q.y)), right: Math.max(...pts.map((q) => q.x)), bottom: Math.max(...pts.map((q) => q.y)) };
  });
  const armSamples = () => page.evaluate(() => {
    const s = window.__zumiScene, vrm = s && s.getModel(); if (!vrm || !s.camera) return [];
    const THREE = s.THREE, camera = s.camera, cr = document.getElementById('stage-canvas').getBoundingClientRect();
    const chain = ['UpperArm', 'LowerArm', 'Hand', 'MiddleIntermediate', 'MiddleDistal'];
    const out = [];
    const push = (p) => { const q = p.clone().project(camera); out.push({ x: cr.left + ((q.x + 1) / 2) * cr.width, y: cr.top + ((1 - q.y) / 2) * cr.height }); };
    for (const side of ['left', 'right']) {
      const pos = chain.map((n) => { const b = vrm.humanoid.getRawBoneNode(side + n); return b ? b.getWorldPosition(new THREE.Vector3()) : null; });
      for (let i = 0; i < pos.length - 1; i++) {
        if (!pos[i] || !pos[i + 1]) continue;
        for (let k = 0; k <= 6; k++) push(new THREE.Vector3().lerpVectors(pos[i], pos[i + 1], k / 6));
      }
      const [, , , mid, dist] = pos;
      if (mid && dist) push(new THREE.Vector3().subVectors(dist, mid).multiplyScalar(1.2).add(dist));
    }
    return out;
  });
  const cardState = (id) => page.evaluate((i) => {
    const el = document.getElementById(i), dock = document.getElementById('desk-dock');
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { own: parseFloat(cs.opacity), opacity: parseFloat(cs.opacity) * parseFloat(getComputedStyle(dock).opacity), hidden: el.hidden, yield: el.classList.contains('yield'), connected: el.isConnected, width: el.getBoundingClientRect().width };
  }, id);
  const settle = () => page.evaluate(() => Promise.race([
    Promise.all(document.getAnimations().filter((a) => { const t = a.effect && a.effect.getComputedTiming(); return t && t.iterations !== Infinity; }).map((a) => a.finished.catch(() => {}))),
    new Promise((r) => setTimeout(r, 2000)),
  ]));
  await settle();
  const st0 = await stageRect();
  const before = await cardBox('card-strip');
  const face = await faceBox();
  if (!before || !face) { ok(false, `${L}: the decision card and the face box are on the stage`, JSON.stringify({ before, face })); return; }
  const dx = (face.left + face.right) / 2 - (before.rect.left + before.rect.right) / 2;
  const dy = (face.top + face.bottom) / 2 - (before.rect.top + before.rect.bottom) / 2;
  await page.mouse.move(before.x, before.y);
  await page.mouse.down();
  await page.mouse.move(before.x + dx, before.y + dy, { steps: 8 });
  const armsAtDrop = await armSamples();
  const faceAtDrop = await faceBox();
  await page.mouse.up();
  await page.waitForTimeout(160);
  const snapped = await cardBox('card-strip');
  const desk = await cardState('desk-bubbles');
  const strip = await cardState('card-strip');
  const zones = armsAtDrop.map((p) => ({ left: p.x - 90, top: p.y - 90, right: p.x + 90, bottom: p.y + 90 }));
  const hitFace = faceAtDrop ? inter(snapped.rect, faceAtDrop) : null;
  const zoneHits = zones.filter((z) => inter(snapped.rect, z) > 0).length;
  const inView = snapped.rect.left >= st0.left - 0.5 && snapped.rect.right <= st0.right + 0.5 && snapped.rect.top >= st0.top - 0.5 && snapped.rect.bottom <= st0.bottom + 0.5;
  ok(hitFace === 0 && zoneHits === 0 && inView, `${L}: a card released over the face lands outside the face box and the arm zone`, JSON.stringify({ face: faceAtDrop, rect: snapped.rect, hitFace, zoneHits, inView, armSamples: armsAtDrop.length, st: st0 }));
  ok(strip && strip.opacity > 0.5 && !strip.hidden && strip.width > 0, `${L}: the released card is visible right after the drop (opacity > 0.5)`, strip);
  ok(desk && desk.opacity > 0.5 && !desk.hidden && desk.width > 0, `${L}: the other dock card stays visible`, desk);
  await page.click('#desk-holo-toggle');
  await page.waitForTimeout(120);
  await page.click('#desk-holo-toggle');
  await page.waitForTimeout(300); // the on click clears the yield at once; the cards fade back in over .2 s
  const desk2 = await cardState('desk-bubbles'), strip2 = await cardState('card-strip');
  const dockState = await page.evaluate(() => { const d = document.getElementById('desk-dock'); return { hidden: d.hidden, display: getComputedStyle(d).display, opacity: parseFloat(getComputedStyle(d).opacity), yielded: [...d.children].filter((e) => e.classList.contains('yield')).map((e) => e.id) }; });
  ok(!dockState.hidden && dockState.display !== 'none' && desk2 && desk2.opacity > 0.5 && strip2 && strip2.opacity > 0.5 && !dockState.yielded.length,
    `${L}: after toggle off/on both cards are visible (no stuck yield)`, JSON.stringify({ dockState, desk2, strip2 }));
  ok(bad.length === 0, `${L}: no console error`, bad.slice(0, 3).join(' | '));
}

// GPU idle log: one page at the first --sizes entry, every frame for GPU_IDLE seconds after the entrance settles: both hands' screen x/y,
// the dock's opacity and yield state. No asserts: the share of frames the dock was hidden is the result.
async function gpuIdle(browser, server) {
  const size = SIZES[0];
  const { page, bad } = await pageFor(browser, server, size, THEMES[0][1]);
  const gl = await page.evaluate(() => { const c = document.createElement('canvas').getContext('webgl'); const x = c && c.getExtension('WEBGL_debug_renderer_info'); return x ? c.getParameter(x.UNMASKED_RENDERER_WEBGL) : null; });
  const log = await page.evaluate((secs) => new Promise((resolve) => {
    const s = window.__zumiScene, dock = document.getElementById('desk-dock'), cr = document.getElementById('stage-canvas').getBoundingClientRect();
    const out = []; const t0 = performance.now();
    const tick = () => {
      const vrm = s.getModel(); const rec = { t: Math.round(performance.now() - t0) };
      for (const side of ['left', 'right']) { const n = vrm.humanoid.getRawBoneNode(`${side}Hand`); const q = n.getWorldPosition(new s.THREE.Vector3()).project(s.camera); rec[side] = [Math.round(cr.left + ((q.x + 1) / 2) * cr.width), Math.round(cr.top + ((1 - q.y) / 2) * cr.height)]; }
      rec.opacity = Math.round(parseFloat(getComputedStyle(dock).opacity) * 100) / 100; rec.yield = dock.classList.contains('yield');
      out.push(rec);
      if (performance.now() - t0 < secs * 1000) requestAnimationFrame(tick); else resolve(out);
    };
    requestAnimationFrame(tick);
  }), GPU_IDLE);
  const dockLeft = await page.evaluate(() => Math.min(...[...document.querySelectorAll('#desk-dock > :not([hidden])')].map((e) => e.getBoundingClientRect().left)));
  const hidden = log.filter((r) => r.opacity < 0.15).length;
  const fps = log.length / GPU_IDLE;
  const maxLeftX = Math.max(...log.map((r) => r.left[0]));
  if (shotsDir) { fs.mkdirSync(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, `${tag}-gpu-${size[0]}x${size[1]}.png`) }); }
  console.log(`GPU ${size[0]}x${size[1]}: renderer ${gl}; ${log.length} frames in ${GPU_IDLE} s (${fps.toFixed(1)} fps); dock hidden in ${hidden} frames (${(100 * hidden / log.length).toFixed(1)}%); left hand max x ${maxLeftX}, dock card left edge ${Math.round(dockLeft)}; console errors ${bad.length}`);
  await page.close();
  return { size, gl, frames: log.length, seconds: GPU_IDLE, hidden, hiddenShare: hidden / log.length, maxLeftX, dockLeft, log };
}

async function chromiumPart(buildDir) {
  const { chromium } = require(PW);
  // --gpu-idle: a headed window rendered on the GPU (ANGLE's default backend), muted, closed by pid like the headless one.
  const browser = GPU
    ? await chromium.launch({ executablePath: EXE, headless: false, args: ['--mute-audio', '--window-position=0,0'], timeout: 60000 })
    : await chromium.launch({ executablePath: EXE, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'], timeout: 60000 });
  const pid = browser.process && browser.process() ? browser.process().pid : null; // headless and muted; closed by browser.close(), killed by pid if that fails
  console.log(`chromium pid ${pid}`);
  const server = await serve(buildDir);
  const report = [];
  try {
    if (GPU_IDLE) { report.push(await gpuIdle(browser, server)); return report; }
    for (const [themeName, theme] of THEMES) {
      for (const size of SIZES) {
        const label = `${themeName} ${size[0]}x${size[1]}`;
        const { page, bad } = await pageFor(browser, server, size, theme);
        const lay = await layout(page);
        const model = await modelBox(page);
        if (shotsDir) {
          fs.mkdirSync(shotsDir, { recursive: true });
          await page.screenshot({ path: path.join(shotsDir, `${tag}-${themeName}-${size[0]}x${size[1]}.png`) });
          if (model) await boxShot(page, model, path.join(shotsDir, `${tag}-${themeName}-${size[0]}x${size[1]}-box.png`));
        }
        const stageArea = area(lay.stage);
        const covers = [...lay.hud, ...lay.deskPanels];
        const row = {
          tag, theme: themeName, size: `${size[0]}x${size[1]}`, stageH: Math.round(lay.stage.bottom - lay.stage.top), stageShare: (lay.stage.bottom - lay.stage.top) / lay.win.h,
          stageFree: freeArea(lay.stage, covers), stageArea, winArea: lay.win.w * lay.win.h, model, modelFree: model ? freeArea(model, covers) : null, modelArea: model ? area(model) : null,
          deskIn: lay.deskIn, stripIn: lay.stripIn, dock: lay.dock, deskPanels: lay.deskPanels, hud: lay.hud,
        };
        report.push(row);
        console.log(`MEASURE ${label}: stage ${row.stageH}px = ${(row.stageShare * 100).toFixed(1)}% of the window height; room visible ${(100 * row.stageFree / row.winArea).toFixed(1)}% of the window `
          + `(${row.stageFree} px2); model box ${model ? `${Math.round(model.left)},${Math.round(model.top)}-${Math.round(model.right)},${Math.round(model.bottom)} visible ${Math.min(100, 100 * row.modelFree / row.modelArea).toFixed(1)}%` : 'not found'}; cards in ${lay.deskIn}/${lay.stripIn}`);
        if (!measureOnly) {
          ok(lay.cardsShown, `${label}: the desk reply and the board card are both on screen`, JSON.stringify([lay.deskIn, lay.stripIn]));
          // T-31-DESK layout A (owner fb-36881): the front desk is folded into the chat, which floats in the room (check:desk-layout); the dock holds the decision
          ok(lay.dockInStage && lay.deskIn === 'chat' && lay.stripIn === 'dock', `${label}: the board card sits in the stage dock (#desk-dock in #stage); the front desk is in the floating chat`, JSON.stringify([lay.dockInStage, lay.deskIn, lay.stripIn]));
          ok(lay.holo, `${label}: the board card wears the HUD panel look (.hud-panel)`);
          const st = lay.stage;
          ok(lay.dock && lay.deskPanels.every((p) => p.left >= st.left && p.right <= st.right + 0.5 && p.top >= st.top && p.bottom <= st.bottom + 0.5), `${label}: the dock's panels stay inside the stage`, JSON.stringify({ st, panels: lay.deskPanels }));
          ok(lay.dock && lay.dock.left >= st.left + 0.6 * (st.right - st.left), `${label}: the dock is docked on the stage's right side`, JSON.stringify(lay.dock));
          ok(Boolean(model), `${label}: the model box is found (the avatar is on the stage)`);
          const hitModel = model ? lay.deskPanels.filter((p) => inter(p, model) > 0) : [];
          ok(model && !hitModel.length, `${label}: no dock panel overlaps the model box`, JSON.stringify({ model, hitModel }));
          const hitHud = lay.deskPanels.flatMap((p) => lay.hud.filter((h) => inter(p, h) > 0).map((h) => `${p.id}x${h.id}`));
          ok(lay.hud.length > 0 && !hitHud.length, `${label}: no dock panel overlaps a HUD panel (Task updates, Waiting on you)`, JSON.stringify({ hud: lay.hud.length, hitHud }));
          const watch = await page.evaluate(() => window.__armWatch);
          ok(watch && watch.frames >= 3 && !watch.hits.length, `${label}: an arm never passes over a shown dock card (it steps aside; ${watch && watch.near} arm samples came near in ${watch && watch.frames} frames)`, JSON.stringify(watch));
          ok(row.stageShare >= 0.75, `${label}: the stage keeps >= 75% of the window height`, row.stageShare.toFixed(3));
          const reach = await buttonsReachable(page);
          ok(reach.n >= 8 && !reach.bad.length, `${label}: every dock button is on screen and on top at its centre`, JSON.stringify(reach));
          await page.evaluate(() => document.activeElement && document.activeElement.blur());
          await page.keyboard.press('Tab');
          const rings = await page.evaluate(() => {
            const parse = (c) => { let m = /^rgba?\(([^)]+)\)/.exec(c); if (m) { const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [v[0] / 255, v[1] / 255, v[2] / 255, v.length > 3 ? v[3] : 1]; } m = /^color\(srgb ([^)]+)\)/.exec(c); if (m) { const v = m[1].split(/[ /]+/).filter(Boolean).map(Number); return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1]; } return null; };
            const over = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3]));
            const lum = (c) => { const f = (x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
            return [...document.querySelectorAll('#desk-dock button')].filter((b) => b.getClientRects().length && !b.closest('[hidden]')).map((b) => {
              b.focus(); const cs = getComputedStyle(b), bg = parse(getComputedStyle(b.closest('.desk-holo')).backgroundColor), oc = parse(cs.outlineColor);
              const r = bg && oc ? Math.min(...[[0, 0, 0], [1, 1, 1]].map((g) => { const back = over(bg, g); const [x, y] = [lum(over(oc, back)), lum(back)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); })) : 0;
              return { act: b.dataset.act, visible: b.matches(':focus-visible'), style: cs.outlineStyle, width: parseFloat(cs.outlineWidth), ratio: Math.round(r * 100) / 100 };
            });
          });
          const badRings = rings.filter((r) => !r.visible || r.style === 'none' || !(r.width >= 2) || !(r.ratio >= 3));
          ok(rings.length >= 8 && !badRings.length, `${label}: a keyboard-focused dock button shows a >= 2 px ring at >= 3:1 (lowest ${Math.min(...rings.map((r) => r.ratio))})`, JSON.stringify(badRings.slice(0, 4)));
          await page.evaluate(() => document.activeElement && document.activeElement.blur());
          const con = await contrastProbe(page);
          const low = con.filter((c) => !(c.ratio >= 4.5));
          const weights = await page.evaluate(() => [...document.querySelectorAll('#desk-dock button:not(.primary)')].filter((b) => b.getClientRects().length && !b.closest('[hidden]')).map((b) => { const cs = getComputedStyle(b); return { act: b.dataset.act, look: `${cs.color}|${cs.borderTopColor}|${cs.backgroundColor}|${cs.fontWeight}` }; }));
          const looks = [...new Set(weights.map((w) => w.look))];
          ok(weights.some((w) => w.act === 'pick') && weights.some((w) => w.act === 'dismiss') && looks.length === 1, `${label}: Duyệt / Chưa đạt carry the same weight as Bỏ qua (every non-main dock button looks alike)`, JSON.stringify(looks.map((l) => [l, weights.filter((w) => w.look === l).map((w) => w.act)])));
          ok(con.length >= 12 && !low.length, `${label}: every dock text and button is >= 4.5:1 against its panel (${con.length} probed, lowest ${Math.min(...con.map((c) => c.ratio || 0))})`, JSON.stringify(low));
          // the "I understand..." box (real AI on) and the dock never cover each other
          await showAnalysis(page);
          await page.waitForTimeout(300);
          const an = await rectOf(page, 'analysis');
          const lay2 = await layout(page);
          const hitAn = an ? lay2.deskPanels.filter((p) => p.id !== 'analysis' && inter(p, an) > 0).map((p) => p.id) : ['no analysis box'];
          ok(an && !hitAn.length, `${label}: the "I understand..." box and the dock cards do not overlap`, JSON.stringify({ an, hitAn, panels: lay2.deskPanels }));
          ok(an && an.left >= lay2.stage.left && an.right <= lay2.stage.right + 0.5 && an.top >= lay2.stage.top && an.bottom <= lay2.stage.bottom + 0.5, `${label}: the "I understand..." box stays on the stage`, JSON.stringify({ an, st: lay2.stage }));
          ok(an && model && !inter(an, model), `${label}: the "I understand..." box does not cover the model box`, JSON.stringify({ an, model }));
          const reach2 = await buttonsReachable(page);
          ok(reach2.n >= 8 && !reach2.bad.length, `${label}: with the "I understand..." box shown, every dock button is still on top`, JSON.stringify(reach2));
          if (shotsDir && themeName === 'dark') await page.screenshot({ path: path.join(shotsDir, `${tag}-${themeName}-${size[0]}x${size[1]}-analysis.png`) });
          await hideAnalysis(page);
          await subtitleCase(page, label, themeName, size);
          await expandedStates(page, label, themeName, size);
          await forcedArm(page, label, themeName, size, model);
          ok(bad.length === 0, `${label}: no console error`, bad.slice(0, 3).join(' | '));
        }
        if (!measureOnly && themeName === 'dark' && size[0] === 1424) { try { await behaviour(page); } catch (e) { ok(false, 'behaviour: ran to the end', String((e && e.message) || e).split('\n')[0]); } }
        await page.close();
      }
    }
    // The installed-build sizes of the alpha.16 holo shots (26-11): a release over the face must not land on her arms.
    if (!measureOnly) for (const size of [[1851, 1009], [1366, 768]]) {
      const { page, bad } = await pageFor(browser, server, size, 'blue');
      try { await holoFaceDrop(page, size, bad); } catch (e) { ok(false, `face drop ${size[0]}x${size[1]}: ran to the end`, String((e && e.message) || e).split('\n')[0]); } finally { await page.close(); }
    }
  } finally {
    await browser.close().catch(() => {});
    try { if (pid) process.kill(pid); } catch { /* already gone */ }
    server.close();
  }
  return report;
}

// Click, keyboard and the two places the cards leave the stage for (one page is enough: the behaviour does not depend on the size or theme).
async function behaviour(page) {
  const L = 'behaviour';
  // Keyboard: from the page start, Tab reaches the first dock button; then each Tab moves to the next dock button in DOM order, all of
  // them, nothing in between; every focused one shows a 2 px ring at >= 3:1. Then Enter and Space each press every one of them (a capture
  // listener records and swallows the click, so no host call runs).
  const order = await page.evaluate(() => [...document.querySelectorAll('#desk-dock button')].filter((b) => b.getClientRects().length && !b.closest('[hidden]') && !b.disabled).map((b, i) => { b.dataset.kbd = String(i); return `${i}:${b.dataset.act || b.textContent}`; }));
  await page.evaluate(() => { const m = document.getElementById('model-picker'); if (m) m.focus(); }); // before the stage in DOM order
  let first = null;
  for (let i = 0; i < 200 && first == null; i++) { await page.keyboard.press('Tab'); first = await page.evaluate(() => (document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.kbd ?? null : null)); }
  const seen = [first]; const rings = [];
  const ring = () => page.evaluate(() => {
    const a = document.activeElement, cs = getComputedStyle(a), panel = a.closest('.desk-holo');
    const parse = (c) => { let m = /^rgba?\(([^)]+)\)/.exec(c); if (m) { const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [v[0] / 255, v[1] / 255, v[2] / 255, v.length > 3 ? v[3] : 1]; } m = /^color\(srgb ([^)]+)\)/.exec(c); if (m) { const v = m[1].split(/[ /]+/).filter(Boolean).map(Number); return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1]; } return null; };
    const over = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3]));
    const lum = (c) => { const f = (x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
    const bg = panel ? parse(getComputedStyle(panel).backgroundColor) : null, oc = parse(cs.outlineColor);
    const r = bg && oc ? Math.min(...[[0, 0, 0], [1, 1, 1]].map((g) => { const back = over(bg, g); const [x, y] = [lum(over(oc, back)), lum(back)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); })) : 0;
    return { kbd: a.dataset.kbd, style: cs.outlineStyle, width: parseFloat(cs.outlineWidth), ratio: Math.round(r * 100) / 100 };
  });
  if (first != null) rings.push(await ring());
  for (let i = 1; i < order.length; i++) { await page.keyboard.press('Tab'); seen.push(await page.evaluate(() => (document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.kbd ?? 'outside' : 'outside'))); rings.push(await ring()); }
  ok(order.length >= 8 && seen.join() === order.map((_, i) => String(i)).join(), `${L}: Tab visits every dock button in DOM order, one after the other (${order.length}: ${order.map((o) => o.split(':')[1]).join(', ')})`, JSON.stringify({ seen }));
  const badRing = rings.filter((r) => r.style === 'none' || !(r.width >= 2) || !(r.ratio >= 3));
  ok(rings.length === order.length && !badRing.length, `${L}: every focused dock button shows a >= 2 px focus ring at >= 3:1`, JSON.stringify(badRing.slice(0, 4)));
  await page.evaluate(() => { window.__kbdPressed = []; window.__kbdSwallow = (e) => { const b = e.target.closest && e.target.closest('#desk-dock button'); if (b) { window.__kbdPressed.push(b.dataset.kbd); e.stopPropagation(); e.preventDefault(); } }; document.addEventListener('click', window.__kbdSwallow, true); });
  for (const key of ['Enter', ' ']) {
    await page.evaluate(() => { window.__kbdPressed = []; });
    for (let i = 0; i < order.length; i++) { await page.evaluate((k) => document.querySelector(`#desk-dock button[data-kbd="${k}"]`).focus(), String(i)); await page.keyboard.press(key); }
    const pressed = await page.evaluate(() => window.__kbdPressed.slice());
    ok(pressed.join() === order.map((_, i) => String(i)).join(), `${L}: ${key === ' ' ? 'Space' : 'Enter'} presses every dock button`, JSON.stringify(pressed));
  }
  await page.evaluate(() => document.removeEventListener('click', window.__kbdSwallow, true));
  await page.click('#card-strip [data-act="pick"][data-option="approve"]');
  await page.waitForTimeout(200);
  const calls = await page.evaluate(() => window.__cardCalls.slice());
  ok(calls.length === 1 && calls[0] === 'answer:["c-0000eeee",{"option":"approve"}]', `${L}: a click on Approve in the dock reaches the host once`, JSON.stringify(calls));
  // Tab from the page start reaches the dock, and Enter / Space on a dock button act.
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  let reached = null;
  for (let i = 0; i < 160 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await page.evaluate(() => { const a = document.activeElement; return a && a.closest && a.closest('#desk-dock') ? (a.dataset.act || a.textContent) : null; });
  }
  ok(Boolean(reached), `${L}: Tab reaches a dock button`, String(reached));
  const more = await page.evaluate(() => { const b = document.querySelector('#desk-chat .desk-bubble [data-act="more"]'); if (b) b.focus(); return Boolean(b) && document.activeElement === b; });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  ok(more && await page.evaluate(() => { const t = document.querySelector('#desk-chat .desk-text'); return Boolean(t && !t.hidden); }), `${L}: Enter on More opens the reply's full text in the chat`);
  await page.evaluate(() => document.querySelector('#desk-chat .desk-bubble [data-act="more"]').focus());
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  ok(await page.evaluate(() => !document.querySelector('#desk-dock [data-act="later"]').closest('[hidden]') && document.querySelector('#desk-dock [data-act="later"]').getClientRects().length > 0), `${L}: Enter on Less unfolds the decision card again`);
  await page.evaluate(() => document.querySelector('#desk-dock [data-act="later"]').focus());
  await page.keyboard.press(' ');
  await page.waitForTimeout(100);
  ok(await page.evaluate(() => !document.querySelector('#desk-dock .card-snooze').hidden), `${L}: Space on Later opens the presets in the dock`);
  // The 3D room's native guest covers the stage: the cards go back to the chat block, and come back when it closes.
  const where = () => page.evaluate(() => [document.getElementById('desk-bubbles'), document.getElementById('card-strip')].map((e) => (e.closest('#desk-dock') ? 'dock' : e.closest('footer.composer') ? 'chat' : 'other')).join());
  await page.evaluate(() => { window.__zumiRoom3dActive = true; document.dispatchEvent(new CustomEvent('zumi:room3d', { detail: { active: true } })); });
  const in3d = await where();
  await page.evaluate(() => { window.__zumiRoom3dActive = false; document.dispatchEvent(new CustomEvent('zumi:room3d', { detail: { active: false } })); });
  const out3d = await where();
  ok(in3d === 'chat,chat' && out3d === 'chat,dock', `${L}: the 3D room sends the decision card to the chat block and back (the front desk stays in the chat)`, JSON.stringify([in3d, out3d]));
  await page.evaluate(() => document.getElementById('stage').classList.add('nx-brain-open'));
  await page.waitForTimeout(50);
  const inBrain = await where();
  await page.evaluate(() => document.getElementById('stage').classList.remove('nx-brain-open'));
  await page.waitForTimeout(50);
  ok(inBrain === 'chat,chat' && await where() === 'chat,dock', `${L}: the Brain card sends the decision card to the chat block and back`, JSON.stringify(inBrain));
  const chips = await page.evaluate(() => { const c = document.querySelector('footer.composer'); const kids = [...c.children].map((e) => e.id).filter(Boolean); return kids.indexOf('desk-reply-chip') > -1 && kids.indexOf('card-reply-chip') > -1; });
  ok(chips, `${L}: the reply chips never left the chat box`);

  // ---- T-31-DESK holo cards, owner 24-11: dragged by the header, kept in the room view, a release over the face box snaps to the
  // nearest edge, the drop is remembered per card, and one room-toolbar toggle hides/shows the dock and is remembered too. The face
  // box is the one check-float-holo.mjs already uses (head +- 0.11 m * scale, projected with the live camera). ----
  const stageRect = () => page.evaluate(() => { const b = document.getElementById('stage').getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; });
  const cardBox = (id) => page.evaluate((i) => {
    const el = document.getElementById(i); if (!el) return null;
    const r = el.getBoundingClientRect(); const h = el.querySelector('.desk-head, .card-head').getBoundingClientRect();
    return { x: Math.round(h.left + Math.min(24, h.width / 2)), y: Math.round(h.top + h.height / 2), rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } };
  }, id);
  const storedHolo = () => page.evaluate(() => { try { return JSON.parse(localStorage.getItem('zumi.desk.holo') || 'null'); } catch { return null; } });
  const faceBox = () => page.evaluate(() => {
    const s = window.__zumiScene, vrm = s && s.getModel(); if (!vrm) return null;
    const node = vrm.humanoid.getRawBoneNode('head'); if (!node) return null;
    const cr = document.getElementById('stage-canvas').getBoundingClientRect();
    const sc = (vrm.scale && vrm.scale.x) || 1, hb = 0.11 * sc;
    const p = node.getWorldPosition(new s.THREE.Vector3());
    const pts = [[-hb, -hb], [hb, -hb], [hb, hb], [-hb, hb]].map(([dx, dy]) => { const q = p.clone(); q.x += dx; q.y += dy; q.project(s.camera); return { x: cr.left + ((q.x + 1) / 2) * cr.width, y: cr.top + ((1 - q.y) / 2) * cr.height }; });
    return { left: Math.min(...pts.map((q) => q.x)), top: Math.min(...pts.map((q) => q.y)), right: Math.max(...pts.map((q) => q.x)), bottom: Math.max(...pts.map((q) => q.y)) };
  });
  const drag = async (id, dx, dy) => { const c = await cardBox(id); await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.mouse.move(c.x + dx, c.y + dy, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(80); return cardBox(id); };
  // Every scenario re-docks the cards, which replays the panels' entrance slide (hud-in). A drag measured across a running slide reads a
  // rect that moves under the pointer, so let the finite animations finish first -- the same settled card a person would grab.
  const settle = () => page.evaluate(() => Promise.race([
    Promise.all(document.getAnimations()
      .filter((a) => { const t = a.effect && a.effect.getComputedTiming(); return t && t.iterations !== Infinity; })
      .map((a) => a.finished.catch(() => {}))),
    new Promise((r) => setTimeout(r, 2000)),
  ]));
  await settle();
  const st0 = await stageRect();
  const before = await cardBox('card-strip');
  const moved = await drag('card-strip', -120, -80);
  const movedStored = await storedHolo();
  ok(Math.abs(moved.rect.left - (before.rect.left - 120)) <= 2 && Math.abs(moved.rect.top - (before.rect.top - 80)) <= 2,
    `${L}: a header drag moves the decision card by the pointer`, { before: before.rect, moved: moved.rect });
  ok(moved.rect.left >= st0.left - 0.5 && moved.rect.right <= st0.right + 0.5 && moved.rect.top >= st0.top - 0.5 && moved.rect.bottom <= st0.bottom + 0.5,
    `${L}: a dragged card stays inside the room view`, { st: st0, rect: moved.rect });
  ok(movedStored && movedStored.positions && Math.abs(movedStored.positions['card-strip'].x - moved.rect.left) <= 1 && Math.abs(movedStored.positions['card-strip'].y - moved.rect.top) <= 1,
    `${L}: the drop is remembered per card in the app's renderer store (zumi.desk.holo)`, { rect: moved.rect, stored: movedStored });

  const face = await faceBox();
  const c2 = await cardBox('card-strip');
  const snapped = await drag('card-strip', (face.left + face.right) / 2 - (c2.rect.left + c2.rect.right) / 2, (face.top + face.bottom) / 2 - (c2.rect.top + c2.rect.bottom) / 2);
  const snapStored = await storedHolo();
  const hit = Math.max(0, Math.min(snapped.rect.right, face.right) - Math.max(snapped.rect.left, face.left)) * Math.max(0, Math.min(snapped.rect.bottom, face.bottom) - Math.max(snapped.rect.top, face.top));
  const onEdge = Math.abs(snapped.rect.left - st0.left) <= 1 || Math.abs(snapped.rect.right - st0.right) <= 1 || Math.abs(snapped.rect.top - st0.top) <= 1 || Math.abs(snapped.rect.bottom - st0.bottom) <= 1;
  ok(face && hit === 0 && onEdge && snapped.rect.left >= st0.left - 0.5 && snapped.rect.right <= st0.right + 0.5 && snapped.rect.top >= st0.top - 0.5 && snapped.rect.bottom <= st0.bottom + 0.5,
    `${L}: a release over the face box snaps the card back to the nearest room edge, never over her face`, { face, rect: snapped.rect, hit, onEdge });
  ok(snapStored && snapStored.positions && Math.abs(snapStored.positions['card-strip'].x - snapped.rect.left) <= 1,
    `${L}: the snapped position is the one remembered`, { rect: snapped.rect, stored: snapStored });

  const toggle = await page.evaluate(() => { const b = document.getElementById('desk-holo-toggle'); return b ? { inToolbar: Boolean(b.closest('#tab-zumi > header.toolbar')), pressed: b.getAttribute('aria-pressed') } : null; });
  ok(toggle && toggle.inToolbar && toggle.pressed === 'true', `${L}: one holo toggle sits in the room toolbar, pressed while the cards show`, toggle);
  await page.click('#desk-holo-toggle');
  await page.waitForTimeout(80);
  const hiddenState = await page.evaluate(() => { const d = document.getElementById('desk-dock'); const card = document.getElementById('card-strip'); return { hidden: d.hidden, display: getComputedStyle(d).display, cards: d.querySelectorAll(':scope > .desk-holo').length, cardConnected: Boolean(card && card.isConnected) }; });
  const hiddenStore = await storedHolo();
  ok(hiddenState.hidden && hiddenState.display === 'none' && hiddenState.cards >= 2 && hiddenState.cardConnected && hiddenStore && hiddenStore.hidden === true,
    `${L}: the toggle hides the dock without removing the cards (notifications keep updating), and saves hidden=true`, { hiddenState, hiddenStore });
  await page.click('#desk-holo-toggle');
  await page.waitForTimeout(80);
  const shownState = await page.evaluate(() => { const d = document.getElementById('desk-dock'); return { hidden: d.hidden, display: getComputedStyle(d).display }; });
  const shownStore = await storedHolo();
  const restored = await cardBox('card-strip');
  ok(!shownState.hidden && shownState.display !== 'none' && shownStore && shownStore.hidden === false && Math.abs(restored.rect.left - snapped.rect.left) <= 1 && Math.abs(restored.rect.top - snapped.rect.top) <= 1,
    `${L}: the toggle shows the cards again at their remembered position and saves hidden=false`, JSON.stringify({ shownState, shownStore, restored: restored.rect, want: snapped.rect }));
}

try {
  if (!fs.existsSync(path.join(PW, 'package.json')) || !fs.existsSync(EXE)) notRun('precondition', `need playwright at ${PW} and Chromium at ${EXE}`);
  if (!MODEL || !fs.existsSync(MODEL)) notRun('precondition', 'no default avatar (owner value defaultAvatarSource)');
  if (!ROOM || !fs.existsSync(path.join(ROOM, 'room.json'))) notRun('precondition', 'no painted v2 room (owner value roomV2Dir)');
  makeScratch();
  console.log(`build: ${execFileSync(process.execPath, [path.join(SCRATCH, 'scripts', 'build-renderer.mjs')], { cwd: SCRATCH, env: { ...process.env, ZUMI_NEXT_UI: '1' }, encoding: 'utf8' }).trim()}`);
  const report = await chromiumPart(path.join(SCRATCH, 'build', 'renderer'));
  if (jsonOut) { fs.mkdirSync(path.dirname(jsonOut), { recursive: true }); fs.writeFileSync(jsonOut, JSON.stringify(report, null, 1)); }
} catch (e) {
  fail++; console.log(`FAIL check crashed: ${(e && e.stack) || e}`);
} finally {
  if (!keep) removeScratch();
}
console.log(`\ncheck:desk-dock ${pass}/${pass + fail} passed`);
process.exit(fail && !measureOnly ? 1 : 0);
