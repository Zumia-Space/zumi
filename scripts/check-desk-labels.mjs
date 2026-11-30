// T-31-DESK speech (J-05 hoi-thu-bao, SPEC-rev2 3.2 / 4.1, GATE-OPUS R3, APP-CONTRACT 1): the desk reads the server's lists as served.
//   R3  a BÁO item comes from attention.fyi only: a coordinator message carrying NÓI[cls]: with no fyi entry is not an item (the app never
//       parses the marker); an fyi entry is a note item whose say is the server's text, labelled "Báo: "
//   4.1 an ask's line is labelled from ask_kind: "Hỏi: " (absent / hoi), "Thử: " (thu); the voice reads the label with a pause, never a colon
//   3.2 the Chờ anh list is attention.waiting unchanged: the HUD lists every entry in the server's order and counts waiting.length;
//       fyi and paused are never counted; kindWord is the one label rule (desk + HUD)
//   node scripts/check-desk-labels.mjs   (exit 1 on any failure)
let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); } };
const feed = await import('../src/main/desk-feed.mjs');
const hud = await import('../src/main/hud-feed.mjs');

const T0 = Date.parse('2026-11-25T09:00:00.000Z');
const at = (min) => new Date(T0 + min * 60_000).toISOString();
const TASKS = [{ id: 'V-03', title: 'Video H3 trên Colab', status: 'doing' }, { id: 'K-01', title: 'Bé học nói', status: 'doing' }];
const coord = (id, task, kind, body, min) => ({ id, task_id: task, kind, author: { name: 'coordinator', role: 'coordinator' }, body, ts: at(min) });
const st = ({ messages = [], waiting = [], fyi, paused } = {}) => ({ tasks: TASKS, messages, attention: { waiting, ...(fyi ? { fyi } : {}), ...(paused ? { paused } : {}) } });
const fyiOf = (id, task, text, cls, min) => ({ kind: 'note', id, task_id: task, text, note_class: cls, options: [], rev: 1, from: { name: 'coordinator', role: 'coordinator' }, since: at(min) });
const askOf = (id, task, text, min, extra = {}) => ({ kind: 'ask', id, task_id: task, step_id: 'ask-1', text, options: [], rev: 1, since: at(min), ...extra });

// ---------- R3: BÁO from attention.fyi only ----------
{
  const marked = coord('fb-5', 'V-03', 'reply', 'Báo cáo dài\nNÓI[xong]: Bản A100 đã chạy xong một video.', 1);
  const base = feed.deskFeed(st(), null);
  const noFyi = feed.deskFeed(st({ messages: [marked] }), base.memo);
  ok(noFyi.fresh.length === 0 && noFyi.speak.length === 0, 'R3: a NÓI[xong] message without an fyi entry is not an item (the app does not parse the marker)', noFyi.fresh.map((i) => i.key));
  const withFyi = feed.deskFeed(st({ messages: [marked], fyi: [fyiOf('fb-5', 'V-03', 'Bản A100 đã chạy xong một video.', 'xong', 1)] }), base.memo);
  const n = withFyi.fresh[0];
  ok(withFyi.fresh.length === 1 && n.kind === 'note' && n.key === 'fb-5' && n.note_class === 'xong' && n.task_title === 'Video H3 trên Colab', 'R3: an fyi entry is a note item (key, class, task title)', n);
  ok(n && n.say === 'Báo: Bản A100 đã chạy xong một video.', 'R3 + 4.1: the note says the server text, labelled "Báo: "', n && n.say);
  ok(withFyi.speak.includes('fb-5'), 'R3: the fyi note is spoken', withFyi.speak);
  const spoken = n ? feed.speakable(n, { clients: { prefixes: [], codes: [], names: [], fixedLine: 'x' } }) : '';
  ok(spoken === 'Báo, Bản A100 đã chạy xong một video.', 'R3 + 4.1: the voice reads "Báo, …" (a pause, no colon)', spoken);
  const again = feed.deskFeed(st({ messages: [marked], fyi: [fyiOf('fb-5', 'V-03', 'Bản A100 đã chạy xong một video.', 'xong', 1)] }), withFyi.memo);
  ok(again.fresh.length === 0, 'R3: the same fyi read twice is new once', again.fresh.map((i) => i.key));
  const churn = feed.deskFeed(st({ fyi: [fyiOf('fb-5', 'V-03', 'a', 'xong', 1), fyiOf('fb-6', 'V-03', 'Lại xong một video.', 'xong', 5)] }), withFyi.memo);
  ok(churn.fresh.some((i) => i.key === 'fb-6') && !churn.speak.includes('fb-6'), 'R3: the churn guard still holds for fyi notes (same task and class within 20 min: shown, not spoken)', churn.speak);
}

