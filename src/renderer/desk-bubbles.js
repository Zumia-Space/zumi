// The front desk in the chat block (T-31-DESK P4, CONTRACT-DESK 2 and 6): each reply of the board's front desk, and each new decision ask,
// shows as a bubble: the task's title, the spoken line, the full text behind "More", and three actions: "Ask again" (Hỏi lại), "Open on the
// board", Close. "Ask again" puts a chip on the chat box; the next message goes to desk.askback as the person's own words, never to the chat
// model (a bubble is display only: it is not chat history and not memory). A failed askback keeps the words in the box; a retry of the same
// words reuses its draft id (the board dedupes it), new words get a new one. The board-lost line ("Zumi cannot read the board (reason)") sits
// here too. Built here, not in index.html, like cards-strip.js: a host without zumi.desk shows nothing. Every text is set with textContent.
// Routes: docs/maus/bots-routes.json.
import { t as i18nT, apply as i18nApply } from './i18n.js';

const SHOWN = 1; // Fable A15 MF-1: the newest bubble only; "+N" after its label counts the rest, Close shows the next one
const KEEP_STAGE = 0.45; // Fable A15 MF-1: the room (or the HUD stage on Brain and Skills) keeps at least this share of the window height
const LIST_FLOOR = 64;   // px: the bubble area never shrinks below a head and the spoken line; it scrolls inside
const SAY_PREFIX = 'NÓI:'; // the speech directive line (desk-feed.mjs): already the bold line, never printed in the open text

