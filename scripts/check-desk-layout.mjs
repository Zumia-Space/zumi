#!/usr/bin/env node
// check:desk-layout (T-31-DESK layout A, owner fb-36881 verbatim: "Phương án A ok nhất nhưng cần thêm các tính năng thu gọn hoặc tắt bật các
// bảng holo này tùy ý user chứ ko cố định"). Real Chromium (Playwright, headless, muted, closed by pid) on a SCRATCH build of the renderer with
// the check:desk-dock harness (a stub of the preload bridge: HUD feed, front desk, board cards; plus memory turns and the mic API here), the
// real default avatar seated in the room, the Working screen up. At 1366x768 and 1920x1080 and after a live resize between them. Fails when:
//   - a panel rectangle (Task updates, Waiting on you, the decision dock, the chat, a folded panel's pill, the bottom-right corner, the 3D
//     Working screen's projected rect) intersects another one, or her body box (every bone above the legs, the head to the top of the hair,
//     grown 0.11 m and 8 px: the check:desk-dock model box), or leaves the room view -- with every panel expanded, each panel folded alone,
//     every panel folded, every panel hidden, the history open, and the front desk's reply opened with More (a long text; GATE-REPIN-LAYOUT-A C1:
//     also its Less button on top and the full text inside the chat, whole or scrolling);
//   - the chat is not floating in the room (no strip: the room must reach the window's bottom edge), the front desk is not in the chat, or the
//     chat lacks a piece of the spec (chips Do a task / Search chats / History (n); the input pill attach / box / Dictate / send);
//   - a fold button, a pill, the "Bảng" menu or "Hiện lại tất cả" does not do its job, or the state does not survive a reload (persistence);
//   - the chat can be lost: the menu only folds it, and one tap on its pill brings it back;
//   - send (button and Enter), attach (a file chooser opens, the picture becomes a chip), Dictate (the host's push-to-talk is asked) or
//     History (the thread opens with the kept turns, this page's sentence and the front desk, and says it scrolls) is not wired.
//   node scripts/check-desk-layout.mjs [--shots <dir>] [--tag <name>] [--src <renderer dir>] [--sizes 1366x768,1920x1080] [--scene <video room>]
//   [--chair <chair3d id>] [--model <file.vrm>] [--theme dark|light] [--keep]
//   --src: build another renderer tree (e.g. `git archive <base> src/renderer` unpacked) -- the red run on the base.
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
const shotsDir = arg('--shots') ? path.resolve(arg('--shots')) : null;
const tag = arg('--tag') || 'layout-a';
const srcRenderer = path.resolve(arg('--src') || path.join(ROOT, 'src', 'renderer'));
const MODEL = arg('--model') ? path.resolve(arg('--model')) : require('./lib/default-vrm.cjs').resolveSource();
const SCENE = arg('--scene');
const SCENES = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'rooms-video', 'rooms.json'), 'utf8'));
const VIDEO_DIR = ownerPath('roomsVideoDir', null);
const ROOM = ownerPath('roomV2Dir', null);
const CHAIR = arg('--chair');
const CHAIRS = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'chair3d', 'chairs.json'), 'utf8'));
const SCRATCH = `${ownerPath('scratchRoot', os.tmpdir())}/desk-layout-check-${process.pid}`;
const SIZES = arg('--sizes') ? arg('--sizes').split(',').map((x) => x.split('x').map(Number)) : [[1366, 768], [1920, 1080]];
const THEME = arg('--theme') === 'light' ? 'white' : 'blue';
const MARGIN = 8; // px around her body box (the check:desk-dock model box)
const PANEL_IDS = ['updates', 'working', 'waiting', 'decision', 'chat'];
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

