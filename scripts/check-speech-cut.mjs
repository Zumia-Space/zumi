// T-31-DESK speech cut (anh 25-11 via Home: "anh thấy app báo 3 việc đọc được việc đầu tiên cái ngắt luôn"; KET-ALERT-DIAG "Speech cut 25-11").
// anh must hear every item, whole, in order. The red tests of the diag, plus the group template:
//   1  3 says within 5 s are spoken in full: "Có 3 việc mới", then each item's own line in arrival order, each ending a sentence
//   1b 7 held items: "Có 7 việc mới", the first 5 in order, then "Còn 2 việc nữa trên màn hình" (an item dropped by the hold cap counts)
//   2  alpha.16 stays intact: a reply fallback keeps "alpha.16" and starts at the true start; the pre-alpha.16 regex fails the same check
//   3  a long reply is not cut mid-sentence: its two-sentence lead (262 chars) is spoken whole, in chunks that each end a sentence
//   4  no overlap: two lines 100 ms apart with a slow prepare play one after the other; a line start never stops a playing line
//   5  a title is not cut: "T-31 mobile: Zumi app thu nhỏ trên Android" is spoken with "Android"
//   6  a repeat is deduped: the same status transition offered twice while pending is one line
//   node scripts/check-speech-cut.mjs   (exit 1 on any failure)
let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sched = await import('../src/main/speech-scheduler.mjs');
const lines = await import('../src/main/speech-lines.mjs');
const feed = await import('../src/main/desk-feed.mjs');
const { createSay } = await import('../src/renderer/talk/say.js');

const PREFS = { talkLevel: 'chatty', talkVoiceLang: 'vi', talkQuietHours: { on: false, start: '22:30', end: '07:30' } };
const ENDS = /[.!?…]$/u;
/** A scheduler whose renderer acks every voiced line as spoken, in order (the FIFO in say.js). */
function rig(t0 = Date.parse('2026-11-25T10:00:00.000Z')) {
  const clock = { t: t0 };
  const out = [];
  let s = null;
  s = sched.createSpeechScheduler({ prefs: () => PREFS, signals: () => ({ idleSec: 5, windowVisible: true }), now: () => clock.t,
    emit: (l) => { out.push(l); s.ack(l.sayId, { spoken: l.voice, reason: l.voice ? 'spoken' : 'subtitle' }); } });
  return { s, out, clock };
}
const desk = (key, text) => ({ key, title: `Việc ${key}`, text, say: text });

// ---------- 1: three says within 5 s ----------
const L60 = 'Bản Zumi điện thoại mới đã qua kiểm tra, anh cài thử nhé.';
const L120 = 'Máy A100 trên Colab đã được xoá xong, không còn tốn tiền nữa. Em đã kiểm lại trang thanh toán và không thấy phiên nào chạy.';
const L236 = 'Bản dựng alpha.16 đã chạy đủ bộ kiểm trên máy phụ, không có lỗi nào còn đỏ, và thẻ nổi hiện đúng ở cả hai chế độ đứng và ngồi. '
  + 'Em sẽ để Fable chụp màn hình so với bản trước rồi mới gửi anh câu hỏi cài đặt, việc đó xong trong buổi chiều nay.';
{
  const r = rig();
  r.s.enqueue('desk', desk('d0', 'Câu mở đầu.'));
  const t0 = r.clock.t;
  for (const [i, text] of [[1, L60], [3, L120], [5, L236]]) { r.clock.t = t0 + i * 1000; r.s.enqueue('desk', desk(`d${i}`, text)); }
  r.clock.t = t0 + 61_000; r.s.tick();
  const spoken = r.out.slice(1).filter((l) => l.voice).map((l) => l.text);
  ok(spoken.length === 4 && /^Có 3 việc mới/.test(spoken[0]), '1: the release opens with one "Có 3 việc mới" line', spoken);
  ok(JSON.stringify(spoken.slice(1)) === JSON.stringify([L60, L120, L236]), '1: then each item is spoken whole, in arrival order (no "đầu tiên là {title}" summary)', spoken.slice(1));
  ok(spoken.every((x) => ENDS.test(x)), '1: every spoken line ends a sentence', spoken.map((x) => x.slice(-12)));
}
// ---------- 1b: more than 5, and the hold cap ----------
{
  const r = rig();
  r.s.enqueue('desk', desk('d0', 'Câu mở đầu.'));
  const t0 = r.clock.t;
  for (let i = 1; i <= 9; i++) { r.clock.t = t0 + i * 1000; r.s.enqueue('desk', desk(`n${i}`, `Việc thứ ${i} đã xong.`)); }
  r.clock.t = t0 + 61_000; r.s.tick();
  const spoken = r.out.slice(1).filter((l) => l.voice).map((l) => l.text);
  ok(/^Có 9 việc mới/.test(spoken[0] || ''), '1b: the count includes an item the hold cap (8) dropped', spoken[0]);
  ok(JSON.stringify(spoken.slice(1, 6)) === JSON.stringify(['Việc thứ 2 đã xong.', 'Việc thứ 3 đã xong.', 'Việc thứ 4 đã xong.', 'Việc thứ 5 đã xong.', 'Việc thứ 6 đã xong.']), '1b: the first 5 held items are spoken in order', spoken.slice(1, 6));
  ok(spoken.length === 7 && /^Còn 4 việc nữa trên màn hình/.test(spoken[6]), '1b: then "Còn N việc nữa trên màn hình" for the rest', spoken.slice(6));
}

