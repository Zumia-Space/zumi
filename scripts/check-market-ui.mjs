#!/usr/bin/env node
// check:market-ui (T-31 Marketplace, store layout 05-11). The owner QCs inside the app, so every visible control must work or be labelled.
// Chromium (Playwright), the built renderer, the REAL market host behind a stub bridge (real zip, real sha256, real validator, files on disk,
// fake server). Buttons are clicked with the mouse and their effect read from disk or from the stage's own pickers. No network, no key,
// no paid call. Not the Tauri window. The shipped catalog and the real Kokoro pack are check:market-e2e.
//   node scripts/check-market-ui.mjs [--shots <dir>]
import fs from 'node:fs';
import http from 'node:http';
import zlib from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ownerPath } from './lib/owner-paths.mjs';
import { packZip, sha256 } from './lib/zip-write.mjs';
import { createMarketHost } from '../tauri/sidecar/market-host.mjs';
import { readSettings, saveSettings } from '../tauri/sidecar/adapters.mjs';
import { TABLES } from '../src/renderer/i18n.js';
import { MARKET_STUB as STUB } from './lib/market-stub.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(ROOT, 'package.json'));
const args = process.argv.slice(2);
const shotsDir = args.includes('--shots') ? path.resolve(args[args.indexOf('--shots') + 1]) : null;
if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });
let pass = 0, fail = 0;
const ok = (c, name, detail = '') => { if (c) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name}  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); } };
const EN = TABLES.en;

// ---------- text: all three languages, every key the page can ask for ----------
const keys = Object.keys(EN).filter((k) => k.startsWith('market.'));
ok(keys.length > 60, 'the page has its own text keys', String(keys.length));
for (const loc of ['vi', 'zh']) {
  const miss = keys.filter((k) => !TABLES[loc][k]);
  ok(!miss.length, `${loc} has every market key`, miss.join());
}
const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'market.js'), 'utf8');
ok(!/innerHTML/.test(src), 'market.js never uses innerHTML');
for (const code of ['download_failed', 'offline', 'not_published', 'sha_mismatch', 'invalid_pack', 'model_failed', 'restart_needed', 'not_packaged', 'busy', 'bundled', 'not_installed', 'unknown_item', 'install_failed']) ok(EN[`market.err.${code}`], `error ${code} has a plain sentence`);
for (const n of ['runs-code', 'model-download', 'data-only', 'os-speech']) ok(EN[`market.need.${n}`], `permission ${n} has words`);
ok(EN['market.room.descStore'] && !/this PC/i.test(EN['market.room.descStore']), 'a store room that is not here has its own line, not "on this PC"');

// ---------- the page ----------
execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-renderer.mjs')], { cwd: ROOT, stdio: 'ignore', timeout: 300000 });
const { chromium } = req(process.env.ZUMI_PLAYWRIGHT_DIR || ownerPath('playwrightDir', 'node_modules/playwright'));
const EXE = process.env.ZUMI_CHROMIUM || ownerPath('chromiumExe', 'local/chrome.exe');
const BUILD = path.join(ROOT, 'build', 'renderer');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer((q, s) => {
  const p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  const file = p === '/tokens.css' ? path.join(ROOT, 'vendor', 'laneboard', 'public', 'tokens.css') : path.join(BUILD, p === '/' ? 'index.html' : p);
  if (!path.resolve(file).startsWith(path.resolve(ROOT))) { s.writeHead(403); return s.end(); }
  fs.readFile(file, (e, buf) => { if (e) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(buf); });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));


const RUNTIME = {
  'LICENSE.txt': 'Apache-2.0',
  'voice-modules/node_modules/kokoro-js/dist/kokoro.js': '//k',
  'voice-modules/node_modules/@huggingface/transformers/dist/transformers.node.mjs': '//t',
  'voice-modules/node_modules/@huggingface/transformers/node_modules/onnxruntime-node/bin/napi-v3/win32/x64/onnxruntime_binding.node': 'b',
};
const manifest = { format: 'zumi-pack/1', id: 'voice.kokoro-82m', kind: 'voice', version: '1.2.1', name: { en: 'Kokoro' }, author: { name: 'hexgrad' }, licence: { spdx: 'Apache-2.0', file: 'LICENSE.txt' }, platforms: ['win-x64'], voice: { engine: 'kokoro', langs: ['en'] } };
const goodZip = packZip(manifest, RUNTIME);
const newerZip = packZip({ ...manifest, version: '1.3.0' }, RUNTIME);
const item = (zip, over = {}) => ({ id: 'voice.kokoro-82m', kind: 'voice', version: '1.2.1', recommended: true, licence: 'Apache-2.0', author: 'hexgrad', langs: ['en'], platforms: ['win-x64'], bytes: 87194313, modelBytes: 156 * 1024 * 1024, needs: ['runs-code', 'model-download'], download: { url: 'https://github.com/x/packs/k.zip', sha256: sha256(zip), bytes: zip.length }, ...over });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zumi-market-ui-'));
let run = 0;
const browser = await chromium.launch({ executablePath: EXE, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], timeout: 60000 });

