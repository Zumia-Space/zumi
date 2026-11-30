// T-31-DESK holo cards (owner shot 24-11: the front desk and the board decision filled the lower half of the window and covered Zumi). The two
// cards that desk-bubbles.js and cards-strip.js build in the chat block are MOVED, as they are, into a dock over the stage's bottom-right corner,
// under the HUD's right group, and wear the HUD's hologram panel look (.hud-panel, hud.css). Only their place and look change here: what they show,
// their buttons and their host calls stay in their own modules, which keep their references to the same nodes.
// A native 3D-room guest covers whatever sits under its rect (room3d.js), and the Brain and Skills cards take the stage's right side (the HUD
// groups step aside for them, next/boot.js), so while either is on the cards go back to the chat block, to the exact place they came from, and
// come back over the stage when it closes. The reply chips stay with the chat box: they belong to the input.
// Like the HUD groups (hud.js yieldLoop, the 06-10 rule: no body part passes behind or through a panel), a card steps aside while one of
// Zumi's arms comes within YIELD_PX of it (a wave, a stretch) and comes back YIELD_HOLD_MS after the arm has left; only that card yields --
// the other stays visible. Its buttons are off while it is faded -- except while the pointer is over it or one of its buttons has focus: a
// card in use never steps aside (Fable HOLD 24-11). The toolbar toggle clears any yield, so the cards never stay invisible. When a card
// grows (More, Later, See all) and the column runs out of height, the dock scrolls and the card just acted on is
// brought into view, so its own buttons stay on the stage. Focus order follows the DOM: the HUD panels, then the dock, then the chat box. The HUD panels have no Esc binding, so
// the dock adds none.
import { readDeskHolo, saveDeskHolo, clampPoint, dropPoint, armZones, ARM_YIELD_PX } from './desk-holo.js';

// T-31-DESK layout A (owner fb-36881): the front desk is folded into the floating chat (desk-layout.js), so the dock holds the decision only.
const DOCKED = ['card-strip', 'card-all']; // dock order, top to bottom: the decision, its "See all" list
const POSITIONED = new Set(['card-strip']); // the card a pointer can move (the See all list follows the decision)
const HEADER = '.desk-head, .card-head'; // a card moves only by its header: its buttons stay buttons
const PANEL_CLASSES = ['hud-panel', 'desk-holo'];
const STAGE_TAKEN = '.nx-brain-open, .nx-skills-open'; // stage classes of a next-UI card that covers the dock's corner
const YIELD_PX = ARM_YIELD_PX; // the HUD's own value (hud.js), shared with the drop's arm zone (desk-holo.js)
const YIELD_HOLD_MS = 450;
const YIELD_GRACE_MS = 700; // after the cards are switched on, no card yields, so a remembered drop can fade in instead of staying invisible

/**
 * @param {object} o
 * @param {(id: string) => HTMLElement | null} o.$
 * @param {Document} [o.doc]
 * @param {() => boolean} [o.room3dActive]  true while the 3D room's guest is on the stage
 * @param {() => Array<{x: number, y: number}>} [o.armPoints]  Zumi's arm samples in client px (hud/clearance.js armScreenPoints); none: no yield
 * @param {() => ({left: number, top: number, right: number, bottom: number} | null)} [o.faceBox]  Zumi's face box in client px; a card released over it snaps to the nearest stage side edge clear of the face and the arm zone
 * @param {Storage} [o.storage]  the renderer-only store the toggle and the per-card positions persist in (localStorage)
 * @returns {{ dock: HTMLElement, docked: () => boolean, destroy: () => void } | null}  null when there is no stage or no card to dock
 */
