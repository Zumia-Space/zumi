// ACC-01 T16: the pure view model behind the app's "Bộ nick" panel. Every word and rule is the Studio page's, copied for parity
// (Studio src/components/acc/setsView.ts + src/lib/acc/result-text.ts at 7906f25, plus the G3 fixes of f5c801c: an unknown handle
// reads "chưa rõ tên nick", an unknown login "chưa rõ đăng nhập", a platform with no account entry "<Platform> · chưa thêm nick";
// and FABLE-G3-FIX note 1: while one set is queued, "Mở" is disabled on the other sets). Vietnamese only, like the server data it
// shows (set names, machine labels): an owner-build panel (check-ui-lang allows this one file). No DOM here: acc.js renders.

export const TEXT = Object.freeze({
  title: 'Bộ nick',
  intro: 'Máy phụ chỉ mở 1 trình duyệt một lúc. Mở bộ nào thì bài hẹn giờ của mọi bộ chờ tới khi đóng cửa sổ.',
  loading: 'Đang tải danh sách bộ nick…',
  loadFailed: 'Không tải được danh sách bộ nick. Thử tải lại.',
  noKey: 'Máy này chưa có khoá Bộ nick.',
  noKeyHint: 'Khoá do CoS cài cho máy này và được nạp khi app khởi động. Cài xong thì mở lại app.',
  reload: 'Tải lại',
  logTitle: 'Nhật ký',
  logAria: 'Nhật ký mở bộ',
  logEmpty: 'Chưa có lần mở nào.',
  proxy: 'Proxy',
  postsWaiting: 'Bài chờ',
  noPlatforms: 'chưa rõ nền tảng',
  noAccounts: 'Chưa kiểm nick.',
  studioLine: 'Xem và điều khiển qua màn hình từ xa.',
  openClose: 'Đóng cửa sổ trên máy phụ để mở bộ khác.',
  queuedBtn: 'Đang chờ…',
  sendingBtn: 'Đang gửi…',
  queuedMsg: 'Đang chờ máy phụ mở…',
  networkFail: 'Không kết nối được máy chủ. Vui lòng thử lại.',
  unknownHandle: 'chưa rõ tên nick',
  notAdded: 'chưa thêm nick',
});

const PLATFORM_LABEL = { yt: 'YouTube', x: 'X', ig: 'Instagram', threads: 'Threads', tiktok: 'TikTok' };
export const platformLabel = (p) => PLATFORM_LABEL[p] ?? p;
export const proxyLabel = (mask) => mask ?? 'không proxy';

export function loginLabel(loggedIn) {
  if (loggedIn === true) return 'đã đăng nhập';
  if (loggedIn === false) return 'bị đăng xuất';
  return 'chưa rõ đăng nhập';
}

function spanLabel(age, prefix) {
  if (age < 3600) return `${prefix}${Math.floor(age / 60)} phút trước`;
  if (age < 86400) return `${prefix}${Math.floor(age / 3600)} giờ trước`;
  return `${prefix}${Math.floor(age / 86400)} ngày trước`;
}

/** "vừa kiểm" / "kiểm N phút|giờ|ngày trước", or "chưa kiểm" when the set has no check file. */
export function checkAgeLabel(checkedUtc, nowSec) {
  if (!checkedUtc) return 'chưa kiểm';
  const checked = Date.parse(checkedUtc) / 1000;
  if (!Number.isFinite(checked)) return 'chưa kiểm';
  const age = Math.max(0, Math.floor(nowSec - checked));
  return age < 60 ? 'vừa kiểm' : spanLabel(age, 'kiểm ');
}

/** The "same nick in two sets" flag, naming each other set by its display name (falling back to the id). */
export function sameHandleNote(account, sets = []) {
  if (!account.also_in || account.also_in.length === 0) return null;
  const name = (id) => sets.find((s) => s.id === id)?.display_name ?? id;
  return `Trùng nick với bộ ${account.also_in.map(name).join(', ')}`;
}

/** One row per account, then one "<Platform> · chưa thêm nick" row per listed platform with no account entry (G3 fix 2). A set never
 *  checked (no accounts) has no rows: its card says TEXT.noAccounts. */