/** fetchImpl: 'ok' serves the bytes, a number answers that status, 'offline' throws the way fetch does with no network. */
// decorate: changes market.list's answer on its way to the page (T-31-mkt-previews: the host's preview data URIs are check:market-store-host).
async function open({ w = 1366, h = 768, lang = 'en', bundled = false, modelPresent = bundled, serverBytes = goodZip, net = 'ok', catalog = [item(goodZip)], dataDir: given = null, boardTab = false, decorate = null, over = null, init = null, before = null } = {}) {
  const dataDir = given || path.join(tmp, `d${++run}`); fs.mkdirSync(dataDir, { recursive: true });
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const errors = []; page.on('pageerror', (e) => errors.push(String(e.message).split('\n')[0]));
  let modelHere = modelPresent;
  const gate = { hold: null, net, serverBytes };
  const host = createMarketHost({
    dataDir, catalog, bundled: (id) => bundled && id === 'voice.kokoro-82m',
    fetchImpl: async (u, init) => {
      if (gate.hold) await gate.hold;
      if (gate.net === 'offline') throw new TypeError('fetch failed');
      const status = gate.net === 'ok' ? 200 : gate.net;
      if (init && init.method === 'HEAD') return { ok: status === 200, status, headers: new Headers() };
      return { ok: status === 200, status, headers: new Headers(), body: new Blob([gate.serverBytes]).stream() };
    },
    emit: (c, p) => { page.evaluate((x) => window.__marketProgress(x), p).catch(() => {}); return true; },
    model: { present: () => modelHere, download: async (cb) => { cb({ loaded: 5, total: 10 }); modelHere = true; return true; }, stop() {}, remove() { modelHere = false; } },
  });
  // boardTab: the handlers the Tauri sidecar answers with (main.mjs: the Laneboard card around the market host, 0.3.5-alpha.9.10).
  const handlers = boardTab ? (await import('../tauri/sidecar/board-tab.mjs')).withBoardTab(host.handlers, { dataDir, settings: () => readSettings(dataDir), saveSettings: (p) => saveSettings(dataDir, p) }) : host.handlers;
  const hs = over ? over(handlers) : handlers; // section 12: a stand-in for the room installs
  await page.exposeFunction('__market', async (name, id) => { const r = await hs[`market.${name}`](id); return name === 'list' && decorate ? decorate(r) : r; });
  await page.addInitScript(`window.__uiLang = ${JSON.stringify(lang)};`);
  await page.addInitScript(STUB);
  if (init) await page.addInitScript(init);
  if (before) await before(page); // section 12: routes the page needs before it boots
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('#market-cats .stab'), null, { timeout: 30000 });
  // The stage fills its room picker only with the 3D room on, and there is none in this harness: fill it the way paintScenePicker does. The app's own change listener stays.
  await page.evaluate(() => {
    const s = document.getElementById('scene-select'); s.replaceChildren();
    for (const [v, l] of [['current', 'Current room'], ['cozy-study', 'Cozy study'], ['zen-garden', 'Zen garden room']]) { const o = document.createElement('option'); o.value = v; o.textContent = l; s.appendChild(o); }
    s.value = 'current'; document.getElementById('scene-picker').hidden = false;
  });
  await page.locator('.tab[data-tab="market"]').click();
  await page.waitForTimeout(200);
  return { page, dataDir, errors, gate, host };
}
const card = (page, id) => page.locator(`.market-card[data-id="${id}"]`);
const detail = (page) => page.locator('#market-detail');
const shot = async (page, name) => { if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `${name}.png`) }); };
const installed = (page, id) => page.waitForFunction((i) => { const c = document.querySelector(`.market-card[data-id="${i}"]`); return c && c.dataset.state === 'installed'; }, id, { timeout: 15000 });

