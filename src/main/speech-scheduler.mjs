// Speech scheduler (T-31 talk-mode, 19-10): "how much Zumi talks" (PLAN.md sections 1-2). One deep module that owns the
// talk prefs, the level/class matrix, the gap + daily cap, quiet hours, away/typing/window do-not-disturb gates, the P1
// hold queue and the away/morning/idle/check-in clocks. Pure: no Electron, clock and signals injected, in the same
// style as hud-feed.mjs, so scripts/check-talk-mode.mjs drives every branch under plain Node.
//
// CQRS: the renderer only receives `emit({sayId, kind, text, show, voice, lang, mood})` (planned 'speech:say') and
// answers with ack(sayId, {spoken, reason}); main never speaks on its own. `lines` is injectable for tests, defaulting
// to the real pool renderer.
import { renderLine } from './speech-lines.mjs';
import { createRequire } from 'node:module';

const { speechSegments } = createRequire(import.meta.url)('./quick-speech.js');

export const TALK_LEVELS = ['off', 'quiet', 'normal', 'chatty'];
export const TALK_LANGS = ['en', 'vi'];

const MIN = 60_000;
const AWAY_SEC = 60;        // system idle that means "away" (same value as today's voice gate)
const TYPING_SEC = 2;       // input within 2 s = typing/working right now
const TYPING_RESUME_SEC = 3; // wait for a >= 3 s pause before speaking
const HOLD_MAX = 8;         // hold queue cap (plan section 2)
const GROUP_SPOKEN = 5;     // a group release speaks at most this many items, then "Còn N việc nữa trên màn hình" (anh 25-11)
const SEGMENT_MAX = 240;    // one spoken line at most; a longer text is split into whole-sentence lines (quick-speech.js speechSegments)
const REMINDER_RETRIES = 30; // T-31-MAUS A2: a reminder acked busy (a reply is speaking) is re-issued on the next ticks, this many times, then shown as a subtitle
const AWAY_WELCOME_MS = 15 * MIN;
const IDLE_LINE_MS = 20 * MIN;   // P6: no line for this long
const IDLE_BOARD_MS = 30 * MIN;  // P6: no board change for this long
// J-05 speech-frontdesk (anh 26-11): the app voices the front desk only. A front-desk line covers its task for this long: another line for
// the same task inside the window is shown, not spoken again, but never a GẤP line or a new ask (CoS ruling 26-11). One named constant.
export const FRONT_DESK_COVER_MS = 10 * MIN;
// On the away return, an item under this age is spoken whole; anything older is collapsed into ONE stale line.
export const STALE_MS = 5 * MIN;
// The away-return release speaks about a minute at most; the rest joins the stale count. 13 chars/s is the DIAG replay model.
export const RELEASE_MAX_SEC = 60;
const SPEECH_CHARS_PER_SEC = 13;
const RELEASE_MAX_CHARS = RELEASE_MAX_SEC * SPEECH_CHARS_PER_SEC;

/** One row per level (plan section 2): allowed kinds, the P2-P6 gap, the P1 gap and the daily cap. */
// 'desk' (T-31-DESK, CONTRACT-DESK 4): a front-desk reply or a new board ask, class P1 like ask: Quiet, Normal and Chatty.
export const LEVELS = {
  off: { classes: [], gapMs: Infinity, p1GapMs: Infinity, cap: 0 },
  quiet: { classes: ['ask', 'desk', 'step'], gapMs: 10 * MIN, p1GapMs: 2 * MIN, cap: 15 },
  // 'watch' (T-31 alpha.12): a read-only watcher finding, class P3 like progress (PLAN-ZUMI-WATCH v1 2.2): Normal + Chatty.
  normal: { classes: ['ask', 'desk', 'step', 'progress', 'morning', 'welcome', 'checkin', 'event', 'watch'], gapMs: 3 * MIN, p1GapMs: 60_000, cap: 60 },
  chatty: { classes: ['ask', 'desk', 'step', 'progress', 'morning', 'welcome', 'checkin', 'event', 'idle', 'watch'], gapMs: 60_000, p1GapMs: 60_000, cap: 150 },
};
// P1 kinds: a subtitle under mute, the cap and quiet hours; held (never dropped) while away, typing or inside the gap.
const P1_KINDS = new Set(['ask', 'desk']);
const isP1 = (kind) => P1_KINDS.has(kind);

// Fable review item 7: spoken 12:00/16:00 summaries, Normal + Chatty only, on by default. 24-hour window ids; the
// line pool spells each one out per language (the sanitiser strips the ':' from a literal 12:00).
// T-31 alpha.12: these are the default only. With a `checkinHours` getter (the rhythm core's rhythm.get().checkinHours,
// PLAN-ZUMI-WATCH v2 A.3) the windows are the learned hours; the getter returns the v1 [12, 16] while it is learning.
const CHECKIN_WINDOWS = ['12:00', '16:00'];
const hourWindow = (h) => `${String(h).padStart(2, '0')}:00`;
const CHECKIN_WINDOW_MIN = 60; // fire anywhere in the hour after the window, so a tick that lands late still says it

