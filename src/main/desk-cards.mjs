// Desk cards (T-31-DESK P4, CONTRACT-DESK.md 5.4 and 5.5): a waiting board ask as a "Cần bạn" card, and the newest-5 window that keeps
// the strip's board cards in step with the board. No I/O of its own: reconcileBoardCards works through the card store it is given
// (tauri/sidecar/cards.mjs: list / open / drop), so the store's own rules (slots, duplicates, tap only) still hold.
//
//   cardOfItem(item)              -> the card a desk ask item raises, or null (options the card cannot carry: the bubble keeps "Mở trên bảng")
//   answerDataOf(item, picked)    -> the ask.answer data for a card's pick, or null
//   reconcileBoardCards(store, asks) -> { raised, dropped } on every good read
//   keyOfRef(ref)                 -> the desk key '<ask>@<rev>' of a card ref '<task>/<ask>@<rev>'

const BOARD_WINDOW = 5;                 // contract 5.5 (M5): the 5 newest waiting asks hold a card
const TITLE_MAX = 140;                  // cards.mjs LIMITS.titleChars
const CONTEXT_MAX = 300;                // cards.mjs LIMITS.contextChars
const LABEL_MAX = 80;                   // cards.mjs LIMITS.labelChars
const REF_MAX = 120;                    // cards.mjs LIMITS.refChars
const VERDICTS = [{ id: 'approve', label: 'Duyệt' }, { id: 'reject', label: 'Chưa đạt' }];
const PENDING = new Set(['open', 'snoozed']);

const cps = (s) => [...String(s ?? '')];
const oneLine = (s) => String(s ?? '').replace(/\s+/gu, ' ').trim();
/** Cut to `max` code points at a word boundary, with '…' when cut. */
function cut(text, max) {
  const s = oneLine(text);
  if (cps(s).length <= max) return s;
  const head = cps(s).slice(0, max - 1).join('');
  const sp = head.lastIndexOf(' ');
  return `${(sp > 0 ? head.slice(0, sp) : head).trimEnd()}…`;
}
/** The first sentence (up to . ! ? … and a space or the end). */
const firstSentence = (s) => { const m = oneLine(s).match(/^.*?[.!?…]+(?=\s|$)/u); return m ? m[0] : oneLine(s); };
/** At most one question mark: every one after the first becomes a full stop (cards.mjs refuses two). */
const oneQuestion = (s) => { let seen = false; return s.replace(/[?？]/gu, (q) => { if (seen) return '.'; seen = true; return q; }); };

const boardRef = (item) => `${item.task_id}/${item.id}@${item.ask.rev}`;
/** '<task>/<ask>@<rev>' -> '<ask>@<rev>' (the DeskItem key), or null. */
export function keyOfRef(ref) {
  const m = /^[^/]+\/(ask-\d+(?:-\d+)?@\d+)$/.exec(String(ref ?? ''));
  return m ? m[1] : null;
}

/** The card options for an ask: none on the board -> Duyệt / Chưa đạt; 2..4 short ones -> o1..oN; anything else -> null (no card). */
function optionsOf(ask) {
  const list = Array.isArray(ask.options) ? ask.options : [];
  if (!list.length) return VERDICTS.map((o) => ({ ...o }));
  if (list.length < 2 || list.length > 4 || list.some((o) => !o || typeof o.label !== 'string' || !o.label.trim() || cps(o.label.trim()).length > LABEL_MAX)) return null;
  return list.map((o, i) => ({ id: `o${i + 1}`, label: o.label.trim() }));
}

const sameWords = (a, b) => oneLine(a).normalize('NFC').toLowerCase() === oneLine(b).normalize('NFC').toLowerCase();
/** The suggested option: never on a tap-only ask; a verdict pair -> approve when there is a default; else the option the default names
 *  (trimmed, any case; Fable A15 MF-4), or none. */
function suggestedOf(ask, options) {
  if (!ask.default || ask.tap_only) return null;
  if (!(ask.options || []).length) return 'approve';
  const hit = options.find((o) => sameWords(o.label, ask.default));
  return hit ? hit.id : null;
}

/** Contract 5.4: the card a desk ask item raises (kind ask, own words allowed, the default stale time), or null. */
export function cardOfItem(item) {
  if (!item || item.kind !== 'ask' || !item.ask) return null;
  const options = optionsOf(item.ask);
  if (!options) return null;
  const ref = boardRef(item);
  if (cps(ref).length > REF_MAX) return null;
  const title = oneQuestion(item.say_src === 'author' ? cut(firstSentence(item.say), TITLE_MAX) : cut(item.ask.question, TITLE_MAX));
  if (!title) return null;
  return {
    kind: 'ask', source: { type: 'board', ref }, title,
    context: item.ask.default ? cut(`Mặc định: ${item.ask.default}`, CONTEXT_MAX) : '',
    options, recommended: suggestedOf(item.ask, options), allowText: true,
  };
}

/** The ask.answer data for a pick on a board card: oN -> the board's own key at that rev, approve/reject -> verdict, own words -> text. */
export function answerDataOf(item, picked) {
  if (!item || !item.ask || !picked) return null;
  if (typeof picked.text === 'string') return picked.text ? { text: picked.text } : null;
  const id = picked.option;
  if (id === 'approve' || id === 'reject') return (item.ask.options || []).length ? null : { verdict: id };
  const m = /^o([1-4])$/.exec(String(id ?? ''));
  const o = m && (item.ask.options || [])[Number(m[1]) - 1];
  return o && typeof o.key === 'string' ? { choice: o.key } : null;
}

/**
 * Contract 5.5, on every good read. The window: the BOARD_WINDOW waiting asks with the newest `at` that can carry a card and have no closed
 * card under their exact ref (dismissed, stale or answered: never raised again). Drop every pending board card outside the window (its ask is
 * no longer waiting, waits at a newer rev, or fell out of the window), then raise a card for each window ask without one, oldest first.
 * @param {{ list: Function, open: Function, drop: Function }} store  the card store
 * @param {object[]} asks  deskFeed().asks
 */
export function reconcileBoardCards(store, asks) {
  const board = store.list({ all: true }).items.filter((c) => c.source && c.source.type === 'board');
  const closed = new Set(board.filter((c) => !PENDING.has(c.state)).map((c) => c.source.ref));
  const window = (Array.isArray(asks) ? asks : [])
    .map((it) => ({ it, card: cardOfItem(it) }))
    .filter((x) => x.card && !closed.has(x.card.source.ref))
    .sort((a, b) => String(b.it.at).localeCompare(String(a.it.at)))
    .slice(0, BOARD_WINDOW);
  const keep = new Set(window.map((x) => x.card.source.ref));
  const dropped = store.drop((c) => c.source && c.source.type === 'board' && PENDING.has(c.state) && !keep.has(c.source.ref));
  const held = new Set(store.list().items.filter((c) => c.source.type === 'board').map((c) => c.source.ref));
  const raised = [];
  for (const { card } of window.reverse()) {
    if (held.has(card.source.ref)) continue;
    const r = store.open(card);
    if (r && r.ok) raised.push(card.source.ref);
  }
  return { raised, dropped };
}
