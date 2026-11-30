// J-05 speech-frontdesk (anh 26-11, verbatim: "tiếng nói của App ... Cos nhiều việc"): what Zumi SPEAKS is the front desk only.
//   1. front-desk replies and asks (once, when first posted) are spoken; a CoS progress note and a park/stuck status line are SHOWN, never spoken
//   2. a line for a task a front-desk line already covered within FRONT_DESK_COVER_MS (10 min) is not spoken, EXCEPT a GẤP line and a new ask
//      (CoS ruling 26-11: asks are spoken once, GẤP always); the held-notes group never says "đang chờ" (GATE-REPIN-LAYOUT-A C2)
//   3. an ask is spoken once: a daily re-surface is text-only
//   4. an away return speaks asks/GẤP first, fresh (<5 min) items whole, and collapses the older rest into ONE "Có N tin cũ" line, <= ~1 min
//   node scripts/check-speech-lag.mjs   (exit 1 on any failure)
const schedMod = await import('../src/main/speech-scheduler.mjs');
const { createSpeechScheduler, FRONT_DESK_COVER_MS, STALE_MS } = schedMod;

let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); } };

const T0 = new Date(2026, 10, 26, 12, 0, 0).getTime();
const PREFS = { talkLevel: 'normal', talkVoiceLang: 'vi', talkQuietHours: { on: false, start: '22:30', end: '07:30' } };
const iso = (ms) => new Date(ms).toISOString();
const cps = (s) => [...String(s || '')].length;

function rig(t = T0, idle = 5) {
  const state = { t, idle };
  const out = [];
  let s = null;
  s = createSpeechScheduler({
    prefs: () => PREFS,
    signals: () => ({ idleSec: state.idle, windowVisible: true }),
    now: () => state.t,
    emit: (l) => { out.push(l); s.ack(l.sayId, { spoken: l.voice, reason: l.voice ? 'spoken' : 'subtitle' }); },
  });
  return { s, out, state };
}
const reply = (key, task, text, at) => ({ key, title: 'CHAT', text, say: text, item: 'reply', task_id: task, at: iso(at) });
const ask = (key, task, text, at, extra = {}) => ({ key, title: 'T-31-DESK', text, say: text, item: 'ask', task_id: task, at: iso(at), ...extra });
const note = (key, task, text, at, extra = {}) => ({ key, title: 'T-31-DESK', text, say: text, item: 'note', note: true, task_id: task, at: iso(at), ...extra });
const park = (key, task, at) => ({ outcome: 'parked', title: 'Video H3', step: 'Chạy', until: 'có máy G4', statusKey: key, task_id: task, at: iso(at) });
const last = (out) => out[out.length - 1];

ok(FRONT_DESK_COVER_MS === 10 * 60_000, 'the front-desk cover window is the named 10-minute constant', FRONT_DESK_COVER_MS);
ok(STALE_MS === 5 * 60_000, 'the fresh/stale boundary is the named 5-minute constant', STALE_MS);

// ---------- rule 1: front-desk replies speak ----------
{
  const r = rig();
  r.s.enqueue('desk', reply('fd-1', 'T-31-DESK', 'Chốt: em đã sửa xong trang chủ rồi anh.', T0));
  const e = last(r.out);
  ok(e && e.kind === 'desk' && e.voice === true && /trang chủ/.test(e.text), 'front-desk reply is spoken', e);
}

// ---------- rule 2: CoS/lane progress notes and park/stuck lines are text-only ----------
{
  const r = rig();
  r.s.enqueue('desk', note('n-1', 'V-03', 'CoS báo: Bot A đang dựng bản mới.', T0));
  const e = last(r.out);
  ok(e && e.voice === false && /Bot A đang dựng/.test(`${e.show} ${e.text}`), 'a CoS progress note is shown but NOT spoken', e);
}
{
  const r = rig();
  r.s.enqueue('step', park('V-03/x|park|2026-11-26T04:00:00.000Z', 'V-03', T0));
  const e = last(r.out);
  ok(e && e.voice === false && /đang chờ/.test(`${e.show} ${e.text}`), 'a status park line is shown but NOT spoken', e);
}

// ---------- rule 1 + 4: an ask speaks once; a re-surface is text-only ----------
{
  const r = rig();
  r.s.enqueue('ask', ask('ask-1@1', 'T-31-DESK', 'Hỏi: anh chọn bố cục A hay B.', T0));
  ok(r.out.filter((e) => e.voice).length === 1 && r.out[0].kind === 'ask', 'a new ask is spoken once', r.out.map((e) => e.text));
  r.state.t = T0 + 5 * 60_000;
  r.s.enqueue('ask', ask('ask-1@1', 'T-31-DESK', 'Hỏi: anh chọn bố cục A hay B.', T0, { resurface: true }));
  ok(r.out.filter((e) => e.voice).length === 1 && last(r.out).voice === false, 'the daily re-surface of an ask is text-only', r.out.map((e) => ({ text: e.text, voice: e.voice })));
}