export function initDeskDock({ $, doc = typeof document === 'undefined' ? null : document, room3dActive = () => Boolean(globalThis.__zumiRoom3dActive), armPoints = null, faceBox = null, storage = (typeof localStorage !== 'undefined' ? localStorage : null) } = {}) {
  const stage = doc && $('stage');
  const cards = DOCKED.map((id) => $(id)).filter(Boolean);
  if (!stage || !cards.length || $('desk-dock')) return null;
  const win = doc.defaultView;
  const later = win && typeof win.requestAnimationFrame === 'function' ? win.requestAnimationFrame.bind(win) : (f) => setTimeout(f, 16);
  let holo = readDeskHolo(storage);
  let positions = { ...holo.positions };
  let hidden = holo.hidden;
  const remember = () => { holo = saveDeskHolo({ hidden, positions }, storage); positions = { ...holo.positions }; hidden = holo.hidden; };
  const home = cards.map((el) => ({ el, parent: el.parentNode, next: el.nextSibling })); // where each card sits in the chat block
  const dock = doc.createElement('div');
  dock.id = 'desk-dock';
  dock.className = 'hud desk-dock';
  stage.appendChild(dock);

  // The drag pins the card in client px (position: fixed) at its own width; `place` restores a remembered drop, `unplace` hands the card
  // back to the dock's flex column when it goes to the chat block. Width is read while the card still stretches in the column.
  function place(el) {
    if (!POSITIONED.has(el.id) || el.hidden) return;
    const p = positions[el.id];
    if (!p) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const pt = clampPoint(p, { width: r.width, height: r.height }, stage.getBoundingClientRect());
    pin(el, r.width, pt.x, pt.y);
    positions[el.id] = { x: Math.round(pt.x), y: Math.round(pt.y) };
  }
  function unplace(el) {
    el.classList.remove('desk-pos');
    el.style.position = '';
    el.style.width = '';
    el.style.left = '';
    el.style.top = '';
  }
  function pin(el, width, x, y) {
    el.classList.add('desk-pos');
    el.style.position = 'fixed';
    el.style.width = `${width}px`;
    el.style.left = `${Math.round(x)}px`;
    el.style.top = `${Math.round(y)}px`;
    // A transformed/scaled ancestor changes what left/top mean for a fixed child; correct once so the card lands exactly on its point.
    const r = el.getBoundingClientRect();
    const dx = x - r.left, dy = y - r.top;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
      el.style.left = `${Math.round(x + dx)}px`;
      el.style.top = `${Math.round(y + dy)}px`;
    }
  }

  // One toggle in the stage toolbar (owner 24-11). It lives OUTSIDE the dock so a hidden dock can always be shown again; the cards stay
  // in the DOM while hidden, so the desk/cards modules keep repainting them and existing notifications keep working.
  const toolbar = doc.querySelector('#tab-zumi > header.toolbar') || doc.querySelector('header.toolbar');
  const toggle = doc.createElement('button');
  toggle.type = 'button';
  toggle.id = 'desk-holo-toggle';
  toggle.className = 'ghost slim icon';
  toggle.title = 'Hide/show the holo cards';
  toggle.setAttribute('aria-label', 'Hide/show the holo cards');
  toggle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/></svg>';
  if (toolbar) toolbar.appendChild(toggle);
  // The yield lives on each card, not on the dock: one card over an arm steps aside while the other stays visible. Switching the
  // cards on clears it at once -- a remembered drop over an arm must never leave the user toggling on into an invisible dock.
  let yieldGraceUntil = 0;
  const clearYield = () => { for (const el of cards) { el.classList.remove('yield'); delete el.dataset.nearAt; } };
  const applyHidden = () => {
    dock.hidden = hidden;
    toggle.setAttribute('aria-pressed', String(!hidden));
    toggle.classList.toggle('is-off', hidden);
    clearYield();
    if (hidden) { for (const el of cards) { el.style.transition = ''; el.style.opacity = ''; } }
    else {
      yieldGraceUntil = win.performance.now() + YIELD_GRACE_MS;
      // Show at full opacity at once (a card that was yielding must not start a 0 -> 1 transition the user cannot see); the
      // inline reset is dropped a frame later so the normal .2 s fade still applies when an arm next leaves a card.
      for (const el of cards) { el.style.transition = 'none'; el.style.opacity = '1'; }
      later(() => { for (const el of cards) { el.style.transition = ''; el.style.opacity = ''; place(el); } });
    }
  };
  toggle.addEventListener('click', () => { hidden = !hidden; remember(); applyHidden(); });

  let docked = false;
  function toDock() {
    if (docked) return;
    for (const el of cards) { el.classList.add(...PANEL_CLASSES); dock.appendChild(el); }
    docked = true;
    for (const el of cards) place(el);
  }
  function toChat() {
    if (!docked) return;
    clearYield();
    for (const { el, parent, next } of [...home].reverse()) {
      el.classList.remove(...PANEL_CLASSES);
      unplace(el);
      parent.insertBefore(el, next && next.parentNode === parent ? next : null);
    }
    docked = false;
  }
  applyHidden();
  const follow = () => { if (room3dActive() || stage.matches(STAGE_TAKEN)) toChat(); else toDock(); };
  doc.addEventListener('zumi:room3d', follow);
  const mo = win && typeof win.MutationObserver === 'function' ? new win.MutationObserver(follow) : null;
  if (mo) mo.observe(stage, { attributes: true, attributeFilter: ['class'] });
  follow();

  // A card that grew is brought into view (the column scrolls when the expanded cards outgrow it): the card acted on, or the See all list
  // when that click opened it. After the card's own handler has repainted it (one frame later).
  dock.addEventListener('click', (e) => {
    const card = e.target && e.target.closest ? e.target.closest('#desk-dock > *') : null;
    if (!card || !win) return;
    (win.requestAnimationFrame || ((f) => win.setTimeout(f, 16)))(() => {
      const list = $('card-all');
      const target = card.id === 'card-strip' && list && !list.hidden && list.parentElement === dock ? list : card;
      if (!target.hidden && typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest' });
    });
  });

  // Drag by the header (owner 24-11): pointerdown pins the card where it is, pointermove keeps it inside the room view, pointerup drops
  // it -- clamped, and snapped to the nearest side edge clear of the face and of the arm-yield zone when the drop would cover Zumi's
  // face -- then remembers the point per card. A header click that does not move puts a card with no remembered point back into the column.
  let drag = null;
  dock.addEventListener('pointerdown', (e) => {
    if (!docked || hidden || e.button !== 0) return;
    const el = e.target && e.target.closest ? e.target.closest('#desk-dock > .desk-holo') : null;
    if (!el || !POSITIONED.has(el.id) || !dock.contains(el)) return;
    const head = e.target.closest(HEADER);
    if (!head || !el.contains(head) || (e.target.closest && e.target.closest('button'))) return;
    // A card re-docked after the 3D room / Brain steps aside replays the panel's entrance slide (hud-in: a 4 px translateY).
    // Cancel it BEFORE reading the box and pin the card at the spot it shows now, so the drag offsets come from a settled rect:
    // a mid-slide rect keeps moving between reads and pin() would cancel the slide under the pointer, shifting the card by up to
    // 4 px and making every later pointermove land that far off.
    const shown = el.getBoundingClientRect();
    pin(el, shown.width, shown.left, shown.top);
    const r = el.getBoundingClientRect();
    drag = { el, id: el.id, dx: e.clientX - r.left, dy: e.clientY - r.top, w: r.width, h: r.height, x0: e.clientX, y0: e.clientY, moved: false, pointer: e.pointerId };
    try { el.setPointerCapture(e.pointerId); } catch { /* pointer capture unavailable */ }
    e.preventDefault();
  });
  dock.addEventListener('pointermove', (e) => {
    if (!drag || (e.pointerId != null && drag.pointer != null && e.pointerId !== drag.pointer)) return;
    if (Math.abs(e.clientX - drag.x0) + Math.abs(e.clientY - drag.y0) > 3) drag.moved = true;
    const pt = clampPoint({ x: e.clientX - drag.dx, y: e.clientY - drag.dy }, { width: drag.w, height: drag.h }, stage.getBoundingClientRect());
    pin(drag.el, drag.w, pt.x, pt.y);
    e.preventDefault();
  });
  const endDrag = (e) => {
    if (!drag) return;
    const d = drag; drag = null;
    const r = d.el.getBoundingClientRect();
    if (d.moved) {
      const box = typeof faceBox === 'function' ? (faceBox() || null) : null;
      let zones = [];
      if (typeof armPoints === 'function') { try { zones = armZones(armPoints() || [], YIELD_PX); } catch { zones = []; } }
      const pt = dropPoint({ x: r.left, y: r.top }, { width: d.w, height: d.h }, stage.getBoundingClientRect(), box, zones);
      pin(d.el, d.w, pt.x, pt.y);
      positions[d.id] = { x: Math.round(pt.x), y: Math.round(pt.y) };
      remember();
    } else if (!positions[d.id]) unplace(d.el);
    try { d.el.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
  };
  dock.addEventListener('pointerup', endDrag);
  dock.addEventListener('pointercancel', endDrag);
  const keepInside = () => { for (const el of cards) if (el.classList.contains('desk-pos')) place(el); }; // a window resize re-clamps every remembered drop
  if (win) win.addEventListener('resize', keepInside);

  // Step aside for an arm, PER CARD: only the card an arm comes within YIELD_PX of fades; the other stays. A card in use stays:
  // the pointer over that card (tracked by position: a faded card takes no pointer events, so :hover cannot be used) or its own focus.
  let pointer = null;
  if (win) win.addEventListener('pointermove', (e) => { pointer = { x: e.clientX, y: e.clientY }; }, { passive: true });
  let raf = 0;
  const raf_ = win && typeof win.requestAnimationFrame === 'function' ? win.requestAnimationFrame.bind(win) : null;
  const yieldLoop = () => {
    raf = raf_(yieldLoop);
    if (!docked) return;
    const items = [...dock.children].filter((el) => el.classList.contains('desk-holo') && !el.hidden)
      .map((el) => ({ el, box: el.getBoundingClientRect() })).filter((it) => it.box.width > 0);
    let pts = [];
    if (items.length) { try { pts = armPoints() || []; } catch { pts = []; } }
    const now = win.performance.now();
    const suppressed = now < yieldGraceUntil; // just switched on: let the cards fade in even over an arm
    const active = doc.activeElement;
    for (const { el, box } of items) {
      const inUse = Boolean(active && el.contains(active)) || Boolean(pointer && pointer.x >= box.left && pointer.x <= box.right && pointer.y >= box.top && pointer.y <= box.bottom);
      const near = !inUse && pts.some((p) => p.x > box.left - YIELD_PX && p.x < box.right + YIELD_PX && p.y > box.top - YIELD_PX && p.y < box.bottom + YIELD_PX);
      if (near && !suppressed) { el.classList.add('yield'); el.dataset.nearAt = String(now); }
      else if (el.classList.contains('yield') && now - Number(el.dataset.nearAt || 0) > YIELD_HOLD_MS) { el.classList.remove('yield'); delete el.dataset.nearAt; }
    }
  };
  if (raf_ && typeof armPoints === 'function') raf = raf_(yieldLoop);

  return {
    dock,
    docked: () => docked,
    destroy() { if (raf) win.cancelAnimationFrame(raf); if (win) win.removeEventListener('resize', keepInside); doc.removeEventListener('zumi:room3d', follow); if (mo) mo.disconnect(); toChat(); dock.remove(); toggle.remove(); },
  };
}
