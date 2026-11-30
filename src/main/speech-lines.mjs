// Speech line pool (T-31 talk-mode, 19-10): the fixed EN/VI templates from PLAN.md section 3.2, plus the pure
// renderer that fills them from local board data. No model, no network, no Electron: speech-scheduler.mjs calls
// renderLine() for every proactive line, so scripts/check-talk-mode.mjs can exercise the whole pool under plain Node.
//
// Why the pool lives in main as JSON (plan F1): the packaged app ships src/main/** but not src/renderer/i18n.js, so a
// main-process scheduler cannot import the renderer's i18n table. A .json file is also outside check-ui-lang's scan
// (that guard only reads src/main/*.js), which is what lets the VI lines exist here instead of a .js literal.
//
// Safety: every rendered line goes through sanitizeSpeech() (quick-speech.js), the same whitelist that keeps board
// text out of the voice. It strips urls, paths, markup and task codes, so a task id can never be spoken (plan F5).
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { sanitizeSpeech } = require('./quick-speech.js');
// One Vietnamese-detection heuristic in the app: local-tts.js:184 exports the same accent class the reply path uses.
const { isVietnamese } = require('./local-tts.js');
const { addressVars, PUBLIC_ADDRESS } = require('./soul-prefs.js');

const DATA = JSON.parse(fs.readFileSync(new URL('./speech-lines.json', import.meta.url), 'utf8'));

/** The kinds the scheduler may enqueue (plan section 2). `checkin` is the check-in summary (Fable review item 7; its hours
 *  come from the rhythm core since alpha.12). `watch` is a read-only watcher finding (T-31 alpha.12, watch-rules.mjs). */
export const KINDS = ['ask', 'step', 'progress', 'morning', 'welcome', 'checkin', 'event', 'idle', 'watch', 'reminder', 'desk', 'group'];
// `reminder` (T-31-MAUS A2): a reminder the user set in the form. Its text is the user's own, up to 80 characters after the sanitiser.
// `desk` (T-31-DESK): a front-desk reply or a new board ask; it speaks desk-feed.mjs speakable() and shows the say.
// `group` (T-31-DESK speech cut, anh 25-11): the announce line of a release of several held lines ("Có N việc mới.") and its tail
// ("Còn N việc nữa trên màn hình."); the items themselves are spoken one by one in between (speech-scheduler.mjs emitAskGroup).
// Caps (anh 25-11 "anh must hear every item"): no 35/30/90/240 cut of meaning any more. A slot or a line over its cap keeps whole sentences
// (quick-speech.js fitSentences); a long desk line is split into whole-sentence lines by the scheduler, never cut.
const DESK_MAX = 1000;
const TITLE_MAX = 120;
const STEP_MAX = 80;
const LINE_MAX = 300;

export const LINE_KEYS = Object.freeze(Object.keys(DATA.en));
export const MOODS = Object.freeze(Object.fromEntries(LINE_KEYS.map((k) => [k, DATA.en[k].mood])));

const num = (v, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : d;
};

/** `{var}` substitution; an absent var becomes '' (only used by a variant that was chosen for its presence). */
function fill(template, vars) {
  return String(template).replace(/\{(\w+)\}/g, (_, key) => (vars[key] == null ? '' : String(vars[key])));
}

/** Pick the template key for a kind + payload. Variant rules (plan 3.1): with/without a step, one/many. */
function chooseKey(table, kind, payload, title, step, until = '') {
  if (payload.key && table[payload.key]) return payload.key; // idle pool rotation names its template
  switch (kind) {
    case 'ask': {
      if (title && step) return 'ask.step';
      if (title) return 'ask.plain';
      return 'ask.generic';
    }
    case 'step': {
      // Fable review item 6: only outcome === 'done' is a finished step. Anything else (a bare edit or a step
      // change) is progress, never the misleading "{step} is done".
      // J-05 hoi-thu-bao (SPEC-rev2 4.2): only the board's flags reach here (hud-feed.mjs statusLines). A park is "đang chờ {until}", never
      // "kẹt"; "kẹt" is the board's `stuck` flag only.
      if (payload.outcome === 'parked') return until ? 'step.parked' : 'step.parked.plain';
      if (payload.outcome === 'stuck') return 'step.stuck';
      if (payload.outcome !== 'done') return 'progress.one';
      return title && step ? 'step.done' : 'step.done.plain';
    }
    case 'group':
      // J-05 speech-frontdesk 5: the away-return collapse, one line for the stale rest.
      if (payload.stale) return 'ask.stale';
      return payload.more ? 'ask.more' : 'ask.group';
    case 'progress':
      return num(payload.n) > 1 ? 'progress.many' : 'progress.one';
    case 'morning': {
      const n = num(payload.n);
      return n <= 0 ? 'morning.none' : n === 1 ? 'morning.one' : 'morning.some';
    }
    case 'welcome':
      return num(payload.u) + num(payload.a) > 0 ? 'welcome.some' : 'welcome.none';
    case 'checkin':
      // The check-in summary (Fable review item 7): anything waiting is the "N things" line; open watcher findings
      // (alpha.12, W6) add "N need a second look".
      if (num(payload.w) > 0) return num(payload.n) > 0 ? 'checkin.review' : 'checkin.reviewOnly';
      return num(payload.n) > 0 ? 'checkin.some' : 'checkin.none';
    case 'watch':
      // One finding names its rule's line; a batch of several is one "N things" line (watch-host.mjs batches).
      if (num(payload.n) > 1) return 'watch.many';
      return table[`watch.${payload.rule}`] && title ? `watch.${payload.rule}` : 'watch.generic';
    case 'event': {
      // Fable review item 10: one input convention only, kind='event' + payload.event='boardLost'.
      return `event.${String(payload.event || 'poke')}`;
    }
    case 'idle':
      return title && step ? 'idle.still' : 'idle.quiet';
    case 'reminder':
      return sanitizeSpeech(payload.text, 80) ? 'reminder.say' : 'reminder.generic';
    default:
      return kind;
  }
}