export function accountRows(set, nowSec, allSets = []) {
  if (!set.accounts || set.accounts.length === 0) return [];
  const rows = set.accounts.map((a) => ({
    platform: platformLabel(a.platform), handle: a.handle ?? TEXT.unknownHandle, login: loginLabel(a.logged_in),
    loggedOut: a.logged_in === false, age: checkAgeLabel(a.checked_utc, nowSec), same: sameHandleNote(a, allSets),
  }));
  const have = new Set(set.accounts.map((a) => a.platform));
  for (const p of set.platforms || []) if (!have.has(p)) rows.push({ platform: platformLabel(p), missing: true });
  return rows;
}
export const accountRowText = (r) => (r.missing ? `${r.platform} · ${TEXT.notAdded}` : `${r.platform} · ${r.handle} · ${r.login} · ${r.age}`);

/** Status precedence: offline > foreign browser > open > own browser on another set > locked > posts waiting > ready. */
export function setStatus(machine, set) {
  if (machine.offline) return { tone: 'offline', text: 'Máy phụ không phản hồi' };
  if (machine.browser === 'other') return { tone: 'busy', text: 'Bận · có trình duyệt khác' };
  if (set.open) return { tone: 'open', text: 'Đang mở' };
  if (machine.browser === 'acc') return { tone: 'busy', text: 'Bận · đang mở bộ khác' };
  if (machine.locked) return { tone: 'locked', text: 'Sẵn sàng · máy đang khoá' };
  if (set.posts_waiting > 0) return { tone: 'waiting', text: `${set.posts_waiting} bài đang chờ` };
  return { tone: 'ready', text: 'Sẵn sàng' };
}

/** Openable only when not the studio link, the spare is online, no browser is up (foreign or the agent's own), and the set is closed. */
export function canOpen(machine, set) {
  if (set.view_url) return false;
  if (machine.offline || machine.browser === 'other' || machine.browser === 'acc') return false;
  return !set.open;
}

export function openButtonLabel(machine, set) {
  if (set.view_url) return 'Mở màn hình';
  if (machine.offline) return 'Mất kết nối';
  if (machine.browser === 'other') return 'Máy phụ bận';
  if (set.open) return 'Đang mở';
  if (machine.browser === 'acc') return 'Đang mở bộ khác';
  return 'Mở';
}

/** A "Mở" tap is ignored while a request for the same set is already in flight or queued, so a double tap cannot send two. */
export const openTapBlocked = (setId, st) => st.inFlight === setId || st.queued === setId;

/** Disabled when not openable, or while ANY set is being sent or queued (G3-FIX note 1: one browser at a time, so one request). */
export function openDisabled(machine, set, { busySet = null, queuedSet = null } = {}) {
  if (set.view_url) return false;
  return !canOpen(machine, set) || busySet !== null || queuedSet !== null;
}
export function openButtonText(machine, set, { busySet = null, queuedSet = null } = {}) {
  // An open set is past "queued" whatever the local request state says (Fable T16 must-fix 1): it reads "Đang mở".
  if (queuedSet === set.id && !set.open) return TEXT.queuedBtn;
  if (busySet === set.id) return TEXT.sendingBtn;
  return openButtonLabel(machine, set);
}

/** The local queued state ends when the log carries the command OR the snapshot already shows that set open (the spare can push the
 *  open snapshot before Studio lists the result: Fable T16 must-fix 1). */
export function queuedSettled(queued, data, commands) {
  if (!queued) return false;
  if ((commands || []).some((c) => c.id === queued.id)) return true;
  return Boolean(data && data.machines.some((m) => m.sets.some((s) => s.id === queued.setId && s.open === true)));
}

/** "vừa xong" / "N phút trước" … from an age in seconds (the R1 `age_s`). */
export function secondsAgeLabel(ageS) {
  if (ageS === null || ageS === undefined) return 'một lúc trước';
  const age = Math.max(0, Math.floor(ageS));
  return age < 60 ? 'vừa xong' : spanLabel(age, '');
}

/** The machine-level warning for a stale snapshot (the server sets `offline` past its 90 s limit). */
export function machineBanner(machine) {
  if (!machine.offline) return null;
  const label = machine.label.toLowerCase();
  if (machine.sets.length === 0) return `Chưa nhận được dữ liệu từ ${label}. Anh kiểm tra ${label} đã bật và agent đang chạy chưa.`;
  return `${machine.label} không phản hồi từ ${secondsAgeLabel(machine.age_s)}. Danh sách dưới đây có thể cũ. Anh kiểm tra ${label} còn bật không.`;
}

