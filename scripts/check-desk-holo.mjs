// check:desk-holo (T-31-DESK holo cards, owner 24-11: "translucent holo, draggable, toggle"): the pure half of the drag and
// toggle work. The DOM half (a real pointer drag on a card header, the drop over Zumi's face, the toolbar toggle) lives in
// check-desk-dock.mjs's behaviour(); this file pins the maths and the renderer-only store so both can be checked under plain Node:
//   - the store keeps ONE hidden flag and a position per card (desk-bubbles, card-strip), validates every value, and never throws;
//   - a dragged card is clamped inside the room view; a release over the face box (head +- 0.11 m, the box check-float-holo.mjs
//     already uses) snaps it to the nearest stage edge instead;
//   - desk-dock.js line 52's fallback (cards go back to the chat block while a 3D room / Brain / Skills takes the stage) is unchanged.
//   node scripts/check-desk-holo.mjs   (exit 1 on any failure)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (cond, name, detail) => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name}${detail !== undefined ? '  ' + JSON.stringify(detail) : ''}`); } };

let M = null;
try { M = await import('../src/renderer/desk-holo.js'); } catch (e) { console.log(`FAIL desk-holo.js exists (${e && (e.code || e.message)})`); }
if (!M) { console.log('\ncheck:desk-holo 0/1 passed'); process.exit(1); }
const { DESK_HOLO_KEY, DESK_HOLO_IDS, DEFAULT_DESK_HOLO, resolveDeskHolo, readDeskHolo, saveDeskHolo, clampPoint, snapToNearestEdge, dropPoint } = M;

const mapStorage = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), raw: m };
};
const throwingStorage = { getItem: () => { throw new Error('storage disabled'); }, setItem: () => { throw new Error('storage disabled'); } };
const BOUNDS = Object.freeze({ left: 0, top: 0, right: 1000, bottom: 800 });
const CARD = Object.freeze({ width: 200, height: 150 });
const FACE = Object.freeze({ left: 400, top: 300, right: 600, bottom: 500 }); // the face box a dragged card must never cover
const inter = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
const rectAt = (p) => ({ left: p.x, top: p.y, right: p.x + CARD.width, bottom: p.y + CARD.height });
const flush = (p) => p.x === BOUNDS.left || p.x === BOUNDS.right - CARD.width || p.y === BOUNDS.top || p.y === BOUNDS.bottom - CARD.height;

// ---------- the store: one hidden flag, one position per card, validated ----------
ok(typeof DESK_HOLO_KEY === 'string' && DESK_HOLO_KEY.length > 0, 'the store has its own key', DESK_HOLO_KEY);
ok(JSON.stringify(DESK_HOLO_IDS) === JSON.stringify(['desk-bubbles', 'card-strip']), 'the two draggable cards are the front desk and the decision', DESK_HOLO_IDS);
ok(DEFAULT_DESK_HOLO.hidden === false && JSON.stringify(DEFAULT_DESK_HOLO.positions) === '{}', 'default: cards shown, no saved position', DEFAULT_DESK_HOLO);

const fresh = resolveDeskHolo(null);
ok(fresh.hidden === false && JSON.stringify(fresh.positions) === '{}', 'empty / absent prefs -> shown, no positions', fresh);
ok(resolveDeskHolo({ hidden: true }).hidden === true, 'hidden=true is kept', resolveDeskHolo({ hidden: true }));
ok(resolveDeskHolo({ hidden: 'yes' }).hidden === false && resolveDeskHolo({ hidden: 1 }).hidden === false, 'only a real true hides; a hand-edited value cannot hide the cards', resolveDeskHolo({ hidden: 'yes' }));
const two = resolveDeskHolo({ positions: { 'desk-bubbles': { x: 10, y: 20 }, 'card-strip': { x: 30, y: 40 } } });
ok(two.positions['desk-bubbles'].x === 10 && two.positions['card-strip'].y === 40, 'a position is remembered per card', two.positions);
ok(JSON.stringify(resolveDeskHolo({ positions: { 'desk-bubbles': { x: 10, y: 20 } } }).positions) === JSON.stringify({ 'desk-bubbles': { x: 10, y: 20 } }), 'one card moved leaves the other with no forced position');
const junk = resolveDeskHolo({ hidden: true, positions: { 'desk-bubbles': { x: 'a', y: 2 }, 'card-strip': { x: 1 }, bogus: { x: 1, y: 2 }, card: { x: Infinity, y: 0 } } });
ok(junk.hidden === true && Object.keys(junk.positions).length === 0, 'bad numbers, missing halves and unknown ids are dropped (a stale store cannot place a card off-screen)', junk);
const proto = resolveDeskHolo({ positions: { '__proto__': { x: 1, y: 2 }, constructor: { x: 3, y: 4 } } });
ok(Object.keys(proto.positions).length === 0, 'prototype keys are not accepted as card ids', proto.positions);

// read / save round trip: the next launch reads exactly what this one wrote.
{
  const st = mapStorage();
  const saved = saveDeskHolo({ hidden: true, positions: { 'desk-bubbles': { x: 12.5, y: 34.5 }, 'card-strip': { x: 56, y: 78 } } }, st);
  ok(saved.hidden === true && saved.positions['desk-bubbles'].x === 12.5, 'saveDeskHolo returns the resolved state the caller applies', saved);
  const raw = JSON.parse(st.raw.get(DESK_HOLO_KEY));
  ok(raw.hidden === true && raw.positions['desk-bubbles'].x === 12.5 && raw.positions['card-strip'].y === 78, 'only the hidden flag and the per-card points are stored', raw);
  const back = readDeskHolo(st);
  ok(back.hidden === true && back.positions['desk-bubbles'].x === 12.5 && back.positions['card-strip'].x === 56, 'a relaunch restores both the toggle and each card position', back);
}
for (const [name, st] of [['empty storage', mapStorage()], ['bad JSON', mapStorage({ [DESK_HOLO_KEY]: '{not json' })], ['disabled storage', throwingStorage]]) {
  const r = readDeskHolo(st);
  ok(r.hidden === false && Object.keys(r.positions).length === 0, `${name} -> shown, no positions (never throws at boot)`, r);
}

