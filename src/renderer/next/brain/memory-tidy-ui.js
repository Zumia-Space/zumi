// The nightly memory tidy-up on the Memory tab (T-31 alpha.16 L2, FABLE-ORCA-LEARN-PLAN 4.5): the journal rows of one run under ONE header with
// one "Undo this tidy-up", the rows of the archived list ("Set aside") with Restore, and the words of "Tidy now" and of an undo. DOM builders and
// pure helpers only: memory-list.js owns the state and every host call. Text is set with textContent only (el()).
// Host API (inventory memory.tidy.*, memory.archived, memory.unarchive): tidy.status() -> { recent:[{ run, at, counts, undoneAt }], ... },
// tidy.run(), tidy.undo(run), archived() -> { items:[{ aid, text, createdAt, archivedAt, reason }] }, unarchive(aid).
import { t, getLocale } from '../../i18n.js';
import { el, whenText } from './dom.js';

export const tidyAvailable = (mem) => Boolean(mem && mem.tidy && typeof mem.tidy.status === 'function' && typeof mem.tidy.undo === 'function');
export const archiveAvailable = (mem) => Boolean(mem && typeof mem.archived === 'function' && typeof mem.unarchive === 'function');

const countsText = (c) => t('brain.mem.tidy.counts', { archived: (c && c.archived) || 0, merged: (c && c.merged) || 0 });

/** Journal rows (newest first) -> entries in the same order: a row, or { run, rows } for the rows of one tidy run, placed where its newest row is. */
export function groupJournal(rows) {
  const out = [];
  const groups = new Map();
  for (const j of rows) {
    if (j && j.via === 'tidy' && typeof j.run === 'string' && j.run) {
      if (!groups.has(j.run)) { const g = { run: j.run, rows: [] }; groups.set(j.run, g); out.push(g); }
      groups.get(j.run).rows.push(j);
    } else out.push(j);
  }
  return out;
}

/**
 * One run: <details> closed, its summary "Tidy-up · <when> · N set aside, M merged" and either "Undo this tidy-up" (a run the host still lists
 * and has not undone) or "Undone"; opened, each change as the journal draws it (jrow).
 */
export function tidyGroup(g, recent, { jrow, onUndo }) {
  const rec = recent.get(g.run) || null;
  const box = el('details', 'nb-tidy-group'); box.dataset.run = g.run;
  const head = el('summary', 'nb-tidy-head');
  head.appendChild(el('span', 'nb-chip nb-ai-chip', t('brain.mem.tidy.head')));
  const when = whenText(rec ? rec.at : g.rows[g.rows.length - 1].at, getLocale());
  if (when) head.appendChild(el('span', 'nb-when', when));
  const counts = rec ? rec.counts : { archived: g.rows.filter((j) => j.kind === 'archived').length, merged: 0 };
  head.appendChild(el('span', 'nb-tidy-counts', countsText(counts)));
  head.appendChild(el('span', 'nb-sp'));
  if (rec && !rec.undoneAt) {
    const undo = el('button', 'nb-toggle nb-tidy-undo', t('brain.mem.tidy.undo')); undo.type = 'button';
    // a button inside <summary> would also open or close the group: the click is the undo only
    undo.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onUndo(g.run); });
    head.appendChild(undo);
  } else if (rec && rec.undoneAt) head.appendChild(el('span', 'nb-chip', t('brain.mem.tidy.undone')));
  box.appendChild(head);
  const list = el('div', 'nb-list'); list.setAttribute('role', 'list');
  for (const j of g.rows) list.appendChild(jrow(j));
  box.appendChild(list);
  return box;
}

/** One archived note: why it was set aside, when, its text, and Restore. */
export function archivedRow(a, { onRestore }) {
  const r = el('div', 'nb-mem nb-archived'); r.dataset.aid = String(a.aid); r.setAttribute('role', 'listitem');
  const top = el('div', 'nb-step-top');
  const reason = ['duplicate', 'merged', 'superseded'].includes(a.reason) ? a.reason : 'merged';
  top.appendChild(el('span', 'nb-chip', t(`brain.mem.reason.${reason}`)));
  const when = whenText(a.archivedAt, getLocale());
  if (when) top.appendChild(el('span', 'nb-when', when));
  top.appendChild(el('span', 'nb-sp'));
  const restore = el('button', 'nb-toggle nb-restore', t('brain.mem.restore')); restore.type = 'button'; restore.setAttribute('aria-label', t('brain.mem.restoreAria'));
  restore.addEventListener('click', () => onRestore(a.aid));
  top.appendChild(restore);
  r.append(top, el('p', 'nb-text', typeof a.text === 'string' ? a.text : ''));
  return r;
}

/** The status line after "Tidy now": what the run did, nothing, or why it did not finish. */
export function tidyRunNote(r) {
  if (!r || r.ok === false || !r.counts) return t('brain.mem.tidyFail', { error: (r && r.error) || 'unknown' });
  return r.counts.archived ? t('brain.mem.tidyDone', { archived: r.counts.archived, merged: r.counts.merged || 0 }) : t('brain.mem.tidyNothing');
}

/** The status line after an undo of a run: how many came back (and a merged note kept because it was edited), already undone, or the error. */
export function tidyUndoNote(r) {
  if (r && r.ok) return [t('brain.mem.tidy.undoneNote', { n: r.restored || 0 }), Array.isArray(r.keptMerged) && r.keptMerged.length ? t('brain.mem.tidy.keptMerged') : ''].filter(Boolean).join(' ');
  if (r && r.error === 'already_undone') return t('brain.mem.tidy.undoGone');
  return t('brain.mem.tidyFail', { error: (r && r.error) || 'unknown' });
}