// The owner's layout in fixture words: 5 task updates (V-03 running now, so the Working screen is up), 4 waiting asks, the front desk with 18
// replies and one board card 1 / 5; plus 3 kept chat turns (memory) and the mic API. window.__calls records what reaches the host.
const FIXTURE = String.raw`(() => {
  const at = Date.now() - 6 * 60000;
  const iso = (m) => new Date(Date.now() - m * 60000).toISOString();
  window.__calls = { talk: [], stt: [], memory: [] };
  const steps = Array.from({ length: 22 }, (_, i) => ({ id: 's' + i, label: 'Step ' + (i + 1), state: i < 21 ? 'done' : 'active', sub: '' }));
  window.__hudFeed = { style: 'a', feed: {
    updates: [
      { id: 'V-03', title: 'Render the H3 video in the cloud queue', step: 'Run the H3 video in the queue', stepState: 'active', at: iso(1), health: 'green', steps, stepTotal: 22, stepId: 's21' },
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
  window.__deskItems = Array.from({ length: 18 }, (_, i) => ({ key: 'fb-' + (100 + i), kind: 'reply', task_id: 'C-59', task_title: 'Studio: documents from the boss go on the board, then the web update + the video fix', say: 'A client task has news (' + (i + 1) + ').', text: 'Done: the board has the documents.', at: new Date(at + i * 1000).toISOString() }));
  window.__cfg.desk = {
    list: async () => ({ ok: true, items: window.__deskItems.slice(), board: { ok: true, reason: null } }),
    askback: async () => ({ ok: true }),
    onChange: (cb) => { window.__deskChange = cb; return () => {}; }, // C1: the case lengthens a reply and repaints
  };
  const card = { id: 'c-0000eeee', kind: 'ask', source: { type: 'board', ref: 'C-60/ask-500@1' }, title: 'PICK THE FIRST CHARACTER FOR THE MASCOT BAND? Default: a round apricot hamster playing a ukulele (picture 1).', context: 'Default: the hamster (picture 1)', options: [{ id: 'approve', label: 'Duyệt' }, { id: 'reject', label: 'Chưa đạt' }], recommended: null, allowText: true, goal: '', state: 'open', createdAt: at, snoozedUntil: null, staleAt: at + 7 * 86400000, answer: null };
  const more = [1, 2, 3, 4].map((n) => ({ ...card, id: 'c-0000eee' + n, source: { type: 'board', ref: 'C-60/ask-50' + n + '@1' }, title: 'Another decision ' + n }));
  window.__cfg.cards = {
    list: async () => { const o = [card, ...more]; return { ok: true, items: JSON.parse(JSON.stringify(o)), shown: JSON.parse(JSON.stringify(o[0])), count: o.length }; },
    answer: async () => ({ ok: false, error: 'locked' }), snooze: async () => ({ ok: false, error: 'closed' }), dismiss: async () => ({ ok: false, error: 'closed' }),
    onChange: () => () => {},
  };
  const turns = [1, 2, 3].map((n) => ({ id: n, kind: 'turn', text: 'Kept sentence ' + n, reply: 'Kept reply ' + n, createdAt: Date.now() - (40 - n) * 60000 }));
  window.__cfg.memory = { list: async (o) => { window.__calls.memory.push(JSON.stringify(o)); return { items: o && o.search ? [] : turns, more: false }; } };
  window.__cfg.stt = { state: async () => ({ ok: true, state: 'ready' }), ptt: async (phase) => { window.__calls.stt.push(String(phase)); return { ok: true }; }, audio: async () => ({ ok: true }), onEvent: () => () => {} };
})();`;

function stubScript() {
  const chair = CHAIR ? CHAIRS.chairs.find((c) => c.id === CHAIR) : null;
  const chairs = chair ? { selected: chair.id, noChairPlateUrl: '/chair3d/plate-nochair.png', hideOccluders: CHAIRS.hideOccluders || [], chairs: [{ id: chair.id, label: chair.label, url: `/chair3d/${chair.id}.glb`, seat: chair.seat, reclineDeg: chair.reclineDeg, look: chair.look || {} }], error: null } : { chairs: [], selected: null };
  const sceneRoom = SCENE ? SCENES.rooms.find((r) => r.id === SCENE) : null;
  const scenes = sceneRoom ? { selected: sceneRoom.id, geometry: { plateSize: SCENES.plateSize, videoSize: SCENES.videoSize, identity: SCENES.identity, pivot: SCENES.pivot, chair: { url: '/scenes/chair', x: SCENES.chair.x, y: SCENES.chair.y } }, rooms: [{ id: sceneRoom.id, label: sceneRoom.label, status: sceneRoom.status, url: `/scenes/${sceneRoom.id}.mp4`, framing: sceneRoom.framing }] } : { rooms: [], geometry: null, selected: null };
  const clips = fs.readdirSync(path.join(ROOT, 'assets', 'clips')).map((f) => /^([\w.-]{1,64})\.(vrma|fbx)$/i.exec(f)).filter(Boolean).map((m) => ({ name: m[1], url: `/clips/${encodeURIComponent(m[0])}` }));
  const info = { version: '0.0.0-check', packaged: false, disabledViews: [], ownerAdmin: false, boardPartition: 'persist:check', demo: false, selftest: false };
  return `(() => {
    const deep = () => new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : deep()), apply: () => Promise.resolve(deep()) });
    const withFallback = (o) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : (k === 'then' || k === 'memory' || k === 'stt' || k === 'cards' || k === 'desk' || k === 'update' ? undefined : deep())) });
    const talk = withFallback({ send: (text) => { window.__calls.talk.push(text); return Promise.resolve(); }, onSay: () => {} });
    const models = { models: [{ id: 'zumi', file: 'zumi.vrm', url: '/model/zumi.vrm', label: 'Zumi' }], selected: 'zumi' };
    const rooms = { rooms: [{ id: 'default-v2', source: 'default-v2', schemaVersion: 2, label: 'Room', hasManifest: true, url: location.origin + '/room/room.json', warnings: [], stats: null }], selected: 'default-v2', geometry: null };
    window.zumi = withFallback({ info: async () => (${JSON.stringify(info)}), listModels: async () => models, listClips: async () => (${JSON.stringify(clips)}),
      rooms: withFallback({ list: async () => rooms }), scenes: withFallback({ list: async () => (${JSON.stringify(scenes)}) }),
      chairs: withFallback({ list: async () => (${JSON.stringify(chairs)}) }), wardrobe: withFallback({ canUndo: async () => false }), ui: withFallback({ getLang: async () => 'en', setLang: async () => {} }),
      board: withFallback({ state: async () => ({ ok: false, reason: 'unconfigured' }), status: async () => ({ configured: false, mode: 'local' }) }), talk,
      hud: withFallback(window.__cfg.hud) });
    window.zumi.cards = window.__cfg.cards;
    window.zumi.desk = window.__cfg.desk;
    window.zumi.memory = window.__cfg.memory;
    window.zumi.stt = window.__cfg.stt;
    HTMLElement.prototype.loadURL = function () { return Promise.resolve(); };
  })();`;
}