// ---------- rule 3: a task already covered by a front-desk line within 10 min is not spoken again ----------
{
  const r = rig();
  r.s.enqueue('desk', reply('fd-2', 'T-31-DESK', 'Chốt: việc đã chạy xong.', T0));
  ok(last(r.out).voice === true, 'the front-desk line covering the task is spoken');
  // CoS ruling 26-11 (anh's spec: asks are spoken once, GẤP always): the cover never silences a GẤP line or a NEW ask for the same task
  r.state.t = T0 + 5 * 60_000;
  r.s.enqueue('desk', note('n-2', 'T-31-DESK', 'GẤP: việc cần anh xem ngay.', r.state.t, { urgent: true }));
  ok(last(r.out).voice === true, 'a GẤP note for a task covered within 10 min is still spoken (GẤP always, CoS ruling 26-11)', last(r.out));
  r.state.t = T0 + 6 * 60_000;
  r.s.enqueue('desk', ask('ask-cov@1', 'T-31-DESK', 'Hỏi: anh duyệt bản dựng này chứ.', r.state.t));
  ok(last(r.out).voice === true && /duyệt bản dựng/.test(last(r.out).text), 'a NEW ask for a task covered within 10 min is spoken once (CoS ruling 26-11)', last(r.out));
  r.state.t = T0 + 11 * 60_000;
  r.s.enqueue('desk', note('n-3', 'T-31-DESK', 'GẤP: một việc gấp khác.', r.state.t, { urgent: true }));
  ok(last(r.out).voice === true, 'after 10 min a GẤP note for the same task is spoken again', last(r.out));
}
{ // control: the cover still holds for the rest (an event line for the covered task is not spoken), so the exemptions above are the only gap
  const r = rig();
  r.s.enqueue('desk', reply('fd-3', 'T-31-DESK', 'Chốt: việc đã chạy xong.', T0));
  r.state.t = T0 + 5 * 60_000;
  const before = r.out.length;
  r.s.enqueue('event', { event: 'poke', task_id: 'T-31-DESK' });
  const ev = r.out.slice(before);
  ok(ev.length > 0 && ev.every((e) => e.voice === false), 'cover control: another line for a task covered within 10 min is not spoken', ev);
  const r2 = rig();
  r2.state.t = T0 + 5 * 60_000;
  r2.s.enqueue('event', { event: 'poke', task_id: 'T-31-DESK' });
  ok(r2.out.length > 0 && r2.out.some((e) => e.voice === true), 'cover control: the same line with no front-desk cover is spoken', r2.out);
}

// ---------- GATE-REPIN-LAYOUT-A C2: the held-notes group never says "đang chờ" (the clause check-desk-notes F group 1 dropped) ----------
{
  const r = rig(T0, 1);
  const GIAO = 'CoS đã giao việc dựng bản mới cho Bot A, sẽ kiểm lại khi bản dựng chạy xong.';
  r.s.enqueue('desk', { key: 'fb-n3', title: 'Zumi đọc bàn tiếp anh', text: GIAO, say: GIAO, note: true });
  r.s.enqueue('desk', { key: 'fb-n4', title: 'Video H3 trên Colab', text: 'Việc video đã xong.', say: 'Việc video đã xong.', note: true });
  r.state.t += 10_000; r.state.idle = 3; r.s.tick();
  ok(r.out.length >= 2 && !r.out.some((e) => /đang chờ/.test(`${e.text || ''} ${e.show || ''}`)), 'the held-notes group: no emitted line\'s text or show says "đang chờ"', r.out.map((e) => ({ text: e.text, show: e.show })));
}

// ---------- rule 5: the away return: asks/GẤP first, fresh whole, the rest one "tin cũ" line, <= ~1 min ----------
{
  const t0 = T0;
  const r = rig(t0, 120); // away: no input for 120 s
  const replies = [];
  for (let i = 0; i < 4; i++) {
    const at = t0 + i * 45_000;
    const text = `Chốt: trả lời số ${i}, máy phụ đã chạy xong bản thử và em đã gửi ảnh so sánh lên board để anh xem lại. Bước tiếp em sửa nốt lỗi nhỏ.`;
    replies.push(text);
    r.state.t = at;
    r.s.enqueue('desk', reply(`r${i}`, 'T-31-DESK', text, at));
  }
  r.state.t = t0 + 3 * 60_000;
  r.s.enqueue('desk', ask('ask-return@1', 'T-31-DESK', 'Hỏi: anh chọn bố cục A hay B.', r.state.t));
  r.state.t = t0 + 29 * 60_000;
  r.s.enqueue('desk', reply('fresh-1', 'T-31-DESK', 'Tin mới: bản dựng vừa xong cách đây một phút.', r.state.t));
  r.state.t = t0 + 30 * 60_000; r.state.idle = 5;
  r.s.tick();

  const voiced = r.out.filter((e) => e.voice && e.text);
  const board = voiced.filter((e) => e.kind === 'desk');
  const stale = voiced.filter((e) => /tin cũ/.test(e.text));
  const chars = voiced.reduce((a, e) => a + cps(e.text), 0);
  ok(board.length > 0 && /Hỏi/.test(board[0].text), 'on return the ask (GẤP/ask) is the first board line spoken', board.map((e) => e.text));
  ok(!voiced.some((e) => /trả lời số/.test(e.text)), 'no stale (>5 min) reply is read one by one', voiced.map((e) => e.text));
  ok(stale.length === 1 && /\b4\b/.test(stale[0].text), 'exactly one "Có 4 tin cũ …" line covers the stale rest', stale.map((e) => e.text));
  ok(voiced.some((e) => /Tin mới bản dựng/.test(e.text)), 'a reply under 5 min old is still spoken whole', voiced.map((e) => e.text));
  ok(voiced.findIndex((e) => /Tin mới bản dựng/.test(e.text)) < voiced.findIndex((e) => /tin cũ/.test(e.text)), 'the fresh item is spoken before the collapsed stale line', voiced.map((e) => e.text));
  ok(chars / 13 <= 60, `the whole release stays within ~60 s at 13 chars/s (${chars} chars = ${(chars / 13).toFixed(1)} s)`, chars);
}

console.log(`\ncheck:speech-lag ${pass}/${pass + fail} passed`);
console.log(`${fail ? 'RED' : 'GREEN'} ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