/**
 * Render one proactive line.
 * @param {'ask'|'step'|'progress'|'morning'|'welcome'|'checkin'|'event'|'idle'} kind
 * @param {object} payload  ask: {key,title,step} | step: {title,step,outcome} | progress: {title,step,n}
 *                          | morning: {n} | welcome: {u,a} | checkin: {n,time} | event: {event,...} | idle: {key,title,step}
 * @param {'en'|'vi'} lang    the talk voice language (plan 1: proactive lines only)
 * @param {{selfWord:string,userWord:string}} [address]  the soul's words for {self}/{user} in the VI lines; absent = the public default
 * @returns {{ speak: string, show: string, key: string, showKey: string, mood: string|null }}
 *   speak = the (possibly no-title) spoken variant; show = the full subtitle text. Both are sanitised and <= LINE_MAX chars;
 *   under the EN + Vietnamese-text rule (plan F4) they differ: speak is the no-title line, show keeps the title.
 */
export function renderLine(kind, payload = {}, lang = 'en', address = PUBLIC_ADDRESS) {
  const table = DATA[lang === 'vi' ? 'vi' : 'en'];
  const p = payload || {};
  // No template: the desk's own words, sanitised again (whole sentences); an empty speakable text means subtitle only.
  if (kind === 'desk') {
    const speak = sanitizeSpeech(p.text, DESK_MAX);
    const show = [...String(p.say ?? '').replace(/\s+/g, ' ').trim()].slice(0, DESK_MAX).join('');
    return { speak, show: show || speak, key: 'desk', showKey: 'desk', mood: (table.desk && table.desk.mood) ?? null };
  }
  // The title and the step are spoken whole (anh 25-11: "mobile Zumi app thu nhỏ trên" lost "Android" to the old 35-char cap).
  const title = sanitizeSpeech(p.title, TITLE_MAX);
  const step = sanitizeSpeech(p.step, STEP_MAX);
  const version = sanitizeSpeech(p.version, 20);
  // The check-in clock is spoken as a word, never "12:00": sanitizeSpeech strips ':' (its whitelist keeps urls and
  // host:port out of the voice), so the neutral window id maps to a spoken label per language in speech-lines.json.
  const time = ((DATA.checkinTime || {})[lang === 'vi' ? 'vi' : 'en'] || {})[p.time] || '';
  // The park condition is the board's own words (steps[].park.until), spoken whole: a cut condition would change what she waits for.
  const until = sanitizeSpeech(p.until, 200);
  const key = chooseKey(table, kind, p, title, step, until);
  const entry = table[key];
  if (!entry) return { speak: '', show: '', key, showKey: key, mood: null };
  // progress.one needs a title + step; an empty payload would otherwise render " moved on to ." .
  if (key === 'progress.one' && !title && !step) return { speak: '', show: '', key, showKey: key, mood: entry.mood ?? null };

  const vars = {
    ...addressVars(address),
    title, step, until, version, time, name: sanitizeSpeech(p.name, 40), text: sanitizeSpeech(p.text, 80),
    n: String(num(p.n)), u: String(num(p.u)), a: String(num(p.a)), w: String(num(p.w)), c: String(num(p.c)),
  };

  // F4: with the EN voice, a Vietnamese title/step would be handed to Kokoro (which cannot speak it). Keep the full
  // text in the subtitle, but speak a variant without that text where one exists (ask -> generic, step done -> the
  // no-step line, idle.still -> idle.quiet). If no safe variant exists, speak='' so the scheduler emits a subtitle
  // instead of sending VI text to the EN voice. VI voice language keeps the full line on purpose.
  const viVar = isVietnamese(title) || isVietnamese(step) || isVietnamese(until) || isVietnamese(vars.name) || isVietnamese(vars.text);
  let speakKey = key;
  if (lang !== 'vi' && viVar) {
    if (key.startsWith('ask.')) speakKey = 'ask.generic';
    else if (key === 'step.done') speakKey = 'step.done.plain';
    else if (key === 'idle.still') speakKey = 'idle.quiet';
    else if (key.startsWith('watch.')) speakKey = 'watch.generic';
    else if (key === 'reminder.say') speakKey = 'reminder.generic';
  }
  const speakEntry = table[speakKey] || entry;

  const showRaw = fill(entry.text, vars);
  let speakRaw = speakKey === key ? showRaw : fill(speakEntry.text, vars);
  if (lang !== 'vi' && isVietnamese(speakRaw)) speakRaw = '';
  // Every line goes through the sanitiser and a whole-sentence cap (LINE_MAX). An empty speak means "subtitle only".
  const show = sanitizeSpeech(showRaw, LINE_MAX);
  const speak = sanitizeSpeech(speakRaw, LINE_MAX);
  return { speak, show, key: speakKey, showKey: key, mood: entry.mood ?? null };
}