async function openPage(context, server, [w, h], { clean = true } = {}) {
  const page = await context.newPage();
  await page.setViewportSize({ width: w, height: h });
  const bad = [];
  page.on('pageerror', (e) => bad.push(`pageerror: ${String(e.message).split('\n')[0]}`));
  page.on('console', (m) => { if (m.type() === 'error') bad.push(`console: ${m.text().split('\n')[0]}`); });
  await page.addInitScript(`try { localStorage.setItem('zumi.theme', ${JSON.stringify(THEME)}); localStorage.removeItem('zumi.desk.holo'); } catch {}`);
  if (clean) await page.addInitScript(`try { if (!sessionStorage.getItem('__kept')) { localStorage.removeItem('zumi.desk.panels'); sessionStorage.setItem('__kept', '1'); } } catch {}`);
  await page.addInitScript(FIXTURE);
  await page.addInitScript(stubScript());
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.getElementById('app-version') && document.getElementById('app-version').textContent.startsWith('v0.0.0'), null, { timeout: 30000 });
  await page.waitForFunction(() => document.getElementById('loading').hidden && document.getElementById('empty-model').hidden, null, { timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById('hud').hidden && document.querySelectorAll('#hud-updates .hud-item').length > 0, null, { timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => { const s = document.getElementById('card-strip'), d = document.getElementById('desk-bubbles'); return s && !s.hidden && d && !d.hidden; }, null, { timeout: 15000 }).catch(() => {});
  // the Working screen: the working signal from a running board step (the seam check:work-seated uses)
  await page.waitForTimeout(9000); // the entrance (a bounce, a two-hand wave) is over and the seat settles
  // the Working screen: a working signal that turns on once the room is up (an empty feed, then the running step: the seam check:work-seated uses)
  await page.evaluate(() => { const s = window.__zumiScene; if (s && s.work) { s.work.feed([]); s.work.feed(window.__hudFeed.feed.updates); } });
  await page.waitForTimeout(600);
  return { page, bad };
}

// Her body box (client px), the check:desk-dock model box: every humanoid bone above the legs, the head raised to the top of the hair, each grown
// by 0.11 m at the chest's depth, cut to the stage, the smallest of 7 frames 300 ms apart (the rest pose), grown by MARGIN.
async function bodyBox(page) {
  let box = null;
  const area = (b) => Math.max(0, b.right - b.left) * Math.max(0, b.bottom - b.top);
  for (let i = 0; i < 7; i++) {
    if (i) await page.waitForTimeout(300);
    const b = await page.evaluate(() => {
      const s = window.__zumiScene; const vrm = s && s.getModel(); if (!vrm || !vrm.humanoid) return null;
      const { THREE, camera } = s; const cr = document.getElementById('stage-canvas').getBoundingClientRect();
      vrm.scene.updateMatrixWorld(true); camera.updateMatrixWorld(true);
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      const toScreen = (p) => { const q = p.clone().project(camera); return { x: cr.left + ((q.x + 1) / 2) * cr.width, y: cr.top + ((1 - q.y) / 2) * cr.height }; };
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const chest = vrm.humanoid.getRawBoneNode('chest') || vrm.humanoid.getRawBoneNode('spine');
      const c0 = chest.getWorldPosition(new THREE.Vector3()), s0 = toScreen(c0), s1 = toScreen(c0.clone().addScaledVector(right, 1));
      const pxPerM = Math.hypot(s1.x - s0.x, s1.y - s0.y);
      const add = (p, r) => { const c = toScreen(p), d = r * pxPerM; x0 = Math.min(x0, c.x - d); x1 = Math.max(x1, c.x + d); y0 = Math.min(y0, c.y - d); y1 = Math.max(y1, c.y + d); };
      for (const name of Object.keys(vrm.humanoid.humanBones)) {
        if (/Leg|Foot|Toes/.test(name)) continue;
        const node = vrm.humanoid.getRawBoneNode(name); if (!node) continue;
        const p = node.getWorldPosition(new THREE.Vector3());
        add(p, 0.11);
        if (name === 'head') add(p.clone().add(new THREE.Vector3(0, 0.2, 0)), 0.16);
      }
      return { left: Math.max(x0, cr.left), top: Math.max(y0, cr.top), right: Math.min(x1, cr.right), bottom: Math.min(y1, cr.bottom) };
    });
    if (b && (!box || area(b) < area(box))) box = b;
  }
  return box && { left: box.left - MARGIN, top: box.top - MARGIN, right: box.right + MARGIN, bottom: box.bottom + MARGIN };
}

// Every panel rectangle on screen now (client px). A group's rect is its own box; the dock's is the union of its shown cards; the Working screen
// is the 3D panel's projected rect (null while it is down).
const panels = (page) => page.evaluate(() => {
  const r = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; };
  const shown = (el) => Boolean(el) && el.getClientRects().length > 0 && !el.closest('[hidden]') && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const out = [];
  const add = (id, el) => { if (shown(el)) out.push({ id, ...r(el) }); };
  add('updates', document.querySelector('#hud > .hud-left'));
  add('waiting', document.querySelector('#hud > .hud-right'));
  const dock = document.getElementById('desk-dock');
  if (shown(dock)) {
    const cards = [...dock.children].filter(shown).map(r);
    if (cards.length) out.push({ id: 'decision', left: Math.min(...cards.map((c) => c.left)), top: Math.min(...cards.map((c) => c.top)), right: Math.max(...cards.map((c) => c.right)), bottom: Math.max(...cards.map((c) => c.bottom)) });
  }
  add('chat', document.getElementById('desk-chat'));
  for (const p of document.querySelectorAll('.desk-pill')) add(p.id, p);
  add('corner', document.getElementById('desk-corner'));
  add('analysis', document.getElementById('analysis')); // the "I understand..." box, when real AI is on
  const w = window.__zumiDesk && window.__zumiDesk.working ? window.__zumiDesk.working.rect() : null;
  if (w) out.push({ id: 'working-3d', ...w });
  const st = r(document.getElementById('stage'));
  return { panels: out, stage: st, win: { w: innerWidth, h: innerHeight } };
});
const inter = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
const fmt = (b) => `${Math.round(b.left)},${Math.round(b.top)}-${Math.round(b.right)},${Math.round(b.bottom)}`;

