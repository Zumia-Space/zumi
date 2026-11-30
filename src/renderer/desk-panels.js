// T-31-DESK layout A, panel controls (owner fb-36881: "Phương án A ok nhất nhưng cần thêm các tính năng thu gọn hoặc tắt bật các bảng holo này
// tùy ý user chứ ko cố định"). Every holo panel of the room can be collapsed to a small pill and shown/hidden from the "Bảng" menu; nothing is
// fixed and the choice persists. Renderer-only, like desk-holo.js and hud/panel-prefs.js: one localStorage key (the app's own profile, so it is
// per user and survives a restart), no IPC. Pure module: no DOM, so check:desk-panels runs it under plain Node; desk-layout.js applies it.
//
// The chat is the one panel that can never be lost (the brief: "the chat input itself can be minimised, but never fully lost: one tap brings it
// back"): a request to hide it collapses it to its pill instead, and resolve() turns any stored hidden chat back into a collapsed one.
export const DESK_PANELS_KEY = 'zumi.desk.panels';
/** The five panels, in the order the "Bảng" menu lists them: the left rail (my work), the right rail (needs me), then the chat. */
export const DESK_PANEL_IDS = Object.freeze(['updates', 'working', 'waiting', 'decision', 'chat']);
export const NEVER_HIDDEN = Object.freeze(['chat']);
const DEFAULT_ONE = Object.freeze({ hidden: false, collapsed: false });

const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** One panel's state: only a real `true` hides or collapses; the chat's hidden becomes collapsed. -> a fresh copy. */
function resolveOne(id, raw) {
  const src = isObj(raw) ? raw : {};
  let hidden = src.hidden === true;
  let collapsed = src.collapsed === true;
  if (hidden && NEVER_HIDDEN.includes(id)) { hidden = false; collapsed = true; }
  return { hidden, collapsed };
}

/** The full state: one entry per known panel, unknown ids and bad values dropped (a stale or hand-edited store can never lose a panel). */
export function resolveDeskPanels(prefs) {
  const src = isObj(prefs) && isObj(prefs.panels) ? prefs.panels : {};
  const panels = {};
  for (const id of DESK_PANEL_IDS) panels[id] = resolveOne(id, own(src, id) ? src[id] : null);
  return { panels };
}

/** The default: every panel shown and expanded (what "Hiện lại tất cả" goes back to). */
export function defaultDeskPanels() { return resolveDeskPanels(null); }

/** Reads the saved state (defaults on empty, bad JSON or disabled storage). */
export function readDeskPanels(storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
  try {
    const raw = storage && storage.getItem(DESK_PANELS_KEY);
    return resolveDeskPanels(raw ? JSON.parse(raw) : null);
  } catch { return resolveDeskPanels(null); }
}

/** Persists the resolved state and returns it, so the caller applies exactly what the next launch reads. A disabled storage just forgets. */
export function saveDeskPanels(state, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
  const resolved = resolveDeskPanels(state);
  try { if (storage) storage.setItem(DESK_PANELS_KEY, JSON.stringify(resolved)); } catch { /* storage disabled: just do not remember */ }
  return resolved;
}

/** A new state with one panel changed. `patch` may set hidden and/or collapsed; showing a hidden panel shows it expanded. Unknown id: unchanged. */
export function withPanel(state, id, patch) {
  const cur = resolveDeskPanels(state);
  if (!DESK_PANEL_IDS.includes(id) || !isObj(patch)) return cur;
  const was = cur.panels[id];
  const next = { ...was };
  if (own(patch, 'hidden')) { next.hidden = patch.hidden === true; if (!next.hidden && (was.hidden || NEVER_HIDDEN.includes(id))) next.collapsed = false; } // the chat is never hidden: showing it means expanded
  if (own(patch, 'collapsed')) next.collapsed = patch.collapsed === true;
  return resolveDeskPanels({ panels: { ...cur.panels, [id]: next } });
}

/** What a panel shows: 'full', 'pill' (collapsed) or 'none' (hidden). The chat is never 'none'. */
export function panelMode(state, id) {
  const p = resolveDeskPanels(state).panels[id];
  if (!p) return 'none';
  if (p.hidden) return 'none';
  return p.collapsed ? 'pill' : 'full';
}

/** True when anything differs from the default (the menu's "Hiện lại tất cả" is only useful then). */
export function anyChanged(state) {
  const s = resolveDeskPanels(state).panels;
  return DESK_PANEL_IDS.some((id) => s[id].hidden || s[id].collapsed);
}

export { DEFAULT_ONE as DEFAULT_DESK_PANEL };
