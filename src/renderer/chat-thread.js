// T-31-DESK layout A: the chat's history, opened in place ("History (n)", CONCEPT A: a light glass thread grows upward above the last message,
// with a top fade and an "↑ n earlier messages · scroll" cue, so it is plain that the list scrolls). What it lists, oldest first:
//   - the turns the host kept in local memory (memory.list kind 'turn', the same source as Search chats; Tauri host with Memory on);
//   - every sentence sent from the chat box on this page and every reply Zumi gave (the 'zumi:caption' event of the talk code);
//   - the front desk's replies (desk.list, the same items the front desk bubble shows).
// Nothing is sent anywhere by this file; every text is set with textContent. Built here, not in index.html, like chat-search.js.
import { t as i18nT, apply as i18nApply, onLocaleChange } from './i18n.js';

const MEMORY_LIMIT = 30;
const SHOW_CHARS = 600;

const cut = (s) => { const a = Array.from(String(s == null ? '' : s).trim()); return a.length > SHOW_CHARS ? `${a.slice(0, SHOW_CHARS).join('')}…` : a.join(''); };
const sayOf = (it) => String((it && (it.say || it.text)) || '').split('\n').filter((l) => !/^NÓI(\[[a-z]+\])?:/u.test(l.normalize('NFC').trim())).join(' ').trim();

/**
 * Pure: the thread's rows, oldest first, from the three sources. A memory turn gives two rows (the sentence, then the reply); a page row that
 * the memory already holds (same words, same side, within a minute) is shown once. -> [{ who: 'you'|'zumi'|'desk', text, at }]
 */
export function threadRows({ memory = [], page = [], desk = [] } = {}) {
  const rows = [];
  for (const m of Array.isArray(memory) ? memory : []) {
    const at = Number(m && m.createdAt) || 0;
    if (m && m.text) rows.push({ who: 'you', text: cut(m.text), at });
    if (m && m.reply) rows.push({ who: 'zumi', text: cut(m.reply), at: at + 1 });
  }
  const same = (a, b) => a.who === b.who && a.text === b.text && Math.abs(a.at - b.at) < 60000;
  for (const p of Array.isArray(page) ? page : []) {
    const row = { who: p.who === 'zumi' ? 'zumi' : 'you', text: cut(p.text), at: Number(p.at) || 0 };
    if (row.text && !rows.some((r) => same(r, row))) rows.push(row);
  }
  for (const d of Array.isArray(desk) ? desk : []) {
    const text = cut(sayOf(d));
    if (text) rows.push({ who: 'desk', text, at: Date.parse(d.at || '') || 0, title: String(d.task_title || '') });
  }
  return rows.sort((a, b) => a.at - b.at);
}

