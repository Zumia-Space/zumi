// check:skills-agent (W-42 phase 5, FABLE-SKILLS-IN-APP-PLAN sections 5, 6 and 7): the Skills tab's owner-only Agent view, plain Node, no DOM.
//   - src/main/agent-skills.mjs (the host): the one read op (board state + GET /api/v1/skills through the live bridge only) and the redo
//     write (exactly one feedback.add, kind note, through the relay the host is handed; nothing else, never in a public build);
//   - src/renderer/next/skills/agent-derive.js (pure): rows(read) -> the view model of the two cards and the redo sheet, with no arithmetic on
//     skills beyond joining by task id (used / planned / unused / redo come from the board's tasks[].skills as they are).
// Fixtures: the phase 1 contract sample (scripts/fixtures/skills-agent/skills-publisher-sample.json) and a phase 4 shaped state.
//   node scripts/check-skills-agent.mjs   (exit 1 on any failure)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardState, emptyBoardState, longBoardState, inventorySample } from './fixtures/skills-agent/board.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, name, detail) => { if (c) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name}${detail !== undefined ? '  ' + JSON.stringify(detail) : ''}`); } };
const load = async (rel) => { try { return await import(new URL(rel, import.meta.url)); } catch (e) { ok(false, `import ${rel}`, (e && e.message) || String(e)); return {}; } };

const { createAgentSkills, redoText, INVENTORY_MAX_BYTES } = await load('../src/main/agent-skills.mjs');
const D = await load('../src/renderer/next/skills/agent-derive.js');
const { TABLES } = await load('../src/renderer/i18n.js');

// ---------- a fake world: board reader, live board, bridge fetch, relay ----------
function world({ owner = true, status = { configured: true, locked: false, mode: 'live' }, state = boardState(), stateOk = true, inv = inventorySample(), invStatus = 200, invText = null, port = 45123, noLength = false } = {}) {
  const calls = { fetch: [], relay: [], getState: [], logs: [] };
  const w = {
    calls,
    set: (k, v) => { opts[k] = v; },
  };
  const opts = { status, state, stateOk, inv, invStatus, invText, port };
  const boardReader = { getState: async (o) => { calls.getState.push(o || null); return opts.stateOk ? { ok: true, state: opts.state } : { ok: false, reason: 'offline' }; } };
  const liveBoard = { status: () => opts.status, bridgePort: async () => opts.port, bridgeHeaders: async () => ({ 'x-zumi-bridge-token': 'secret-test' }) };
  const fetchImpl = async (url, init = {}) => {
    calls.fetch.push({ url, method: init.method || 'GET', headers: init.headers || {}, redirect: init.redirect });
    const text = opts.invText != null ? opts.invText : JSON.stringify(opts.inv);
    return { status: opts.invStatus, ok: opts.invStatus === 200, headers: { get: (h) => (h === 'content-length' ? (noLength ? null : String(Buffer.byteLength(text))) : 'application/json') }, text: async () => text };
  };
  const relay = async (body) => { calls.relay.push(JSON.parse(JSON.stringify(body))); await new Promise((r) => setTimeout(r, 20)); return w.relayAnswer || { status: 200, text: '{"ok":true}' }; };
  w.host = createAgentSkills ? createAgentSkills({ ownerBuild: owner, boardReader, liveBoard, fetchImpl, relay, log: (m) => calls.logs.push(m) }) : null;
  return w;
}

