// T-31-DESK layout A (owner fb-36881, verbatim: "Phương án A ok nhất nhưng cần thêm các tính năng thu gọn hoặc tắt bật các bảng holo này tùy ý
// user chứ ko cố định"; spec: the desk-layout concept, variant A, in the owner's lane notes). On the room stage:
//   - two rails around Zumi: the left rail is "my work" (Task updates with the task's progress strip, then the Working panel, the 3D screen
//     beside her), the right rail is "needs me" (Waiting on you, then the board decision dock); a rail never reaches her body box;
//   - the chat floats in the room, bottom left, with no strip and no outer box: the last message (the front desk's newest reply, folded in
//     here with More / Ask again / Open on the board, and the last turn), the chips (Do a task, Search chats, History (n)) and the input pill
//     (attach, the box, Dictate, send). The history opens in place (chat-thread.js). The room runs to the bottom edge of the window;
//   - Activity and the "Bảng" menu sit in the bottom-right corner.
// Panel controls: each panel (task updates, working, waiting on you, board decision, chat) folds to a small pill and back, and the "Bảng"
// menu shows or hides each one; "Hiện lại tất cả" resets. The state persists (desk-panels.js, the app's own localStorage). The chat can be
// minimised to its pill but never lost: one tap brings it back.
// A 3D-room guest (a native webview over the stage) or the Brain / Skills cards take the stage: then everything goes back to where it was
// (the chat block under the stage, the Activity button in it), exactly like desk-dock.js sends its cards back, and comes back after.
// Placement is measured, not guessed: each frame that something changed, the rails stack from the top, the chat sizes to the room left under
// the left rail (and under the Working screen's projected rect), and every width stops short of her body box (the rest pose of the live
// avatar, see app.js deskBodyBox), so no panel covers her at any window size.
import { t as i18nT, apply as i18nApply, onLocaleChange } from './i18n.js';
import { DESK_PANEL_IDS, readDeskPanels, saveDeskPanels, withPanel, panelMode, anyChanged } from './desk-panels.js';

const STAGE_TAKEN = '.nx-brain-open, .nx-skills-open';
const GAP = 10; // px between stacked panels
const BODY_GAP = 18; // px between a panel and her body box (her rest pose breathes a few px; the checks grow the box by 8)
const THREAD_MIN = 170; // px: an open history shows at least this much of the thread (the rail above gives way)
const MIN_RAIL = 200; // px: a rail never gets narrower than this (a window under ~1100 px may then reach her arm; the arm yield covers it)
const CHAT_MAX_W = 460; // px: the chat column never grows past this on a wide window
const SEND_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l15-7-5 15-3-6z"/><path d="M11 14l8-9"/></svg>';
const CHAT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>';

/**
 * @param {object} o
 * @param {(id: string) => HTMLElement | null} o.$
 * @param {Document} [o.doc]
 * @param {Storage} [o.storage]
 * @param {() => boolean} [o.room3dActive]
 * @param {() => ({left: number, top: number, right: number, bottom: number} | null)} [o.bodyBox]  her body box in client px (rest pose), or null
 * @param {{ wanted: () => boolean, rect: () => ({left: number, top: number, right: number, bottom: number} | null), setUserOff: (off: boolean) => void, setSlot: (slot: {left: number, top: number, width: number} | null) => void }} [o.working]
 *   the 3D Working screen: wanted = the working signal would show it; rect = its projected rect in client px while shown; setUserOff = the user
 *   folded/hid it; setSlot = the left-rail slot (client px) it is drawn in, null = its own spot beside her hips (outside layout A)
 * @param {() => void} [o.onSendClick]  the send button: the same path as Enter in the box
 */
