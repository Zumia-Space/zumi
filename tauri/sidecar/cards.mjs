// "Cần bạn" cards (T-31 alpha.16 L3, FABLE-ORCA-LEARN-PLAN section 5): ONE store for the questions Zumi needs the person to answer (kind ask)
// and the things it suggests (kind suggestion: one button, "Bắt đầu"). File <data dir>/cards/cards.json: every open or snoozed card plus the
// last 100 closed ones, written atomically (.tmp then rename).
//
// THE CARD SHAPE (frozen by the L3 shape commit; the look-around producer, L5, builds on it; a change needs a contract gate):
//   { id,                                   'c-' + 8 hex, made by the store
//     kind: 'ask' | 'suggestion',
//     source: { type: 'tidy' | 'look' | 'run' | 'system' | 'board', ref },   ref: the producer's own id for what asks (a run, a pair of notes), <= 120 chars
//     title,                                the one decision, <= 140 characters, at most one question mark
//     context,                              <= 300 characters, <= 3 lines ('' when none)
//     options: [{ id, label }],             ask: 2..4 (id /^[a-z0-9_-]{1,24}$/, label <= 80 characters); suggestion: exactly [{ id: 'start', label }]
//     recommended,                          an option id or null
//     allowText,                            the person may answer in their own words (ask only)
//     goal,                                 suggestion only: the exact sentence "Bắt đầu" runs ('' on an ask)
//     state: 'open' | 'snoozed' | 'answered' | 'dismissed' | 'stale',
//     createdAt, snoozedUntil, staleAt,     ms; snoozedUntil null unless snoozed
//     answer: { option | text, at, via, result } | null }     via: 'button' | 'chat'; result: what the source's resolver did
//
// Who raises a card: host code only (the tidy-up, look-around, an agent run, a system notice). There is no `cards.open` rpc: the page can list,
// answer, snooze and dismiss, never create.
//
// T-31-DESK P4 (CONTRACT-DESK 5, D7, D10, M1): source type 'board' is a decision ask from the live board (desk-host.mjs raises it, ref
// '<task>/<ask>@<rev>'). It holds at most LIMITS.openBoard of the open-ask slots, and it is TAP ONLY: the sync answer() (the chat path) refuses
// it with tap_only; its answer goes through commitAnswer(), which awaits the board write registered with setCommit('board', fn) and records the
// answer only on the write's ok. A failed write leaves the card open and unchanged. The cards.answer rpc routes a board card there.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fold, scrub } from './memory-notes.mjs';

const CARDS_DIR = 'cards';
const CARDS_FILE = 'cards.json';
export const KINDS = ['ask', 'suggestion'];
export const SOURCE_TYPES = ['tidy', 'look', 'run', 'system', 'board'];
export const STATES = ['open', 'snoozed', 'answered', 'dismissed', 'stale'];
export const SNOOZE_PRESETS = ['hour', 'morning', 'week'];   // "1 giờ nữa", "Sáng mai 9:00", "Tuần sau"
export const LIMITS = Object.freeze({
  titleChars: 140, contextChars: 300, contextLines: 3, labelChars: 80, refChars: 120, goalChars: 500, answerTextChars: 500,
  askOptionsMin: 2, askOptionsMax: 4, openAsks: 10, openSuggestions: 5, openBoard: 5, closedKept: 100,
  staleDays: 7, duplicateDays: 14, snoozeDays: 30,
});
/** The fields of a card, in the order above. */
export const CARD_FIELDS = ['id', 'kind', 'source', 'title', 'context', 'options', 'recommended', 'allowText', 'goal', 'state', 'createdAt', 'snoozedUntil', 'staleAt', 'answer'];

const cardsFile = (dataDir) => path.join(dataDir, CARDS_DIR, CARDS_FILE);

