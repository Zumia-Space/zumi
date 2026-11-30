// Mutation proofs for check:desk-notes (T-31-DESK P5, PLAN-P5-NOTES + the owner's client-display request of 24-11): each mutation breaks one
// rule in the source; check-desk-notes must then go red. Edits the file in place and restores it byte for byte (sha256 verified).
// Run by hand: node scripts/mutate-desk-p5.mjs   (exit 1 if any mutation survives or a restore fails)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FEED = 'src/main/desk-feed.mjs';
const HOST = 'src/main/desk-host.mjs';
const SCHED = 'src/main/speech-scheduler.mjs';
const BUBBLES = 'src/renderer/desk-bubbles.js';
const CHECK = 'check-desk-notes';
const MUTANTS = [
  // J-05 hoi-thu-bao (GATE-OPUS R3): the note parse moved to the server (attention.fyi); the app side keeps the class allowlist and the label.
  { name: 'an fyi entry of any class is a note', file: FEED, from: "!NOTE_CLASSES.has(w.note_class)) return null;", to: "false) return null;" },
  { name: 'the Báo label is dropped from a note', file: FEED, from: "say: labelled('Báo', line)", to: 'say: line' },
  { name: 'no churn guard', file: FEED, from: '  if (Date.parse(it.at) - Date.parse(noteSpoken[k]) < NOTE_QUIET_MS) return true;', to: '' },
  { name: 'a note breaks quiet hours with talkAsksBreakQuiet', file: SCHED, from: "if (!p.talkAsksBreakQuiet || payload?.note) return issue(kind, payload, false, 'quiet_hours');", to: "if (!p.talkAsksBreakQuiet) return issue(kind, payload, false, 'quiet_hours');" },
  { name: 'a held note breaks quiet hours on release', file: SCHED, from: 'if (!p.talkAsksBreakQuiet || h.payload?.note) { askSub.push(h); continue; }', to: 'if (!p.talkAsksBreakQuiet) { askSub.push(h); continue; }' },
  { name: 'speech cut back: a release merges into one summary line', file: SCHED, from: '    for (const h of spoken) issue(h.kind, h.payload, voice, reason);\n', to: '' },
  { name: 'the host drops the note flag', file: HOST, from: "...(it.kind === 'note' ? { note: true } : {})", to: '' },
  { name: 'owner bug back: a client bubble shows the fixed phrase', file: HOST, from: '...r.fresh.map(screen)].slice(-BUBBLES_KEEP);', to: '...r.fresh].slice(-BUBBLES_KEEP);' },
  { name: 'owner bug back: a client card titles the fixed phrase', file: HOST, from: 'reconcileBoardCards(cardStore, screenAsks);', to: 'reconcileBoardCards(cardStore, asks);' },
  { name: 'owner bug back: the client subtitle shows the fixed phrase', file: HOST, from: 'say: maskMoney(shown.say),', to: 'say: maskMoney(it.say),' },
  { name: 'the bubble prints the NÓI[class] line', file: BUBBLES, from: 'NOTE_MARK.test(t.slice(SAY_PREFIX.length - 1))', to: 'false' },
  // GATE-OPUS-P5 fixes
  { name: 'S1 back: the sentence match skips a prefix ending in an in-word dot', file: FEED, from: "const two = splitSentences(body).slice(0, 2).join(' ');", to: String.raw`const two = (body.match(/[^.!?…]*(?:[.!?…]+(?=s|$)|$)/gu) || []).filter((x) => x.trim()).slice(0, 2).join('').trim();` },
  // 'S2 back: the fallback say is cut before the mask' is retired with the speech-cut fix (25-11): the fallback say is no longer cut at 240, so
  // mask-then-cut has no cut to order against; the spoken mask is pinned by mutate-desk-checks 'the money mask is gone'.
  { name: 'S2 back: the open text is cut before the mask', file: FEED, from: 'text: cut(maskMoney(body), TEXT_MAX), reply_to: String(m.reply_to)', to: 'text: cut(body, TEXT_MAX), reply_to: String(m.reply_to)' },
  { name: 'S2 back: a client question is cut before the mask', file: FEED, from: "item.kind === 'ask' ? parseAsk(item.text).question", to: "item.kind === 'ask' ? item.ask?.question" },
  { name: 'item 4 back: a client status line speaks its title', file: 'src/main/agent-core.mjs', from: "      if (fixed) say('desk',", to: "      if (false) say('desk'," },
  { name: 'item 4 back: agent-core never finds a client', file: 'src/main/agent-core.mjs', from: 'return hit ? (list?.fixedLine || CLIENT_FIXED_LINE) : null;', to: 'return null;' },
  { name: 'cap gone (gate mutant): no slice on the waiting rows', file: 'src/main/hud-feed.mjs', check: 'check-hud', from: 'waiting.slice(-MAX_WAITING).map(', to: 'waiting.map(' },
  { name: 'N3 back: the cap keeps the oldest', file: 'src/main/hud-feed.mjs', check: 'check-hud', from: 'waiting.slice(-MAX_WAITING).map(', to: 'waiting.slice(0, MAX_WAITING).map(' },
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
  try { r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', `${m.check || CHECK}.mjs`)], { cwd: ROOT, encoding: 'utf8', timeout: 300000 }); } finally { fs.writeFileSync(abs, orig); }
  if (sha(fs.readFileSync(abs)) !== sha(orig)) { console.log(`FAIL restore of ${m.file} after "${m.name}"`); process.exit(1); }
  const fails = (String(r.stdout || '').match(/^FAIL .*/gm) || []);
  if (r.status === 0) { survived++; console.log(`FAIL mutation survived: ${m.name} (${m.check || CHECK} still green)`); }
  else console.log(`PASS killed: ${m.name} -> ${m.check || CHECK} red (${fails.length} FAIL; first: ${(fails[0] || `exit ${r.status}`).slice(0, 110)})`);
}
console.log(`\nmutate-desk-p5: ${MUTANTS.length - survived}/${MUTANTS.length} killed`);
process.exit(survived ? 1 : 0);
