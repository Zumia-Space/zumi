// check:bots-routes (T-31 alpha.16 L2, FABLE-ORCA-LEARN-PLAN section 3.3, decision D11): every Zumi Bots content action has a button route
// and a chat/voice route into the same store function, and an inventory name R9's zumi-ctl can export later. docs/maus/bots-routes.json
// holds one row per action; this check fails when:
//   - a row's rpc is not an invoke in docs/migration/api-inventory.json with rendererCallSites >= 1, or main.mjs does not serve it;
//   - the row's page file does not hold its call (the button route is real, not only listed);
//   - a row's chat route names a memory_update or card_answer action the tool does not offer, or "none" without a reason from the closed list;
//   - the rpc handler and the chat action do not call the same store function (by source), or do not leave the same result (by running
//     both on two copies of one data dir: "two routes, one result");
//   - an inventory name under memory.tidy. / memory.archive / memory.unarchive / cards. / look. has no row (an event is not an action: no row);
//   - a row's mcp is not "R9".
//   node scripts/check-bots-routes.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, name, detail = '') => { if (c) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${detail}`); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const load = async (rel) => { try { return await import(new URL(rel, import.meta.url)); } catch (e) { ok(false, `import ${rel}`, (e && e.message) || String(e)); return {}; } };

const ROUTES = JSON.parse(read('docs/maus/bots-routes.json'));
const INV = JSON.parse(read('docs/migration/api-inventory.json'));
const MAIN = read('tauri/sidecar/main.mjs');
const CHAT_SRC = read('tauri/sidecar/memory-chat.mjs');
const TIDY_SRC = read('tauri/sidecar/memory-tidy.mjs');
const NOTES_SRC = read('tauri/sidecar/memory-notes.mjs');
const CARDS_SRC = read('tauri/sidecar/cards.mjs');
const CARDS_CHAT_SRC = read('tauri/sidecar/cards-chat.mjs');
const { MEMORY_TOOL, applyMemoryCall, newMemoryTurn } = await load('../tauri/sidecar/memory-chat.mjs');
const { createMemoryNotes } = await load('../tauri/sidecar/memory-notes.mjs');
const { createTidy } = await load('../tauri/sidecar/memory-tidy.mjs');
const { createCards } = await load('../tauri/sidecar/cards.mjs');
const { CARD_TOOL, applyCardCall, newCardTurn } = await load('../tauri/sidecar/cards-chat.mjs');
const actionsOf = (tool) => (tool && tool.function && tool.function.parameters.properties.action.enum) || [];
// alpha.16 L3: two chat tools; each row's chat route names one, and the module that applies it
const TOOLS = { memory_update: { actions: actionsOf(MEMORY_TOOL), src: CHAT_SRC, file: 'memory-chat.mjs' }, card_answer: { actions: actionsOf(CARD_TOOL), src: CARDS_CHAT_SRC, file: 'cards-chat.mjs' } };
const byName = new Map(INV.apis.map((a) => [a.name, a]));

// ---------- the table, row by row ----------
for (const r of ROUTES.rows) {
  const api = byName.get(r.rpc);
  ok(api && api.kind === 'invoke' && api.rendererCallSites >= 1, `${r.action}: ${r.rpc} is an invoke in the inventory with rendererCallSites >= 1`, JSON.stringify(api && { kind: api.kind, sites: api.rendererCallSites }));
  ok(MAIN.includes(`'${r.rpc}':`), `${r.action}: main.mjs serves ${r.rpc}`);
  let page = '';
  try { page = read(r.ui.file); } catch { page = ''; }
  ok(page.includes(r.ui.call), `${r.action}: the page route is real (${r.ui.file} calls ${r.ui.call})`);
  ok(r.mcp === 'R9', `${r.action}: mcp is R9 (the list zumi-ctl must export)`);
  if (r.chat === 'none') ok(ROUTES.closedReasons.includes(r.why), `${r.action}: chat "none" has a reason from the closed list`, String(r.why));
  else {
    const [tool, action] = String(r.chat).split('.');
    const T = TOOLS[tool];
    ok(T && T.actions.includes(action), `${r.action}: chat route ${r.chat} is an action the ${tool} tool offers`, T ? T.actions.join() : 'unknown tool');
    const fn = String(r.fn || '').split('.')[1] || '';
    // by source: the rpc handler's module and the chat tool's module both call the named function
    const handlerSrc = r.fn.startsWith('tidy.') ? TIDY_SRC : r.fn.startsWith('cards.') ? CARDS_SRC : NOTES_SRC;
    const rpcLine = handlerSrc.split('\n').find((l) => l.includes(`'${r.rpc}':`)) || '';
    ok(new RegExp(`\\b${fn}\\(`).test(rpcLine), `${r.action}: the ${r.rpc} handler calls ${r.fn}`, rpcLine.trim().slice(0, 160));
    ok(T && new RegExp(`\\.${fn}\\(`).test(T.src), `${r.action}: ${T ? T.file : '?'} calls ${r.fn} for ${r.chat}`);
  }
}