const DEFAULT_QUIET = Object.freeze({ on: true, start: '22:30', end: '07:30' });
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Defaults from PLAN.md section 1 (owner ruling: Normal + EN + quiet hours on). */
export const DEFAULT_TALK_PREFS = Object.freeze({
  talkLevel: 'normal',
  talkVoiceLang: 'en',
  talkQuietHours: DEFAULT_QUIET,
  talkAsksBreakQuiet: false,
  talkCheckins: true,
  talkMute: null,
  talkLastVersion: '',
});

const validQuiet = (q) => !!q && typeof q === 'object' && typeof q.on === 'boolean'
  && HHMM.test(q.start) && HHMM.test(q.end) && q.start !== q.end;

/** `talkMute` normalisation: null = not muted, {until:null} = until unmuted, {until:ms} = timed; an expired one is null. */
function normalizeMute(v, now) {
  if (v == null) return null;
  if (typeof v === 'object' && (v.until === null || (typeof v.until === 'number' && Number.isFinite(v.until)))) {
    if (v.until !== null && v.until <= now) return null;
    return { until: v.until };
  }
  return null;
}

/**
 * settings.json -> normalised talk prefs. Pure. Any unknown or invalid value becomes its default (plan section 1).
 * @param {object} settings flat settings.json
 * @param {number} now epoch ms, so an expired talkMute.until reads as null
 */
export function talkPrefs(settings, now = Date.now()) {
  const s = settings || {};
  return {
    talkLevel: TALK_LEVELS.includes(s.talkLevel) ? s.talkLevel : DEFAULT_TALK_PREFS.talkLevel,
    talkVoiceLang: TALK_LANGS.includes(s.talkVoiceLang) ? s.talkVoiceLang : DEFAULT_TALK_PREFS.talkVoiceLang,
    talkQuietHours: validQuiet(s.talkQuietHours) ? { on: s.talkQuietHours.on, start: s.talkQuietHours.start, end: s.talkQuietHours.end } : { ...DEFAULT_QUIET },
    talkAsksBreakQuiet: typeof s.talkAsksBreakQuiet === 'boolean' ? s.talkAsksBreakQuiet : DEFAULT_TALK_PREFS.talkAsksBreakQuiet,
    talkCheckins: typeof s.talkCheckins === 'boolean' ? s.talkCheckins : DEFAULT_TALK_PREFS.talkCheckins,
    talkMute: normalizeMute(s.talkMute, now),
    talkLastVersion: typeof s.talkLastVersion === 'string' ? s.talkLastVersion : DEFAULT_TALK_PREFS.talkLastVersion,
  };
}

/**
 * Apply a partial patch on top of `settings`, keeping the current value for any bad field (plan section 1). Pure:
 * returns the normalised prefs. `save(prefs)` (optional) is handed the result, so the caller can persist it.
 * @param {object} patch partial {talkLevel, talkVoiceLang, talkQuietHours, talkAsksBreakQuiet, talkCheckins, talkMute, talkLastVersion}
 * @param {{settings?: object, now?: number, save?: (prefs: object) => void}} [opts]
 */
export function setTalkPrefs(patch, { settings = {}, now = Date.now(), save = null } = {}) {
  const p = patch || {};
  const cur = talkPrefs(settings, now);
  const next = { ...cur };
  if (Object.prototype.hasOwnProperty.call(p, 'talkLevel') && TALK_LEVELS.includes(p.talkLevel)) next.talkLevel = p.talkLevel;
  if (Object.prototype.hasOwnProperty.call(p, 'talkVoiceLang') && TALK_LANGS.includes(p.talkVoiceLang)) next.talkVoiceLang = p.talkVoiceLang;
  if (Object.prototype.hasOwnProperty.call(p, 'talkQuietHours') && validQuiet(p.talkQuietHours)) {
    next.talkQuietHours = { on: p.talkQuietHours.on, start: p.talkQuietHours.start, end: p.talkQuietHours.end };
  }
  if (Object.prototype.hasOwnProperty.call(p, 'talkAsksBreakQuiet') && typeof p.talkAsksBreakQuiet === 'boolean') next.talkAsksBreakQuiet = p.talkAsksBreakQuiet;
  if (Object.prototype.hasOwnProperty.call(p, 'talkCheckins') && typeof p.talkCheckins === 'boolean') next.talkCheckins = p.talkCheckins;
  if (Object.prototype.hasOwnProperty.call(p, 'talkMute')) {
    const v = p.talkMute;
    const ok = v === null || (typeof v === 'object' && (v.until === null || (typeof v.until === 'number' && Number.isFinite(v.until))));
    if (ok) next.talkMute = normalizeMute(v, now);
  }
  if (Object.prototype.hasOwnProperty.call(p, 'talkLastVersion') && typeof p.talkLastVersion === 'string') next.talkLastVersion = p.talkLastVersion;
  if (typeof save === 'function') save(next);
  return next;
}

/**
 * One-time migration (plan section 1): if talkLevel is absent, fold the old HUD voice switch in.
 * `hudVoiceMuted: true` -> 'off', otherwise 'normal'. Returns the flat patch to save, or null when already migrated.
 * `hudVoiceMuted: undefined` is dropped by JSON.stringify, so saving the patch removes the old key.
 */
export function migrateTalkLevel(settings) {
  const s = settings || {};
  if (s.talkLevel !== undefined) return null;
  return { talkLevel: s.hudVoiceMuted === true ? 'off' : 'normal', hudVoiceMuted: undefined };
}

