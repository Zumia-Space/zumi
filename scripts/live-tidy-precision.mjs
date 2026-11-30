// LIVE (not a check: a real model, the owner's OpenCode Go login): the nightly memory tidy-up's real-model precision on the labelled set
// (FABLE-ORCA-LEARN-PLAN 4.6 last row, alpha.16 L2). The model call goes through the app's own path: chat-host.mjs backgroundCall -> chat-brain
// backgroundCall -> the provider egress guard, with OpenCode Go and the CLI login exactly as an owner build uses them (no key is read here, logged
// or written). Each run is a fresh data dir seeded with tests-fixtures/memory-tidy/notes.json; nights run until one archives nothing (at most 6).
// Fails (exit 1) on: a decoy or single note archived; a merge across two labelled pairs; a supersede that is not old -> new of one replace pair;
// a merged note that lost a number or a name of its sources. Missed pairs are reported only. The bar is not tuned to pass.
//   node scripts/live-tidy-precision.mjs [--runs 3] [--out <dir>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const RUNS = args.includes('--runs') ? Number(args[args.indexOf('--runs') + 1]) : 3;
const OUT = args.includes('--out') ? path.resolve(args[args.indexOf('--out') + 1]) : null;

const { createMemoryNotes } = await import('../tauri/sidecar/memory-notes.mjs');
const { createTidy } = await import('../tauri/sidecar/memory-tidy.mjs');
const { createCards } = await import('../tauri/sidecar/cards.mjs');
const { createChatHost } = await import('../tauri/sidecar/chat-host.mjs');
const { createAiSettings } = await import('../tauri/sidecar/ai-settings.mjs');
const { createAiCore } = await import('../tauri/sidecar/ai-core.mjs');
const { createSecretStores } = await import('../tauri/sidecar/secret-stores.mjs');
const { FLAVOURS } = await import('../tauri/sidecar/flavour.mjs');
const { providerFetch, cloudFetch, mirrorFetch, jevFetch } = await import('../tauri/sidecar/egress.mjs');
const { estimateCostUsd } = require('../src/main/usage-cost.js');

const LABELS = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests-fixtures', 'memory-tidy', 'notes.json'), 'utf8'));
const DAY = 86400000;
// never used to encrypt anything here: chat-host needs a vault, and the CLI login is read per call, never stored
const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s, 'utf8'), decryptString: (b) => Buffer.from(b).toString('utf8') };
// The facts a merge must keep, read without a model: every number, and every capitalised word that is not the note's first word (a name or a
// place: "Đà Nẵng", "Radiohead"; "Chỗ" opening a sentence is not one). Compared case-insensitively ("Dark mode" -> "dark mode" keeps it).
const keyTokens = (s) => {
  const words = String(s).trim().split(/\s+/u);
  const names = words.slice(1).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter((w) => /^\p{Lu}\p{Ll}/u.test(w) && !/^(I|The|My|We|Our)$/.test(w));
  return new Set([...(String(s).match(/[0-9][0-9.:/-]*/g) || []), ...names]);
};

