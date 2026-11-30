// W-42 phase 5: the "Làm lại với skill…" sheet (FABLE-SKILLS-IN-APP-PLAN section 6). A modal <dialog> over the app: the task, the library as a
// grouped multi-select list (pre-ticked: planned but not used; "đã dùng" tagged; quarantined disabled), one optional note line, "Gửi ghi chú".
// Send = exactly one zumi.agentSkills.redo(); the host turns it into one feedback.add note and starts nothing. The button is disabled while
// sending; the draft id makes a retry of the same picks one note. Every text is set with textContent.
import { t } from '../../i18n.js';
import { redoChoices, picked, MAX_PICK } from './agent-derive.js';

const NOTE_MAX = 300;   // the host refuses more and never cuts

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
/** A fresh draft id ([a-z0-9-]{8,40}): getRandomValues works on any page origin (randomUUID needs a secure context). */
function draftId() {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return `sk-${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;
}

/** One checkbox row: the name, "đã dùng" / "đang cách ly" tags, the plain line. A quarantined box carries data-off and never enables. */
function pickRow(it, checked) {
  const lab = el('label', `sk-ag-pick${it.disabled ? ' off' : ''}`);
  const cb = el('input'); cb.type = 'checkbox'; cb.value = it.name; cb.checked = checked;
  if (it.disabled) cb.dataset.off = '1';
  const top = el('span', 'sk-ag-picktop');
  top.appendChild(el('span', 'mono', it.name));
  if (it.used) top.appendChild(el('span', 'sk-chip', t('skills.agent.tag.used')));
  if (it.disabled) top.appendChild(el('span', 'sk-chip q', t('skills.agent.tag.quarantined')));
  const txt = el('span', 'sk-ag-picktext');
  txt.appendChild(top);
  if (it.plain) txt.appendChild(el('span', 'mute sk-small', it.plain));
  lab.append(cb, txt);
  return { lab, cb };
}
/** The grouped multi-select list (one fieldset per group) and its checkboxes. */
function pickList(choices, row, pick) {
  const list = el('div', 'sk-ag-picklist');
  const boxes = [];
  if (!choices.groups.length) list.appendChild(el('div', 'sk-empty mute', t('skills.agent.sheet.none')));
  for (const g of choices.groups) {
    const fs = el('fieldset', 'sk-ag-pickgroup');
    fs.appendChild(el('legend', null, g.other ? (choices.fallback ? row.id : t('skills.agent.inv.other')) : g.label));
    for (const it of g.items) { const { lab, cb } = pickRow(it, pick.includes(it.name)); boxes.push(cb); fs.appendChild(lab); }
    list.appendChild(fs);
  }
  return { list, boxes };
}

/**
 * @param {object} o
 * @param {{redo(input: object): Promise<{ok:boolean, reason?:string}>}} o.api
 * @param {object} o.row        agent-derive taskRow
 * @param {object} o.inventory  agent-derive inventory view
 * @param {() => void} [o.onSent]
 * @returns {HTMLDialogElement}
 */
export function openRedoSheet({ api, row, inventory, onSent = () => {} }) {
  const prev = document.activeElement;
  const choices = redoChoices(row, inventory);
  const pick = choices.groups.flatMap((g) => g.items).filter((i) => i.checked).map((i) => i.name);
  let sending = false, lastKey = null, draft = draftId(), sent = false;

  const dlg = el('dialog', 'sk-ag-sheet frame nx-skills');
  dlg.setAttribute('aria-labelledby', 'sk-ag-sheet-title');
  const head = el('div', 'head');
  const title = el('span', 'tag', t('skills.agent.sheet.title').toUpperCase()); title.id = 'sk-ag-sheet-title';
  head.append(title, el('span', 'sp'), el('span', 'meta mono', row.id));
  dlg.appendChild(head);
  dlg.appendChild(el('div', 'sk-ag-sheettask', row.title));
  dlg.appendChild(el('div', 'mute sk-small', t('skills.agent.sheet.hint')));
  if (choices.fallback) dlg.appendChild(el('div', 'sk-ag-warn sk-small', t('skills.agent.sheet.fallback')));

  const { list, boxes } = pickList(choices, row, pick);
  dlg.appendChild(list);

  const noteLab = el('label', 'sk-ag-notelab', t('skills.agent.sheet.note'));
  const note = el('input', 'sk-ag-noteinput'); note.type = 'text'; note.maxLength = NOTE_MAX; note.autocomplete = 'off';
  noteLab.appendChild(note);
  dlg.appendChild(noteLab);

  const status = el('div', 'sk-ag-status sk-small'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  const foot = el('div', 'sk-ag-foot');
  const count = el('span', 'mono mute sk-small');
  const cancel = el('button', 'ghost slim', t('skills.agent.sheet.cancel')); cancel.type = 'button';
  const send = el('button', 'primary', t('skills.agent.sheet.send')); send.type = 'button';
  foot.append(count, el('span', 'sp'), cancel, send);
  dlg.append(status, foot);

  const current = () => picked(boxes.filter((b) => b.checked).map((b) => b.value));
  function update() {
    const n = current().length;
    count.textContent = t('skills.agent.sheet.picked', { n });
    // quarantined stays off; the rest lock while sending or after the send, and an unticked box locks at the 12-pick cap
    for (const b of boxes) b.disabled = b.dataset.off === '1' || sending || sent || (!b.checked && n >= MAX_PICK);
    send.disabled = sending || sent || n === 0;
    send.textContent = sending ? t('skills.agent.sheet.sending') : t('skills.agent.sheet.send');
    note.disabled = sending || sent;
    if (n >= MAX_PICK && !sending && !sent) status.textContent = t('skills.agent.sheet.max', { n: MAX_PICK });
  }
  for (const b of boxes) b.addEventListener('change', () => { status.textContent = ''; update(); });

  async function doSend() {
    if (sending || sent) return;
    const names = current();
    if (!names.length) return;
    const key = JSON.stringify([names, note.value.trim()]);
    if (lastKey !== null && key !== lastKey) draft = draftId();   // new picks or a new note = a new note on the board; the same = a retry
    lastKey = key;
    sending = true; status.textContent = ''; update();
    let r;
    try { r = await api.redo({ task_id: row.id, names, note: note.value, draft_id: draft }); } catch { r = { ok: false, reason: 'failed' }; }
    sending = false;
    if (r && r.ok) {
      sent = true; status.classList.add('ok'); status.textContent = t('skills.agent.sheet.sent'); cancel.textContent = t('skills.agent.sheet.close'); update(); cancel.focus();
      onSent();
    } else {
      const k = `skills.agent.fail.${r && r.reason}`;
      const msg = t(k);
      status.textContent = msg === k ? t('skills.agent.fail.failed') : msg;
      update();
    }
  }
  send.addEventListener('click', doSend);
  cancel.addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => { dlg.remove(); if (prev && typeof prev.focus === 'function') prev.focus(); });

  document.body.appendChild(dlg);
  update();
  dlg.showModal();
  (boxes.find((b) => !b.disabled) || note).focus();
  return dlg;
}