// ---------- 1. the store: rail, chips, grid of cards ----------
{
  const { page, errors } = await open();
  const rail = await page.$$eval('#sidebar .tab', (els) => els.filter((e) => !e.hidden).map((e) => e.dataset.tab || e.dataset.next));
  const iBoard = rail.indexOf('board'), iMarket = rail.indexOf('market'), iSettings = rail.indexOf('settings');
  ok(iMarket > iBoard && iMarket < iSettings, 'the tab sits between Board and Settings', rail.join());
  ok(await page.locator('#tab-market').evaluate((e) => e.classList.contains('active') && getComputedStyle(e).display !== 'none'), 'clicking the tab opens the panel');
  const cats = await page.$$eval('#market-cats .stab', (els) => els.map((e) => e.dataset.cat));
  ok(cats.join() === 'all,voice,room,model,installed', 'one chip per kind that has items, plus All and Installed; no empty Coming soon kinds', cats.join());
  ok(await page.locator('.market-soon').count() === 0, 'no Coming soon cards');
  const grid = await page.locator('#market-list').evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length);
  ok(grid >= 2, 'the list is a grid of cards', String(grid));
  const anatomy = await page.$$eval('.market-card[data-id]', (els) => els.map((c) => ({ id: c.dataset.id, icon: Boolean(c.querySelector('.market-icon svg path')), name: (c.querySelector('.k') || {}).textContent, desc: (c.querySelector('.d') || {}).textContent, chip: (c.querySelector('.market-chip') || {}).textContent, ctl: Boolean(c.querySelector('.market-ctl button, .market-ctl .market-status')) })));
  ok(anatomy.length === 8 && anatomy.every((a) => a.icon && a.name && a.desc && a.chip && a.ctl), 'every card has an icon, a name, a line, a category chip and an action or a status', anatomy);
  const kokoro = card(page, 'voice.kokoro-82m');
  ok(await kokoro.locator('.market-chip.rec').count() === 1, 'Kokoro is Recommended');
  ok((await kokoro.locator('button.market-go').innerText()) === EN['market.install'], 'Kokoro has an Install button');
  ok((await card(page, 'os.voice').locator('.market-status').innerText()) === EN['market.status.builtin'] && await card(page, 'os.voice').locator('button').count() === 0, 'the Windows voice reads Built in, with no button');
  ok(await page.locator('#tab-market button[disabled]').count() === 0, 'no dead button: what cannot run has words, not a greyed button');
  ok(!(await page.locator('#tab-market').innerText()).match(/SAMPLE|lorem/i), 'no sample text');
  ok(!(await page.locator('#tab-market').innerText()).match(/USD|\$\d/i), 'no paid item');
  await shot(page, 'market-store-en-1366x768');
  // The detail panel: description, permissions, version, size, source.
  const d = await detail(page).textContent(); // textContent: the headings are upper-cased by CSS only
  for (const k of ['market.f.permissions', 'market.need.runs-code', 'market.need.model-download', 'market.f.version', 'market.f.size', 'market.f.source', 'market.f.licence', 'market.f.price']) ok(d.includes(EN[k]), `details show ${k}`);
  ok(d.includes('github.com') && d.includes('1.2.1') && d.includes('83 MB'), 'details carry the real source, version and size', d);
  await card(page, 'model.other').click();
  ok((await detail(page).innerText()).includes('Second model') && (await detail(page).innerText()).includes(EN['market.need.data-only']), 'clicking a card shows its details; a model needs nothing');
  ok(errors.length === 0, 'no page error', errors.join(' | '));
  await page.close();
}
// ---------- 2. categories and search are real ----------
{
  const { page } = await open();
  const ids = () => page.$$eval('.market-card[data-id]', (els) => els.map((e) => e.dataset.id));
  await page.locator('[data-cat="voice"]').click();
  ok((await ids()).join() === 'voice.kokoro-82m,os.voice', 'Voices shows only voices', (await ids()).join());
  await page.locator('[data-cat="room"]').click();
  ok((await ids()).join() === 'room.current,room.cozy-study,room.zen-garden', 'Rooms lists the rooms of the stage picker', (await ids()).join());
  await page.locator('[data-cat="model"]').click();
  ok((await ids()).join() === 'model.zumi-default,model.other,model.user', 'Models lists the models of the stage picker', (await ids()).join());
  ok((await page.locator('[data-cat="model"] .n').innerText()) === '3', 'a chip counts its items');
  await page.locator('[data-cat="all"]').click();
  await page.locator('#market-search').fill('kokoro');
  ok((await ids()).join() === 'voice.kokoro-82m', 'search narrows the list', (await ids()).join());
  await page.locator('#market-search').fill('hexgrad');
  ok((await ids()).join() === 'voice.kokoro-82m', 'search finds an author too', (await ids()).join());
  await page.locator('#market-search').fill('nothing like this');
  ok((await ids()).length === 0 && (await page.locator('#market-list').innerText()).includes(EN['market.none.search']), 'search with no hit says so');
  await page.locator('#market-search').fill('');
  await page.locator('[data-cat="installed"]').click();
  const here = await ids();
  ok(!here.includes('voice.kokoro-82m') && here.includes('os.voice') && here.includes('room.cozy-study'), 'Installed leaves out what is not installed', here.join());
  await page.close();
}
// ---------- 3. Use is the stage's own switch ----------
{
  const { page } = await open();
  await page.locator('[data-cat="room"]').click();
  await card(page, 'room.cozy-study').locator('button').click();
  await page.waitForFunction(() => window.__picked.some((p) => p[0] === 'room' && p[1] === 'cozy-study'), null, { timeout: 5000 });
  ok(await page.locator('#scene-select').inputValue() === 'cozy-study', 'Use on a room moves the stage picker');
  ok((await card(page, 'room.cozy-study').locator('.market-status').innerText()) === EN['market.status.inuse'] && await card(page, 'room.cozy-study').locator('button').count() === 0, 'the room reads In use');
  await page.locator('[data-cat="model"]').click();
  ok(!(await card(page, 'model.user').innerText()).includes('Zumia'), 'a model he imported is not credited to Zumia', await card(page, 'model.user').innerText());
  await card(page, 'model.other').locator('button').click();
  await page.waitForFunction(() => window.__picked.some((p) => p[0] === 'model' && p[1] === 'other'), null, { timeout: 5000 });
  ok((await card(page, 'model.other').locator('.market-status').innerText()) === EN['market.status.inuse'], 'Use on a model selects it');
  await page.close();
}
// ---------- 4. Install (progress), Installed, Remove from the details, on disk ----------
{
  const { page, dataDir, gate } = await open();
  let open_; gate.hold = new Promise((r) => { open_ = r; });
  const pack = path.join(dataDir, 'packs', 'voice.kokoro-82m', 'zumi-pack.json');
  const kokoro = card(page, 'voice.kokoro-82m');
  await kokoro.locator('button.market-go').click();
  await page.waitForFunction(() => document.querySelector('.market-card[data-id="voice.kokoro-82m"] .market-bar[role="progressbar"]'), null, { timeout: 5000 });
  ok(await kokoro.locator('button').count() === 0, 'while installing there is a progress bar and no button');
  ok(await kokoro.locator('.market-chip').count() === 0, 'while installing the bar has the row to itself: no chip under it');
  await shot(page, 'market-installing-en-1366x768');
  open_();
  await installed(page, 'voice.kokoro-82m');
  ok(fs.existsSync(pack), 'Install really wrote the pack');
  ok((await kokoro.locator('.market-status').innerText()) === EN['market.status.installed'] && await kokoro.locator('.market-bar').count() === 0, 'then the card reads Installed');
  await kokoro.click();
  ok(await detail(page).locator('button[data-act="remove"]').count() === 1, 'the details offer Remove');
  await shot(page, 'market-installed-en-1366x768');
  await page.locator('[data-cat="installed"]').click();
  ok(await kokoro.count() === 1, 'Installed now lists it');
  await page.locator('[data-cat="all"]').click();
  await detail(page).locator('button[data-act="remove"]').click();
  await page.waitForFunction(() => document.querySelector('.market-card[data-id="voice.kokoro-82m"] button.market-go'), null, { timeout: 5000 });
  ok(!fs.existsSync(pack), 'Remove really deleted it, and Install is back');
  await page.close();
}
// ---------- 5. failures are sentences, and nothing is installed ----------
for (const [code, o] of [['download_failed', { net: 404 }], ['sha_mismatch', { serverBytes: Buffer.concat([goodZip.subarray(0, -1), Buffer.from([1])]) }], ['offline', { net: 'offline' }]]) {
  const { page, dataDir, gate } = await open(o);
  await card(page, 'voice.kokoro-82m').locator('button.market-go').click();
  await page.waitForSelector('.market-card[data-id="voice.kokoro-82m"] .market-err', { timeout: 8000 });
  ok((await card(page, 'voice.kokoro-82m').locator('.market-err').innerText()) === EN[`market.err.${code}`], `${code}: a plain sentence on the card`);
  ok(await card(page, 'voice.kokoro-82m').locator('button.market-go').count() === 1, `${code}: Install stays, so he can retry`);
  ok(!fs.existsSync(path.join(dataDir, 'packs', 'voice.kokoro-82m')), `${code}: nothing was installed`);
  if (code === 'sha_mismatch') await shot(page, 'market-hash-refused-en-1366x768');
  if (code === 'offline') { // the network is back: the same button installs
    gate.net = 'ok';
    await card(page, 'voice.kokoro-82m').locator('button.market-go').click();
    await installed(page, 'voice.kokoro-82m');
    ok(await card(page, 'voice.kokoro-82m').locator('.market-err').count() === 0, 'offline, then online: the retry installs and the error goes');
  }
  await page.close();
}
// ---------- 6. a Release asset: offline reads Offline with Retry; not published reads Not available yet ----------
{
  const rel = [item(goodZip, { download: { url: 'https://github.com/x/packs/k.zip', sha256: sha256(goodZip), bytes: goodZip.length, releaseAsset: true } })];
  const { page, gate } = await open({ catalog: rel, net: 'offline' });
  await page.waitForFunction(() => { const c = document.querySelector('.market-card[data-id="voice.kokoro-82m"]'); return c && c.dataset.state === 'offline'; }, null, { timeout: 8000 });
  const k = card(page, 'voice.kokoro-82m');
  ok((await k.locator('.market-status').innerText()) === EN['market.status.offline'] && (await k.locator('button').innerText()) === EN['market.retry'], 'offline: the card says Offline and offers Retry');
  ok(await k.locator('.market-chip.rec').count() === 1, 'offline: still Recommended, it is only the network');
  await shot(page, 'market-offline-en-1366x768');
  await k.locator('button').click();
  await page.waitForSelector('.market-card[data-id="voice.kokoro-82m"] .market-err', { timeout: 8000 });
  ok((await k.locator('.market-err').innerText()) === EN['market.err.offline'], 'Retry while offline: the offline sentence');
  gate.net = 'ok';
  await k.locator('button').click();
  await installed(page, 'voice.kokoro-82m');
  ok(true, 'Retry once online: it installs');
  await page.close();
  const gone = await open({ catalog: rel, net: 404 });
  await gone.page.waitForTimeout(300);
  const g = card(gone.page, 'voice.kokoro-82m');
  ok((await g.locator('.market-status').innerText()) === EN['market.status.unavailable'] && await g.locator('button').count() === 0 && await g.locator('.market-chip.rec').count() === 0, 'not published: Not available yet, no button, not Recommended');
  await gone.page.close();
}
// ---------- 7. Update: an older pack on disk, a newer one in the catalog ----------
{
  const dataDir = path.join(tmp, `d${++run}`);
  await createMarketHost({ dataDir, catalog: [item(goodZip)], fetchImpl: async () => ({ ok: true, status: 200, headers: new Headers(), body: new Blob([goodZip]).stream() }), model: { present: () => true, download: async () => true, stop() {}, remove() {} } }).handlers['market.install']('voice.kokoro-82m');
  const { page } = await open({ dataDir, catalog: [item(newerZip, { version: '1.3.0' })], serverBytes: newerZip });
  const k = card(page, 'voice.kokoro-82m');
  ok((await k.locator('button.market-go').innerText()) === EN['market.update'], 'an older pack: the card offers Update');
  ok((await detail(page).innerText()).includes('1.2.1') && (await detail(page).innerText()).includes('1.3.0'), 'the details show both versions');
  await shot(page, 'market-update-en-1366x768');
  await k.locator('button.market-go').click();
  await installed(page, 'voice.kokoro-82m');
  ok(JSON.parse(fs.readFileSync(path.join(dataDir, 'packs', 'voice.kokoro-82m', 'zumi-pack.json'), 'utf8')).version === '1.3.0', 'Update put the new pack on disk');
  await page.close();
}
// ---------- 8. the owner build: Kokoro in the installer ----------
{
  const { page } = await open({ bundled: true });
  const kokoro = card(page, 'voice.kokoro-82m');
  ok((await kokoro.locator('.market-status').innerText()) === EN['market.status.builtin'] && await kokoro.locator('button').count() === 0, 'owner build: Kokoro reads Built in, no Install, no Remove', await kokoro.innerText());
  ok(!(await detail(page).innerText()).includes(EN['market.item.voice_kokoro_82m.note']), 'owner build: the details do not talk about installing what is already here');
  await page.close();
}
/** In the page: every chip whole (inside its row, not under the action), every needs line and every "what it is for" line whole (no ellipsis, no clip). */
const CUT = () => {
  const out = [];
  for (const c of document.querySelectorAll('.market-card')) {
    const d = c.querySelector(':scope > .d');
    if (d && (d.scrollHeight > d.clientHeight + 1 || d.scrollWidth > d.clientWidth + 1)) out.push(`description cut in ${c.dataset.id}: ${d.textContent}`);
    const row = c.querySelector('.market-chips'), ctl = [...c.querySelectorAll('.market-ctl > *')].map((x) => x.getBoundingClientRect());
    for (const chip of c.querySelectorAll('.market-chip')) {
      const q = chip.getBoundingClientRect(), b = row.getBoundingClientRect();
      if (q.right > b.right + 0.5 || q.left < b.left - 0.5 || chip.scrollWidth > chip.clientWidth + 1) out.push(`chip cut in ${c.dataset.id}: ${chip.textContent}`);
      if (ctl.some((k) => q.left < k.right && k.left < q.right && q.top < k.bottom && k.top < q.bottom)) out.push(`chip under the action in ${c.dataset.id}: ${chip.textContent}`);
    }
    const reach = c.querySelector('.market-reach');
    if (reach && (reach.scrollWidth > reach.clientWidth + 1 || reach.scrollHeight > reach.clientHeight + 1)) out.push(`needs line cut in ${c.dataset.id}: ${reach.textContent}`);
  }
  return out;
};