async function settle(page) { await page.waitForTimeout(450); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); }

/** The overlap verdict for one state: no panel pair intersects, none meets her body box, all inside the stage. */
async function noOverlap(page, label, body) {
  await settle(page);
  const L = await panels(page);
  const pairs = [];
  for (let i = 0; i < L.panels.length; i++) for (let j = i + 1; j < L.panels.length; j++) if (inter(L.panels[i], L.panels[j]) > 0) pairs.push(`${L.panels[i].id}x${L.panels[j].id}`);
  const onHer = body ? L.panels.filter((p) => inter(p, body) > 0).map((p) => `${p.id}@${fmt(p)}`) : ['no body box'];
  const out = L.panels.filter((p) => p.left < L.stage.left - 0.5 || p.right > L.stage.right + 0.5 || p.top < L.stage.top - 0.5 || p.bottom > L.stage.bottom + 0.5).map((p) => `${p.id}@${fmt(p)}`);
  ok(!pairs.length, `${label}: no two panels overlap (${L.panels.map((p) => p.id).join(', ')})`, pairs);
  ok(!onHer.length, `${label}: no panel covers her body box ${body ? fmt(body) : ''}`, onHer);
  ok(!out.length, `${label}: every panel stays inside the room view`, out);
  return L;
}

const setPanel = (page, id, patch) => page.evaluate(({ i, p }) => window.__zumiDesk.layout.set(i, p), { i: id, p: patch });
const resetPanels = (page) => page.evaluate(() => window.__zumiDesk.layout.reset());
const shot = async (page, name) => { if (!shotsDir) return; fs.mkdirSync(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, `${tag}-${name}.png`) }); };

