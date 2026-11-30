// ACC-01 T16: the "Bộ nick" panel (OWNER BUILD ONLY): the Studio page's set list, its "Mở" button and its open log, inside the app.
// Data comes from the host (zumi.acc.*: tauri/sidecar/acc-host.mjs, the Studio API with the owner app key); the page never sees the key
// and never builds a URL. Every word and rule lives in acc-view.js (copied from the Studio page for parity). DOM nodes and textContent
// only: set names, handles and labels are server data, never markup. Polls every 10 s while the panel is on screen (the web page's rate).
import {
  TEXT, accountRows, actorLabel, lastOpenLine, lastResultBySet, loadErrorText, logSetLabel, logTimeLabel, machineBanner, openButtonText,
  openDisabled, openErrorText, openTapBlocked, platformLabel, proxyLabel, queuedSettled, resultText, setStatus, statusLabel,
} from './acc-view.js';

const POLL_MS = 10_000;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

/**
 * @param {{ zumi: object, info: object }} o
 * @returns {null | { refresh: () => Promise<void> }}
 */
export function initAcc({ zumi, info }) {
  const tab = document.querySelector('.tab[data-tab="acc"]');
  const panel = document.getElementById('tab-acc');
  if (!tab || !panel) return null;
  // Owner build only: the flavour says so AND the host has the acc bridge (the Tauri owner sidecar). Electron and public: no tab.
  const owner = Boolean(info && info.ownerAdmin === true && info.publicBuild !== true);
  if (!owner || !zumi || !zumi.acc) { tab.hidden = true; return null; }
  tab.hidden = false;
  tab.title = TEXT.title;
  tab.querySelector('span').textContent = TEXT.title;
  const api = zumi.acc;

  const st = { data: null, commands: [], loadError: null, message: '', busySet: null, queuedSet: null, queued: null, inFlight: null, result: null, nowSec: Math.floor(Date.now() / 1000) };

  panel.replaceChildren();
  const bar = el('header', 'toolbar acc-toolbar');
  const title = el('span', 'title', TEXT.title); title.id = 'acc-title';
  const reload = el('button', 'ghost slim', TEXT.reload); reload.id = 'acc-reload'; reload.type = 'button';
  bar.append(title, el('span', 'spacer'), reload);
  const scroll = el('div', 'acc-scroll');
  const main = el('div', 'acc-main'); main.id = 'acc-body';
  scroll.append(main);
  panel.append(bar, scroll);

  function card(machine, set, lastBySet, allSets) {
    const c = el('article', 'acc-card'); c.dataset.set = set.id;
    const head = el('div', 'acc-card-head');
    const names = el('div', 'acc-names');
    names.append(el('h3', 'acc-name', set.display_name), el('p', 'acc-id', set.id));
    head.append(names);
    c.append(head);
    if (set.view_url) {
      // The studio set: one grey line and the screen link (the us2 browser state is not probed in v1, CONTRACT section 2).
      c.append(el('p', 'acc-line', TEXT.studioLine));
      const b = el('button', 'acc-open primary', openButtonText(machine, set)); b.type = 'button';
      b.addEventListener('click', () => { api.openView(set.id); });
      c.append(b);
      return c;
    }
    const status = setStatus(machine, set);
    const badge = el('span', `acc-badge ${status.tone}`, status.text);
    head.append(badge);
    const chips = el('div', 'acc-chips');
    if (!set.platforms.length) chips.append(el('span', 'acc-line', TEXT.noPlatforms));
    for (const p of set.platforms) chips.append(el('span', 'acc-chip', platformLabel(p)));
    c.append(chips);
    const dl = el('dl', 'acc-facts');
    for (const [k, v] of [[TEXT.proxy, proxyLabel(set.proxy_mask)], [TEXT.postsWaiting, String(set.posts_waiting)]]) {
      const d = el('div'); d.append(el('dt', null, k), el('dd', null, v)); dl.append(d);
    }
    c.append(dl);
    const rows = accountRows(set, st.nowSec, allSets);
    if (!rows.length) c.append(el('p', 'acc-line', TEXT.noAccounts));
    else {
      const ul = el('ul', 'acc-accounts');
      for (const r of rows) {
        const li = el('li', 'acc-acct');
        if (r.missing) li.append(el('span', 'acc-plat', r.platform), ` · ${TEXT.notAdded}`);
        else {
          li.append(el('span', 'acc-plat', r.platform), ` · ${r.handle} · `, el('span', `acc-login${r.loggedOut ? ' bad' : ''}`, r.login), ` · ${r.age}`);
          if (r.same) li.append(el('span', 'acc-same', r.same));
        }
        ul.append(li);
      }
      c.append(ul);
    }
    const latest = lastBySet[set.id];
    if (latest) c.append(el('p', 'acc-line', lastOpenLine(latest, st.nowSec)));
    if (st.result && st.result.setId === set.id) {
      const p = el('p', `acc-result ${st.result.tone}`, st.result.text);
      p.setAttribute('role', st.result.tone === 'error' ? 'alert' : 'status');
      c.append(p);
    }
    if (status.tone === 'open') c.append(el('p', 'acc-line', TEXT.openClose));
    const b = el('button', 'acc-open', openButtonText(machine, set, st)); b.type = 'button';
    const off = openDisabled(machine, set, st);
    b.disabled = off;
    // Web tones: the set being sent stays primary at reduced opacity; any other disabled button is grey.
    b.classList.add(st.busySet === set.id ? 'sending' : off ? 'off' : 'primary');
    b.addEventListener('click', () => { handleOpen(set.id); });
    c.append(b);
    return c;
  }

  function logList() {
    const sec = el('section', 'acc-log'); sec.id = 'acc-log'; sec.setAttribute('aria-label', TEXT.logAria);
    sec.append(el('h2', 'acc-h2', TEXT.logTitle));
    if (!st.commands.length) { sec.append(el('p', 'acc-line', TEXT.logEmpty)); return sec; }
    const names = Object.fromEntries((st.data ? st.data.machines.flatMap((m) => m.sets) : []).map((s) => [s.id, s.display_name]));
    const ul = el('ul', 'acc-log-list');
    for (const cmd of st.commands) {
      const li = el('li', 'acc-log-row');
      const who = el('div', 'acc-log-who');
      who.append(el('span', 'acc-log-time', logTimeLabel(cmd.created_utc)), el('span', 'acc-log-set', logSetLabel(cmd.set, names)), el('span', 'acc-log-actor', actorLabel(cmd.caller, cmd.surface)));
      li.append(who);
      const s = statusLabel(cmd.status); const r = resultText(cmd.result);
      if (s || r) {
        const what = el('div', 'acc-log-what');
        if (s) what.append(el('span', 'acc-log-status', s));
        if (r) what.append(el('span', 'acc-log-result', r));
        li.append(what);
      }
      ul.append(li);
    }
    sec.append(ul);
    return sec;
  }

  function render() {
    const keepTop = scroll.scrollTop;
    main.replaceChildren();
    if (!st.data) {
      const msg = st.loadError ? loadErrorText(st.loadError) : TEXT.loading;
      main.append(el('p', `acc-load${st.loadError ? ' bad' : ''}`, msg));
      if (st.loadError === 'no_key') main.append(el('p', 'acc-load-hint', TEXT.noKeyHint));
      return;
    }
    main.append(el('p', 'acc-intro', TEXT.intro));
    if (st.message) { const p = el('p', 'acc-message', st.message); p.setAttribute('role', 'alert'); main.append(p); }
    const lastBySet = lastResultBySet(st.commands);
    const allSets = st.data.machines.flatMap((m) => m.sets);
    for (const m of st.data.machines) {
      const sec = el('section', 'acc-machine'); sec.setAttribute('aria-label', m.label);
      sec.append(el('h2', 'acc-h2', m.label));
      const banner = machineBanner(m);
      if (banner) { const p = el('p', 'acc-banner', banner); p.setAttribute('role', 'status'); sec.append(p); }
      const grid = el('div', 'acc-grid');
      for (const s of m.sets) grid.append(card(m, s, lastBySet, allSets));
      sec.append(grid);
      main.append(sec);
    }
    main.append(logList());
    scroll.scrollTop = keepTop;
  }

  let loading = null;
  async function refresh() {
    if (loading) return loading;
    loading = (async () => {
      const [sets, log] = await Promise.all([api.sets(), api.log(50)]).catch(() => [{ ok: false, error: 'network' }, { ok: false, error: 'network' }]);
      st.nowSec = Math.floor(Date.now() / 1000);
      if (sets && sets.ok && log && log.ok) {
        st.data = sets.body; st.commands = log.commands; st.message = ''; st.loadError = null;
        if (queuedSettled(st.queued, st.data, st.commands)) { st.queued = null; st.queuedSet = null; st.result = null; }
      } else {
        const code = (sets && !sets.ok && sets.error) || (log && !log.ok && log.error) || 'network';
        if (st.data) st.message = loadErrorText(code); else st.loadError = code;
      }
      render();
    })().finally(() => { loading = null; });
    return loading;
  }

  async function handleOpen(setId) {
    if (openTapBlocked(setId, { inFlight: st.inFlight, queued: st.queuedSet })) return;
    st.inFlight = setId; st.busySet = setId; st.message = ''; st.result = null; st.queued = null;
    render();
    try {
      const r = await api.open(setId);
      if (r && r.ok) { st.queued = { setId, id: r.id }; st.queuedSet = setId; st.result = { setId, text: TEXT.queuedMsg, tone: 'neutral' }; }
      else st.result = { setId, text: openErrorText(r), tone: r && r.result === 'already_open' ? 'neutral' : 'error' };
    } catch {
      st.result = { setId, text: TEXT.networkFail, tone: 'error' };
    } finally {
      st.inFlight = null; st.busySet = null;
      await refresh();
    }
  }

  reload.addEventListener('click', () => { refresh(); });
  tab.addEventListener('click', () => { refresh(); });
  const onScreen = () => panel.classList.contains('active') && document.visibilityState !== 'hidden';
  setInterval(() => { if (onScreen()) refresh(); }, POLL_MS);
  render();
  return { refresh };
}
