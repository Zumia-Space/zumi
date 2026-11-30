// Agent skills host (W-42 phase 5, FABLE-SKILLS-IN-APP-PLAN sections 5 and 6): the Skills tab's owner-only Agent view. Host only: no
// `electron` import, no default transport; the Tauri sidecar builds it (tauri/sidecar/main.mjs) and hands it the reader, the live board, a
// fetch pinned to the one route, and the relay with its op already fixed to feedback.add.
//   read()  -> the board state the shared reader already holds (tasks[].skills and messages[].skills as the board derived them, never
//              recomputed here) plus the inventory side document, GET /api/v1/skills, through the live bridge only (a mirror has no
//              inventory: the card says so and the task card still works).
//   redo(i) -> exactly one owner note, `Làm lại với skill: a, b` and the optional note line, on that task. Nothing else is called: no
//              dispatch, no model, no paid service. Refused before any network call unless the board is live, signed in and unlocked.
// Logging: ids, counts and reason codes only; never a note, a skill name or a message body.

export const INVENTORY_MAX_BYTES = 256 * 1024;   // the board refuses a bigger file (x-max-bytes in schema/v1/skills.json); so does this reader
export const MAX_NAMES = 12;                     // the line grammar's cap (test/fixtures/skill-lines.json)
export const NOTE_MAX = 300;                     // plan section 6: one optional note line of 300 characters, refused when longer, never cut
// The canonical redo line of the contract (plan section 3, line grammar). Always Vietnamese: it is board data the owner reads in the thread.
const REDO_LABEL = 'Làm lại với skill';
const NAME = /^[a-z0-9][a-z0-9:_-]{0,63}$/;
const MACHINE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DRAFT_ID = /^[a-z0-9-]{8,40}$/;
const REASON = /^[a-z0-9_]{1,32}$/;
// A line the board reads as a skills line (planned / used / redo, both languages, markdown decoration tolerated). A note must not be one:
// a second redo line would win over the picked names (last line wins), and a used line in an owner note is noise.
const SKILL_LINE = /^[\s>*_#-]*(skill dự kiến|skill đã dùng|làm lại với skill|skills planned|skills used|redo with skills)[\s*_]*[:：]/iu;
const FETCH_TIMEOUT_MS = 8000;
const REPORTS_PER_TASK = 12;
const FIRST_LINE_MAX = 160;
const STATUS_WORD = /^[a-z_]{1,24}$/;

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const iso = (v) => (typeof v === 'string' && v.length >= 10 && v.length <= 40 ? v : null);
const names = (v) => arr(v).filter((n) => typeof n === 'string' && NAME.test(n));
const chars = (s) => Array.from(String(s)).length;

/** The canonical note text: the redo line, then the note on its own line when there is one. */
export function redoText(list, note = '') {
  return `${REDO_LABEL}: ${list.join(', ')}${note ? `\n${note}` : ''}`;
}

// ---------- inventory: validated at this boundary, only the fields the view shows ----------
function cleanMachine(m) {
  if (!isObj(m) || typeof m.id !== 'string' || !MACHINE.test(m.id)) return null;
  const r = isObj(m.reach) ? m.reach : {};
  const status = ['ok', 'offline', 'error'].includes(r.status) ? r.status : 'error';
  return {
    id: m.id, scanned_at: iso(m.scanned_at), count: Number.isInteger(m.count) && m.count >= 0 ? m.count : null,
    reach: { status, checked_at: iso(r.checked_at), ...(iso(r.since) ? { since: r.since } : {}), ...(typeof r.msg === 'string' ? { msg: r.msg.slice(0, 200) } : {}) },
  };
}
function cleanSkill(s) {
  if (!isObj(s) || typeof s.name !== 'string' || !NAME.test(s.name)) return null;
  return {
    name: s.name, plain: str(s.plain, 300), plain_ok: s.plain_ok === true, source: str(s.source, 80),
    on: arr(s.on).filter((id) => typeof id === 'string' && MACHINE.test(id)).slice(0, 12), user_only: s.user_only === true, quarantined: s.quarantined === true,
  };
}
/** text -> { ok:true, doc } | { ok:false, reason }. */
function parseInventory(text) {
  if (Buffer.byteLength(text) > INVENTORY_MAX_BYTES) return { ok: false, reason: 'too_large' };
  let j;
  try { j = JSON.parse(text); } catch { return { ok: false, reason: 'bad_doc' }; }
  if (!isObj(j)) return { ok: false, reason: 'bad_doc' };
  if (j.reason === 'no_skills_file') return { ok: false, reason: 'no_skills_file' };   // the board's own empty document: nothing published yet
  if (![j.machines, j.skills, j.types].every(Array.isArray)) return { ok: false, reason: 'bad_doc' };
  const skills = j.skills.slice(0, 1000).map(cleanSkill).filter(Boolean);
  const types = j.types.slice(0, 100).filter(isObj).map((t) => ({ label: str(t.label, 60), skills: names(t.skills).slice(0, 64) })).filter((t) => t.label);
  return { ok: true, doc: { generated_at: iso(j.generated_at), machines: j.machines.slice(0, 12).map(cleanMachine).filter(Boolean), skills, types } };
}

// ---------- board state: the task fields the view needs, skills as the board derived them ----------
function cleanTaskSkills(s) {
  if (!isObj(s)) return null;
  const used = arr(s.used).filter((u) => isObj(u) && typeof u.name === 'string' && NAME.test(u.name)).map((u) => ({ name: u.name, at: iso(u.at) }));
  const redo = isObj(s.redo) ? { at: iso(s.redo.at), names: names(s.redo.names) } : null;
  return { used, planned: names(s.planned), unused: names(s.unused), last_at: iso(s.last_at), redo };
}
function cleanLineSkills(s) {
  const out = {};
  for (const k of ['used', 'planned', 'redo']) if (Array.isArray(s[k])) out[k] = names(s[k]);
  return out;
}
/** The first line of a message that says something: markdown decoration dropped, the skills lines skipped (they show as chips). */
function firstLine(body) {
  for (const raw of String(body || '').split(/\r?\n/)) {
    const line = raw.replace(/^[\s>*_#-]+/, '').trim();
    if (line && !SKILL_LINE.test(raw)) return line.slice(0, FIRST_LINE_MAX);
  }
  return '';
}
function reportsByTask(messages) {
  const by = new Map();
  for (const m of arr(messages)) {
    if (!isObj(m) || !isObj(m.skills) || typeof m.task_id !== 'string' || typeof m.ts !== 'string') continue;
    const a = isObj(m.author) ? m.author : {};
    const r = { id: str(m.id, 64), at: iso(m.ts), by: str(a.lane || a.name || a.role, 40), first: firstLine(m.body), skills: cleanLineSkills(m.skills) };
    if (!by.has(m.task_id)) by.set(m.task_id, []);
    by.get(m.task_id).push(r);
  }
  for (const list of by.values()) list.sort((x, y) => String(y.at).localeCompare(String(x.at)));
  return by;
}
function projectTasks(state) {
  const reports = reportsByTask(state.messages);
  return arr(state.tasks).filter((t) => isObj(t) && typeof t.id === 'string' && TASK_ID.test(t.id)).map((t) => ({
    id: t.id, title: str(t.title, 200) || t.id, lane: str(t.lane, 40), status: STATUS_WORD.test(String(t.status)) ? t.status : 'open',
    health: STATUS_WORD.test(String(t.health)) ? t.health : 'grey', skills: cleanTaskSkills(t.skills), reports: (reports.get(t.id) || []).slice(0, REPORTS_PER_TASK),
  }));
}

/** The relay's { status, text } -> { ok } | { ok:false, reason }. A reused request id is this same note, already on the board. */
function redoOutcome({ status, text } = {}) {
  let json = null;
  try { json = JSON.parse(String(text ?? '')); } catch { /* not json */ }
  const err = (json && json.error) || '';
  if (status === 200 && (!json || json.ok !== false)) return { ok: true };
  if (err === 'request_id_reused') return { ok: true };
  if (err === 'locked') return { ok: false, reason: 'locked' };
  if (status === 401 || err === 'auth_rejected' || err === 'unauthorized') return { ok: false, reason: 'auth_rejected' };
  return { ok: false, reason: 'failed', code: err || `http_${Number(status) || 0}` };
}

/** Why the live bridge cannot be used now, or null. Same order and words as board-reader.mjs fetchFromBridge. */
function liveReason(liveBoard) {
  const st = liveBoard.status() || {};
  if (!st.configured) return 'unconfigured';
  if (st.locked) return 'locked';
  if (st.authRejected) return 'auth_rejected';
  if (st.mode !== 'live') return 'not_live';
  return null;
}

/** GET /api/v1/skills on the live bridge only -> { ok:true, doc } | { ok:false, reason }. Never throws. */
async function fetchInventory(liveBoard, fetchImpl) {
  const why = liveReason(liveBoard);
  if (why) return { ok: false, reason: why };
  const port = await Promise.resolve().then(() => liveBoard.bridgePort()).catch(() => null);
  if (!port) return { ok: false, reason: 'not_live' };
  let res;
  try {
    res = await fetchImpl(`http://127.0.0.1:${port}/api/v1/skills`, { method: 'GET', headers: await liveBoard.bridgeHeaders(), redirect: 'error', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (e) { return { ok: false, reason: e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timeout' : 'offline' }; }
  if (res.status !== 200) return { ok: false, reason: `http_${Number(res.status) || 0}` };
  if (Number(res.headers.get('content-length')) > INVENTORY_MAX_BYTES) return { ok: false, reason: 'too_large' };
  let text;
  try { text = await res.text(); } catch (e) { return { ok: false, reason: e && e.name === 'TimeoutError' ? 'timeout' : 'offline' }; }
  return parseInventory(text);
}

/** The picked names: 1..12, the line grammar, unique, and (when the inventory is known) listed there and not quarantined. */
function namesOk(list, doc) {
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_NAMES) return false;
  if (!list.every((n) => typeof n === 'string' && NAME.test(n)) || new Set(list).size !== list.length) return false;
  if (!doc) return true;
  const known = new Map(doc.skills.map((s) => [s.name, s]));
  return list.every((n) => known.has(n) && !known.get(n).quarantined);
}

/** A redo input -> { reason } when it is refused before any board check, else { note } (folded to one line). */
function checkRedoInput(i, doc) {
  if (typeof i.draft_id !== 'string' || !DRAFT_ID.test(i.draft_id) || typeof i.task_id !== 'string' || !TASK_ID.test(i.task_id)) return { reason: 'bad_request' };
  if (!namesOk(i.names, doc)) return { reason: 'bad_names' };
  if (i.note !== undefined && i.note !== null && typeof i.note !== 'string') return { reason: 'bad_text' };
  const note = String(i.note || '').replace(/\s+/g, ' ').trim();
  if (chars(note) > NOTE_MAX || SKILL_LINE.test(note)) return { reason: 'bad_text' };
  return { note };
}

/**
 * @param {object} o
 * @param {boolean} o.ownerBuild                                        the owner flavour only; every other build answers not_owner_build
 * @param {{getState(o?: {maxAgeMs?: number}): Promise<{ok:boolean,state?:object,reason?:string}>}} o.boardReader  the reader chat already owns
 * @param {{status(): object, bridgePort(): Promise<number|null>, bridgeHeaders(): Promise<object>}} o.liveBoard
 * @param {(url: string, init: object) => Promise<{status:number, headers:{get(h:string):string|null}, text():Promise<string>}>} o.fetchImpl
 * @param {((body: object) => Promise<{status:number,text:string}>)|null} o.relay  feedback.add with the op fixed by the caller
 * @param {(line: string) => void} [o.log]
 */
export function createAgentSkills({ ownerBuild, boardReader, liveBoard, fetchImpl, relay = null, log = () => {} }) {
  let lastDoc = null;        // the last good inventory: the redo picker's quarantine and name check
  let taskIds = null;        // ids of the last state read: a redo names a task on the board
  const inFlight = new Set();   // draft ids and task ids with a note on its way

  async function readState(opts) {
    let r;
    try { r = await boardReader.getState(opts); } catch (e) { r = { ok: false, reason: e && e.name === 'TimeoutError' ? 'timeout' : 'offline' }; }
    if (!r || !r.ok || !isObj(r.state)) return { ok: false, reason: REASON.test(String(r && r.reason)) ? r.reason : 'offline', tasks: [] };
    const tasks = projectTasks(r.state);
    taskIds = new Set(tasks.map((t) => t.id));
    return { ok: true, reason: null, tasks };
  }

  /** read(): { ok:true, board:{ok, reason}, inventory:{ok, doc}|{ok:false, reason}, tasks:[...] } | { ok:false, reason:'not_owner_build' } */
  async function read() {
    if (ownerBuild !== true) return { ok: false, reason: 'not_owner_build' };
    const [st, inventory] = await Promise.all([readState(), fetchInventory(liveBoard, fetchImpl)]);
    if (inventory.ok) lastDoc = inventory.doc;
    log(`read tasks=${st.tasks.length} board=${st.ok ? 'ok' : st.reason} inventory=${inventory.ok ? `ok skills=${inventory.doc.skills.length}` : inventory.reason}`);
    return { ok: true, board: { ok: st.ok, reason: st.reason }, inventory, tasks: st.tasks };
  }

  /** One note on the board through the relay; the in-flight keys make a double click (or two sheets on one task) one note. */
  async function send(i, note) {
    const keys = [i.draft_id, `task:${i.task_id}`];
    if (keys.some((k) => inFlight.has(k))) return { ok: false, reason: 'in_flight' };
    keys.forEach((k) => inFlight.add(k));
    try {
      return redoOutcome(await relay({ target_id: i.task_id, data: { kind: 'note', text: redoText(i.names, note) }, request_id: `skills-redo-${i.draft_id}` }));
    } catch (e) { return { ok: false, reason: 'failed', code: e && e.name === 'TimeoutError' ? 'timeout' : 'offline' }; } finally { keys.forEach((k) => inFlight.delete(k)); }
  }

  /** redo({ task_id, names, note?, draft_id }) -> { ok:true } | { ok:false, reason: not_owner_build|bad_request|bad_names|bad_text|locked|auth_rejected|in_flight|failed } */
  async function redo(input) {
    if (ownerBuild !== true) return { ok: false, reason: 'not_owner_build' };
    const i = isObj(input) ? input : {};
    const checked = checkRedoInput(i, lastDoc);
    if (checked.reason) return { ok: false, reason: checked.reason };
    if (!relay) return { ok: false, reason: 'failed' };
    const why = liveReason(liveBoard);
    if (why) return { ok: false, reason: why === 'auth_rejected' ? 'auth_rejected' : 'locked' };
    if (!taskIds) await readState();
    if (!taskIds || !taskIds.has(i.task_id)) return { ok: false, reason: 'bad_request' };
    const out = await send(i, checked.note);
    log(`redo ${i.task_id} names=${i.names.length} note_len=${chars(checked.note)} -> ${out.ok ? 'ok' : `${out.reason}${out.code ? ` (${out.code})` : ''}`}`);
    if (out.ok) boardReader.getState({ maxAgeMs: 0 }).catch(() => null);   // a forced read: the row's redo marker comes from it
    return out.ok ? { ok: true } : { ok: false, reason: out.reason };
  }

  return { read, redo };
}