// ---------- 1. the read op ----------
if (createAgentSkills) {
  {
    const w = world({ owner: false });
    const r = await w.host.read();
    ok(r.ok === false && r.reason === 'not_owner_build' && w.calls.fetch.length === 0 && w.calls.getState.length === 0, 'read: a public build answers not_owner_build and reads nothing (no state read, no fetch)', r);
  }
  {
    const w = world();
    const r = await w.host.read();
    ok(r.ok === true && r.board.ok === true && r.inventory.ok === true, 'read: owner build, live board -> board ok and inventory ok', { board: r.board, inv: r.inventory && r.inventory.ok });
    ok(w.calls.fetch.length === 1 && w.calls.fetch[0].url === 'http://127.0.0.1:45123/api/v1/skills' && w.calls.fetch[0].method === 'GET', 'read: exactly one fetch, GET http://127.0.0.1:<bridge port>/api/v1/skills', w.calls.fetch);
    ok(w.calls.fetch[0].headers['x-zumi-bridge-token'] === 'secret-test' && w.calls.fetch[0].redirect === 'error', 'read: the bridge caller header is added and a redirect is an error', { h: Object.keys(w.calls.fetch[0].headers), r: w.calls.fetch[0].redirect });
    const doc = r.inventory.doc;
    ok(doc.machines.length === 3 && doc.skills.length === 6 && doc.types.length === 3, 'read: the inventory document is served as published (3 machines, 6 skills, 3 types)', { m: doc.machines.length, s: doc.skills.length, t: doc.types.length });
    ok(doc.machines[1].reach.status === 'offline' && doc.machines[1].reach.since === '2026-11-21T23:40:00.000Z' && doc.machines[2].scanned_at === null && doc.machines[2].count === null, 'read: offline (since) and never-scanned (null) machines pass through unchanged');
    const w42 = r.tasks.find((t) => t.id === 'W-42');
    ok(w42 && w42.title === 'Skills in the Zumi app' && w42.status === 'doing' && w42.skills.unused.join() === 'to-spec' && w42.skills.used.map((u) => u.name).join() === 'tdd,codebase-design', 'read: tasks[].skills pass through as the board derived them (no recount)', w42 && w42.skills);
    ok(w42.reports.length === 2 && w42.reports[0].id === 'fb-9000' && w42.reports[0].by === 'cos' && w42.reports[0].first === 'Chốt: phase 4 xong trên bảng thử.' && w42.reports[0].skills.used.join() === 'tdd,codebase-design', 'read: reports newest first with date, lane, first line and skills', w42.reports);
    ok(w42.reports[1].first === 'Giao phase 4', 'read: the first line drops markdown decoration (## Giao phase 4)', w42.reports[1].first);
    const t31 = r.tasks.find((t) => t.id === 'T-31');
    ok(t31.reports.length === 1, 'read: a message without a skills field is not a report', t31.reports);
    ok(r.tasks.find((t) => t.id === 'V-03').skills === null, 'read: a task with no skills field reads skills: null (chưa báo)');
    ok(r.tasks.find((t) => t.id === 'C-54').skills.redo.names.join() === 'tdd', 'read: the redo marker passes through');
    const keys = Object.keys(r.tasks[0]).sort().join();
    ok(keys === 'health,id,lane,reports,skills,status,title', 'read: a task carries only the fields the view needs (no now/next/steps/body)', keys);
  }
  {
    const w = world({ status: { configured: false, locked: true, mode: 'local' } });
    const r = await w.host.read();
    ok(r.ok && r.inventory.ok === false && r.inventory.reason === 'unconfigured' && w.calls.fetch.length === 0 && r.tasks.length === 6, 'read offline: board not set up -> inventory unconfigured, no fetch, the task card still has its rows (mirror state)', { inv: r.inventory, f: w.calls.fetch.length });
  }
  for (const [st, reason] of [[{ configured: true, locked: true, mode: 'live' }, 'locked'], [{ configured: true, locked: false, mode: 'local' }, 'not_live'], [{ configured: true, locked: false, mode: 'live', authRejected: true }, 'auth_rejected']]) {
    const w = world({ status: st });
    const r = await w.host.read();
    ok(r.inventory.ok === false && r.inventory.reason === reason && w.calls.fetch.length === 0, `read: board ${reason} -> inventory ${reason}, no fetch`, r.inventory);
  }
  {
    const w = world({ stateOk: false, status: { configured: false, locked: true, mode: 'local' } });
    const r = await w.host.read();
    ok(r.ok && r.board.ok === false && r.board.reason === 'offline' && r.tasks.length === 0, 'read: no state -> board reason, no rows', r.board);
  }
  for (const [o, reason, label] of [
    [{ invStatus: 503, invText: '{"error":"skills_unreadable"}' }, 'http_503', 'a 503 from the board'],
    [{ invText: '{not json' }, 'bad_doc', 'not JSON'],
    [{ invText: '{"schema":1,"machines":{}}' }, 'bad_doc', 'machines not an array'],
    [{ invText: JSON.stringify({ ...inventorySample(), pad: 'x'.repeat(INVENTORY_MAX_BYTES) }) }, 'too_large', 'over 256 KB'],
    [{ invText: JSON.stringify({ ...inventorySample(), pad: 'x'.repeat(INVENTORY_MAX_BYTES) }), noLength: true }, 'too_large', 'over 256 KB with no content-length (a chunked answer)'],
    [{ invText: '{"schema":1,"generated_at":null,"machines":[],"skills":[],"types":[],"reason":"no_skills_file"}' }, 'no_skills_file', 'the board has no file yet'],
  ]) {
    const w = world(o);
    const r = await w.host.read();
    ok(r.ok && r.inventory.ok === false && r.inventory.reason === reason && r.tasks.length === 6, `read: inventory ${label} -> ${reason}, tasks still listed`, r.inventory);
  }
  {
    const inv = inventorySample();
    inv.skills.push({ name: '/evil', plain: 'x', plain_ok: true, source: 'user', on: ['main'], user_only: false, quarantined: false });
    inv.skills.push({ name: 'UPPER', plain: 'x', plain_ok: true, source: 'user', on: ['main'], user_only: false, quarantined: false });
    inv.skills[0].plain = 'p'.repeat(5000); inv.skills[0].extra = '<script>'; inv.skills[1].on = ['main', '../x', 7];
    const w = world({ inv });
    const r = await w.host.read();
    const names = r.inventory.doc.skills.map((s) => s.name);
    ok(!names.includes('/evil') && !names.includes('UPPER') && names.length === 6, 'read: a skill whose name breaks the contract grammar is dropped', names);
    ok(r.inventory.doc.skills[0].plain.length <= 300 && !('extra' in r.inventory.doc.skills[0]) && r.inventory.doc.skills[1].on.join() === 'main', 'read: plain capped at 300, unknown fields dropped, bad machine ids dropped', { len: r.inventory.doc.skills[0].plain.length, on: r.inventory.doc.skills[1].on });
  }
  {
    const w = world({ state: longBoardState(400) });
    const r = await w.host.read();
    ok(r.tasks.length === 406 && r.tasks.every((t) => t.reports.length <= 12), 'read: a long board keeps every task; reports capped at 12 per task', r.tasks.length);
  }

  // ---------- 2. the redo write ----------
  const base = { task_id: 'W-42', names: ['to-spec', 'tdd'], note: 'phần đặc tả', draft_id: 'draft-0001-aaaa' };
  {
    const w = world();
    await w.host.read();
    const r = await w.host.redo(base);
    ok(r.ok === true && w.calls.relay.length === 1, 'redo: one ok send = exactly one relay call', { r, n: w.calls.relay.length });
    const b = w.calls.relay[0] || {};
    ok(b.target_id === 'W-42' && b.data && b.data.kind === 'note' && b.request_id === 'skills-redo-draft-0001-aaaa' && Object.keys(b).sort().join() === 'data,request_id,target_id' && Object.keys(b.data).sort().join() === 'kind,text',
      'redo: the body is { target_id, data: { kind: note, text }, request_id: skills-redo-<draft> } and nothing else', b);
    ok(b.data && b.data.text === 'Làm lại với skill: to-spec, tdd\nphần đặc tả', 'redo: the text is the canonical line, then the note on the next line', b.data && b.data.text);
    ok(w.calls.fetch.length === 1, 'redo: no fetch of its own (the relay is the only write path)', w.calls.fetch.length);
    ok(w.calls.getState.some((o) => o && o.maxAgeMs === 0), 'redo: a forced state read follows the write (the row shows the marker)', w.calls.getState);
    ok(!w.calls.logs.join('\n').includes('phần đặc tả') && !w.calls.logs.join('\n').includes('to-spec'), 'redo: the log holds no note text and no skill names', w.calls.logs);
  }
  ok(redoText && redoText(['tdd'], '') === 'Làm lại với skill: tdd', 'redoText: no note -> the line alone');
  {
    const w = world();
    await w.host.read();
    const [a, b] = await Promise.all([w.host.redo(base), w.host.redo(base)]);
    ok(a.ok === true && b.ok === false && b.reason === 'in_flight' && w.calls.relay.length === 1, 'redo: a double click is one note (the second is in_flight)', { a, b, n: w.calls.relay.length });
    const [c, d] = await Promise.all([w.host.redo({ ...base, draft_id: 'draft-0002-bbbb' }), w.host.redo({ ...base, draft_id: 'draft-0003-cccc' })]);
    ok(c.ok === true && d.ok === false && d.reason === 'in_flight' && w.calls.relay.length === 2, 'redo: two drafts on the same task at once: one note, the other in_flight', { c, d, n: w.calls.relay.length });
  }
  {
    const w = world({ owner: false });
    const r = await w.host.redo(base);
    ok(r.ok === false && r.reason === 'not_owner_build' && w.calls.relay.length === 0, 'redo: a public build refuses, nothing relayed', r);
  }
  for (const [st, reason] of [[{ configured: true, locked: true, mode: 'live' }, 'locked'], [{ configured: false, locked: true, mode: 'local' }, 'locked'], [{ configured: true, locked: false, mode: 'local' }, 'locked'], [{ configured: true, locked: false, mode: 'live', authRejected: true }, 'auth_rejected']]) {
    const w = world({ status: st });
    await w.host.read();
    const r = await w.host.redo(base);
    ok(r.ok === false && r.reason === reason && w.calls.relay.length === 0, `redo: board ${JSON.stringify(st)} -> ${reason}, nothing relayed`, r);
  }
  for (const [patch, reason, label] of [
    [{ task_id: 'NOPE-1' }, 'bad_request', 'a task not on the board'],
    [{ task_id: '../x' }, 'bad_request', 'a task id with a path'],
    [{ draft_id: 'X' }, 'bad_request', 'a short draft id'],
    [{ draft_id: 'UPPER-CASE-1' }, 'bad_request', 'an uppercase draft id'],
    [{ names: [] }, 'bad_names', 'no skill picked'],
    [{ names: ['/tdd'] }, 'bad_names', 'a leading slash'],
    [{ names: ['TDD'] }, 'bad_names', 'an uppercase name'],
    [{ names: ['tdd', 'tdd'] }, 'bad_names', 'a duplicate'],
    [{ names: Array.from({ length: 13 }, (_, i) => `s${i}`) }, 'bad_names', '13 names'],
    [{ names: ['web-unblock'] }, 'bad_names', 'a quarantined skill'],
    [{ names: ['not-installed-anywhere'] }, 'bad_names', 'a name the inventory does not list'],
    [{ names: 'tdd' }, 'bad_names', 'names not an array'],
    [{ note: 'n'.repeat(301) }, 'bad_text', 'a 301-character note (never cut)'],
    [{ note: 'Skill đã dùng: tdd' }, 'bad_text', 'a note that is a used line'],
    [{ note: '**Làm lại với skill:** code-review' }, 'bad_text', 'a note that is a second redo line'],
    [{ note: 7 }, 'bad_text', 'a note that is not a string'],
  ]) {
    const w = world();
    await w.host.read();
    const r = await w.host.redo({ ...base, ...patch });
    ok(r.ok === false && r.reason === reason && w.calls.relay.length === 0, `redo refused: ${label} -> ${reason}, nothing relayed`, r);
  }
  {
    const w = world();
    await w.host.read();
    const r = await w.host.redo({ ...base, note: '  one\nnote\r\n  line  ' });
    ok(r.ok && w.calls.relay[0].data.text === 'Làm lại với skill: to-spec, tdd\none note line', 'redo: a pasted note folds to one line', w.calls.relay[0] && w.calls.relay[0].data.text);
  }
  {
    const w = world({ invStatus: 503, invText: '{}' });
    await w.host.read();
    const r = await w.host.redo({ ...base, names: ['to-spec'] });
    ok(r.ok === true, 'redo: with the inventory unreadable, a grammar-valid name of the task is accepted', r);
    const twelve = Array.from({ length: 12 }, (_, i) => `s${i}`);
    const r12 = await w.host.redo({ ...base, names: twelve, draft_id: 'draft-0012-aaaa' });
    const r13 = await w.host.redo({ ...base, names: [...twelve, 's12'], draft_id: 'draft-0013-aaaa' });
    ok(r12.ok === true && r13.ok === false && r13.reason === 'bad_names' && w.calls.relay.length === 2, 'redo: 12 names pass, 13 are refused (the line grammar cap), nothing relayed for 13', { r12, r13 });
  }
  {
    const w = world();
    const r = await w.host.redo(base);
    ok(r.ok === true && w.calls.relay.length === 1, 'redo: before any read, the host reads the state itself to know the task', r);
  }
  for (const [ans, want] of [[{ status: 200, text: '{"ok":true}' }, { ok: true }], [{ status: 409, text: '{"error":"request_id_reused"}' }, { ok: true }], [{ status: 423, text: '{"error":"locked"}' }, { ok: false, reason: 'locked' }], [{ status: 401, text: '{"error":"unauthorized"}' }, { ok: false, reason: 'auth_rejected' }], [{ status: 403, text: '{"error":"forbidden_op"}' }, { ok: false, reason: 'failed' }], [{ status: 502, text: 'x' }, { ok: false, reason: 'failed' }]]) {
    const w = world();
    w.relayAnswer = ans;
    await w.host.read();
    const r = await w.host.redo(base);
    ok(r.ok === want.ok && (want.ok || r.reason === want.reason), `redo: board answer ${ans.status} ${ans.text} -> ${JSON.stringify(want)} (a reused request id is the same note, already sent)`, r);
  }
  {
    const src = fs.readFileSync(path.join(ROOT, 'src/main/agent-skills.mjs'), 'utf8');
    ok(!/['"](ask\.answer|inbox\.submit|task\.update|step\.update|ping\.send)['"]/.test(src) && !/relay\(\s*['"]/.test(src), 'source: the host never names a board op (the caller fixes feedback.add); only relay(body)');
    ok(!/innerHTML|eval\(|new Function/.test(src), 'source: no innerHTML / eval in the host');
  }
}

// ---------- 3. the pure view model ----------
const readOf = (state = boardState(), inv = { ok: true, doc: inventorySample() }) => ({ ok: true, board: { ok: true, reason: null }, inventory: inv, tasks: hostTasks(state) });
// the host projection, recomputed independently here from the fixture (a known-good literal mapping, not the host's code)
function hostTasks(state) {
  return state.tasks.map((t) => ({ id: t.id, title: t.title, lane: t.lane, status: t.status, health: t.health, skills: t.skills || null,
    reports: state.messages.filter((m) => m.task_id === t.id && m.skills).sort((a, b) => b.ts.localeCompare(a.ts)).map((m) => ({ id: m.id, at: m.ts, by: m.author.lane || m.author.name, first: m.body.split('\n')[0], skills: m.skills })) }));
}
if (D.agentView) {
  const v = D.agentView(readOf());
  ok(v.tasks.open.map((r) => r.id).join() === 'C-54,W-42,T-31,H-04,V-03', 'rows: order = redo pending, then unused planned, then doing, then the rest; closed apart', v.tasks.open.map((r) => r.id));
  ok(v.tasks.closed.map((r) => r.id).join() === 'OSS-02' && v.tasks.closedCount === 1, 'rows: closed tasks sit behind "Xem việc đã đóng"', v.tasks.closed.map((r) => r.id));
  const w42 = v.tasks.open.find((r) => r.id === 'W-42');
  ok(w42.chips.map((c) => `${c.name}:${c.kind}`).join() === 'tdd:used,codebase-design:used,to-spec:planned', 'chips: used solid, planned-not-used outlined', w42.chips);
  ok(w42.state === 'reported' && w42.lastAt === '2026-11-23T16:00:00.000Z', 'rows: last report date from last_at', w42);
  ok(v.tasks.open.find((r) => r.id === 'H-04').state === 'none_fit', 'rows: used [] with a last_at -> "không skill nào hợp"');
  ok(v.tasks.open.find((r) => r.id === 'V-03').state === 'unreported' && v.tasks.open.find((r) => r.id === 'V-03').chips.length === 0, 'rows: no skills field -> "chưa báo", no chips');
  ok(v.tasks.open.find((r) => r.id === 'C-54').redo.names.join() === 'tdd', 'rows: the redo marker shows on its row');

  const inv = v.inventory;
  ok(inv.ok && inv.machines.map((m) => `${m.id}:${m.label}:${m.status}`).join() === 'main:Máy 1:ok,spare:Máy 2:offline,laptop:Máy 3:error', 'library: machine labels come from the registry (Máy 1/2/3), status per machine', inv.machines);
  ok(inv.groups.map((g) => g.label).join('|') === 'Sửa lỗi|Viết đặc tả|Soát mã|' && inv.groups[3].other === true, 'library: grouped by task type in SKILL-MAP order, then the skills of no type ("Khác")', inv.groups.map((g) => g.label));
  ok(inv.groups[3].rows.map((r) => r.name).join() === 'web-unblock', 'library: a skill of no type goes to the other group', inv.groups[3].rows.map((r) => r.name));
  const tdd = inv.groups[0].rows.find((r) => r.name === 'tdd');
  ok(tdd.machines.map((m) => `${m.label}:${m.on}`).join() === 'Máy 1:true,Máy 2:true,Máy 3:false', 'library: one dot per machine, filled where installed', tdd.machines);
  const toSpec = inv.groups[1].rows.find((r) => r.name === 'to-spec');
  ok(toSpec.userOnly === true && toSpec.plainOk === false, 'library: tags user_only and the missing plain line');
  ok(inv.groups[3].rows[0].quarantined === true, 'library: tag quarantined');
  const q = D.agentView(readOf(), { query: 'loi' }).inventory;
  ok(q.groups.flatMap((g) => g.rows.map((r) => r.name)).join() === 'diagnosing-bugs,code-review', 'search: accent-insensitive over the plain line ("loi" finds both lines with "lỗi")', q.groups.map((g) => g.rows.map((r) => r.name)));
  ok(D.agentView(readOf(), { query: 'SUPERPOWERS' }).inventory.groups.flatMap((g) => g.rows).map((r) => r.name).join() === 'superpowers:brainstorming', 'search: case-insensitive over the name');
  ok(D.agentView(readOf(), { query: 'zzz' }).inventory.matched === 0, 'search: no match -> matched 0 (the card says so)');

  const off = D.agentView(readOf(boardState(), { ok: false, reason: 'not_live' }));
  ok(off.inventory.ok === false && off.inventory.reason === 'not_live' && off.tasks.open.length === 5, 'offline: the library says it cannot be read; the task card still works');
  const empty = D.agentView({ ok: true, board: { ok: true, reason: null }, inventory: { ok: false, reason: 'no_skills_file' }, tasks: hostTasks(emptyBoardState()) });
  ok(empty.tasks.open.length === 1 && empty.tasks.open[0].state === 'unreported' && empty.inventory.reason === 'no_skills_file', 'empty: a task with no report reads "chưa báo"; no inventory yet');
  const none = D.agentView({ ok: true, board: { ok: false, reason: 'offline' }, inventory: { ok: false, reason: 'unconfigured' }, tasks: [] });
  ok(none.tasks.open.length === 0 && none.board.ok === false, 'empty: no board -> no rows and the board reason');
  const long = D.agentView(readOf(longBoardState(200)));
  ok(long.tasks.open.length === 205, 'long list: every open task is a row (the card scrolls)', long.tasks.open.length);

  // redo sheet
  const sheet = D.redoChoices(w42, inv);
  const items = sheet.groups.flatMap((g) => g.items);
  ok(items.filter((i) => i.checked).map((i) => i.name).join() === 'to-spec', 'sheet: pre-ticked = planned but not used', items.filter((i) => i.checked));
  ok(items.filter((i) => i.name === 'tdd').every((i) => i.used === true), 'sheet: already used is tagged "đã dùng"');
  ok(items.filter((i) => i.name === 'web-unblock').every((i) => i.disabled === true), 'sheet: quarantined is disabled');
  const noInv = D.redoChoices(w42, off.inventory);
  ok(noInv.fallback === true && noInv.groups.flatMap((g) => g.items).map((i) => i.name).join() === 'tdd,codebase-design,to-spec', 'sheet: library unreadable -> the task\'s own skills only', noInv.groups);
  ok(D.picked(['to-spec', 'to-spec', 'tdd']).join() === 'to-spec,tdd' && D.MAX_PICK === 12, 'sheet: picks are unique, at most 12');

  // the switch
  ok(D.agentSwitchState(undefined, null) === 'hidden' && D.agentSwitchState({ read: () => {} }, null) === 'hidden', 'switch: hidden when the host has no read and redo op (Electron, an older Tauri preview)');
  ok(D.agentSwitchState({ read: () => {}, redo: () => {} }, { ok: false, reason: 'not_owner_build' }) === 'hidden', 'switch: hidden when the host says not_owner_build');
  ok(D.agentSwitchState({ read: () => {}, redo: () => {} }, { ok: true }) === 'shown' && D.agentSwitchState({ read: () => {}, redo: () => {} }, null) === 'shown', 'switch: shown in an owner build with the op (before or after the first read)');
}

// ---------- 3b. the Tauri wiring: the one pinned transport, the op fixed by the caller ----------
{
  const { bridgeSkillsFetch } = await load('../tauri/sidecar/egress.mjs');
  if (bridgeSkillsFetch) {
    const hits = [];
    const f = bridgeSkillsFetch(async (url, init) => { hits.push({ url, init }); return { status: 200 }; }, async () => 45123, async () => ({ 'x-zumi-bridge-token': 's' }));
    const good = await f('http://127.0.0.1:45123/api/v1/skills', { method: 'GET', headers: { a: '1' } });
    ok(good.status === 200 && hits.length === 1 && hits[0].init.redirect === 'error' && hits[0].init.headers['x-zumi-bridge-token'] === 's' && hits[0].init.method === 'GET', 'egress: the exact skills URL on the current bridge port passes, GET, bridge headers added, redirect an error', hits[0] && { r: hits[0].init.redirect, m: hits[0].init.method });
    const bad = ['http://127.0.0.1:45123/api/v1/state', 'http://127.0.0.1:45124/api/v1/skills', 'http://localhost:45123/api/v1/skills', 'https://127.0.0.1:45123/api/v1/skills', 'http://127.0.0.1:45123/api/v1/skills?x=1', 'http://127.0.0.1:45123/api/v1/skills#a', 'http://u@127.0.0.1:45123/api/v1/skills', 'http://127.0.0.1:45123/api/v1/skills/../state'];
    const leaked = [];
    for (const u of bad) { try { await f(u, {}); leaked.push(u); } catch (e) { if (!/egress_closed/.test(String(e && e.message))) leaked.push(u); } }
    try { await f('http://127.0.0.1:45123/api/v1/skills', { method: 'POST' }); leaked.push('POST'); } catch { /* closed */ }
    ok(leaked.length === 0 && hits.length === 1, 'egress: every other URL, port, scheme, query and a POST end in egress_closed with no call', leaked);
    const f0 = bridgeSkillsFetch(async () => ({ status: 200 }), async () => null, async () => ({}));
    let closed = false; try { await f0('http://127.0.0.1:45123/api/v1/skills'); } catch { closed = true; }
    ok(closed, 'egress: no bridge port -> closed');
  }
  const main = fs.readFileSync(path.join(ROOT, 'tauri/sidecar/main.mjs'), 'utf8');
  ok(/relay: ownerAdmin \? \(body\) => boardHost\.liveBoard\.relay\('feedback\.add', body\) : null/.test(main), 'sidecar: the redo relay is feedback.add fixed in main.mjs, owner flavour only (null otherwise)');
  ok(/'agentSkills\.read': \(\) => agentSkills\.read\(\)/.test(main) && /'agentSkills\.redo': \(input\) => agentSkills\.redo\(input\)/.test(main) && /ownerBuild: ownerAdmin/.test(main), 'sidecar: agentSkills.read / agentSkills.redo are served, ownerBuild from the flavour');
  const inv = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/migration/api-inventory.json'), 'utf8'));
  const names = (inv.apis || []).filter((a) => a && String(a.name).startsWith('agentSkills.')).map((a) => `${a.name}:${a.kind}`).sort();
  ok(names.join() === 'agentSkills.read:invoke,agentSkills.redo:invoke', 'inventory: exactly agentSkills.read and agentSkills.redo, both invokes (no event, no third name)', names);
}
{
  const a = fs.readFileSync(path.join(ROOT, 'vendor/laneboard/public/machines.js'));
  const b = fs.readFileSync(path.join(ROOT, 'src/renderer/next/skills/vendor/machines.js'));
  ok(a.equals(b), 'registry: src/renderer/next/skills/vendor/machines.js is a byte-exact copy of the board machine registry (re-copy after a Laneboard re-pin)');
}

// ---------- 4. i18n: every key the view uses exists in en / vi / zh ----------
if (TABLES) {
  const src = ['src/renderer/next/skills/agent-view.js', 'src/renderer/next/skills/agent-sheet.js', 'src/renderer/next/skills/agent-derive.js', 'src/renderer/next/skills/page.js'].map((f) => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch { return ''; } }).join('\n');
  const used = [...new Set([...src.matchAll(/['"`](skills\.agent\.[a-zA-Z0-9_.]+)['"`]/g)].map((m) => m[1]))];
  ok(used.length >= 30, `i18n: the Agent view names its strings as skills.agent.* keys (${used.length})`, used.length);
  const missing = ['en', 'vi', 'zh'].flatMap((l) => used.filter((k) => !(k in TABLES[l])).map((k) => `${l}:${k}`));
  ok(missing.length === 0, 'i18n: every skills.agent.* key the view uses is in en, vi and zh', missing);
  const view = ['agent-view.js', 'agent-sheet.js'].map((f) => { try { return fs.readFileSync(path.join(ROOT, 'src/renderer/next/skills', f), 'utf8'); } catch { return ''; } });
  const html = view.flatMap((v) => [...v.matchAll(/innerHTML\s*=\s*([^;]+);/g)].map((m) => m[1].trim()));
  ok(view.every((v) => v.length > 0) && html.every((h) => /^[A-Z_]+$/.test(h)) && !view.some((v) => /insertAdjacentHTML|outerHTML\s*=|document\.write/.test(v)), 'agent-view / agent-sheet: innerHTML only ever takes a static constant (every board or inventory text goes through textContent)', html);
}

console.log(`\n${fail ? 'FAIL' : 'PASS'} check-skills-agent: ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
