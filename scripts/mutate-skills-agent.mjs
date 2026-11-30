// W-42 phase 5 mutation proofs: each mutant removes one rule of the Agent view and the named check must FAIL on it ("a guard counts as
// working only when shown catching real positives"). The file is restored after every mutant, also on a crash.
//   node scripts/mutate-skills-agent.mjs   (exit 1 when a mutant survives)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST = 'src/main/agent-skills.mjs', DERIVE = 'src/renderer/next/skills/agent-derive.js', PAGE = 'src/renderer/next/skills/page.js', BRIDGE = 'src/main/board-bridge.mjs', EGRESS = 'tauri/sidecar/egress.mjs';
const MUTANTS = [
  ['read in a public build', HOST, "if (ownerBuild !== true) return { ok: false, reason: 'not_owner_build' };\n    const [st", "const [st", 'skills-agent'],
  ['redo in a public build', HOST, "    if (ownerBuild !== true) return { ok: false, reason: 'not_owner_build' };\n    const i = isObj(input)", '    const i = isObj(input)', 'skills-agent'],
  ['no in-flight guard', HOST, "if (keys.some((k) => inFlight.has(k))) return { ok: false, reason: 'in_flight' };", '', 'skills-agent'],
  ['a note may be a skills line', HOST, 'if (chars(note) > NOTE_MAX || SKILL_LINE.test(note))', 'if (chars(note) > NOTE_MAX)', 'skills-agent'],
  ['a long note is cut, not refused', HOST, 'if (chars(note) > NOTE_MAX || SKILL_LINE.test(note))', 'if (SKILL_LINE.test(note))', 'skills-agent'],
  ['quarantined may be sent', HOST, '!known.get(n).quarantined', 'true', 'skills-agent'],
  ['13 names', HOST, 'export const MAX_NAMES = 12;', 'export const MAX_NAMES = 13;', 'skills-agent'],
  ['redo while locked', HOST, "if (why) return { ok: false, reason: why === 'auth_rejected' ? 'auth_rejected' : 'locked' };", "if (why === 'auth_rejected') return { ok: false, reason: 'auth_rejected' };", 'skills-agent'],
  ['inventory fetched without a live board', HOST, '  const why = liveReason(liveBoard);\n  if (why) return { ok: false, reason: why };\n  const port', '  const port', 'skills-agent'],
  ['inventory size cap', HOST, 'if (Buffer.byteLength(text) > INVENTORY_MAX_BYTES)', 'if (false)', 'skills-agent'],
  ['grammar check on inventory names', HOST, "if (!isObj(s) || typeof s.name !== 'string' || !NAME.test(s.name)) return null;", "if (!isObj(s) || typeof s.name !== 'string') return null;", 'skills-agent'],
  ['a task not on the board', HOST, "if (!taskIds || !taskIds.has(i.task_id)) return { ok: false, reason: 'bad_request' };", '', 'skills-agent'],
  ['redo pending not first', DERIVE, 'const rank = redo ? 0 :', 'const rank = redo ? 3 :', 'skills-agent'],
  ['planned chips solid', DERIVE, "(s ? s.unused : []).map((name) => ({ name, kind: 'planned' }))", "(s ? s.unused : []).map((name) => ({ name, kind: 'used' }))", 'skills-agent'],
  ['search not accent-folded', DERIVE, ".normalize('NFD').replace(/\\p{M}/gu, '')", '', 'skills-agent'],
  ['sheet pre-ticks every planned name', DERIVE, 'checked: unused.has(name) && !quarantined', 'checked: !quarantined', 'skills-agent'],
  ['switch without the owner flag', PAGE, 'Boolean(info && info.ownerAdmin === true) && ', '', 'skills'],
  ['skills route not forwarded', BRIDGE, "  '/api/v1/skills',\n]);", ']);', 'board-bridge'],
  ['any bridge URL passes the skills transport', EGRESS, 'url === `http://127.0.0.1:${port}/api/v1/skills` &&', "typeof url === 'string' &&", 'skills-agent'],
];

let killed = 0;
const survived = [];
for (const [name, rel, from, to, check] of MUTANTS) {
  const file = path.join(ROOT, rel);
  const src = fs.readFileSync(file, 'utf8');
  if (!src.includes(from)) { survived.push(`${name} (anchor missing)`); console.log(`ANCHOR MISSING ${name}`); continue; }
  try {
    fs.writeFileSync(file, src.replace(from, to));
    const r = spawnSync(process.execPath, [`scripts/check-${check}.mjs`], { cwd: ROOT, encoding: 'utf8', timeout: 300_000 });
    if (r.status !== 0) { killed++; console.log(`KILLED ${name} (check:${check} exit ${r.status})`); } else { survived.push(name); console.log(`SURVIVED ${name}`); }
  } finally { fs.writeFileSync(file, src); }
}
console.log(`\n${killed}/${MUTANTS.length} mutants killed${survived.length ? `; survived: ${survived.join(', ')}` : ''}`);
process.exitCode = survived.length ? 1 : 0;