async function sizeCase(context, server, size) {
  const S = `${size[0]}x${size[1]}`;
  const { page, bad } = await openPage(context, server, size);
  const seam = await page.evaluate(() => Boolean(window.__zumiDesk && window.__zumiDesk.layout));
  ok(seam, `${S}: layout A is wired (window.__zumiDesk.layout, the dev seam)`, null);
  if (!seam) { await shot(page, `${S}-no-layout`); await page.close(); return; }
  // ---- the structure: no strip, the chat in the room, the front desk in the chat, the controls of the spec ----
  const st = await page.evaluate(() => {
    const stage = document.getElementById('stage').getBoundingClientRect(), tabEl = document.getElementById('tab-zumi').getBoundingClientRect();
    const chat = document.getElementById('desk-chat');
    const q = (sel) => { const e = document.querySelector(sel); return Boolean(e && e.getClientRects().length && !e.closest('[hidden]')); };
    return {
      active: document.getElementById('tab-zumi').classList.contains('layout-a'),
      stageToBottom: Math.abs(stage.bottom - tabEl.bottom) <= 1,
      chatInStage: Boolean(chat && chat.parentElement === document.getElementById('stage')),
      deskInChat: Boolean(document.querySelector('#desk-chat #desk-bubbles')),
      deskNotInDock: !document.querySelector('#desk-dock #desk-bubbles'),
      decisionInDock: Boolean(document.querySelector('#desk-dock #card-strip')),
      chips: ['#agent-mode', '#chat-search-btn', '#chat-history-btn'].map((s) => [s, q(`#desk-chat ${s}`)]),
      pill: ['#chat-attach-btn', '#msg', '#voice-mic', '#chat-send'].map((s) => [s, q(`#desk-chat .chat-pill > ${s}`)]),
      deskActs: ['more', 'askback', 'open-board'].map((a) => [a, q(`#desk-chat .desk-bubble [data-act="${a}"]`)]),
      corner: ['#agent-activity-btn', '#desk-panels-btn'].map((s) => [s, q(`#desk-corner > ${s}`)]),
      sizes: ['#chat-attach-btn', '#voice-mic', '#chat-send'].map((s) => { const b = document.querySelector(s); return b ? Math.round(b.getBoundingClientRect().height) : 0; }),
      dictateLabel: (document.getElementById('voice-mic') || {}).textContent || '',
    };
  });
  ok(st.active && st.stageToBottom && st.chatInStage, `${S}: the chat floats in the room (no strip: the room reaches the bottom edge)`, st);
  ok(st.deskInChat && st.deskNotInDock && st.decisionInDock, `${S}: the front desk is folded into the chat; the dock holds the board decision`, st);
  ok(st.chips.every(([, v]) => v), `${S}: the chips Do a task, Search chats, History (n) are in the chat`, st.chips);
  ok(st.pill.every(([, v]) => v), `${S}: the input pill holds attach, the box, Dictate and send`, st.pill);
  ok(st.sizes.every((h) => h >= 31 && h <= 33) && /\S/.test(st.dictateLabel), `${S}: attach, Dictate and send are 32 px and Dictate keeps its label`, { sizes: st.sizes, label: st.dictateLabel });
  ok(st.deskActs.every(([, v]) => v), `${S}: the chat's last message carries More / Ask again / Open on the board`, st.deskActs);
  ok(st.corner.every(([, v]) => v), `${S}: Activity and the "Bảng" menu sit in the bottom-right corner`, st.corner);

  const body = await bodyBox(page);
  ok(Boolean(body), `${S}: her body box is measured`, body);
  const w = await page.evaluate(() => window.__zumiDesk.working.wanted() && Boolean(window.__zumiDesk.working.rect()));
  ok(w, `${S}: the Working screen is up (the working signal is on), so its rect is part of the verdict`, null);
  if (process.env.LAYOUT_DEBUG) console.log('DEBUG', JSON.stringify(await page.evaluate(() => ({ slot: window.__zumiDesk.slot(), holo: window.__zumiDesk.holo(), wanted: window.__zumiDesk.working.wanted(), rect: window.__zumiDesk.working.rect(), state: window.__zumiDesk.layout.state() }))));
  await noOverlap(page, `${S} all expanded`, body);
  await shot(page, `${S}-expanded`);
  for (const id of PANEL_IDS) {
    await resetPanels(page);
    await setPanel(page, id, { collapsed: true });
    const L = await noOverlap(page, `${S} ${id} folded`, body);
    ok(L.panels.some((p) => p.id === `desk-pill-${id}`), `${S} ${id} folded: its pill shows`, L.panels.map((p) => p.id));
  }
  await resetPanels(page);
  for (const id of PANEL_IDS) await setPanel(page, id, { collapsed: true });
  await noOverlap(page, `${S} all folded`, body);
  await shot(page, `${S}-folded`);
  await resetPanels(page);
  for (const id of PANEL_IDS) await setPanel(page, id, { hidden: true });
  const hiddenAll = await noOverlap(page, `${S} all hidden`, body);
  ok(hiddenAll.panels.some((p) => p.id === 'desk-pill-chat') && !hiddenAll.panels.some((p) => ['updates', 'waiting', 'decision', 'working-3d'].includes(p.id)),
    `${S} all hidden: the four holo panels are gone, the chat is never lost (its pill stays)`, hiddenAll.panels.map((p) => p.id));
  await resetPanels(page);
  // ---- the history, opened in place ----
  await page.click('#chat-history-btn');
  await page.waitForFunction(() => !document.getElementById('chat-thread').hidden, null, { timeout: 3000 }).catch(() => {});
  const L = await noOverlap(page, `${S} history open`, body);
  const th = await page.evaluate(() => {
    const list = document.getElementById('chat-thread-list'), cue = document.getElementById('chat-thread-cue');
    return { rows: list.children.length, text: list.textContent, scrolls: list.scrollHeight > list.clientHeight + 1, cue: !cue.hidden && cue.textContent, chip: document.getElementById('chat-history-btn').textContent };
  });
  ok(th.rows >= 18 + 6 && /Kept sentence 1/.test(th.text) && /Kept reply 3/.test(th.text) && /client task has news/.test(th.text), `${S} history open: the kept turns and the front desk replies are listed`, { rows: th.rows });
  ok(th.scrolls && /\d/.test(th.cue || '') && new RegExp(`\\(${th.rows}\\)`).test(th.chip), `${S} history open: the list scrolls, the cue counts the earlier messages, the chip counts them all`, th);
  const chatRect = L.panels.find((p) => p.id === 'chat');
  ok(chatRect && chatRect.bottom - chatRect.top > 220, `${S} history open: the thread grows upward in place`, chatRect);
  await shot(page, `${S}-history`);
  await page.click('#chat-history-btn');
  // ---- GATE-REPIN-LAYOUT-A C1: the front desk's newest reply opened in place (More), with a long full text ----
  await page.evaluate(() => {
    const it = window.__deskItems[window.__deskItems.length - 1];
    it.text = Array.from({ length: 14 }, (_, i) => `Line ${i + 1}: the board has the documents, the web update is live and the video fix is queued for the next build.`).join('\n');
    if (window.__deskChange) window.__deskChange();
  });
  await page.waitForFunction(() => { const b = document.querySelector('#desk-chat .desk-bubble [data-act="more"]'); return b && !b.hidden && b.getClientRects().length > 0; }, null, { timeout: 5000 }).catch(() => {});
  await page.click('#desk-chat .desk-bubble [data-act="more"]');
  await page.waitForFunction(() => Boolean(document.querySelector('#desk-chat .desk-text:not([hidden])')), null, { timeout: 3000 }).catch(() => {});
  await noOverlap(page, `${S} front desk More open`, body);
  const mo = await page.evaluate(() => {
    const t = document.querySelector('#desk-chat .desk-text:not([hidden])'); if (!t) return { open: false };
    const btn = t.closest('.desk-bubble').querySelector('[data-act="more"]'), b = btn.getBoundingClientRect();
    const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2), tr = t.getBoundingClientRect(), chat = document.getElementById('desk-chat').getBoundingClientRect();
    const oy = getComputedStyle(t).overflowY;
    return { open: true, less: btn.getAttribute('aria-expanded') === 'true', onTop: Boolean(top) && (top === btn || btn.contains(top)), whole: t.scrollHeight <= t.clientHeight + 1,
      scrolls: t.scrollHeight > t.clientHeight + 1 && (oy === 'auto' || oy === 'scroll'), inChat: tr.top >= chat.top - 0.5 && tr.bottom <= chat.bottom + 0.5 && tr.left >= chat.left - 0.5 && tr.right <= chat.right + 0.5,
      text: [Math.round(tr.top), Math.round(tr.bottom)], chat: [Math.round(chat.top), Math.round(chat.bottom)] };
  });
  ok(mo.open && mo.less && mo.onTop, `${S} front desk More open: the button reads Less (aria-expanded) and is on top (elementFromPoint)`, mo);
  ok(mo.open && mo.inChat && (mo.whole || mo.scrolls), `${S} front desk More open: the full text sits in the chat, whole or scrolling inside it`, mo);
  await shot(page, `${S}-more`);
  await page.click('#desk-chat .desk-bubble [data-act="more"]');
  ok(bad.length === 0, `${S}: no console error`, bad.slice(0, 3));
  await page.close();
}