/** Builds the "History (n)" chip and the (closed) thread above the chat box. Returns { add, open, close, toggle, count, refresh, rows } or null. */
export function initChatThread(zumi, $, { doc = typeof document === 'undefined' ? null : document, t = i18nT, apply = i18nApply, now = () => Date.now() } = {}) {
  if (!doc || $('chat-thread')) return null;
  const composer = doc.querySelector('footer.composer');
  const msg = $('msg');
  if (!composer || !msg) return null;
  const node = (tag, cls, text, id) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; if (id) e.id = id; return e; };

  const btn = node('button', 'ghost slim', null, 'chat-history-btn');
  btn.type = 'button';
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-controls', 'chat-thread');
  const panel = node('section', 'chat-thread', null, 'chat-thread');
  panel.hidden = true;
  panel.setAttribute('aria-label', t('chat.history.title'));
  const cue = node('button', 'chat-thread-cue', '', 'chat-thread-cue');
  cue.type = 'button';
  cue.hidden = true;
  const list = node('ol', 'chat-thread-list', null, 'chat-thread-list');
  list.tabIndex = 0;
  list.setAttribute('aria-live', 'polite');
  panel.append(cue, list);
  composer.insertBefore(btn, msg);
  composer.insertBefore(panel, msg);

  const page = [];
  let memory = [];
  let desk = [];
  let rows = [];

  const paintBtn = () => {
    btn.textContent = `${t('chat.history.btn', { n: rows.length })} ${panel.hidden ? '▴' : '▾'}`;
    btn.setAttribute('aria-expanded', String(!panel.hidden));
  };
  function paintCue() {
    if (panel.hidden) { cue.hidden = true; return; }
    const top = list.getBoundingClientRect().top;
    const above = [...list.children].filter((li) => li.getBoundingClientRect().bottom <= top + 2).length;
    cue.hidden = above === 0;
    cue.textContent = t('chat.history.earlier', { n: above });
    panel.classList.toggle('scrolls', list.scrollHeight > list.clientHeight + 1);
  }
  function paintList() {
    list.textContent = '';
    if (!rows.length) { list.appendChild(node('li', 'chat-msg empty', t('chat.history.empty'))); return; }
    for (const r of rows) {
      const li = node('li', `chat-msg ${r.who}`);
      const who = r.who === 'you' ? t('chat.history.you') : r.who === 'desk' ? t('desk.label') : 'Zumi';
      li.appendChild(node('span', 'chat-msg-who', who));
      li.appendChild(node('span', 'chat-msg-text', r.text));
      list.appendChild(li);
    }
  }
  function rebuild() {
    rows = threadRows({ memory, page, desk });
    paintBtn();
    if (!panel.hidden) { const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 4; paintList(); if (atEnd) list.scrollTop = list.scrollHeight; paintCue(); }
  }
  async function refresh() {
    if (zumi && zumi.memory && typeof zumi.memory.list === 'function') {
      try { const r = await zumi.memory.list({ kind: 'turn', limit: MEMORY_LIMIT }); const items = Array.isArray(r) ? r : (r && Array.isArray(r.items) ? r.items : []); memory = items.filter((x) => x && x.kind !== 'note'); } catch { /* memory off: page rows only */ }
    }
    if (zumi && zumi.desk && typeof zumi.desk.list === 'function') {
      try { const l = await zumi.desk.list(); if (l && l.ok === true && Array.isArray(l.items)) desk = l.items; } catch { /* no desk */ }
    }
    rebuild();
  }
  function open() { panel.hidden = false; paintList(); list.scrollTop = list.scrollHeight; paintBtn(); (doc.defaultView.requestAnimationFrame || setTimeout)(() => paintCue()); }
  function close() { panel.hidden = true; paintBtn(); paintCue(); }
  btn.addEventListener('click', () => { if (panel.hidden) open(); else close(); });
  list.addEventListener('scroll', paintCue, { passive: true });
  cue.addEventListener('click', () => { list.scrollBy({ top: -list.clientHeight * 0.8, behavior: 'smooth' }); });
  doc.addEventListener('zumi:caption', (e) => { const text = e && e.detail; if (typeof text === 'string' && text.trim()) { page.push({ who: 'zumi', text, at: now() }); rebuild(); } });
  if (zumi && zumi.desk && typeof zumi.desk.onChange === 'function') { try { zumi.desk.onChange(() => { refresh(); }); } catch { /* no change feed */ } }
  apply(panel);
  paintBtn();
  refresh();
  const repaint = () => { panel.setAttribute('aria-label', t('chat.history.title')); paintBtn(); if (!panel.hidden) { paintList(); paintCue(); } };
  if (t === i18nT) onLocaleChange(repaint);

  return {
    /** A sentence the person sent from the chat box (app.js onSend). */
    add(text) { if (typeof text === 'string' && text.trim()) { page.push({ who: 'you', text, at: now() }); rebuild(); } },
    open, close, toggle: () => (panel.hidden ? open() : close()),
    count: () => rows.length,
    rows: () => rows.slice(),
    refresh,
    repaint,
  };
}