// ---------- 9. layout: nothing cut, three languages, three sizes ----------
for (const [w, h] of [[1680, 987], [1366, 768], [1280, 800], [900, 600]]) for (const lang of ['en', 'vi', 'zh']) {
  const { page, errors } = await open({ w, h, lang });
  const m = await page.evaluate(() => {
    const out = [];
    const panel = document.getElementById('tab-market').getBoundingClientRect();
    for (const e of document.querySelectorAll('#tab-market .market-card, #tab-market .market-ctl, #tab-market .toolbar, #market-cats, .market-side')) { const r = e.getBoundingClientRect(); if (r.width && r.right > panel.right + 1) out.push(e.className || e.id); }
    // A card's action never spills out of its card.
    for (const c of document.querySelectorAll('.market-card')) { const r = c.getBoundingClientRect(); for (const x of c.querySelectorAll('.market-ctl > *')) { const q = x.getBoundingClientRect(); if (q.right > r.right + 1 || q.left < r.left - 1) out.push(`ctl in ${c.dataset.id}`); } }
    const c = document.getElementById('market-list');
    return { overflow: out, hscroll: c.scrollWidth > c.clientWidth + 1, foot: document.querySelector('.market-foot').getBoundingClientRect().bottom <= innerHeight + 1, side: document.querySelector('.market-side').getBoundingClientRect().height > 60 };
  });
  ok(!m.overflow.length && !m.hscroll && m.foot, `${lang} ${w}x${h}: nothing runs off the window`, m);
  const cut = await page.evaluate(CUT);
  ok(!cut.length, `${lang} ${w}x${h}: every chip and needs line is whole`, cut);
  ok(m.side, `${lang} ${w}x${h}: the details stay on screen, so Remove is reachable`, m);
  await page.locator('.market-card').last().scrollIntoViewIfNeeded();
  ok(await page.locator('.market-card').last().isVisible(), `${lang} ${w}x${h}: the last card can be reached`);
  ok(!errors.length, `${lang} ${w}x${h}: no page error`, errors.join(' | '));
  if (shotsDir && (lang === 'en' || w === 1366)) await shot(page, `market-store-${lang}-${w}x${h}`);
  await page.close();
}
// ---------- 10. the Laneboard card switches the Board tab (0.3.5-alpha.9.10, OSS-02 step 2, owner 17-11) ----------
{
  const boardTabShown = (page) => page.locator('.tab[data-tab="board"]').evaluate((e) => !e.hidden && getComputedStyle(e).display !== 'none');
  const lb = (page) => card(page, 'tool.laneboard');
  const { page, dataDir, errors } = await open({ boardTab: true });
  await page.waitForFunction(() => document.querySelector('.market-card[data-id="tool.laneboard"]'), null, { timeout: 5000 });
  ok(!(await boardTabShown(page)), 'fresh profile: no Board tab in the sidebar');
  const rail = await page.$$eval('#sidebar .tab', (els) => els.filter((e) => !e.hidden).map((e) => e.dataset.tab));
  ok(!rail.includes('board') && rail.includes('market'), 'fresh profile: the rail has no Board, the Marketplace is there', rail.join());
  ok((await lb(page).locator('.k').innerText()) === 'Laneboard' && (await lb(page).locator('button[data-act="turnOn"]').innerText()) === EN['market.turnOn'], 'the Laneboard card offers Turn on');
  const cats = await page.$$eval('#market-cats .stab', (els) => els.map((e) => e.dataset.cat));
  ok(cats.includes('tool'), 'a Tools chip once the card is listed', cats.join());
  await lb(page).click();
  await shot(page, 'board-toggle-card-off-en-1366x768');
  await lb(page).locator('button[data-act="turnOn"]').click();
  await page.waitForFunction(() => { const t = document.querySelector('.tab[data-tab="board"]'); return t && !t.hidden; }, null, { timeout: 5000 });
  ok(await boardTabShown(page), 'Turn on: the Board tab appears at once, no restart');
  ok(await lb(page).locator('button[data-act="turnOff"]').count() === 1, 'the card now offers Turn off');
  ok(readSettings(dataDir).boardTab === true, 'Turn on is saved in settings.json');
  await shot(page, 'board-toggle-card-on-en-1366x768');
  ok(errors.length === 0, 'no page error while switching', errors.join(' | '));
  await page.close();
  // A restart: the same data folder, a new page.
  const again = await open({ boardTab: true, dataDir });
  await again.page.waitForFunction(() => { const t = document.querySelector('.tab[data-tab="board"]'); return t && !t.hidden; }, null, { timeout: 5000 });
  ok(await boardTabShown(again.page), 'after a restart the Board tab is still there');
  // Turn off: the tab goes; the board data folder is not touched.
  const lbDir = path.join(dataDir, 'board-data', 'laneboard');
  fs.mkdirSync(lbDir, { recursive: true }); fs.writeFileSync(path.join(lbDir, 'journal.ndjson'), '{"seq":1}\n');
  await lb(again.page).locator('button[data-act="turnOff"]').click();
  await again.page.waitForFunction(() => document.querySelector('.tab[data-tab="board"]').hidden, null, { timeout: 5000 });
  ok(!(await boardTabShown(again.page)), 'Turn off: the Board tab is gone');
  ok(fs.readFileSync(path.join(lbDir, 'journal.ndjson'), 'utf8') === '{"seq":1}\n', 'Turn off leaves the board data as it was');
  await again.page.close();
  // An install that already has a board, switch never set: the tab is on.
  const had = path.join(tmp, `d${++run}`);
  fs.mkdirSync(path.join(had, 'board-data', 'laneboard'), { recursive: true }); fs.writeFileSync(path.join(had, 'board-data', 'laneboard', 'journal.ndjson'), '{"seq":1}\n');
  const old = await open({ boardTab: true, dataDir: had });
  await old.page.waitForFunction(() => { const t = document.querySelector('.tab[data-tab="board"]'); return t && !t.hidden; }, null, { timeout: 5000 });
  ok(await boardTabShown(old.page), 'existing board data, switch unset: the Board tab stays');
  await old.page.close();
}

