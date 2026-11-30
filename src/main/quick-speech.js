'use strict';
// quick.speech text (T-31 0.2.3 B1 item 3): the board voice notice ("quick speech") must never read a board ask's
// raw text -- that line arrives truncated and often mangled (anh). Instead it speaks the
// task title plus the ask's step label, both short and human, through a whitelist sanitiser so that no markup, url,
// file path, code span or emoji can ever reach the voice. Pure and dependency-free, so scripts/check-speech-text.mjs
// tests it under plain Node and hud-feed.mjs attaches the result to each ask item.

const { spokenPauses } = require('./speech-chunker.js'); // the one rule for "..." (fixed lines and model replies)

// Dropped before the character whitelist. Order matters: whole url / path / bracket tokens first, then stray markup.
const URL_RE = /\b(?:https?:\/\/|www\.|file:\/\/)\S+/gi;
const IMG_RE = /!\[[^\]]*\]\([^)]*\)/g;
const LINK_RE = /\[([^\]]*)\]\([^)]*\)/g;
const WINPATH_RE = /[A-Za-z]:\\[^\s]*/g;
const UNCPATH_RE = /\\{2}[^\s]+/g;
const CODE_RE = /`[^`]*`/g;
const BRACKET_RE = /<[^>]{0,200}>|\[[^\]]{0,200}\]/g;
const MARKUP_RE = /[*_~#>|]/g;
// Task codes are never spoken (T-31 talk-mode, plan F5): the board hands back ids such as T-31, F-04 and C52-x, and
// today's quickSpeechText falls back to one when a title is missing. Strip them before the character whitelist so no
// code can survive as speech. The shape is uppercase letters, optional digits, a hyphen, then digits (with an optional
// letter) or one letter; "X-ray" is deliberately left alone because its suffix is a word, not a code.
const TASK_CODE_RE = /\b[A-Z]{1,3}\d{0,3}-(?:\d{1,3}[A-Za-z]?|[A-Za-z])\b/g;
// Whitelist: letters (any script, incl. Vietnamese diacritics), digits, spaces, and a small, safe punctuation set.
// Deliberately no ':' '/' '\' or backtick, so a leftover url, host:port or path can never survive as speakable text.
const DISALLOWED = /[^\p{L}\p{N}\s.,;!?'’()«»\-–—%]/gu;

// ---------- whole sentences (T-31-DESK speech cut, anh 25-11: "anh must hear every item") ----------
// One sentence rule for every spoken text: a sentence ends at . ! ? or … followed by white space or the end, never inside a token
// ("alpha.16", "0.3.5", "500.000", "sieuthitournga.vn" stay whole). desk-feed.mjs replyFallback and the scheduler's line split use it.
const SENTENCE_END = /(?<=[.!?…])\s+/u;
/** Text -> its sentences, in order (white space collapsed, empty parts dropped). */
function splitSentences(text) {
  return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().split(SENTENCE_END).map((x) => x.trim()).filter(Boolean);
}

/** The longest head of `s` that fits `max` chars and ends a sentence; else ends a clause (, ;) closed with "."; else whole words.
 *  Never cuts inside a word, never leaves a dangling "…". `s` within `max` is returned as is. */
function fitSentences(s, max) {
  const t = String(s == null ? '' : s).trim();
  if (t.length <= max) return t;
  let end = 0;
  for (const m of t.matchAll(/[.!?…](?=\s|$)/gu)) { if (m.index + 1 > max) break; end = m.index + 1; }
  if (end > 0) return t.slice(0, end).trim();
  let clause = 0;
  for (const m of t.matchAll(/[,;](?=\s)/gu)) { if (m.index + 1 > max) break; clause = m.index; }
  if (clause > 0) return `${t.slice(0, clause).trim()}.`;
  const sp = t.slice(0, max + 1).lastIndexOf(' ');
  return (sp > 0 ? t.slice(0, sp) : t.slice(0, max)).trim();
}

/** A long spoken text -> consecutive lines of at most `max` chars, each made of whole sentences (a sentence longer than `max` is split at
 *  clauses, then words). Joined with spaces they are the whole text: nothing is dropped, nothing is cut mid-word. */
function speechSegments(text, max = 240) {
  const out = [];
  let cur = '';
  const push = (piece) => {
    if (!cur) cur = piece;
    else if (cur.length + 1 + piece.length <= max) cur = `${cur} ${piece}`;
    else { out.push(cur); cur = piece; }
  };
  for (const sentence of splitSentences(text)) {
    let rest = sentence;
    while (rest.length > max) {
      let at = -1;
      for (const m of rest.matchAll(/[,;](?=\s)/gu)) { if (m.index + 1 > max) break; at = m.index + 1; }
      if (at <= 0) { const sp = rest.slice(0, max + 1).lastIndexOf(' '); at = sp > 0 ? sp : max; }
      push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (rest) push(rest);
  }
  if (cur) out.push(cur);
  return out;
}

/** Text -> a short, speakable, whitelist-sanitised line. Never empty-markup, never a url/path. Over `maxLen` it keeps whole sentences
 *  (fitSentences), so a capped line still ends a sentence. */
function sanitizeSpeech(text, maxLen = 90) {
  let s = String(text == null ? '' : text)
    .replace(IMG_RE, ' ')
    .replace(LINK_RE, '$1')
    .replace(URL_RE, ' ')
    .replace(WINPATH_RE, ' ')
    .replace(UNCPATH_RE, ' ')
    .replace(CODE_RE, ' ')
    .replace(BRACKET_RE, ' ')
    .replace(MARKUP_RE, ' ')
    .replace(TASK_CODE_RE, ' ')
    .replace(DISALLOWED, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  s = spokenPauses(s).trim();
  if (s.length > maxLen) s = fitSentences(s, maxLen);
  return s;
}

/** The step label of `stepId` on a board task ({steps:[{id,label}]}); '' when absent. Handles a bare id ('hud') and
 *  a nested one ('T-31/hud'), the two forms the board can hand back. */
function stepLabelOf(task, stepId) {
  const id = String(stepId == null ? '' : stepId);
  if (!task || !id || !Array.isArray(task.steps)) return '';
  const hit = task.steps.find((s) => s && (s.id === id || String(s.id) === id || String(s.id).endsWith(`/${id}`) || id.endsWith(`/${s.id}`)));
  return hit && hit.label != null ? String(hit.label) : '';
}

/** The spoken line for an ask/update: the task title plus the (human) step label, sanitised. Falls back to whichever
 *  part is present. -> string ('' when there is nothing safe to say). */
function quickSpeechText({ title, step } = {}, { maxLen = 90 } = {}) {
  const t = sanitizeSpeech(title, maxLen);
  const s = sanitizeSpeech(step, Math.min(maxLen, 60));
  if (t && s && t !== s) return sanitizeSpeech(`${t} — ${s}`, maxLen);
  return t || s;
}

module.exports = { sanitizeSpeech, quickSpeechText, stepLabelOf, splitSentences, fitSentences, speechSegments };