async function resizeCase(context, server) {
  const { page } = await openPage(context, server, SIZES[0]);
  if (!(await page.evaluate(() => Boolean(window.__zumiDesk && window.__zumiDesk.layout)))) { ok(false, 'resize: layout A is wired', null); await page.close(); return; }
  for (const size of [[1600, 900], SIZES[SIZES.length - 1], [1500, 860], SIZES[0]]) {
    await page.setViewportSize({ width: size[0], height: size[1] });
    await page.waitForTimeout(1600); // the body box is re-sampled after a resize (desk-layout.js), then the rails re-place
    const body = await bodyBox(page);
    await noOverlap(page, `resize to ${size[0]}x${size[1]}`, body);
  }
  await page.close();
}

// ---- the controls: fold, pill, menu, reset, persistence across a reload, the chat never lost ----
async function controlsCase(context, server) {
  const size = SIZES[0];
  const { page } = await openPage(context, server, size, { clean: true });
  if (!(await page.evaluate(() => Boolean(window.__zumiDesk && window.__zumiDesk.layout)))) { ok(false, 'controls: layout A is wired', null); await page.close(); return; }
  const vis = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return Boolean(e && e.getClientRects().length && !e.closest('[hidden]') && getComputedStyle(e).display !== 'none'); }, sel);
  const stored = () => page.evaluate(() => { try { return JSON.parse(localStorage.getItem('zumi.desk.panels')); } catch { return null; } });
  await page.click('#panel-fold-updates');
  await settle(page);
  ok(!(await vis('#hud .hud-updates')) && (await vis('#desk-pill-updates')), 'controls: the fold button on Task updates folds it to its pill', null);
  await page.click('#desk-pill-updates');
  await settle(page);
  ok((await vis('#hud .hud-updates')) && !(await vis('#desk-pill-updates')), 'controls: one tap on the pill expands it again', null);
  await page.click('#panel-fold-decision');
  await settle(page);
  ok(!(await vis('#card-strip')) && (await vis('#desk-pill-decision')), 'controls: the board decision folds to its pill', null);
  // the menu: hide Waiting on you, fold the chat (never hidden)
  await page.click('#desk-panels-btn');
  ok(await vis('#desk-panels-menu'), 'controls: "Bảng" opens the panel menu', null);
  const items = await page.evaluate(() => [...document.querySelectorAll('#desk-panels-menu [data-panel]')].map((b) => b.dataset.panel));
  ok(JSON.stringify(items) === JSON.stringify(PANEL_IDS_JSON), 'controls: the menu lists the five panels', items);
  await page.click('#desk-panels-menu [data-panel="waiting"]');
  await page.click('#desk-panels-menu [data-panel="chat"]');
  await settle(page);
  ok(!(await vis('#hud .hud-right')) && !(await vis('#desk-pill-waiting')), 'controls: the menu hides Waiting on you (no pill either)', null);
  ok(!(await vis('#desk-chat')) && (await vis('#desk-pill-chat')), 'controls: the menu only folds the chat: its pill stays', null);
  const s1 = await stored();
  ok(s1 && s1.panels.waiting.hidden === true && s1.panels.decision.collapsed === true && s1.panels.chat.hidden === false && s1.panels.chat.collapsed === true, 'controls: the state is saved (zumi.desk.panels)', s1);
  // a reload is a restart of the page: the same state comes back
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__zumiDesk && window.__zumiDesk.layout && document.getElementById('empty-model').hidden && document.getElementById('loading').hidden, null, { timeout: 180000 });
  await page.waitForTimeout(3000);
  await settle(page);
  ok(!(await vis('#hud .hud-right')) && (await vis('#desk-pill-decision')) && (await vis('#desk-pill-chat')) && !(await vis('#desk-chat')), 'controls: after a reload the folded and hidden panels are still folded and hidden', await stored());
  await page.click('#desk-pill-chat');
  await settle(page);
  ok((await vis('#desk-chat')) && (await page.evaluate(() => document.activeElement && document.activeElement.id === 'msg')), 'controls: one tap on the chat pill brings the chat back, the box focused', null);
  await page.click('#desk-panels-btn');
  await page.click('#desk-panels-reset');
  await settle(page);
  const s2 = await stored();
  ok((await vis('#hud .hud-right')) && (await vis('#card-strip')) && (await vis('#desk-chat')) && (await vis('#hud .hud-updates')) && s2 && PANEL_IDS.every((id) => !s2.panels[id].hidden && !s2.panels[id].collapsed),
    'controls: "Hiện lại tất cả" shows and expands every panel and saves that', s2);
  ok(await page.evaluate(() => document.getElementById('desk-panels-reset').disabled), 'controls: the reset is off when nothing is folded or hidden', null);
  await page.keyboard.press('Escape');
  // the Working screen: folding it takes the 3D panel down; unfolding brings it back while she works
  await page.evaluate(() => window.__zumiDesk.layout.set('working', { collapsed: true }));
  await settle(page);
  const wDown = await page.evaluate(() => ({ rect: window.__zumiDesk.working.rect(), wanted: window.__zumiDesk.working.wanted() }));
  ok(wDown.wanted && !wDown.rect && (await vis('#desk-pill-working')), 'controls: the Working screen folds (3D panel down, pill shown) while she works', wDown);
  await page.click('#desk-pill-working');
  await settle(page);
  ok(Boolean(await page.evaluate(() => window.__zumiDesk.working.rect())), 'controls: its pill brings the 3D panel back', null);
  await page.close();
}
const PANEL_IDS_JSON = PANEL_IDS;

