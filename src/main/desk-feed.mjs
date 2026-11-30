// Desk feed (T-31-DESK, CONTRACT-DESK.md sections 2, 3 and 4.1): the board state in, the front desk's items out. Pure:
// no I/O, no clock. desk-host.mjs owns the memo file and the scheduler; this module only decides.
//
//   deskFeed(state, memo)          -> { asks, fresh, speak, memo }
//   speakable(item, {clients, names}) -> the only text that may reach TTS for an item
//
// What is an item (contract 2): a coordinator `reply` to an owner message whose body does not start with "CoS:" (the
// bot's hand-off to CoS), or an `attention.waiting[]` ask, used as listed. Receipts, progress posts and every other
// kind are not items; the kind check is an allowlist, so an unknown kind is never spoken.
// P5 (PLAN-P5-NOTES, CoS gate 24-11): a NOTE item (BÁO) is an `attention.fyi[]` entry (J-05 hoi-thu-bao, GATE-OPUS R3, APP-CONTRACT 1). The server
// lists the spoken P5 notes (coordinator messages carrying `NÓI[giao|xong|chan|sai]: <line>`) with that line as `text`; the app never parses the
// marker itself (NOTE_LINE stays only to drop the machine line from shown text). No fyi entry = no note.
// Labels (SPEC-rev2 4.1): every ask and note line starts with kindWord(): "Hỏi: " / "Thử: " (from ask_kind) or "Báo: ".
// A second note of the same task and class within NOTE_QUIET_MS of the last spoken one is shown, not spoken (re-check churn).
import { createRequire } from 'node:module';
import { maskMoney } from './money-mask.mjs';

const require = createRequire(import.meta.url);
const { sanitizeSpeech, splitSentences, fitSentences } = require('./quick-speech.js');

const DESK_ITEM_V = 1;
const SAY_PREFIX = 'NÓI:';
const SAY_MAX = 240; // code points, the board lint's limit for an authored NÓI: line (board/ask-refs.mjs SAY_MAX)
// T-31-DESK speech cut (anh 25-11): a fallback say and the spoken text are whole sentences, never cut at 240 mid-phrase. The scheduler splits a
// long line into whole-sentence lines (quick-speech.js speechSegments); this cap only bounds a runaway lead paragraph, at a sentence end.
const SPOKEN_MAX = 1000;
// The fixed line when no client list can be read (client-tasks.json carries the same words as `fixedLine`).
export const CLIENT_FIXED_LINE = 'Có tin mới ở một việc của khách, anh xem chữ trên màn hình nhé.';
const MEMO_KEEP = 200;
const TITLE_MAX = 80;
const TEXT_MAX = 2000;
const QUESTION_MAX = 300;
const OPTIONS_MAX = 8;
const TAP_ONLY_TAGS = new Set(['TIỀN', 'KHÔNG LÙI']);
const NOTE_CLASSES = new Set(['giao', 'xong', 'chan', 'sai']); // hand-off done, done with a result, blocked, wrong status found
const NOTE_LINE = /^NÓI\[([a-z]+)\]:(.*)$/u;                  // display only: the machine line is never shown or spoken from a reply
const NOTE_QUIET_MS = 20 * 60_000;                              // churn guard window per task and class
const NOTE_MEMO_MS = 24 * 3600_000;                             // noteSpoken entries older than this (vs the newest message) are dropped
const isSayDirective = (l) => { const t = String(l).normalize('NFC').trim(); return t.startsWith(SAY_PREFIX) || NOTE_LINE.test(t); };
// J-05 speech-frontdesk (anh 26-11): a board item tagged [GẤP] is spoken even when its base class is text-only.
const URGENT_TAG = /\[GẤP\]/iu;

/** The one label rule (SPEC-rev2 4.1), shared with hud-feed.mjs: an attention entry or a desk item -> 'Hỏi' | 'Thử' | 'Báo' | ''. */
export function kindWord(entry) {
  const k = entry && entry.kind;
  if (k === 'ask') return entry.ask_kind === 'thu' ? 'Thử' : 'Hỏi';
  if (k === 'note') return 'Báo';
  return '';
}
const labelled = (word, text) => (word && text ? `${word}: ${text}` : text);