// ---------- 4.1: Hỏi / Thử ----------
{
  const base = feed.deskFeed(st(), null);
  const r = feed.deskFeed(st({ waiting: [askOf('ask-1', 'K-01', 'Duyệt bài mới không?', 1), askOf('ask-2', 'V-03', 'Anh thử bấm Tạo video?\nTHỬ LẠI: video chạy xong', 2, { ask_kind: 'thu' }),
    askOf('ask-3', 'V-03', 'Chọn giọng nào?\nNÓI: Anh chọn giọng cho video nhé?', 3, { ask_kind: 'hoi' })] }), base.memo);
  const say = (k) => r.fresh.find((i) => i.id === k)?.say;
  ok(say('ask-1') === 'Hỏi: Bé học nói đang chờ anh quyết.', '4.1: an ask without ask_kind is labelled "Hỏi: "', say('ask-1'));
  ok(/^Thử: /.test(say('ask-2') || ''), '4.1: ask_kind thu is labelled "Thử: "', say('ask-2'));
  ok(say('ask-3') === 'Hỏi: Anh chọn giọng cho video nhé?', '4.1: an authored NÓI: line keeps its words after the label', say('ask-3'));
  ok(feed.kindWord({ kind: 'ask' }) === 'Hỏi' && feed.kindWord({ kind: 'ask', ask_kind: 'thu' }) === 'Thử' && feed.kindWord({ kind: 'note' }) === 'Báo' && feed.kindWord({ kind: 'step' }) === '', '4.1: kindWord is the one label rule');
}

// ---------- 3.2: the Chờ anh list as served ----------
{
  const waiting = [askOf('ask-1', 'K-01', 'Duyệt?', 1), { kind: 'step', id: 'K-01/test', task_id: 'K-01', step_id: 'K-01/test', text: 'Bước chờ anh', since: at(2), rev: 1 },
    askOf('ask-2', 'V-03', 'Thử?', 3, { ask_kind: 'thu' }), { kind: 'unreceived', id: 'fb-9', task_id: 'V-03', text: 'anh nhắn', since: at(4), rev: 1 }];
  const f = hud.buildHudFeed(st({ waiting, fyi: [fyiOf('fb-5', 'V-03', 'x', 'xong', 1)], paused: [askOf('ask-p', 'K-01', 'tạm', 1)] }));
  ok(f.waitingCount === 4, '3.2: the count is attention.waiting.length (fyi and paused are never counted)', f.waitingCount);
  ok(JSON.stringify(f.waiting.map((w) => w.key)) === JSON.stringify(['ask:ask-1', 'step:K-01/test', 'ask:ask-2', 'unreceived:fb-9']), '3.2: the HUD lists every entry in the server order, no kind dropped or re-sorted', f.waiting.map((w) => w.key));
  ok(JSON.stringify(f.waiting.map((w) => w.label)) === JSON.stringify(['Hỏi', '', 'Thử', '']), '3.2: the HUD rows carry the kindWord label of each entry', f.waiting.map((w) => w.label));
}

console.log(`check:desk-labels ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
