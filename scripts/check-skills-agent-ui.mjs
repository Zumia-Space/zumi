#!/usr/bin/env node
// check:skills-agent-ui (W-42 phase 5, FABLE-SKILLS-IN-APP-PLAN section 6): the Skills tab's Agent view in real Chromium (Playwright) on a
// SCRATCH build of the renderer, with a stub of the host bridge whose zumi.agentSkills answers what src/main/agent-skills.mjs answers: the read
// results are made in Node by the REAL host module over the phase 1 / phase 4 fixtures (a fake reader, live board and bridge fetch), not typed
// by hand. Fails when: a public build draws the switch; the owner build has no switch; the task order, chips or empty/offline lines are wrong;
// markup in a title runs; "Làm lại với skill…" does not open the sheet with the planned-unused skill ticked and the quarantined one off; a
// double click on "Gửi ghi chú" sends more than one redo; the sent line does not show; there is a console error.
//   node scripts/check-skills-agent-ui.mjs [--keep] [--shots <dir>] [--inventory <skills.json>] [--lang en|vi]
//   --shots: light and dark shots of full, empty, offline, long list and the redo sheet (each 1296x839, under 1600 px) for the Fable pass.
//   --inventory: a published inventory document (e.g. the real skills-pull output) for the full and long-list shots; default the phase 1 sample.
// Playwright: $ZUMI_PLAYWRIGHT_DIR; Chromium: $ZUMI_CHROMIUM (the defaults of check-brain.mjs). The scratch folder is under scratchRoot (D:).
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ownerPath } from './lib/owner-paths.mjs';
import { createAgentSkills } from '../src/main/agent-skills.mjs';
import { boardState, emptyBoardState, longBoardState, inventorySample, longInventory } from './fixtures/skills-agent/board.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PW = process.env.ZUMI_PLAYWRIGHT_DIR || ownerPath('playwrightDir', 'node_modules/playwright');
const EXE = process.env.ZUMI_CHROMIUM || ownerPath('chromiumExe', 'local/chrome.exe');
const args = process.argv.slice(2);
const arg = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : null);
const keep = args.includes('--keep');
const shotsDir = arg('--shots') ? path.resolve(arg('--shots')) : null;
const inventoryFile = arg('--inventory');
const shotLang = arg('--lang') || 'en';
const SCRATCH = `${ownerPath('scratchRoot', os.tmpdir())}/skills-agent-ui-${process.pid}`;
let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${detail}`); } };

// ---------- the read results, made by the real host module ----------
async function hostRead({ state, inv, status = { configured: true, locked: false, mode: 'live' }, invStatus = 200, boardReason = null }) {
  const host = createAgentSkills({
    ownerBuild: true,
    boardReader: { getState: async () => (boardReason ? { ok: false, reason: boardReason } : { ok: true, state }) },
    liveBoard: { status: () => status, bridgePort: async () => 45123, bridgeHeaders: async () => ({}) },
    fetchImpl: async () => { const text = invStatus === 200 ? JSON.stringify(inv) : 'not found'; return { status: invStatus, headers: { get: () => String(Buffer.byteLength(text)) }, text: async () => text }; },
    relay: async () => ({ status: 200, text: '{"ok":true}' }),
  });
  return host.read();
}
const NO_FILE = { schema: 1, generated_at: null, machines: [], skills: [], types: [], reason: 'no_skills_file' };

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

// window.zumi as the host answers it. window.__agentRead is the read answer; window.__redoCalls records every redo; window.__redoOutcome is
// what the next redo answers (after 150 ms, so a double click lands while the first is on its way).
function stubScript({ owner, agent }) {
  const info = { version: '0.0.0-check', packaged: true, disabledViews: [], ownerAdmin: owner, boardPartition: 'persist:check', demo: false, selftest: false };
  return `(() => {
    const deep = () => new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : deep()), apply: () => Promise.resolve(deep()) });
    const withFallback = (o) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : (k === 'then' || k === 'memory' || k === 'stt' || k === 'cards' || k === 'desk' || k === 'agentSkills' ? undefined : deep())) });
    window.__redoCalls = []; window.__readCalls = 0; window.__redoOutcome = { ok: true };
    const agentSkills = {
      read: async () => { window.__readCalls++; return JSON.parse(JSON.stringify(window.__agentRead)); },
      redo: async (input) => { window.__redoCalls.push(JSON.parse(JSON.stringify(input))); await new Promise((r) => setTimeout(r, 150)); return window.__redoOutcome; },
    };
    window.zumi = withFallback({ info: async () => (${JSON.stringify(info)}), listModels: async () => ({ models: [], selected: null }), listClips: async () => [],
      rooms: withFallback({ list: async () => ({ rooms: [], geometry: null }) }), scenes: withFallback({ list: async () => ({ rooms: [], geometry: null, selected: null }) }),
      chairs: withFallback({ list: async () => ({ chairs: [], selected: null }) }), wardrobe: withFallback({ canUndo: async () => false }), ui: withFallback({ getLang: async () => window.__lang || 'en', setLang: async () => {} }),
      board: withFallback({ state: async () => ({ ok: false, reason: 'unconfigured' }), status: async () => ({ configured: false, mode: 'local' }) }),
      talk: withFallback({}), ${agent ? 'agentSkills,' : ''} });
    HTMLElement.prototype.loadURL = function () { return Promise.resolve(); };
  })();`;
}

async function pageFor(browser, server, { read, owner = true, agent = true, lang = 'en', theme = null, viewport = { width: 1296, height: 839 } }) {
  const page = await browser.newPage({ viewport });
  const bad = [];
  page.on('pageerror', (e) => bad.push(`pageerror: ${String(e.message).split('\n')[0]}`));
  page.on('console', (m) => { if (m.type() === 'error') bad.push(`console: ${m.text().split('\n')[0]}`); });
  page.on('response', (r) => { if (r.status() >= 400) bad.push(`http ${r.status()}: ${r.url()}`); });
  await page.addInitScript(`window.__lang = ${JSON.stringify(lang)}; window.__agentRead = ${JSON.stringify(read)}; try { localStorage.setItem('zumi.uiLang', ${JSON.stringify(lang)}); ${theme ? `localStorage.setItem('zumi.theme', ${JSON.stringify(theme)});` : ''} } catch {}`);
  await page.addInitScript(stubScript({ owner, agent }));
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.getElementById('app-version') && document.getElementById('app-version').textContent.startsWith('v0.0.0'), null, { timeout: 20000 });
  await page.click('.tab[data-next="skills"]');
  await page.waitForSelector('#next-skills-head:not([hidden])', { timeout: 5000 });
  return { page, bad };
}
async function openAgent(page) {
  await page.click('.sk-ag-switch button[data-mode="agent"]');
  await page.waitForSelector('#next-skills-head .sk-ag-tasks, #next-skills-head .sk-ag-warn', { timeout: 5000 });
  await page.waitForTimeout(250);
}
const view = (page) => page.evaluate(() => {
  const head = document.getElementById('next-skills-head'), tree = document.getElementById('next-skills-tree');
  const rows = [...head.querySelectorAll('.sk-ag-row')];
  return {
    switchShown: Boolean(document.querySelector('.sk-ag-switch')),
    codes: rows.map((r) => r.querySelector('.sk-ag-code').textContent),
    chips: Object.fromEntries(rows.map((r) => [r.querySelector('.sk-ag-code').textContent, [...r.querySelectorAll('.sk-ag-chips .sk-chip')].map((c) => `${c.textContent}:${c.classList.contains('sk-ag-used') ? 'used' : c.classList.contains('q') ? 'planned' : 'dim'}`)])),
    redoMarks: rows.filter((r) => r.querySelector('.sk-ag-redomark')).map((r) => r.querySelector('.sk-ag-code').textContent),
    warnHead: (head.querySelector('.sk-ag-warn') || {}).textContent || '', warnTree: (tree.querySelector('.sk-ag-warn') || {}).textContent || '',
    headMeta: (head.querySelector('.head .meta') || {}).textContent || '', treeText: tree.innerText,
    groups: [...tree.querySelectorAll('.sk-ag-glabel')].map((g) => g.textContent),
    machines: [...tree.querySelectorAll('.sk-ag-mach b')].map((b) => b.textContent),
    skills: tree.querySelectorAll('.sk-ag-skill').length, imgs: head.querySelectorAll('.sk-ag-title img, .sk-ag-title b').length,
    headScrolls: head.scrollHeight > head.clientHeight + 2, treeScrolls: tree.scrollHeight > tree.clientHeight + 2,
  };
});
const sheetState = (page) => page.evaluate(() => {
  const d = document.querySelector('dialog.sk-ag-sheet');
  if (!d) return null;
  const boxes = [...d.querySelectorAll('input[type=checkbox]')];
  return { open: d.open, checked: boxes.filter((b) => b.checked).map((b) => b.value), disabled: boxes.filter((b) => b.disabled).map((b) => b.value),
    used: [...d.querySelectorAll('.sk-ag-pick')].filter((l) => /used|đã dùng/.test(l.textContent)).map((l) => l.querySelector('input').value),
    status: d.querySelector('.sk-ag-status').textContent, sendDisabled: d.querySelector('.sk-ag-foot .primary').disabled, modal: d.matches(':modal') };
});

async function chromiumPart(buildDir, reads, shotReads) {
  const { chromium } = createRequire(import.meta.url)(PW);
  const browser = await chromium.launch({ executablePath: EXE, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], timeout: 60000 });
  const server = await serve(buildDir);
  const shot = async (page, name) => { if (shotsDir) { fs.mkdirSync(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, name) }); } };
  try {
    // --- a public build: the tab exactly as before, no switch, no read ---
    {
      const { page, bad } = await pageFor(browser, server, { read: reads.full, owner: false });
      const v = await view(page);
      ok(!v.switchShown && (await page.evaluate(() => window.__readCalls)) === 0, 'public build: no Zumi / Agent switch and no read');
      ok(bad.length === 0, 'public build: no console error', bad.slice(0, 3).join(' | '));
      await page.close();
    }
    // --- an owner build whose host has no op (Electron): no switch ---
    {
      const { page } = await pageFor(browser, server, { read: reads.full, agent: false });
      ok(!(await view(page)).switchShown, 'owner build without zumi.agentSkills: no switch (no dead control)');
      await page.close();
    }
    // --- the owner build: full ---
    {
      const { page, bad } = await pageFor(browser, server, { read: reads.full });
      ok((await view(page)).switchShown, 'owner build: the switch is drawn on the Zumi view');
      await openAgent(page);
      const v = await view(page);
      ok(v.codes.join() === 'C-54,W-42,T-31,H-04,V-03', 'full: rows in plan order (redo pending, unused planned, doing, rest); closed hidden', JSON.stringify(v.codes));
      ok(JSON.stringify(v.chips['W-42']) === JSON.stringify(['tdd:used', 'codebase-design:used', 'to-spec:planned']), 'full: W-42 chips used solid, to-spec planned (amber)', JSON.stringify(v.chips['W-42']));
      ok(v.chips['H-04'].length === 1 && v.chips['H-04'][0].endsWith(':dim') && v.chips['V-03'][0].endsWith(':dim'), 'full: none fit and not reported show as muted chips', JSON.stringify([v.chips['H-04'], v.chips['V-03']]));
      ok(v.redoMarks.join() === 'C-54', 'full: the redo marker shows on C-54 only', JSON.stringify(v.redoMarks));
      ok(v.machines.length === 3 && v.groups.length >= 3 && v.skills >= 6, 'full: the library lists machines, task-type groups and skills', JSON.stringify([v.machines, v.groups.length, v.skills]));
      ok(v.imgs === 0 && await page.evaluate(() => window.__xss === undefined), 'full: a title holding markup shows as text, no element made, no script run');
      await page.click('.sk-ag-row:nth-child(2) .sk-ag-toggle');
      const rep = await page.evaluate(() => [...document.querySelectorAll('.sk-ag-reports .sk-ag-first')].map((e) => e.textContent));
      ok(rep[0] === 'Chốt: phase 4 xong trên bảng thử.', 'full: a row opens to its reports (first line)', JSON.stringify(rep));
      await page.fill('.sk-ag-search', 'loi');
      await page.waitForTimeout(100);
      const sv = await view(page);
      ok(sv.skills >= 1 && sv.skills < v.skills && (await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('sk-ag-search'))), 'search: filters the library and keeps the focus in the box', JSON.stringify(sv.skills));
      await page.fill('.sk-ag-search', '');
      // the redo sheet
      await page.click('.sk-ag-row:nth-child(2) .sk-ag-redo');
      await page.waitForSelector('dialog.sk-ag-sheet[open]', { timeout: 3000 });
      const s0 = await sheetState(page);
      ok(s0 && s0.modal && s0.checked.join() === 'to-spec' && s0.used.includes('tdd') && !s0.sendDisabled, 'sheet: modal, planned-not-used pre-ticked, used tagged', JSON.stringify(s0));
      ok(s0 && s0.disabled.includes('web-unblock'), 'sheet: the quarantined skill is disabled', JSON.stringify(s0 && s0.disabled));
      await page.fill('.sk-ag-noteinput', 'phần đặc tả');
      await page.dblclick('.sk-ag-foot .primary');
      await page.waitForTimeout(500);
      const calls = await page.evaluate(() => window.__redoCalls);
      ok(calls.length === 1 && calls[0].task_id === 'W-42' && calls[0].names.join() === 'to-spec' && calls[0].note === 'phần đặc tả' && /^[a-z0-9-]{8,40}$/.test(calls[0].draft_id), 'sheet: a double click on Gửi ghi chú is ONE redo with the task, the picks, the note and a draft id', JSON.stringify(calls));
      const s1 = await sheetState(page);
      ok(s1 && /CoS/.test(s1.status) && s1.sendDisabled, 'sheet: after the send the line says the note went to CoS; Send stays off', JSON.stringify(s1 && s1.status));
      ok((await page.evaluate(() => window.__readCalls)) >= 2, 'sheet: a good send re-reads the board (the row shows the marker)');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      const left = await page.evaluate(() => [...document.querySelectorAll('dialog.sk-ag-sheet')].map((d) => ({ open: d.open, active: document.activeElement && document.activeElement.className })));
      ok(left.length === 0, 'sheet: Escape closes and removes it', JSON.stringify(left));
      // a refused send keeps the sheet and says why in plain words
      await page.evaluate(() => { window.__redoOutcome = { ok: false, reason: 'locked' }; });
      await page.click('.sk-ag-row:nth-child(2) .sk-ag-redo');
      await page.waitForSelector('dialog.sk-ag-sheet[open]');
      await page.click('.sk-ag-foot .primary');
      await page.waitForTimeout(400);
      const s2 = await sheetState(page);
      ok(s2 && s2.open && /lock/i.test(s2.status) && !s2.sendDisabled, 'sheet: locked -> stays open with a plain reason, Send again possible', JSON.stringify(s2 && s2.status));
      await page.keyboard.press('Escape');
      await page.click('.sk-ag-switch button[data-mode="zumi"]');
      ok(await page.evaluate(() => Boolean(document.querySelector('#next-skills-tree .sk-tree'))), 'switch back: the Zumi XP tree is shown again');
      ok(bad.length === 0, 'full page: no console error or failed request', bad.slice(0, 3).join(' | '));
      await page.close();
    }
    // --- empty, offline, long ---
    {
      const { page, bad } = await pageFor(browser, server, { read: reads.empty });
      await openAgent(page);
      const v = await view(page);
      ok(v.codes.join() === 'A-01' && v.chips['A-01'][0].endsWith(':dim') && /published/i.test(v.warnTree), 'empty: a task with no report reads "not reported"; the library says no list is published yet', JSON.stringify([v.chips, v.warnTree]));
      ok(bad.length === 0, 'empty page: no console error', bad.slice(0, 3).join(' | '));
      await page.close();
    }
    {
      const { page, bad } = await pageFor(browser, server, { read: reads.offline });
      await openAgent(page);
      const v = await view(page);
      ok(v.codes.length === 5 && /not live|local/i.test(v.warnTree) && v.skills === 0, 'offline: the task card still works; the library says why it cannot be read', JSON.stringify([v.codes.length, v.warnTree]));
      ok(bad.length === 0, 'offline page: no console error', bad.slice(0, 3).join(' | '));
      await page.close();
    }
    // Fable A15 MF-5: a board with no skills route yet (404) is a feature not live, not an error; a locked board says no "still works", no "0 open"
    {
      const { page, bad } = await pageFor(browser, server, { read: reads.noRoute });
      await openAgent(page);
      const v = await view(page);
      ok(v.codes.length === 5 && v.warnTree === '' && /not on this board yet/i.test(v.treeText), 'no skills route (404): no warning line; a muted "Skill library: not on this board yet."', JSON.stringify([v.codes.length, v.warnTree, v.treeText]));
      ok(bad.length === 0, 'no-route page: no console error', bad.slice(0, 3).join(' | '));
      await page.close();
    }
    {
      const { page, bad } = await pageFor(browser, server, { read: reads.locked });
      await openAgent(page);
      const v = await view(page);
      ok(/locked/i.test(v.warnHead) && /locked/i.test(v.warnTree) && !/still works/i.test(v.treeText), 'locked: both cards say the board is locked; the library does not say the task card still works', JSON.stringify([v.warnHead, v.treeText]));
      ok(v.headMeta.trim() === '-', 'locked: the task count reads "-", not "0 open"', JSON.stringify(v.headMeta));
      ok(bad.length === 0, 'locked page: no console error', bad.slice(0, 3).join(' | '));
      await page.close();
    }
    {
      const { page, bad } = await pageFor(browser, server, { read: reads.long });
      await openAgent(page);
      const v = await view(page);
      ok(v.codes.length >= 60 && v.headScrolls && v.treeScrolls, 'long list: every row is there and both cards scroll inside the stage', JSON.stringify([v.codes.length, v.headScrolls, v.treeScrolls]));
      ok(bad.length === 0, 'long page: no console error', bad.slice(0, 3).join(' | '));
      await page.close();
    }
    if (shotsDir) {
      for (const [theme, label] of [[null, 'dark'], ['white', 'light']]) {
        for (const name of ['full', 'empty', 'offline', 'long']) {
          const { page } = await pageFor(browser, server, { read: shotReads[name], theme, lang: shotLang });
          await openAgent(page);
          if (name === 'full') await page.click('.sk-ag-row:nth-child(2) .sk-ag-toggle');
          await shot(page, `agent-${name}-${label}-${shotLang}-1296.png`);
          if (name === 'full') {
            await page.click('.sk-ag-row:nth-child(2) .sk-ag-redo');
            await page.waitForSelector('dialog.sk-ag-sheet[open]');
            await page.fill('.sk-ag-noteinput', 'phần đặc tả');
            await shot(page, `agent-sheet-${label}-${shotLang}-1296.png`);
          }
          await page.close();
        }
      }
      // the owner reads Vietnamese: the full view and the sheet in vi, dark
      const vi = await pageFor(browser, server, { read: shotReads.full, lang: 'vi' });
      await openAgent(vi.page);
      await shot(vi.page, 'agent-full-dark-vi-1296.png');
      await vi.page.click('.sk-ag-row:nth-child(2) .sk-ag-redo');
      await vi.page.waitForSelector('dialog.sk-ag-sheet[open]');
      await shot(vi.page, 'agent-sheet-dark-vi-1296.png');
      await vi.page.close();
      const narrow = await pageFor(browser, server, { read: shotReads.full, viewport: { width: 916, height: 639 } });
      await openAgent(narrow.page);
      await shot(narrow.page, `agent-full-dark-${shotLang}-916.png`);
      await narrow.page.close();
    }
  } finally { await browser.close(); server.close(); }
}

try {
  if (!fs.existsSync(path.join(PW, 'package.json')) || !fs.existsSync(EXE)) { console.error(`ENV: need playwright at ${PW} and Chromium at ${EXE}`); process.exit(2); }
  // The asserts always run on the phase 1 sample; the shots use --inventory when given (the real published list), else the sample too.
  const readsFor = async (inv, longInv) => {
    const full = boardState();
    full.tasks.find((t) => t.id === 'V-03').title = 'Studio queue <img src=x onerror="window.__xss=1"> <b>bold</b>';
    return {
      full: await hostRead({ state: full, inv }),
      empty: await hostRead({ state: emptyBoardState(), inv: NO_FILE }),
      offline: await hostRead({ state: boardState(), inv, status: { configured: true, locked: false, mode: 'local' } }),
      long: await hostRead({ state: longBoardState(60), inv: longInv }),
      noRoute: await hostRead({ state: boardState(), inv, invStatus: 404 }),
      locked: await hostRead({ state: boardState(), inv, status: { configured: true, locked: true, mode: 'live' }, boardReason: 'locked' }),
    };
  };
  const reads = await readsFor(inventorySample(), longInventory());
  const real = inventoryFile ? JSON.parse(fs.readFileSync(inventoryFile, 'utf8')) : null;
  const shotReads = real ? await readsFor(real, real) : reads;
  makeScratch();
  console.log(`build: ${execFileSync(process.execPath, [path.join(SCRATCH, 'scripts', 'build-renderer.mjs')], { cwd: SCRATCH, env: { ...process.env, ZUMI_NEXT_UI: '1' }, encoding: 'utf8' }).trim()}`);
  await chromiumPart(path.join(SCRATCH, 'build', 'renderer'), reads, shotReads);
} catch (e) {
  fail++; console.log(`FAIL check crashed: ${(e && e.stack) || e}`);
} finally {
  if (!keep) fs.rmSync(SCRATCH, { recursive: true, force: true });
}
console.log(`\ncheck:skills-agent-ui ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