// ---------- 2: alpha.16 intact ----------
const META = 'Chốt: META-02 đang tạm dừng có điều kiện: pha 2 mở khi alpha.16 và C-59 xong (CoS giữ 2 việc ưu tiên đó). Không có gì chờ anh.';
const intact = (say) => typeof say === 'string' && say.startsWith('META-02 đang tạm dừng') && say.includes('alpha.16') && say.endsWith('Không có gì chờ anh.');
{
  const T = '2026-11-25T09:52:00.000Z';
  const st = (msgs) => ({ tasks: [{ id: 'META-02', title: 'Meta quảng cáo' }], messages: msgs, attention: { waiting: [] } });
  const own = { id: 'fb-o', task_id: 'META-02', kind: 'note', author: { role: 'owner' }, body: 'anh hỏi', ts: T };
  const base = feed.deskFeed(st([own]), null);
  const r = feed.deskFeed(st([own, { id: 'fb-837', task_id: 'META-02', kind: 'reply', reply_to: 'fb-o', author: { role: 'coordinator' }, body: META, ts: '2026-11-25T09:52:22.000Z' }]), base.memo);
  const say = r.fresh[0] && r.fresh[0].say;
  ok(intact(say), '2: the reply fallback keeps "alpha.16" and both sentences, from the true start', say);
  // the detector bites: the pre-alpha.16 sentence regex, on the same body, fails the same check
  const oldFallback = (b) => (b.replace(/^Chốt\s*:\s*/iu, '').match(/[^.!?…]*(?:[.!?…]+(?=\s|$)|$)/gu) || []).filter((x) => x.trim()).slice(0, 2).join('').trim();
  ok(!intact(oldFallback(META)) && oldFallback(META).startsWith('16 và'), '2 control: the pre-alpha.16 regex drops the text before "alpha." (the check bites)', oldFallback(META));
}

// ---------- 3: a long reply, whole sentences ----------
{
  const S1 = 'Chốt: TFT-01 đã có bản dò chế độ chơi đầu tiên, em chạy thử trên máy phụ với ba trận thường và ghi lại cách các vtuber làm khi mở đầu trận.';
  const S2 = 'Bước tiếp theo là gắn phần đọc bàn cờ vào giọng Zumi để bé nói được đội hình đang mạnh, rồi em chạy lại một lượt nữa để xong hai giai đoạn đầu.';
  const rest = ' Phần còn lại em ghi trong báo cáo dài, anh không cần làm gì lúc này. Khi anh vào trận thì báo em giờ, em bật chế độ dò cho anh xem trực tiếp, còn nếu máy phụ bận thì em dời sang tối nay hoặc sáng mai tuỳ lịch của Bot A. Mọi số liệu đo được em để trong sổ việc.';
  const body = `${S1} ${S2}${rest}`;
  const lead = `${S1.replace(/^Chốt:\s*/u, '')} ${S2}`;
  const T = '2026-11-25T10:06:00.000Z';
  const st = (msgs) => ({ tasks: [{ id: 'TFT-01', title: 'Zumi chơi TFT' }], messages: msgs, attention: { waiting: [] } });
  const own = { id: 'fb-o2', task_id: 'TFT-01', kind: 'note', author: { role: 'owner' }, body: 'anh hỏi', ts: T };
  const base = feed.deskFeed(st([own]), null);
  const item = feed.deskFeed(st([own, { id: 'fb-901', task_id: 'TFT-01', kind: 'reply', reply_to: 'fb-o2', author: { role: 'coordinator' }, body, ts: '2026-11-25T10:06:30.000Z' }]), base.memo).fresh[0];
  const text = feed.speakable(item, { clients: { prefixes: [], codes: [], names: [], fixedLine: 'x' } });
  const r = rig();
  r.s.enqueue('desk', { key: item.key, title: 'Zumi chơi TFT', text, say: item.say });
  const chunks = r.out.filter((l) => l.voice).map((l) => l.text);
  ok([...body].length >= 540 && [...lead].length > 240, '3: the fixture is the long case (body >= 540, lead > 240 chars)', { body: [...body].length, lead: [...lead].length });
  ok(chunks.length >= 1 && chunks.every((c) => ENDS.test(c)), '3: every spoken chunk ends on a sentence boundary (never "… xong hai")', chunks.map((c) => c.slice(-16)));
  ok(chunks.join(' ').replace(/\s+/g, ' ') === feed.speakable({ say: lead }, { clients: { prefixes: [], codes: [], names: [], fixedLine: 'x' } }), '3: together the chunks are the whole two-sentence lead', chunks);
  ok(chunks.every((c) => [...c].length <= 240), '3: each chunk stays within one 240-char line', chunks.map((c) => [...c].length));
}