// ---------- T-31-DESK P4 (CONTRACT-DESK 6, rule 4): the desk's page actions have rows; the board write is tap only, never a chat route ----------
{
  ok(ROUTES.prefixes.includes('desk.'), 'desk: desk. is a Bots prefix (its names need rows)', ROUTES.prefixes.join());
  ok(ROUTES.closedReasons.includes('tap_only'), 'desk: tap_only is a closed reason (a board write is a fresh tap, never chat)', ROUTES.closedReasons.join());
  for (const [rpc, file, call] of [['desk.list', 'src/renderer/desk-bubbles.js', 'api.list('], ['desk.askback', 'src/renderer/desk-bubbles.js', 'api.askback(']]) {
    const row = ROUTES.rows.find((r) => r.rpc === rpc);
    ok(row && row.ui && row.ui.file === file && row.ui.call === call, `desk: ${rpc} has a row with its page route (${file} calls ${call})`, JSON.stringify(row));
  }
  const askRow = ROUTES.rows.find((r) => r.rpc === 'desk.askback');
  ok(askRow && askRow.chat === 'none' && askRow.why === 'tap_only', 'desk: desk.askback has no chat route (tap_only)', JSON.stringify(askRow));
  ok(!/desk\.askback|feedback\.add/.test(CARDS_CHAT_SRC + CHAT_SRC), 'desk: no chat tool module names the askback or its board op');
}
// ---------- every name under the Bots prefixes has a row ----------
const rowRpcs = new Set(ROUTES.rows.map((r) => r.rpc));
const underPrefix = INV.apis.filter((a) => a.kind !== 'event' && ROUTES.prefixes.some((p) => a.name.startsWith(p)));
ok(underPrefix.length >= 10 && underPrefix.some((a) => a.name === 'cards.answer'), 'positive control: the inventory has the tidy, archive and cards names', underPrefix.map((a) => a.name).join());
for (const a of underPrefix) ok(rowRpcs.has(a.name), `inventory ${a.name} has a routes row`);

