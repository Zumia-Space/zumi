// Mutation proofs for check:desk and check:talk-mode (T-31-DESK P3, CONTRACT-DESK 10): each mutation breaks one rule in
// the source, the check must then go red. Edits the file in place and restores it byte for byte (sha256 verified).
// Run by hand: node scripts/mutate-desk-checks.mjs   (exit 1 if any mutation survives or a restore fails)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FEED = 'src/main/desk-feed.mjs';
const SCHED = 'src/main/speech-scheduler.mjs';
const MUTANTS = [
  { name: 'the "CoS:" hand-off filter is gone', file: FEED, check: 'check-desk', from: "  if (body.trim().startsWith('CoS:')) return null;", to: '' },
  { name: 'the reply kind allowlist is gone', file: FEED, check: 'check-desk', from: "m.kind !== 'reply' ||", to: '' },
  { name: 'the client code/prefix rule is gone (C1)', file: FEED, check: 'check-desk', from: 'if (code && (clients.codes.includes(code) || clients.prefixes.some((p) => code.startsWith(p)))) return true;', to: '' },
  { name: 'the client name rule is gone', file: FEED, check: 'check-desk', from: 'return namesHit([', to: 'return false && namesHit([' },
  { name: 'a missing client list means "no clients"', file: FEED, check: 'check-desk', from: 'if (!clients) return true;', to: 'if (!clients) return false;' },
  { name: 'a second reply to one owner message is spoken', file: FEED, check: 'check-desk', from: 'if (spokenSet.has(it.reply_to)) continue;', to: '' },
  { name: 'the money mask is gone', file: FEED, check: 'check-desk', from: 'maskMoney(say), SPOKEN_MAX)', to: "String(say ?? ''), SPOKEN_MAX)" },
  { name: 'the baseline speaks the backlog', file: FEED, check: 'check-desk', from: 'return { asks, fresh: [], speak: [], memo:', to: 'return { asks, fresh: asks, speak: asks.map((a) => a.key), memo:' },
  { name: 'a step-done line is issued again', file: SCHED, check: 'check-talk-mode', from: "  // J-05 hoi-thu-bao (SPEC-rev2 4.2): a reaction fires", to: "  if (r.state === 'done') return { kind: 'step', payload: { outcome: 'done', title: r.title, step: r.doneStep } };\n  // J-05 hoi-thu-bao (SPEC-rev2 4.2): a reaction fires" },
  { name: 'a desk line follows talkVoiceLang', file: SCHED, check: 'check-talk-mode', from: "const lang = kind === 'desk' || payload?.lang === 'vi' ? 'vi' : p.talkVoiceLang;", to: 'const lang = p.talkVoiceLang;' },
  { name: 'a desk line is keyed by title', file: SCHED, check: 'check-talk-mode', from: "(kind === 'desk' ? `desk:${payload?.key || ''}` : askKeyOf(payload))", to: "(kind === 'desk' ? `desk:${payload?.title || ''}` : askKeyOf(payload))" },
];

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
let survived = 0;
for (const m of MUTANTS) {
  const abs = path.join(ROOT, m.file);
  const orig = fs.readFileSync(abs);
  const text = orig.toString('utf8');
  if (text.split(m.from).length !== 2) { console.log(`FAIL mutation "${m.name}": the anchor is not found exactly once in ${m.file}`); survived++; continue; }
  fs.writeFileSync(abs, text.replace(m.from, m.to));
  let r;
  try { r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', `${m.check}.mjs`)], { cwd: ROOT, encoding: 'utf8' }); } finally { fs.writeFileSync(abs, orig); }
  if (sha(fs.readFileSync(abs)) !== sha(orig)) { console.log(`FAIL restore of ${m.file} after "${m.name}"`); process.exit(1); }
  const fails = (r.stdout.match(/^FAIL .*/gm) || []);
  if (r.status === 0) { survived++; console.log(`FAIL mutation survived: ${m.name} (${m.check} still green)`); }
  else console.log(`PASS killed: ${m.name} -> ${m.check} red (${fails.length} FAIL; first: ${(fails[0] || r.stderr.split('\n').find((l) => /Error/.test(l)) || '').slice(0, 110)})`);
}
console.log(`\nmutate-desk-checks: ${MUTANTS.length - survived}/${MUTANTS.length} killed`);
process.exit(survived ? 1 : 0);
