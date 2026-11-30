// check:quiet-jobs (T-31 alpha.16 L1). Plain Node 24, no window, no network.
// tauri/sidecar/quiet-jobs.mjs: when a background job may run. due(job, now, state, env) is pure: once per local night from the job's start
// hour, caught up at the first idle moment until the next start hour; never while a chat is under 10 minutes old or an agent run is active;
// never with the job switched off, Memory off, after 3 failures in a row, or with nothing new. claim(dataDir, job, slot) makes one slot
// run once even with two processes on one data dir. createQuietJobs().tick() runs a due job once per slot.
//   node scripts/check-quiet-jobs.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, name, detail = '') => { if (c) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${detail}`); } };
const MOD = path.join(ROOT, 'tauri', 'sidecar', 'quiet-jobs.mjs');
let mod = {};
try { mod = await import(pathToFileURL(MOD)); } catch (e) { fail++; console.log(`FAIL import tauri/sidecar/quiet-jobs.mjs: ${(e && e.message) || e}`); }
const { due, claim, slotOf, createQuietJobs, IDLE_MS, MAX_FAILURES } = mod;

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zumi-jobs-check-'));
const at = (s) => new Date(s).getTime(); // local time, like the person's clock
const MIN = 60000;
const job = { name: 'tidy', startHour: 3 };
const st = (o = {}) => ({ enabled: true, lastSlot: '2026-11-28', failures: 0, ...o });
const env = (o = {}) => ({ memoryOn: true, lastTalkAt: null, agentActive: false, hasWork: true, ...o });
const D = (now, s, e) => (typeof due === 'function' ? due(job, now, s, e) : { run: 'no due()' });

