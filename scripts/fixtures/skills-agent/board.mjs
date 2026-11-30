// W-42 phase 5 fixtures: GET /api/v1/state as the phase 4 board serves it (Laneboard fffb58c src/views.mjs): tasks[].skills and
// messages[].skills are the derived read-only fields of FABLE-SKILLS-IN-APP-PLAN section 3. Field shapes follow the phase 4 reader exactly
// (taskSkills: used [{name, at}] newest first, planned, unused, last_at, redo {at, names, message_id} only while no newer used-report).
// skills-publisher-sample.json is the phase 1 contract sample, copied byte for byte (sha256 cdc49fd8...dd2c5).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const inventorySample = () => JSON.parse(fs.readFileSync(path.join(here, 'skills-publisher-sample.json'), 'utf8'));

const task = (id, title, status, lane, skills) => ({ id, title, status, lane, health: 'green', now: '', next: '', steps: [], ...(skills ? { skills } : {}) });
const msg = (id, task_id, ts, author, body, skills) => ({ id, task_id, kind: 'note', class: 'report', author, body, ts, status: 'open', ...(skills ? { skills } : {}) });
const cos = { name: 'cos', role: 'coordinator', lane: 'cos' };
const botA = { name: 'bot-a', role: 'reporter', lane: 'bot-a' };
const owner = { name: 'kei', role: 'owner' };

/** The "full" board: one task per row kind of plan section 6 (redo pending, unused planned, doing, none fit, not reported, closed). */
export function boardState() {
  return {
    version: 1, seq: 4200, now: '2026-11-24T09:00:00.000Z',
    tasks: [
      task('W-42', 'Skills in the Zumi app', 'doing', 'cos', {
        used: [{ name: 'tdd', at: '2026-11-23T16:00:00.000Z' }, { name: 'codebase-design', at: '2026-11-23T16:00:00.000Z' }],
        planned: ['tdd', 'codebase-design', 'to-spec'], unused: ['to-spec'], last_at: '2026-11-23T16:00:00.000Z',
      }),
      task('C-54', 'Client CRM batch 7', 'doing', 'bot-c', {
        used: [{ name: 'diagnosing-bugs', at: '2026-11-22T10:00:00.000Z' }], planned: ['diagnosing-bugs', 'tdd'], unused: ['tdd'], last_at: '2026-11-22T10:00:00.000Z',
        redo: { at: '2026-11-24T08:30:00.000Z', names: ['tdd'], message_id: 'fb-9002' },
      }),
      task('H-04', 'Launch video v4', 'open', 'bot-b', { used: [], planned: [], unused: [], last_at: '2026-11-21T09:00:00.000Z' }),
      task('T-31', 'Zumi app alpha line', 'doing', 'bot-a', {
        used: [{ name: 'frontend-ui-engineering', at: '2026-11-24T07:00:00.000Z' }, { name: 'security-and-hardening', at: '2026-11-24T07:00:00.000Z' }],
        planned: ['frontend-ui-engineering', 'security-and-hardening'], unused: [], last_at: '2026-11-24T07:00:00.000Z',
      }),
      task('V-03', 'Studio queue', 'waiting', 'pi', null),
      task('OSS-02', 'Public batches', 'closed', 'cos', { used: [{ name: 'tdd', at: '2026-11-10T09:00:00.000Z' }], planned: [], unused: [], last_at: '2026-11-10T09:00:00.000Z' }),
    ],
    messages: [
      msg('fb-9000', 'W-42', '2026-11-23T16:00:00.000Z', cos, 'Chốt: phase 4 xong trên bảng thử.\nSkill đã dùng: tdd, codebase-design', { used: ['tdd', 'codebase-design'] }),
      msg('fb-8990', 'W-42', '2026-11-22T12:00:00.000Z', cos, '## Giao phase 4\nSkill dự kiến: tdd, codebase-design, to-spec', { planned: ['tdd', 'codebase-design', 'to-spec'] }),
      msg('fb-9001', 'C-54', '2026-11-22T10:00:00.000Z', botA, 'Batch 7 fixed the import.\nSkill đã dùng: diagnosing-bugs', { used: ['diagnosing-bugs'] }),
      msg('fb-9002', 'C-54', '2026-11-24T08:30:00.000Z', owner, 'Làm lại với skill: tdd', { redo: ['tdd'] }),
      msg('fb-9003', 'H-04', '2026-11-21T09:00:00.000Z', cos, 'Cut v4 rendered.\nSkill đã dùng: không có', { used: [] }),
      msg('fb-9004', 'T-31', '2026-11-24T07:00:00.000Z', botA, 'alpha.14 desk built\nSkill đã dùng: frontend-ui-engineering, security-and-hardening', { used: ['frontend-ui-engineering', 'security-and-hardening'] }),
      msg('fb-9005', 'T-31', '2026-11-24T07:05:00.000Z', owner, 'Ok em', null),
    ],
  };
}

/** n open tasks, each with a used and a planned skill, for the long-list state. */
export function longBoardState(n = 60, names = ['tdd', 'diagnosing-bugs', 'codebase-design', 'frontend-ui-engineering', 'security-and-hardening']) {
  const s = boardState();
  for (let i = 0; i < n; i++) {
    const used = names[i % names.length], planned = names[(i + 2) % names.length];
    const at = new Date(Date.UTC(2026, 10, 24, 6) - i * 3600_000).toISOString();
    s.tasks.push(task(`L-${String(i + 1).padStart(2, '0')}`, `Long list task ${i + 1} with a title that is long enough to wrap in a narrow card`, i % 3 ? 'doing' : 'open', 'bot-a',
      { used: [{ name: used, at }], planned: [used, planned], unused: planned === used ? [] : [planned], last_at: at }));
  }
  return s;
}

/** The phase 1 sample plus n synthetic skills over three more task types, for the long library list. */
export function longInventory(n = 120) {
  const inv = inventorySample();
  const extra = Array.from({ length: n }, (_, i) => ({ name: `long-skill-${String(i + 1).padStart(3, '0')}`, plain: `Một dòng mô tả đủ dài để xuống hàng trong thẻ hẹp, số ${i + 1}`, plain_ok: true, source: 'user', on: i % 3 ? ['main', 'spare'] : ['main'], user_only: i % 7 === 0, quarantined: false }));
  inv.skills.push(...extra);
  for (let g = 0; g < 3; g++) inv.types.push({ label: `Nhóm dài ${g + 1}`, skills: extra.filter((_, i) => i % 3 === g).map((s) => s.name) });
  inv.machines[0].count += n;
  return inv;
}

/** The empty board: tasks with no skills line at all, no message carrying skills. */
export function emptyBoardState() {
  return { version: 1, seq: 1, now: '2026-11-24T09:00:00.000Z', tasks: [task('A-01', 'A task with no report yet', 'doing', 'cos', null)], messages: [] };
}
