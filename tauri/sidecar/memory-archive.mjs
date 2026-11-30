// The archive of memory notes (T-31 alpha.16, the nightly tidy-up): <data dir>/memory/archive.ndjson. An archived note LEAVES memory.db and its
// text is kept here, so every reader of memory.db (recall, the list, the search, the chat tool, the count, the export) cannot see it by
// construction, and the crate's pinned schema stays untouched.
//
// Append-only, never capped, never trimmed: the app never deletes an archived note, except forget-all (the notes store's deleteAll, tests and
// an uninstall only), which removes this file with every other copy of the notes, and one exception for a note that is NOT archived (L2
// follow-up, GATE-OPUS-L3 ruling 4): when the person deletes a note that came back from here, the entries it came back from are purged
// (purge(): a temp file and a rename), so "delete" leaves no copy of its text. One JSON line per event:
//   { type: 'archived', aid, id, text, createdAt, archivedAt, reason, run, into }   the note's stored (already scrubbed) text and time
//   { type: 'restored', aid, at, newId }                                              put back into memory.db (the person, or an undo)
//   { type: 'void', aid, at }                                                         the note never left memory.db (a crash between the two writes)
// A note is active while its 'archived' row has no later 'restored' or 'void' row. The text of a restored note stays in the file; its
// noteKey is "kept": the tidy-up never archives that text again (do not redo what the person undid).
// Crash order (the store's job): archive = append + fsync here, then remove the note; restore = insert the note, then append 'restored'.
// Either crash leaves the note live with an active row, which the store voids at its next start: exactly one copy.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fold } from './memory-notes.mjs';

export const ARCHIVE_FILE = 'archive.ndjson';
/** The tidy-up's run log (memory-tidy.mjs), beside the archive: it holds the text of every merged note, so forget-all removes it too. */
export const TIDY_RUNS_FILE = 'tidy-runs.json';
export const REASONS = ['duplicate', 'merged', 'superseded'];

/** The identity of a note's text for "kept" and exact duplicates: folded-equal texts have one key. */
export const noteKey = (text) => crypto.createHash('sha256').update(fold(text), 'utf8').digest('hex').slice(0, 16);

/** @param {{ dir: string, now?: () => number, id?: () => string }} o dir: <data dir>/memory */
export function createArchive({ dir, now = Date.now, id = () => crypto.randomUUID() }) {
  const file = path.join(dir, ARCHIVE_FILE);

  /** One line, flushed to disk before returning (the caller removes the note only after this). */
  function append(row) {
    fs.mkdirSync(dir, { recursive: true });
    const fd = fs.openSync(file, 'a', 0o600);
    try { fs.writeSync(fd, `${JSON.stringify(row)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    return row;
  }

  // A log: a line that does not parse is skipped.
  function rows() {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e && e.code === 'ENOENT') return []; throw e; }
    const out = [];
    for (const line of text.split('\n')) {
      if (!line) continue;
      try { const v = JSON.parse(line); if (v && typeof v === 'object' && typeof v.aid === 'string' && typeof v.type === 'string') out.push(v); } catch { /* skipped */ }
    }
    return out;
  }

  /**
   * -> { archived: Map aid -> row, ended: Map aid -> 'restored' | 'void', restoredKeys: Set, restoredFrom: Map newId -> [{ id, archivedAt,
   * restoredAt }] } (alpha.16 L3: a restored note's id lineage, so a copy that names its earlier id is found when it is deleted; the times say when
   * each earlier id was freed, because SQLite hands a freed id to the next new note at once)
   */
  function state() {
    const archived = new Map();
    const ended = new Map();
    const restoredTo = new Map(); // aid -> the restored row
    for (const r of rows()) {
      if (r.type === 'archived' && typeof r.text === 'string' && Number.isInteger(r.createdAt)) archived.set(r.aid, r);
      else if ((r.type === 'restored' || r.type === 'void') && !ended.has(r.aid)) { ended.set(r.aid, r.type); if (r.type === 'restored' && Number.isInteger(r.newId)) restoredTo.set(r.aid, r); }
    }
    const restoredFrom = new Map();
    // a list: SQLite hands a freed id out again, so one new id can follow several restores
    for (const [aid, back] of restoredTo) {
      const a = archived.get(aid);
      if (a && Number.isInteger(a.id)) restoredFrom.set(back.newId, [...(restoredFrom.get(back.newId) || []), { aid, id: a.id, archivedAt: a.archivedAt, restoredAt: back.at }]);
    }
    const restoredKeys = new Set();
    for (const [aid, how] of ended) if (how === 'restored' && archived.has(aid)) restoredKeys.add(noteKey(archived.get(aid).text));
    return { archived, ended, restoredKeys, restoredFrom };
  }

  const add = ({ noteId, text, createdAt, reason, run, into }) => append({
    type: 'archived', aid: id(), id: noteId, text, createdAt, archivedAt: now(), reason, run: run ?? null, into: Number.isInteger(into) ? into : null,
  });
  const markRestored = (aid, newId) => append({ type: 'restored', aid, at: now(), newId });
  const markVoid = (aid) => append({ type: 'void', aid, at: now() });

  /**
   * Remove every line of the given entries (their archived, restored and void rows) and nothing else, byte for byte. Crash-safe: the rest is
   * written to <file>.tmp, flushed, then renamed over the file, so a crash leaves the old file or the new one, never a half. -> lines removed
   */
  function purge(aids) {
    const drop = new Set(aids);
    if (!drop.size) return 0;
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e && e.code === 'ENOENT') return 0; throw e; }
    const lines = text.split('\n').filter(Boolean);
    const keep = lines.filter((line) => { try { const v = JSON.parse(line); return !(v && drop.has(v.aid)); } catch { return true; } });
    if (keep.length === lines.length) return 0;
    const tmp = `${file}.tmp`;
    const fd = fs.openSync(tmp, 'w', 0o600); // a failure here throws with nothing written
    try {
      try { fs.writeSync(fd, keep.length ? `${keep.join('\n')}\n` : ''); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file);
    } catch (e) {
      fs.rmSync(tmp, { force: true }); // the half-written copy holds note text: it goes, and the caller hears the failure
      throw e;
    }
    return lines.length - keep.length;
  }

  return { file, add, markRestored, markVoid, state, purge };
}