// ---------- 11. T-31-mkt-previews: a store room with a preview shows the picture, the glyph otherwise; Kokoro VI card whole ----------
{
  /** A real, decodable PNG (w x h, one colour), so the page can load it. */
  const png = (w, h, rgb) => {
    const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type, 'latin1'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0); return Buffer.concat([len, body, crc]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(rgb, y * (w * 3 + 1) + 1 + x * 3);
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  };
  const PIC = `data:image/png;base64,${png(48, 27, [200, 120, 40]).toString('base64')}`;
  // The real serial-19 index texts (index-dryrun/metas-19.json, gate M1): the longest room line and Kokoro's, in en and vi.
  const ROOM_DESC = { en: 'Space station window: a looping video room behind Zumi while you talk. Switch any time in the room picker.', vi: 'Cửa sổ trạm không gian: phòng video chạy nền sau Zumi khi trò chuyện. Đổi phòng bất cứ lúc nào ở bộ chọn phòng.' };
  const KOKORO_DESC = { en: 'Lets Zumi read her replies aloud in English. The voice is made on this PC: no key, no account.', vi: 'Cho Zumi đọc to câu trả lời bằng tiếng Anh. Giọng được tạo ngay trên máy: không cần khoá, không cần tài khoản.' };
  const room = (id, name) => ({ id, kind: 'room', version: '1.0.0', licence: 'LicenseRef-Zumia', author: 'Zumia', name: { en: name, vi: name }, desc: ROOM_DESC, needs: ['data-only'], activates: id.split('.')[1], bytes: 3_700_000, download: { url: `https://github.com/x/packs/${id}.zip`, sha256: sha256(goodZip), bytes: goodZip.length } });
  const catalog = [item(goodZip, { desc: KOKORO_DESC }), room('room.sky-loft', 'Sky loft'), room('room.harbor-dawn', 'Harbor dawn'), room('room.no-pic', 'No picture')];
  const decorate = (l) => ({ ...l, items: l.items.map((i) => (i.id === 'room.sky-loft' ? { ...i, preview: PIC } : i.id === 'room.harbor-dawn' ? { ...i, preview: 'data:image/png;base64,AAAA' } : i)) });
  // 1280x800 = the app's default window (tauri.conf.json); 900x600 = the narrow one.
  for (const [w, h, lang] of [[1280, 800, 'vi'], [1280, 800, 'en'], [1680, 987, 'vi'], [1366, 768, 'vi'], [900, 600, 'vi'], [900, 600, 'en']]) {
    const { page, errors } = await open({ w, h, lang, bundled: true, modelPresent: false, catalog, decorate });
    await page.waitForTimeout(300);
    const look = await page.$$eval('.market-card[data-id]', (els) => Object.fromEntries(els.map((c) => { const img = c.querySelector('img.market-thumb'); return [c.dataset.id, { img: img ? { src: img.src.slice(0, 22), loaded: img.complete && img.naturalWidth > 0, alt: img.alt } : null, glyph: Boolean(c.querySelector('.market-icon svg path')) }]; })));
    const at = `${lang} ${w}x${h}`;
    const sky = look['room.sky-loft'] || {};
    ok(sky.img && sky.img.loaded && sky.img.src === 'data:image/png;base64,' && !sky.glyph, `${at}: a store room with a preview shows the picture in place of the glyph`, sky);
    ok(sky.img && sky.img.alt === 'Sky loft', `${at}: the picture is named by the room`, sky);
    ok(look['room.no-pic'] && !look['room.no-pic'].img && look['room.no-pic'].glyph, `${at}: no preview: the glyph`, look['room.no-pic']);
    ok(look['room.harbor-dawn'] && !look['room.harbor-dawn'].img && look['room.harbor-dawn'].glyph, `${at}: a preview the page cannot load falls back to the glyph`, look['room.harbor-dawn']);
    ok(look['voice.kokoro-82m'] && !look['voice.kokoro-82m'].img && look['voice.kokoro-82m'].glyph, `${at}: a voice keeps its glyph`, look['voice.kokoro-82m']);
    const k = card(page, 'voice.kokoro-82m');
    ok((await k.locator('button.market-go').innerText()) === TABLES[lang]['market.getModel'] && await k.locator('.market-chip.rec').count() === 1, `${at}: owner build, model missing: Kokoro offers ${TABLES[lang]['market.getModel']} and is Recommended`);
    // Public 0.3.7 keeps 0.3.6's order: an item's own i18n line comes first (Kokoro has one), then the index line (store rooms).
    ok((await k.locator(':scope > .d').innerText()) === TABLES[lang]['market.item.voice_kokoro_82m.desc'] && (await card(page, 'room.sky-loft').locator(':scope > .d').innerText()) === ROOM_DESC[lang], `${at}: Kokoro keeps its own line; a store room carries the real index line`);
    const cut = await page.evaluate(CUT);
    ok(!cut.length, `${at}: every card shows its whole description and needs line; the Recommended chip is not under the action`, cut);
    await card(page, 'room.sky-loft').click();
    const big = await detail(page).evaluate((d) => { const img = d.querySelector('img.market-thumb.big'); return img ? { loaded: img.complete && img.naturalWidth > 0, w: img.getBoundingClientRect().width } : null; });
    ok(big && big.loaded && big.w > 200, `${at}: the detail panel shows the preview large`, big);
    await card(page, 'room.no-pic').click();
    ok(await detail(page).locator('img.market-thumb').count() === 0 && await detail(page).locator('.market-icon svg path').count() > 0, `${at}: no preview: the detail panel keeps the glyph`);
    ok(!errors.length, `${at}: no page error`, errors.join(' | '));
    if (shotsDir) { await card(page, 'room.sky-loft').click(); await shot(page, `market-previews-${lang}-${w}x${h}`); }
    await page.close();
  }
}

