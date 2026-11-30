// W-42 phase 5: the Skills tab's Agent view, pure part (FABLE-SKILLS-IN-APP-PLAN section 6). No DOM, no I/O: zumi.agentSkills.read()'s
// answer in, the view model of the two cards and the redo sheet out. It joins by task id and sorts; it never counts skills itself: used,
// planned, unused, last_at and redo are the board's own tasks[].skills (Laneboard src/skill-lines.mjs), the inventory is the publisher's
// document as served. Machine labels come from the board's machine registry, never retyped here: ./vendor/machines.js is a BYTE-EXACT copy of
// vendor/laneboard/public/machines.js (a scratch build copies src/renderer only, as for brain/vendor/diagram.js); check:skills-agent pins it.
import './vendor/machines.js';

export const MAX_PICK = 12;   // the line grammar's cap; the host refuses more
const CLOSED = new Set(['closed', 'paused']);
const arr = (v) => (Array.isArray(v) ? v : []);
const registry = () => (typeof globalThis !== 'undefined' && globalThis.LaneMachines) || null;
const machineLabel = (id) => { const r = registry(); return r && r.isMachine(id) ? r.machineText(id) : String(id); };
// "lỗi" and "loi" match: case and accents folded; U+0111 / U+0110 (d with stroke) is its own letter, not an accent, so it is mapped to d.
const D_STROKE = new RegExp('[\u0110\u0111]', 'g');
const fold = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').replace(D_STROKE, 'd').toLowerCase();

/** The switch is drawn only when the host has both ops and has not said this build is not the owner's. */
export function agentSwitchState(api, lastRead) {
  if (!api || typeof api.read !== 'function' || typeof api.redo !== 'function') return 'hidden';
  if (lastRead && lastRead.ok === false && lastRead.reason === 'not_owner_build') return 'hidden';
  return 'shown';
}

/** One task row: chips (used solid, then planned-not-used outlined), the report state, the redo marker, the reports. */
function taskRow(t, index) {
  const s = t.skills;
  const used = s ? s.used.map((u) => u.name) : [];
  const chips = [...used.map((name) => ({ name, kind: 'used' })), ...(s ? s.unused : []).map((name) => ({ name, kind: 'planned' }))];
  // last_at null = no used-report yet (planned lines alone are not a report): "chưa báo"; used [] with a last_at = "none fit"
  const state = !s || !s.last_at ? 'unreported' : used.length ? 'reported' : 'none_fit';
  const redo = s && s.redo ? s.redo : null;
  const rank = redo ? 0 : s && s.unused.length ? 1 : t.status === 'doing' ? 2 : 3;
  return { id: t.id, title: t.title, lane: t.lane, status: t.status, health: t.health, chips, state, lastAt: s ? s.last_at : null, redo, reports: arr(t.reports), skills: s, rank, index };
}

function machinesOf(doc) {
  return arr(doc.machines).map((m) => ({ id: m.id, label: machineLabel(m.id), status: m.reach.status, scannedAt: m.scanned_at, since: m.reach.since || null, count: m.count, msg: m.reach.msg || '' }));
}

function skillRow(s, machines) {
  return { name: s.name, plain: s.plain, plainOk: s.plain_ok, userOnly: s.user_only, quarantined: s.quarantined, machines: machines.map((m) => ({ id: m.id, label: m.label, on: s.on.includes(m.id) })) };
}

/** Rows grouped by task type (SKILL-MAP order), then one group for the skills of no type. A skill in two types shows in both. */
function groupsOf(doc, machines, query) {
  const q = fold(query).trim();
  const byName = new Map(arr(doc.skills).map((s) => [s.name, s]));
  const match = (s) => !q || fold(s.name).includes(q) || fold(s.plain).includes(q);
  const typed = new Set();
  const groups = [];
  for (const t of arr(doc.types)) {
    const rows = t.skills.map((n) => byName.get(n)).filter(Boolean);
    rows.forEach((s) => typed.add(s.name));
    const shown = rows.filter(match);
    if (shown.length) groups.push({ label: t.label, other: false, rows: shown.map((s) => skillRow(s, machines)) });
  }
  const rest = arr(doc.skills).filter((s) => !typed.has(s.name) && match(s));
  if (rest.length) groups.push({ label: '', other: true, rows: rest.map((s) => skillRow(s, machines)) });
  return groups;
}