const HOUR = 3600000;
const DAY = 24 * HOUR;
const OPTION_ID = /^[a-z0-9_-]{1,24}$/;
const PENDING = new Set(['open', 'snoozed']);
// Control characters go (tab and newline stay); then the secret shapes the notes store scrubs (memory-notes.mjs scrub).
// eslint-disable-next-line no-control-regex -- the pattern exists to match control characters
export const clean = (v) => scrub(String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/gu, '')).replace(/[ \t]+/gu, ' ').trim();
const chars = (s) => Array.from(s).length;
const norm = (s) => fold(String(s).normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}\s]/gu, ' '));
const sameSource = (a, b) => a.type === b.type && a.ref === b.ref;

/** The next local 9:00 after `t` (`days` ahead at least 1) and next Monday 9:00, for "Sáng mai 9:00" and "Tuần sau". */
function nineAm(t, daysAhead) { const d = new Date(t); d.setDate(d.getDate() + daysAhead); d.setHours(9, 0, 0, 0); return d.getTime(); }
function snoozeUntil(preset, t) {
  if (preset === 'hour') return t + HOUR;
  if (preset === 'morning') return new Date(t).getHours() < 9 ? nineAm(t, 0) : nineAm(t, 1);
  if (preset === 'week') { const day = new Date(t).getDay(); return nineAm(t, ((8 - day) % 7) || 7); }
  return null;
}

/**
 * A producer's card -> { card } (the frozen shape, state open) | { error }. Every rule of plan 5.2 that a single card can break is a code here;
 * the rules across cards (one at a time, limits, duplicates) are in open().
 */
function validate(input, t) {
  const i = input && typeof input === 'object' ? input : {};
  if (!KINDS.includes(i.kind)) return { error: 'bad_kind' };
  const src = i.source && typeof i.source === 'object' ? i.source : {};
  const ref = typeof src.ref === 'string' ? clean(src.ref) : '';
  if (!SOURCE_TYPES.includes(src.type) || !ref || chars(ref) > LIMITS.refChars) return { error: 'bad_source' };
  if (i.questions !== undefined) return { error: 'one_question' };
  const title = typeof i.title === 'string' ? clean(i.title).replace(/\s+/gu, ' ') : '';
  if (!title) return { error: 'bad_title' };
  if ((title.match(/[?？]/gu) || []).length > 1) return { error: 'one_question' };
  const context = typeof i.context === 'string' ? clean(i.context).split('\n').map((l) => l.trim()).join('\n').trim() : '';
  if (chars(title) > LIMITS.titleChars || chars(context) > LIMITS.contextChars || context.split('\n').length > LIMITS.contextLines) return { error: 'too_long' };
  const raw = Array.isArray(i.options) ? i.options : [];
  const ask = i.kind === 'ask';
  if (ask ? raw.length < LIMITS.askOptionsMin || raw.length > LIMITS.askOptionsMax : raw.length !== 1 || !raw[0] || raw[0].id !== 'start') return { error: 'options_count' };
  const options = raw.map((o) => ({ id: o && typeof o.id === 'string' ? o.id : '', label: o && typeof o.label === 'string' ? clean(o.label).replace(/\s+/gu, ' ') : '' }));
  if (options.some((o) => !OPTION_ID.test(o.id) || !o.label || chars(o.label) > LIMITS.labelChars) || new Set(options.map((o) => o.id)).size !== options.length) return { error: 'bad_options' };
  const recommended = i.recommended == null ? null : i.recommended;
  if (recommended !== null && !options.some((o) => o.id === recommended)) return { error: 'bad_recommended' };
  const goal = !ask && typeof i.goal === 'string' ? clean(i.goal).replace(/\s+/gu, ' ') : '';
  if (!ask && (!goal || chars(goal) > LIMITS.goalChars)) return { error: 'bad_goal' };
  const staleDays = i.staleDays === undefined ? LIMITS.staleDays : i.staleDays;
  if (!(typeof staleDays === 'number' && staleDays > 0 && staleDays <= LIMITS.staleDays)) return { error: 'bad_stale' };
  return {
    card: {
      id: `c-${crypto.randomBytes(4).toString('hex')}`, kind: i.kind, source: { type: src.type, ref }, title, context, options, recommended,
      allowText: ask && i.allowText === true, goal, state: 'open', createdAt: t, snoozedUntil: null, staleAt: t + Math.round(staleDays * DAY), answer: null,
    },
  };
}

