// T-31-DESK holo cards, drag + toggle state (owner 24-11: "translucent holo, draggable, toggle"). Renderer-only, like
// room/float-holo-prefs.js and hud/panel-prefs.js: one localStorage key, no IPC and no main import, so Electron main stays frozen.
// desk-dock.js owns the pointer handling and the toolbar button; this module is the pure part (so check:desk-holo runs it under
// plain Node): the stored shape of { hidden, positions } and the clamp / nearest-edge snap maths.
//
// A position is the card's top-left in CLIENT px (the same space as getBoundingClientRect), one entry per card id. The dock passes
// the stage's rect as `bounds`, the face box as `faceBox` (both DOMRect-shaped) and the arm yield's zone as `avoid`; a drop that
// would cover the face goes to the nearest side edge clear of BOTH, so a card can never be parked over her face or her arms.
export const DESK_HOLO_KEY = 'zumi.desk.holo';
export const DESK_HOLO_IDS = Object.freeze(['desk-bubbles', 'card-strip']); // the two docked cards; the See all list follows the decision
export const DEFAULT_DESK_HOLO = Object.freeze({ hidden: false, positions: Object.freeze({}) });
export const ARM_YIELD_PX = 90; // the HUD's own reach (hud.js YIELD_PX): an arm sample this close to a card makes it yield

const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPoint = (p) => p && typeof p === 'object' && !Array.isArray(p) && Number.isFinite(p.x) && Number.isFinite(p.y);

/** Validates a stored/requested state: only a real `true` hides; a position exists only for a known card id and finite x/y.
 *  A stale or hand-edited store can never hide the cards by accident or park one off-screen. -> a fresh copy. */
export function resolveDeskHolo(prefs) {
  const src = prefs && typeof prefs === 'object' && !Array.isArray(prefs) ? prefs : {};
  const hidden = src.hidden === true;
  const positions = {};
  const raw = src.positions && typeof src.positions === 'object' && !Array.isArray(src.positions) ? src.positions : {};
  for (const id of DESK_HOLO_IDS) if (own(raw, id) && isPoint(raw[id])) positions[id] = { x: raw[id].x, y: raw[id].y };
  return { hidden, positions };
}

/** Reads the saved state (defaults on empty, bad JSON or disabled storage) -- the same posture as readHoloPrefs. */
export function readDeskHolo(storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
  try {
    const raw = storage && storage.getItem(DESK_HOLO_KEY);
    return resolveDeskHolo(raw ? JSON.parse(raw) : null);
  } catch { return resolveDeskHolo(null); }
}

/** Persists ONLY the hidden flag and the per-card points, and returns the resolved state so the caller applies exactly what the
 *  next launch will read. A disabled storage just does not remember. */
export function saveDeskHolo(prefs, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
  const resolved = resolveDeskHolo(prefs);
  try { if (storage) storage.setItem(DESK_HOLO_KEY, JSON.stringify(resolved)); } catch { /* storage disabled: just do not remember */ }
  return resolved;
}

/** A card's top-left clamped so the whole rect stays inside `bounds` (a card bigger than the view sits at the origin edge). */
export function clampPoint(point, rect, bounds) {
  const maxX = Math.max(bounds.left, bounds.right - rect.width);
  const maxY = Math.max(bounds.top, bounds.bottom - rect.height);
  return {
    x: Math.min(Math.max(point.x, bounds.left), maxX),
    y: Math.min(Math.max(point.y, bounds.top), maxY),
  };
}

/** The nearest inside edge of `bounds` to the card: flush left/right/top/bottom, then clamped on the other axis. */
export function snapToNearestEdge(point, rect, bounds) {
  const cx = point.x + rect.width / 2, cy = point.y + rect.height / 2;
  const d = [Math.abs(cx - bounds.left), Math.abs(bounds.right - cx), Math.abs(cy - bounds.top), Math.abs(bounds.bottom - cy)];
  const edge = d.indexOf(Math.min(...d));
  if (edge === 0) return clampPoint({ x: bounds.left, y: point.y }, rect, bounds);
  if (edge === 1) return clampPoint({ x: bounds.right - rect.width, y: point.y }, rect, bounds);
  if (edge === 2) return clampPoint({ x: point.x, y: bounds.top }, rect, bounds);
  return clampPoint({ x: point.x, y: bounds.bottom - rect.height }, rect, bounds);
}

const intersects = (rect, box) => Boolean(box)
  && rect.left < box.right && rect.right > box.left && rect.top < box.bottom && rect.bottom > box.top;
const rectAt = (point, rect) => ({ left: point.x, top: point.y, right: point.x + rect.width, bottom: point.y + rect.height });

/** The arm zone the dock's yield uses: every projected arm sample grown by `reach` px (the same test as hud.js / desk-dock.js:
 *  a sample inside a card's box +/- YIELD_PX makes the card step aside). The drop reuses it so it never parks a card there. */
export function armZones(points, reach = ARM_YIELD_PX) {
  const out = [];
  for (const p of Array.isArray(points) ? points : []) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    out.push({ left: p.x - reach, top: p.y - reach, right: p.x + reach, bottom: p.y + reach });
  }
  return out;
}

/** The nearest placement flush on an edge that overlaps NONE of `blockers`: side edges first (the room view's left/right, away
 *  from the model box), then the top, the bottom only when no side can clear -- so a face release never lands on the arm zone.
 *  The free axis tries the drop's own coordinate and each blocker's near/far side, then clamps. -> a point, or null. */
function nearestClear(point, rect, bounds, blockers) {
  const xs = [point.x, bounds.left, bounds.right - rect.width];
  const ys = [point.y, bounds.top, bounds.bottom - rect.height];
  for (const b of blockers) {
    xs.push(b.left - rect.width, b.right);
    ys.push(b.top - rect.height, b.bottom);
  }
  const cx = point.x + rect.width / 2, cy = point.y + rect.height / 2;
  const rank = { left: 0, right: 0, top: 1, bottom: 2 };
  let best = null;
  const consider = (edge, raw) => {
    const p = clampPoint(raw, rect, bounds);
    if (blockers.some((b) => intersects(rectAt(p, rect), b))) return;
    const d = Math.hypot(p.x + rect.width / 2 - cx, p.y + rect.height / 2 - cy);
    if (!best || rank[edge] < best.rank || (rank[edge] === best.rank && d < best.d)) best = { x: p.x, y: p.y, rank: rank[edge], d };
  };
  for (const y of ys) { consider('left', { x: bounds.left, y }); consider('right', { x: bounds.right - rect.width, y }); }
  for (const x of xs) { consider('top', { x, y: bounds.top }); consider('bottom', { x, y: bounds.bottom - rect.height }); }
  return best ? { x: best.x, y: best.y } : null;
}

/** Where a released card lands: inside the room view; a drop that would cover `faceBox` goes to the nearest edge that overlaps
 *  NEITHER the face nor the `avoid` zones (the arm yield's zone from armZones()). `point` is the pointer-derived top-left;
 *  `rect` is the card's {width,height}. A drop away from the face keeps the pointer position (only clamped). */
export function dropPoint(point, rect, bounds, faceBox = null, avoid = []) {
  const clamped = clampPoint(point, rect, bounds);
  if (!intersects(rectAt(clamped, rect), faceBox)) return clamped;
  const zones = (Array.isArray(avoid) ? avoid : []).filter(Boolean);
  if (zones.length) {
    const clear = nearestClear(clamped, rect, bounds, [faceBox, ...zones]);
    if (clear) return clear;
  }
  return snapToNearestEdge(clamped, rect, bounds);
}
