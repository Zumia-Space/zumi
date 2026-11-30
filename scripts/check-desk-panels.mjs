// check:desk-panels (T-31-DESK layout A, owner fb-36881 verbatim: "Phương án A ok nhất nhưng cần thêm các tính năng thu gọn hoặc tắt bật các
// bảng holo này tùy ý user chứ ko cố định"): the pure half of the panel controls, under plain Node. The DOM half (fold buttons, pills, the
// "Bảng" menu, a reload) is check-desk-layout.mjs. This file pins:
//   - the store: one key, the five panels (task updates, working, waiting on you, board decision, chat), each { hidden, collapsed }, every
//     value validated, never throws, and a reload (read after save) gives back exactly what was saved;
//   - the chat is never lost: hiding it folds it instead, and a stored hidden chat reads back as folded;
//   - "Hiện lại tất cả" (reset) is the default: every panel shown and expanded.
//   node scripts/check-desk-panels.mjs   (exit 1 on any failure)
let pass = 0, fail = 0;
const ok = (cond, name, detail) => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name}${detail !== undefined ? '  ' + JSON.stringify(detail) : ''}`); } };

let M = null;
try { M = await import('../src/renderer/desk-panels.js'); } catch (e) { console.log(`FAIL desk-panels.js exists (${e && (e.code || e.message)})`); }
if (!M) { console.log('\ncheck:desk-panels 0/1 passed'); process.exit(1); }
const { DESK_PANELS_KEY, DESK_PANEL_IDS, resolveDeskPanels, readDeskPanels, saveDeskPanels, withPanel, panelMode, defaultDeskPanels, anyChanged } = M;

const mapStorage = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), raw: m }; };
const throwing = { getItem: () => { throw new Error('storage disabled'); }, setItem: () => { throw new Error('storage disabled'); } };
const all = (s, f) => DESK_PANEL_IDS.every((id) => f(s.panels[id], id));

ok(DESK_PANELS_KEY === 'zumi.desk.panels', 'the store has its own key', DESK_PANELS_KEY);
ok(JSON.stringify(DESK_PANEL_IDS) === JSON.stringify(['updates', 'working', 'waiting', 'decision', 'chat']), 'the five panels of the brief, in menu order', DESK_PANEL_IDS);
const d = defaultDeskPanels();
ok(all(d, (p) => p.hidden === false && p.collapsed === false), 'default: every panel shown and expanded', d);
ok(JSON.stringify(resolveDeskPanels(null)) === JSON.stringify(d) && JSON.stringify(resolveDeskPanels('x')) === JSON.stringify(d), 'absent / junk prefs -> the default');
const junk = resolveDeskPanels({ panels: { updates: { hidden: 'yes', collapsed: 1 }, bogus: { hidden: true }, __proto__: { hidden: true }, waiting: null } });
ok(all(junk, (p) => !p.hidden && !p.collapsed) && !('bogus' in junk.panels), 'only a real true hides or folds; unknown ids and bad values are dropped', junk);

// each panel folds and hides on its own
for (const id of DESK_PANEL_IDS) {
  const f = withPanel(d, id, { collapsed: true });
  ok(panelMode(f, id) === 'pill' && DESK_PANEL_IDS.filter((x) => x !== id).every((x) => panelMode(f, x) === 'full'), `${id}: folds to its pill, the others stay`, f.panels);
  const u = withPanel(f, id, { collapsed: false });
  ok(panelMode(u, id) === 'full', `${id}: unfolds again`, u.panels[id]);
  const h = withPanel(d, id, { hidden: true });
  if (id === 'chat') ok(panelMode(h, id) === 'pill' && h.panels.chat.hidden === false, 'chat: a hide request folds it instead (never lost)', h.panels.chat);
  else ok(panelMode(h, id) === 'none', `${id}: hides`, h.panels[id]);
  const back = withPanel(withPanel(h, id, { collapsed: true }), id, { hidden: false });
  ok(panelMode(back, id) === 'full', `${id}: showing a hidden panel shows it expanded`, back.panels[id]);
}
ok(panelMode(resolveDeskPanels({ panels: { chat: { hidden: true } } }), 'chat') === 'pill', 'a stored hidden chat reads back folded (one tap brings it back)');
ok(panelMode(d, 'nope') === 'none' && JSON.stringify(withPanel(d, 'nope', { hidden: true })) === JSON.stringify(d), 'an unknown panel id changes nothing');

// persistence: save -> read is the same state (a restart reads what was saved); a disabled storage never throws
const st = mapStorage();
let s = withPanel(withPanel(withPanel(d, 'updates', { collapsed: true }), 'waiting', { hidden: true }), 'chat', { collapsed: true });
const saved = saveDeskPanels(s, st);
ok(JSON.stringify(readDeskPanels(st)) === JSON.stringify(saved) && saved.panels.updates.collapsed && saved.panels.waiting.hidden && saved.panels.chat.collapsed, 'save then read (a restart) gives back the same state', JSON.parse(st.raw.get(DESK_PANELS_KEY)));
ok(JSON.stringify(readDeskPanels(mapStorage({ [DESK_PANELS_KEY]: '{bad json' }))) === JSON.stringify(d), 'bad JSON in the store reads as the default');
ok(JSON.stringify(readDeskPanels(throwing)) === JSON.stringify(d) && JSON.stringify(saveDeskPanels(s, throwing)) === JSON.stringify(resolveDeskPanels(s)), 'a storage that throws: read gives the default, save still returns the state');
ok(anyChanged(s) && !anyChanged(d), 'anyChanged tells a changed state from the default (the reset is only offered then)');
const reset = saveDeskPanels(null, st);
ok(JSON.stringify(reset) === JSON.stringify(d) && JSON.stringify(readDeskPanels(st)) === JSON.stringify(d), '"Hiện lại tất cả": reset saves the default', reset);

console.log(`\ncheck:desk-panels ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
