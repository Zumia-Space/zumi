// check:cards (T-31 alpha.16 L3, FABLE-ORCA-LEARN-PLAN 5.2 and 5.5): the "Cần bạn" card store refuses every broken rule with its code, a card
// that passes its stale time goes stale without its resolver ever running (the recommended option is never applied by time), the page cannot
// raise a card (no cards.open in the inventory, the generated rpc allow-list or main.mjs), text is stored scrubbed and as plain text, and the
// first producer, the tidy-up's contradiction, raises ONE card whose answer applies one supersede (journaled, undoable) or keeps both.
// T-31-DESK P4: board cards (CONTRACT-DESK 5) are tap only, hold 5 slots, close only on their commit's ok, and follow the newest-5 window.
//   node scripts/check-cards.mjs     (exit 1 on any failure)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, name, detail = '') => { if (c) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${detail}`); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const load = async (rel) => { try { return await import(new URL(rel, import.meta.url)); } catch (e) { ok(false, `import ${rel}`, (e && e.message) || String(e)); return {}; } };
const { createCards } = await load('../tauri/sidecar/cards.mjs');
const { createMemoryNotes } = await load('../tauri/sidecar/memory-notes.mjs');
const { createTidy } = await load('../tauri/sidecar/memory-tidy.mjs');

const HOUR = 3600000, DAY = 24 * HOUR;
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zumi-cards-check-'));
const opened = [];
let n = 0;
const dirFor = () => { const d = path.join(tmpRoot, `d${++n}`); fs.mkdirSync(d); return d; };
const ask = (over = {}) => ({ kind: 'ask', source: { type: 'run', ref: `run-${Math.random().toString(16).slice(2, 10)}` }, title: 'Which folder should I use?', context: 'Two folders hold the photos.', options: [{ id: 'a', label: 'Pictures' }, { id: 'b', label: 'Desktop' }], recommended: 'a', allowText: true, ...over });
const sug = (over = {}) => ({ kind: 'suggestion', source: { type: 'look', ref: `look-${Math.random().toString(16).slice(2, 10)}` }, title: 'Sort the downloads folder', context: '', options: [{ id: 'start', label: 'Start' }], recommended: null, goal: 'Sort my downloads folder by type', ...over });

