// Desk host (T-31-DESK, CONTRACT-DESK.md sections 1-6): the I/O around desk-feed.mjs. Owner build only (agent-core creates it only then).
//   P3: on every good board read it loads the memo, runs the feed, writes the memo, and hands each item to speak to the scheduler as one
//       `desk` line.
//   P4: the fresh items are kept as bubbles for the page (desk.list, display only: never chat history, never memory); the waiting asks
//       become "Cần bạn" board cards (desk-cards.mjs window); a card's tap is written to the board by the commit registered on the card
//       store (ask.answer through createAskAnswerer, rev guarded, a fresh request id each attempt); "Hỏi lại" is desk.askback, the ONE
//       feedback.add writer (kind fixed to askback). After every write the desk asks for a forced read.
//
// Files: <dataDir>/desk-state.json (the memo, written atomically, local only). Cards live in the card store's own file.
// Logging (contract S6): ids, keys, kinds, revs, lengths, counts and reason codes only; never the say, the text, the question or the answer.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { deskFeed, isDeskState, speakable, clientTasksOf, isClientItem, shownItem } from './desk-feed.mjs';
import { answerDataOf, keyOfRef, reconcileBoardCards } from './desk-cards.mjs';
import { createAskAnswerer } from './hud-answer.mjs';
import { maskMoney } from './money-mask.mjs';

const BUBBLES_KEEP = 20;                       // the page shows the newest few; a restart starts empty (the memo keeps them from coming back)
const DRAFT_ID = /^[a-z0-9-]{8,40}$/;          // contract 6: the page's draft id; request_id = 'desk-' + draft_id
const TEXT_MAX = 500;                          // cards.mjs LIMITS.answerTextChars: longer is refused, never cut
const chars = (s) => Array.from(String(s)).length;

/** client-tasks.json -> the validated list, or null when the path is unset, missing, corrupt or malformed. */
export function readClientTasks(file) {
  if (!file) return null;
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  return clientTasksOf(j);
}

/** The relay's { status, text } -> { ok } | { ok:false, reason } for an askback (a reused request id is a bug: bad_request). */
function askbackOutcome({ status, text } = {}) {
  let json = null;
  try { json = JSON.parse(String(text ?? '')); } catch { /* not json */ }
  const err = (json && json.error) || '';
  if (status === 200 && (!json || json.ok !== false)) return { ok: true };
  if (err === 'locked') return { ok: false, reason: 'locked' };
  if (status === 401 || err === 'auth_rejected') return { ok: false, reason: 'auth_rejected' };
  if (err === 'request_id_reused' || status === 400) return { ok: false, reason: 'bad_request', code: err || `http_${status}` };
  return { ok: false, reason: 'failed', code: err || `http_${Number(status) || 0}` };
}

// createAskAnswerer's reasons -> the card's plain reason (rule 3)
const ANSWER_REASON = { locked: 'locked', auth_rejected: 'auth_rejected', bad_request: 'bad_request', text_too_long: 'bad_text', in_flight: 'in_flight' };

/**
 * @param {object} o
 * @param {string} o.dataDir
 * @param {(kind: 'desk', payload: {key:string, title:string, text:string, say:string}) => unknown} o.say  the scheduler's enqueue
 * @param {() => object|null} o.clients  the client-task list (readClientTasks); read on every good read, so a CoS edit applies at once
 * @param {() => string[]} [o.names]     the app's redact list (board-redact.mjs loadRedactNames)
 * @param {{ answer: (op: string, body: object) => Promise<{status:number,text:string}>, askback: (body: object) => Promise<{status:number,text:string}> }|null} [o.relay]
 *   the owner relay, with the op fixed by agent-core: `answer` passes only ask.answer, `askback` is feedback.add
 * @param {() => object|null} [o.boardStatus]  liveBoard.status(): every write is refused before any network call unless live and unlocked
 * @param {() => Promise<{ok:boolean, state?:object}>} [o.readNow]  a forced board read (getState({ maxAgeMs: 0 }))
 * @param {(e: {count:number}) => void} [o.onChange]  bubbles or the board-lost line changed (the page re-reads desk.list)
 * @param {(m: string) => void} [o.log]
 */