// ---------- two routes, one result: the rpc and the chat action on two copies of one data dir ----------
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zumi-routes-check-'));
const opened = [];
try {
  if (typeof createTidy === 'function' && typeof createMemoryNotes === 'function' && typeof applyMemoryCall === 'function') {
    const DAY = 86400000;
    const t0 = Date.parse('2026-10-01T12:00:00');
    let t = t0;
    const now = () => t;
    const seed = path.join(tmpRoot, 'seed');
    fs.mkdirSync(seed);
    {
      const mem = createMemoryNotes({ dataDir: seed, now });
      const ids = [];
      for (const [day, text] of [[1, 'My spare keys are in the blue drawer'], [8, 'Spare keys: blue drawer in the hall'], [3, 'My manager is Tom'], [20, 'My manager is now Sarah, Tom left the team'], [4, 'I play the guitar on Sundays']]) { t = t0 + day * DAY; ids.push(mem.add(text).item.id); }
      t = t0 + 40 * DAY;
      const reply = JSON.stringify([{ op: 'merge', ids: [ids[0], ids[1]], text: 'My spare keys are in the blue drawer in the hall' }, { op: 'supersede', old: ids[2], by: ids[3] }]);
      const tidy = createTidy({ store: mem, dataDir: seed, now, callModel: async () => ({ ok: true, text: reply }) });
      const rec = await tidy.runNow({ model: true });
      ok(rec && rec.counts && rec.counts.archived === 3, 'positive control: the seed run archived 3 notes', JSON.stringify(rec && rec.counts));
      mem.close();
    }
    const copy = (name) => { const d = path.join(tmpRoot, name); fs.cpSync(seed, d, { recursive: true }); const mem = createMemoryNotes({ dataDir: d, now }); opened.push(mem); const tidy = createTidy({ store: mem, dataDir: d, now, callModel: async () => ({ ok: false, error: 'no_call' }) }); return { mem, tidy }; };
    const resultOf = ({ mem }) => JSON.stringify({ notes: mem.notes().map((x) => `${x.createdAt}|${x.text}`).sort(), archived: mem.archived().items.map((x) => `${x.createdAt}|${x.text}|${x.reason}`).sort() });
    const rpcOf = (w) => ({ ...(w.mem.handlers || {}), ...(typeof w.tidy.rpc === 'function' ? w.tidy.rpc(() => ({ ownProvider: false, budgetOk: true })) : {}) });
    const chat = (w, args, said) => applyMemoryCall(w.mem, args, newMemoryTurn(said), () => {}, w.tidy);

    // undo the night: memory.tidy.undo(run) vs "undo last night's tidy-up"
    {
      const a = copy('undo-rpc'), b = copy('undo-chat');
      const base = resultOf(a);
      const run = a.tidy.runs()[0] && a.tidy.runs()[0].run;
      const h = rpcOf(a)['memory.tidy.undo'];
      const ra = typeof h === 'function' ? await h(run) : null;
      const rb = chat(b, { action: 'undo_tidy', old_text: 'tidy' }, "Undo last night's memory tidy-up");
      ok(ra && ra.ok === true && resultOf(a) !== base, 'tidy.undo: the rpc puts the run back', JSON.stringify(ra));
      ok(resultOf(a) === resultOf(b), 'tidy.undo: the chat action leaves the same notes and archive as the rpc', `${resultOf(a)}\n   vs ${resultOf(b)} ${JSON.stringify(rb)}`);
    }
    // restore one: memory.unarchive(aid) vs "bring back the note about Tom being my manager"
    {
      const a = copy('restore-rpc'), b = copy('restore-chat');
      const base = resultOf(a);
      const list = rpcOf(a)['memory.archived'];
      const items = typeof list === 'function' ? (list() || {}).items || [] : [];
      const tom = items.find((x) => /Tom$/.test(x.text));
      ok(Boolean(tom) && items.every((x) => !('kept' in x)), 'archive.list: the rpc lists the archived notes (and no "kept" hashes)', JSON.stringify(items.map((x) => x.text)));
      const h = rpcOf(a)['memory.unarchive'];
      const ra = typeof h === 'function' && tom ? h(tom.aid) : null;
      const rb = chat(b, { action: 'restore', old_text: 'manager Tom' }, 'Bring back the note that my manager is Tom');
      ok(ra && ra.ok === true && resultOf(a) !== base, 'archive.restore: the rpc puts one note back', JSON.stringify(ra));
      ok(resultOf(a) === resultOf(b), 'archive.restore: the chat action leaves the same notes and archive as the rpc', `${resultOf(a)}\n   vs ${resultOf(b)} ${JSON.stringify(rb)}`);
    }
    // alpha.16 L3, the cards: the strip's rpc and the chat's card_answer on two copies of one card store
    if (typeof createCards === 'function' && typeof applyCardCall === 'function') {
      const cardSeed = path.join(tmpRoot, 'cards-seed');
      fs.mkdirSync(cardSeed);
      const ct = Date.parse('2026-11-23T10:00:00');
      createCards({ dataDir: cardSeed, now: () => ct }).open({ kind: 'ask', source: { type: 'run', ref: 'run-1' }, title: 'Which folder?', context: '', options: [{ id: 'pics', label: 'Pictures' }, { id: 'desk', label: 'Desktop' }], recommended: 'pics', allowText: true });
      const cardCopy = (name) => { const d = path.join(tmpRoot, name); fs.cpSync(cardSeed, d, { recursive: true }); return createCards({ dataDir: d, now: () => ct + 60000 }); };
      const cardResult = (c) => JSON.stringify(c.list({ all: true }).items.map((x) => ({ state: x.state, option: x.answer ? x.answer.option || null : null, text: x.answer ? x.answer.text || null : null, until: x.snoozedUntil })));
      const viaChat = (c, args, said) => applyCardCall(c, args, newCardTurn(said, c.list().shown), () => {});
      for (const [name, rpc, rpcArgs, chatArgs, said] of [
        ['cards.answer', 'cards.answer', (id) => [id, { option: 'desk' }], { action: 'pick', option: 2 }, 'Desktop please'],
        ['cards.answer (own words)', 'cards.answer', (id) => [id, { text: 'A new folder called Trip' }], { action: 'pick' }, 'A new folder called Trip'],
        ['cards.snooze', 'cards.snooze', (id) => [id, 'week'], { action: 'snooze', when: 'week' }, 'Ask me next week'],
        ['cards.dismiss', 'cards.dismiss', (id) => [id], { action: 'dismiss' }, 'Never mind that'],
      ]) {
        const a = cardCopy(`${name}-rpc`.replace(/[^\w-]/g, '_')), b = cardCopy(`${name}-chat`.replace(/[^\w-]/g, '_'));
        const base = cardResult(a);
        const ra = a.handlers[rpc](...rpcArgs(a.list().shown.id));
        const rb = viaChat(b, chatArgs, said);
        ok(ra && ra.ok === true && cardResult(a) !== base, `${name}: the rpc changes the card`, JSON.stringify(ra));
        ok(cardResult(a) === cardResult(b), `${name}: the chat action leaves the same cards as the rpc`, `${cardResult(a)}\n   vs ${cardResult(b)} ${JSON.stringify(rb)}`);
      }
    } else ok(false, 'the card store and its chat tool load');
  } else ok(false, 'the store, the tidy-up and the chat tool load');
} finally {
  for (const m of opened) { try { m.close(); } catch { /* closing */ } }
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* a Windows handle may linger; the temp dir is the OS's */ }
}

console.log(`\ncheck:bots-routes ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