/** A relative span for a past instant: "vừa xong" / "N phút trước" / "N giờ trước" / "N ngày trước". */
export function relativeAgeLabel(iso, nowSec) {
  if (!iso) return null;
  const at = Date.parse(iso) / 1000;
  if (!Number.isFinite(at)) return null;
  return secondsAgeLabel(nowSec - at);
}

/** The newest non-null result per set, from the R3 list (newest first), with the instant it landed. */
export function lastResultBySet(commands) {
  const out = {};
  for (const c of commands) if (c.result !== null && out[c.set] === undefined) out[c.set] = { code: c.result, at: c.done_utc || c.created_utc || null };
  return out;
}

export function lastOpenLine(latest, nowSec) {
  const age = relativeAgeLabel(latest.at, nowSec);
  return `Lần mở gần nhất${age ? ` (${age})` : ''}: ${resultText(latest.code)}`;
}

/** One actor label per log row: who opened it and from where. The agent label is self-declared, never authenticated. */
export function actorLabel(caller, surface) {
  if (caller === 'owner') return `Anh · ${surface === 'studio' ? 'web' : surface === 'mcp' ? 'MCP' : surface}`;
  if (caller === 'spare') return 'máy phụ';
  if (caller === 'unknown') return 'không rõ';
  if (caller.startsWith('agent:')) return `Agent ${caller.slice('agent:'.length)} (tự khai)`;
  return caller;
}

/** The log's set cell: the card's display name, the id when the set is no longer listed, "không rõ bộ" for the "-" Studio records
 *  on a refusal that named no set (Fable T16 r2 note; the web page still prints "-"). */
export function logSetLabel(setId, names = {}) {
  if (!setId || setId === '-') return 'không rõ bộ';
  return names[setId] ?? setId;
}

/** The R3 status word in Vietnamese; `done` has none (the result text carries it). */
export function statusLabel(status) {
  return { queued: 'đang chờ máy phụ', taken: 'máy phụ đã nhận', refused: 'từ chối', expired: 'hết hạn' }[status] ?? null;
}

/** The R3 timestamp in the viewer's own zone as "17:09 25/11"; an unparseable value falls back to the raw string. */
export function logTimeLabel(iso, timeZone) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }).formatToParts(at);
  const part = (type) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('hour')}:${part('minute')} ${part('day')}/${part('month')}`;
}

/** CONTRACT section 5 + Delta D10: the single source of the result text. */
export const RESULT_TEXT = Object.freeze({
  ok: 'Đã mở trên máy phụ',
  already_open: 'Đang mở trên máy phụ',
  other_browser_open: 'Máy phụ đang có trình duyệt khác mở, đóng nó trước',
  posting_running: 'Đang có bài đăng chạy, thử lại sau',
  machine_busy: 'Máy phụ đang bận việc nặng, thử lại sau',
  ip_mismatch: 'IP không khớp, không mở',
  webrtc: 'Lỗi WebRTC, không mở',
  low_ram: 'Máy phụ thiếu RAM',
  unknown_set: 'Không có bộ này',
  launch_failed: 'Không mở được, xem nhật ký máy phụ',
  unauthorized: 'Không có quyền',
  forbidden: 'Khoá này không được mở bộ',
  rate_limited: 'Agent mở quá nhiều lần, thử lại sau',
  not_openable: 'Bộ này mở bằng màn hình từ xa',
  agent_offline: 'Máy phụ không phản hồi',
  expired: 'Hết hạn, bấm lại',
});
export function resultText(code) {
  if (!code) return '';
  return Object.prototype.hasOwnProperty.call(RESULT_TEXT, code) ? RESULT_TEXT[code] : 'Không rõ kết quả';
}

/** The page-level load error: only "no key on this machine" differs from the web's one line (AUTH-PLAN section 2). */
export const loadErrorText = (code) => (code === 'no_key' ? TEXT.noKey : TEXT.loadFailed);
/** The card line after a refused or failed "Mở". */
export function openErrorText(outcome) {
  if (outcome && outcome.result) return resultText(outcome.result) || `Không mở được (${outcome.result})`;
  return outcome && outcome.error === 'no_key' ? TEXT.noKey : TEXT.networkFail;
}