export function createDeskHost({ dataDir, say, clients, names = () => [], relay = null, boardStatus = () => null, readNow = null, onChange = () => {}, log = () => {} }) {
  const memoFile = path.join(dataDir, 'desk-state.json');
  let asks = [];
  let screenAsks = [];   // the asks as the screen shows them (shownItem: a client ask shows its question): the cards' input only
  let bubbles = [];
  let board = { ok: true, reason: null };
  let cardStore = null;
  const askbacks = new Set(); // draft ids with a write in flight
  const answerer = relay ? createAskAnswerer({ relay: relay.answer, ownerAdmin: true, boardStatus, log: (m) => log(`[answer] ${m}`) }) : null;

  const changed = () => { try { onChange({ count: bubbles.length }); } catch (e) { log(`change event failed: ${(e && e.code) || 'error'}`); } };
  const loadMemo = () => {
    try {
      const m = JSON.parse(fs.readFileSync(memoFile, 'utf8'));
      return m && m.v === 1 && Array.isArray(m.seen) && Array.isArray(m.asks) && Array.isArray(m.spokenFor) ? m : null;
    } catch { return null; }
  };
  const saveMemo = (m) => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(`${memoFile}.tmp`, JSON.stringify(m));
    fs.renameSync(`${memoFile}.tmp`, memoFile);
  };

  /** One `desk` line per item to speak; a client item goes out with no title, so a merged line cannot name it. A note (P5) is flagged, so the
   *  scheduler keeps it a subtitle in quiet hours and merges it apart from the decisions. */
  function speakItems(fresh, keys, list, redact) {
    const byKey = new Map(fresh.map((it) => [it.key, it]));
    for (const key of keys) {
      const it = byKey.get(key);
      if (!it) continue;
      const client = isClientItem(it, { clients: list, names: redact });
      // MF-1: the title (the merged line names it) and the subtitle go through the one money mask, like the speakable text.
      // Owner 24-11: the subtitle shows what the bubble shows (a client item's own words, masked); the voice stays the fixed line.
      const shown = shownItem(it, { clients: list, names: redact });
      say('desk', {
        key, title: client ? '' : maskMoney(it.task_title), text: speakable(it, { clients: list, names: redact }), say: maskMoney(shown.say),
        item: it.kind, task_id: it.task_id, at: it.at,
        ...(it.kind === 'note' ? { note: true } : {}), ...(it.urgent ? { urgent: true } : {}),
      });
    }
  }

  function reconcile() {
    if (!cardStore) return;
    try {
      const r = reconcileBoardCards(cardStore, screenAsks);
      if (r.raised.length || r.dropped) log(`cards: raised=${r.raised.length} dropped=${r.dropped}`);
    } catch (e) { log(`cards: reconcile failed (${(e && e.code) || 'error'})`); }
  }

  /** One board read. A failed read (not a desk state) changes nothing and says nothing (contract 1.3). */
  function onState(state) {
    if (!isDeskState(state)) { log('skip: not a board read'); return null; }
    const prev = loadMemo();
    const r = deskFeed(state, prev);
    // The memo is written before anything is said: if it cannot be written, nothing is spoken, so a line is late, never twice.
    try { if (JSON.stringify(r.memo) !== JSON.stringify(prev)) saveMemo(r.memo); } catch (e) { log(`memo write failed: ${(e && e.code) || 'error'}; nothing spoken`); return null; }
    asks = r.asks;
    const list = clients();
    const redact = names() || [];
    const screen = (it) => shownItem(it, { clients: list, names: redact });
    screenAsks = r.asks.map(screen);
    speakItems(r.fresh, r.speak, list, redact);
    reconcile();
    const lostCleared = !board.ok;
    board = { ok: true, reason: null };
    if (r.fresh.length) bubbles = [...bubbles.filter((b) => !r.fresh.some((f) => f.key === b.key)), ...r.fresh.map(screen)].slice(-BUBBLES_KEEP);
    if (r.fresh.length || lostCleared) changed();
    log(`read: asks=${r.asks.length} fresh=${r.fresh.length} speak=${r.speak.length}${r.speak.length ? ` keys=${r.speak.join(',')}` : ''}`);
    return { fresh: r.fresh.length, speak: r.speak.length };
  }

  /** Rule 3 / S4: after a write, one forced read; the state reconciles the cards. Never throws. */
  async function readFresh() {
    if (typeof readNow !== 'function') return null;
    try { const r = await readNow(); return r && r.ok && r.state ? r.state : null; } catch { return null; }
  }
  // SF-5: this runs outside any caller, so a throw here must be caught: an unhandled rejection would end the sidecar.
  const refreshSoon = (state = null) => setTimeout(async () => {
    try { const st = state || await readFresh(); if (st) onState(st); } catch (e) { log(`forced read failed (${(e && e.code) || 'error'})`); }
  }, 0);

  /** M6: the board said already_answered (ask_not_open, already_resolved or revision_conflict). One forced read decides. */
  async function settle(item) {
    const st = await readFresh();
    if (!st) return { ok: false, reason: 'failed' };
    const w = (st.attention && Array.isArray(st.attention.waiting) ? st.attention.waiting : []).find((x) => x && x.kind === 'ask' && x.id === item.id);
    if (!w) { refreshSoon(st); return { ok: true, result: { already_answered: true } }; }
    if (Number(w.rev) > item.ask.rev) { refreshSoon(st); return { ok: false, reason: 'changed' }; }
    return { ok: false, reason: 'failed' };
  }

  /** The card store's commit for a board card (cards.mjs setCommit): the ask.answer write, then the forced read. */
  async function commit(card, picked) {
    const key = keyOfRef(card && card.source && card.source.ref);
    const item = key ? asks.find((a) => a.key === key) : null;
    if (!item) { log(`answer: ${key || 'bad ref'} not waiting at the last read`); return { ok: false, reason: 'failed' }; }
    const answerData = answerDataOf(item, picked);
    if (!answerData) return { ok: false, reason: 'bad_request' };
    if (!answerer) return { ok: false, reason: 'locked' };
    const r = await answerer.answer({ id: item.id, rev: item.ask.rev, ...answerData, request_id: `desk-${crypto.randomUUID()}` });
    log(`answer ${item.id}@${item.ask.rev} ${Object.keys(answerData).join('+')} len=${answerData.text ? chars(answerData.text) : 0} -> ${r.ok ? 'ok' : r.reason}`);
    if (r.ok) { refreshSoon(); return { ok: true, result: { op: 'ask.answer' } }; }
    if (r.reason === 'already_answered') return settle(item);
    return { ok: false, reason: ANSWER_REASON[r.reason] || 'failed' };
  }

  /** The card store, wired after both exist: board cards are raised into it and their taps committed through it. */
  function attachCards(store) {
    if (!store || typeof store.setCommit !== 'function') return;
    cardStore = store;
    store.setCommit('board', commit);
    reconcile();
  }

  /**
   * desk.askback (contract 6, S1, S2): "Hỏi lại" on a bubble or a board card. The page names only the item's key; the task, ask and step come
   * from the item desk-host holds. -> Promise<{ ok:true } | { ok:false, reason }>
   */
  async function askback(input) {
    const i = input && typeof input === 'object' ? input : {};
    if (typeof i.key !== 'string' || typeof i.text !== 'string' || typeof i.draft_id !== 'string' || !DRAFT_ID.test(i.draft_id)) return { ok: false, reason: 'bad_request' };
    const item = asks.find((a) => a.key === i.key) || bubbles.find((b) => b.key === i.key);
    if (!item) { log('askback: unknown key'); return { ok: false, reason: 'bad_request' }; }
    if (!relay || !cardStore) return { ok: false, reason: 'failed' };
    const text = cardStore.clean(i.text);
    if (!text || chars(text) > TEXT_MAX) return { ok: false, reason: 'bad_text' };
    const st = boardStatus();
    if (!(st && st.configured === true && st.locked === false && st.mode === 'live')) return { ok: false, reason: 'locked' };
    if (st.authRejected === true) return { ok: false, reason: 'auth_rejected' };
    if (askbacks.has(i.draft_id)) return { ok: false, reason: 'in_flight' };
    const feedback = { kind: 'askback', text, ...(item.kind === 'ask' ? { ask_id: item.id } : {}), ...(item.kind === 'ask' && item.step_id ? { step_id: item.step_id } : {}) };
    askbacks.add(i.draft_id);
    let out;
    try { out = askbackOutcome(await relay.askback({ target_id: item.task_id, data: feedback, request_id: `desk-${i.draft_id}` })); } catch { out = { ok: false, reason: 'failed', code: 'offline' }; } finally { askbacks.delete(i.draft_id); }
    log(`askback ${item.kind} ${item.id} len=${chars(text)} -> ${out.ok ? 'ok' : `${out.reason}${out.code ? ` (${out.code})` : ''}`}`);
    if (out.ok) refreshSoon();
    return out.ok ? { ok: true } : { ok: false, reason: out.reason };
  }

  /** desk.list: the bubbles (display fields only) and the board-lost line. */
  const list = () => ({
    ok: true,
    // MF-1: every bubbled string goes through the one money mask (the decision card keeps the board's words: the amount is what anh decides).
    items: bubbles.map((b) => ({ key: b.key, kind: b.kind, task_id: b.task_id, task_title: maskMoney(b.task_title), say: maskMoney(b.say), text: maskMoney(b.text), at: b.at })),
    board: { ...board },
  });

  /** hud-host's 3-strike board-lost / board-back (contract 1.3, S3): the line carries the bridge's own reason. */
  function boardLost(ok, reason) {
    const next = ok ? { ok: true, reason: null } : { ok: false, reason: String(reason || 'offline').replace(/[^\w.:-]/g, '').slice(0, 40) };
    if (next.ok === board.ok && next.reason === board.reason) return;
    board = next;
    changed();
  }

  return { onState, asks: () => asks, attachCards, askback, list, boardLost, _test: { commit } };
}