// ---------- 4: no overlap in the renderer ----------
{
  const ev = [];
  let playing = null;
  const speech = {
    stop() { if (playing) { ev.push(`stop:${playing.id}`); playing.res('stopped'); playing = null; } },
    // speech.js play() starts with this.stop(): a second start cuts whatever plays
    prepare: async (bufs) => { await sleep(200); const id = bufs[0][0]; return { durationMs: 1000, start: () => { if (playing) { ev.push(`cut:${playing.id}`); speech.stop(); } let res; const ended = new Promise((r) => { res = r; }); playing = { id, res }; ev.push(`start:${id}`); return { ended }; } }; },
    append: () => true,
  };
  const acks = [];
  const talk = { sayAck: async (id, spoken, reason) => { acks.push({ id, spoken, reason }); }, tts: async (p) => ({ ok: true, mime: 'audio/wav', audios: [new Uint8Array([Number(p.sayId.slice(1))])] }),
    sayStatus: async () => ({ level: 'chatty', muted: false }), getTalkPrefs: async () => ({}) };
  const ui = { showLine: () => {}, hideLine: () => {}, paintMute: () => {}, openMenu: () => {} };
  const say = createSay({ zumi: { talk }, speech, isBusy: () => false, t: (k) => k, ui });
  const line = (n) => ({ sayId: `s${n}`, kind: 'desk', text: `Câu số ${n}.`, show: `Câu số ${n}.`, voice: true, lang: 'vi', mood: null });
  const p1 = say.onSay(line(1));
  await sleep(100);
  const p2 = say.onSay(line(2));
  await sleep(600); // line 1 has started; line 2 must still be waiting
  ev.push('end:1'); if (playing && playing.id === 1) { playing.res('ended'); playing = null; }
  await sleep(400);
  ev.push('end:2'); if (playing) { playing.res('ended'); playing = null; }
  await Promise.all([p1, p2]);
  ok(!ev.some((e) => e.startsWith('cut:') || e.startsWith('stop:')), '4: a line start never stops a playing line', ev);
  ok(ev.indexOf('start:2') > ev.indexOf('end:1') && ev.indexOf('start:1') >= 0, '4: the second line starts only after the first ended (FIFO)', ev);
  ok(acks.filter((a) => a.reason === 'spoken').length === 2 && !acks.some((a) => a.reason === 'busy'), '4: both lines are spoken, neither is handed back busy', acks);
}

// ---------- 5: a title is not cut ----------
{
  const l = lines.renderLine('ask', { title: 'T-31 mobile: Zumi app thu nhỏ trên Android', step: '' }, 'vi');
  ok(/Zumi app thu nhỏ trên Android/.test(l.speak) && !/T-31/.test(l.speak), '5: the ask title is spoken whole ("… trên Android"), without the task code', l.speak);
  const p = lines.renderLine('step', { outcome: 'parked', title: 'Studio video: thêm tạo video bằng (bản H3)', until: 'có máy G4 (H3 cần ≥90 GB) và sửa xong lỗi cài nhạc của p11 (thiếu uv)' }, 'vi');
  ok(p.speak === 'Việc Studio video thêm tạo video bằng (bản H3) đang chờ có máy G4 (H3 cần 90 GB) và sửa xong lỗi cài nhạc của p11 (thiếu uv).', '5: a park line keeps the whole title and condition', p.speak);
}

// ---------- 6: a repeat is deduped ----------
{
  const clock = { t: Date.parse('2026-11-25T10:00:00.000Z') };
  const sig = { idleSec: 1, windowVisible: true }; // typing: a step line is held, not spoken
  const out = [];
  let s6 = null;
  s6 = sched.createSpeechScheduler({ prefs: () => PREFS, signals: () => sig, now: () => clock.t, emit: (l) => { out.push(l); s6.ack(l.sayId, { spoken: l.voice }); } });
  const st = { outcome: 'parked', title: 'Video H3', step: 'Chạy', until: 'có máy G4', statusKey: 'V-03/x|park|2026-11-25T08:04:34.000Z' };
  const first = s6.enqueue('step', st);
  clock.t += 20_000; const again = s6.enqueue('step', st); // the next poll offers the same transition
  clock.t += 20_000; s6.enqueue('step', st);
  sig.idleSec = 5; clock.t += 5_000; s6.tick();
  const parked = out.filter((l) => /đang chờ có máy G4/.test(l.text || l.show));
  ok(first.action === 'hold' && again.reason === 'pending' && parked.length === 1, '6: the same transition offered on three polls while held is one line', { first, again, n: parked.length });
}

console.log(`check:speech-cut ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
