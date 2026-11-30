// T-31-DESK speech release (SPEC-rev2 2 + 5 step 5, APP-CONTRACT 2): the HUD shows phases done/total from the server's `progress` field, never
// the client's STEP n/m count of steps.
//   1. hud-feed passes tasks[].progress {done, total} through as served (done_ids not needed by the card); no field -> null
//   2. the holo card reads it: "PHASE d/t · p%"; no field -> "NO PHASES YET"; never "STEP n/m"
//   3. doneCountOf stays for the done reaction (doneCounts unchanged)
//   node scripts/check-hud-progress.mjs   (exit 1 on any failure)
import { buildHudFeed } from '../src/main/hud-feed.mjs';
import { taskView } from '../src/renderer/room/holo-screen.js';

let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); } };
const steps = [{ id: 'V-03/a', label: 'A', state: 'done' }, { id: 'V-03/b', label: 'B', state: 'done' }, { id: 'V-03/c', label: 'C', state: 'active' }];
const task = (o) => ({ id: 'V-03', title: 'Video H3', status: 'doing', last_activity_at: '2026-11-25T09:00:00Z', rev: 1, current_step: { id: 'V-03/c', label: 'C', state: 'active' }, steps, ...o });
const state = (tasks) => ({ tasks, attention: { waiting: [] } });

const f = buildHudFeed(state([task({ progress: { done: 1, total: 2, done_ids: ['p1'] } })]));
ok(f.updates[0] && JSON.stringify(f.updates[0].progress) === JSON.stringify({ done: 1, total: 2 }), '1: the row carries the server progress {done, total}', f.updates[0] && f.updates[0].progress);
const g = buildHudFeed(state([task({})]));
ok(g.updates[0] && g.updates[0].progress === null, '1: no progress field (no phases, or an old board) -> null, never a client count', g.updates[0] && g.updates[0].progress);
ok(f.doneCounts['V-03'] === 2, '3: doneCounts still counts done steps for the done reaction', f.doneCounts);

const v = taskView(f.updates);
ok(v && v.progress === 'PHASE 1/2 · 50% DONE' && v.pct === 50, '2: the holo card reads "PHASE 1/2 · 50% DONE" from the server field', v && v.progress);
const w = taskView(g.updates);
ok(w && w.progress === 'NO PHASES YET' && w.pct === 0, '2: no field -> "NO PHASES YET"', w && w.progress);
ok(![v, w].some((x) => /STEP/.test(x.progress)), '2: never "STEP n/m"', [v.progress, w.progress]);
const z = taskView([{ title: 'x', stepState: 'active', progress: { done: 0, total: 0 } }]);
ok(z && !/NaN|Infinity/.test(z.progress), '2: a zero total never prints NaN/Infinity', z && z.progress);

console.log(`check:hud-progress ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
