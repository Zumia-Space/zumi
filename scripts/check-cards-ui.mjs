#!/usr/bin/env node
// check:cards-ui (T-31 alpha.16 L3, FABLE-ORCA-LEARN-PLAN 5.4 and 5.5): the "Cần bạn" strip in real Chromium (Playwright), on a SCRATCH build of
// the renderer with a stub of the preload bridge whose zumi.cards really changes its cards. Fails when: two cards are visible at once; the suggested
// option is not marked; one button sends its rpc twice (a double click); a title holding markup is run or rendered as markup; the strip is not in
// the stage dock (T-31-DESK holo cards: #desk-dock over the stage, desk-dock.js); the Zumi tab shows no count; Later, Skip, "Answer differently" or See all do not reach the host as the plan says.
//   node scripts/check-cards-ui.mjs [--keep] [--shots <dir>]   (dark and light shots of the strip for the Fable pass with --shots)
// T-31-DESK P4: the front desk's bubble (text only, "Hỏi lại" goes to desk.askback, never a chat turn) and a [TIỀN] board card (tap only,
// locked keeps it open with the unlock prompt, a changed question keeps it, Ask again, Open on the board), and the board-lost line.
// Playwright: $ZUMI_PLAYWRIGHT_DIR; Chromium: $ZUMI_CHROMIUM (the defaults of check-brain.mjs).
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ownerPath } from './lib/owner-paths.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PW = process.env.ZUMI_PLAYWRIGHT_DIR || ownerPath('playwrightDir', 'node_modules/playwright');
const EXE = process.env.ZUMI_CHROMIUM || ownerPath('chromiumExe', 'local/chrome.exe');
const args = process.argv.slice(2);
const keep = args.includes('--keep');
const shotsDir = args.includes('--shots') ? path.resolve(args[args.indexOf('--shots') + 1]) : null;
const SCRATCH = `${ownerPath('scratchRoot', os.tmpdir())}/cards-ui-check-${process.pid}`;
let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${detail}`); } };

function makeScratch() {
  fs.rmSync(SCRATCH, { recursive: true, force: true });
  fs.mkdirSync(path.join(SCRATCH, 'scripts'), { recursive: true });
  for (const f of ['build-renderer.mjs', 'rig-version.mjs', 'seat-offset.mjs']) fs.copyFileSync(path.join(ROOT, 'scripts', f), path.join(SCRATCH, 'scripts', f));
  fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(SCRATCH, 'package.json'));
  fs.cpSync(path.join(ROOT, 'src', 'renderer'), path.join(SCRATCH, 'src', 'renderer'), { recursive: true });
  fs.mkdirSync(path.join(SCRATCH, 'src', 'main'), { recursive: true });
  for (const f of ['providers.js', 'free-key-routes.js']) fs.copyFileSync(path.join(ROOT, 'src', 'main', f), path.join(SCRATCH, 'src', 'main', f));
  fs.cpSync(path.join(ROOT, 'src', 'next-tokens'), path.join(SCRATCH, 'src', 'next-tokens'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'vendor', 'laneboard', 'public'), path.join(SCRATCH, 'vendor', 'laneboard', 'public'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(SCRATCH, 'node_modules'), 'junction');
}

function serve(buildDir) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = p === '/tokens.css' ? path.join(ROOT, 'vendor', 'laneboard', 'public', 'tokens.css') : path.join(buildDir, p === '/' ? 'index.html' : p);
    if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (p !== '/tokens.css' && !path.resolve(file).startsWith(path.resolve(buildDir))) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (e, buf) => {
      if (e) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); res.end(buf);
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

// window.zumi.cards as the host answers it: two open asks (the tidy-up's contradiction, the oldest, and a run's question whose title holds markup),
// one suggestion, one answered card for See all. answer / snooze / dismiss really change the cards and fire onChange; window.__cardCalls records
// every call. window.__talkSends records chat turns (the stub's talk.send), so an answer typed after "Answer differently" can be told from a turn.
const CARDS_FIXTURE = String.raw`(() => {
  const at = Date.UTC(2026, 10, 23, 2, 0);
  window.__cardCalls = [];
  window.__talkSends = [];
  const log = (name, ...a) => window.__cardCalls.push(name + ':' + JSON.stringify(a));
  let cards = [
    { id: 'c-0000aaaa', kind: 'ask', source: { type: 'tidy', ref: 'pair:3-9' }, title: 'Hai ghi nhớ trái nhau. Giữ cái nào?', context: '2026-10-02: Màu tôi thích nhất là xanh dương\n2026-10-10: Màu tôi thích nhất là xanh lá', options: [{ id: 'a', label: 'Màu tôi thích nhất là xanh dương' }, { id: 'b', label: 'Màu tôi thích nhất là xanh lá' }, { id: 'both', label: 'Giữ cả hai' }], recommended: 'b', allowText: false, goal: '', state: 'open', createdAt: at, snoozedUntil: null, staleAt: at + 7 * 86400000, answer: null },
    { id: 'c-0000bbbb', kind: 'ask', source: { type: 'run', ref: 'run-7' }, title: 'Use <img src=x onerror="window.__xss=1"> for the photos?', context: 'Two folders hold photos.', options: [{ id: 'pics', label: '<b>Pictures</b>' }, { id: 'desk', label: 'Desktop' }], recommended: null, allowText: true, goal: '', state: 'open', createdAt: at + 1000, snoozedUntil: null, staleAt: at + 7 * 86400000, answer: null },
    { id: 'c-0000cccc', kind: 'suggestion', source: { type: 'look', ref: 'look-1' }, title: 'Sort the downloads folder', context: '', options: [{ id: 'start', label: 'Bắt đầu' }], recommended: null, allowText: false, goal: 'Sort my downloads folder by type', state: 'open', createdAt: at - 5000, snoozedUntil: null, staleAt: at + 3 * 86400000, answer: null },
    { id: 'c-0000dddd', kind: 'ask', source: { type: 'run', ref: 'run-2' }, title: 'Send the report now?', context: '', options: [{ id: 'y', label: 'Yes' }, { id: 'n', label: 'No' }], recommended: 'y', allowText: false, goal: '', state: 'answered', createdAt: at - 86400000, snoozedUntil: null, staleAt: at, answer: { option: 'y', at: at - 80000000, via: 'button', result: null }, closedAt: at - 80000000 },
  ];
  if (window.__oneCard) cards = cards.filter((c) => c.id === window.__oneCard);
  const subs = [];
  const fire = () => setTimeout(() => subs.forEach((f) => f({ count: open().length })), 0);
  const pending = (c) => c.state === 'open' || c.state === 'snoozed';
  const open = () => cards.filter((c) => c.state === 'open').sort((a, b) => (a.kind === b.kind ? a.createdAt - b.createdAt : a.kind === 'ask' ? -1 : 1));
  const strip = (c) => { const { closedAt, ...rest } = c; return JSON.parse(JSON.stringify(rest)); };
  const change = (id, fn) => { const c = cards.find((x) => x.id === id); if (!c) return { ok: false, error: 'not_found' }; if (c.state === 'answered') return { ok: false, error: 'already_answered' }; if (!pending(c)) return { ok: false, error: 'closed' }; Object.assign(c, fn(c), { closedAt: Date.now() }); fire(); return { ok: true, card: strip(c) }; };
  window.__cfg = window.__cfg || {};
  window.__cfg.cards = {
    list: async (q) => { log('list', q); const o = open(); const rest = (q && q.all) ? cards.filter((c) => !pending(c)) : []; return { ok: true, items: [...o, ...cards.filter((c) => c.state === 'snoozed'), ...rest].map(strip), shown: o[0] ? strip(o[0]) : null, count: o.length }; },
    answer: async (id, a) => { log('answer', id, a); await new Promise((r) => setTimeout(r, 120)); return change(id, () => ({ state: 'answered', answer: { ...a, at: Date.now(), via: 'button', result: null } })); },
    snooze: async (id, w) => { log('snooze', id, w); return change(id, () => ({ state: 'snoozed', snoozedUntil: Date.now() + 3600000 })); },
    dismiss: async (id) => { log('dismiss', id); return change(id, () => ({ state: 'dismissed' })); },
    onChange: (cb) => { subs.push(cb); return () => {}; },
  };
})();`;


// T-31-DESK P4: window.zumi.desk as the host answers it (one front-desk reply whose title and text hold markup), and a cards store holding one
// [TIỀN] board card. window.__deskCalls records every askback; window.__deskOutcome / __cardOutcome set what the next write answers.
const DESK_FIXTURE = String.raw`(() => {
  const at = Date.UTC(2026, 10, 23, 10, 0);
  window.__deskCalls = [];
  window.__talkSends = window.__talkSends || [];
  window.__deskOutcome = { ok: true };
  window.__cardOutcome = { ok: false, error: 'locked' };
  window.__deskBoard = { ok: true, reason: null };
  window.__deskItems = [
    { key: 'fb-31939', kind: 'reply', task_id: 'T-31-DESK', task_title: 'Zumi <b>front</b> desk', say: 'Em đã gửi bản mới, anh nghe thử nhé.', text: 'Chốt: em đã gửi bản mới.\n\n- Bước 1 <img src=x onerror="window.__xss2=1">\n- Bước 2', at: new Date(at).toISOString() },
  ];
  const subs = [];
  window.__deskFire = () => setTimeout(() => subs.forEach((f) => f({ count: window.__deskItems.length })), 0);
  window.__cfg = window.__cfg || {};
  window.__cfg.desk = {
    list: async () => ({ ok: true, items: window.__deskItems.slice(), board: window.__deskBoard }),
    askback: async (a) => { window.__deskCalls.push(JSON.stringify(a)); await new Promise((r) => setTimeout(r, 80)); return window.__deskOutcome; },
    onChange: (cb) => { subs.push(cb); return () => {}; },
  };
  const card = { id: 'c-0000eeee', kind: 'ask', source: { type: 'board', ref: 'T-31-DESK/ask-31944@3' }, title: 'Anh duyệt chi quảng cáo tháng này nhé?', context: 'Mặc định: chưa chi', options: [{ id: 'approve', label: 'Duyệt' }, { id: 'reject', label: 'Chưa đạt' }], recommended: null, allowText: true, goal: '', state: 'open', createdAt: at, snoozedUntil: null, staleAt: at + 7 * 86400000, answer: null };
  const csubs = [];
  window.__cardCalls = window.__cardCalls || [];
  window.__cfg.cards = {
    list: async () => { const o = card.state === 'open' ? [card] : []; return { ok: true, items: o.map((c) => JSON.parse(JSON.stringify(c))), shown: o[0] ? JSON.parse(JSON.stringify(o[0])) : null, count: o.length }; },
    answer: async (id, a) => { window.__cardCalls.push('answer:' + JSON.stringify([id, a])); await new Promise((r) => setTimeout(r, 120)); const r = window.__cardOutcome; if (r.ok) { card.state = 'answered'; setTimeout(() => csubs.forEach((f) => f({ count: 0 })), 0); } return r; },
    snooze: async () => ({ ok: false, error: 'closed' }), dismiss: async () => ({ ok: false, error: 'closed' }),
    onChange: (cb) => { csubs.push(cb); return () => {}; },
  };
})();`;
function stubScript() {
  const info = { version: '0.0.0-check', packaged: true, disabledViews: [], ownerAdmin: false, boardPartition: 'persist:check', demo: false, selftest: false };
  return `(() => {
    const deep = () => new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : deep()), apply: () => Promise.resolve(deep()) });
    const withFallback = (o) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : (k === 'then' || k === 'memory' || k === 'stt' || k === 'cards' || k === 'desk' ? undefined : deep())) });
    window.__cfg = window.__cfg || {};
    const talk = withFallback({ send: (text) => { window.__talkSends.push(text); return Promise.resolve(); }, onSay: (cb) => { window.__onSay = cb; } });
    window.zumi = withFallback({ info: async () => (${JSON.stringify(info)}), listModels: async () => ({ models: [], selected: null }), listClips: async () => [],
      rooms: withFallback({ list: async () => ({ rooms: [], geometry: null }) }), scenes: withFallback({ list: async () => ({ rooms: [], geometry: null, selected: null }) }),
      chairs: withFallback({ list: async () => ({ chairs: [], selected: null }) }), wardrobe: withFallback({ canUndo: async () => false }), ui: withFallback({ getLang: async () => window.__lang || 'en', setLang: async () => {} }),
      board: withFallback({ state: async () => ({ ok: false, reason: 'unconfigured' }), status: async () => ({ configured: false, mode: 'local' }) }), talk });
    if (window.__cfg.cards) window.zumi.cards = window.__cfg.cards;
    if (window.__cfg.desk) window.zumi.desk = window.__cfg.desk;
    HTMLElement.prototype.loadURL = function () { return Promise.resolve(); };
  })();`;
}

async function pageFor(browser, server, { fixture = CARDS_FIXTURE, pre = '', viewport = { width: 1296, height: 839 } } = {}) {
  const page = await browser.newPage({ viewport });
  const bad = [];
  page.on('pageerror', (e) => bad.push(`pageerror: ${String(e.message).split('\n')[0]}`));
  page.on('console', (m) => { if (m.type() === 'error') bad.push(`console: ${m.text().split('\n')[0]}`); });
  page.on('response', (r) => { if (r.status() >= 400) bad.push(`http ${r.status()}: ${r.url()}`); });
  if (pre) await page.addInitScript(pre);
  if (fixture) await page.addInitScript(fixture);
  await page.addInitScript(stubScript());
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.getElementById('app-version') && document.getElementById('app-version').textContent.startsWith('v0.0.0'), null, { timeout: 20000 });
  return { page, bad };
}
const stripState = (page) => page.evaluate(() => {
  const s = document.getElementById('card-strip');
  const vis = (e) => Boolean(e && e.offsetParent !== null && !e.hidden);
  return s ? {
    visible: vis(s), inDock: Boolean(s.closest('#stage > #desk-dock')), kind: s.dataset.kind,
    titles: [...document.querySelectorAll('.card-strip .card-title')].filter(vis).map((e) => e.textContent),
    label: (s.querySelector('.card-label') || {}).textContent, count: (s.querySelector('.card-count') || {}).textContent,
    options: [...s.querySelectorAll('.card-options button')].map((b) => ({ label: b.querySelector('.card-opt-label').textContent, rec: b.classList.contains('primary'), tag: (b.querySelector('.card-rec') || {}).textContent || '' })),
    acts: [...s.querySelectorAll('.card-acts button')].filter(vis).map((b) => b.dataset.act),
    imgs: s.querySelectorAll('img, b').length, note: (s.querySelector('.card-note') || {}).textContent,
    badge: (document.querySelector('.tab[data-tab="zumi"] .tab-count') || {}).textContent || '', badgeShown: vis(document.querySelector('.tab[data-tab="zumi"] .tab-count')),
  } : null;
});
const calls = (page, name) => page.evaluate((n) => window.__cardCalls.filter((c) => c.startsWith(`${n}:`)), name);

async function chromiumPart(buildDir) {
  const { chromium } = createRequire(import.meta.url)(PW);
  const browser = await chromium.launch({ executablePath: EXE, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'], timeout: 60000 });
  const server = await serve(buildDir);
  try {
    // --- one card at a time, marked, in the stage dock, with a count on the Zumi tab ---
    {
      const { page, bad } = await pageFor(browser, server);
      await page.waitForSelector('#card-strip:not([hidden])', { timeout: 5000 }).catch(() => {});
      const s = await stripState(page);
      ok(s && s.visible && s.inDock, 'the strip floats in the stage dock (#desk-dock), not in the chat block (T-31-DESK holo cards; a 3D room sends it back: check:desk-dock)', JSON.stringify(s && { v: s.visible, d: s.inDock }));
      ok(s && s.titles.length === 1 && s.titles[0] === 'Hai ghi nhớ trái nhau. Giữ cái nào?', 'ONE card is visible: the oldest open ask (before an older suggestion)', JSON.stringify(s && s.titles));
      ok(s && /needs you/i.test(s.label) && s.count === '1 / 3', 'label "Needs you" and the count 1 / 3', JSON.stringify(s && [s.label, s.count]));
      ok(s && s.options.length === 3 && s.options.filter((o) => o.rec).length === 1 && s.options[1].rec && s.options[1].tag === 'Suggested', 'the suggested option (the newer note) is the one filled button, tagged Suggested', JSON.stringify(s && s.options));
      ok(s && s.acts.join() === 'later,dismiss,all', 'Later, Skip and See all; no "Answer differently" on a card that needs one of its options', JSON.stringify(s && s.acts));
      ok(s && s.badgeShown && s.badge === '3', 'the Zumi tab shows the count 3', JSON.stringify(s && [s.badgeShown, s.badge]));
      if (shotsDir) { fs.mkdirSync(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, 'card-strip-ask-dark-en-1296.png') }); }
      // a double click on an option: one rpc
      await page.dblclick('.card-options button[data-option="b"]');
      await page.waitForTimeout(500);
      const a = await calls(page, 'answer');
      ok(a.length === 1 && a[0] === 'answer:["c-0000aaaa",{"option":"b"}]', 'a double click on an option calls cards.answer ONCE with that option', JSON.stringify(a));
      const s2 = await stripState(page);
      ok(s2 && s2.titles.length === 1 && s2.titles[0].startsWith('Use <img') && s2.count === '1 / 2' && /Answered/.test(s2.note), 'after the answer the next card shows, the count drops to 2, the strip says Answered', JSON.stringify(s2 && [s2.titles, s2.count, s2.note]));
      // markup is text
      ok(s2 && s2.imgs === 0 && s2.options[0].label === '<b>Pictures</b>' && await page.evaluate(() => window.__xss === undefined), 'a title and a label holding markup show as text: no element made, no script run', JSON.stringify(s2 && s2.imgs));
      ok(s2 && s2.options.every((o) => !o.rec) && s2.acts.join() === 'later,other,dismiss,all', 'a card with no suggestion marks none; own words allowed: "Answer differently" shows', JSON.stringify(s2 && [s2.options, s2.acts]));
      if (shotsDir) await page.screenshot({ path: path.join(shotsDir, 'card-strip-markup-dark-en-1296.png') });
      // Answer differently: a chip on the chat box; the next message is the answer, not a chat turn
      await page.click('.card-acts [data-act="other"]');
      const chip = await page.evaluate(() => { const c = document.getElementById('card-reply-chip'); return c && !c.hidden ? { text: c.textContent, focus: document.activeElement && document.activeElement.id, ph: document.getElementById('msg').placeholder } : null; });
      ok(chip && /Answering: Use <img/.test(chip.text) && chip.focus === 'msg' && /Type your answer/.test(chip.ph), 'Answer differently: a chip on the chat box, the box focused for the answer', JSON.stringify(chip));
      if (shotsDir) await page.screenshot({ path: path.join(shotsDir, 'card-reply-chip-dark-en-1296.png') });
      await page.fill('#msg', 'Make a folder called Trip 2026');
      await page.press('#msg', 'Enter');
      await page.waitForTimeout(500);
      const a2 = await calls(page, 'answer');
      const sends = await page.evaluate(() => window.__talkSends.slice());
      ok(a2.length === 2 && a2[1] === 'answer:["c-0000bbbb",{"text":"Make a folder called Trip 2026"}]' && sends.length === 0, 'the typed message is the card\'s answer (cards.answer { text }), not a chat turn', JSON.stringify({ a2, sends }));
      ok(await page.evaluate(() => document.getElementById('card-reply-chip').hidden), 'the chip goes once the answer is sent');
      // the suggestion: label, its one button
      const s3 = await stripState(page);
      ok(s3 && s3.kind === 'suggestion' && /suggestion/i.test(s3.label) && s3.options.length === 1 && s3.options[0].label === 'Bắt đầu' && s3.count === '', 'a suggestion: label Suggestion, its one button, no count when it is the last card', JSON.stringify(s3 && [s3.kind, s3.label, s3.options, s3.count]));
      if (shotsDir) await page.screenshot({ path: path.join(shotsDir, 'card-strip-suggestion-dark-en-1296.png') });
      // Later: three presets, one rpc
      await page.click('.card-acts [data-act="later"]');
      const presets = await page.evaluate(() => [...document.querySelectorAll('.card-snooze button')].filter((b) => b.offsetParent).map((b) => b.textContent));
      ok(presets.join() === 'In 1 hour,Tomorrow 9:00,Next week', 'Later opens the three presets', JSON.stringify(presets));
      await page.click('.card-snooze [data-act="snooze-morning"]');
      await page.waitForTimeout(300);
      const sn = await calls(page, 'snooze');
      ok(sn.length === 1 && sn[0] === 'snooze:["c-0000cccc","morning"]', 'a preset calls cards.snooze once', JSON.stringify(sn));
      const s4 = await stripState(page);
      ok(s4 && !s4.visible && !s4.badgeShown, 'no open card: the strip and the count are gone', JSON.stringify(s4 && [s4.visible, s4.badge]));
      ok(bad.length === 0, 'no console error or failed request', bad.slice(0, 3).join(' | '));
      await page.close();
    }
    // --- See all and Skip ---
    {
      const { page, bad } = await pageFor(browser, server);
      await page.waitForSelector('#card-strip:not([hidden])', { timeout: 5000 }).catch(() => {});
      await page.click('.card-acts [data-act="dismiss"]');
      await page.waitForTimeout(300);
      const d = await calls(page, 'dismiss');
      ok(d.length === 1 && d[0] === 'dismiss:["c-0000aaaa"]', 'Skip calls cards.dismiss once for the shown card', JSON.stringify(d));
      await page.click('.card-acts [data-act="all"]');
      await page.waitForTimeout(300);
      const all = await page.evaluate(() => { const l = document.getElementById('card-all'); return l && !l.hidden ? { inDock: Boolean(l.closest('#desk-dock')), rows: [...l.querySelectorAll('.card-all-item')].map((r) => r.textContent) } : null; });
      ok(all && all.inDock && all.rows.length === 4 && all.rows.some((r) => r.startsWith('Skipped') && r.includes('Hai ghi nhớ')) && all.rows.some((r) => r.startsWith('Answered') && r.includes('Send the report now?') && r.endsWith('Yes')), 'See all lists open and closed cards (state, title, the answer) in the dock, under the card', JSON.stringify(all));
      if (shotsDir) await page.screenshot({ path: path.join(shotsDir, 'card-all-dark-en-1296.png') });
      // Fable A15 MF-3: "put off" confirms the card that left; under the next card it names that card and goes after 4 s
      await page.click('#card-all [data-act="close-all"]');
      await page.click('.card-acts [data-act="later"]');
      await page.click('.card-snooze [data-act="snooze-hour"]');
      await page.waitForTimeout(300);
      const p0 = await stripState(page);
      ok(p0 && p0.visible && p0.titles[0] === 'Sort the downloads folder' && p0.note === 'Previous card put off.', 'put off: the next card shows and the note says the previous card was put off', JSON.stringify(p0 && [p0.titles, p0.note]));
      await page.waitForTimeout(4300);
      const p1 = await stripState(page);
      ok(p1 && p1.visible && p1.note === '', 'put off: 4 s later the next card carries no note', JSON.stringify(p1 && p1.note));
      ok(bad.length === 0, 'See all page: no console error or failed request', bad.slice(0, 3).join(' | '));
      await page.close();
    }
    // --- T-31-DESK P4: the front desk's bubble with "Hỏi lại", and a [TIỀN] board card (tap only, locked, changed, askback, open on the board) ---
    {
      const { page, bad } = await pageFor(browser, server, { fixture: DESK_FIXTURE });
      await page.waitForSelector('#desk-bubbles:not([hidden]) .desk-bubble', { timeout: 5000 }).catch(() => {});
      const bubble = () => page.evaluate(() => {
        const box = document.getElementById('desk-bubbles');
        const b = box && box.querySelector('.desk-bubble');
        const vis = (e) => Boolean(e && e.offsetParent !== null && !e.hidden);
        return b ? {
          visible: vis(b), inDock: Boolean(box.closest('#desk-dock')), title: (b.querySelector('.desk-title') || {}).textContent,
          say: (b.querySelector('.desk-say') || {}).textContent, text: vis(b.querySelector('.desk-text')) ? b.querySelector('.desk-text').textContent : null,
          acts: [...b.querySelectorAll('button')].filter(vis).map((x) => x.dataset.act), made: b.querySelectorAll('img, b').length,
        } : null;
      });
      const b0 = await bubble();
      ok(b0 && b0.visible && b0.inDock, 'desk: the reply shows as a bubble in the stage dock', JSON.stringify(b0));
      ok(b0 && b0.title === 'Zumi <b>front</b> desk' && b0.say === 'Em đã gửi bản mới, anh nghe thử nhé.' && b0.text === null, 'desk: the bubble shows the task title and the spoken line as text; the full text waits behind "More"', JSON.stringify(b0 && [b0.title, b0.say, b0.text]));
      ok(b0 && b0.acts.join() === 'more,askback,open-board,close', 'desk: the bubble carries More, Ask again, Open on the board and Close', JSON.stringify(b0 && b0.acts));
      await page.click('.desk-bubble [data-act="more"]');
      const b1 = await bubble();
      ok(b1 && b1.text && b1.text.includes('- Bước 1 <img src=x') && b1.made === 0 && await page.evaluate(() => window.__xss2 === undefined), 'desk: the full text shows as text: no element made, no script run', JSON.stringify(b1 && [b1.text, b1.made]));
      if (shotsDir) await page.screenshot({ path: path.join(shotsDir, 'desk-bubble-dark-en-1296.png') });
      // "Hỏi lại" on the bubble: a chip on the chat box; the next message goes to the front desk, never to the chat model
      await page.click('.desk-bubble [data-act="askback"]');
      const chip = await page.evaluate(() => { const c = document.getElementById('desk-reply-chip'); return c && !c.hidden ? { text: c.textContent, focus: document.activeElement && document.activeElement.id, ph: document.getElementById('msg').placeholder } : null; });
      ok(chip && /Ask again: Zumi <b>front<\/b> desk/.test(chip.text) && chip.focus === 'msg' && /front desk/i.test(chip.ph), 'desk: "Ask again" puts a chip on the chat box and focuses it', JSON.stringify(chip));
      await page.fill('#msg', 'Còn bước 3 thì sao?');
      await page.press('#msg', 'Enter');
      await page.waitForTimeout(400);
      const d1 = (await page.evaluate(() => window.__deskCalls.slice())).map((x) => JSON.parse(x));
      const sends = await page.evaluate(() => window.__talkSends.slice());
      ok(d1.length === 1 && d1[0].key === 'fb-31939' && d1[0].text === 'Còn bước 3 thì sao?' && /^[a-z0-9-]{8,40}$/.test(d1[0].draft_id) && Object.keys(d1[0]).sort().join() === 'draft_id,key,text', 'desk: the sentence goes to desk.askback { key, text, draft_id } and nothing else', JSON.stringify(d1));
      ok(sends.length === 0, 'desk: the askback is not a chat turn (talk.send not called)', JSON.stringify(sends));
      ok(await page.evaluate(() => document.getElementById('desk-reply-chip').hidden && /sent/i.test(document.querySelector('.desk-note').textContent)), 'desk: the chip goes and the note says it was sent');
      // a failed askback keeps the text; a retry of the same text reuses its draft id; a changed text gets a new one
      await page.evaluate(() => { window.__deskOutcome = { ok: false, reason: 'failed' }; });
      await page.click('.desk-bubble [data-act="askback"]');
      await page.fill('#msg', 'Bước 3 khi nào xong?');
      await page.press('#msg', 'Enter');
      await page.waitForTimeout(400);
      const kept = await page.evaluate(() => ({ value: document.getElementById('msg').value, chip: !document.getElementById('desk-reply-chip').hidden, note: document.querySelector('.desk-note').textContent }));
      ok(kept.value === 'Bước 3 khi nào xong?' && kept.chip && /could not|not sent/i.test(kept.note), 'desk: on a failure the composer keeps the text and the chip stays', JSON.stringify(kept));
      await page.press('#msg', 'Enter');
      await page.waitForTimeout(400);
      await page.fill('#msg', 'Bước 3 khi nào xong vậy?');
      await page.press('#msg', 'Enter');
      await page.waitForTimeout(400);
      const d2 = (await page.evaluate(() => window.__deskCalls.slice())).map((x) => JSON.parse(x));
      ok(d2.length === 4 && d2[2].draft_id === d2[1].draft_id && d2[3].draft_id !== d2[2].draft_id && d2[1].draft_id !== d2[0].draft_id, 'desk: a retry of unchanged text reuses its draft id; new text gets a new one', JSON.stringify(d2.map((x) => x.draft_id)));
      await page.click('#desk-reply-chip [data-act="cancel-askback"]');
      await page.click('.desk-bubble [data-act="more"]'); // T-31-DESK holo cards: one card open at a time -- the reply's full text folds the decision card; Less unfolds it
      // the [TIỀN] board card: tap only, English chrome around the board's Vietnamese words
      await page.waitForSelector('#card-strip:not([hidden])', { timeout: 5000 }).catch(() => {});
      const s = await stripState(page);
      ok(s && s.visible && /board/i.test(s.label) && s.titles[0] === 'Anh duyệt chi quảng cáo tháng này nhé?', 'board card: in the strip with the label "Board decision", the board\'s own question', JSON.stringify(s && [s.label, s.titles]));
      ok(s && s.options.map((o) => o.label).join() === 'Approve,Not yet' && s.options.every((o) => !o.rec), 'board card: the verdict buttons read in the UI language; a [TIỀN] card suggests nothing', JSON.stringify(s && s.options));
      ok(s && s.acts.join() === 'later,other,askback,open-board,dismiss,all', 'board card: Ask again and Open on the board beside the usual actions', JSON.stringify(s && s.acts));
      if (shotsDir) await page.screenshot({ path: path.join(shotsDir, 'desk-board-card-dark-en-1296.png') });
      await page.dblclick('.card-options button[data-option="approve"]');
      await page.waitForTimeout(500);
      const a1 = await calls(page, 'answer');
      const s1 = await stripState(page);
      const unlock = await page.evaluate(() => { const u = document.querySelector('#card-strip [data-act="unlock"]'); return Boolean(u && u.offsetParent !== null && !u.hidden); });
      ok(a1.length === 1 && a1[0] === 'answer:["c-0000eeee",{"option":"approve"}]', 'board card: a double tap sends ONE cards.answer', JSON.stringify(a1));
      ok(s1 && s1.visible && s1.titles[0] === 'Anh duyệt chi quảng cáo tháng này nhé?' && /locked/i.test(s1.note) && unlock, 'board card: locked -> the card stays open, a plain reason and the unlock prompt', JSON.stringify(s1 && [s1.visible, s1.note, unlock]));
      if (shotsDir) await page.screenshot({ path: path.join(shotsDir, 'desk-board-card-locked-dark-en-1296.png') });
      await page.evaluate(() => { window.__cardOutcome = { ok: false, error: 'changed' }; });
      await page.click('.card-options button[data-option="reject"]');
      await page.waitForTimeout(400);
      const s2 = await stripState(page);
      ok(s2 && s2.visible && /changed/i.test(s2.note), 'board card: a changed question -> the card stays, "the question just changed"', JSON.stringify(s2 && s2.note));
      await page.click('.card-acts [data-act="askback"]');
      await page.evaluate(() => { window.__deskOutcome = { ok: true }; });
      await page.fill('#msg', 'Chi bao nhiêu thì đủ?');
      await page.press('#msg', 'Enter');
      await page.waitForTimeout(400);
      const d3 = (await page.evaluate(() => window.__deskCalls.slice())).map((x) => JSON.parse(x));
      const last = d3[d3.length - 1];
      ok(last && last.key === 'ask-31944@3' && last.text === 'Chi bao nhiêu thì đủ?' && (await calls(page, 'answer')).length === 2, 'board card: Ask again sends an askback on the ask\'s key; the card is not answered', JSON.stringify(last));
      ok((await page.evaluate(() => window.__talkSends.slice())).length === 0, 'board card: no sentence became a chat turn');
      await page.click('.card-acts [data-act="open-board"]');
      await page.waitForTimeout(200);
      ok(await page.evaluate(() => document.querySelector('.tab[data-tab="board"]').classList.contains('active')), 'board card: "Open on the board" shows the Board tab');
      await page.click('.tab[data-tab="zumi"]');
      // the board-lost line, with the bridge's reason
      await page.evaluate(() => { window.__deskBoard = { ok: false, reason: 'timeout' }; window.__deskFire(); });
      await page.waitForTimeout(300);
      const lost = await page.evaluate(() => { const e = document.getElementById('desk-board-lost'); return e && !e.hidden ? e.textContent : null; });
      ok(lost && /board/i.test(lost) && lost.includes('timeout'), 'desk: a lost board shows one plain line with the bridge\'s reason', JSON.stringify(lost));
      await page.evaluate(() => { window.__deskBoard = { ok: true, reason: null }; window.__deskFire(); });
      await page.waitForTimeout(300);
      ok(await page.evaluate(() => document.getElementById('desk-board-lost').hidden), 'desk: the line clears when the board is back');
      await page.click('.desk-bubble [data-act="close"]');
      ok(await page.evaluate(() => !document.querySelector('.desk-bubble')), 'desk: Close removes the bubble from view');
      ok(bad.length === 0, 'desk page: no console error or failed request', bad.slice(0, 3).join(' | '));
      await page.close();
    }
    // --- Fable A15 MF-1 and MF-2: one bubble (the newest) with "+N", the NÓI line never printed, one sentence in one place, the room kept ---
    {
      const { page, bad } = await pageFor(browser, server, { fixture: DESK_FIXTURE, viewport: { width: 1424, height: 861 } });
      await page.waitForSelector('#desk-bubbles:not([hidden]) .desk-bubble', { timeout: 5000 }).catch(() => {});
      const long = 'Chốt: bản alpha.15 gồm ba phần đã qua cổng: sửa chat khi chuyển tab, sửa đổi trang phục làm phòng 3D đứng hình, và bàn tiếp anh với thẻ quyết định từ bảng việc. '.repeat(4);
      await page.evaluate((longText) => {
        const at = new Date(Date.UTC(2026, 10, 23, 10, 0)).toISOString();
        const say3 = 'Bản alpha.15 đã ghép xong ba phần đã qua cổng, anh cài thử nhé.';
        window.__say3 = say3;
        window.__deskItems = [
          { key: 'fb-1', kind: 'reply', task_id: 'T-31', task_title: 'Zumi app alpha.15', say: 'Câu một.', text: 'Chốt: câu một.\nNÓI: Câu một.', at },
          { key: 'fb-2', kind: 'reply', task_id: 'T-31', task_title: 'Zumi app alpha.15', say: 'Câu hai.', text: 'Chốt: câu hai.\nNÓI: Câu hai.', at },
          { key: 'fb-3', kind: 'reply', task_id: 'T-31', task_title: 'Zumi app alpha.15', say: say3, text: longText + '\nNÓI: ' + say3, at },
        ];
        window.__deskFire();
      }, long);
      await page.waitForTimeout(400);
      const shown = () => page.evaluate(() => [...document.querySelectorAll('#desk-bubbles .desk-bubble')].filter((b) => b.offsetParent !== null).map((b) => ({
        key: b.dataset.key, extra: (b.querySelector('.desk-extra') || {}).textContent || '', text: b.querySelector('.desk-text').hidden ? null : b.querySelector('.desk-text').textContent })));
      const m0 = await shown();
      ok(m0.length === 1 && m0[0].key === 'fb-3' && m0[0].extra === '+2', 'desk cap: one bubble shows, the newest, with "+2" after the label', JSON.stringify(m0));
      await page.click('.desk-bubble [data-act="more"]');
      const m1 = await shown();
      ok(m1[0] && m1[0].text && m1[0].text.startsWith('Chốt: bản alpha.15') && !m1[0].text.includes('NÓI:'), 'desk: the open text never prints the NÓI: line (it is the bold line above)', JSON.stringify(m1[0] && m1[0].text.slice(-80)));
      // a subtitle of the same sentence is not shown while the bubble carries it; another sentence is
      await page.evaluate(() => window.__onSay({ sayId: 's-1', text: window.__say3, show: window.__say3, voice: false }));
      await page.waitForTimeout(200);
      const sub1 = await page.evaluate(() => { const e = document.getElementById('say-line'); return { hidden: e.hidden, text: e.textContent }; });
      ok(sub1.hidden, 'desk: a subtitle with the sentence a visible bubble already carries is not shown', JSON.stringify(sub1));
      await page.evaluate(() => window.__onSay({ sayId: 's-2', text: 'Một câu khác hẳn.', show: 'Một câu khác hẳn.', voice: false }));
      await page.waitForTimeout(200);
      ok(await page.evaluate(() => !document.getElementById('say-line').hidden), 'desk: a subtitle with another sentence still shows');
      // the subtitle came first, the bubble after: the bubble takes the sentence, the subtitle goes
      await page.evaluate(() => { window.__deskItems.push({ key: 'fb-4', kind: 'reply', task_id: 'T-31', task_title: 'Zumi app alpha.15', say: 'Một câu khác hẳn.', text: 'Chốt: khác.\nNÓI: Một câu khác hẳn.', at: new Date().toISOString() }); window.__deskFire(); });
      await page.waitForTimeout(400);
      ok(await page.evaluate(() => document.getElementById('say-line').hidden), 'desk: a bubble arriving with the subtitle\'s sentence hides the subtitle');
      // the room keeps at least 45% of the window; the card and the input stay on screen; the bubble area scrolls inside
      await page.evaluate(() => { window.__deskItems = window.__deskItems.filter((i) => i.key !== 'fb-4'); window.__deskFire(); });
      await page.waitForTimeout(400);
      if ((await shown())[0] && (await shown())[0].text === null) await page.click('.desk-bubble [data-act="more"]');
      await page.click('.desk-bubble [data-act="askback"]');
      await page.waitForTimeout(300);
      const lay = await page.evaluate(() => {
        const r = (id) => { const e = typeof id === 'string' ? document.getElementById(id) : id; return e ? e.getBoundingClientRect() : null; };
        const stage = r('stage'), card = r('card-strip'), msg = r('msg');
        return { h: innerHeight, stage: stage.height, cardIn: card.top >= 0 && card.bottom <= innerHeight, msgIn: msg.bottom <= innerHeight, cardShown: !document.getElementById('card-strip').hidden };
      });
      ok(lay.cardShown && lay.stage >= 0.45 * lay.h - 2, 'desk cap: with an open bubble, the chip and a card, the stage keeps >= 45% of the window', JSON.stringify(lay));
      ok(lay.cardIn && lay.msgIn, 'desk cap: the decision card and the input stay on screen', JSON.stringify(lay));
      await page.click('#desk-reply-chip [data-act="cancel-askback"]');
      await page.click('.desk-bubble [data-act="close"]');
      const m2 = await shown();
      ok(m2.length === 1 && m2[0].key === 'fb-2' && m2[0].extra === '+1', 'desk cap: closing the newest shows the next one, "+1"', JSON.stringify(m2));
      ok(bad.length === 0, 'desk cap page: no console error or failed request', bad.slice(0, 3).join(' | '));
      await page.close();
    }
    {
      const { page, bad } = await pageFor(browser, server, { fixture: DESK_FIXTURE, pre: "window.__lang = 'vi'; try { localStorage.setItem('zumi.uiLang', 'vi'); } catch {}" });
      await page.waitForSelector('#card-strip:not([hidden])', { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(300);
      const s = await stripState(page);
      const acts = await page.evaluate(() => [...document.querySelectorAll('.desk-bubble button')].map((b) => b.textContent));
      ok(s && s.options.map((o) => o.label).join() === 'Duyệt,Chưa đạt' && acts.includes('Hỏi lại') && acts.includes('Mở trên bảng'), 'desk, Vietnamese: Duyệt / Chưa đạt, "Hỏi lại", "Mở trên bảng"', JSON.stringify([s && s.options, acts]));
      if (shotsDir) await page.screenshot({ path: path.join(shotsDir, 'desk-bubble-card-dark-vi-1296.png') });
      // a note already shown before the switch: the fixture's locked board refuses the tap
      await page.click('.card-options button[data-option="approve"]');
      await page.waitForTimeout(400);
      const sv = await stripState(page);
      // T-31-A16-INT (seen on the built app): the language switch repaints the open card's own chrome, not only the static buttons
      const sw = await page.evaluate(() => { const b = document.querySelector('#lang-switch button[data-lang="en"]'); if (!b) return false; b.click(); return true; });
      await page.waitForTimeout(400);
      const se = await stripState(page);
      ok(sw && se && /board/i.test(se.label) && se.options.map((o) => o.label).join() === 'Approve,Not yet', 'desk: switching the UI to English repaints the open card: "Board decision", Approve / Not yet', JSON.stringify([sw, se && se.label, se && se.options]));
      const deskLabels = await page.evaluate(() => [...document.querySelectorAll('.desk-bubble .desk-label')].map((e) => e.textContent));
      ok(sv && /khoá|khóa/i.test(sv.note) && se && /locked/i.test(se.note) && deskLabels.length > 0 && deskLabels.every((x) => x === 'Front desk'),
        'desk: the switch also repaints a card note already shown and the bubble label ("Front desk")', JSON.stringify([sv && sv.note, se && se.note, deskLabels]));
      ok(bad.length === 0, 'desk vi page: no console error', bad.slice(0, 3).join(' | '));
      await page.close();
    }
    // --- a host without zumi.cards shows nothing ---
    {
      const { page, bad } = await pageFor(browser, server, { fixture: '' });
      await page.waitForTimeout(500);
      ok(await page.evaluate(() => !document.getElementById('card-strip') && !document.querySelector('.tab-count') && !document.getElementById('desk-bubbles')), 'no cards or desk API (Electron): no strip, no count, no desk bubbles');
      ok(bad.length === 0, 'no-API page: no console error', bad.slice(0, 3).join(' | '));
      await page.close();
    }
    // --- the Vietnamese words and the light theme (Fable pass shots) ---
    {
      const { page, bad } = await pageFor(browser, server, { pre: "window.__lang = 'vi'; try { localStorage.setItem('zumi.uiLang', 'vi'); } catch {}" });
      await page.waitForSelector('#card-strip:not([hidden])', { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(300);
      const s = await stripState(page);
      ok(s && /cần bạn/i.test(s.label) && s.options[1].tag === 'Gợi ý' && s.acts.length === 3, 'Vietnamese: "Cần bạn", the tag "Gợi ý"', JSON.stringify(s && [s.label, s.options[1] && s.options[1].tag]));
      if (shotsDir) await page.screenshot({ path: path.join(shotsDir, 'card-strip-ask-dark-vi-1296.png') });
      ok(bad.length === 0, 'vi page: no console error', bad.slice(0, 3).join(' | '));
      await page.close();
    }
    if (shotsDir) {
      for (const lang of ['en', 'vi']) {
        const { page } = await pageFor(browser, server, { pre: `window.__lang = '${lang}'; try { localStorage.setItem('zumi.theme', 'white'); } catch {}` });
        await page.waitForSelector('#card-strip:not([hidden])', { timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(shotsDir, `card-strip-ask-light-${lang}-1296.png`) });
        if (lang === 'en') {
          await page.click('.card-acts [data-act="later"]');
          await page.screenshot({ path: path.join(shotsDir, 'card-strip-later-light-en-1296.png') });
        }
        await page.close();
      }
      const narrow = await pageFor(browser, server, { viewport: { width: 900, height: 600 } });
      await narrow.page.waitForSelector('#card-strip:not([hidden])', { timeout: 5000 }).catch(() => {});
      await narrow.page.screenshot({ path: path.join(shotsDir, 'card-strip-ask-dark-en-900.png') });
      await narrow.page.close();
    }
  } finally { await browser.close(); server.close(); }
}

try {
  if (!fs.existsSync(path.join(PW, 'package.json')) || !fs.existsSync(EXE)) { console.error(`ENV: need playwright at ${PW} and Chromium at ${EXE}`); process.exit(2); }
  makeScratch();
  console.log(`build: ${execFileSync(process.execPath, [path.join(SCRATCH, 'scripts', 'build-renderer.mjs')], { cwd: SCRATCH, env: { ...process.env, ZUMI_NEXT_UI: '1' }, encoding: 'utf8' }).trim()}`);
  await chromiumPart(path.join(SCRATCH, 'build', 'renderer'));
} catch (e) {
  fail++; console.log(`FAIL check crashed: ${(e && e.stack) || e}`);
} finally {
  if (!keep) fs.rmSync(SCRATCH, { recursive: true, force: true });
}
console.log(`\ncheck:cards-ui ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
