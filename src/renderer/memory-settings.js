// Settings > App > Advanced: the Memory switch (T-31-MAUS R6c C item 1). Memory is part of the product and is ON until the person
// turns it off here (the host answers `enabled: true` when nothing was ever saved; the choice is saved by the click, nowhere else).
// The switch used to sit on the Memory tab; the owner's ruling of 19-11 moved it here. The card exists in index.html, hidden, and is
// shown only where the host has the memory API (the Tauri build); Electron keeps it hidden. Text is set with textContent only.
// alpha.16 L2: the nightly tidy-up's switch sits under it (#mem-tidy-row, shown only where the host has zumi.memory.tidy), with one line: when it last
// ran, why it is paused, or that without an own AI key only exact duplicates are tidied.
import { t, onLocaleChange, getLocale } from './i18n.js';

/** True where the host has the memory API. */
export const memorySettingsAvailable = (zumi) => Boolean(zumi && zumi.memory && typeof zumi.memory.status === 'function' && typeof zumi.memory.setEnabled === 'function');

const whenText = (ms) => { const d = new Date(ms); return Number.isFinite(ms) && !Number.isNaN(d.getTime()) ? new Intl.DateTimeFormat(getLocale() === 'zh' ? 'zh-CN' : getLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d) : ''; };
/** The tidy line from tidy.status: a pause says why first; then the last run (or none yet); then the no-model note. */
const tidyText = (st) => [
  st.paused ? t('settings.mem.tidyPaused', { why: st.pauseWhy || '-' }) : '',
  Number.isFinite(st.lastCheckedAt) ? t('settings.mem.tidyLast', { when: whenText(st.lastCheckedAt) }) : t('settings.mem.tidyNever'),
  st.model === false ? t('settings.mem.tidyNoModel') : '',
].filter(Boolean).join(' ');

/** Wires #mem-tidy-row / #mem-tidy / #mem-tidy-note (alpha.16 L2). Returns refresh() (a no-op without the tidy API: the row stays hidden). */
function initTidySwitch(zumi, $) {
  const row = $('mem-tidy-row'), box = $('mem-tidy'), line = $('mem-tidy-note');
  const tidy = zumi.memory.tidy;
  if (!row || !box || !line || !tidy || typeof tidy.status !== 'function' || typeof tidy.set !== 'function') return async () => {};
  async function refresh() {
    let st = null;
    try { st = await zumi.memory.tidy.status(); } catch { st = null; } // a status that cannot be read hides the row, like the card above
    row.hidden = !st;
    if (!st) return;
    box.checked = st.enabled !== false;
    line.textContent = tidyText(st);
  }
  box.addEventListener('change', async () => {
    const want = Boolean(box.checked);
    try {
      const r = await zumi.memory.tidy.set({ enabled: want });
      if (r && r.ok === false) throw new Error(r.error || 'failed');
    } catch (e) {
      box.checked = !want; // the host did not take it: show what is true
      line.textContent = t('settings.mem.tidySaveFail', { error: (e && e.message) || String(e) });
      return;
    }
    await refresh();
  });
  return refresh;
}

/** Wires #memory-card / #mem-enabled / #mem-note. Returns { refresh } or null without the API (the card stays hidden). */
export function initMemorySettings(zumi, $) {
  const card = $('memory-card');
  const box = $('mem-enabled');
  const note = $('mem-note');
  const where = $('mem-where'); // the folder, in words (filled from status.dir; absent from an older page: skipped)
  if (!card || !box || !note || !memorySettingsAvailable(zumi)) return null;
  const refreshTidy = initTidySwitch(zumi, $);
  const say = (text) => { note.textContent = text; };
  let dir = '';
  const paintWhere = () => { if (where) where.textContent = dir ? t('settings.mem.where', { dir }) : ''; };

  async function refresh() {
    let s = null;
    try { s = await zumi.memory.status(); } catch { s = null; }
    if (!s) { card.hidden = true; return null; }
    card.hidden = false;
    box.checked = Boolean(s.enabled);
    box.disabled = Boolean(s.unavailable);
    dir = typeof s.dir === 'string' ? s.dir : '';
    paintWhere();
    say(s.unavailable ? t('brain.mem.unavailable') : '');
    await refreshTidy();
    return s;
  }

  box.addEventListener('change', async () => {
    const want = Boolean(box.checked);
    say('');
    try {
      const r = await zumi.memory.setEnabled(want);
      if (r && r.ok === false) throw new Error(r.error || 'failed');
    } catch (e) {
      box.checked = !want; // the host did not take it: show what is true
      say(t('settings.mem.saveFail', { error: (e && e.message) || String(e) }));
      return;
    }
    await refresh();
  });

  if (typeof onLocaleChange === 'function') onLocaleChange(() => { paintWhere(); refreshTidy(); }); // these lines are filled here, not by data-i18n: follow the language
  refresh();
  return { refresh };
}
