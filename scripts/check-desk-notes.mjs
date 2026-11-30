// T-31-DESK P5 (PLAN-P5-NOTES, CoS gate 24-11): Zumi speaks the important progress notes, and shows client news in full.
//   A. J-05 hoi-thu-bao (GATE-OPUS R3): a note item is an attention.fyi entry, as the server lists it (the server parses NÓI[cls]:, see
//      serverFyi below for the served shape); a marked message the server did not list is not a note, an unknown class is not a note
//   B. churn guard: a second note of the same task and class within 20 minutes of the last SPOKEN one is shown, not spoken
//   C. the memo keeps the guard across a restart; the same read repeats nothing
//   D. a client note speaks only the fixed line; money in a note line is masked
//   E. owner bug 24-11 (zumi-ui-anh-2411.png): a client item is never spoken, but its own words are SHOWN (bubble line, subtitle, card title),
//      money-masked as before; an internal item keeps its NÓI line
//   F. the scheduler: a note in quiet hours is a subtitle even with talkAsksBreakQuiet on; held notes released together (speech cut 25-11,
//      "anh must hear every item") are announced "Có N việc mới" and then each is said whole, in order, decisions and notes alike
//   G. the bubble's open text drops the NÓI[...] marker line as it drops NÓI:
//   H. GATE-OPUS-P5 S1: a shown line keeps its start across an in-word dot ("500.000 đồng" is one word, not a sentence end)
//   I. GATE-OPUS-P5 S2: money is masked BEFORE any cut, so a cut between the number and its unit never shows or speaks a bare amount
//   J. GATE-OPUS-P5 item 4 (privacy, shipped builds): a client task's status line (park/stuck, J-05 hoi-thu-bao) speaks only the fixed line,
//      never its title
//   node scripts/check-desk-notes.mjs   (exit 1 on any failure)
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); } };
async function load(rel) {
  try { return await import(new URL(rel, import.meta.url)); } catch (e) { ok(false, `module ${rel} loads`, (e && e.message) || String(e)); return null; }
}
const feedMod = await load('../src/main/desk-feed.mjs');
const hostMod = await load('../src/main/desk-host.mjs');
const schedMod = await load('../src/main/speech-scheduler.mjs');
const coreMod = await load('../src/main/agent-core.mjs');
const bubbleMod = await load('../src/renderer/desk-bubbles.js');

