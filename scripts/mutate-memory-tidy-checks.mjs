// Mutation proofs for check:memory-archive, check:memory-tidy and check:quiet-jobs (T-31 alpha.16 L1): each mutation removes one guard
// from the product code, the named check must go red, and the file is put back byte for byte (sha256 compared). Run by hand:
//   node scripts/mutate-memory-tidy-checks.mjs
// It edits repo files in place while it runs; do not run two at once or with other work in the tree.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const MUTATIONS = [
  ['tidy: no new-fact check', 'tauri/sidecar/memory-tidy.mjs', "if (!words.size || [...words].some((t) => !srcTerms.some((s) => s.has(t)))) return { why: 'new_fact' };", '', 'check-memory-tidy.mjs'],
  ['tidy: no source-gives-a-word check', 'tauri/sidecar/memory-tidy.mjs', "if (!srcTerms.every((s) => [...s].some((t) => words.has(t)))) return { why: 'source_missing' };", '', 'check-memory-tidy.mjs'],
  ['tidy: no by-newer check', 'tauri/sidecar/memory-tidy.mjs', "if (!(b.createdAt > a.createdAt)) return { why: 'by_older' };", '', 'check-memory-tidy.mjs'],
  ['tidy: no same-group check', 'tauri/sidecar/memory-tidy.mjs', "if (!sameGroup(ids)) return { why: 'other_group' };", '', 'check-memory-tidy.mjs'],
  ['tidy: no op limit', 'tauri/sidecar/memory-tidy.mjs', 'if (ops.length + 1 > MAX_OPS || archivedCount + ids.length > MAX_ARCHIVED)', 'if (false)', 'check-memory-tidy.mjs'],
  ['tidy: kept notes offered again', 'tauri/sidecar/memory-tidy.mjs', 'const pool = all.filter((x) => !kept.has(noteKey(x.text)));', 'const pool = all;', 'check-memory-tidy.mjs'],
  ['tidy: model called without own provider', 'tauri/sidecar/memory-tidy.mjs', "model: e.ownProvider === true && e.budgetOk === true", 'model: true', 'check-memory-tidy.mjs'],
  ['tidy: notes not escaped', 'tauri/sidecar/memory-tidy.mjs', "${esc(x.text)}</note>", '${x.text}</note>', 'check-memory-tidy.mjs'],
  ['tidy: undo removes an edited merged note', 'tauri/sidecar/memory-tidy.mjs', 'if (x && x.text === op.text && x.createdAt === op.createdAt && store.remove', 'if (x && store.remove', 'check-memory-tidy.mjs'],
  ['tidy: apply ignores changes since the plan', 'tauri/sidecar/memory-tidy.mjs', 'if (!unchanged(involved))', 'if (false)', 'check-memory-tidy.mjs'],
  ['archive: note removed before the archive write', 'tauri/sidecar/memory-notes.mjs', "    const row = archiveLog.add({ noteId: id, text: was.text, createdAt, reason, run, into });\n    dropRow(d, id);", "    dropRow(d, id);\n    const row = archiveLog.add({ noteId: id, text: was.text, createdAt, reason, run, into });", 'check-memory-archive.mjs'],
  ['archive: no crash recovery', 'tauri/sidecar/memory-notes.mjs', 'if (!ended.has(aid) && liveCopy(d, row.text, row.createdAt)) archiveLog.markVoid(aid);', '', 'check-memory-archive.mjs'],
  ['archive: restore keeps no created time', 'tauri/sidecar/memory-notes.mjs', 'const item = insertNote(row.text, row.createdAt);\n    archiveLog.markRestored', 'const item = insertNote(row.text, now());\n    archiveLog.markRestored', 'check-memory-archive.mjs'],
  ['jobs: no idle rule', 'tauri/sidecar/quiet-jobs.mjs', "(typeof env.lastTalkAt === 'number' && now - env.lastTalkAt < IDLE_MS)", 'false', 'check-quiet-jobs.mjs'],
  ['jobs: no claim (wx -> w)', 'tauri/sidecar/quiet-jobs.mjs', "'wx', 0o600", "'w', 0o600", 'check-quiet-jobs.mjs'],
  ['jobs: night starts at midnight', 'tauri/sidecar/quiet-jobs.mjs', 'if (d.getHours() < startHour) d.setDate(d.getDate() - 1);', '', 'check-quiet-jobs.mjs'],
];

let bad = 0;
for (const [name, rel, from, to, check] of MUTATIONS) {
  const file = path.join(ROOT, rel);
  const orig = fs.readFileSync(file, 'utf8');
  if (!orig.includes(from)) { console.log(`FAIL ${name}: the guarded text is not in ${rel} (the mutation is stale)`); bad++; continue; }
  fs.writeFileSync(file, orig.replace(from, to));
  let r;
  try { r = spawnSync(process.execPath, [path.join('scripts', check)], { cwd: ROOT, encoding: 'utf8' }); } finally { fs.writeFileSync(file, orig); }
  if (sha(fs.readFileSync(file, 'utf8')) !== sha(orig)) { console.log(`FAIL ${name}: ${rel} was not restored`); process.exit(1); }
  const firstFail = (r.stdout.split('\n').find((l) => l.startsWith('FAIL')) || '').slice(0, 150);
  if (r.status === 0) { bad++; console.log(`FAIL ${name}: ${check} stayed green`); } else console.log(`PASS ${name}: ${check} red -> ${firstFail}`);
}
console.log(`\n${MUTATIONS.length - bad}/${MUTATIONS.length} mutations caught`);
process.exit(bad ? 1 : 0);
