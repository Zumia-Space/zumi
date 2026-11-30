// Agent core (T-31 alpha.12, PLAN-ZUMI-WATCH v2 F alpha.12 rows): the one place both hosts (Electron main.js and the
// Tauri sidecar main.mjs) build the soul store, the rhythm core, the said.jsonl ring buffer and the board watcher, and
// the RPC handlers the renderer calls. Each host only supplies its own seams (settings I/O, idle seconds, the speech
// scheduler, the board RELAY channel); every decision stays in the modules below, so the two hosts cannot drift.
//
//   soul-prefs.js   soul.get / soul.save / soul.undo, and getSoul() for createChatBrain (read every turn)
//   rhythm.mjs      rhythm.get / rhythm.pause / rhythm.reset; `active` sampled once a minute from system idle;
//                   chat / mute / nudge / owner-board events from the hooks below; checkinHours() for the scheduler
//   said-log.mjs    <dataDir>/said.jsonl, written from the scheduler ack (onSaid)
//   watch-host.mjs  onBoardState(state) on every HUD poll; watchFeed() for 'hud:feed'; watch.setLevel
//   desk-host.mjs   T-31-DESK, owner build only: onBoardState(state) -> the front desk's replies and new asks as `desk` lines
//   hud-feed.mjs    statusLines(state, said) on every poll: a park/stuck line once per transition (J-05 hoi-thu-bao, SPEC-rev2 4.2)
//
// Files it owns: <dataDir>/rhythm/*, <dataDir>/said.jsonl, <dataDir>/soul-history.json, <dataDir>/watch-state.json,
// <dataDir>/desk-state.json (owner build), <dataDir>/status-said.json (the status transitions already said).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createRhythm } from './rhythm.mjs';
import { createSaidLog } from './said-log.mjs';
import { createWatchHost, watchLevelOf, WATCH_LEVELS } from './watch-host.mjs';
import { ownerSignals } from './watch-rules.mjs';
import { LEVELS, talkPrefs } from './speech-scheduler.mjs';
import { createDeskHost, readClientTasks } from './desk-host.mjs';
import { isClientItem, CLIENT_FIXED_LINE } from './desk-feed.mjs';
import { loadRedactNames } from './board-redact.mjs';
import { statusLines } from './hud-feed.mjs';

const require = createRequire(import.meta.url);
const { createSoulStore } = require('./soul-prefs.js');
const { ownerValue } = require('./owner-values.js');

const ACTIVE_SAMPLE_MS = 60_000;   // how often system idle is sampled into the rhythm's 5-min `active` buckets
const ACTIVE_IDLE_SEC = 60;        // idle under 60 s = the owner is at the PC (plan v2 A.2)
// Proactive line kinds that count as a nudge for the rhythm's reacted/ignored rate (an `event` is a reply to a poke/pat).
const NUDGE_KINDS = new Set(['ask', 'desk', 'step', 'progress', 'morning', 'welcome', 'checkin', 'idle', 'watch']);

/**
 * @param {object} o
 * @param {string} o.dataDir
 * @param {() => object} o.settings
 * @param {(patch: object) => object} o.saveSettings
 * @param {() => number} [o.idleSeconds]  system idle seconds (powerMonitor / __host.idle)
 * @param {(kind: string, payload: object) => object} [o.say]  the speech scheduler's enqueue (bound lazily by the host)
 * @param {(op: string, body: object) => Promise<{status:number}>} [o.relay]  the board RELAY channel (liveBoard.relay)
 * @param {boolean} [o.ownerBuild]  the build's default address words (soul-prefs.js createSoulStore); also turns the desk on
 * @param {() => object|null} [o.deskClients]  T-31-DESK: the client-task list; default reads the owner value `clientTasksFile`
 *   (an owner path, never in source) on every read, so a CoS edit applies at once; unreadable = every item is a client item
 * @param {() => object|null} [o.boardStatus]  T-31-DESK P4: liveBoard.status(), the desk's writes are refused before any network call unless live
 * @param {(o: object) => Promise<{ok:boolean, state?:object}>} [o.deskRead]  T-31-DESK P4: the board reader's getState (a forced read after a write)
 * @param {(e: {count:number}) => void} [o.onDeskChange]  T-31-DESK P4: the bubbles or the board-lost line changed (the host emits desk:change)
 * @param {() => number} [o.now]
 * @param {(m: string) => void} [o.log]
 */
