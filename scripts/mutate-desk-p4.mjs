// Mutation proofs for the T-31-DESK P4 checks (CONTRACT-DESK 5, 6, 10): each mutation breaks one rule in the source; the named check must then go
// red. Edits the file in place and restores it byte for byte (sha256 verified). The cards-ui mutants need $ZUMI_PLAYWRIGHT_DIR / $ZUMI_CHROMIUM
// like check:cards-ui itself.
// Run by hand: node scripts/mutate-desk-p4.mjs   (exit 1 if any mutation survives or a restore fails)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CARDS = 'tauri/sidecar/cards.mjs';
const CHAT = 'tauri/sidecar/cards-chat.mjs';
const DCARDS = 'src/main/desk-cards.mjs';
const HOST = 'src/main/desk-host.mjs';
const BUBBLES = 'src/renderer/desk-bubbles.js';
const E2E = 'e2e-desk-board';
const MUTANTS = [
  { name: 'answer() takes a board card (no tap only)', file: CARDS, check: 'check-cards', from: "    if (c.source.type === 'board') return { ok: false, error: 'tap_only' };", to: '' },
  { name: 'a failed commit still records the answer', file: CARDS, check: 'check-cards', from: "    if (!r || r.ok !== true) return { ok: false, error: (r && typeof r.reason === 'string' && r.reason) || 'failed' };", to: '' },
  { name: 'no in_flight guard (a double tap writes twice)', file: CARDS, check: 'check-cards', from: "    if (inFlight.has(id)) return { ok: false, error: 'in_flight' };", to: '' },
  { name: 'no board slot limit', file: CARDS, check: 'check-cards', from: "    if (card.source.type === 'board' && pending.filter((c) => c.source.type === 'board').length >= LIMITS.openBoard) return { ok: false, error: 'too_many_board' };", to: '' },
  { name: 'the window has no cap (no eviction, M5)', file: DCARDS, check: 'check-cards', from: '.slice(0, BOARD_WINDOW);', to: '.slice(0, 99);' },
  { name: 'a [TIỀN] ask gets a suggestion', file: DCARDS, check: 'check-cards', from: '  if (!ask.default || ask.tap_only) return null;', to: '  if (!ask.default) return null;' }, // P5: anchor moved with the alpha.15 suggestedOf refactor
  { name: 'the chat sees a board card', file: CHAT, check: 'check-chat-cards', from: 'return c && !isBoard(c) ? c : null;', to: 'return c;' },
  { name: 'a bound chat call answers a board card', file: CHAT, check: 'check-chat-cards', from: "    if (isBoard(card)) return refuse(TAP_ONLY, 'a board card is tap only');", to: '' },
  { name: 'the relay allows a 4th op (ping.send)', file: 'src/main/board-bridge.mjs', check: 'check-board-bridge', from: "const RELAY_OPS = new Set(['ask.answer', 'feedback.add', 'inbox.submit']);", to: "const RELAY_OPS = new Set(['ask.answer', 'feedback.add', 'inbox.submit', 'ping.send']);" },
  { name: 'o1 maps to the label, not the board key', file: DCARDS, check: E2E, from: '{ choice: o.key }', to: '{ choice: o.label }' },
  { name: 'a revision conflict records the answer (M6)', file: HOST, check: E2E, from: "    if (Number(w.rev) > item.ask.rev) { refreshSoon(st); return { ok: false, reason: 'changed' }; }", to: "    if (Number(w.rev) > item.ask.rev) { refreshSoon(st); return { ok: true, result: null }; }" },
  { name: 'the card askback loses its ask_id', file: HOST, check: E2E, from: "...(item.kind === 'ask' ? { ask_id: item.id } : {}), ", to: '' },
  { name: 'no forced read after an answer', file: HOST, check: E2E, from: "    if (r.ok) { refreshSoon(); return { ok: true, result: { op: 'ask.answer' } }; }", to: "    if (r.ok) return { ok: true, result: { op: 'ask.answer' } };" },
  { name: 'the answer log carries the typed words (S6)', file: HOST, check: E2E, from: 'len=${answerData.text ? chars(answerData.text) : 0}', to: 'len=${answerData.text || 0}' },
  { name: 'an unknown askback key falls back to the first ask', file: HOST, check: E2E, from: "const item = asks.find((a) => a.key === i.key) || bubbles.find((b) => b.key === i.key);", to: "const item = asks.find((a) => a.key === i.key) || bubbles.find((b) => b.key === i.key) || asks[0];" },
  { name: 'a retry of the same words gets a new draft id', file: BUBBLES, check: 'check-cards-ui', from: 'if (!draft || draft.key !== key || draft.text !== text) draft = { key, text, id: newDraftId() };', to: 'draft = { key, text, id: newDraftId() };' },
  { name: 'a bubble renders its text as markup', file: BUBBLES, check: 'check-cards-ui', from: 'if (text != null) e.textContent = text; return e; };\n  const button', to: 'if (text != null) e.innerHTML = text; return e; };\n  const button' },
  // GATE-OPUS-P3P4 MF-1 and the should-fixes taken with it
  { name: 'the mask misses "đồng"', file: 'src/main/money-mask.mjs', check: 'check-desk', from: '(?:đồng|đô(?:\\s?la)?|', to: '(?:đô(?:\\s?la)?|' },
  { name: 'the mask misses a K/M multiplier before a unit', file: 'src/main/money-mask.mjs', check: 'check-desk', from: '${MULT}\\s?${UNIT}|', to: '' },
  { name: 'the desk title reaches the scheduler unmasked', file: HOST, check: 'check-desk', from: "title: client ? '' : maskMoney(it.task_title)", to: "title: client ? '' : it.task_title" },
  { name: 'a bubble shows an unmasked say', file: HOST, check: 'check-desk', from: 'say: maskMoney(b.say)', to: 'say: b.say' },
  { name: 'the merged line names an unmasked title', file: 'src/main/speech-scheduler.mjs', check: 'check-talk-mode', from: 'title: maskMoney(first.payload.title)', to: 'title: first.payload.title' },
  { name: 'said.jsonl keeps the raw say (SF-1)', file: 'src/main/speech-scheduler.mjs', check: 'check-talk-mode', from: "text: kind === 'desk' ? item.text : item.show,", to: 'text: item.show,' },
  { name: 'a held desk line is voiced in quiet hours (SF-4)', file: 'src/main/speech-scheduler.mjs', check: 'check-talk-mode', from: 'if (isP1(h.kind)) { if (!p.talkAsksBreakQuiet || h.payload?.note) { askSub.push(h); continue; } }', to: "if (isP1(h.kind)) { if ((!p.talkAsksBreakQuiet || h.payload?.note) && h.kind !== 'desk') { askSub.push(h); continue; } }" }, // P5 anchor: the note clause
  { name: 'the forced read is unguarded (SF-5)', file: HOST, check: 'check-desk', from: "    try { const st = state || await readFresh(); if (st) onState(st); } catch (e) { log(`forced read failed (${(e && e.code) || 'error'})`); }", to: '    const st = state || await readFresh(); if (st) onState(st);' },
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
  try { r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', `${m.check}.mjs`)], { cwd: ROOT, encoding: 'utf8', timeout: 300000 }); } finally { fs.writeFileSync(abs, orig); }
  if (sha(fs.readFileSync(abs)) !== sha(orig)) { console.log(`FAIL restore of ${m.file} after "${m.name}"`); process.exit(1); }
  const fails = (String(r.stdout || '').match(/^FAIL .*/gm) || []);
  if (r.status === 0) { survived++; console.log(`FAIL mutation survived: ${m.name} (${m.check} still green)`); }
  else console.log(`PASS killed: ${m.name} -> ${m.check} red (${fails.length} FAIL; first: ${(fails[0] || String(r.stderr || '').split('\n').find((l) => /Error/.test(l)) || `exit ${r.status}`).slice(0, 110)})`);
}
console.log(`\nmutate-desk-p4: ${MUTANTS.length - survived}/${MUTANTS.length} killed`);
process.exit(survived ? 1 : 0);