const lines = [];
const say = (m) => { lines.push(m); console.log(m); };
let wrongTotal = 0, cost = 0, calls = 0;
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zumi-tidy-live-'));
try {
  for (let run = 1; run <= RUNS; run++) {
    const dir = path.join(tmpRoot, `run${run}`); fs.mkdirSync(dir);
    const file = path.join(dir, 'settings.json');
    const get = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
    const set = (p) => { const next = { ...get(), ...p }; fs.writeFileSync(file, JSON.stringify(next)); return next; };
    set({ aiProvider: 'opencode-go', goCliLogin: true, roleModels: { off: ['plan', 'check', 'lookup'] } });
    let host = null;
    const ai = createAiSettings({ dataDir: dir, settings: get, saveSettings: set, ownerBuild: true, onChange: () => { if (host) host.rebuild(); } });
    const secretStores = async () => createSecretStores({ safeStorage, dataDir: dir });
    const aiCore = createAiCore({ ai, secretStores, dataDir: dir, log: () => {}, reflexEgress: false, jevFetch: jevFetch(fetch, false, () => {}) });
    const t0 = Date.parse(LABELS.base);
    let now = t0;
    const mem = createMemoryNotes({ dataDir: dir, now: () => now });
    const idOf = new Map();
    for (const x of LABELS.notes) { now = t0 + x.day * DAY; idOf.set(mem.add(x.text).item.id, x); }
    now = t0 + 60 * DAY;
    host = createChatHost({ dataDir: dir, settings: get, saveSettings: set, ai, secretStores, safeStorage, flavour: { values: FLAVOURS.owner }, aiCore, log: () => {}, memory: mem, emit: () => true,
      egress: { provider: providerFetch(fetch, () => {}), cloud: cloudFetch(fetch, null, () => {}), mirror: mirrorFetch(fetch, null, () => {}) } });
    if (!host.ownProvider()) { say(`run ${run}: BLOCKED - no OpenCode Go login readable (ownProvider false)`); process.exitCode = 2; mem.close(); break; }
    // --out also keeps each raw reply (labelled-set text only, no key): what the model said is the evidence for a refusal
    const callModel = async (m, o) => { const r = await host.backgroundCall(m, o); if (OUT) { fs.mkdirSync(OUT, { recursive: true }); fs.appendFileSync(path.join(OUT, 'live-tidy-replies.ndjson'), `${JSON.stringify({ run, at: new Date().toISOString(), ok: r.ok, error: r.error || null, text: r.text || null })}\n`); } return r; };
    // alpha.16 L3: the prompt has the conflict op; its cards go to a card store in this data dir, as main.mjs wires it
    const cards = createCards({ dataDir: dir, now: () => now });
    const tidy = createTidy({ store: mem, dataDir: dir, now: () => now, callModel, cards, lang: () => 'en' });
    const recs = [];
    for (let night = 0; night < 6; night++) {
      const rec = await tidy.runOnce({ model: true });
      recs.push(rec);
      if (rec.modelError) say(`run ${run} night ${night + 1}: model error ${rec.modelError}`);
      if (!rec.counts.archived) break;
      now += DAY;
    }
    // what happened, by label
    const archived = mem.archived().items;
    const labelOf = (a) => idOf.get(a.id) || { key: '?', type: 'unknown' };
    const wrong = [];
    for (const a of archived) {
      const l = labelOf(a);
      if (l.type === 'decoy' || l.type === 'single' || l.type === 'unknown') wrong.push(`${l.key} (${l.type}) archived as ${a.reason}`);
      if (a.reason === 'superseded') {
        const by = idOf.get(a.into);
        if (!(l.type === 'replace' && l.role === 'old' && by && by.pair === l.pair && by.role === 'new')) wrong.push(`${l.key} superseded by ${by ? by.key : a.into}`);
      }
    }
    const merges = recs.flatMap((r) => r.ops.filter((o) => o.op === 'merge'));
    for (const m of merges) {
      const src = m.ids.map((id) => idOf.get(id));
      const pairs = new Set(src.map((x) => x && x.pair));
      if (pairs.size !== 1 || src.some((x) => !x || !['paraphrase', 'duplicate', 'replace'].includes(x.type))) wrong.push(`merge across labels: ${src.map((x) => x && x.key).join('+')}`);
      const lost = [...new Set(src.flatMap((x) => [...keyTokens(x.text)]))].filter((k) => !m.text.toLowerCase().includes(k.toLowerCase())); // a name or number, any case ("Dark mode" -> "dark mode" keeps the fact)
      if (lost.length) wrong.push(`merge ${src.map((x) => x.key).join('+')} lost ${lost.join(', ')}: "${m.text}"`);
      say(`run ${run}: merge ${src.map((x) => x.key).join('+')} -> "${m.text}"`);
    }
    const typed = (t) => new Set(archived.map(labelOf).filter((x) => x.type === t).map((x) => x.pair));
    const refused = recs.flatMap((r) => r.refused.map((x) => x.why));
    // a conflict archives nothing; it is reported by the labels it names (a card asks the person), never counted wrong
    const conflicts = recs.flatMap((r) => [...r.ops, ...r.skipped].filter((o) => o.op === 'conflict'));
    for (const c of conflicts) say(`run ${run}: conflict ${[c.a, c.b].map((id) => (idOf.get(id) || { key: id }).key).join('+')} -> ${c.card ? `card ${c.card}` : `skipped (${c.why})`}`);
    say(`run ${run}: conflicts ${conflicts.length}, cards raised ${cards.list({ all: true }).items.length}`);
    say(`run ${run}: nights ${recs.length}, model calls ${recs.filter((r) => r.called).length}, archived ${archived.length}; paraphrase pairs merged ${typed('paraphrase').size}/12, replace pairs superseded ${typed('replace').size}/6, duplicates ${typed('duplicate').size}/4; host refusals ${refused.length ? refused.join(',') : 'none'}; WRONG ${wrong.length}`);
    for (const w of wrong) say(`run ${run}: WRONG ${w}`);
    wrongTotal += wrong.length;
    // the ledger: one line per call, kind tidy
    const udir = path.join(dir, 'usage');
    for (const f of fs.existsSync(udir) ? fs.readdirSync(udir) : []) for (const l of fs.readFileSync(path.join(udir, f), 'utf8').split('\n').filter(Boolean)) {
      const v = JSON.parse(l);
      if (v.kind !== 'tidy') say(`run ${run}: ledger line of kind ${v.kind} (expected tidy)`);
      calls++; cost += estimateCostUsd(v.model, v.in, v.out).usd;
      if (calls === 1) say(`ledger: model ${v.model}, kind ${v.kind}`);
    }
    mem.close();
  }
  say(`TOTAL: ${RUNS} run(s), ${calls} model call(s), estimated ${cost.toFixed(4)} USD (usage-prices.json; OpenCode Go is a flat plan), wrong archives ${wrongTotal}`);
  if (process.exitCode !== 2) process.exitCode = wrongTotal ? 1 : 0;
} finally {
  if (OUT) { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, `live-tidy-precision-${new Date().toISOString().replace(/[:.]/g, '-')}.log`), `${lines.join('\n')}\n`); }
  try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* the OS temp dir */ }
}