export function createAgentCore({ dataDir, settings, saveSettings, idleSeconds = () => null, say = () => ({ action: 'drop' }), relay = null, now = Date.now, log = () => {}, ownerBuild = false, deskClients = null, boardStatus = () => null, deskRead = null, onDeskChange = () => {} }) {
  const soul = createSoulStore({ settings, saveSettings, dataDir, now, ownerBuild });
  const rhythm = createRhythm({
    dataDir, now, log: (m) => log(`[rhythm] ${m}`),
    levelCap: () => (LEVELS[talkPrefs(settings(), now()).talkLevel] || LEVELS.off).cap,
  });
  const said = createSaidLog({ dataDir });
  const memoFile = path.join(dataDir, 'watch-state.json');
  const watch = createWatchHost({
    // The watcher's one board write, with the op fixed HERE: it receives no function that can name another op.
    relay: typeof relay === 'function' ? (body) => relay('inbox.submit', body) : null,
    say: (kind, payload) => say(kind, payload), rhythm: () => rhythm.get(), settings, now,
    memo: {
      load: () => { try { return JSON.parse(fs.readFileSync(memoFile, 'utf8')); } catch { return null; } },
      save: (m) => { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(`${memoFile}.tmp`, JSON.stringify(m)); fs.renameSync(`${memoFile}.tmp`, memoFile); },
    },
    log: (m) => log(`[watch] ${m}`),
  });
  // T-31-DESK: owner build only. The redact list is the same file the chat digest reads (<dataDir>/redact-names.json).
  const clientTasksFile = ownerBuild ? ownerValue('clientTasksFile', null) : null;
  const clientsNow = typeof deskClients === 'function' ? deskClients : () => readClientTasks(clientTasksFile);
  const redactNow = () => loadRedactNames(path.join(dataDir, 'redact-names.json'));
  const desk = ownerBuild ? createDeskHost({
    dataDir,
    say: (kind, payload) => say(kind, payload),
    clients: clientsNow,
    names: redactNow,
    // The desk's two board writes, each with its op fixed HERE (rule 1): ask.answer for a card's tap, feedback.add for "Hỏi lại".
    relay: typeof relay === 'function' ? {
      answer: (op, body) => (op === 'ask.answer' ? relay('ask.answer', body) : Promise.resolve({ status: 403, text: '{"error":"forbidden_op"}' })),
      askback: (body) => relay('feedback.add', body),
    } : null,
    boardStatus,
    readNow: typeof deskRead === 'function' ? () => deskRead({ maxAgeMs: 0 }) : null,
    onChange: onDeskChange,
    log: (m) => log(`[desk] ${m}`),
  }) : null;
  let boardSnap = null;
  let timer = null;

  // ---- status lines (SPEC-rev2 4.2): <dataDir>/status-said.json {v:1, keys}. No file = the first poll is a baseline (nothing is new).
  // A key is added on the scheduler's ack (onLineDone) and the list is pruned to the transitions open now, so it stays small.
  const statusFile = path.join(dataDir, 'status-said.json');
  const statusRead = () => { try { const j = JSON.parse(fs.readFileSync(statusFile, 'utf8')); return j && Array.isArray(j.keys) ? j.keys.filter((k) => typeof k === 'string') : []; } catch (e) { return e && e.code === 'ENOENT' ? null : []; } };
  let statusSaid = statusRead(); // null until the baseline is written
  const statusWrite = () => { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(`${statusFile}.tmp`, JSON.stringify({ v: 1, keys: statusSaid })); fs.renameSync(`${statusFile}.tmp`, statusFile); };
  function statusPoll(state) {
    const { keys, lines } = statusLines(state, statusSaid);
    if (statusSaid == null) { statusSaid = keys; statusWrite(); return; }
    const kept = statusSaid.filter((k) => keys.includes(k));
    if (kept.length !== statusSaid.length) { statusSaid = kept; statusWrite(); }
    for (const l of lines) {
      // GATE-OPUS-P5 item 4 (contract 4.1 C1): a client task's line is the fixed line, never its title, step or condition.
      const fixed = clientLine ? clientLine({ taskIds: [l.taskId], primary: l.taskId, title: l.title }) : null;
      if (fixed) say('desk', { key: `status:${l.key}`, title: '', text: fixed, say: fixed, statusKey: l.key, task_id: l.taskId, at: l.since });
      else say('step', { outcome: l.cls === 'park' ? 'parked' : 'stuck', title: l.title, step: l.step, until: l.until, statusKey: l.key, task_id: l.taskId, at: l.since });
    }
  }

  const safe = (name, fn) => { try { return fn(); } catch (e) { log(`[agent-core] ${name} failed: ${(e && e.message) || e}`); return null; } };

  function sample() {
    const idle = safe('idleSeconds', idleSeconds);
    if (typeof idle === 'number' && Number.isFinite(idle) && idle < ACTIVE_IDLE_SEC) safe('record active', () => rhythm.record('active'));
    safe('rhythm tick', () => rhythm.tick());
  }

  const rhythmView = () => ({ ...rhythm.get(), watchLevel: watchLevelOf(settings()) });

  const handlers = {
    'soul.get': () => soul.get(),
    // `onboarding: true` (the first-run cards): after a good save she says one line in the new name, so the change is heard.
    'soul.save': (input) => {
      const p = input && typeof input === 'object' ? input : {};
      const { onboarding, ...patch } = p;
      const r = soul.save(patch);
      if (r.ok && onboarding === true) safe('soul line', () => say('event', { event: 'soul', name: r.soul.name }));
      return r;
    },
    'soul.undo': () => soul.undo(),
    'rhythm.get': () => rhythmView(),
    'rhythm.pause': (on) => { rhythm.pause(on === true); return rhythmView(); },
    'rhythm.reset': () => { rhythm.reset(); return rhythmView(); },
    'watch.setLevel': (lv) => {
      if (!WATCH_LEVELS.includes(lv)) return rhythmView();
      saveSettings({ watchLevel: lv });
      return rhythmView();
    },
  };

  /** GATE-OPUS-P5 item 4 (contract 4.1 C1), owner build: a HUD reaction on a client task -> the fixed line to speak instead of its
   *  template line, else null. Same rule as the desk (code, prefix, or a listed / redact name in the title); no readable list = client. */
  const clientLine = ownerBuild ? (r) => {
    const list = clientsNow();
    const ids = [...(Array.isArray(r && r.taskIds) ? r.taskIds : []), r && r.primary].filter(Boolean);
    const hit = (ids.length ? ids : ['']).some((id) => isClientItem({ task_id: String(id), task_title: String((r && r.title) || '') }, { clients: list, names: redactNow() || [] }));
    return hit ? (list?.fixedLine || CLIENT_FIXED_LINE) : null;
  } : null;

  return {
    handlers,
    clientLine,
    getSoul: () => soul.current(),
    address: () => soul.current(),
    checkinHours: () => rhythm.get().checkinHours,
    /** speech-scheduler onSaid: said.jsonl + the rhythm's nudge.said. */
    onSaid: (s) => {
      safe('said.jsonl', () => said.append({ t: s.t, kind: s.kind, text: s.text }));
      if (NUDGE_KINDS.has(s.kind)) safe('nudge.said', () => rhythm.record('nudge.said', { key: `${s.kind}:${s.key || ''}`, kind: s.kind }));
    },
    /** speech-scheduler onDone: a status line was delivered (spoken or shown), so its transition is never said again. */
    onLineDone: (d) => safe('status-said.json', () => {
      if (!d || typeof d.statusKey !== 'string' || !Array.isArray(statusSaid) || statusSaid.includes(d.statusKey)) return;
      statusSaid = [...statusSaid, d.statusKey];
      statusWrite();
    }),
    onChat: () => safe('chat', () => rhythm.record('chat')),
    onMute: (untilMs) => safe('mute', () => rhythm.record('mute', { untilMs })),
    /** hud-host onState: rhythm owner signals, the front desk (owner build), then the watcher rule pass. */
    onBoardState: async (state) => {
      safe('status lines', () => statusPoll(state));
      if (desk) safe('desk', () => desk.onState(state));
      const sig = safe('ownerSignals', () => ownerSignals(boardSnap, state));
      if (sig) {
        boardSnap = sig.snapshot;
        for (const a of sig.answered) safe('ask.answered', () => rhythm.record('ask.answered', a));
        for (const w of sig.writes) safe('board.write', () => rhythm.record('board.write', w));
      }
      try { return await watch.onState(state); } catch (e) { log(`[watch] onState failed: ${(e && e.message) || e}`); return null; }
    },
    watchFeed: () => watch.feed(),
    /** T-31-DESK P4 (owner build; null otherwise): the desk host (list / askback / boardLost) and its card store hook. */
    desk,
    attachCards: (store) => { if (desk) safe('desk cards', () => desk.attachCards(store)); },
    onBoardStatus: (ok, reason) => { if (desk) safe('desk board status', () => desk.boardLost(ok, reason)); },
    watchCount: () => watch.count(),
    start: () => { if (timer) return; timer = setInterval(sample, ACTIVE_SAMPLE_MS); if (typeof timer.unref === 'function') timer.unref(); sample(); },
    dispose: () => { if (timer) clearInterval(timer); timer = null; },
    _test: { rhythm, watch, said, soul, sample, desk },
  };
}