const sameLine = (a, b) => String(a ?? '').normalize('NFC').replace(/\s+/g, ' ').trim() === String(b ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
// P5: a progress note's marker is the prefix without its colon, then [class]: (cos-board --speak-as).
const NOTE_MARK = /^\[[a-z]+\]:/u;
const isSayLine = (l) => {
  const t = l.normalize('NFC').trim();
  return t.startsWith(SAY_PREFIX) || (t.startsWith(SAY_PREFIX.slice(0, -1)) && NOTE_MARK.test(t.slice(SAY_PREFIX.length - 1)));
};
/** The open text of a bubble: the item's text without its NÓI: and NÓI[class]: line(s) (Fable A15 MF-2: one sentence, one place). */
export const deskBodyOf = (it) => String(it.text ?? '').split('\n').filter((l) => !isSayLine(l)).join('\n').trim();
const bodyOf = deskBodyOf;

/**
 * The bubble area's max height in px so the stage keeps `keep` of the window, or null when everything fits. Pure.
 * listH is the area's height now (capped or not), listFull its content height: the area may take its own height plus the stage's surplus
 * over the floor (a deficit is negative), so a second call with the cap applied gives the same answer (no resize loop).
 */
export function deskCap({ winH, stageH, listH, listFull, keep = KEEP_STAGE, floor = LIST_FLOOR }) {
  const room = listH + (stageH - keep * winH);
  if (room >= listFull) return null;
  return Math.max(floor, Math.floor(room));
}

/** MF-2: the subtitle under the room goes when a bubble on screen now carries its sentence (say.js does not show one while a bubble does). */
function dropEchoedSubtitle(doc, says) {
  const sub = doc.getElementById('say-line');
  if (sub && !sub.hidden && says.some((say) => sameLine(say, sub.textContent))) { sub.textContent = ''; sub.hidden = true; }
}

/**
 * MF-1: keeps the bubble area (`list`) capped so the room, or the stage under Brain and Skills, keeps KEEP_STAGE of the window; the card and
 * the input below it stay pinned and the bubbles scroll. Re-fits on a window resize and when the chat block, the stage or the 3D view resize.
 */
function watchCap({ doc, composer, list }) {
  const stage = doc.getElementById('stage');
  const win = doc.defaultView;
  if (!stage || !win) return { soon: () => {}, stop: () => {} };
  let queued = false;
  let view = null;
  const ro = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(() => soon()) : null;
  function fit() {
    queued = false;
    const v = stage.querySelector('.stage3d-view');
    if (v && v !== view && ro) { view = v; ro.observe(v); } // the 3D room's view comes and goes with the room
    const roomEl = v && v.getClientRects().length ? v : stage; // the 3D room when it is on screen, else the stage (Brain, Skills HUD)
    const stageH = roomEl.getBoundingClientRect().height;
    if (!stageH || !list.getClientRects().length) return; // the Zumi tab or the bubbles are not on screen
    const cap = deskCap({ winH: win.innerHeight, stageH, listH: list.getBoundingClientRect().height, listFull: list.scrollHeight });
    const want = cap == null ? '' : `${cap}px`;
    if (list.style.maxHeight !== want) list.style.maxHeight = want;
  }
  function soon() {
    if (queued) return;
    queued = true;
    (win.requestAnimationFrame || ((f) => win.setTimeout(f, 16)))(fit);
  }
  if (ro) { ro.observe(composer); ro.observe(stage); }
  win.addEventListener('resize', soon);
  return { soon, stop: () => { if (ro) ro.disconnect(); win.removeEventListener('resize', soon); } };
}

/** True where the host has the desk API (the Tauri host). */
const deskAvailable = (zumi) => Boolean(zumi && zumi.desk && ['list', 'askback', 'onChange'].every((k) => typeof zumi.desk[k] === 'function'));

/** A fresh draft id: /^[a-z0-9-]{8,40}$/ (desk.askback). */
function newDraftId() {
  try { if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID(); } catch { /* fall back below */ }
  return `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Wires the desk into the chat block. Returns { refresh, arm(key, title), cancel(), take(text), destroy } or null.
 * take(text) is true when the sentence was taken as an askback. onArm: called when "Ask again" arms the chat box (the card strip drops its chip).
 */
export function initDeskBubbles(zumi, $, { doc = typeof document === 'undefined' ? null : document, t = i18nT, apply = i18nApply, onArm = () => {} } = {}) {
  if (!doc || !deskAvailable(zumi) || $('desk-bubbles')) return null;
  const composer = doc.querySelector('footer.composer');
  const msg = $('msg');
  if (!composer || !msg) return null;
  const api = zumi.desk;
  const node = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const button = (cls, key, act) => { const b = node('button', cls, key ? t(key) : null); b.type = 'button'; if (key) b.dataset.i18n = key; if (act) b.dataset.act = act; return b; };

  const box = node('section', 'desk-bubbles'); box.id = 'desk-bubbles'; box.hidden = true; box.setAttribute('aria-live', 'polite');
  const lost = node('p', 'desk-lost'); lost.id = 'desk-board-lost'; lost.hidden = true; lost.setAttribute('role', 'status');
  const listEl = node('div', 'desk-list');
  const note = node('p', 'desk-note'); note.setAttribute('role', 'status');
  box.append(lost, listEl, note);
  const chip = node('div', 'card-reply-chip desk-reply-chip'); chip.id = 'desk-reply-chip'; chip.hidden = true;
  const chipText = node('span', 'card-reply-text');
  const chipCancel = button('ghost slim', 'desk.replyCancel', 'cancel-askback');
  chip.append(chipText, chipCancel);
  composer.insertBefore(box, msg);
  composer.insertBefore(chip, msg);
  apply(box); apply(chip);

  let items = [];
  const closed = new Set();      // bubbles the person closed (this page only; the board keeps them)
  const opened = new Set();      // bubbles showing their full text
  let armed = null;              // { key, title }: the next message is an askback on this item
  let draft = null;              // { key, text, id }: the last unsent askback, so a retry of the same words reuses its id
  let busy = false;
  let placeholder = null;
  let board = { ok: true, reason: null };

  function paintBubble(it, extra = 0) {
    const art = node('article', `desk-bubble ${it.kind === 'ask' ? 'ask' : 'reply'}`);
    art.dataset.key = it.key;
    const head = node('header', 'desk-head');
    const label = node('span', 'desk-label', t('desk.label')); label.dataset.i18n = 'desk.label'; // repainted by a language switch
    head.append(label);
    if (extra > 0) head.append(node('span', 'desk-extra', `+${extra}`));
    head.append(node('span', 'desk-title', it.task_title));
    const sayEl = node('p', 'desk-say', it.say);
    const body = bodyOf(it);
    const text = node('p', 'desk-text', body); text.hidden = !opened.has(it.key);
    const acts = node('div', 'desk-acts');
    const more = button('ghost slim', opened.has(it.key) ? 'desk.less' : 'desk.more', 'more'); more.setAttribute('aria-expanded', String(opened.has(it.key)));
    more.hidden = !body || sameLine(body, it.say);
    const close = node('button', 'ghost slim desk-close', '×'); close.type = 'button'; close.dataset.act = 'close'; close.setAttribute('aria-label', t('desk.close')); close.title = t('desk.close');
    acts.append(more, button('ghost slim', 'desk.askback', 'askback'), button('ghost slim', 'desk.openBoard', 'open-board'), close);
    art.append(head, sayEl, text, acts);
    return art;
  }
  function paint() {
    const open = items.filter((it) => !closed.has(it.key));
    const shown = open.slice(-SHOWN);
    listEl.textContent = '';
    for (const it of shown) listEl.appendChild(paintBubble(it, open.length - shown.length));
    lost.hidden = board.ok;
    lost.textContent = board.ok ? '' : t('desk.boardLost', { reason: board.reason || 'offline' });
    box.hidden = !shown.length && board.ok && !note.textContent;
    if (armed && !items.some((it) => it.key === armed.key) && !armed.card) disarm();
    if (!box.hidden) dropEchoedSubtitle(doc, shown.map((it) => it.say));
    cap.soon();
  }

  const cap = watchCap({ doc, composer, list: listEl }); // MF-1

  async function refresh() {
    let l = null;
    try { l = await api.list(); } catch { l = null; }
    if (l && l.ok === true && Array.isArray(l.items)) {
      items = l.items.filter((it) => it && typeof it.key === 'string');
      board = l.board && l.board.ok === false ? { ok: false, reason: String(l.board.reason || '') } : { ok: true, reason: null };
      paint();
    }
    return l;
  }

  function disarm() {
    armed = null; chip.hidden = true;
    if (placeholder != null) { msg.placeholder = placeholder; placeholder = null; }
  }
  /** "Ask again" on a bubble or a board card: the chat box's next message is this item's askback. */
  function arm(key, title, card = false) {
    if (typeof key !== 'string' || !key) return;
    try { onArm(); } catch { /* the strip's own chip */ }
    armed = { key, title: String(title || ''), card };
    note.textContent = ''; // an old "sent" or "not sent" line belongs to the last askback
    chipText.textContent = t('desk.replyChip', { title: armed.title });
    chip.hidden = false;
    if (placeholder == null) { placeholder = msg.placeholder; msg.placeholder = t('desk.replyPlaceholder'); }
    msg.focus();
  }
  const showNote = (text) => { note.textContent = text; box.hidden = false; };

  async function send(key, text) {
    if (busy) return;
    busy = true;
    if (!draft || draft.key !== key || draft.text !== text) draft = { key, text, id: newDraftId() };
    let r = null;
    try { r = await api.askback({ key, text, draft_id: draft.id }); } catch { r = { ok: false, reason: 'failed' }; }
    busy = false;
    if (r && r.ok) { draft = null; disarm(); showNote(t('desk.sent')); return; }
    const reason = (r && r.reason) || 'failed';
    const why = t(`desk.why.${reason}`);
    if (!msg.value) msg.value = text; // the person's words are kept for a retry
    showNote(t('desk.notSent', { reason: why === `desk.why.${reason}` ? reason : why }));
  }

  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    const art = b && b.closest('.desk-bubble');
    if (!b || !art || !box.contains(b)) return;
    const it = items.find((x) => x.key === art.dataset.key);
    if (!it) return;
    const a = b.dataset.act;
    if (a === 'more') { if (opened.has(it.key)) opened.delete(it.key); else opened.add(it.key); paint(); }
    else if (a === 'askback') arm(it.key, it.task_title);
    else if (a === 'open-board') { const tab = doc.querySelector('.tab[data-tab="board"]'); if (tab) tab.click(); }
    else if (a === 'close') { closed.add(it.key); paint(); }
  });
  chipCancel.addEventListener('click', disarm);

  const off = api.onChange(() => { refresh(); });
  doc.addEventListener('zumi:tab', (e) => { if (e && e.detail === 'zumi') refresh(); });
  refresh();

  return {
    refresh,
    /** "Ask again" from a board card (cards-strip.js): its key is the card's ask '<ask>@<rev>'. */
    arm: (key, title) => arm(key, title, true),
    cancel: disarm,
    /** The chat box's Enter path: with "Ask again" on, the sentence is the askback, not a chat turn. */
    take(text) {
      const s = String(text == null ? '' : text).trim();
      if (!armed || !s) return false;
      send(armed.key, s);
      return true;
    },
    destroy() { if (typeof off === 'function') off(); cap.stop(); box.remove(); chip.remove(); },
  };
}