/**
 * The board adapter (plan section 2): one hud-host reaction -> the scheduler line it should become, or null.
 *   a waiting ask -> ask (not with the desk on: the desk line announces that ask once) | anything else -> null.
 * T-31-DESK (owner A1, 23-11; CONTRACT-DESK 4): a finished step and a step change are no longer spoken or shown one by
 * one; the HUD list and Brain still show every step change.
 * Pure, so scripts/check-talk-mode.mjs pins the mapping; the hosts only enqueue the result.
 * @param {object} r a hud-host reaction ({source, state, title, step, doneStep, stepChanged, batchCount, askKey})
 * @param {{desk?: boolean}} [o]  desk: the owner build's desk speaks board asks, so the template ask line gives way
 * @returns {{kind: 'ask', payload: object}|null}
 */
export function lineFromReaction(r, { desk = false } = {}) {
  if (!r || typeof r !== 'object') return null;
  if (r.source === 'waiting') return desk ? null : { kind: 'ask', payload: { key: r.askKey, title: r.title, step: r.step } };
  // J-05 hoi-thu-bao (SPEC-rev2 4.2): a reaction fires on ANY row write, so it never speaks a step's state. The park and stuck lines come
  // from hud-feed.mjs statusLines (agent-core.mjs, once per transition); a `blocked` reaction maps to nothing.
  return null;
}

const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };

/** Is `at` inside the quiet-hours window? Window wraps midnight; start inclusive, end exclusive (plan section 2 step 5). */
export function inQuietHours(q, at = Date.now()) {
  if (!q || q.on !== true) return false;
  const a = toMin(q.start); const b = toMin(q.end);
  if (a === b) return false;
  const d = at instanceof Date ? at : new Date(at);
  const m = d.getHours() * 60 + d.getMinutes();
  return a < b ? m >= a && m < b : m >= a || m < b;
}

const localDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const idleOf = (sig) => (typeof sig?.idleSec === 'number' && Number.isFinite(sig.idleSec) ? sig.idleSec : null);
const askKeyOf = (payload) => payload?.key || payload?.id || `ask:${payload?.title || ''}`;
// A desk line is keyed by its DeskItem key, never by title, so two desk lines never collide (CONTRACT-DESK 4).
const p1KeyOf = (kind, payload) => (kind === 'desk' ? `desk:${payload?.key || ''}` : askKeyOf(payload));

// ---- J-05 speech-frontdesk: WHICH lines may be voiced (anh 26-11) ----
// The app speaks the front desk, an ask (once) and anything tagged GẤP. A CoS/lane progress note and a park/stuck status line are
// text-only on screen. `item` is desk-feed's kind ('reply' | 'note' | 'ask'); a status line carries `statusKey`.
const URGENT_TAG = /\[GẤP\]/iu;
const isUrgent = (p) => !!p && (p.urgent === true || String(p.tag || '').toUpperCase() === 'GẤP'
  || URGENT_TAG.test(String(p.title || '')) || URGENT_TAG.test(String(p.say || '')) || URGENT_TAG.test(String(p.text || '')));
const itemKindOf = (p) => (p?.statusKey ? 'status' : p?.item || (p?.note ? 'note' : 'reply'));
const isFrontDesk = (kind, p) => kind === 'desk' && itemKindOf(p) === 'reply' && !p?.note;
/** True when this line may reach TTS at all (the level/mute/cap/quiet gates are applied separately). */
function isSpeakable(kind, payload) {
  if (isUrgent(payload)) return true; // GẤP is spoken even when its base class is text-only
  if (kind === 'ask') return true;    // spoken once; re-surfaces are handled in emitLine
  if (kind === 'desk') return !(payload?.note || payload?.statusKey || itemKindOf(payload) === 'note');
  if (kind === 'step' || kind === 'progress') return false; // CoS/lane progress and park/stuck: text-only
  return true;
}


/**
 * The scheduler.
 * @param {object} o
 * @param {() => object|object} o.prefs  flat settings (or a getter); normalised with talkPrefs each read
 * @param {() => {idleSec?:number, windowVisible?:boolean, waitingCount?:number}} o.signals
 * @param {() => number} o.now
 * @param {(line: object) => void} o.emit  called with { sayId, kind, text, show, voice, lang, mood }
 * @param {(m: string) => void} [o.log]
 * @param {typeof renderLine} [o.lines]
 * @param {() => {selfWord:string,userWord:string}} [o.address]  T-31 alpha.13: the soul's Vietnamese address words, read per line
 * @param {() => number[]} [o.checkinHours]  T-31 alpha.12: the rhythm core's check-in hours (0-23); absent = 12:00/16:00
 * @param {(said: {t: number, sayId: string, kind: string, key: string, text: string}) => void} [o.onSaid]
 *   T-31 alpha.12: called once per line the renderer acked as shown/spoken (said.jsonl + the rhythm's nudge.said)
 * @param {(done: {statusKey: string, kind: string, spoken: boolean}) => void} [o.onDone]
 *   J-05 hoi-thu-bao: a status line (payload.statusKey) the renderer delivered, spoken or as a subtitle (any ack but 'busy'); agent-core
 *   stores its transition key so it is never said again
 */