/**
 * agentView(read, { query }) -> {
 *   ok, reason, board: {ok, reason},
 *   tasks: { open: [row], closed: [row], closedCount }   (the view shows the closed rows only behind its toggle),
 *   inventory: { ok, reason, generatedAt, machines, groups, total, matched } }
 */
export function agentView(read, { query = '' } = {}) {
  if (!read || read.ok !== true) return { ok: false, reason: (read && read.reason) || 'not_read', board: { ok: false, reason: null }, tasks: { open: [], closed: [], closedCount: 0 }, inventory: { ok: false, reason: null, machines: [], groups: [], total: 0, matched: 0 } };
  const rows = arr(read.tasks).map(taskRow);
  const open = rows.filter((r) => !CLOSED.has(r.status)).sort((a, b) => a.rank - b.rank || a.index - b.index);
  const closed = rows.filter((r) => CLOSED.has(r.status));
  const inv = read.inventory || { ok: false, reason: null };
  let inventory;
  if (inv.ok) {
    const machines = machinesOf(inv.doc);
    const groups = groupsOf(inv.doc, machines, query);
    const matched = new Set(groups.flatMap((g) => g.rows.map((r) => r.name))).size;
    inventory = { ok: true, reason: null, generatedAt: inv.doc.generated_at, machines, groups, total: arr(inv.doc.skills).length, matched };
  } else inventory = { ok: false, reason: inv.reason || null, machines: [], groups: [], total: 0, matched: 0 };
  return { ok: true, reason: null, board: read.board || { ok: false, reason: null }, tasks: { open, closed, closedCount: closed.length }, inventory };
}

/**
 * The redo sheet's choices for one task row: the inventory as a multi-select list, grouped as in the library card. Pre-ticked: planned but
 * not used. Already used: tagged. Quarantined: disabled. Without an inventory: the task's own planned and used skills only (fallback).
 */
export function redoChoices(row, inventory) {
  const s = row.skills || { used: [], planned: [], unused: [] };
  const usedSet = new Set(s.used.map((u) => u.name));
  const unused = new Set(s.unused);
  const item = (name, plain = '', quarantined = false) => ({ name, plain, checked: unused.has(name) && !quarantined, used: usedSet.has(name), disabled: quarantined });
  if (inventory && inventory.ok) {
    const seen = new Set();
    const groups = inventory.groups.map((g) => ({ label: g.label, other: g.other, items: g.rows.filter((r) => !seen.has(r.name) && seen.add(r.name)).map((r) => item(r.name, r.plain, r.quarantined)) })).filter((g) => g.items.length);
    return { fallback: false, groups };
  }
  const own = [...new Set([...s.used.map((u) => u.name), ...s.planned])];
  return { fallback: true, groups: own.length ? [{ label: '', other: true, items: own.map((n) => item(n)) }] : [] };
}

/** The names a send carries: unique, in pick order, at most MAX_PICK (the sheet stops ticking past it). */
export const picked = (list) => [...new Set(arr(list))].slice(0, MAX_PICK);

/** The reason word the view shows in plain words (skills.agent.why.*): the host's codes folded to a handful. */
export function reasonKey(reason) {
  const r = String(reason || '');
  if (['unconfigured', 'locked', 'not_live', 'auth_rejected', 'no_skills_file'].includes(r)) return r;
  if (r === 'offline' || r === 'timeout') return 'offline';
  return 'other';
}