// ---- the chat actions: send (button and Enter), attach, Dictate, History ----
async function chatCase(context, server, tmpPng) {
  const { page, bad } = await openPage(context, server, SIZES[0]);
  if (!(await page.evaluate(() => Boolean(window.__zumiDesk && window.__zumiDesk.layout)))) { ok(false, 'chat: layout A is wired', null); await page.close(); return; }
  const before = await page.evaluate(() => window.__zumiDesk.thread.count());
  await page.fill('#msg', 'Hello from the send button');
  await page.click('#chat-send');
  await page.waitForTimeout(300);
  const r1 = await page.evaluate(() => ({ value: document.getElementById('msg').value, talk: window.__calls.talk.slice(), heard: !document.getElementById('heard').hidden && document.getElementById('heard').textContent, rows: window.__zumiDesk.thread.rows().map((r) => r.text) }));
  // app.js onSend is the one path both take: it empties the box (reflex/input.js keyInput) and hands the sentence to the history first
  ok(r1.value === '' && r1.rows.includes('Hello from the send button'),
    'chat: the send button sends the box (the same path as Enter) and the sentence joins the history', { value: r1.value, talk: r1.talk, heard: r1.heard, last: r1.rows.slice(-2) });
  await page.fill('#msg', 'Hello from Enter');
  await page.press('#msg', 'Enter');
  await page.waitForTimeout(300);
  const r2 = await page.evaluate(() => ({ value: document.getElementById('msg').value, n: window.__zumiDesk.thread.count(), rows: window.__zumiDesk.thread.rows().map((r) => r.text) }));
  ok(r2.value === '' && r2.rows.includes('Hello from Enter') && r2.n === before + 2, 'chat: Enter still sends, and the history counts both', { ...r2, before });
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('zumi:caption', { detail: 'A reply from Zumi' })));
  ok(await page.evaluate(() => window.__zumiDesk.thread.rows().some((r) => r.who === 'zumi' && r.text === 'A reply from Zumi')), 'chat: a reply of Zumi (zumi:caption) joins the history', null);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null), page.click('#chat-attach-btn')]);
  ok(Boolean(chooser), 'chat: attach opens the file chooser', null);
  if (chooser) {
    await chooser.setFiles(tmpPng);
    await page.waitForFunction(() => document.querySelectorAll('#chat-attach-chips .chat-attach-chip').length > 0, null, { timeout: 8000 }).catch(() => {});
    ok(await page.evaluate(() => document.querySelectorAll('#desk-chat #chat-attach-chips .chat-attach-chip').length === 1), 'chat: the picked image shows as a chip above the box', null);
  }
  const mic = await page.$('#voice-mic');
  const mb = mic && await mic.boundingBox();
  if (mb) { await page.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2); await page.mouse.down(); await page.waitForTimeout(400); await page.mouse.up(); await page.waitForTimeout(400); }
  const stt = await page.evaluate(() => window.__calls.stt.slice());
  ok(stt.length > 0, 'chat: Dictate asks the host for push-to-talk', stt);
  await page.click('#chat-history-btn');
  await page.waitForTimeout(300);
  const hist = await page.evaluate(() => ({ open: !document.getElementById('chat-thread').hidden, last: (document.querySelector('#chat-thread-list > li:last-child') || {}).textContent, expanded: document.getElementById('chat-history-btn').getAttribute('aria-expanded') }));
  ok(hist.open && hist.expanded === 'true' && /A reply from Zumi|Hello from Enter|client task/.test(hist.last || ''), 'chat: History opens the thread, scrolled to the newest message', hist);
  await page.click('#chat-history-btn');
  ok(await page.evaluate(() => document.getElementById('chat-thread').hidden), 'chat: History again closes it', null);
  ok(bad.length === 0, 'chat: no console error', bad.slice(0, 3));
  await page.close();
}

