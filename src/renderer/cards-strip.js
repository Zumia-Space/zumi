// The "needs you" card strip in the chat block (T-31 alpha.16 L3, FABLE-ORCA-LEARN-PLAN 5.4): ONE card at a time, the one the host says is shown
// (cards.list().shown: the oldest open ask, then suggestions), with "1 / N". Its label (needs you or suggestion), the title, two lines of context, one
// button per option (the suggested one filled and tagged), Later (three presets), Answer differently (a chip on the chat box: the next message
// is the answer, not a chat turn), Skip and See all (every card, open and closed, inside the chat block). A count on the Zumi tab.
// It sits in the chat block (footer.composer), never under the 3D room. Built here, not in index.html, like agent-chat.js: a host without
// zumi.cards shows nothing. Every text is set with textContent (a card's text is data: a title holding markup shows as that text).
// The page never raises a card (there is no cards.open); it lists, answers, puts off and skips them. Routes: docs/maus/bots-routes.json.
// T-31-DESK P4: a board card (source type 'board', a decision from the live board) is answered by a tap only: its verdict buttons read in the UI
// language, and it adds "Ask again" (desk-bubbles.js arms the chat box for desk.askback) and "Open on the board". Its tap is the board write
// itself: a refusal keeps the card with a plain reason (locked adds the unlock prompt: the Board tab), a changed question keeps it too.
import { t as i18nT, apply as i18nApply } from './i18n.js';

/** True where the host has the cards API (the Tauri host). */
const cardsAvailable = (zumi) => Boolean(zumi && zumi.cards && ['list', 'answer', 'snooze', 'dismiss'].every((k) => typeof zumi.cards[k] === 'function'));

const SNOOZES = ['hour', 'morning', 'week'];
const NOTE_AFTER_MOVE_MS = 4000; // a done line under the NEXT card (Fable A15 MF-3)