const cps = (s) => [...String(s)];
/** Cut to `max` code points at a word boundary, with '…' when cut. */
function cut(text, max) {
  const s = String(text ?? '').trim();
  if (cps(s).length <= max) return s;
  const head = cps(s).slice(0, max - 1).join('');
  const sp = head.lastIndexOf(' ');
  return `${(sp > 0 ? head.slice(0, sp) : head).trimEnd()}…`;
}
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** The first `NÓI:` line's body when it is 1..240 code points (say_src author), else null. */
function authorSay(text) {
  const hit = String(text ?? '').split('\n').find((l) => l.normalize('NFC').trim().startsWith(SAY_PREFIX));
  if (!hit) return null;
  const body = hit.normalize('NFC').trim().slice(SAY_PREFIX.length).trim();
  const n = cps(body).length;
  return n >= 1 && n <= SAY_MAX ? body : null;
}

/** Contract 3 reply fallback: the lead paragraph (up to a blank or list line), "Chốt:" removed, its first two sentences whole. */
function replyFallback(text) {
  const lead = [];
  for (const l of String(text ?? '').split('\n')) {
    if (!l.trim() || /^\s*(?:[-*•+]|\d+[.)])\s/.test(l)) break;
    if (isSayDirective(l)) continue;
    lead.push(l.trim());
  }
  const body = lead.join(' ').replace(/^Chốt\s*:\s*/iu, '');
  // GATE-OPUS-P5 S1: split only where the punctuation is followed by white space; the old match skipped a prefix ending in an in-word dot
  // ("500.000 đồng" lost "…500.").
  // T-31-DESK speech cut: the one sentence rule (quick-speech.js splitSentences); the two sentences are kept whole ("… xong hai" was a 240 cut).
  const two = splitSentences(body).slice(0, 2).join(' ');
  return fitSentences(two, SPOKEN_MAX);
}

/** An ask text -> { question, tag, default } (contract 2: first line, [TAG] removed; the "Mặc định:" / legacy "ĐỀ XUẤT:" line). */
function parseAsk(text) {
  const lines = String(text ?? '').split('\n');
  const first = lines.find((l) => l.trim()) || '';
  const m = first.trim().match(/^\[([^\]]{1,40})\]\s*/u);
  const tag = m ? m[1].trim() : null;
  const question = cut(oneLine(m ? first.trim().slice(m[0].length) : first), QUESTION_MAX);
  const defLine = lines.map((l) => l.trim()).find((l) => /^(?:Mặc định|ĐỀ XUẤT)\s*:/u.test(l));
  const def = defLine ? cut(oneLine(defLine.replace(/^(?:Mặc định|ĐỀ XUẤT)\s*:\s*/u, '')), QUESTION_MAX) : null;
  return { question, tag, default: def || null };
}

const options = (list) => (Array.isArray(list) ? list : []).slice(0, OPTIONS_MAX)
  .filter((o) => o && typeof o === 'object' && o.key != null)
  .map((o) => ({ key: String(o.key), label: String(o.label ?? o.key) }));

/** True when the state is a good board read the feed can use; anything else is a failed read (contract 1.3). */
export function isDeskState(state) {
  return !!state && typeof state === 'object' && Array.isArray(state.messages) && Array.isArray(state.attention?.waiting);
}

/** A coordinator `reply` to an owner message that is not the bot's "CoS:" hand-off -> a reply item, else null. */
function replyItem(m, byId, titleOf) {
  if (!m || m.author?.role !== 'coordinator' || m.kind !== 'reply' || !m.reply_to) return null;
  if (byId.get(m.reply_to)?.author?.role !== 'owner') return null;
  const body = String(m.body ?? '');
  if (body.trim().startsWith('CoS:')) return null; // the bot's hand-off to CoS, not an answer to anh
  const say = authorSay(body);
  return {
    v: DESK_ITEM_V, key: String(m.id), kind: 'reply', id: String(m.id), task_id: String(m.task_id ?? ''),
    task_title: titleOf(m.task_id), step_id: null, at: String(m.ts ?? ''),
    say: say ?? replyFallback(maskMoney(body)), say_src: say ? 'author' : 'fallback', // GATE-OPUS-P5 S2: mask, then cut
    text: cut(maskMoney(body), TEXT_MAX), reply_to: String(m.reply_to), ask: null, urgent: URGENT_TAG.test(body),
  };
}

