// When a background job may run (T-31 alpha.16, the nightly memory tidy-up). A job runs once per local night, from its start hour; if the
// app was not running then, at the first idle moment after, until the next start hour. No wake, no keep-awake: a tick every 5 minutes on an
// unref'd timer, so the job never keeps the host alive.
//
// due() is pure: the caller passes the job's own state (switch, last slot, failures) and the host's facts (Memory on, last chat, agent run,
// anything new). claim() makes one slot run once even when two processes share a data dir: the claim is a file created with the `wx` flag.
// Claim files are never removed here (one empty file per job per night).
import fs from 'node:fs';
import path from 'node:path';

export const IDLE_MS = 10 * 60 * 1000; // no chat turn in the last 10 minutes
export const MAX_FAILURES = 3;         // failures in a row before the job pauses itself; "run now" clears it
const TICK_MS = 5 * 60 * 1000;

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The night `now` belongs to, as the local date of its start hour: 02:59 on the 29th is still the night of the 28th. */
export function slotOf(now, startHour) {
  const d = new Date(now);
  if (d.getHours() < startHour) d.setDate(d.getDate() - 1);
  return ymd(d);
}

/**
 * @param {{ startHour: number }} job
 * @param {number} now epoch ms
 * @param {{ enabled: boolean, lastSlot: string|null, failures: number }} state the job's own
 * @param {{ memoryOn: boolean, lastTalkAt: number|null, agentActive: boolean, hasWork: boolean }} env the host's
 * @returns {{ run: boolean, why: string, slot: string }}
 */
export function due(job, now, state, env) {
  const slot = slotOf(now, job.startHour);
  const no = (why) => ({ run: false, why, slot });
  if (!state.enabled) return no('off');
  if (!env.memoryOn) return no('memory_off');
  if (state.failures >= MAX_FAILURES) return no('paused');
  if (state.lastSlot === slot) return no('done');
  if (env.agentActive || (typeof env.lastTalkAt === 'number' && now - env.lastTalkAt < IDLE_MS)) return no('busy');
  if (env.hasWork === false) return no('nothing_new');
  return { run: true, why: 'due', slot };
}

/** true for the one caller that creates <dataDir>/jobs/<job>-<slot>.claim; false when it exists already. */
export function claim(dataDir, job, slot) {
  const dir = path.join(dataDir, 'jobs');
  fs.mkdirSync(dir, { recursive: true });
  try {
    fs.closeSync(fs.openSync(path.join(dir, `${job}-${slot}.claim`), 'wx', 0o600));
    return true;
  } catch (e) {
    if (e && e.code === 'EEXIST') return false;
    throw e;
  }
}

/**
 * @param {{ dataDir: string, jobs: Array<{ name: string, startHour: number, state: () => object, env: () => object, run: (o: { slot: string }) => Promise<unknown> }>,
 *           now?: () => number, log?: (m: string) => void }} o
 *   A job's run records its own result in its state (last slot, failures); a throw is logged and the slot stays claimed.
 */
export function createQuietJobs({ dataDir, jobs, now = Date.now, log = () => {} }) {
  let timer = null;
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      for (const job of jobs) {
        try {
          const d = due(job, now(), job.state(), job.env());
          if (!d.run || !claim(dataDir, job.name, d.slot)) continue;
          await job.run({ slot: d.slot });
        } catch (e) {
          log(`[jobs] ${job.name}: ${String((e && e.message) || e).slice(0, 160)}`);
        }
      }
    } finally { busy = false; }
  }
  function start(everyMs = TICK_MS) {
    stop();
    timer = setInterval(() => { tick(); }, everyMs);
    timer.unref();
    return timer;
  }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }
  return { tick, start, stop };
}