/**
 * @param {{ dataDir: string, now?: () => number, log?: (m: string) => void, onChange?: (e: { count: number }) => void,
 *           resolvers?: Record<string, (card: object, answer: { option?: string, text?: string, via: string }) => object> }} o
 *   resolvers: per source type, what an answer does (the tidy-up applies a supersede). It runs once, when the person answers; never by time.
 */
export function createCards({ dataDir, now = Date.now, log = () => {}, onChange = () => {}, resolvers = {} }) {
  const file = cardsFile(dataDir);
  const resolverOf = { ...resolvers };
  const commitOf = {};
  const inFlight = new Set(); // board card ids with a commit running: a double tap writes once

  function read() {
    try {
      const v = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(v && v.cards) ? v.cards.filter((c) => c && typeof c.id === 'string' && STATES.includes(c.state)) : [];
    } catch (e) {
      if (!(e && e.code === 'ENOENT')) log(`[cards] ${CARDS_FILE} unreadable (${String((e && e.message) || e).slice(0, 80)}); starting empty`);
      return [];
    }
  }
  /** Every pending card plus the newest 100 closed ones, atomically; then the change event (count only: the page reads the text through cards.list). */
  function write(cards) {
    const pending = cards.filter((c) => PENDING.has(c.state));
    const closed = cards.filter((c) => !PENDING.has(c.state)).sort((a, b) => (b.closedAt || 0) - (a.closedAt || 0)).slice(0, LIMITS.closedKept);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ cards: [...pending, ...closed] }, null, 1), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
    try { onChange({ count: visible(pending).length }); } catch (e) { log(`[cards] change event failed: ${(e && e.message) || e}`); }
  }
  /** Time passing: a snoozed card whose time came is open again; a pending card past staleAt is stale (its resolver never runs). */
  function current() {
    const t = now();
    let changed = false;
    const cards = read().map((c) => {
      if (PENDING.has(c.state) && t >= c.staleAt) { changed = true; return { ...c, state: 'stale', snoozedUntil: null, closedAt: t }; }
      if (c.state === 'snoozed' && t >= c.snoozedUntil) { changed = true; return { ...c, state: 'open', snoozedUntil: null }; }
      return c;
    });
    if (changed) write(cards);
    return cards;
  }
  // The strip's order: open asks oldest first, then open suggestions oldest first.
  const visible = (cards) => cards.filter((c) => c.state === 'open').sort((a, b) => (a.kind === b.kind ? a.createdAt - b.createdAt : a.kind === 'ask' ? -1 : 1));
  const shape = (c) => Object.fromEntries(CARD_FIELDS.map((k) => [k, c[k]]));

  /** Host only (no rpc): raise one card. -> { ok:true, card } | { ok:false, error } */
  function open(input) {
    const t = now();
    const v = validate(input, t);
    if (v.error) return { ok: false, error: v.error };
    const card = v.card;
    const cards = current();
    const pending = cards.filter((c) => PENDING.has(c.state));
    if (card.kind === 'ask' && pending.some((c) => c.kind === 'ask' && sameSource(c.source, card.source))) return { ok: false, error: 'one_at_a_time' };
    if (card.source.type === 'board' && pending.filter((c) => c.source.type === 'board').length >= LIMITS.openBoard) return { ok: false, error: 'too_many_board' };
    if (card.kind === 'ask' && pending.filter((c) => c.kind === 'ask').length >= LIMITS.openAsks) return { ok: false, error: 'too_many_asks' };
    if (card.kind === 'suggestion' && pending.filter((c) => c.kind === 'suggestion').length >= LIMITS.openSuggestions) return { ok: false, error: 'too_many_suggestions' };
    const key = norm(card.title);
    const dupWindow = t - LIMITS.duplicateDays * DAY;
    if (cards.some((c) => sameSource(c.source, card.source) && norm(c.title) === key && (PENDING.has(c.state) || (c.closedAt || 0) > dupWindow))) return { ok: false, error: 'duplicate' };
    write([...cards, card]);
    return { ok: true, card: shape(card) };
  }

  /** -> { ok, items, shown, count }: items = the pending cards in the strip's order (snoozed last), or with { all: true } also the closed ones, newest first. */
  function list(q) {
    const all = Boolean(q && typeof q === 'object' && q.all === true);
    const cards = current();
    const shownList = visible(cards);
    const snoozed = cards.filter((c) => c.state === 'snoozed').sort((a, b) => a.snoozedUntil - b.snoozedUntil);
    const closed = all ? cards.filter((c) => !PENDING.has(c.state)).sort((a, b) => (b.closedAt || 0) - (a.closedAt || 0)) : [];
    return { ok: true, items: [...shownList, ...snoozed, ...closed].map(shape), shown: shownList.length ? shape(shownList[0]) : null, count: shownList.length };
  }

  /** One pending card by id, or the refusal code. */
  function pendingCard(cards, id) {
    const c = cards.find((x) => x.id === id);
    if (!c) return { error: 'not_found' };
    if (c.state === 'answered') return { error: 'already_answered' };
    if (!PENDING.has(c.state)) return { error: 'closed' };
    return { card: c };
  }

  /**
   * The person's answer: { option } (an option id) or { text } (own words, only where allowText). Final; the source's resolver runs once and what
   * it did is kept on the answer. via: 'button' | 'chat'.
   */
  /** The person's pick on card c -> { picked: { option } | { text } } | { error }. Own words are cleaned and capped, never cut. */
  function pickOf(c, ans) {
    const a = ans && typeof ans === 'object' ? ans : {};
    if (typeof a.option === 'string') return c.options.some((o) => o.id === a.option) ? { picked: { option: a.option } } : { error: 'bad_option' };
    if (typeof a.text !== 'string') return { error: 'bad_answer' };
    if (!c.allowText) return { error: 'no_text' };
    const text = clean(a.text);
    return !text || chars(text) > LIMITS.answerTextChars ? { error: 'bad_text' } : { picked: { text } };
  }

  function answer(id, ans, via = 'button') {
    const cards = current();
    const p = pendingCard(cards, id);
    if (p.error) return { ok: false, error: p.error };
    const c = p.card;
    if (c.source.type === 'board') return { ok: false, error: 'tap_only' }; // M1: a board card is answered by commitAnswer only
    const v = pickOf(c, ans);
    if (v.error) return { ok: false, error: v.error };
    const { picked } = v;
    const t = now();
    const how = via === 'chat' ? 'chat' : 'button';
    // Recorded before the resolver runs, so a resolver that throws or a crash after it can never apply the answer twice.
    const answered = { ...c, state: 'answered', snoozedUntil: null, closedAt: t, answer: { ...picked, at: t, via: how, result: null } };
    write(cards.map((x) => (x.id === id ? answered : x)));
    let result = null;
    const fn = resolverOf[c.source.type];
    if (typeof fn === 'function') {
      try { result = fn(shape(answered), { ...picked, via: how }) || null; } catch (e) { result = { ok: false, error: String((e && e.message) || e).slice(0, 120) }; log(`[cards] resolver ${c.source.type} failed: ${result.error}`); }
      const done = { ...answered, answer: { ...answered.answer, result } };
      write(current().map((x) => (x.id === id ? done : x)));
      return { ok: true, card: shape(done) };
    }
    return { ok: true, card: shape(answered) };
  }

  /**
   * T-31-DESK: a board card's tap. Validated like answer(); one commit per card at a time (in_flight); the registered commit writes to the board
   * and the card is recorded answered (via 'button', with the commit's result) only on its ok. Any failure: { ok:false, error: reason }, the card
   * open and unchanged. -> Promise<{ ok:true, card } | { ok:false, error }>
   */
  async function commitAnswer(id, ans) {
    const p = pendingCard(current(), id);
    if (p.error) return { ok: false, error: p.error };
    const c = p.card;
    if (c.source.type !== 'board') return { ok: false, error: 'not_board' };
    const v = pickOf(c, ans);
    if (v.error) return { ok: false, error: v.error };
    if (inFlight.has(id)) return { ok: false, error: 'in_flight' };
    const fn = commitOf[c.source.type];
    if (typeof fn !== 'function') return { ok: false, error: 'no_commit' };
    inFlight.add(id);
    let r;
    try { r = await fn(shape(c), { ...v.picked }); } catch (e) { r = { ok: false, reason: 'failed' }; log(`[cards] commit ${c.source.type} threw: ${String((e && e.message) || e).slice(0, 120)}`); } finally { inFlight.delete(id); }
    if (!r || r.ok !== true) return { ok: false, error: (r && typeof r.reason === 'string' && r.reason) || 'failed' };
    // The board took the write: record it even when a read dropped the pending card meanwhile (the write happened; the card is history).
    const t = now();
    const done = { ...c, state: 'answered', snoozedUntil: null, closedAt: t, answer: { ...v.picked, at: t, via: 'button', result: r.result === undefined ? null : r.result } };
    const cards = current();
    write(cards.some((x) => x.id === id) ? cards.map((x) => (x.id === id ? done : x)) : [...cards, done]);
    return { ok: true, card: shape(done) };
  }

  /** "Để sau": a preset (hour | morning | week), at most 30 days after the card was raised; the stale time moves with it. */
  function snooze(id, preset) {
    if (!SNOOZE_PRESETS.includes(preset)) return { ok: false, error: 'bad_when' };
    const cards = current();
    const p = pendingCard(cards, id);
    if (p.error) return { ok: false, error: p.error };
    const until = snoozeUntil(preset, now());
    if (until > p.card.createdAt + LIMITS.snoozeDays * DAY) return { ok: false, error: 'too_far' };
    const next = { ...p.card, state: 'snoozed', snoozedUntil: until, staleAt: Math.min(Math.max(p.card.staleAt, until + DAY), p.card.createdAt + LIMITS.snoozeDays * DAY) };
    write(cards.map((x) => (x.id === id ? next : x)));
    return { ok: true, card: shape(next) };
  }

  /** "Bỏ qua": closed, nothing runs. */
  function dismiss(id) {
    const cards = current();
    const p = pendingCard(cards, id);
    if (p.error) return { ok: false, error: p.error };
    const next = { ...p.card, state: 'dismissed', snoozedUntil: null, closedAt: now() };
    write(cards.map((x) => (x.id === id ? next : x)));
    return { ok: true, card: shape(next) };
  }

  /**
   * Host only (no rpc): remove every card, in any state, that `match(card)` names, from the file itself. For a producer whose card quotes the
   * person's data when that data is deleted (the tidy-up's notes): a closed card is history, so it is dropped, not kept with its text. -> count
   */
  function drop(match) {
    const cards = read();
    const keep = cards.filter((c) => !match(shape(c)));
    if (keep.length !== cards.length) write(keep);
    return cards.length - keep.length;
  }

  /** A producer's resolver for its source type (wired after both exist, e.g. the tidy-up). */
  const setResolver = (type, fn) => { if (SOURCE_TYPES.includes(type) && typeof fn === 'function') resolverOf[type] = fn; };
  /** T-31-DESK: the board write for a source type whose answer must reach the board first (only 'board'). Host code, never an rpc. */
  const setCommit = (type, fn) => { if (type === 'board' && typeof fn === 'function') commitOf[type] = fn; };
  /** The rpc's answer: a board card goes to commitAnswer (awaited), every other card to the sync answer() as before. */
  const isBoard = (id) => { const c = read().find((x) => x.id === id); return Boolean(c && c.source && c.source.type === 'board'); };

  // The rpcs the page reaches (inventory cards.*; routes table docs/maus/bots-routes.json). No cards.open: the page never raises a card.
  const handlers = {
    'cards.list': (q) => list(q),
    'cards.answer': (id, ans) => (isBoard(id) ? commitAnswer(id, ans) : answer(id, ans, 'button')),
    'cards.snooze': (id, preset) => snooze(id, preset),
    'cards.dismiss': (id) => dismiss(id),
  };

  return { open, list, answer, commitAnswer, snooze, dismiss, drop, setResolver, setCommit, clean, handlers, file };
}