const FIXED = 'Có tin mới ở một việc của khách, anh xem chữ trên màn hình nhé.';
const CLIENTS = { prefixes: ['C-', '3K-', 'R-', 'PAY-'], codes: [], names: ['Orvik'], fixedLine: FIXED };
const TASKS = [{ id: 'T-31-DESK', title: 'Zumi đọc bàn tiếp anh' }, { id: 'V-03', title: 'Video H3 trên Colab' }, { id: 'C-59', title: 'Nhận tài liệu từ sếp lên bảng' }];
const T0 = Date.parse('2026-11-24T08:00:00.000Z');
const at = (min) => new Date(T0 + min * 60_000).toISOString();
const coord = (id, task, kind, body, min, extra = {}) => ({ id, task_id: task, kind, author: { name: 'coordinator', role: 'coordinator' }, body, ts: at(min), ...extra });
const owner = (id, task, body, min) => ({ id, task_id: task, kind: 'note', author: { name: 'anh', role: 'owner' }, body, ts: at(min) });
// What the board serves as attention.fyi for these messages: the server's own rule, views.mjs ownerAttention fyi loop + noteLineOf (server
// J-05-hoi-thu-bao ccd0a23): a coordinator reply/cos-report on a live task, not a system record, not a reply to anh, within 24 h, whose first
// NÓI[giao|xong|chan|sai]: line gives the text. Nothing else: no "CoS:" hand-off filter and no 240 cap (GATE-OPUS code gate G4: alpha.16 had
// them in the app; R3 moved the rule to the server without them). The fixture messages are all live and recent, so the two clock/row rules
// need no stand-in. The app itself never parses the marker (check-desk-labels R3). Drift guard: FYI_RULE_SHA below.
function serverFyi(messages) {
  const byId = new Map(messages.map((m) => [m.id, m]));
  return messages.flatMap((m) => {
    if (m.author?.role !== 'coordinator' || !['reply', 'cos-report'].includes(m.kind) || m.class === 'system') return [];
    if (m.reply_to && byId.get(m.reply_to)?.author?.role === 'owner') return [];
    const hit = String(m.body).split('\n').map((l) => l.normalize('NFC').trim().match(/^NÓI\[([a-z]+)\]:(.*)$/u)).find((x) => x && ['giao', 'xong', 'chan', 'sai'].includes(x[1]));
    return hit ? [{ kind: 'note', id: m.id, task_id: m.task_id, text: hit[2].trim(), note_class: hit[1], since: m.ts, rev: 1 }] : [];
  });
}
// sha256 (first 16 hex) of the server's rule text this stub mirrors: noteLineOf + the fyi loop of src/views.mjs at ccd0a23. Once the vendored
// board holds that code (G4 re-pin), the stub is pinned to it: a server change to the rule turns this check red until the stub follows.
const FYI_RULE_SHA = '5e143f1e179426e6';
{
  const v = fs.readFileSync(new URL('../vendor/laneboard/src/views.mjs', import.meta.url), 'utf8');
  const a1 = v.indexOf('  const fyi = [];'), b1 = v.indexOf('  for (const list of [waiting, paused, fyi]) {'), n1 = v.indexOf('export function noteLineOf');
  if (a1 < 0 || b1 < a1 || n1 < 0) console.log('SKIP G4 drift pin: the vendored board predates attention.fyi (re-pin to the gated server pending)');
  else {
    const n2 = v.indexOf('\n}\n', n1) + 3;
    const sha = crypto.createHash('sha256').update(v.slice(n1, n2) + v.slice(a1, b1)).digest('hex').slice(0, 16);
    ok(sha === FYI_RULE_SHA, 'G4 drift pin: the vendored server fyi rule is the one serverFyi mirrors', { sha, want: FYI_RULE_SHA });
  }
}
const st = (messages, waiting = []) => ({ tasks: TASKS, messages, attention: { waiting, fyi: serverFyi(messages) } });
const keys = (list) => (list || []).map((i) => i.key);
const GIAO = 'CoS đã giao việc dựng bản mới cho Bot A, sẽ kiểm lại khi bản dựng chạy xong.';
const SCRATCH_ROOT = process.env.DESK_NOTES_TMP || path.join(import.meta.dirname, '..', 'out', 'desk-notes-tmp'); // inside the (ignored) out/ of the tree, never C:
const scratchDir = (tag) => fs.mkdtempSync(path.join(SCRATCH_ROOT, `${tag}-`));
fs.mkdirSync(SCRATCH_ROOT, { recursive: true });

const S0 = [coord('fb-1', 'V-03', 'reply', 'Bản cũ', 0)];
const S1 = [...S0,
  coord('fb-10', 'T-31-DESK', 'reply', `Báo cáo dài cho CoS\nNÓI[giao]: ${GIAO}`, 1),
  coord('fb-11', 'V-03', 'cos-report', 'Tiến độ\nNÓI[chan]: Việc dựng video đang bị chặn vì máy phụ tắt.', 2),
  coord('fb-12', 'V-03', 'reply', 'Không có dòng nói', 3),
  coord('fb-13', 'V-03', 'reply', 'x\nNÓI: một câu hỏi thường', 4),
  coord('fb-14', 'V-03', 'reply', 'x\nNÓI[recheck]: chạy lại lần ba', 5),
  owner('fb-15', 'V-03', 'anh viết\nNÓI[giao]: giả', 6),
  coord('fb-16', 'V-03', 'receipt', 'Đổi: a\nNÓI[xong]: biên nhận', 7),
  coord('fb-17', 'V-03', 'reply', 'tự động\nNÓI[sai]: hệ thống', 8, { class: 'system' }),
  coord('fb-18', 'V-03', 'reply', 'CoS: chuyển cho CoS\nNÓI[sai]: bàn giao nội bộ', 9), // G4: listed (the server has no "CoS:" filter); class sai keeps B's churn cases apart
  owner('fb-19o', 'V-03', 'anh hỏi', 10),
  coord('fb-19', 'V-03', 'reply', 'Trả lời anh\nNÓI[xong]: trả lời', 11, { reply_to: 'fb-19o' }),
  coord('fb-20', 'K-01', 'reply', `dài\nNÓI[xong]: ${'a'.repeat(241)}`, 10), // G4: listed (no 240 cap on the server); its own task, before fb-30
];