try {
  ok(typeof due === 'function' && typeof claim === 'function' && typeof slotOf === 'function' && typeof createQuietJobs === 'function', 'quiet-jobs.mjs exports due, claim, slotOf, createQuietJobs');
  ok(IDLE_MS === 10 * MIN && MAX_FAILURES === 3, 'idle rule 10 minutes, self-stop after 3 failures');
  ok(typeof slotOf === 'function' && slotOf(at('2026-11-29T02:59:00'), 3) === '2026-11-28' && slotOf(at('2026-11-29T03:00:00'), 3) === '2026-11-29', 'slotOf: the night starting at 03:00 is that date; 02:59 still belongs to the previous night');

  // ---------- must not run ----------
  const no = [
    ['at 02:59 (the previous night already ran)', at('2026-11-29T02:59:00'), st(), env()],
    ['while a chat is 2 minutes old', at('2026-11-29T03:10:00'), st(), env({ lastTalkAt: at('2026-11-29T03:08:00') })],
    ['while an agent run is active', at('2026-11-29T03:10:00'), st(), env({ agentActive: true })],
    ['twice in one night', at('2026-11-29T05:00:00'), st({ lastSlot: '2026-11-29' }), env()],
    ['twice in one night (after midnight, before 03:00)', at('2026-11-30T01:00:00'), st({ lastSlot: '2026-11-29' }), env()],
    ['with the switch off', at('2026-11-29T03:10:00'), st({ enabled: false }), env()],
    ['with Memory off', at('2026-11-29T03:10:00'), st(), env({ memoryOn: false })],
    ['after 3 failures in a row', at('2026-11-29T03:10:00'), st({ failures: 3 }), env()],
    ['with nothing new since the last run', at('2026-11-29T03:10:00'), st(), env({ hasWork: false })],
  ];
  for (const [name, now, s, e] of no) { const d = D(now, s, e); ok(d.run === false && typeof d.why === 'string' && d.why.length > 0, `does not run ${name}`, JSON.stringify(d)); }
  const why = (now, s, e) => D(now, s, e).why;
  ok(why(at('2026-11-29T03:10:00'), st({ enabled: false }), env()) === 'off' && why(at('2026-11-29T03:10:00'), st(), env({ memoryOn: false })) === 'memory_off'
    && why(at('2026-11-29T03:10:00'), st({ failures: 3 }), env()) === 'paused' && why(at('2026-11-29T03:10:00'), st(), env({ agentActive: true })) === 'busy'
    && why(at('2026-11-29T03:10:00'), st(), env({ hasWork: false })) === 'nothing_new' && why(at('2026-11-29T05:00:00'), st({ lastSlot: '2026-11-29' }), env()) === 'done', 'the reasons: off, memory_off, paused, busy, nothing_new, done');

  // ---------- must run ----------
  const yes = [
    ['at 03:00 idle', at('2026-11-29T03:00:00'), st(), env()],
    ['at a 14:00 start with no run that day', at('2026-11-29T14:00:00'), st(), env()],
    ['at 03:00 with the last chat 10 minutes ago', at('2026-11-29T03:00:00'), st(), env({ lastTalkAt: at('2026-11-29T02:50:00') })],
    ['on a first start ever (no slot yet)', at('2026-11-29T09:00:00'), st({ lastSlot: null }), env()],
    ['after 2 failures', at('2026-11-29T03:00:00'), st({ failures: 2 }), env()],
  ];
  for (const [name, now, s, e] of yes) { const d = D(now, s, e); ok(d.run === true && d.slot === '2026-11-29', `runs ${name}`, JSON.stringify(d)); }

  // ---------- claim: one slot, one run ----------
  {
    const dir = path.join(tmpRoot, 'claims'); fs.mkdirSync(dir);
    ok(typeof claim === 'function' && claim(dir, 'tidy', '2026-11-29') === true && claim(dir, 'tidy', '2026-11-29') === false && claim(dir, 'tidy', '2026-11-30') === true, 'claim: the first claim of a slot wins, a second loses, the next slot is free');
    ok(fs.existsSync(path.join(dir, 'jobs', 'tidy-2026-11-29.claim')), 'claim: the file is <data>/jobs/<job>-<slot>.claim');
    // Two processes racing on one data dir, released together: exactly one wins, five rounds.
    const results = [];
    for (let round = 0; round < 5; round++) {
      const go = path.join(dir, `go-${round}`);
      // Each child prints "ready" once loaded, then spins until the go file exists; both are released by one write.
      const child = () => {
        let ready;
        const isReady = new Promise((r) => { ready = r; });
        const done = new Promise((resolve) => {
          const code = `import { claim } from ${JSON.stringify(pathToFileURL(MOD).href)}; import fs from 'node:fs';
            process.stdout.write('ready\\n'); while (!fs.existsSync(${JSON.stringify(go)})) {} process.stdout.write(String(claim(${JSON.stringify(dir)}, 'race', 'slot-${round}')));`;
          const c = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
          let out = '';
          c.stdout.on('data', (d) => { out += d; if (out.includes('ready\n')) ready(); });
          c.stderr.on('data', (d) => { out += d; });
          c.on('close', () => { ready(); resolve(out.replace('ready\n', '').trim()); });
        });
        return { isReady, done };
      };
      const pair = [child(), child()];
      await Promise.all(pair.map((p) => p.isReady));
      fs.writeFileSync(go, '');
      results.push((await Promise.all(pair.map((p) => p.done))).sort().join(','));
    }
    ok(results.every((r) => r === 'false,true'), 'two racing processes on one data dir: one run per slot (5 rounds)', results.join(' | '));
  }

  // ---------- the tick ----------
  {
    const dataDir = path.join(tmpRoot, 'tick'); fs.mkdirSync(dataDir);
    let now = at('2026-11-29T03:05:00');
    const state = st();
    let runs = 0;
    const j = { name: 'tidy', startHour: 3, state: () => state, env: () => env(), run: async ({ slot }) => { runs++; state.lastSlot = slot; } };
    const q = typeof createQuietJobs === 'function' ? createQuietJobs({ dataDir, jobs: [j], now: () => now }) : null;
    if (q) { await q.tick(); await q.tick(); }
    ok(runs === 1 && state.lastSlot === '2026-11-29', 'tick: a due job runs once in its slot', `runs=${runs}`);
    now = at('2026-11-30T03:00:00');
    state.lastSlot = '2026-11-29';
    const other = typeof createQuietJobs === 'function' ? createQuietJobs({ dataDir, jobs: [{ ...j, state: () => ({ ...state }), run: async () => { runs++; } }], now: () => now }) : null; // its run does not tell this host's state: only the claim stops a second run
    if (other) await other.tick();
    if (q) await q.tick();
    ok(runs === 2, 'tick: two hosts on one data dir run the next slot once', `runs=${runs}`);
    let thrown = 0;
    const bad = { name: 'bad', startHour: 3, state: () => st({ lastSlot: null }), env: () => env(), run: async () => { thrown++; throw new Error('boom'); } };
    const q2 = typeof createQuietJobs === 'function' ? createQuietJobs({ dataDir, jobs: [bad], now: () => now, log: () => {} }) : null;
    let tickOk = true;
    if (q2) { try { await q2.tick(); } catch { tickOk = false; } }
    ok(q2 && tickOk && thrown === 1, 'tick: a job that throws does not break the tick');
    const q3 = typeof createQuietJobs === 'function' ? createQuietJobs({ dataDir, jobs: [j], now: () => now }) : null;
    const timer = q3 ? q3.start(5 * MIN) : null;
    ok(timer && typeof timer.hasRef === 'function' && timer.hasRef() === false, 'start(): the 5-minute timer is unref\'d (it never keeps the host alive)');
    if (q3) q3.stop();
  }
} catch (e) {
  fail++; console.log(`FAIL unexpected: ${(e && e.stack) || e}`);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
