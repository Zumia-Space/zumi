// The monthly budget for the sidecar's background model calls (T-31 alpha.16 L2, the nightly memory tidy-up). The rule is the chat turn's own,
// tauri/zumi-agent-loop/src/budget.rs (turn_stop / month_cap_for), read here because the sidecar cannot ask the Rust host for it: host-calls.mjs
// serves only shell.* (a Rust change). Keep the two in step; check:memory-tidy holds this side to the same cases as budget.rs's tests.
//   - <data dir>/budget.json { "monthly_usd": 5.0 }: no file, no key or null = no cap; anything else that is not a positive number, or a file
//     that does not parse, is an error: the background call is not made (a cap that cannot be read cannot be kept);
//   - the month is the UTC month; a ledger line is the month's by its own `ts`; the ledger names files by LOCAL day, so the files of the last
//     days of the month before (28th on) and the 1st of the month after are read too;
//   - a line's own cost_usd counts as is; otherwise its tokens are priced by usage-prices.json (usage-cost.js, the same table the Rust ledger
//     reads); an unpriced call counts 0 and is counted; a line that does not parse is skipped and counted; a file that cannot be read is an error;
//   - reached when spent >= cap (upstream `used >= limit`).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { estimateCostUsd } = require('../../src/main/usage-cost.js');

const BUDGET_FILE = 'budget.json';

const shiftMonth = (month, by) => { const n = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by; return `${String(Math.floor(n / 12)).padStart(4, '0')}-${String((n % 12) + 1).padStart(2, '0')}`; };

/** -> { ok: true, cap: number|null } | { ok: false, error } */
function loadCap(dataDir) {
  let text;
  try { text = fs.readFileSync(path.join(dataDir, BUDGET_FILE), 'utf8'); } catch (e) { return e && e.code === 'ENOENT' ? { ok: true, cap: null } : { ok: false, error: `${BUDGET_FILE}: ${e && e.code}` }; }
  let v;
  try { v = JSON.parse(text); } catch { return { ok: false, error: `${BUDGET_FILE}: not JSON` }; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, error: `${BUDGET_FILE}: not an object` };
  if (v.monthly_usd === undefined || v.monthly_usd === null) return { ok: true, cap: null };
  return typeof v.monthly_usd === 'number' && Number.isFinite(v.monthly_usd) && v.monthly_usd > 0 ? { ok: true, cap: v.monthly_usd } : { ok: false, error: `${BUDGET_FILE}: monthly_usd must be a positive number` };
}

/** One parsed ledger line -> { usd } | { unpriced: true }: its own cost_usd, else its tokens at the table's price; a line with no tokens costs 0. */
function lineCost(v) {
  if (typeof v.cost_usd === 'number') return { usd: v.cost_usd };
  const tin = Number.isInteger(v.in) && v.in > 0 ? v.in : 0, tout = Number.isInteger(v.out) && v.out > 0 ? v.out : 0;
  if (tin + tout === 0) return { usd: 0 };
  const c = estimateCostUsd(typeof v.model === 'string' ? v.model : '', tin, tout);
  return c.priced ? { usd: c.usd } : { unpriced: true };
}

/** The ledger files that can hold the month's lines: its own days, the last days of the month before (28th on) and the 1st of the month after. */
function filesNear(names, month) {
  const before = shiftMonth(month, -1), after = shiftMonth(month, 1);
  return names.filter((name) => {
    if (!/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)) return false;
    const fileMonth = name.slice(0, 7), dd = name.slice(8, 10);
    return fileMonth === month || (fileMonth === before && dd >= '28') || (fileMonth === after && dd === '01');
  });
}

/** -> { ok: true, usd, unpriced, torn } | { ok: false, error } for the UTC month `YYYY-MM`. */
function spentIn(dataDir, month) {
  const dir = path.join(dataDir, 'usage');
  let names;
  try { names = fs.readdirSync(dir); } catch (e) { return e && e.code === 'ENOENT' ? { ok: true, usd: 0, unpriced: 0, torn: 0 } : { ok: false, error: `usage: ${e && e.code}` }; }
  let usd = 0, unpriced = 0, torn = 0;
  for (const name of filesNear(names, month)) {
    let text;
    try { text = fs.readFileSync(path.join(dir, name), 'utf8'); } catch (e) { return { ok: false, error: `usage/${name}: ${e && e.code}` }; }
    for (const line of text.split('\n').filter((l) => l.trim())) {
      let v;
      try { v = JSON.parse(line); } catch { torn++; continue; } // a torn line is skipped and counted, as budget.rs does
      if ((v && typeof v.ts === 'string' ? v.ts.slice(0, 7) : name.slice(0, 7)) !== month) continue;
      const c = lineCost(v);
      if (c.unpriced) unpriced++; else usd += c.usd;
    }
  }
  return { ok: true, usd, unpriced, torn };
}

/**
 * The month's cap and spend now. -> { ok: true, cap: null, reached: false } (no cap) | { ok: true, cap, month, spent, reached, unpriced, torn }
 * | { ok: false, error } (the budget or the ledger cannot be read).
 */
export function monthBudget(dataDir, { now = Date.now } = {}) {
  const c = loadCap(dataDir);
  if (!c.ok) return c;
  if (c.cap === null) return { ok: true, cap: null, reached: false };
  const month = new Date(now()).toISOString().slice(0, 7);
  const s = spentIn(dataDir, month);
  if (!s.ok) return s;
  return { ok: true, cap: c.cap, month, spent: s.usd, reached: s.usd >= c.cap, unpriced: s.unpriced, torn: s.torn };
}

/** true when a background model call may be made now: no cap, or a cap with room left. false when reached or unreadable. */
export const budgetLeft = (dataDir, o) => { const b = monthBudget(dataDir, o); return b.ok === true && b.reached === false; };