/** An `attention.fyi[]` entry (the server's BÁO list) -> a note item, else null. Its text is the server's spoken line, used as served. */
function fyiItem(w, titleOf) {
  if (!w || w.kind !== 'note' || !w.id || !NOTE_CLASSES.has(w.note_class)) return null;
  const line = oneLine(w.text);
  if (!line) return null;
  return {
    v: DESK_ITEM_V, key: String(w.id), kind: 'note', label: 'Báo', id: String(w.id), task_id: String(w.task_id ?? ''),
    task_title: titleOf(w.task_id), step_id: w.step_id ? String(w.step_id) : null, at: String(w.since ?? ''),
    say: labelled('Báo', line), say_src: 'author', note_class: w.note_class, text: cut(maskMoney(line), TEXT_MAX), reply_to: null, ask: null, urgent: URGENT_TAG.test(line),
  };
}

/** An `attention.waiting[]` entry of kind ask -> an ask item, else null. */
function askItem(w, titleOf) {
  if (!w || w.kind !== 'ask' || !w.id) return null;
  const text = String(w.text ?? '');
  const p = parseAsk(text);
  const rev = Number.isInteger(w.rev) ? w.rev : 1;
  const title = titleOf(w.task_id);
  const say = authorSay(text);
  const word = kindWord(w);
  return {
    v: DESK_ITEM_V, key: `${w.id}@${rev}`, kind: 'ask', label: word, id: String(w.id), task_id: String(w.task_id ?? ''),
    task_title: title, step_id: w.step_id ? String(w.step_id) : null, at: String(w.since ?? ''),
    say: labelled(word, say ?? cut(`${title || 'Một việc'} đang chờ anh quyết.`, SAY_MAX)), say_src: say ? 'author' : 'fallback',
    text: cut(maskMoney(text), TEXT_MAX), reply_to: null, // display only; the card reads ask.question (the board's words)
    ask: { rev, question: p.question || title || w.id, tag: p.tag, tap_only: TAP_ONLY_TAGS.has(p.tag), default: p.default, options: options(w.options) },
    urgent: String(p.tag || '').toUpperCase() === 'GẤP' || URGENT_TAG.test(text),
  };
}

function itemsOf(state) {
  const titles = new Map((Array.isArray(state.tasks) ? state.tasks : []).map((t) => [t && t.id, t && t.title]));
  const titleOf = (id) => cut(oneLine(titles.get(id) || ''), TITLE_MAX);
  const byId = new Map(state.messages.filter((m) => m && m.id).map((m) => [m.id, m]));
  const replies = state.messages.map((m) => replyItem(m, byId, titleOf)).filter(Boolean);
  const notes = (Array.isArray(state.attention.fyi) ? state.attention.fyi : []).map((w) => fyiItem(w, titleOf)).filter(Boolean);
  const asks = state.attention.waiting.map((w) => askItem(w, titleOf)).filter(Boolean);
  const byAt = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
  // Notes share the replies' since/seen memo: both are messages, new when newer than `since` and not seen.
  return { replies: [...replies, ...notes].sort(byAt), asks: asks.sort(byAt) };
}

const last = (list, n = MEMO_KEEP) => list.slice(-n);

/** The churn guard: true when the note `it` comes within NOTE_QUIET_MS of the last SPOKEN note of its task and class; otherwise it is
 *  recorded in `noteSpoken` as spoken now. A key never spoken parses to NaN, and NaN is never churn. */
function noteIsChurn(it, noteSpoken) {
  const k = `${it.task_id}|${it.note_class}`;
  if (Date.parse(it.at) - Date.parse(noteSpoken[k]) < NOTE_QUIET_MS) return true;
  noteSpoken[k] = it.at;
  return false;
}

/** noteSpoken without entries older than NOTE_MEMO_MS before `newest` (an ISO time). */
function pruneNoteSpoken(map, newest) {
  const floor = Date.parse(newest) - NOTE_MEMO_MS;
  return Object.fromEntries(Object.entries(map).filter(([, ts]) => !(Date.parse(ts) < floor)));
}

/**
 * @param {object} state  a good board read (isDeskState)
 * @param {null|{v:1, since:string, seen:string[], asks:string[], spokenFor:string[], noteSpoken?:Record<string,string>}} memo  null = the first run (baseline)
 * @returns {{asks: object[], fresh: object[], speak: string[], memo: object}}
 */