try {
  if (typeof createCards !== 'function') throw new Error('cards.mjs exports no createCards');
  // ---------- 5.2: each rule broken once, refused with its code ----------
  {
    let t = Date.parse('2026-11-23T10:00:00');
    const now = () => t;
    const changes = [];
    const cards = createCards({ dataDir: dirFor(), now, onChange: (e) => changes.push(e) });
    const first = cards.open(ask({ source: { type: 'run', ref: 'run-1' } }));
    ok(first.ok === true && first.card && first.card.state === 'open' && /^c-[0-9a-f]{8}$/.test(first.card.id), 'a valid ask is opened', JSON.stringify(first));
    ok(changes.length === 1, 'opening a card fires the change event once', JSON.stringify(changes));
    ok(first.card && Object.keys(first.card).join() === 'id,kind,source,title,context,options,recommended,allowText,goal,state,createdAt,snoozedUntil,staleAt,answer', 'the card has exactly the frozen shape, in order', first.card && Object.keys(first.card).join());
    const code = (r) => (r && r.ok === false ? r.error : `accepted ${JSON.stringify(r)}`);
    ok(code(cards.open(ask({ title: 'Pictures or Desktop? And should I rename them?' }))) === 'one_question', 'two questions in one card: one_question');
    ok(code(cards.open(ask({ questions: [{ title: 'a?' }, { title: 'b?' }] }))) === 'one_question', 'a questions list: one_question');
    ok(code(cards.open(ask({ options: [1, 2, 3, 4, 5].map((i) => ({ id: `o${i}`, label: `Option ${i}` })) }))) === 'options_count', '5 options: options_count');
    ok(code(cards.open(ask({ options: [{ id: 'a', label: 'Only' }] }))) === 'options_count', '1 option: options_count');
    ok(code(cards.open(ask({ recommended: 'z' }))) === 'bad_recommended', 'recommended not an option: bad_recommended');
    ok(code(cards.open(ask({ title: 'x'.repeat(141) }))) === 'too_long', 'a 141-character title: too_long');
    ok(code(cards.open(ask({ context: 'a\nb\nc\nd' }))) === 'too_long', 'a 4-line context: too_long');
    ok(code(cards.open(ask({ source: { type: 'page', ref: 'x' } }))) === 'bad_source', 'an unknown source type: bad_source');
    ok(code(cards.open(sug({ options: [{ id: 'go', label: 'Go' }] }))) === 'options_count', 'a suggestion whose button is not start: options_count');
    ok(code(cards.open(sug({ goal: '' }))) === 'bad_goal', 'a suggestion with no goal: bad_goal');
    ok(code(cards.open(ask({ source: { type: 'run', ref: 'run-1' }, title: 'Another question?' }))) === 'one_at_a_time', 'a second open ask from the same run: one_at_a_time');
    // limits: 10 open asks (1 open now), 5 open suggestions
    for (let i = 2; i <= 10; i++) cards.open(ask({ source: { type: 'run', ref: `run-${i}` }, title: `Question number ${i}?` }));
    ok(cards.list().items.filter((c) => c.kind === 'ask').length === 10, 'setup: 10 open asks', String(cards.list().items.length));
    ok(code(cards.open(ask({ source: { type: 'run', ref: 'run-11' }, title: 'Question number 11?' }))) === 'too_many_asks', 'the 11th open ask: too_many_asks');
    for (let i = 1; i <= 5; i++) cards.open(sug({ title: `Suggestion ${i}` }));
    ok(code(cards.open(sug({ title: 'Suggestion 6' }))) === 'too_many_suggestions', 'the 6th open suggestion: too_many_suggestions');
    // duplicate: same source and same normalised title as an open card, or one closed in the last 14 days
    const dupSrc = { type: 'tidy', ref: 'pair:1-2' };
    let t2 = t;
    const cards2 = createCards({ dataDir: dirFor(), now: () => t2 });
    const d1 = cards2.open(ask({ source: dupSrc, title: 'Keep which note?' }));
    ok(code(cards2.open(ask({ source: { type: 'tidy', ref: 'pair:1-2' }, title: '  keep WHICH note? ' }))) === 'one_at_a_time', 'the same source again while open: one_at_a_time');
    cards2.dismiss(d1.card.id);
    t2 += 3 * DAY;
    ok(code(cards2.open(ask({ source: dupSrc, title: 'Keep which note?' }))) === 'duplicate', 'the same source and title, closed 3 days ago: duplicate');
    t2 += 12 * DAY;
    ok(cards2.open(ask({ source: dupSrc, title: 'Keep which note?' })).ok === true, 'the same card 15 days after it closed may be raised again');
    // answer: once, final
    const a = cards.list().items.find((c) => c.kind === 'ask');
    const r1 = cards.answer(a.id, { option: 'b' }, 'button');
    ok(r1.ok === true && r1.card.state === 'answered' && r1.card.answer.option === 'b' && r1.card.answer.via === 'button', 'answering with an option closes the card as answered', JSON.stringify(r1));
    ok(code(cards.answer(a.id, { option: 'a' }, 'button')) === 'already_answered', 'answering twice: already_answered');
    const b = cards.list().items.find((c) => c.kind === 'ask');
    ok(code(cards.answer(b.id, { option: 'q' }, 'button')) === 'bad_option', 'an option the card does not have: bad_option');
    ok(cards.list().items.some((c) => c.id === b.id && c.state === 'open'), 'a refused answer leaves the card open');
    const c3 = createCards({ dataDir: dirFor(), now });
    const nt = c3.open(ask({ allowText: false }));
    ok(code(c3.answer(nt.card.id, { text: 'my own words' }, 'button')) === 'no_text', 'own words on a card that does not allow them: no_text');
    ok(code(cards.answer('c-00000000', { option: 'a' }, 'button')) === 'not_found', 'an unknown card: not_found');
    // snooze: presets only, 30 days at most, back to open when its time passes
    const s = cards.list().items.find((c) => c.kind === 'ask' && c.state === 'open');
    ok(code(cards.snooze(s.id, 'year')) === 'bad_when', 'an unknown snooze preset: bad_when');
    const sn = cards.snooze(s.id, 'hour');
    ok(sn.ok === true && sn.card.state === 'snoozed' && sn.card.snoozedUntil === t + HOUR, 'snooze "1 giờ nữa": snoozed for one hour', JSON.stringify(sn.card && { s: sn.card.state, u: sn.card.snoozedUntil - t }));
    ok(!cards.list().items.some((c) => c.id === s.id && c.state === 'open') && cards.list().shown.id !== s.id, 'a snoozed card is not the one shown');
    t += HOUR + 1;
    ok(cards.list().items.some((c) => c.id === s.id && c.state === 'open'), 'after its hour the snoozed card is open again');
    const mo = cards.snooze(s.id, 'morning');
    const m = new Date(mo.card.snoozedUntil);
    ok(mo.ok && m.getHours() === 9 && m.getMinutes() === 0 && mo.card.snoozedUntil > t && mo.card.snoozedUntil - t <= DAY, 'snooze "Sáng mai 9:00": the next 9:00', new Date(mo.card.snoozedUntil).toString());
    const wk = cards.snooze(s.id, 'week');
    const w = new Date(wk.card.snoozedUntil);
    ok(wk.ok && w.getDay() === 1 && w.getHours() === 9 && wk.card.snoozedUntil - t <= 7 * DAY, 'snooze "Tuần sau": next Monday 9:00', w.toString());
    const old = createCards({ dataDir: dirFor(), now });
    const o1 = old.open(ask({ staleDays: 7 }));
    t += 26 * DAY; // still within 30 days of creation, but stale; a stale card cannot be snoozed
    ok(code(old.snooze(o1.card.id, 'week')) === 'closed', 'a card past its stale time cannot be snoozed: closed');
    // one shown at a time: the oldest open ask first, then suggestions, with a count
    const order = createCards({ dataDir: dirFor(), now });
    const sg = order.open(sug({ title: 'Tidy the desktop' }));
    t += 1000; const q1 = order.open(ask({ title: 'First question?' }));
    t += 1000; order.open(ask({ title: 'Second question?' }));
    const L = order.list();
    ok(L.shown && L.shown.id === q1.card.id && L.count === 3, 'shown: the oldest open ask before an older suggestion; count 3', JSON.stringify({ shown: L.shown && L.shown.title, count: L.count }));
    ok(L.items.map((c) => c.kind).join() === 'ask,ask,suggestion', 'list order: asks (oldest first), then suggestions', L.items.map((c) => c.kind).join());
    order.dismiss(q1.card.id);
    ok(order.list().count === 2 && order.list({ all: true }).items.some((c) => c.id === q1.card.id && c.state === 'dismissed'), 'dismiss closes it; "all" still lists it');
    ok(order.list().items.every((c) => c.id !== sg.card.id || c.state === 'open'), 'the suggestion stays open');
    // persistence: a second store on the same dir reads the same cards
    const again = createCards({ dataDir: path.join(tmpRoot, `d${n}`), now });
    ok(again.list().count === 2, 'the cards survive a restart (cards/cards.json)');
  }

  // ---------- stale: the recommended option is never applied by time ----------
  {
    let t = Date.parse('2026-11-23T10:00:00');
    let resolved = 0;
    const cards = createCards({ dataDir: dirFor(), now: () => t, resolvers: { run: () => { resolved++; return { ok: true }; } } });
    const c = cards.open(ask({ recommended: 'a' }));
    const short = cards.open(ask({ staleDays: 2, title: 'Short-lived question?' }));
    ok(c.card.staleAt === c.card.createdAt + 7 * DAY && short.card.staleAt === short.card.createdAt + 2 * DAY, 'stale at 7 days; a producer may set less', JSON.stringify([c.card.staleAt - t, short.card.staleAt - t]));
    ok(cards.open(ask({ staleDays: 9, title: 'Too long?' })).error === 'bad_stale', 'a producer may not set more than 7 days: bad_stale');
    t += 7 * DAY + 1;
    const all = cards.list({ all: true }).items;
    ok(all.find((x) => x.id === c.card.id).state === 'stale' && all.find((x) => x.id === short.card.id).state === 'stale', 'past staleAt: state stale', all.map((x) => x.state).join());
    ok(resolved === 0 && all.every((x) => x.answer === null), 'stale: the resolver ran 0 times and no answer was recorded');
    ok(cards.answer(c.card.id, { option: 'a' }, 'button').error === 'closed', 'a stale card cannot be answered: closed');
    ok(cards.list().count === 0 && cards.list().shown === null, 'nothing is shown once every card is stale');
  }

  // ---------- plain text: scrubbed on write, kept as text ----------
  {
    const cards = createCards({ dataDir: dirFor(), now: () => Date.parse('2026-11-23T10:00:00') });
    const key = ['sk', 'or', 'v1', 'abcdefghijklmnopqrstuvwxyz0123456789abcdef'].join('-'); // a fake OpenRouter-shaped key, joined here so no key-shaped literal sits in the repo
    const r = cards.open(ask({ title: 'Use <img src=x onerror=alert(1)> here?', context: `The key ${key} was in the file.`, options: [{ id: 'a', label: '<b>Yes</b>' }, { id: 'b', label: 'No' }] }));
    ok(r.ok && r.card.title === 'Use <img src=x onerror=alert(1)> here?' && r.card.options[0].label === '<b>Yes</b>', 'markup is stored as the text it is (the page draws it with textContent; check:cards-ui proves it renders as text)');
    ok(r.ok && !r.card.context.includes(key) && !fs.readFileSync(path.join(tmpRoot, `d${n}`, 'cards', 'cards.json'), 'utf8').includes(key), 'a secret in the context is scrubbed before it is written', r.card && r.card.context);
    const ctl = cards.open(ask({ title: 'Line\u0007bell?', source: { type: 'run', ref: 'ctl' } }));
    ok(ctl.ok && !/\u0007/.test(ctl.card.title), 'control characters are removed');
    const ans = cards.answer(r.card.id, { text: `here is ${key}` }, 'chat');
    ok(ans.ok && !ans.card.answer.text.includes(key), 'an answer in own words is scrubbed too', ans.card && ans.card.answer.text);
  }

  // ---------- the page cannot raise a card ----------
  {
    const inv = JSON.parse(read('docs/migration/api-inventory.json'));
    const names = inv.apis.map((a) => a.name);
    ok(['cards.list', 'cards.answer', 'cards.snooze', 'cards.dismiss'].every((x) => names.includes(x)) && inv.apis.some((a) => a.name === 'cards.onChange' && a.kind === 'event'), 'positive control: the inventory has cards.list/answer/snooze/dismiss and the cards.onChange event', names.filter((x) => x.startsWith('cards.')).join());
    ok(!names.includes('cards.open') && !names.some((x) => /^cards\.(open|create|raise|add)/.test(x)), 'the inventory has no cards.open (or create/raise/add)');
    const allow = read('tauri/src-tauri/src/rpc_allow_list.rs');
    ok(allow.includes('"cards.answer"') && !allow.includes('"cards.open"'), 'the generated rpc allow-list serves cards.answer and not cards.open');
    const main = read('tauri/sidecar/main.mjs');
    ok(main.includes("'cards.answer':") && !/'cards\.open'\s*:/.test(main), 'main.mjs handles cards.answer and has no cards.open handler');
    const shim = read('tauri/shim/zumi-shim.js');
    ok(/"cards":\s*\{/.test(shim) && !/cards\.open/.test(shim), 'the shim exposes zumi.cards without open');
  }

  // ---------- the first producer: the tidy-up's contradiction ----------
  if (typeof createTidy === 'function' && typeof createMemoryNotes === 'function') {
    const t0 = Date.parse('2026-10-01T12:00:00');
    let t = t0;
    const now = () => t;
    const seed = (dir) => {
      const mem = createMemoryNotes({ dataDir: dir, now });
      opened.push(mem);
      const ids = [];
      for (const [d, text] of [[1, 'My favourite colour is blue'], [9, 'My favourite colour is green'], [3, 'I play the guitar on Sundays']]) { t = t0 + d * DAY; ids.push(mem.add(text).item.id); }
      t = t0 + 40 * DAY;
      return { mem, ids };
    };
    const make = (reply) => {
      const dir = dirFor();
      const { mem, ids } = seed(dir);
      const cards = createCards({ dataDir: dir, now });
      const tidy = createTidy({ store: mem, dataDir: dir, now, cards, lang: () => 'vi', callModel: async () => ({ ok: true, text: JSON.stringify(reply(ids)) }) });
      return { dir, mem, ids, cards, tidy };
    };
    {
      const w = make((ids) => [{ op: 'conflict', a: ids[0], b: ids[1] }]);
      const rec = await w.tidy.runNow({ model: true });
      const L = w.cards.list();
      ok(rec && rec.counts && rec.counts.archived === 0 && w.mem.notes().length === 3, 'a contradiction archives nothing', JSON.stringify(rec && rec.counts));
      ok(L.count === 1 && L.shown && L.shown.kind === 'ask' && L.shown.source.type === 'tidy', 'a contradiction raises ONE ask card from the tidy-up', JSON.stringify(L.items.map((c) => c.title)));
      const c = L.shown;
      ok(c && c.title === 'Hai ghi nhớ trái nhau. Giữ cái nào?', 'its title is the plan\'s words in the app language (vi)', c && c.title);
      ok(c && c.options.length === 3 && c.options[2].id === 'both' && c.options[0].label.includes('blue') && c.options[1].label.includes('green') && c.recommended === c.options[1].id, 'options: both notes and "keep both"; the newer note is recommended', JSON.stringify(c && { o: c.options, r: c.recommended }));
      ok(c && c.context.includes('blue') && c.context.includes('green') && c.context.split('\n').length <= 3, 'its context holds both texts', c && c.context);
      // a second run the next night does not raise the same pair again while it is open
      t += DAY;
      await w.tidy.runNow({ model: true });
      ok(w.cards.list().count === 1, 'the next night the same contradiction raises nothing new');
      const ans = w.cards.answer(c.id, { option: c.recommended }, 'button');
      const texts = w.mem.notes().map((x) => x.text);
      const arch = w.mem.archived().items;
      ok(ans.ok && ans.card.answer.result && ans.card.answer.result.ok === true, 'the answer runs the tidy resolver', JSON.stringify(ans.card && ans.card.answer));
      ok(texts.includes('My favourite colour is green') && !texts.includes('My favourite colour is blue') && arch.length === 1 && arch[0].reason === 'superseded', 'keeping the newer note applies ONE supersede: blue is set aside', JSON.stringify({ texts, arch: arch.map((x) => x.text + ':' + x.reason) }));
      const j = w.mem.handlers['memory.journal']({ limit: 5 }).items;
      ok(j.some((r) => r.kind === 'archived' && r.text === 'My favourite colour is blue'), 'the supersede is journaled');
      const run = w.tidy.runs()[0];
      ok(run && run.counts.superseded === 1, 'the answer is a tidy run the Memory tab can undo', JSON.stringify(run));
      ok(w.tidy.rpc(() => ({}))['memory.tidy.status']().notice === null, 'the answer\'s run raises no "last night" chat line');
      const un = w.tidy.undoRun(run.run);
      ok(un.ok && w.mem.notes().map((x) => x.text).includes('My favourite colour is blue'), 'Undo puts the set-aside note back');
    }
    {
      const w = make((ids) => [{ op: 'conflict', a: ids[0], b: ids[1] }]);
      await w.tidy.runNow({ model: true });
      const c = w.cards.list().shown;
      const ans = w.cards.answer(c.id, { option: 'both' }, 'chat');
      ok(ans.ok && w.mem.notes().length === 3 && w.mem.archived().items.length === 0, '"Giữ cả hai" changes no note');
      for (let i = 0; i < 20; i++) { t += DAY; await w.tidy.runNow({ model: true }); }
      ok(w.cards.list({ all: true }).items.length === 1, 'a pair kept both is never asked again (20 nights later)', String(w.cards.list({ all: true }).items.length));
    }
    // the person's question stays the person's: while its card waits, the two notes are not offered to the model again (live run 3, 23-11: the
    // same pair asked about on nights 2-4 was superseded on night 5); after "keep both" no later reply may supersede or merge the pair
    {
      const scripted = (replies) => {
        const dir = dirFor();
        const { mem, ids } = seed(dir);
        const cards = createCards({ dataDir: dir, now });
        const sent = [];
        let night = 0;
        const tidy = createTidy({ store: mem, dataDir: dir, now, cards, lang: () => 'en', callModel: async (m) => { sent.push(m[1].content); const r = replies[Math.min(night++, replies.length - 1)](ids); return { ok: true, text: JSON.stringify(r) }; } });
        return { dir, mem, ids, cards, tidy, sent };
      };
      const offered = (body, id) => new RegExp(`<note id="${id}"`).test(body || '');
      {
        const w = scripted([(ids) => [{ op: 'conflict', a: ids[0], b: ids[1] }], (ids) => [{ op: 'supersede', old: ids[0], by: ids[1] }]]);
        await w.tidy.runNow({ model: true });
        t += DAY;
        const rec = await w.tidy.runNow({ model: true });
        ok(offered(w.sent[0], w.ids[0]) && !offered(w.sent[1], w.ids[0]) && !offered(w.sent[1], w.ids[1]), 'while its card waits, the pair is not offered to the model again', JSON.stringify({ first: offered(w.sent[0], w.ids[0]), second: w.sent.length > 1 && offered(w.sent[1], w.ids[0]) }));
        ok(w.mem.archived().items.length === 0 && w.cards.list().count === 1 && (rec.called === false || rec.refused.some((x) => x.op === 'supersede')), 'a supersede of that pair the next night archives nothing (nothing left to offer: no call); the card still waits', JSON.stringify({ called: rec.called, refused: rec.refused }));
        w.cards.dismiss(w.cards.list().shown.id);
        t += DAY;
        await w.tidy.runNow({ model: true });
        ok(offered(w.sent[w.sent.length - 1], w.ids[0]), 'once the card is closed without an answer, the notes are offered again');
        ok(w.mem.archived().items.length === 0, 'gate S1: after Skip, a supersede of the pair archives nothing (locked like keep both)', JSON.stringify(w.mem.archived().items.map((x) => x.text)));
      }
      {
        const w = scripted([(ids) => [{ op: 'conflict', a: ids[0], b: ids[1] }], (ids) => [{ op: 'merge', ids: [ids[0], ids[1]], text: 'My favourite colour is blue green' }]]);
        await w.tidy.runNow({ model: true });
        t += 8 * DAY; // the card goes stale unanswered
        const rec = await w.tidy.runNow({ model: true });
        ok(w.cards.list({ all: true }).items[0].state === 'stale' && w.mem.archived().items.length === 0 && rec.refused.some((x) => x.why === 'kept_both'), 'gate S1: after the card went stale, a merge of the pair is refused (kept_both)', JSON.stringify(rec.refused));
      }
      {
        const w = scripted([(ids) => [{ op: 'conflict', a: ids[0], b: ids[1] }], (ids) => [{ op: 'supersede', old: ids[0], by: ids[1] }], (ids) => [{ op: 'merge', ids: [ids[0], ids[1]], text: 'My favourite colour is blue green' }]]);
        await w.tidy.runNow({ model: true });
        w.cards.answer(w.cards.list().shown.id, { option: 'both' }, 'button');
        t += DAY;
        const r1 = await w.tidy.runNow({ model: true });
        t += DAY;
        const r2 = await w.tidy.runNow({ model: true });
        ok(w.mem.notes().length === 3 && w.mem.archived().items.length === 0, 'after "keep both", a later supersede or merge of the pair archives nothing', JSON.stringify(w.mem.notes().map((x) => x.text)));
        ok([...r1.refused, ...r2.refused].filter((x) => x.why === 'kept_both').length === 2, 'both are refused as kept_both', JSON.stringify([r1.refused, r2.refused]));
      }
    }
    {
      const w = make((ids) => [{ op: 'conflict', a: ids[0], b: ids[2] }, { op: 'conflict', a: ids[0], b: 999 }]);
      const rec = await w.tidy.runNow({ model: true });
      ok(w.cards.list().count === 0 && rec.refused.some((x) => x.op === 'conflict'), 'a contradiction across groups or naming an unknown note is refused, no card', JSON.stringify(rec.refused));
    }
    {
      const w = make((ids) => [{ op: 'conflict', a: ids[0], b: ids[1] }]);
      await w.tidy.runNow({ model: true });
      const c = w.cards.list().shown;
      w.mem.update(w.ids[0], 'My favourite colour is red');
      const ans = w.cards.answer(c.id, { option: c.options[1].id }, 'button');
      ok(ans.ok === false && ans.error === 'not_found' && w.mem.archived().items.length === 0, 'a note edited since the card was raised: its card is gone (gate M1), nothing is archived', JSON.stringify(ans));
    }
    {
      const w = make((ids) => [{ op: 'conflict', a: ids[0], b: ids[1] }]);
      const noCards = createTidy({ store: w.mem, dataDir: w.dir, now, callModel: async () => ({ ok: true, text: JSON.stringify([{ op: 'conflict', a: w.ids[0], b: w.ids[1] }]) }) });
      const rec = await noCards.runNow({ model: true });
      ok(rec && rec.counts && rec.counts.archived === 0 && w.cards.list().count === 0, 'without a card store the tidy-up still runs and raises nothing');
    }
    // ---------- privacy: a deleted or forgotten note leaves no text on a tidy card, in cards.json or in tidy-runs.json ----------
    {
      const { applyMemoryCall, newMemoryTurn } = await load('../tauri/sidecar/memory-chat.mjs');
      const filesUnder = (d) => { const out = []; const walk = (p) => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else out.push(f); } }; if (fs.existsSync(d)) walk(d); return out; };
      const holds = (dir, text) => filesUnder(dir).filter((f) => !/memory\.db/.test(f) && !/journal\.ndjson/.test(f) && !/archive\.ndjson/.test(f) && fs.readFileSync(f, 'utf8').includes(text)).map((f) => path.relative(dir, f));
      const cardsText = (w) => { try { return fs.readFileSync(path.join(w.dir, 'cards', 'cards.json'), 'utf8'); } catch { return ''; } };
      const BLUE = 'My favourite colour is blue', GREEN = 'My favourite colour is green';
      // 1. an open card; the person deletes one of its notes on the Memory tab
      {
        const w = make((ids) => [{ op: 'conflict', a: ids[0], b: ids[1] }]);
        await w.tidy.runNow({ model: true });
        w.cards.open({ kind: 'ask', source: { type: 'run', ref: 'run-keep' }, title: 'Unrelated question?', options: [{ id: 'y', label: 'Yes' }, { id: 'n', label: 'No' }] });
        ok(cardsText(w).includes(BLUE) && holds(w.dir, BLUE).length >= 1, 'positive control: the open tidy card holds the note text on disk', JSON.stringify(holds(w.dir, BLUE)));
        const r = w.mem.handlers['memory.delete'](w.ids[0]);
        ok(r.ok && r.deleted === 1, 'setup: the note is deleted from the Memory tab');
        ok(!cardsText(w).includes(BLUE) && !cardsText(w).includes(GREEN), 'deleting a note on the Memory tab: its tidy card and its text are gone from cards.json', cardsText(w).slice(0, 200));
        ok(holds(w.dir, BLUE).length === 0, 'deleting a note: no file outside memory.db, the journal and the archive still holds its text (tidy-runs.json included)', JSON.stringify(holds(w.dir, BLUE)));
        ok(w.cards.list({ all: true }).items.length === 1 && w.cards.list().items[0].source.type === 'run', 'the other card (not about that note) stays');
      }
      // 2. an answered card; the person forgets the kept note in chat
      {
        const w = make((ids) => [{ op: 'conflict', a: ids[0], b: ids[1] }]);
        await w.tidy.runNow({ model: true });
        const c = w.cards.list().shown;
        w.cards.answer(c.id, { option: 'b' }, 'button');
        ok(cardsText(w).includes(GREEN), 'positive control: the answered card holds the kept note on disk');
        const f = applyMemoryCall(w.mem, { action: 'forget', old_text: 'colour green' }, newMemoryTurn('Forget my favourite colour green'));
        ok(f.forgot === true, 'setup: the chat forgets the kept note', JSON.stringify(f));
        ok(!cardsText(w).includes(GREEN) && w.cards.list({ all: true }).items.length === 0, 'forgetting a note in chat: the answered tidy card that quoted it is gone from cards.json', cardsText(w).slice(0, 200));
      }
      // 3. a card about OTHER notes is not touched by a delete
      {
        const w = make((ids) => [{ op: 'conflict', a: ids[0], b: ids[1] }]);
        await w.tidy.runNow({ model: true });
        w.mem.handlers['memory.delete'](w.ids[2]); // the guitar note: no card quotes it
        ok(w.cards.list().count === 1 && cardsText(w).includes(BLUE), 'deleting a note no card quotes leaves the tidy card as it was');
      }
      // gate M1 (GATE-OPUS-L3): the card is found by the note's id, so no revision of its text survives on disk
      // A. a note holding a control character (the card store cleans its label, so the text never matched)
      {
        const dir = dirFor();
        const mem = createMemoryNotes({ dataDir: dir, now }); opened.push(mem);
        t = t0 + DAY; const a = mem.add('My PIN hint is bell\u0007ring').item.id;
        t = t0 + 9 * DAY; const b = mem.add('My PIN hint is bell tower').item.id;
        t = t0 + 40 * DAY;
        const cards = createCards({ dataDir: dir, now });
        const tidy = createTidy({ store: mem, dataDir: dir, now, cards, callModel: async () => ({ ok: true, text: JSON.stringify([{ op: 'conflict', a, b }]) }) });
        await tidy.runNow({ model: true });
        ok(cards.list().count === 1 && cardsText({ dir }).includes('bell'), 'A positive control: a card quotes the note with a control character');
        mem.handlers['memory.delete'](a);
        ok(!cardsText({ dir }).includes('ring') && holds(dir, 'ring').length === 0, 'A: deleting a note holding a control character leaves no trace of it on disk', JSON.stringify(holds(dir, 'ring')));
      }
      // B. a note edited after the card was raised, then deleted: neither its old nor its new text stays
      {
        const w = make((ids) => [{ op: 'conflict', a: ids[0], b: ids[1] }]);
        await w.tidy.runNow({ model: true });
        w.mem.update(w.ids[0], 'My favourite colour is purple');
        ok(!cardsText(w).includes(BLUE) && holds(w.dir, BLUE).length === 0, 'B1: an edit drops the card that quoted the old text (cards.json and tidy-runs.json)', JSON.stringify(holds(w.dir, BLUE)));
        w.mem.handlers['memory.delete'](w.ids[0]);
        ok(holds(w.dir, BLUE).length === 0 && holds(w.dir, 'purple').length === 0, 'B2: edited then deleted: no revision of the note is left on disk', JSON.stringify([holds(w.dir, BLUE), holds(w.dir, 'purple')]));
      }
      // C. a journal undo of the note's creation removes it: its card goes too
      {
        const w = make((ids) => [{ op: 'conflict', a: ids[0], b: ids[1] }]);
        await w.tidy.runNow({ model: true });
        const row = w.mem.handlers['memory.journal']({ limit: 50 }).items.find((r) => r.kind === 'created' && r.text === GREEN);
        const u = row ? w.mem.handlers['memory.undo'](row.id) : null;
        ok(u && u.ok && !cardsText(w).includes(GREEN) && holds(w.dir, GREEN).length === 0, 'C: undoing the note\'s creation in the journal drops its card', JSON.stringify(u));
      }
      // D. restore then delete: an answer set "blue" aside; the person restores it (a new id) and deletes it. The closed card quoting it under its
      // first id must go too (the note's id lineage through archive.ndjson restored rows)
      {
        const w = make((ids) => [{ op: 'conflict', a: ids[0], b: ids[1] }]);
        await w.tidy.runNow({ model: true });
        w.cards.answer(w.cards.list().shown.id, { option: 'b' }, 'button');
        const aid = w.mem.archived().items.find((x) => x.text === BLUE).aid;
        const back = w.mem.unarchive(aid);
        ok(back.ok && back.item.id !== w.ids[0] && cardsText(w).includes(BLUE), 'D positive control: the restored note has a new id and the answered card still quotes it', JSON.stringify(back.item && back.item.id));
        w.mem.handlers['memory.delete'](back.item.id);
        ok(!cardsText(w).includes(BLUE) && holds(w.dir, BLUE).length === 0, 'D: deleting a restored note drops the card that quoted it under its first id (archive.ndjson keeps its text by design)', JSON.stringify(holds(w.dir, BLUE)));
        // twice through the archive: restored, set aside again by an answer, restored again, deleted
        const w2 = make((ids) => [{ op: 'conflict', a: ids[0], b: ids[1] }]);
        await w2.tidy.runNow({ model: true });
        w2.cards.answer(w2.cards.list().shown.id, { option: 'b' }, 'button');
        const r1 = w2.mem.unarchive(w2.mem.archived().items[0].aid);
        w2.mem.archive(r1.item.id, { reason: 'superseded', run: 'tidy-test', into: w2.ids[1] });
        const r2 = w2.mem.unarchive(w2.mem.archived().items.find((x) => x.text === BLUE).aid);
        w2.mem.handlers['memory.delete'](r2.item.id);
        ok(!cardsText(w2).includes(BLUE), 'D2: two restores deep, the delete still finds the card by the first id', cardsText(w2).slice(0, 120));
      }
      // E. gate M2 (re-gate c41ff0d88): SQLite hands a freed id out again at once. A restored-then-deleted note's OLD id may now belong to a new
      // note with its own OPEN card; that card must stay, and the next night the model may not archive the pair it asks about
      {
        const dir = dirFor();
        const mem = createMemoryNotes({ dataDir: dir, now }); opened.push(mem);
        t = t0 + DAY; const a = mem.add('My favourite colour is blue').item.id;
        t = t0 + 9 * DAY; const b = mem.add('My favourite colour is green').item.id;
        t = t0 + 40 * DAY;
        const cards = createCards({ dataDir: dir, now });
        const replies = [];
        const tidy = createTidy({ store: mem, dataDir: dir, now, cards, callModel: async () => ({ ok: true, text: JSON.stringify(replies.shift() || []) }) });
        replies.push([{ op: 'conflict', a, b }]);
        await tidy.runNow({ model: true });
        cards.answer(cards.list().shown.id, { option: 'a' }, 'button'); // keeps blue: green (the highest id) is set aside, its id is free
        t += HOUR;
        const y = mem.add('I live in Hanoi').item.id;
        t += HOUR;
        const z = mem.add('I live in Saigon now').item.id;
        ok(y === b, 'E setup: SQLite gave the set-aside note\'s id to a new note', JSON.stringify({ b, y, z }));
        t += DAY;
        replies.push([{ op: 'conflict', a: y, b: z }]);
        await tidy.runNow({ model: true });
        const open = cards.list().items.map((c) => c.source.ref);
        ok(open.includes(`pair:${y}-${z}`), 'E positive control: the new pair has an open card', JSON.stringify(open));
        t += HOUR;
        const back = mem.unarchive(mem.archived().items.find((x) => x.text === 'My favourite colour is green').aid);
        mem.handlers['memory.delete'](back.item.id);
        ok(cards.list().items.some((c) => c.source.ref === `pair:${y}-${z}` && c.state === 'open'), 'E: deleting a restored note leaves the OPEN card of a note that reused its old id', JSON.stringify(cards.list().items.map((c) => c.source.ref)));
        ok(!fs.readFileSync(path.join(dir, 'cards', 'cards.json'), 'utf8').includes('colour is green'), 'E: the deleted note\'s own answered card is still dropped');
        t += DAY;
        replies.push([{ op: 'supersede', old: y, by: z }]);
        await tidy.runNow({ model: true });
        ok(mem.notes().some((x) => x.text === 'I live in Hanoi') && mem.archived().items.every((x) => x.text !== 'I live in Hanoi'), 'E: the next night the pair the card asks about is not archived', JSON.stringify(mem.archived().items.map((x) => x.text)));
      }
      // 4. forget-all still clears everything
      {
        const w = make((ids) => [{ op: 'conflict', a: ids[0], b: ids[1] }]);
        await w.tidy.runNow({ model: true });
        w.mem.deleteAll();
        ok(!cardsText(w).includes(BLUE) && !cardsText(w).includes(GREEN) && holds(w.dir, BLUE).length === 0, 'deleteAll: no tidy card and no note text left in cards.json or any other file', JSON.stringify(holds(w.dir, BLUE)));
        ok(!fs.existsSync(path.join(w.dir, 'memory', 'tidy-runs.json')), 'deleteAll: tidy-runs.json stays removed (not written again by the card clean-up)');
      }
    }
  } else ok(false, 'the notes store and the tidy-up load');
  // ---------- T-31-DESK P4 (CONTRACT-DESK 5): board cards, tap only, their own awaited commit, the newest-5 window ----------
  {
    const dc = await load('../src/main/desk-cards.mjs');
    const mod = await load('../tauri/sidecar/cards.mjs');
    ok(Array.isArray(mod.SOURCE_TYPES) && mod.SOURCE_TYPES.includes('board') && mod.LIMITS && mod.LIMITS.openBoard === 5, 'board: a source type, 5 board slots (LIMITS.openBoard)', JSON.stringify(mod.SOURCE_TYPES));
    ok(mod.LIMITS && mod.LIMITS.openAsks === 10, 'board: the total of 10 open asks is unchanged');
    let t = Date.parse('2026-11-23T10:00:00');
    const now = () => t;
    const at = (h) => new Date(Date.parse('2026-11-22T00:00:00Z') + h * HOUR).toISOString();
    // A DeskItem (desk-feed.mjs shape) for one waiting ask.
    const item = (k, h, over = {}, ask = {}) => ({
      v: 1, key: `ask-${k}@1`, kind: 'ask', id: `ask-${k}`, task_id: 'T-31-DESK', task_title: 'Zumi front desk', step_id: null, at: at(h),
      say: `Anh duyệt bản ${k} nhé? Em đã kiểm xong cả hai phần.`, say_src: 'author', text: `Duyệt bản ${k}?`, reply_to: null,
      ask: { rev: 1, question: `Duyệt bản ${k}?`, tag: null, tap_only: false, default: 'duyệt', options: [], ...ask }, ...over,
    });
    const bcard = (k) => ({ kind: 'ask', source: { type: 'board', ref: `T-31-DESK/ask-${k}@1` }, title: `Duyệt bản ${k}?`, context: '', options: [{ id: 'approve', label: 'Duyệt' }, { id: 'reject', label: 'Chưa đạt' }], recommended: null, allowText: true });
    if (typeof dc.cardOfItem !== 'function' || typeof dc.reconcileBoardCards !== 'function') ok(false, 'desk-cards.mjs exports cardOfItem and reconcileBoardCards');
    else {
      // the mapping (5.4)
      const plain = dc.cardOfItem(item(1, 1));
      ok(plain && plain.source.type === 'board' && plain.source.ref === 'T-31-DESK/ask-1@1' && plain.kind === 'ask' && plain.allowText === true, 'map: kind ask, source board <task>/<ask>@<rev>, own words allowed', JSON.stringify(plain && plain.source));
      ok(plain && plain.title === 'Anh duyệt bản 1 nhé?' && plain.context === 'Mặc định: duyệt', 'map: title = the first sentence of the NÓI line; context = "Mặc định: " + default', JSON.stringify(plain && [plain.title, plain.context]));
      ok(plain && plain.options.map((o) => o.id).join() === 'approve,reject' && plain.recommended === 'approve', 'map: no board options -> Duyệt / Chưa đạt, approve suggested when there is a default');
      const money = dc.cardOfItem(item(2, 2, {}, { tag: 'TIỀN', tap_only: true }));
      ok(money && money.recommended === null && money.context === 'Mặc định: duyệt', 'map: a [TIỀN] ask suggests nothing; the default stays in the context');
      const opts = dc.cardOfItem(item(3, 3, { say_src: 'fallback', say: 'Zumi front desk đang chờ anh quyết.' }, { question: 'Chọn giọng nào? Hay giữ giọng cũ?', options: [{ key: 'a', label: 'Giọng Việt' }, { key: 'b', label: 'Giọng Anh' }, { key: 'c', label: 'Giữ cũ' }] }));
      ok(opts && opts.options.map((o) => `${o.id}=${o.label}`).join() === 'o1=Giọng Việt,o2=Giọng Anh,o3=Giữ cũ' && opts.recommended === null, 'map: 2..4 board options -> o1..oN, labels verbatim, nothing suggested', JSON.stringify(opts && opts.options));
      // Fable A15 MF-4: the options card marks the default like the verdict card does, when the default names one option
      const voiceOpts = [{ key: 'a', label: 'GIỌNG VIỆT' }, { key: 'b', label: 'Giọng Anh' }, { key: 'c', label: 'Cả hai, Việt trước' }];
      const dflt = dc.cardOfItem(item(31, 31, {}, { default: '  giọng Việt ', options: voiceOpts }));
      ok(dflt && dflt.recommended === 'o1' && dflt.context === 'Mặc định: giọng Việt', 'map: the default equal to an option label (trimmed, any case) suggests that option', JSON.stringify(dflt && [dflt.recommended, dflt.context]));
      const dfltMoney = dc.cardOfItem(item(32, 32, {}, { default: 'Giọng Việt', options: voiceOpts, tag: 'TIỀN', tap_only: true }));
      ok(dfltMoney && dfltMoney.recommended === null, 'map: a tap-only ask suggests no option even when the default names one', JSON.stringify(dfltMoney && dfltMoney.recommended));
      const dfltFree = dc.cardOfItem(item(33, 33, {}, { default: 'giọng Việt, đọc chậm', options: voiceOpts }));
      ok(dfltFree && dfltFree.recommended === null, 'map: a default that names no option label suggests nothing', JSON.stringify(dfltFree && dfltFree.recommended));
      ok(opts && opts.title === 'Chọn giọng nào? Hay giữ giọng cũ.','map: a fallback NÓI line titles the card with the question; a second ? becomes .', JSON.stringify(opts && opts.title));
      const five = dc.cardOfItem(item(4, 4, {}, { options: [1, 2, 3, 4, 5].map((i) => ({ key: `k${i}`, label: `L${i}` })) }));
      ok(five === null, 'map: 5 board options -> no card (the bubble carries "Mở trên bảng")');
      const long = dc.cardOfItem(item(5, 5, { say: `${'Một câu rất dài về việc cần quyết '.repeat(8)}xong.` }));
      ok(long && Array.from(long.title).length <= 140 && long.title.endsWith('…'), 'map: a long first sentence is cut to 140 at a word with …', JSON.stringify(long && long.title));
      ok(typeof dc.answerDataOf === 'function' && JSON.stringify(dc.answerDataOf(item(3, 3, {}, { options: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }] }), { option: 'o2' })) === '{"choice":"b"}'
        && JSON.stringify(dc.answerDataOf(item(1, 1), { option: 'approve' })) === '{"verdict":"approve"}'
        && JSON.stringify(dc.answerDataOf(item(1, 1), { text: 'Để em xem lại' })) === '{"text":"Để em xem lại"}'
        && dc.answerDataOf(item(1, 1), { option: 'o9' }) === null, 'answer data: oN -> the board key, approve/reject -> verdict, own words -> text; an unknown option -> nothing');

      // the store: slots, tap only, the awaited commit
      const cards = createCards({ dataDir: dirFor(), now });
      for (let k = 1; k <= 5; k++) ok(cards.open(bcard(k)).ok === true, `slot: board card ${k} of 5 opens`);
      const sixth = cards.open(bcard(6));
      ok(sixth.ok === false && sixth.error === 'too_many_board', 'slot: a sixth pending board card is refused (too_many_board)', JSON.stringify(sixth));
      ok(cards.open(ask()).ok === true, 'slot: an agent run still gets a card beside 5 board cards');
      const b1 = cards.list().items.find((c) => c.source.ref === 'T-31-DESK/ask-1@1');
      const viaChat = cards.answer(b1.id, { option: 'approve' }, 'chat');
      ok(viaChat.ok === false && viaChat.error === 'tap_only' && cards.list().items.find((c) => c.id === b1.id).state === 'open', 'tap only: answer() (the chat path) refuses a board card; it stays open', JSON.stringify(viaChat));
      const viaBtn = cards.answer(b1.id, { option: 'approve' }, 'button');
      ok(viaBtn.ok === false && viaBtn.error === 'tap_only', 'tap only: the sync answer() refuses a board card whatever the via');
      ok(typeof cards.commitAnswer === 'function' && typeof cards.setCommit === 'function', 'the store has commitAnswer and setCommit');
      if (typeof cards.commitAnswer === 'function') {
        const none = await cards.commitAnswer(b1.id, { option: 'approve' });
        ok(none.ok === false && cards.list().items.find((c) => c.id === b1.id).state === 'open', 'commit: no commit registered -> refused, the card stays open', JSON.stringify(none));
        const calls = [];
        let hold = false;
        const waiting = []; // every held commit, so a mutant without in_flight fails an assertion instead of hanging
        let outcome = { ok: false, reason: 'locked' };
        cards.setCommit('board', async (card, picked) => { calls.push({ ref: card.source.ref, picked }); if (hold) await new Promise((r) => { waiting.push(r); }); return outcome; });
        const locked = await cards.commitAnswer(b1.id, { option: 'approve' });
        const after = cards.list().items.find((c) => c.id === b1.id);
        ok(locked.ok === false && locked.error === 'locked' && after.state === 'open' && after.answer === null, 'commit: a failed write (locked) leaves the card open and unchanged', JSON.stringify(locked));
        const bad = await cards.commitAnswer(b1.id, { option: 'nope' });
        ok(bad.ok === false && bad.error === 'bad_option' && calls.length === 1, 'commit: validated like answer() before any write (bad_option, no write)', JSON.stringify(bad));
        const tooLong = await cards.commitAnswer(b1.id, { text: 'x'.repeat(501) });
        ok(tooLong.ok === false && tooLong.error === 'bad_text' && calls.length === 1, 'commit: own words over 500 characters are refused, never cut, no write');
        await cards.commitAnswer(b1.id, { text: 'Gửi\u0007 lại   bản\tmới' });
        ok(calls.length === 2 && calls[1].picked.text === 'Gửi lại bản mới', 'commit: own words reach the writer cleaned like the store cleans them', JSON.stringify(calls[1] && calls[1].picked));
        outcome = { ok: true, result: { op: 'ask.answer' } };
        hold = true;
        const p1 = cards.commitAnswer(b1.id, { option: 'reject' });
        await new Promise((r) => setTimeout(r, 5));
        const p2 = await Promise.race([cards.commitAnswer(b1.id, { option: 'reject' }), new Promise((r) => setTimeout(() => r({ ok: false, error: 'held: a second write started' }), 300))]);
        ok(p2.ok === false && p2.error === 'in_flight', 'commit: a second tap while the first is in flight -> in_flight', JSON.stringify(p2));
        hold = false;
        waiting.splice(0).forEach((r) => r());
        const r1 = await p1;
        const done = cards.list({ all: true }).items.find((c) => c.id === b1.id);
        ok(r1.ok === true && done.state === 'answered' && done.answer.option === 'reject' && done.answer.via === 'button' && JSON.stringify(done.answer.result) === '{"op":"ask.answer"}' && calls.length === 3, 'commit: one write for a double tap; answered only on the write\'s ok, with its result', JSON.stringify({ r1, calls: calls.length }));
        const again = await cards.commitAnswer(b1.id, { option: 'reject' });
        ok(again.ok === false && again.error === 'already_answered' && calls.length === 3, 'commit: an answered card is not written again');
        const run = cards.list().items.find((c) => c.source.type === 'run');
        const notBoard = await cards.commitAnswer(run.id, { option: 'a' });
        ok(notBoard.ok === false && notBoard.error === 'not_board' && cards.answer(run.id, { option: 'a' }).ok === true, 'commit: other source types are refused there and keep the sync answer()');
        const b2 = cards.list().items.find((c) => c.source.ref === 'T-31-DESK/ask-2@1');
        const viaRpc = await cards.handlers['cards.answer'](b2.id, { option: 'approve' });
        ok(viaRpc && viaRpc.ok === true && cards.list({ all: true }).items.find((c) => c.id === b2.id).state === 'answered' && calls.length === 4, 'rpc: cards.answer sends a board card to commitAnswer', JSON.stringify(viaRpc));
      }

      // reconciliation on every good read (5.5, M5)
      const store = createCards({ dataDir: dirFor(), now });
      const five5 = [1, 2, 3, 4, 5].map((k) => item(k, k));
      dc.reconcileBoardCards(store, five5);
      const refs = () => store.list().items.filter((c) => c.source.type === 'board').map((c) => c.source.ref).sort();
      ok(refs().join() === [1, 2, 3, 4, 5].map((k) => `T-31-DESK/ask-${k}@1`).join(), 'window: 5 waiting asks -> 5 board cards', refs().join());
      t += HOUR;
      dc.reconcileBoardCards(store, [...five5, item(6, 6)]);
      ok(refs().length === 5 && refs().includes('T-31-DESK/ask-6@1') && !refs().includes('T-31-DESK/ask-1@1'), 'window (M5): 5 pending + 1 new ask -> the new ask gets a card, the oldest is evicted', refs().join());
      const c3 = store.list().items.find((c) => c.source.ref === 'T-31-DESK/ask-3@1');
      store.dismiss(c3.id);
      dc.reconcileBoardCards(store, [...five5, item(6, 6)]);
      ok(!refs().includes('T-31-DESK/ask-3@1') && refs().includes('T-31-DESK/ask-1@1') && refs().length === 5, 'window: a dismissed ref is never raised again; the next older backlog ask comes in', refs().join());
      dc.reconcileBoardCards(store, [item(1, 1), item(2, 2), item(4, 4, { key: 'ask-4@2' }, { rev: 2 }), item(5, 5), item(6, 6)]);
      ok(refs().includes('T-31-DESK/ask-4@2') && !refs().includes('T-31-DESK/ask-4@1'), 'rev: an ask waiting at a newer rev drops the old card and raises the new rev', refs().join());
      dc.reconcileBoardCards(store, [item(4, 4, { key: 'ask-4@2' }, { rev: 2 }), item(5, 5), item(6, 6)]);
      ok(refs().join() === ['T-31-DESK/ask-4@2', 'T-31-DESK/ask-5@1', 'T-31-DESK/ask-6@1'].join(), 'drop: asks no longer waiting lose their cards', refs().join());
      const runCard = store.open(ask());
      dc.reconcileBoardCards(store, []);
      ok(refs().length === 0 && store.list().items.some((c) => c.id === runCard.card.id), 'drop: an empty waiting list clears board cards only; other cards stay');
    }
  }
} catch (e) {
  fail++; console.log(`FAIL check crashed: ${(e && e.stack) || e}`);
} finally {
  for (const m of opened) { try { m.close(); } catch { /* closing */ } }
  try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* a Windows handle may linger; the temp dir is the OS's */ }
}
console.log(`\ncheck:cards ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