if (feedMod) {
  const { deskFeed, speakable } = feedMod;
  // ---------- A ----------
  const base = deskFeed(st(S0), null);
  const r1 = deskFeed(st(S1), base.memo);
  const notes = r1.fresh.filter((i) => i.kind === 'note');
  // GATE-OPUS code gate G4: the server's fyi (views.mjs ownerAttention) has no "CoS:" hand-off filter and no 240 cap, so the app sees fb-18 and fb-20 too.
  ok(JSON.stringify(keys(notes)) === JSON.stringify(['fb-10', 'fb-11', 'fb-18', 'fb-20']), 'A notes: exactly what the server lists in fyi: the marked say/result replies (a "CoS:" hand-off and a long line included) and the marked progress post', keys(r1.fresh));
  const n10 = notes.find((i) => i.key === 'fb-10');
  ok(Boolean(n10) && n10.note_class === 'giao' && n10.say === `Báo: ${GIAO}` && n10.say_src === 'author' && n10.text === GIAO && n10.reply_to === null && n10.ask === null && n10.task_title === 'Zumi đọc bàn tiếp anh', 'A notes: a note carries its class, the server line labelled Báo as say, the line as text and the task title', n10);
  const unlisted = deskFeed({ ...st(S1), attention: { waiting: [], fyi: serverFyi(S1).filter((w) => w.id !== 'fb-11') } }, base.memo);
  ok(!keys(unlisted.fresh).includes('fb-11'), 'A notes (R3): a marked message the server did not list in fyi is not a note', keys(unlisted.fresh));
  const badClass = deskFeed({ ...st(S0), attention: { waiting: [], fyi: [{ kind: 'note', id: 'fb-x', task_id: 'V-03', text: 'x', note_class: 'recheck', since: at(1) }] } }, base.memo);
  ok(badClass.fresh.length === 0, 'A notes: an fyi entry with an unknown class is not a note', keys(badClass.fresh));
  ok(notes.find((i) => i.key === 'fb-11')?.note_class === 'chan', 'A notes: a cos-report marked chan is a chan note');
  ok(r1.speak.includes('fb-10') && r1.speak.includes('fb-11'), 'A notes: both are spoken', r1.speak);
  ok(r1.fresh.find((i) => i.key === 'fb-19')?.kind === 'reply', 'A notes: a reply to anh stays a reply item even with a marker', keys(r1.fresh));
  ok(!r1.fresh.some((i) => ['fb-12', 'fb-13', 'fb-14', 'fb-15', 'fb-16', 'fb-17'].includes(i.key)), 'A notes: no marker, plain NÓI:, unknown class, owner, receipt and system are not items', keys(r1.fresh));
  const cold = deskFeed(st(S1), null);
  ok(cold.fresh.length === 0 && cold.speak.length === 0, 'A baseline: the first read shows and speaks no note');

  // ---------- B churn ----------
  const S2 = [...S1,
    coord('fb-30', 'T-31-DESK', 'reply', 'giao lại sau khi gate trượt\nNÓI[giao]: CoS giao lại việc dựng cho Bot A.', 11), // 10 min after fb-10
    coord('fb-31', 'T-31-DESK', 'reply', 'xong\nNÓI[xong]: Bản dựng mới đã xong.', 12),
    coord('fb-32', 'V-03', 'reply', 'giao\nNÓI[giao]: CoS giao việc video cho Bot A.', 13),
  ];
  const r2 = deskFeed(st(S2), r1.memo);
  ok(keys(r2.fresh).includes('fb-30') && !r2.speak.includes('fb-30'), 'B churn: a second giao note of one task within 20 min is shown, not spoken', { fresh: keys(r2.fresh), speak: r2.speak });
  ok(r2.speak.includes('fb-31') && r2.speak.includes('fb-32'), 'B churn: another class of the same task, and the same class of another task, are spoken', r2.speak);
  const S3 = [...S2, coord('fb-33', 'T-31-DESK', 'reply', 'giao\nNÓI[giao]: CoS giao bước ba cho Bot A.', 22)]; // 21 min after the last spoken giao
  const r3 = deskFeed(st(S3), r2.memo);
  ok(r3.speak.includes('fb-33'), 'B churn: after 20 min the same task and class is spoken again', r3.speak);
  const S4 = [...S0, coord('fb-40', 'V-03', 'reply', 'a\nNÓI[sai]: Em thấy một dòng sai trạng thái.', 1), coord('fb-41', 'V-03', 'reply', 'b\nNÓI[sai]: Lại một dòng sai.', 6)];
  const r4 = deskFeed(st(S4), base.memo);
  ok(r4.speak.includes('fb-40') && !r4.speak.includes('fb-41') && keys(r4.fresh).includes('fb-41'), 'B churn: two notes of one task and class in one read: only the first is spoken', { speak: r4.speak, fresh: keys(r4.fresh) });

  // ---------- D client + money ----------
  const clientNote = feedMod.deskFeed(st([...S0, coord('fb-50', 'C-59', 'reply', 'Sếp gửi file chương trình tour Nga, em đã cập nhật web.\nNÓI[xong]: việc khách có tin mới', 1)]), base.memo).fresh[0];
  ok(clientNote && clientNote.kind === 'note' && speakable(clientNote, { clients: CLIENTS }) === FIXED, 'D client: a client note speaks only the fixed line', clientNote && speakable(clientNote, { clients: CLIENTS }));
  const moneyNote = feedMod.deskFeed(st([...S0, coord('fb-51', 'V-03', 'reply', 'x\nNÓI[xong]: Em đã trả 500k tiền máy rồi anh.', 1)]), base.memo).fresh[0];
  const spoken = moneyNote ? speakable(moneyNote, { clients: CLIENTS }) : '';
  ok(/một khoản tiền/.test(spoken) && !/500k/.test(spoken), 'D money: a note line with an amount is spoken masked', spoken);
}