async function chromiumPart(buildDir) {
  const { chromium } = require(PW);
  const browser = await chromium.launch({ executablePath: EXE, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'], timeout: 60000 });
  const pid = browser.process && browser.process() ? browser.process().pid : null;
  console.log(`chromium pid ${pid} (headless, muted)`);
  const server = await serve(buildDir);
  const tmpPng = path.join(SCRATCH, 'pick.png');
  fs.writeFileSync(tmpPng, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  try {
    const context = await browser.newContext();
    for (const size of SIZES) await sizeCase(context, server, size);
    await resizeCase(context, server);
    await chatCase(context, server, tmpPng);
    const persist = await browser.newContext(); // a fresh profile: the persistence run starts from an empty store
    await controlsCase(persist, server);
  } finally {
    server.close();
    await browser.close().catch(() => {});
    if (pid) { try { process.kill(pid); } catch { /* already closed */ } }
  }
}

try {
  if (!fs.existsSync(path.join(PW, 'package.json')) || !fs.existsSync(EXE)) notRun('precondition', `need playwright at ${PW} and Chromium at ${EXE}`);
  if (!MODEL || !fs.existsSync(MODEL)) notRun('precondition', 'no default avatar (owner value defaultAvatarSource)');
  if (!ROOM || !fs.existsSync(path.join(ROOM, 'room.json'))) notRun('precondition', 'no painted v2 room (owner value roomV2Dir)');
  makeScratch();
  console.log(`build: ${execFileSync(process.execPath, [path.join(SCRATCH, 'scripts', 'build-renderer.mjs')], { cwd: SCRATCH, env: { ...process.env, ZUMI_NEXT_UI: '1' }, encoding: 'utf8' }).trim()}`);
  await chromiumPart(path.join(SCRATCH, 'build', 'renderer'));
} catch (e) {
  fail++; console.log(`FAIL check crashed: ${(e && e.stack) || e}`);
} finally {
  if (!keep) removeScratch();
}
console.log(`\ncheck:desk-layout ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