export function deskFeed(state, memo) {
  const { replies, asks } = itemsOf(state);
  const newest = replies.length ? replies[replies.length - 1].at : '';
  const askIds = asks.map((a) => a.id);
  if (!memo) {
    return { asks, fresh: [], speak: [], memo: { v: 1, since: newest, seen: last(replies.map((r) => r.id)), asks: askIds, spokenFor: [], noteSpoken: {} } };
  }
  const seen = new Set(memo.seen || []);
  const knownAsks = new Set(memo.asks || []);
  const spokenFor = [...(memo.spokenFor || [])];
  const spokenSet = new Set(spokenFor);
  const since = String(memo.since || '');
  const freshReplies = replies.filter((r) => r.at >= since && !seen.has(r.id));
  const freshAsks = asks.filter((a) => !knownAsks.has(a.id));
  const fresh = [...freshReplies, ...freshAsks].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const speak = [];
  const noteSpoken = { ...(memo.noteSpoken || {}) };
  for (const it of fresh) {
    if (it.kind === 'note' && noteIsChurn(it, noteSpoken)) continue; // churn: shown, not spoken
    if (it.kind === 'reply') {
      if (spokenSet.has(it.reply_to)) continue; // a second reply to one owner message is shown, not spoken
      spokenSet.add(it.reply_to); spokenFor.push(it.reply_to);
    }
    speak.push(it.key);
  }
  return {
    asks, fresh, speak,
    memo: {
      v: 1,
      since: newest > since ? newest : since,
      seen: last([...(memo.seen || []), ...freshReplies.map((r) => r.id)]),
      asks: askIds,
      spokenFor: last(spokenFor),
      noteSpoken: pruneNoteSpoken(noteSpoken, newest > since ? newest : since),
    },
  };
}

/** Pure validation of a parsed client-tasks.json (board/ask-refs.mjs loadClientTasks shape); null when malformed. */
export function clientTasksOf(j) {
  const strs = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string' && x.trim());
  if (!j || typeof j !== 'object' || !strs(j.prefixes) || !strs(j.codes) || !strs(j.names) || typeof j.fixedLine !== 'string' || !j.fixedLine.trim()) return null;
  return { prefixes: j.prefixes, codes: j.codes, names: j.names, fixedLine: j.fixedLine };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function namesHit(texts, names) {
  const list = names.filter((n) => typeof n === 'string' && n.trim()).map((n) => n.trim());
  if (!list.length) return false;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.sort((a, b) => b.length - a.length).map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'iu');
  return texts.some((t) => re.test(String(t ?? '')));
}

/** Contract 4.1 rule 1: by code or prefix, or a listed / redact-list name in the title, the say or the question. */
export function isClientItem(item, { clients, names = [] } = {}) {
  if (!clients) return true; // no readable list: every item is a client item until the file reads again
  const code = String(item?.task_id ?? '');
  if (code && (clients.codes.includes(code) || clients.prefixes.some((p) => code.startsWith(p)))) return true;
  return namesHit([item?.task_title, item?.say, item?.ask?.question], [...clients.names, ...(Array.isArray(names) ? names : [])]);
}

// Contract 4.1 rule 2: money is masked by the one masker, money-mask.mjs (GATE-OPUS-P3P4 MF-1).

/** What the screen shows for `item` (owner request 24-11, zumi-ui-anh-2411.png): a client item is never spoken, but its own words are shown,
 *  so its line is the question (an ask) or the lead of its text (a reply or note), never the author's "việc khách có tin mới". An internal
 *  item is unchanged. The caller masks money as for any shown string. */
export function shownItem(item, { clients, names = [] } = {}) {
  if (!item || !isClientItem(item, { clients, names })) return item;
  // item.text is masked before its cut, so these lines are cut after the mask (GATE-OPUS-P5 S2)
  const line = item.kind === 'ask' ? parseAsk(item.text).question : item.kind === 'note' ? item.text : replyFallback(item.text);
  return line ? { ...item, say: labelled(item.label, line), say_src: 'fallback' } : item;
}

/** The only text that reaches TTS for `item` (contract 4.1): the fixed line for a client item, else the say with money
 *  masked and the speech sanitiser applied (codes, paths, links, markup out; 240 cap). '' means subtitle only. */
export function speakable(item, { clients, names = [] } = {}) {
  if (isClientItem(item, { clients, names })) return clients?.fixedLine || CLIENT_FIXED_LINE;
  // The label is read with a pause ("Hỏi, …"): the sanitiser drops a colon, which would run the label into the sentence.
  const word = item?.label;
  const say = word && String(item.say ?? '').startsWith(`${word}: `) ? `${word}, ${String(item.say).slice(word.length + 2)}` : item?.say;
  return sanitizeSpeech(maskMoney(say), SPOKEN_MAX);
}
