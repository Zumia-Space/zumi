// W-42 phase 5: the Skills tab's owner-only Agent view, the two cards (FABLE-SKILLS-IN-APP-PLAN section 6). The left card is "Skill theo
// việc" (the daily question first), the right card the "Kho skill của agent" library. Data: one zumi.agentSkills.read() per open; the view
// model is agent-derive.js. Every board or inventory text is set with textContent; innerHTML only ever takes the static glyph below.
import { t, getLocale } from '../../i18n.js';
import { agentView, reasonKey } from './agent-derive.js';
import { openRedoSheet } from './agent-sheet.js';

const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
const locale = () => (getLocale() === 'zh' ? 'zh-CN' : getLocale());
/** "24 Nov, 09:00" in the UI language; '' for a missing or bad time. */
export function when(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
const why = (reason) => t(`skills.agent.why.${reasonKey(reason)}`);

// ---------- card 1 parts: Skill theo việc ----------
function chipsOf(row) {
  const box = el('div', 'sk-ag-chips');
  for (const c of row.chips) {
    const chip = el('span', c.kind === 'used' ? 'sk-chip sk-ag-used' : 'sk-chip q', c.name);
    if (c.kind === 'planned') chip.title = t('skills.agent.chip.planned');
    box.appendChild(chip);
  }
  if (row.chips.some((c) => c.kind === 'planned')) box.appendChild(el('span', 'sk-ag-note q', t('skills.agent.chip.planned')));
  if (row.state === 'none_fit') box.appendChild(el('span', 'sk-chip dim', t('skills.agent.chip.noneFit')));
  if (row.state === 'unreported' && !row.chips.length) box.appendChild(el('span', 'sk-chip dim', t('skills.agent.chip.unreported')));
  return box;
}
const REPORT_KINDS = [['used', 'skills.agent.report.used'], ['planned', 'skills.agent.report.planned'], ['redo', 'skills.agent.report.redo']];
function reportsOf(row) {
  const box = el('div', 'sk-ag-reports');
  box.id = `sk-ag-rep-${row.id}`;
  box.appendChild(el('div', 'sk-ag-sub', t('skills.agent.tasks.reports')));
  if (!row.reports.length) { box.appendChild(el('div', 'mute sk-small', t('skills.agent.tasks.noReports'))); return box; }
  const list = el('ul', 'sk-ag-replist');
  for (const r of row.reports) {
    const li = el('li');
    li.append(el('div', 'mono mute sk-ag-repmeta', [when(r.at), r.by].filter(Boolean).join(' · ')));
    if (r.first) li.appendChild(el('div', 'sk-ag-first', r.first));
    for (const [k, key] of REPORT_KINDS) if (Array.isArray(r.skills[k])) li.appendChild(el('div', 'mono sk-ag-repline', `${t(key)}: ${r.skills[k].length ? r.skills[k].join(', ') : t('skills.agent.chip.noneFit')}`));
    list.appendChild(li);
  }
  box.appendChild(list);
  return box;
}
/** One task row: the toggle (code, title), the chips, the meta line with "Làm lại với skill…", the reports when unfolded. */
function taskRowEl(row, { isOpen, onToggle, onRedo }) {
  const li = el('li', `sk-ag-row${row.redo ? ' redo' : ''}`);
  const head = el('button', 'sk-ag-toggle');
  head.type = 'button';
  head.setAttribute('aria-expanded', String(isOpen));
  head.setAttribute('aria-controls', `sk-ag-rep-${row.id}`);
  head.setAttribute('aria-label', t('skills.agent.tasks.open', { task: `${row.id} ${row.title}` }));
  const chev = el('span', 'sk-ag-chev'); chev.innerHTML = CHEVRON;
  head.append(chev, el('b', 'mono sk-ag-code', row.id), el('span', 'sk-ag-title', row.title));
  head.addEventListener('click', onToggle);
  const meta = el('div', 'sk-ag-meta');
  if (row.lastAt) meta.appendChild(el('span', 'mono mute', t('skills.agent.tasks.lastReport', { date: when(row.lastAt) })));
  if (row.redo) meta.appendChild(el('span', 'sk-chip q sk-ag-redomark', t('skills.agent.redo.pending', { time: when(row.redo.at) })));
  const redo = el('button', 'ghost slim sk-ag-redo', t('skills.agent.redo.button'));
  redo.type = 'button';
  redo.addEventListener('click', onRedo);
  meta.appendChild(redo);
  li.append(head, chipsOf(row), meta);
  if (isOpen) li.appendChild(reportsOf(row));
  return li;
}

// ---------- card 2 parts: Kho skill của agent ----------
function machineLine(m) {
  const li = el('li', `sk-ag-mach ${m.status}`);
  const dot = el('i', 'sk-ag-mdot'); dot.setAttribute('aria-hidden', 'true');
  let state;
  if (m.status === 'offline') state = t('skills.agent.inv.offline', { date: when(m.since || m.scannedAt) });
  else if (m.status === 'error') state = m.scannedAt ? `${t('skills.agent.inv.error')} · ${t('skills.agent.inv.scanned', { date: when(m.scannedAt) })}` : t('skills.agent.inv.error');
  else state = m.scannedAt ? t('skills.agent.inv.scanned', { date: when(m.scannedAt) }) : t('skills.agent.inv.never');
  li.append(dot, el('b', null, m.label), el('span', 'mono mute', ` ${m.count != null ? `${m.count} · ` : ''}${state}`));
  if (m.msg) li.title = m.msg;
  return li;
}
function skillRow(s) {
  const li = el('li', `sk-ag-skill${s.quarantined ? ' quarantined' : ''}`);
  const top = el('div', 'sk-ag-stop');
  const dots = el('span', 'sk-ag-dots');
  for (const m of s.machines) {
    const d = el('i', m.on ? 'on' : '');
    const label = t(m.on ? 'skills.agent.machine.on' : 'skills.agent.machine.off', { machine: m.label });
    d.title = label; d.setAttribute('role', 'img'); d.setAttribute('aria-label', label);
    dots.appendChild(d);
  }
  top.append(el('span', 'mono sk-ag-name', s.name), dots);
  li.append(top, el('div', 'sk-ag-plain', s.plain));
  const tags = [[s.userOnly, '', 'skills.agent.tag.userOnly'], [s.quarantined, ' q', 'skills.agent.tag.quarantined'], [!s.plainOk, ' dim', 'skills.agent.tag.noPlain']].filter(([on]) => on);
  if (tags.length) { const box = el('div', 'sk-ag-tags'); for (const [, c, k] of tags) box.appendChild(el('span', `sk-chip${c}`, t(k))); li.appendChild(box); }
  return li;
}
function groupsInto(box, inv, query) {
  box.replaceChildren();
  if (!inv.ok) return;
  if (!inv.total) { box.appendChild(el('div', 'sk-empty mute', t('skills.agent.inv.empty'))); return; }
  if (!inv.matched) { box.appendChild(el('div', 'sk-empty mute', t('skills.agent.inv.noMatch', { q: query }))); return; }
  for (const g of inv.groups) {
    const sec = el('section', 'sk-ag-group');
    const ul = el('ul', 'sk-ag-skills');
    for (const s of g.rows) ul.appendChild(skillRow(s));
    sec.append(el('h3', 'sk-ag-glabel', g.other ? t('skills.agent.inv.other') : g.label), ul);
    box.appendChild(sec);
  }
}

/** Why the library card is empty. A board with no skills route answers 404: the feature is not on that board yet, not an error (muted, not the
 *  warn colour; Fable A15 MF-5). "The task card still works" only when it does. */
function unreadableLine(reason, boardOk) {
  if (reason === 'http_404') return el('div', 'mute sk-small', t('skills.agent.inv.notOnBoard'));
  const line = t('skills.agent.inv.unreadable', { why: why(reason) });
  return el('div', 'sk-ag-warn sk-small', boardOk ? `${line} ${t('skills.agent.inv.tasksStillWork')}` : line);
}

/**
 * @param {object} o
 * @param {{read(): Promise<object>, redo(input: object): Promise<object>}} o.api  zumi.agentSkills
 * @param {(read: object) => void} [o.onRead]  every answer of read() (page.js hides the switch on not_owner_build)
 * @param {() => void} o.repaint               page.js paints both cards again
 */
export function createAgentView({ api, onRead = () => {}, repaint }) {
  let read = null, loading = false, query = '', showClosed = false;
  const open = new Set();   // task ids whose reports are unfolded
  let lib = null;           // the library card's persistent parts: the search box keeps its focus while the list below it changes

  async function refresh() {
    loading = true; repaint();
    try { read = await api.read(); } catch (e) { read = { ok: false, reason: 'failed' }; console.error('agentSkills.read', e); }
    loading = false;
    onRead(read);
    repaint();
    return read;
  }
  const model = () => agentView(read, { query });
  const metaText = (inv) => (inv.ok ? (query.trim() ? `${inv.matched} / ${inv.total}` : t('skills.agent.inv.count', { n: inv.total })) : '');
  const rowEl = (row, inventory) => taskRowEl(row, {
    isOpen: open.has(row.id),
    onToggle: () => { if (open.has(row.id)) open.delete(row.id); else open.add(row.id); repaint(); },
    onRedo: () => openRedoSheet({ api, row, inventory, onSent: () => refresh() }),
  });

  function tasksFrame() {
    const f = document.createDocumentFragment();
    const v = model();
    const head = el('div', 'head');
    head.append(el('span', 'tag', t('skills.agent.tasks.title').toUpperCase()), el('span', 'sp'), el('span', 'meta', !v.ok ? '' : v.board.ok ? t('skills.agent.tasks.count', { n: v.tasks.open.length }) : '-'));
    f.appendChild(head);
    if (!read) { f.appendChild(el('div', 'mute sk-small', t('skills.agent.loading'))); return f; }
    if (!v.board.ok) f.appendChild(el('div', 'sk-ag-warn sk-small', t('skills.agent.board.off', { why: why(v.board.reason) })));
    if (v.ok && !v.tasks.open.length && v.board.ok) f.appendChild(el('div', 'sk-empty mute', t('skills.agent.tasks.empty')));
    const list = el('ul', 'sk-ag-tasks');
    for (const row of [...v.tasks.open, ...(showClosed ? v.tasks.closed : [])]) list.appendChild(rowEl(row, v.inventory));
    f.appendChild(list);
    if (v.tasks.closedCount) {
      const more = el('button', 'ghost slim sk-ag-closed', showClosed ? t('skills.agent.tasks.hideClosed') : t('skills.agent.tasks.showClosed', { n: v.tasks.closedCount }));
      more.type = 'button';
      more.setAttribute('aria-pressed', String(showClosed));
      more.addEventListener('click', () => { showClosed = !showClosed; repaint(); });
      f.appendChild(more);
    }
    f.append(el('div', 'gline'), el('div', 'mute sk-small', t('skills.agent.tasks.caption')));
    if (loading) f.appendChild(el('div', 'scan live sk-ag-busy')).appendChild(el('i'));
    return f;
  }

  function libraryFrame() {
    const v = model(), inv = v.inventory;
    if (!lib) {
      const search = el('input', 'sk-ag-search');
      search.type = 'search'; search.maxLength = 80;
      search.addEventListener('input', () => { query = search.value; const now = model().inventory; groupsInto(lib.groups, now, query); lib.meta.textContent = metaText(now); });
      lib = { search, groups: el('div', 'sk-ag-groups'), meta: el('span', 'meta') };
    }
    lib.search.placeholder = t('skills.agent.inv.search'); lib.search.setAttribute('aria-label', t('skills.agent.inv.search'));
    const f = document.createDocumentFragment();
    const head = el('div', 'head');
    lib.meta.textContent = metaText(inv);
    head.append(el('span', 'tag', t('skills.agent.inv.title').toUpperCase()), el('span', 'sp'), lib.meta);
    f.appendChild(head);
    if (!read) { f.appendChild(el('div', 'mute sk-small', t('skills.agent.loading'))); return f; }
    if (!inv.ok) { f.appendChild(unreadableLine(inv.reason, v.board.ok)); return f; }
    const machines = el('ul', 'sk-ag-machines');
    for (const m of inv.machines) machines.appendChild(machineLine(m));
    f.append(machines, lib.search, lib.groups);
    groupsInto(lib.groups, inv, query);
    return f;
  }

  return { refresh, tasksFrame, libraryFrame, lastRead: () => read };
}