export function initDeskLayout({ $, doc = typeof document === 'undefined' ? null : document, storage = (typeof localStorage !== 'undefined' ? localStorage : null), room3dActive = () => Boolean(globalThis.__zumiRoom3dActive), bodyBox = () => null, working = null, onSendClick = null, t = i18nT, apply = i18nApply } = {}) {
  const stage = doc && $('stage');
  const tab = doc && $('tab-zumi');
  const composer = doc && doc.querySelector('footer.composer');
  const msg = doc && $('msg');
  if (!stage || !tab || !composer || !msg || $('desk-chat')) return null;
  const win = doc.defaultView;
  const raf = win && typeof win.requestAnimationFrame === 'function' ? win.requestAnimationFrame.bind(win) : (f) => setTimeout(f, 16);
  const node = (tag, cls, text, id) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; if (id) e.id = id; return e; };
  let state = readDeskPanels(storage);

  // ---------------- nodes ----------------
  const chat = node('section', 'desk-chat', null, 'desk-chat'); chat.hidden = true; chat.setAttribute('aria-label', t('panels.chat'));
  const inputPill = node('div', 'chat-pill', null, 'chat-pill');
  const send = node('button', 'chat-send', null, 'chat-send'); send.type = 'button'; send.innerHTML = SEND_ICON;
  const fold = node('button', 'ghost slim chat-fold panel-fold', null, 'chat-fold'); fold.type = 'button'; fold.dataset.panel = 'chat'; fold.textContent = '▾';
  const corner = node('div', 'desk-corner', null, 'desk-corner'); corner.hidden = true;
  const panelsBtn = node('button', 'ghost slim desk-panels-btn', null, 'desk-panels-btn'); panelsBtn.type = 'button';
  panelsBtn.setAttribute('aria-haspopup', 'menu'); panelsBtn.setAttribute('aria-expanded', 'false'); panelsBtn.setAttribute('aria-controls', 'desk-panels-menu');
  const menu = node('div', 'desk-panels-menu', null, 'desk-panels-menu'); menu.hidden = true; menu.setAttribute('role', 'menu');
  const menuItems = {};
  for (const id of DESK_PANEL_IDS) {
    const b = node('button', 'desk-panels-item'); b.type = 'button'; b.dataset.panel = id; b.setAttribute('role', 'menuitemcheckbox');
    b.append(node('span', 'desk-panels-check'), node('span', 'desk-panels-label'));
    menuItems[id] = b; menu.appendChild(b);
  }
  menu.appendChild(node('div', 'desk-panels-sep'));
  const resetBtn = node('button', 'desk-panels-item desk-panels-reset', null, 'desk-panels-reset'); resetBtn.type = 'button'; resetBtn.setAttribute('role', 'menuitem');
  menu.appendChild(resetBtn);
  corner.append(menu, panelsBtn);
  // One pill per panel: the folded panel, where the panel was. They live in their own pointer-transparent layer over the stage.
  const pillLayer = node('div', 'desk-pills', null, 'desk-pills'); pillLayer.hidden = true;
  const pills = {};
  for (const id of DESK_PANEL_IDS) {
    const p = node('button', `desk-pill desk-pill-${id}`, null, `desk-pill-${id}`); p.type = 'button'; p.dataset.panel = id; p.hidden = true;
    if (id === 'chat') p.innerHTML = CHAT_ICON;
    p.append(node('span', 'desk-pill-dot'), node('span', 'desk-pill-label'), node('span', 'desk-pill-caret', '▸'));
    pills[id] = p; pillLayer.appendChild(p);
  }
  stage.append(pillLayer, chat, corner);

  // The fold button on each panel's own header (built here, so the panel modules stay as they are). The Working screen is 3D: its fold is the menu.
  const heads = {
    updates: () => doc.querySelector('#hud .hud-updates > .hud-head'),
    waiting: () => doc.querySelector('#hud .hud-asks > .hud-head'),
    decision: () => doc.querySelector('#card-strip > .card-head'),
  };
  const folds = { chat: fold };
  for (const [id, head] of Object.entries(heads)) {
    const h = head();
    if (!h) continue;
    const b = node('button', 'panel-fold', '▾', `panel-fold-${id}`); b.type = 'button'; b.dataset.panel = id;
    h.appendChild(b); folds[id] = b;
  }

  const els = {
    hud: () => $('hud'),
    left: () => doc.querySelector('#hud > .hud-left'),
    right: () => doc.querySelector('#hud > .hud-right'),
    dock: () => $('desk-dock'),
    strip: () => $('card-strip'),
  };

  // ---------------- labels (repainted on a language switch) ----------------
  const label = (id) => {
    if (id === 'waiting') { const title = $('hud-asks-title'); return (title && title.textContent.trim()) || t('panels.waiting'); }
    if (id === 'decision') { const c = doc.querySelector('#card-strip .card-count'); const n = c && c.textContent.trim(); return n ? `${t('panels.decision')} ${n}` : t('panels.decision'); }
    if (id === 'chat') return t('chat.pill');
    return t(`panels.${id}`);
  };
  function paintLabels() {
    panelsBtn.textContent = t('panels.btn');
    panelsBtn.title = t('panels.menu'); menu.setAttribute('aria-label', t('panels.menu'));
    resetBtn.textContent = t('panels.reset');
    send.title = t('chat.send'); send.setAttribute('aria-label', t('chat.send'));
    chat.setAttribute('aria-label', t('panels.chat'));
    for (const id of DESK_PANEL_IDS) {
      menuItems[id].querySelector('.desk-panels-label').textContent = t(`panels.${id}`);
      pills[id].querySelector('.desk-pill-label').textContent = label(id);
      pills[id].title = `${t('panels.expand')}: ${t(`panels.${id}`)}`;
      pills[id].setAttribute('aria-label', pills[id].title);
    }
    for (const [id, b] of Object.entries(folds)) { b.title = id === 'chat' ? t('chat.fold') : `${t('panels.collapse')}: ${t(`panels.${id}`)}`; b.setAttribute('aria-label', b.title); }
  }

  // ---------------- moves (layout A on / off) ----------------
  // Each moved node remembers its exact place; off puts every one back in reverse order (the desk-dock.js toChat pattern).
  let moved = [];
  const moveTo = (el, parent, before = null) => { if (!el) return; if (el.parentNode) moved.push({ el, parent: el.parentNode, next: el.nextSibling }); parent.insertBefore(el, before); };
  let active = false;
  function activate() {
    if (active) return;
    active = true;
    moved = [];
    tab.classList.add('layout-a');
    moveTo($('talk'), chat);
    moveTo(composer, chat);
    // the input pill: attach, the box, Dictate, send -- one glass shape
    const attach = $('chat-attach-btn');
    const mic = $('voice-mic');
    composer.appendChild(inputPill);
    // (their icons are CSS masks: the i18n repaint sets each button's textContent, which would wipe an inline svg)
    if (attach) moveTo(attach, inputPill);
    moveTo(msg, inputPill);
    if (mic) moveTo(mic, inputPill);
    inputPill.appendChild(send);
    moveTo(fold, composer, inputPill);
    // Activity: the button and its panel go to the corner, left of "Bảng"
    const act = $('agent-activity-btn'), actPanel = $('agent-activity');
    if (actPanel) moveTo(actPanel, corner, menu);
    if (act) moveTo(act, corner, panelsBtn);
    chat.hidden = false; corner.hidden = false; pillLayer.hidden = false;
    applyState();
    place(); // now, not a frame later: a card read right after the 3D room / Brain hands the stage back is already in its rail
  }
  function deactivate() {
    if (!active) return;
    active = false;
    for (const { el, parent, next } of moved.reverse()) parent.insertBefore(el, next && next.parentNode === parent ? next : null);
    moved = [];
    inputPill.remove(); send.remove(); fold.remove();
    tab.classList.remove('layout-a');
    chat.hidden = true; corner.hidden = true; pillLayer.hidden = true;
    closeMenu();
    clearPlacement();
    if (working && typeof working.setSlot === 'function') working.setSlot(null);
    applyState();
  }
  const follow = () => { if (room3dActive() || stage.matches(STAGE_TAKEN)) deactivate(); else activate(); };

  // ---------------- the panel state ----------------
  function applyState() {
    const m = (id) => (active ? panelMode(state, id) : 'full'); // outside layout A nothing is folded (the old layout has no pills)
    const left = els.left(), right = els.right(), dock = els.dock();
    if (left) { left.classList.toggle('desk-folded', m('updates') !== 'full'); }
    if (right) { right.classList.toggle('desk-folded', m('waiting') !== 'full'); }
    if (dock) dock.classList.toggle('desk-folded', m('decision') !== 'full');
    chat.classList.toggle('desk-folded', m('chat') !== 'full');
    if (working && typeof working.setUserOff === 'function') { try { working.setUserOff(m('working') !== 'full'); } catch { /* the 3D screen is not up yet */ } }
    for (const id of DESK_PANEL_IDS) {
      const mode = panelMode(state, id);
      menuItems[id].setAttribute('aria-checked', String(mode !== 'none' && !(id === 'chat' && mode === 'pill')));
      menuItems[id].querySelector('.desk-panels-check').textContent = mode === 'none' || (id === 'chat' && mode === 'pill') ? '' : '✓';
    }
    resetBtn.disabled = !anyChanged(state);
    // a list that was folded measured 0 high; the HUD re-fits its rows on resize (hud.js refit)
    if (win) win.dispatchEvent(new win.Event('resize'));
    soon();
  }
  function setState(next) { state = saveDeskPanels(next, storage); applyState(); }
  const fold_ = (id) => setState(withPanel(state, id, { collapsed: true }));
  const unfold = (id) => setState(withPanel(state, id, { collapsed: false, hidden: false }));
  for (const [id, b] of Object.entries(folds)) b.addEventListener('click', (e) => { e.stopPropagation(); fold_(id); });
  for (const id of DESK_PANEL_IDS) pills[id].addEventListener('click', () => { unfold(id); if (id === 'chat') msg.focus(); });

  // ---------------- the "Bảng" menu ----------------
  function openMenu() { menu.hidden = false; panelsBtn.setAttribute('aria-expanded', 'true'); const first = menu.querySelector('button'); if (first) first.focus(); }
  function closeMenu() { menu.hidden = true; panelsBtn.setAttribute('aria-expanded', 'false'); }
  panelsBtn.addEventListener('click', () => { if (menu.hidden) openMenu(); else closeMenu(); });
  menu.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('button');
    if (!b || !menu.contains(b)) return;
    if (b === resetBtn) { setState(null); return; }
    const id = b.dataset.panel;
    const mode = panelMode(state, id);
    if (id === 'chat') setState(withPanel(state, id, { collapsed: mode === 'full' })); // the chat folds, it is never hidden
    else setState(withPanel(state, id, { hidden: mode !== 'none' }));
  });
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeMenu(); panelsBtn.focus(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...menu.querySelectorAll('button:not([disabled])')];
    const i = items.indexOf(doc.activeElement);
    const next = items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
    if (next) { next.focus(); e.preventDefault(); }
  });
  doc.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target) && e.target !== panelsBtn) closeMenu(); });
  send.addEventListener('click', () => { if (typeof onSendClick === 'function') onSendClick(); msg.focus(); });

  // ---------------- placement ----------------
  const px = (v) => `${Math.round(v)}px`;
  const shown = (el) => Boolean(el) && !el.hidden && el.getClientRects().length > 0 && !el.closest('[hidden]');
  function clearPlacement() {
    for (const el of [els.left(), els.right(), els.dock(), $('analysis'), $('an-off')]) if (el) { el.style.top = ''; el.style.left = ''; el.style.right = ''; el.style.bottom = ''; el.style.maxHeight = ''; el.style.width = ''; el.style.overflowY = ''; }
    for (const v of ['--rail-l-w', '--rail-r-w', '--chat-w', '--chat-thread-max']) stage.style.removeProperty(v);
  }
  let queued = false;
  function soon() { if (queued) return; queued = true; raf(() => { queued = false; place(); }); }
  function place() {
    if (!active) return;
    const sr = stage.getBoundingClientRect();
    if (!sr.width || !sr.height) return;
    const L = Math.max(12, sr.width * 0.012), T = Math.max(12, sr.height * 0.021), B = Math.max(12, sr.height * 0.016);
    const body = body_ ? { left: body_.left - sr.left, right: body_.right - sr.left, top: body_.top - sr.top, bottom: body_.bottom - sr.top } : null;
    // widths: each rail stops GAP short of her body box; the concept's widths (24.2 / 22.7 / 32.5 % of the room) are the ceiling
    const leftRoom = body ? body.left - BODY_GAP - L : sr.width * 0.242;
    const rightRoom = body ? sr.width - L - (body.right + BODY_GAP) : sr.width * 0.227;
    const railL = Math.max(MIN_RAIL, Math.min(sr.width * 0.242, 340, leftRoom));
    const railR = Math.max(MIN_RAIL, Math.min(sr.width * 0.25, 346, rightRoom));
    const chatW = Math.max(MIN_RAIL + 40, Math.min(sr.width * 0.325, CHAT_MAX_W, leftRoom));
    stage.style.setProperty('--rail-l-w', px(railL));
    stage.style.setProperty('--rail-r-w', px(railR));
    stage.style.setProperty('--chat-w', px(chatW));
    const hudOn = shown(els.hud());
    const pillH = (id) => (pills[id].hidden ? 0 : pills[id].getBoundingClientRect().height);
    const putPill = (id, x, y, right = false) => { const p = pills[id]; p.style.top = px(y); if (right) { p.style.right = px(x); p.style.left = ''; } else { p.style.left = px(x); p.style.right = ''; } };

    // ---- left rail ----
    // The chat keeps its own height (and an open history at least THREAD_MIN) under the rail: the Task updates group gives up height first
    // (its list scrolls), so the stack never runs into the chat at a small window.
    const threadEl = $('chat-thread-list');
    const threadOpen = Boolean(threadEl && shown(threadEl));
    const chatFixed = panelMode(state, 'chat') === 'full' ? chat.getBoundingClientRect().height - (threadOpen ? threadEl.getBoundingClientRect().height : 0) : 0;
    const chatNeed = chatFixed + (threadOpen ? THREAD_MIN : 0);
    const mW0 = panelMode(state, 'working');
    const workNeed = working && typeof working.wanted === 'function' && working.wanted() && mW0 === 'full' ? railL * (0.26 / 0.42) + GAP : 0;
    const pillsNeed = DESK_PANEL_IDS.filter((id) => id !== 'chat' && !pills[id].hidden).length * (28 + GAP);
    const leftMax = Math.max(120, Math.min(sr.height * 0.46 - 14, sr.height - B - chatNeed - GAP - T - workNeed - pillsNeed - GAP));
    let y = T;
    const left = els.left();
    const mU = panelMode(state, 'updates');
    pills.updates.hidden = !(hudOn && mU === 'pill');
    if (left) { left.style.top = px(y); left.style.left = px(L); left.style.maxHeight = px(leftMax); if (hudOn && shown(left) && left.getBoundingClientRect().height > 1) y = left.getBoundingClientRect().bottom - sr.top + GAP; }
    if (!pills.updates.hidden) { putPill('updates', L, y); y += pillH('updates') + GAP; }
    const mW = panelMode(state, 'working');
    const wantsWork = Boolean(working && typeof working.wanted === 'function' && working.wanted());
    pills.working.hidden = !(wantsWork && mW === 'pill');
    if (!pills.working.hidden) { putPill('working', L, y); y += pillH('working') + GAP; }
    // the Working screen (3D) takes the rail's next slot: its own aspect, 0.42 x 0.26 m (holo-screen.js panelSize)
    if (working && typeof working.setSlot === 'function') {
      if (wantsWork && mW === 'full') { working.setSlot({ left: sr.left + L, top: sr.top + y, width: railL }); y += railL * (0.26 / 0.42) + GAP; }
      else working.setSlot(null);
    }
    // the "I understand..." box (real AI on) takes the rest of the rail above the chat, and scrolls inside it
    for (const a of [$('analysis'), $('an-off')]) if (a && shown(a)) { a.style.top = px(y); a.style.left = px(L); a.style.right = 'auto'; a.style.width = px(railL); a.style.maxHeight = px(Math.max(60, sr.height - B - chatNeed - GAP - y)); a.style.overflowY = 'auto'; y = a.getBoundingClientRect().bottom - sr.top + GAP; }
    let leftBottom = y - GAP;
    const wr = working && typeof working.rect === 'function' && mW === 'full' ? working.rect() : null; // the screen as drawn, should it differ
    if (wr && wr.right - sr.left > L && wr.left - sr.left < L + chatW) leftBottom = Math.max(leftBottom, wr.bottom - sr.top);

    // ---- right rail ----
    y = T;
    const right = els.right();
    const mA = panelMode(state, 'waiting');
    pills.waiting.hidden = !(hudOn && mA === 'pill');
    if (right) { right.style.top = px(y); right.style.right = px(L); if (hudOn && shown(right) && right.getBoundingClientRect().height > 1) y = right.getBoundingClientRect().bottom - sr.top + GAP; }
    if (!pills.waiting.hidden) { putPill('waiting', L, y, true); y += pillH('waiting') + GAP; }
    const dock = els.dock(), strip = els.strip();
    const mD = panelMode(state, 'decision');
    const hasCard = Boolean(strip && !strip.hidden && dock && strip.parentElement === dock && !dock.hidden);
    pills.decision.hidden = !(hasCard && mD === 'pill');
    const cornerH = corner.getBoundingClientRect().height || 0;
    if (dock) { dock.style.top = px(y); dock.style.right = px(L); dock.style.bottom = 'auto'; dock.style.maxHeight = px(Math.max(120, sr.height - y - B - cornerH - GAP)); }
    if (!pills.decision.hidden) putPill('decision', L, y, true);

    // ---- chat, bottom left ----
    pills.chat.hidden = panelMode(state, 'chat') !== 'pill';
    if (!pills.chat.hidden) { pills.chat.style.left = px(L); pills.chat.style.top = px(sr.height - B - (pills.chat.getBoundingClientRect().height || 32)); }
    chat.style.left = px(L); chat.style.bottom = px(B);
    const room = sr.height - B - leftBottom - GAP; // the height the chat may take
    const thread = $('chat-thread-list');
    if (thread) {
      const threadH = shown(thread) ? thread.getBoundingClientRect().height : 0;
      const fixed = chat.getBoundingClientRect().height - threadH;
      const max = Math.max(64, Math.floor(room - fixed));
      const want = px(max);
      if (stage.style.getPropertyValue('--chat-thread-max') !== want) stage.style.setProperty('--chat-thread-max', want);
    }
    stage.dataset.chatRoom = String(Math.round(room));
    for (const id of DESK_PANEL_IDS) pills[id].querySelector('.desk-pill-label').textContent = label(id);
  }

  // her body box: the rest pose, i.e. the smallest of the last few samples (an arm passing is the yield's case, not the layout's)
  let body_ = null;
  const samples = [];
  function sampleBody() {
    let b = null;
    try { b = bodyBox(); } catch { b = null; }
    if (b && Number.isFinite(b.left) && b.right > b.left) {
      samples.push(b); if (samples.length > 7) samples.shift();
      const area = (r) => (r.right - r.left) * (r.bottom - r.top);
      const best = samples.reduce((a, r) => (area(r) < area(a) ? r : a), samples[0]);
      if (!body_ || Math.abs(best.left - body_.left) > 3 || Math.abs(best.right - body_.right) > 3) { body_ = { ...best }; soon(); }
    }
  }
  const sampler = setInterval(sampleBody, 400);
  if (sampler && sampler.unref) sampler.unref();

  // re-place on anything that can move a panel: a resize, a panel growing (a new feed, an open card, the history), the HUD showing
  const ro = win && typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(() => soon()) : null;
  const watchSize = () => { if (!ro) return; for (const el of [stage, chat, els.left(), els.right(), els.dock(), corner, $('analysis')]) if (el) ro.observe(el); };
  watchSize();
  if (win) win.addEventListener('resize', () => { samples.length = 0; body_ = null; sampleBody(); soon(); });
  const mo = win && typeof win.MutationObserver === 'function' ? new win.MutationObserver(() => { follow(); soon(); }) : null;
  if (mo) { mo.observe(stage, { attributes: true, attributeFilter: ['class'] }); const h = els.hud(); if (h) mo.observe(h, { attributes: true, attributeFilter: ['hidden'] }); }
  doc.addEventListener('zumi:room3d', follow);
  // the Working screen is drawn by the 3D loop: follow it at a light pace while it is wanted
  const workTick = setInterval(() => { if (active && working && typeof working.wanted === 'function' && working.wanted()) soon(); }, 500);
  if (workTick && workTick.unref) workTick.unref();

  paintLabels();
  apply(chat);
  if (t === i18nT) onLocaleChange(() => { paintLabels(); soon(); });
  follow();

  return {
    active: () => active,
    state: () => state,
    place,
    /** for the checks: fold / unfold / hide / show / reset as the controls do */
    set: (id, patch) => setState(withPanel(state, id, patch)),
    reset: () => setState(null),
    destroy() { clearInterval(sampler); clearInterval(workTick); if (ro) ro.disconnect(); if (mo) mo.disconnect(); doc.removeEventListener('zumi:room3d', follow); deactivate(); chat.remove(); corner.remove(); pillLayer.remove(); for (const b of Object.values(folds)) b.remove(); },
  };
}