// ---------- C + E: desk-host on disk ----------
if (hostMod && feedMod) {
  const { createDeskHost } = hostMod;
  const dir = scratchDir('host');
  const said = [];
  const mk = () => createDeskHost({ dataDir: dir, say: (kind, payload) => { said.push({ kind, payload }); return { action: 'speak' }; }, clients: () => CLIENTS, log: () => {} });
  const h1 = mk();
  h1.onState(st(S0));
  h1.onState(st(S1));
  const p10 = said.find((s) => s.payload.key === 'fb-10');
  ok(Boolean(p10) && p10.kind === 'desk' && p10.payload.note === true && p10.payload.text === `Báo, ${GIAO}`, 'C host: a note reaches the scheduler as a desk line flagged note, its text the spoken line', p10 && p10.payload);
  const memo = JSON.parse(fs.readFileSync(path.join(dir, 'desk-state.json'), 'utf8'));
  ok(memo.noteSpoken && typeof memo.noteSpoken === 'object' && memo.noteSpoken['T-31-DESK|giao'], 'C memo: the churn guard is kept in desk-state.json (noteSpoken)', memo.noteSpoken);
  const n = said.length;
  const h2 = mk();
  h2.onState(st(S1));
  h2.onState(st([...S1, coord('fb-30', 'T-31-DESK', 'reply', 'giao lại\nNÓI[giao]: CoS giao lại việc dựng cho Bot A.', 11)]));
  ok(said.length === n, 'C restart: a new host on the same memo repeats nothing, and the guard still holds across the restart', said.slice(n).map((s) => s.payload.key));

  // E: anh's bug. A client reply whose author line is the client phrase; a client ask; an internal ask.
  const eDir = scratchDir('client');
  const eSaid = [];
  const raised = [];
  const store = { list: () => ({ items: [] }), drop: () => 0, open: (c) => { raised.push(c); return { ok: true }; }, setCommit: () => {}, clean: (x) => x };
  const host = createDeskHost({ dataDir: eDir, say: (kind, payload) => { eSaid.push({ kind, payload }); return { action: 'speak' }; }, clients: () => CLIENTS, log: () => {} });
  host.attachCards(store);
  const own = owner('fb-60o', 'C-59', 'anh hỏi Acme Tours', 0);
  host.onState(st([own]));
  const body = 'Sếp đã gửi file chương trình tour Nga 2 triệu đồng, em đưa lên web sieuthitournga rồi.\nCòn chờ ảnh bìa.\nNÓI: Việc khách có tin mới.';
  const waiting = [
    { kind: 'ask', id: 'ask-61', task_id: 'C-59', rev: 1, since: at(2), text: 'Đăng bài tour Nga lên trang chủ hôm nay không?\nMặc định: đăng hôm nay\nNÓI: Việc khách có tin mới.' },
    { kind: 'ask', id: 'ask-62', task_id: 'T-31-DESK', rev: 1, since: at(3), text: 'Cài bản alpha.16 hôm nay không?\nMặc định: cài\nNÓI: Em cài bản mới cho anh hôm nay nhé?' },
  ];
  host.onState(st([own, coord('fb-60', 'C-59', 'reply', body, 1, { reply_to: 'fb-60o' })], waiting));
  const bubble = host.list().items.find((i) => i.key === 'fb-60');
  ok(Boolean(bubble) && !/^việc khách có tin mới/i.test(bubble.say) && /chương trình tour Nga/.test(bubble.say), 'E owner bug: a client bubble shows its own words, not the fixed phrase', bubble && bubble.say);
  ok(Boolean(bubble) && /một khoản tiền/.test(bubble.say) && !/2 triệu/.test(`${bubble.say} ${bubble.text}`), 'E owner bug: money stays masked in what is shown', bubble && bubble.say);
  const pc = eSaid.find((s) => s.payload.key === 'fb-60');
  ok(Boolean(pc) && pc.payload.text === FIXED && pc.payload.title === '', 'E owner bug: the client item is still never spoken (fixed line, no title)', pc && pc.payload);
  ok(Boolean(pc) && /chương trình tour Nga/.test(pc.payload.say) && !/2 triệu/.test(pc.payload.say), 'E owner bug: the subtitle shows the masked words', pc && pc.payload.say);
  const cClient = raised.find((c) => c.source.ref.includes('ask-61'));
  ok(Boolean(cClient) && /tour Nga/.test(cClient.title) && !/khách có tin mới/i.test(cClient.title), 'E owner bug: a client card title is the question, not the fixed phrase', cClient && cClient.title);
  const cOwn = raised.find((c) => c.source.ref.includes('ask-62'));
  ok(Boolean(cOwn) && cOwn.title.startsWith('Hỏi: Em cài bản mới'), 'E control: an internal card keeps its NÓI line as the title, after the Hỏi label (SPEC-rev2 4.1)', cOwn && cOwn.title);
  const ask61 = host.list().items.find((i) => i.key === 'ask-61@1');
  ok(Boolean(ask61) && /tour Nga/.test(ask61.say), 'E owner bug: a client ask bubble shows the question', ask61 && ask61.say);
  fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(eDir, { recursive: true, force: true });
}