// ---------- the drag maths ----------
const outside = clampPoint({ x: -50, y: 900 }, CARD, BOUNDS);
ok(outside.x === BOUNDS.left && outside.y === BOUNDS.bottom - CARD.height, 'a card dragged past an edge is clamped back inside the room view', outside);
const inside = clampPoint({ x: 120, y: 130 }, CARD, BOUNDS);
ok(inside.x === 120 && inside.y === 130, 'a card inside the view keeps the pointer position exactly', inside);

// drop away from the face: no snap, just the clamp.
{
  const p = dropPoint({ x: 700, y: 600 }, CARD, BOUNDS, FACE);
  ok(p.x === 700 && p.y === 600 && inter(rectAt(p), FACE) === 0, 'a release away from the face stays where it was dropped', p);
}
// drop over the face: snapped to the nearest edge, clear of the face, and persisted-ready (an integer point).
for (const [name, point, edge] of [
  ['left', { x: 250, y: 350 }, 'left'],
  ['right', { x: 550, y: 350 }, 'right'],
  ['top', { x: 450, y: 200 }, 'top'],
  ['bottom', { x: 450, y: 450 }, 'bottom'],
]) {
  const p = dropPoint(point, CARD, BOUNDS, FACE);
  const onEdge = edge === 'left' ? p.x === BOUNDS.left : edge === 'right' ? p.x === BOUNDS.right - CARD.width : edge === 'top' ? p.y === BOUNDS.top : p.y === BOUNDS.bottom - CARD.height;
  ok(onEdge && inter(rectAt(p), FACE) === 0, `a release over the face snaps to the nearest edge (${name}) and never covers it`, { point, p, edge });
}
{
  const p = snapToNearestEdge({ x: 450, y: 350 }, CARD, BOUNDS);
  ok(flush(p) && inter(rectAt(p), FACE) === 0, 'snapToNearestEdge always lands flush on a room edge', p);
}
{
  const p = dropPoint({ x: 950, y: 750 }, CARD, BOUNDS, FACE);
  ok(p.x === BOUNDS.right - CARD.width && p.y === BOUNDS.bottom - CARD.height, 'a corner release is clamped to the corner, not left hanging outside', p);
}

// The arm zone the dock's yield uses: each projected arm sample grown by the HUD's YIELD_PX (90 px). A card released over the face
// must clear BOTH the face and that zone -- the installed build snapped it to the bottom, straight over her arms, and the dock faded.
const ARM_REACH = 90;
const zonesOf = (pts) => pts.map((p) => ({ left: p.x - ARM_REACH, top: p.y - ARM_REACH, right: p.x + ARM_REACH, bottom: p.y + ARM_REACH }));
const hitsAny = (r, boxes) => boxes.some((b) => inter(r, b) > 0);
{
  const zones = zonesOf([{ x: 500, y: 760 }, { x: 540, y: 735 }]); // both arms low in the room view
  const p = dropPoint({ x: 450, y: 350 }, CARD, BOUNDS, FACE, zones);
  const side = p.x === BOUNDS.left || p.x === BOUNDS.right - CARD.width;
  ok(inter(rectAt(p), FACE) === 0 && !hitsAny(rectAt(p), zones) && side,
    'a release over the face with arms low snaps to the nearest SIDE edge, clear of both the face and the arm zone', { p, rect: rectAt(p), zones });
}
{
  const zones = zonesOf([{ x: 500, y: 760 }]);
  const p = dropPoint({ x: 450, y: 350 }, CARD, BOUNDS, FACE, zones);
  ok(p.x >= BOUNDS.left && p.x <= BOUNDS.right - CARD.width && p.y >= BOUNDS.top && p.y <= BOUNDS.bottom - CARD.height,
    'the arm-aware snap stays inside the room view', p);
}
ok(typeof M.armZones === 'function' && M.ARM_YIELD_PX === 90,
  'desk-holo exports the one arm-zone reach (90 px) the dock yield and the drop reuse', { fn: typeof M.armZones, reach: M.ARM_YIELD_PX });

// ---------- desk-dock.js line 52: the chat-block fallback is unchanged ----------
const dockSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'desk-dock.js'), 'utf8');
const followLine = dockSrc.split('\n').find((l) => l.includes('const follow = ')) || '';
ok(/room3dActive\(\)\s*\|\|\s*stage\.matches\(STAGE_TAKEN\)\s*\)\s*toChat\(\);\s*else\s*toDock\(\);/.test(followLine),
  'desk-dock.js line 52 still sends the cards to the chat block while a 3D room (or Brain / Skills) takes the stage, and back to the dock otherwise', followLine.trim());
ok(/doc\.addEventListener\('zumi:room3d', follow\)/.test(dockSrc), 'the 3D room event still drives that fallback', null);
ok(/function toChat\(\)[\s\S]*?parent\.insertBefore\(el, next && next\.parentNode === parent \? next : null\)/.test(dockSrc),
  'toChat still re-inserts each card at the exact chat-block place it came from', null);

console.log(`\ncheck:desk-holo ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