/** Wires the strip into the chat block. Returns { refresh, take(text) } or null. take(text) is true when the sentence was taken as a card's answer. */
export function initCardsStrip(zumi, $, { doc = typeof document === 'undefined' ? null : document, t = i18nT, apply = i18nApply, onAskback = null, onOther = () => {} } = {}) {
  if (!doc || !cardsAvailable(zumi) || $('card-strip')) return null;
  const composer = doc.querySelector('footer.composer');
  const msg = $('msg');
  if (!composer || !msg) return null;
  const api = zumi.cards;
  const node = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const button = (cls, key, act) => { const b = node('button', cls, key ? t(key) : null); b.type = 'button'; if (key) b.dataset.i18n = key; if (act) b.dataset.act = act; return b; };

  const strip = node('section', 'card-strip'); strip.id = 'card-strip'; strip.hidden = true; strip.setAttribute('aria-live', 'polite');
  const head = node('div', 'card-head');
  const label = node('span', 'card-label');
  const count = node('span', 'card-count');
  head.append(label, count);
  const title = node('p', 'card-title');
  const context = node('p', 'card-context');
  const options = node('div', 'card-options');
  const acts = node('div', 'card-acts');
  const later = button('ghost slim', 'cards.later', 'later'); later.setAttribute('aria-expanded', 'false');
  const other = button('ghost slim', 'cards.other', 'other');
  const askback = button('ghost slim', 'desk.askback', 'askback');
  const openBoard = button('ghost slim', 'desk.openBoard', 'open-board');
  const skip = button('ghost slim', 'cards.dismiss', 'dismiss');
  const all = button('ghost slim', 'cards.all', 'all'); all.setAttribute('aria-expanded', 'false');
  acts.append(later, other, askback, openBoard, skip, all);
  const snoozeRow = node('div', 'card-snooze'); snoozeRow.hidden = true;
  for (const w of SNOOZES) snoozeRow.appendChild(button('ghost slim', `cards.snooze.${w}`, `snooze-${w}`));
  const note = node('p', 'card-note'); note.setAttribute('role', 'status');
  const unlock = button('ghost slim', 'desk.unlock', 'unlock'); unlock.hidden = true;
  const noteRow = node('div', 'card-note-row'); noteRow.append(note, unlock);
  strip.append(head, title, context, options, acts, snoozeRow, noteRow);
  const list = node('section', 'card-all'); list.id = 'card-all'; list.hidden = true;
  const listHead = node('div', 'card-all-head');
  const listTitle = node('h3', null, t('cards.allTitle')); listTitle.dataset.i18n = 'cards.allTitle';
  const listClose = button('ghost slim', 'cards.close', 'close-all');
  listHead.append(listTitle, listClose);
  const listBody = node('ul', 'card-all-list');
  list.append(listHead, listBody);
  const chip = node('div', 'card-reply-chip'); chip.id = 'card-reply-chip'; chip.hidden = true;
  const chipText = node('span', 'card-reply-text');
  const chipCancel = button('ghost slim', 'cards.replyCancel', 'cancel-reply');
  chip.append(chipText, chipCancel);
  composer.insertBefore(strip, msg);
  composer.insertBefore(list, msg);
  composer.insertBefore(chip, msg);
  apply(strip); apply(list); apply(chip);
  // The count on the Zumi tab (sidebar)
  const tab = doc.querySelector('.tab[data-tab="zumi"]');
  const badge = node('span', 'tab-count'); badge.hidden = true;
  if (tab) tab.appendChild(badge);

  let shown = null;
  let replyTo = null;          // the card "Answer differently" answers with the next message
  let busy = false;            // one host call at a time: a double click never answers twice
  let placeholder = null;

  function paintBadge(n) {
    badge.hidden = !n;
    badge.textContent = n > 9 ? '9+' : String(n || '');
    if (tab) { if (n) tab.setAttribute('aria-label', t('cards.tabCount', { n })); else tab.removeAttribute('aria-label'); }
  }
  function endReply() {
    replyTo = null; chip.hidden = true;
    if (placeholder != null) { msg.placeholder = placeholder; placeholder = null; }
  }
  const isBoard = (c) => Boolean(c && c.source && c.source.type === 'board');
  const showBoardTab = () => { const tb = doc.querySelector('.tab[data-tab="board"]'); if (tb) tb.click(); };
  // A board card's verdict buttons read in the UI language; every other label is the card's own text.
  const optionLabel = (c, o) => (isBoard(c) && (o.id === 'approve' || o.id === 'reject') ? t(`desk.verdict.${o.id}`) : o.label);
  // A board card's refusal in plain words (desk.fail.*); anything else keeps the generic line.
  const failText = (c, error) => { const k = `desk.fail.${error}`; const s = isBoard(c) ? t(k) : k; return s !== k ? s : t('cards.fail', { error }); };
  // The note under the card. A line with no placeholder keeps its key (data-i18n), so a language switch repaints it like the chrome.
  let noteTimer = null;
  // Fable A15 MF-3: a done line confirms the card that left; under the next card it would read as that card's state, so it goes after 4 s
  function clearNoteLater() {
    const said = note.textContent;
    noteTimer = setTimeout(() => { noteTimer = null; if (note.textContent === said) { note.textContent = ''; delete note.dataset.i18n; } }, NOTE_AFTER_MOVE_MS);
  }
  function setNote(r, okKey, card) {
    if (noteTimer) { clearTimeout(noteTimer); noteTimer = null; }
    const error = (r && r.error) || 'unknown';
    const k = r && r.ok ? okKey : isBoard(card) && t(`desk.fail.${error}`) !== `desk.fail.${error}` ? `desk.fail.${error}` : null;
    note.textContent = k ? t(k) : failText(card, error);
    if (k) note.dataset.i18n = k; else delete note.dataset.i18n;
  }

  function paint(l) {
    const before = shown && shown.id;
    shown = l && l.shown ? l.shown : null;
    if (!shown || shown.id !== before) unlock.hidden = true;
    paintBadge(l ? l.count : 0);
    strip.hidden = !shown;
    snoozeRow.hidden = true; later.setAttribute('aria-expanded', 'false');
    if (replyTo && (!shown || shown.id !== replyTo.id)) endReply();
    if (!shown) return;
    strip.dataset.kind = shown.kind;
    strip.dataset.source = shown.source && shown.source.type === 'board' ? 'board' : '';
    // data-i18n on every UI-language string, so a language switch (i18n apply) repaints the open card, not only the static buttons
    label.dataset.i18n = isBoard(shown) ? 'desk.card.label' : shown.kind === 'suggestion' ? 'cards.label.suggestion' : 'cards.label.ask';
    label.textContent = t(label.dataset.i18n);
    count.textContent = l.count > 1 ? t('cards.count', { i: 1, n: l.count }) : '';
    title.textContent = shown.title;
    context.textContent = shown.context || '';
    context.hidden = !shown.context;
    options.textContent = '';
    for (const o of shown.options) {
      const rec = o.id === shown.recommended;
      const b = button(rec ? 'primary slim' : 'ghost slim', null, 'pick');
      b.dataset.option = o.id;
      const optLabel = node('span', 'card-opt-label', optionLabel(shown, o));
      if (isBoard(shown) && (o.id === 'approve' || o.id === 'reject')) optLabel.dataset.i18n = `desk.verdict.${o.id}`;
      b.appendChild(optLabel);
      if (rec) { const tag = node('span', 'card-rec', t('cards.recommended')); tag.dataset.i18n = 'cards.recommended'; b.appendChild(tag); }
      options.appendChild(b);
    }
    other.hidden = !shown.allowText;
    askback.hidden = !isBoard(shown) || typeof onAskback !== 'function';
    openBoard.hidden = !isBoard(shown);
  }

  async function refresh() {
    let l = null;
    try { l = await api.list(); } catch { l = null; }
    if (l && Array.isArray(l.items) && (l.shown === null || (l.shown && Array.isArray(l.shown.options)))) paint(l); // anything else is not a cards.list answer
    if (!list.hidden) await paintAll();
    return l;
  }

  /** One host call from a button: the strip is disabled until it returns, so a second click cannot send it again. */
  async function act(fn, doneKey) {
    if (busy || !shown) return null;
    busy = true;
    const card = shown;
    strip.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    let r = null;
    try { r = await fn(shown.id); } catch (e) { r = { ok: false, error: (e && e.message) || String(e) }; }
    strip.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    busy = false;
    setNote(r, doneKey, card);
    await refresh();
    if (r && r.ok && (!shown || shown.id !== card.id)) clearNoteLater();
    unlock.hidden = !(r && !r.ok && r.error === 'locked' && isBoard(card) && shown && shown.id === card.id);
    return r;
  }

  const stateText = (c) => t(`cards.state.${c.state}`);
  async function paintAll() {
    let l = null;
    try { l = await api.list({ all: true }); } catch { l = null; }
    listBody.textContent = '';
    const items = l && Array.isArray(l.items) ? l.items : [];
    for (const c of items) {
      const li = node('li', `card-all-item ${c.state}`);
      li.append(node('span', 'card-all-state', stateText(c)), node('span', 'card-all-title', c.title));
      if (c.answer) {
        const picked = c.answer.option ? (c.options.find((o) => o.id === c.answer.option) || {}).label : c.answer.text;
        if (picked) li.appendChild(node('span', 'card-all-answer', picked));
      }
      listBody.appendChild(li);
    }
    if (!items.length) listBody.appendChild(node('li', 'card-all-item muted', t('cards.none')));
  }

  strip.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled || !strip.contains(b)) return;
    const a = b.dataset.act;
    if (a === 'pick') act((id) => api.answer(id, { option: b.dataset.option }), 'cards.answered');
    else if (a === 'later') { snoozeRow.hidden = !snoozeRow.hidden; later.setAttribute('aria-expanded', String(!snoozeRow.hidden)); }
    else if (a && a.startsWith('snooze-')) act((id) => api.snooze(id, a.slice(7)), 'cards.snoozed');
    else if (a === 'dismiss') act((id) => api.dismiss(id), 'cards.dismissed');
    else if (a === 'askback' && shown && isBoard(shown) && typeof onAskback === 'function') { endReply(); onAskback({ key: String(shown.source.ref).split('/').pop(), title: shown.title }); }
    else if (a === 'open-board' || a === 'unlock') showBoardTab();
    else if (a === 'other' && shown) {
      try { onOther(); } catch { /* the desk's own chip */ }
      replyTo = shown;
      chipText.textContent = t('cards.replyChip', { title: shown.title });
      chip.hidden = false;
      if (placeholder == null) { placeholder = msg.placeholder; msg.placeholder = t('cards.replyPlaceholder'); }
      msg.focus();
    } else if (a === 'all') { list.hidden = !list.hidden; all.setAttribute('aria-expanded', String(!list.hidden)); if (!list.hidden) paintAll(); }
  });
  listClose.addEventListener('click', () => { list.hidden = true; all.setAttribute('aria-expanded', 'false'); });
  chipCancel.addEventListener('click', endReply);

  const off = typeof api.onChange === 'function' ? api.onChange(() => { refresh(); }) : null;
  doc.addEventListener('zumi:tab', (e) => { if (e && e.detail === 'zumi') refresh(); });
  refresh();

  return {
    refresh,
    /** The chat box's Enter path: with "Answer differently" on, the sentence is that card's answer (cards.answer { text }), not a chat turn. */
    take(text) {
      const s = String(text == null ? '' : text).trim();
      if (!replyTo || !s) return false;
      const id = replyTo.id;
      const replyBoard = isBoard(replyTo);
      endReply();
      (async () => {
        let r = null;
        try { r = await api.answer(id, { text: s }); } catch (e) { r = { ok: false, error: (e && e.message) || String(e) }; }
        setNote(r, 'cards.answered', { source: { type: replyBoard ? 'board' : '' } });
        await refresh();
      })();
      return true;
    },
    /** Drops the "Answer differently" chip (desk-bubbles.js arms the chat box for an askback). */
    cancelReply: () => endReply(),
    destroy() { if (off) off(); strip.remove(); list.remove(); chip.remove(); badge.remove(); },
  };
}