// ---------- F scheduler ----------
if (schedMod) {
  const { createSpeechScheduler } = schedMod;
  const T = (h, m) => new Date(2026, 10, 24, h, m, 0).getTime();
  const make = ({ quiet = false, asksBreak = false, idle = 5, t = T(12, 0) } = {}) => {
    const sig = { idleSec: idle, windowVisible: true, waitingCount: 0 }, state = { t }, emitted = [];
    const sched = createSpeechScheduler({ prefs: () => ({ talkLevel: 'normal', talkVoiceLang: 'vi', talkQuietHours: { on: quiet, start: '22:30', end: '07:30' }, talkAsksBreakQuiet: asksBreak }), signals: () => sig, now: () => state.t, emit: (l) => emitted.push(l), log: () => {} });
    return { sched, emitted, sig, state };
  };
  const note = (key, title = 'Zumi đọc bàn tiếp anh', text = GIAO) => ({ key, title, text, say: text, note: true });
  const desk = (key) => ({ key, title: 'Việc', text: 'Câu trả lời.', say: 'Câu trả lời.' });
  const q = make({ quiet: true, asksBreak: true, t: T(23, 0) });
  const rq = q.sched.enqueue('desk', note('fb-n1'));
  ok(rq.action === 'subtitle' && rq.reason === 'quiet_hours', 'F quiet: a note at 23:00 is a subtitle even with talkAsksBreakQuiet on', rq);
  const qc = make({ quiet: true, asksBreak: true, t: T(23, 0) });
  ok(qc.sched.enqueue('desk', desk('fb-d1')).action === 'speak', 'F quiet control: a reply desk line with talkAsksBreakQuiet on is spoken');
  const qr = make({ quiet: true, asksBreak: true, idle: 1, t: T(22, 0) });
  qr.sched.enqueue('desk', note('fb-n2'));
  qr.state.t = T(23, 0); qr.sig.idleSec = 4; qr.sched.tick();
  ok(qr.emitted.length === 1 && qr.emitted[0].voice === false, 'F quiet release: a note held at 22:00 and released at 23:00 is a subtitle', qr.emitted);
  const m = make({ idle: 1 });
  m.sched.enqueue('desk', note('fb-n3'));
  m.sched.enqueue('desk', note('fb-n4', 'Video H3 trên Colab', 'Việc video đã xong.'));
  m.state.t += 10_000; m.sig.idleSec = 3; m.sched.tick();
  // J-05 speech-frontdesk (anh 26-11): CoS/lane notes are text-only now; the held notes are shown, never voiced.
  ok(m.emitted.length === 3 && m.emitted.every((e) => e.voice === false) && /^Có 2 việc mới/.test(m.emitted[0].text) && m.emitted.some((e) => e.show === GIAO) && m.emitted.some((e) => e.show === 'Việc video đã xong.'), 'F group: two held notes are shown, never voiced (text-only)', m.emitted.map((e) => ({ text: e.text, voice: e.voice })));
  const mx = make({ idle: 1 });
  mx.sched.enqueue('desk', note('fb-n5'));
  mx.sched.enqueue('desk', desk('fb-d2'));
  mx.sched.enqueue('desk', desk('fb-d3'));
  mx.state.t += 10_000; mx.sig.idleSec = 3; mx.sched.tick();
  const voiced = mx.emitted.filter((e) => e.voice).map((e) => e.text);
  const noteLine = mx.emitted.find((e) => e.show === GIAO);
  ok(JSON.stringify(voiced) === JSON.stringify(['Có 2 việc mới.', 'Câu trả lời.', 'Câu trả lời.']) && noteLine && noteLine.voice === false, 'F group: the decisions are said in order, the note is a subtitle (J-05 speech-frontdesk 2)', mx.emitted.map((e) => ({ text: e.text, voice: e.voice })));
}