export function createSpeechScheduler({ prefs = () => ({}), signals = () => ({}), now = Date.now, emit = () => {}, log = () => {}, lines = renderLine, checkinHours = null, onSaid = null, onDone = null, address = null } = {}) {
  const prefsOf = typeof prefs === 'function' ? prefs : () => prefs || {};
  const pNow = () => talkPrefs(prefsOf(), now());
  const sigOf = () => { try { return signals() || {}; } catch { return {}; } };

  let seq = 0;
  let muteState = null;
  let muteSource = null; // the prefs.talkMute value muteState was last synced from
  let lastEmitAt = -Infinity;
  let lastBoardAt = now();
  let dayKey = localDay(now());
  let dayCount = 0;
  let held = [];          // { key, kind, payload, at, deadline|null, typing }
  let heldDropped = 0;    // P1 lines the hold cap dropped since the last group release (counted in its "Có N việc mới")
  let reminderRetry = []; // T-31-MAUS A2: reminder payloads the renderer answered busy for; re-issued by tick()
  const live = new Map(); // sayId -> { kind, payload, prevEmitAt, prevDayCount }
  const spokenAsks = new Set(); // an ask is spoken once; a daily re-surface is text-only (J-05 speech-frontdesk 4)
  const frontDeskCover = new Map(); // task_id -> the board time of the last voiced front-desk reply (J-05 speech-frontdesk 3)
  let awaySince = null;
  let awayDigest = { updates: 0, asks: 0 };
  let awayAskKeys = new Set();
  let morningDay = null;
  const idleUsed = new Set();
  const checkinDone = new Set(); // `${dayKey}|${window}` for each 12:00/16:00 window already spoken today
  let lastBoard = null;

  const rollover = () => {
    const k = localDay(now());
    if (k === dayKey) return;
    dayKey = k; dayCount = 0; morningDay = null; idleUsed.clear(); checkinDone.clear();
  };

  // Prefs are the single writer: if talkMute changed in settings (setTalkPrefs), pick it up. mute()/unmute() set the
  // source to the current prefs value, so an explicit stage mute is not undone by the next read.
  function syncMute() {
    const pm = pNow().talkMute;
    const source = JSON.stringify(pm);
    if (source !== muteSource) { muteSource = source; muteState = pm ? { ...pm } : null; }
  }

  const isMuted = () => {
    syncMute();
    if (!muteState) return false;
    if (muteState.until != null && now() >= muteState.until) { muteState = null; return false; }
    return true;
  };

  const levelsOf = () => LEVELS[pNow().talkLevel] || LEVELS.off;

  function emitLine(kind, payload, voice) {
    const p = pNow();
    // A desk line is always Vietnamese (the board is): it is rendered and voiced as 'vi' whatever talkVoiceLang is. A group line around desk
    // lines follows them (payload.lang 'vi'), so one release is one language.
    const lang = kind === 'desk' || payload?.lang === 'vi' ? 'vi' : p.talkVoiceLang;
    const line = lines(kind, payload, lang, address ? address() : undefined);
    if (!line || (!line.speak && !line.show)) return null;
    const askK = kind === 'ask' || (kind === 'desk' && itemKindOf(payload) === 'ask') ? p1KeyOf(kind, payload) : null;
    const taskId = payload?.task_id != null ? String(payload.task_id) : '';
    const boardAt = Date.parse(payload?.at);
    let canVoice = !!(voice && line.speak && isSpeakable(kind, payload));
    if (canVoice) {
      // Rule 4: an ask is spoken once when first posted; a daily re-surface (or any later offer) is text-only.
      if (askK && (spokenAsks.has(askK) || payload?.resurface === true)) canVoice = false;
      // Rule 3: anything for a task a front-desk line already covered within FRONT_DESK_COVER_MS is not spoken again, except a GẤP line and
      // a new ask (CoS ruling 26-11, anh's spec: asks are spoken once, GẤP always; a re-surfaced ask is already text-only by rule 4).
      if (canVoice && taskId && !isFrontDesk(kind, payload) && !askK && !isUrgent(payload)) {
        const c = frontDeskCover.get(taskId);
        if (c != null && now() - c < FRONT_DESK_COVER_MS) canVoice = false;
      }
    }
    if (canVoice) {
      if (askK) spokenAsks.add(askK);
      if (taskId && isFrontDesk(kind, payload)) frontDeskCover.set(taskId, Number.isFinite(boardAt) ? boardAt : now());
    }
    // T-31-DESK speech cut (anh 25-11): a long spoken text goes out as consecutive whole-sentence lines (each <= SEGMENT_MAX), queued in order
    // by the renderer; it is never cut. A segment the renderer hands back busy is re-held from that segment on (payload.part).
    const parts = line.speak && line.speak.length > SEGMENT_MAX ? speechSegments(line.speak, SEGMENT_MAX) : [line.speak];
    const from = Math.min(Math.max(0, Number(payload?.part) || 0), parts.length - 1);
    let first = null;
    for (let i = from; i < parts.length; i++) {
      const sayId = `say-${++seq}-${now().toString(36)}`;
      const whole = parts.length === 1;
      const item = {
        sayId, kind,
        // text is what TTS may speak; an empty text means "subtitle only" (see the F4 no-safe-variant case).
        text: parts[i],
        show: whole ? (line.show || line.speak) : parts[i],
        voice: canVoice,
        lang,
        mood: i === from ? line.mood ?? null : null,
      };
      // A renderer reload/crash may leave ids un-acked; keep the live set bounded so an old id cannot stay voice-authorized.
      if (live.size >= 32) live.delete(live.keys().next().value);
      // SF-1: said.jsonl gets what a desk line spoke (masked; the fixed line for a client item), never its raw say.
      live.set(sayId, { kind, payload: whole ? payload : { ...payload, part: i }, key: line.key, voice: canVoice, lang, text: kind === 'desk' ? item.text : item.show, prevEmitAt: lastEmitAt, prevDayCount: dayCount });
      dayCount++;
      lastEmitAt = now();
      emit(item);
      if (!first) first = { sayId, key: line.key, voice: canVoice, text: item.text };
    }
    return first;
  }

  const issue = (kind, payload, voice, reason) => {
    const out = emitLine(kind, payload, voice);
    if (!out) return { action: 'drop', reason: 'no_line' };
    return { action: out.voice ? 'speak' : 'subtitle', reason, sayId: out.sayId, key: out.key };
  };

  function hold(kind, payload, { typing = false, deadline = null } = {}) {
    const key = payload?.statusKey ? `status:${payload.statusKey}` : isP1(kind) ? p1KeyOf(kind, payload) : `${kind}:${payload?.title || payload?.event || ''}`;
    const at = now();
    // A status line is re-offered on every poll until it is delivered (agent-core.mjs), so it is deduped by its key in any kind.
    const existing = held.findIndex((h) => (isP1(h.kind) || payload?.statusKey) && h.kind === kind && h.key === key);
    if (existing >= 0) { held[existing] = { key, kind, payload, at, deadline, typing }; return { action: 'hold', reason: 'deduped', key }; }
    if (held.length >= HOLD_MAX) { const gone = held.shift(); if (isP1(gone.kind)) heldDropped++; } // cap: drop the oldest held line (counted in the next group)
    held.push({ key, kind, payload, at, deadline, typing });
    return { action: 'hold', reason: 'held', key };
  }

  function noteAway(sig, t) {
    const idle = idleOf(sig);
    if (idle != null && idle >= AWAY_SEC) {
      if (awaySince == null) { awaySince = t; awayDigest = { updates: 0, asks: 0 }; awayAskKeys = new Set(); }
      return { away: true, returned: false, awayMs: 0, digest: null };
    }
    if (awaySince != null) {
      const awayMs = t - awaySince;
      const digest = { ...awayDigest };
      awaySince = null; awayDigest = { updates: 0, asks: 0 }; awayAskKeys = new Set();
      return { away: false, returned: true, awayMs, digest };
    }
    return { away: false, returned: false, awayMs: 0, digest: null };
  }

  /** Several P1 lines (ask and desk, notes included) released together (T-31-DESK speech cut, anh 25-11: "anh must hear every item"):
   *  "Có N việc mới." first, then each item's OWN line in arrival order (at most GROUP_SPOKEN), then "Còn N việc nữa trên màn hình." for the
   *  rest. The renderer queues them (say.js), so one voice at a time; nothing is merged into a "{n} việc, đầu tiên là {title}" summary.
   *  N counts the P1 lines the hold cap dropped since the last release, so the count is what reached the board. */
  function emitAskGroup(all, voice, reason) {
    if (!all.length) return;
    const extra = heldDropped;
    heldDropped = 0;
    if (all.length === 1 && !extra) { issue(all[0].kind, all[0].payload, voice, reason); return; }
    const n = all.length + extra;
    const lang = all.some((h) => h.kind === 'desk') ? 'vi' : undefined;
    issue('group', { n, lang }, voice, reason);
    const spoken = all.slice(0, GROUP_SPOKEN);
    for (const h of spoken) issue(h.kind, h.payload, voice, reason);
    if (n > spoken.length) issue('group', { n: n - spoken.length, more: true, lang }, voice, reason);
  }

  function flushHeld(sig, t, { ignoreGap = false } = {}) {
    const p = pNow();
    const lv = LEVELS[p.talkLevel] || LEVELS.off;
    const idle = idleOf(sig);
    const quiet = inQuietHours(p.talkQuietHours, t);
    const hidden = sig.windowVisible === false;
    const askVoice = [];
    const askSub = [];
    const keep = [];
    for (const h of held) {
      if (p.talkLevel === 'off') continue;                          // 1 level off -> drop
      if (isMuted()) {                                              // 2 mute -> P1 subtitle, rest drop
        if (isP1(h.kind)) askSub.push(h);
        continue;
      }
      if (!lv.classes.includes(h.kind)) continue;                   // 3 class
      if (dayCount >= lv.cap) {                                     // 4 cap -> P1 subtitle, rest drop
        if (isP1(h.kind)) askSub.push(h);
        continue;
      }
      if (quiet) {                                                  // 5 quiet hours
        // P5: a progress note is not a decision: talkAsksBreakQuiet never voices it in quiet hours.
        if (isP1(h.kind)) { if (!p.talkAsksBreakQuiet || h.payload?.note) { askSub.push(h); continue; } }
        else if (h.kind === 'step') { issue('step', h.payload, false, 'quiet_hours'); continue; }
        else continue;
      }
      if (hidden && !isP1(h.kind)) continue;                        // 6 window hidden -> P1 only
      if (h.typing && idle != null && idle < TYPING_RESUME_SEC) { keep.push(h); continue; } // 8 typing pause
      const gap = isP1(h.kind) ? lv.p1GapMs : lv.gapMs;             // 9 gap
      if (!ignoreGap && t - lastEmitAt < gap) { if (isP1(h.kind)) { keep.push(h); continue; } continue; }
      if (isP1(h.kind)) {
        if (isSpeakable(h.kind, h.payload)) askVoice.push(h); else askSub.push(h);
      } else issue(h.kind, h.payload, isSpeakable(h.kind, h.payload), 'released');
    }
    emitAskGroup(askSub, false, 'held_subtitle');
    emitAskGroup(askVoice, true, 'released');
    held = keep;
  }

  function expireHeld(t) {
    held = held.filter((h) => !(h.deadline != null && t >= h.deadline));
  }

  /** J-05 speech-frontdesk 5: on the away return the front desk speaks asks/GẤP first and whole, then items under STALE_MS whole, then ONE
   *  "Có N tin cũ" line for the rest; the release stays about a minute. Notes/status lines are shown (subtitle), never voiced. */
  function releaseOnReturn(items, sig, t) {
    const p = pNow();
    const lv = LEVELS[p.talkLevel] || LEVELS.off;
    const muted = isMuted();
    const quiet = inQuietHours(p.talkQuietHours, t);
    const hidden = sig.windowVisible === false;
    const showable = (h) => p.talkLevel !== 'off' && !muted && lv.classes.includes(h.kind) && !(hidden && !isP1(h.kind));
    const voiceable = (h) => showable(h) && dayCount < lv.cap && isSpeakable(h.kind, h.payload)
      && (!quiet || (isP1(h.kind) && p.talkAsksBreakQuiet && !h.payload?.note));
    const boardTime = (h) => { const v = Date.parse(h.payload?.at); return Number.isFinite(v) ? v : h.at; };
    const urgent = []; const fresh = []; const stale = []; const subs = [];
    for (const h of items) {
      if (!showable(h)) continue;
      if (!isSpeakable(h.kind, h.payload)) { subs.push(h); continue; }
      if (h.kind === 'ask' || itemKindOf(h.payload) === 'ask' || isUrgent(h.payload)) urgent.push(h);
      else if (t - boardTime(h) < STALE_MS) fresh.push(h);
      else stale.push(h);
    }
    const lang = items.some((h) => h.kind === 'desk') ? 'vi' : p.talkVoiceLang;
    const lineOf = (h) => lines(h.kind, h.payload, h.kind === 'desk' ? 'vi' : lang, address ? address() : undefined);
    let budget = RELEASE_MAX_CHARS;
    const whole = (h, force) => {
      const v = voiceable(h);
      const n = [...((v ? lineOf(h)?.speak : lineOf(h)?.show) || '')].length;
      if (v && !force && n > budget) { stale.push(h); return; } // over budget: joins the N, never read in part
      issue(h.kind, h.payload, v, 'away_return');
      if (v) budget -= n;
    };
    for (const h of urgent) whole(h, true); // asks/GẤP first and whole
    for (const h of fresh) whole(h, false);
    if (stale.length) {
      const v = p.talkLevel !== 'off' && !muted && dayCount < lv.cap && (!quiet || p.talkAsksBreakQuiet === true);
      issue('group', { n: stale.length, stale: true, lang }, v, 'away_stale');
    }
    for (const h of subs) issue(h.kind, h.payload, false, 'away_subtitle');
  }

  function handleAwayReturn(ret, sig, t) {
    // On return, only P1 survives (plan section 2): typing-held P2-P6 are dropped.
    held = held.filter((h) => isP1(h.kind));
    if (ret.awayMs >= AWAY_WELCOME_MS) gate('welcome', { u: ret.digest.updates, a: ret.digest.asks }, sig, t);
    releaseOnReturn(held, sig, t);
    held = [];
  }

  function maybeMorning(sig, t) {
    const p = pNow();
    if (!(LEVELS[p.talkLevel] || LEVELS.off).classes.includes('morning')) return;
    if (morningDay === dayKey) return;
    const idle = idleOf(sig);
    if (idle == null || idle >= AWAY_SEC) return; // active only
    if (idle < TYPING_SEC) return;                // wait for the typing pause rather than holding the morning line
    const d = new Date(t);
    const mins = d.getHours() * 60 + d.getMinutes();
    const cutoff = p.talkQuietHours.on ? toMin(p.talkQuietHours.end) : 5 * 60;
    if (mins < cutoff || inQuietHours(p.talkQuietHours, t)) return;
    // Mark the day only once the line actually went out: a mute/window/gap refusal retries on a later tick.
    const r = gate('morning', { n: Number(sig.waitingCount) || 0 }, sig, t);
    if (r.action === 'speak' || r.action === 'subtitle') morningDay = dayKey;
  }

  function maybeIdle(sig, t) {
    const p = pNow();
    if (p.talkLevel !== 'chatty') return;
    const idle = idleOf(sig);
    if (idle == null || idle >= AWAY_SEC || idle < TYPING_RESUME_SEC) return;
    if (t - lastEmitAt < IDLE_LINE_MS) return;
    if (t - lastBoardAt < IDLE_BOARD_MS) return;
    const payload = lastBoard ? { title: lastBoard.title, step: lastBoard.step } : {};
    const candidates = [];
    if (payload.title && payload.step) candidates.push('idle.still');
    candidates.push('idle.quiet');
    const key = candidates.find((k) => !idleUsed.has(k));
    if (!key) return; // pool exhausted for this local day
    const r = gate('idle', { ...payload, key }, sig, t);
    if (r.action === 'speak' || r.action === 'subtitle') idleUsed.add(key);
  }

  /**
   * The 12:00/16:00 check-in (Fable review item 7). Once per window per local day, only while active (a returned
   * away/typing state holds it back), and only at Normal/Chatty (the class list) and while `talkCheckins` is on.
   * Like the morning line, the window is marked only once the line actually went out, so a mute/gap refusal retries.
   */
  function maybeCheckin(sig, t) {
    const p = pNow();
    if (p.talkCheckins === false) return;
    if (!(LEVELS[p.talkLevel] || LEVELS.off).classes.includes('checkin')) return;
    const idle = idleOf(sig);
    if (idle == null || idle >= AWAY_SEC) return; // active only
    if (idle < TYPING_SEC) return;                // wait for the typing pause, like the morning line
    const d = new Date(t);
    const mins = d.getHours() * 60 + d.getMinutes();
    let windows = CHECKIN_WINDOWS;
    if (typeof checkinHours === 'function') {
      let hours = null;
      try { hours = checkinHours(); } catch (e) { log(`checkinHours failed: ${(e && e.message) || e}`); }
      if (Array.isArray(hours)) windows = hours.filter((h) => Number.isInteger(h) && h >= 0 && h <= 23).slice(0, 4).map(hourWindow);
    }
    for (const hm of windows) {
      const at = toMin(hm);
      if (mins < at || mins >= at + CHECKIN_WINDOW_MIN) continue; // outside this window's hour
      const mark = `${dayKey}|${hm}`;
      if (checkinDone.has(mark)) continue;
      const r = gate('checkin', { n: Number(sig.waitingCount) || 0, w: Number(sig.watchCount) || 0, time: hm }, sig, t);
      if (r.action === 'speak' || r.action === 'subtitle') checkinDone.add(mark);
      return;
    }
  }

  /** The decision order of plan section 2, first match wins. */
  function gate(kind, payload, sig, t) {
    const p = pNow();
    rollover();
    if (kind === 'ask' || kind === 'desk' || kind === 'step' || kind === 'progress') {
      lastBoardAt = t;
      // A desk line has no step, so it never feeds the idle "still on step" line.
      if (kind !== 'desk' && (payload?.title || payload?.step)) lastBoard = { title: payload.title || '', step: payload.step || '' };
    }
    const lv = LEVELS[p.talkLevel] || LEVELS.off;
    if (p.talkLevel === 'off') return { action: 'drop', reason: 'level_off' };
    if (isMuted()) return isP1(kind) ? issue(kind, payload, false, 'muted') : { action: 'drop', reason: 'muted' };
    if (!lv.classes.includes(kind)) return { action: 'drop', reason: 'class_not_allowed' };
    if (dayCount >= lv.cap) return isP1(kind) ? issue(kind, payload, false, 'daily_cap') : { action: 'drop', reason: 'daily_cap' };
    if (inQuietHours(p.talkQuietHours, t)) {
      if (isP1(kind)) { if (!p.talkAsksBreakQuiet || payload?.note) return issue(kind, payload, false, 'quiet_hours'); }
      else if (kind === 'step') return issue('step', payload, false, 'quiet_hours');
      else return { action: 'drop', reason: 'quiet_hours' };
    }
    if (sig.windowVisible === false && !isP1(kind)) return { action: 'drop', reason: 'window_hidden' };
    const idle = idleOf(sig);
    if (idle != null && idle >= AWAY_SEC) {
      if (kind === 'ask') { awayAskKeys.add(askKeyOf(payload)); awayDigest.asks = awayAskKeys.size; return hold('ask', payload); }
      awayDigest.updates++; // a desk line is news while he was away: counted, and held for his return
      return kind === 'desk' ? hold('desk', payload) : { action: 'drop', reason: 'away' };
    }
    if (idle != null && idle < TYPING_SEC) {
      const deadline = isP1(kind) ? null : kind === 'step' ? t + 10 * MIN : t + 45_000;
      return hold(kind, payload, { typing: true, deadline });
    }
    const gap = isP1(kind) ? lv.p1GapMs : lv.gapMs;
    if (t - lastEmitAt < gap) return isP1(kind) ? hold(kind, payload) : { action: 'drop', reason: 'gap' };
    return issue(kind, payload, true, 'ok');
  }

  /**
   * A reminder the user set (T-31-MAUS A2). The user asked for this one, so it skips the gap, the daily cap, away/typing and
   * window-hidden holds that shape proactive chatter. It still obeys the level and the mute: at Off or while muted it is shown
   * as a subtitle, not spoken. Quiet hours are enforced upstream (zumi-routines keeps a due reminder silent until they end,
   * then fires it once), so this path never re-checks them: a second check here could lose a reminder at the boundary.
   */
  function gateReminder(payload) {
    rollover();
    const p = pNow();
    if (p.talkLevel === 'off') return issue('reminder', payload, false, 'level_off');
    if (isMuted()) return issue('reminder', payload, false, 'muted');
    return issue('reminder', payload, true, 'reminder');
  }

  /** Re-issue the reminders the renderer could not take (busy). After REMINDER_RETRIES busy answers it is shown, not spoken, so it is never lost. */
  function flushReminders() {
    const again = reminderRetry;
    reminderRetry = [];
    for (const payload of again) {
      if ((payload.tries || 0) >= REMINDER_RETRIES) issue('reminder', payload, false, 'busy_subtitle');
      else gateReminder(payload);
    }
  }

  /** A status line already held or awaiting its ack: the next poll's offer of the same transition is not a second line. */
  const statusPending = (k) => held.some((h) => h.payload?.statusKey === k) || [...live.values()].some((r) => r.payload?.statusKey === k);

  function enqueue(kind, payload = {}) {
    if (kind === 'reminder') return gateReminder(payload);
    if (payload?.statusKey && statusPending(payload.statusKey)) return { action: 'drop', reason: 'pending' };
    rollover();
    const t = now();
    const sig = sigOf();
    const ret = noteAway(sig, t);
    if (ret.returned) handleAwayReturn(ret, sig, t);
    return gate(kind, payload, sig, t);
  }

  function tick() {
    rollover();
    const t = now();
    const sig = sigOf();
    if (reminderRetry.length) flushReminders();
    const ret = noteAway(sig, t);
    if (ret.away) { expireHeld(t); return status(); }
    if (ret.returned) { handleAwayReturn(ret, sig, t); return status(); }
    expireHeld(t);
    flushHeld(sig, t);
    maybeMorning(sig, t);
    maybeCheckin(sig, t); // before idle: a scheduled check-in takes priority over the P6 filler
    maybeIdle(sig, t);
    return status();
  }

  function ack(sayId, { spoken = true, reason = null } = {}) {
    const id = String(sayId);
    const rec = live.get(id);
    if (!rec) return { action: 'unknown', reason: 'unknown_say' };
    live.delete(id);
    if (reason === 'busy') {
      if (rec.kind === 'reminder') {
        dayCount = rec.prevDayCount; lastEmitAt = rec.prevEmitAt; // not spoken: give the slot back
        reminderRetry.push({ ...rec.payload, tries: (rec.payload.tries || 0) + 1 });
        return { action: 'hold', reason: 'busy' };
      }
      if (isP1(rec.kind)) {
        dayCount = rec.prevDayCount; lastEmitAt = rec.prevEmitAt; // not spoken: give the slot back
        hold(rec.kind, rec.payload);
        return { action: 'hold', reason: 'busy', key: p1KeyOf(rec.kind, rec.payload) };
      }
      return { action: 'drop', reason: 'busy' };
    }
    if (rec.payload?.statusKey && typeof onDone === 'function') {
      try { onDone({ statusKey: rec.payload.statusKey, kind: rec.kind, spoken: spoken !== false }); } catch (e) { log(`onDone failed: ${(e && e.message) || e}`); }
    }
    if (spoken !== false && typeof onSaid === 'function') {
      try { onSaid({ t: now(), sayId: id, kind: rec.kind, key: rec.key, text: rec.text || '' }); } catch (e) { log(`onSaid failed: ${(e && e.message) || e}`); }
    }
    return { action: spoken === false ? 'drop' : 'done', reason: reason || (spoken === false ? 'unspoken' : 'spoken') };
  }

  function status() {
    const p = pNow();
    return {
      level: p.talkLevel,
      voiceLang: p.talkVoiceLang,
      muted: isMuted(),
      muteUntil: muteState ? muteState.until : null,
      day: dayKey,
      dayCount,
      cap: (LEVELS[p.talkLevel] || LEVELS.off).cap,
      held: held.length,
      heldKeys: held.map((h) => h.key),
      live: live.size,
      away: awaySince != null,
      digest: { ...awayDigest },
    };
  }

  return {
    enqueue,
    tick,
    ack,
    // Only a voice-authorized id may skip the reply-side voice gate (plan F3); subtitle-only ids must never pass it.
    isLive: (sayId) => { const rec = live.get(String(sayId)); return !!rec && rec.voice === true; },
    // The language a voice-authorized line was issued in (a desk line is always 'vi'); null for any other id.
    liveLang: (sayId) => { const rec = live.get(String(sayId)); return rec && rec.voice === true ? rec.lang : null; },
    mute: (untilMs = null) => {
      const n = untilMs == null ? null : Number(untilMs);
      muteState = { until: n == null || Number.isFinite(n) ? n : null };
      muteSource = JSON.stringify(pNow().talkMute);
      return status();
    },
    unmute: () => { muteState = null; muteSource = JSON.stringify(pNow().talkMute); return status(); },
    status,
    _test: { held: () => held, live: () => live },
  };
}