// ---------- 12. OSS-02 0.3.9 (owner 28-11: "cho mặc định phòng Cozy thôi các phòng kia cài mới có"): Install of a room switches the stage ----------
// The Cozy base is on the stage (scene cozy-study). A room install must move the stage to it through the stage's own switch (pickers.use, the
// scene picker's change event, zumi.scenes.select), after the room list was re-read (gate C11: roomsChanged finishes first). Night City (the
// painted room, same id default-v2) reloads the room and shows the room itself (scene 'current'). Removing the room in use goes back to the
// rooms.json default, cozy-study. The host is a stand-in here (a room pack needs a real 1920x1080 mp4 probe; the real installs are
// check:room-packs and check:market-e2e): it answers install/remove ok and changes the stage's video list the way the sidecar would.
{
  const roomItem = (id, activates, name) => ({ id, kind: 'room', version: '1.0.0', licence: 'LicenseRef-Zumia', author: 'Zumia', name: { en: name, vi: name }, needs: ['data-only'], activates, bytes: 3_700_000, download: { url: `https://github.com/x/packs/${id}.zip`, sha256: sha256(goodZip), bytes: goodZip.length } });
  const catalog = [item(goodZip), roomItem('room.zen-garden', 'zen-garden', 'Zen garden room'), roomItem('room.night-city', 'default-v2', 'Night City')];
  // The stage's bridge for this section: the video list the sidecar would answer (the Cozy base's one built-in video room, then the packs),
  // its fallback to the rooms.json default when the picked room leaves, and a count of the painted-room re-reads (zumi.rooms.list).
  const INIT = `(() => {
    const st = window.__stage = { scenes: { selected: 'cozy-study', geometry: null, rooms: [{ id: 'cozy-study', label: 'Cozy study' }] }, roomLists: 0 };
    window.__addScene = (id, label) => { if (!st.scenes.rooms.some((r) => r.id === id)) st.scenes.rooms.push({ id, label }); };
    window.__dropScene = (id) => { st.scenes.rooms = st.scenes.rooms.filter((r) => r.id !== id); if (st.scenes.selected === id) st.scenes.selected = 'cozy-study'; };
    window.zumi.scenes = { list: async () => structuredClone(st.scenes), select: async (id) => { window.__picked.push(['room', id]); if (id === 'current' || st.scenes.rooms.some((r) => r.id === id)) st.scenes.selected = id; return structuredClone(st.scenes); }, onChange: () => () => {} };
    // the painted room the sidecar serves: the Cozy base, or Night City while its pack is installed (same id default-v2)
    st.nc = false;
    const entry = () => ({ id: 'default-v2', source: 'default-v2', schemaVersion: 2, label: st.nc ? 'Night City' : 'Cozy study', hasManifest: true, url: location.origin + (st.nc ? '/__room/nc/room.json' : '/__room/cozy/room.json'), warnings: [], stats: null });
    window.__setNightCity = (on) => { st.nc = on; };
    window.zumi.rooms = { list: async () => { st.roomLists++; return { rooms: [entry()], selected: 'default-v2', geometry: null }; } };
    window.__roomFetches = [];
  })();`;
  const state = new Map(catalog.map((c) => [c.id, 'available']));
  let pageRef = null;
  const over = (h) => ({
    ...h,
    'market.list': async () => { const l = await h['market.list'](); return { ...l, items: l.items.map((i) => (state.has(i.id) ? { ...i, state: state.get(i.id) } : i)) }; },
    'market.install': async (id) => {
      if (!id.startsWith('room.')) return h['market.install'](id);
      state.set(id, 'installed');
      const it = catalog.find((c) => c.id === id);
      if (it.activates !== 'default-v2') await pageRef.evaluate(([a, n]) => window.__addScene(a, n), [it.activates, it.name.en]);
      else await pageRef.evaluate(() => window.__setNightCity(true));
      return { ok: true };
    },
    'market.remove': async (id) => {
      if (!id.startsWith('room.')) return h['market.remove'](id);
      state.set(id, 'available');
      const it = catalog.find((c) => c.id === id);
      if (it.activates !== 'default-v2') await pageRef.evaluate((a) => window.__dropScene(a), it.activates);
      else await pageRef.evaluate(() => window.__setNightCity(false));
      return { ok: true };
    },
  });
  const ROOMS = { cozy: path.join(ROOT, 'resources-pinned', 'room-cozy'), nc: path.join(ROOT, 'resources-pinned', 'room-v2') };
  const roomFetches = [];
  const before = (p) => p.route('**/__room/**', (route) => {
    const m = /\/__room\/(cozy|nc)\/([\w.-]+)$/.exec(new URL(route.request().url()).pathname);
    const file = m ? path.join(ROOMS[m[1]], m[2]) : null;
    if (m && m[2] === 'room.json') roomFetches.push(m[1]);
    if (!file || !fs.existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, contentType: file.endsWith('.json') ? 'application/json' : file.endsWith('.png') ? 'image/png' : 'model/gltf-binary', body: fs.readFileSync(file) });
  });
  const { page, errors } = await open({ catalog, over, init: INIT, before });
  pageRef = page;
  // the stage as a fresh 0.3.9 install starts: the Cozy base loaded (the View picker shows only with a v2 room), scene cozy-study
  const based = await page.waitForFunction(() => !document.getElementById('room-view-picker').hidden && document.getElementById('scene-select').value === 'cozy-study' && !document.getElementById('scene-picker').hidden, null, { timeout: 60000 }).then(() => true, () => false);
  ok(based && roomFetches.includes('cozy'), '12.0 the Cozy base is on the stage (v2 room loaded, scene picker on cozy-study)', await page.evaluate(() => ({ view: !document.getElementById('room-view-picker').hidden, value: document.getElementById('scene-select').value, picker: !document.getElementById('scene-picker').hidden })));
  await page.locator('[data-cat="room"]').click();
  const stageOn = (id) => page.waitForFunction((i) => document.getElementById('scene-select').value === i && window.__picked.some((p) => p[0] === 'room' && p[1] === i), id, { timeout: 8000 }).then(() => true, () => false);
  // (1) Install a video room: the stage switches to it
  await card(page, 'room.zen-garden').locator('button.market-go').click();
  await installed(page, 'room.zen-garden').catch(() => {});
  const zen = await stageOn('zen-garden');
  ok(zen, '12.1 Install room.zen-garden: the stage switches to it (#scene-select = zen-garden, zumi.scenes.select(zen-garden))', await page.evaluate(() => ({ value: document.getElementById('scene-select').value, picked: window.__picked })));
  ok(zen && !(await page.locator('#scene-picker').evaluate((e) => e.hidden)), '12.1 ...and the room picker is shown');
  // (3) Remove the room in use: back to the rooms.json default
  await card(page, 'room.zen-garden').click();
  await detail(page).locator('button[data-act="remove"]').click({ timeout: 5000 }).catch(() => {});
  const back = await page.waitForFunction(() => document.getElementById('scene-select').value === 'cozy-study', null, { timeout: 8000 }).then(() => true, () => false);
  ok(zen && back, '12.3 Remove of the room in use: the stage is back on cozy-study (rooms.json default)', await page.evaluate(() => ({ value: document.getElementById('scene-select').value, scenes: window.__stage.scenes })));
  // (2) Install Night City: the painted room is re-read and the stage shows the room itself (scene 'current')
  const listsBefore = await page.evaluate(() => window.__stage.roomLists);
  const ncFetchesBefore = roomFetches.filter((x) => x === 'nc').length;
  await card(page, 'room.night-city').locator('button.market-go').click();
  await installed(page, 'room.night-city').catch(() => {});
  const nc = await stageOn('current');
  const listsAfter = await page.evaluate(() => window.__stage.roomLists);
  ok(listsAfter > listsBefore, '12.2 Install room.night-city: the painted room is re-read (zumi.rooms.list after the install)', `${listsBefore} -> ${listsAfter}`);
  ok(roomFetches.filter((x) => x === 'nc').length > ncFetchesBefore, '12.2 ...and reloaded: the stage fetches Night City\'s room.json (same id default-v2, gate C11)', JSON.stringify(roomFetches));
  ok(nc, "12.2 ...and the stage shows Night City itself (#scene-select = current, zumi.scenes.select('current'))", await page.evaluate(() => ({ value: document.getElementById('scene-select').value, picked: window.__picked })));
  ok(!errors.length, '12 no page error', errors.join(' | '));
  await shot(page, 'market-room-switch-en-1366x768');
  await page.close();
}

await browser.close();
server.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`check:market-ui: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