// ---------- H + I: the shown and spoken lines, masked before the cut ----------
if (hostMod && feedMod) {
  const { createDeskHost } = hostMod;
  const dir = scratchDir('cut');
  const said = [];
  const host = createDeskHost({ dataDir: dir, say: (kind, payload) => { said.push({ kind, payload }); return { action: 'speak' }; }, clients: () => CLIENTS, log: () => {} });
  const own = owner('fb-70o', 'C-59', 'anh hỏi', 0);
  const ownI = owner('fb-71o', 'V-03', 'anh hỏi', 0);
  host.onState(st([own, ownI]));
  // H: the first sentence holds "500.000" (in-word dots), then two more sentences
  const s1 = 'Chốt: Khách đồng ý báo giá 500.000 đồng mỗi video. Câu hai rõ ràng. Câu ba thì thôi.';
  // I: an internal reply with no NÓI line whose 240-cut lands inside "500.000 đồng" (fallback say); a client ask whose 300-cut does the same
  const pad = (n) => 'chữ '.repeat(n);
  const cut240 = pad(57) + 'x 500.000 đồng là xong.'; // 230 code points before the amount: the word cut at 240 keeps the number, drops the unit
  const longQ = pad(72) + '500.000 đồng được không?'; // 288 code points before the amount: the 300 word cut keeps the number, drops the unit
  const waiting = [{ kind: 'ask', id: 'ask-72', task_id: 'C-59', rev: 1, since: at(3), text: longQ + '\nMặc định: có' }];
  // H without money: a web address and a version number keep their dots ("sieuthitournga.vn", "2.1")
  const s74 = 'Chốt: Web sieuthitournga.vn đã lên bản 2.1 cho khách. Câu hai rõ ràng. Câu ba thì thôi.';
  // I on the open text: 1988 code points before the amount, so the 2000 word cut keeps the number and drops the unit
  const long2000 = pad(497) + '500.000 đồng là xong.\nNÓI: Em báo xong việc này.';
  const msgs = [own, ownI, owner('fb-73o', 'V-03', 'anh hỏi', 0), owner('fb-74o', 'C-59', 'anh hỏi', 0)];
  host.onState(st([...msgs, coord('fb-70', 'C-59', 'reply', s1, 1, { reply_to: 'fb-70o' }), coord('fb-71', 'V-03', 'reply', cut240, 2, { reply_to: 'fb-71o' }),
    coord('fb-73', 'V-03', 'reply', long2000, 4, { reply_to: 'fb-73o' }), coord('fb-74', 'C-59', 'reply', s74, 5, { reply_to: 'fb-74o' })], waiting));
  const items = host.list().items;
  const b74 = items.find((i) => i.key === 'fb-74');
  ok(Boolean(b74) && b74.say === 'Web sieuthitournga.vn đã lên bản 2.1 cho khách. Câu hai rõ ràng.', 'H S1: a client line keeps "sieuthitournga.vn" and "2.1" whole (no money involved)', b74 && b74.say);
  const b73 = items.find((i) => i.key === 'fb-73');
  ok(Boolean(b73) && !/500/.test(b73.text), 'I S2: an open text cut at 2000 inside an amount never shows the bare number', b73 && b73.text.slice(-30));
  const b70 = items.find((i) => i.key === 'fb-70');
  ok(Boolean(b70) && b70.say.startsWith('Khách đồng ý báo giá một khoản tiền mỗi video.') && /Câu hai rõ ràng\./.test(b70.say) && !/Câu ba/.test(b70.say), 'H S1: a client line keeps its start across "500.000" and stops after two sentences', b70 && b70.say);
  const b71 = items.find((i) => i.key === 'fb-71');
  const p71 = said.find((x) => x.payload.key === 'fb-71');
  ok(Boolean(b71) && !/500/.test(b71.say) && Boolean(p71) && !/500/.test(p71.payload.text + ' ' + p71.payload.say), 'I S2: an internal fallback cut inside an amount never shows or speaks the bare number', { shown: b71 && b71.say.slice(-40), spoken: p71 && p71.payload.text.slice(-40) });
  const b72 = items.find((i) => i.key === 'ask-72@1');
  const p72 = said.find((x) => x.payload.key === 'ask-72@1');
  ok(Boolean(b72) && !/500/.test(b72.say) && Boolean(p72) && !/500/.test(p72.payload.say), 'I S2: a client question cut at 300 inside an amount never shows the bare number (bubble, subtitle)', { shown: b72 && b72.say.slice(-40), sub: p72 && p72.payload.say.slice(-40) });
  ok(items.every((i) => !/500[.,]000/.test(i.text)), 'I S2: the open text is masked before its own 2000 cut', items.map((i) => i.text.slice(0, 40)));
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---------- J: a status line on a client task (J-05 hoi-thu-bao: status lines come from agent-core statusLines, not a reaction) ----------
if (coreMod && schedMod) {
  const dir = scratchDir('status');
  fs.writeFileSync(path.join(dir, 'status-said.json'), JSON.stringify({ v: 1, keys: [] }));
  const said = [];
  const core = coreMod.createAgentCore({ dataDir: dir, settings: () => ({ talkLevel: 'normal' }), saveSettings: (p) => p, ownerBuild: true, deskClients: () => CLIENTS,
    say: (kind, payload) => { said.push({ kind, payload }); return { action: 'speak' }; } });
  const parked = (id, title) => ({ id, title, status: 'doing', steps: [{ id: `${id}/bao-gia`, label: 'Gửi báo giá', state: 'blocked', state_at: at(1), park: { until: 'khách gửi file Orvik', owner: 'CoS' } }] });
  await core.onBoardState({ tasks: [parked('C-59', 'Orvik web tour Đà Lạt'), parked('V-03', 'Video H3')], messages: [], attention: { waiting: [] } });
  const line = said.find((x) => x.payload.statusKey && x.payload.statusKey.startsWith('C-59/'));
  ok(Boolean(line) && line.kind === 'desk' && line.payload.text === FIXED && line.payload.title === '' && !JSON.stringify(line.payload).includes('Orvik'), 'J item 4: a client task status line is the fixed line, with no title, step, condition or name', line);
  const internal = said.find((x) => x.payload.statusKey && x.payload.statusKey.startsWith('V-03/'));
  ok(Boolean(internal) && internal.kind === 'step' && internal.payload.outcome === 'parked' && internal.payload.title === 'Video H3', 'J control: an internal park line keeps its title', internal);
  ok(schedMod.lineFromReaction({ taskIds: ['C-59'], primary: 'C-59', source: 'updates', state: 'blocked', title: 'Orvik web', step: 'Gửi báo giá' }, { desk: true }) === null, 'J adapter: a blocked reaction is no line at all');
  fs.rmSync(dir, { recursive: true, force: true });
}
if (coreMod) {
  const { createAgentCore } = coreMod;
  const dir = scratchDir('core');
  const core = createAgentCore({ dataDir: dir, settings: () => ({ talkLevel: 'normal' }), saveSettings: (p) => p, ownerBuild: true, deskClients: () => CLIENTS });
  const fn = core.clientLine;
  ok(typeof fn === 'function' && fn({ taskIds: ['C-59'], primary: 'C-59', title: 'x' }) === FIXED && fn({ taskIds: ['V-03'], primary: 'V-03', title: 'Video H3' }) === null && fn({ taskIds: ['V-03'], primary: 'V-03', title: 'Báo giá cho Orvik' }) === FIXED,
    'J agent-core: clientLine knows client rows by code and by a listed name in the title', typeof fn);
  const noList = createAgentCore({ dataDir: dir, settings: () => ({}), saveSettings: (p) => p, ownerBuild: true, deskClients: () => null });
  ok(typeof noList.clientLine === 'function' && noList.clientLine({ taskIds: ['V-03'], primary: 'V-03', title: 'Video' }) !== null, 'J agent-core: an unreadable client list makes every status line the fixed line');
  const pub = createAgentCore({ dataDir: dir, settings: () => ({}), saveSettings: (p) => p, ownerBuild: false });
  ok(!pub.clientLine, 'J agent-core: a public build has no clientLine (its status lines keep their words)');
  fs.rmSync(dir, { recursive: true, force: true });
}
const speechHostMod = await load('../tauri/sidecar/speech-host.mjs');
if (speechHostMod) {
  const enq = [];
  const host = speechHostMod.createSpeechHost({ settings: () => ({ talkLevel: 'normal', talkVoiceLang: 'vi', talkQuietHours: { on: false } }), saveSettings: () => {}, signals: { idleSeconds: () => 5, windowVisible: () => true }, emit: () => {}, version: 'x', desk: true,
    agent: { clientLine: (x) => ((x.taskIds || []).includes('C-59') ? FIXED : null), watchCount: () => 0 } });
  const orig = host.scheduler.enqueue; host.scheduler.enqueue = (k, p) => { enq.push({ k, p }); return orig(k, p); };
  host.boardReaction({ taskIds: ['C-59'], primary: 'C-59', state: 'blocked', title: 'Orvik web', step: 'Gửi báo giá' });
  ok(enq.length === 0, 'J speech-host: the sidecar speaks no line for a blocked reaction (status lines come from agent-core)', enq);
  host.dispose();
}

// ---------- G bubble open text ----------
if (bubbleMod) {
  ok(typeof bubbleMod.deskBodyOf === 'function' && bubbleMod.deskBodyOf({ text: `Báo cáo\nNÓI[giao]: ${GIAO}\nNÓI: câu` }) === 'Báo cáo', 'G bubble: the open text drops NÓI[...] and NÓI: lines', bubbleMod.deskBodyOf && bubbleMod.deskBodyOf({ text: `Báo cáo\nNÓI[giao]: ${GIAO}` }));
}

console.log(`\ncheck:desk-notes ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
