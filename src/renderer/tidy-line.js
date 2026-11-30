// The nightly memory tidy-up's one line in the chat block (T-31 alpha.16 L2, FABLE-ORCA-LEARN-PLAN 4.2 step 5): "Last night Zumi tidied your
// memory: 4 set aside, 1 merged. View · Undo". Shown once, the next time the Zumi tab shows, never spoken; a run that changed nothing says nothing.
// The host keeps which run was shown (memory.tidy.set({ seen })), so a restart does not show it again. View opens Brain on the Memory tab (next UI
// only); Undo is the same memory.tidy.undo the Memory tab's group uses. It sits in the chat block (footer.composer), never under the 3D room.
// Built here, not in index.html, like agent-chat.js: a host without zumi.memory.tidy shows nothing. Text is set with textContent only.
import { t as i18nT } from './i18n.js';

/** True where the host has the tidy-up's API (the Tauri host). */
const tidyLineAvailable = (zumi) => Boolean(zumi && zumi.memory && zumi.memory.tidy && typeof zumi.memory.tidy.status === 'function' && typeof zumi.memory.tidy.set === 'function' && typeof zumi.memory.tidy.undo === 'function');

/** Wires #tidy-line into the chat block. Returns { check } (shows the line when the host has a notice) or null. */
export function initTidyLine(zumi, $, { doc = typeof document === 'undefined' ? null : document, t = i18nT, canView = false } = {}) {
  if (!doc || !tidyLineAvailable(zumi) || $('tidy-line')) return null;
  const composer = doc.querySelector('footer.composer');
  const msg = $('msg');
  if (!composer || !msg) return null;
  const tidy = zumi.memory.tidy;
  const node = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const line = node('div', 'tidy-line'); line.id = 'tidy-line'; line.hidden = true; line.setAttribute('role', 'status');
  const text = node('span', 'tidy-line-text', '');
  const view = node('button', 'ghost slim', t('chat.tidy.view')); view.type = 'button'; view.dataset.act = 'view';
  const undo = node('button', 'ghost slim', t('chat.tidy.undo')); undo.type = 'button'; undo.dataset.act = 'undo';
  line.append(text, view, undo);
  composer.insertBefore(line, msg);
  let run = null;
  let checking = false;

  async function check() {
    if (checking || !line.hidden) return;
    checking = true;
    try {
      let st = null;
      try { st = await tidy.status(); } catch { st = null; }
      const n = st && st.notice;
      if (!n || typeof n.run !== 'string' || !n.counts || !n.counts.archived) return;
      run = n.run;
      text.textContent = t('chat.tidy.line', { archived: n.counts.archived, merged: n.counts.merged || 0 });
      view.hidden = !canView; // View needs Brain, the next UI's (the app passes its build flag); without it the line keeps Undo only
      undo.hidden = false;
      line.hidden = false;
      try { await tidy.set({ seen: run }); } catch { /* not marked: it may show once more next time, nothing else */ }
    } finally { checking = false; }
  }

  view.addEventListener('click', () => {
    const tab = doc.querySelector('.tab[data-next="brain"]');
    if (tab) tab.click();
    const memoryTab = doc.querySelector('.nb-tab[data-tab="memory"]'); // Brain's tabs exist from its start (brain.js), shown or not
    if (memoryTab) memoryTab.click();
    line.hidden = true;
  });
  undo.addEventListener('click', async () => {
    if (!run) return;
    undo.disabled = true;
    let r = null;
    try { r = await tidy.undo(run); } catch (e) { r = { ok: false, error: (e && e.message) || String(e) }; }
    undo.disabled = false;
    text.textContent = r && r.ok ? t('chat.tidy.undone', { n: r.restored || 0 }) : t('chat.tidy.undoFail', { error: (r && r.error) || 'unknown' });
    view.hidden = true; undo.hidden = true;
  });
  // "the next time the Zumi tab shows": at start (the Zumi tab is the first one) and on every return to it
  doc.addEventListener('zumi:tab', (e) => { if (e && e.detail === 'zumi') check(); });
  check();
  return { check };
}
