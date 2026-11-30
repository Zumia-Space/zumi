// T-31-DESK P3 (CONTRACT-DESK.md sections 2, 3, 4.1, 7, 10): what Zumi speaks from the front desk, checked on fixtures
// cut from the real board state of 23-11 (scripts/fixtures/desk-board.json: before / after / later reads).
//   1. a front-desk reply is found, with its text verbatim; every ask carries its question
//   2. a "CoS:" hand-off, a receipt and a progress post (cos-report) are not desk items
//   3. a second reply to the same owner message is shown (fresh) but not spoken
//   4. the first read is a baseline: nothing is spoken or shown
//   5. a restart (a new agent core on the same data dir) repeats nothing; a failed read leaves the memo untouched
//   6. a client task speaks only the fixed line (by code, by listed name, and when the client list is missing);
//      money figures are masked; an internal task is spoken
//   node scripts/check-desk.mjs   (exit 1 on any failure)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); } };

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/desk-board.json', import.meta.url), 'utf8'));
const FIXED = 'Có tin mới ở một việc của khách, anh xem chữ trên màn hình nhé.';
// The shape of the owner value clientTasksFile (the client-task list), with the fake client name the fixture uses.
const CLIENTS = { prefixes: ['C-', '3K-', 'R-', 'PAY-'], codes: [], names: ['Orvik'], fixedLine: FIXED };

async function load(rel) {
  try { return await import(new URL(rel, import.meta.url)); } catch (e) { ok(false, `module ${rel} loads`, (e && e.message) || String(e)); return null; }
}
const feedMod = await load('../src/main/desk-feed.mjs');
const hostMod = await load('../src/main/desk-host.mjs');
const coreMod = await load('../src/main/agent-core.mjs');

const ids = (list) => (list || []).map((i) => i.id);
const byKey = (list, key) => (list || []).find((i) => i.key === key) || null;

if (feedMod) {
  const { deskFeed, speakable } = feedMod;
  const base = deskFeed(FIX.before, null);
  const memo0 = base.memo;
  const after = deskFeed(FIX.after, memo0);

  // ---------- 4. baseline ----------
  const cold = deskFeed(FIX.after, null);
  ok(cold.fresh.length === 0 && cold.speak.length === 0, '4 baseline: the first read shows and speaks nothing', { fresh: ids(cold.fresh), speak: cold.speak });
  ok(cold.asks.length === 4 && cold.asks.every((a) => a.kind === 'ask'), '4 baseline: every waiting ask is still listed for the cards', ids(cold.asks));
  ok(Array.isArray(memo0.seen) && Array.isArray(memo0.asks) && Array.isArray(memo0.spokenFor) && memo0.v === 1, '4 baseline: the memo has the contract shape {v, since, seen, asks, spokenFor}', memo0);

  // ---------- 1. a reply is found ----------
  const reply = byKey(after.fresh, 'fb-31939');
  const raw = FIX.after.messages.find((m) => m.id === 'fb-31939');
  ok(Boolean(reply) && reply.kind === 'reply' && reply.v === 1, '1 reply: fb-31939 (the front desk reply of the probe) is a fresh desk item', ids(after.fresh));
  ok(Boolean(reply) && reply.text === raw.body && reply.reply_to === 'fb-31937' && reply.task_id === 'L-01-BAND' && reply.at === raw.ts, '1 reply: it carries the body verbatim, the owner message it answers, its task and time', reply && { reply_to: reply.reply_to, task: reply.task_id, at: reply.at });
  ok(Boolean(reply) && reply.task_title === FIX.after.tasks.find((t) => t.id === 'L-01-BAND').title && reply.ask === null && reply.step_id === null, '1 reply: the task title verbatim, no ask part', reply && reply.task_title);
  ok(Boolean(reply) && reply.say_src === 'fallback' && [...reply.say].length >= 1 && /[.!?…]$/.test(reply.say) && !reply.say.startsWith('Chốt') && !reply.say.includes('\n'), '1 reply: no NÓI line -> the fallback: one line of whole sentences (no 240 cut, speech cut 25-11), the "Chốt:" lead removed', reply && reply.say);
  ok(after.speak.includes('fb-31939'), '1 reply: it is spoken', after.speak);
  ok(after.asks.every((a) => typeof a.ask?.question === 'string' && a.ask.question.length > 0 && a.ask.question.length <= 300), '1 asks: every ask carries ask.question (1..300 chars)', after.asks.map((a) => a.ask && a.ask.question.length));
  const voice = byKey(after.asks, 'ask-31998-1@1');
  ok(Boolean(voice) && voice.ask.tag === 'GIỌNG' && voice.ask.question.startsWith('ZUMI TỰ NÓI') && voice.ask.default === 'tự nói thành tiếng; tiếng báo xong từng bước thì thôi không đọc nữa.' && voice.ask.rev === 1 && voice.ask.tap_only === false, '1 asks: the A1 ask parses tag, question, default and rev', voice && voice.ask);
  ok(Boolean(voice) && voice.say_src === 'fallback' && voice.say === `Hỏi: ${voice.task_title} đang chờ anh quyết.`, '1 asks: an ask without a NÓI line says "Hỏi: {task_title} đang chờ anh quyết." (SPEC-rev2 4.1 label)', voice && voice.say);
  const clientAsk = byKey(after.asks, 'ask-90053@1');
  ok(Boolean(clientAsk) && clientAsk.say_src === 'author' && clientAsk.say === 'Hỏi: Em gửi bản giao cho khách hôm nay nhé anh?', '1 asks: a NÓI line is the say, verbatim after the label (say_src author)', clientAsk && clientAsk.say);
  ok(after.speak.includes('ask-31998-1@1') && !after.speak.includes('ask-31944@1'), '1 asks: a new ask is spoken; one already waiting at the last read is not', after.speak);

  // ---------- 2. not desk items ----------
  const all = [...after.fresh, ...after.asks, ...deskFeed(FIX.after, { v: 1, since: '', seen: [], asks: [], spokenFor: [] }).fresh];
  ok(!ids(all).includes('fb-31915'), '2 not spoken: a "CoS:" hand-off (fb-31915, a coordinator reply to an owner message) is not a desk item');
  ok(!ids(all).includes('fb-31886'), '2 not spoken: a receipt (fb-31886) is not a desk item');
  ok(!ids(all).includes('fb-24600'), '2 not spoken: a progress post (cos-report fb-24600) is not a desk item');
  ok(!ids(all).some((id) => ['fb-31937', 'fb-31903', 'fb-31879', 'fb-28979', 'fb-31088'].includes(id)), '2 not spoken: owner messages are not desk items');

  // ---------- 3. second reply ----------
  const later = deskFeed(FIX.later, after.memo);
  ok(ids(later.fresh).includes('fb-28983') && !later.speak.includes('fb-28983'), '3 second reply: a later second reply to an owner message already answered aloud is shown, not spoken', { fresh: ids(later.fresh), speak: later.speak });
  const batch = deskFeed(FIX.later, memo0);
  ok(batch.speak.includes('fb-28981') && ids(batch.fresh).includes('fb-28983') && !batch.speak.includes('fb-28983'), '3 second reply: two replies to one owner message in one read -> the first spoken, the second shown', { speak: batch.speak });
  ok(!ids(later.fresh).includes('ask-31998-1') && !later.speak.some((k) => k.startsWith('ask-31998-1')) && byKey(later.asks, 'ask-31998-1@2'), '3 rev: a known ask at a new rev is listed for the cards but not spoken again (D9)', { fresh: ids(later.fresh), speak: later.speak });
  ok(later.fresh.length === 1, '3 later: only the new reply is fresh', ids(later.fresh));

  // ---------- 6. client items and masking ----------
  if (speakable) {
    const cReply = byKey(after.fresh, 'fb-31096');
    ok(Boolean(cReply) && speakable(cReply, { clients: CLIENTS, names: [] }) === FIXED, '6 client: a C- task reply speaks only the fixed line', cReply && speakable(cReply, { clients: CLIENTS, names: [] }));
    ok(speakable(clientAsk, { clients: CLIENTS, names: [] }) === FIXED, '6 client (C1): a C-53 ask whose title names no client speaks only the fixed line');
    ok(speakable(byKey(after.asks, 'ask-90091@1'), { clients: CLIENTS, names: [] }) === FIXED, '6 client (C1): a 3K-BOX ask speaks only the fixed line');
    const named = { ...reply, say: 'Em đã gửi bản nháp cho orvik rồi anh.' };
    ok(speakable(named, { clients: { ...CLIENTS, names: [] }, names: ['Orvik'] }) === FIXED, '6 client: an internal task whose say names a redact-list client (any case) speaks only the fixed line');
    ok(speakable({ ...reply, say: 'Em đã gửi bản nháp cho Orvikland rồi anh.' }, { clients: CLIENTS, names: [] }) !== FIXED, '6 client: a name only as part of a longer word is not a match (whole word)');
    const internal = speakable(reply, { clients: CLIENTS, names: [] });
    ok(internal !== FIXED && internal.length > 0 && /[.!?…]$/.test(internal), '6 internal: an internal task (L-01-BAND) is spoken, whole sentences', internal);
    const desk = speakable(voice, { clients: CLIENTS, names: [] });
    ok(desk !== FIXED && desk.includes('đang chờ anh quyết'), '6 internal: the T-31-DESK ask is spoken', desk);
    ok([null, undefined].every((c) => speakable(voice, { clients: c, names: [] }) === FIXED && speakable(reply, { clients: c, names: [] }) === FIXED), '6 client list missing (null): every item speaks only the fixed line');
    const money = speakable({ ...reply, say: 'Em cần anh duyệt 500k cho máy chủ và 2 triệu cho quảng cáo, thêm $30 nữa.' }, { clients: CLIENTS, names: [] });
    ok(!/\d/.test(money) && (money.match(/một khoản tiền/g) || []).length === 3, '6 money: 500k, 2 triệu and $30 are spoken as "một khoản tiền"', money);
    ok(speakable({ ...reply, say: 'Có 3 việc xong, 2 việc chờ.' }, { clients: CLIENTS, names: [] }).includes('3 việc'), '6 money: a bare count is not money');
    const coded = speakable({ ...reply, say: 'Việc T-31 xong, xem https://zumia.space/x nhé.' }, { clients: CLIENTS, names: [] });
    ok(!/T-31|https|zumia\.space/.test(coded), '6 sanitiser: task codes and links are not spoken', coded);
  } else ok(false, '6 speakable is exported');
}

// ---------- readClientTasks: the file is read, not trusted to exist ----------
if (hostMod) {
  const { readClientTasks } = hostMod;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-ct-'));
  const good = path.join(dir, 'good.json'); fs.writeFileSync(good, JSON.stringify({ v: 1, ...CLIENTS }));
  const bad = path.join(dir, 'bad.json'); fs.writeFileSync(bad, JSON.stringify({ v: 1, prefixes: ['C-'], codes: [], names: [], fixedLine: '' }));
  const junk = path.join(dir, 'junk.json'); fs.writeFileSync(junk, '{nope');
  ok(typeof readClientTasks === 'function' && JSON.stringify(readClientTasks(good)) === JSON.stringify({ prefixes: CLIENTS.prefixes, codes: [], names: ['Orvik'], fixedLine: FIXED }), 'clients: a good file reads as {prefixes, codes, names, fixedLine}');
  ok(typeof readClientTasks === 'function' && [path.join(dir, 'none.json'), bad, junk, null].every((f) => readClientTasks(f) === null), 'clients: missing, malformed or unset -> null (every item is then a client item)');
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---------- 5. wired into agent-core onState: memo file, restart, failed read ----------
if (coreMod) {
  const { createAgentCore } = coreMod;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-core-'));
  const said = [];
  const core = (o = {}) => createAgentCore({ dataDir: dir, settings: () => ({ talkLevel: 'normal' }), saveSettings: (p) => p, say: (kind, payload) => { said.push({ kind, payload }); return { action: 'speak' }; }, ownerBuild: true, deskClients: () => CLIENTS, ...o });
  const memoFile = path.join(dir, 'desk-state.json');
  const readMemo = () => { try { return fs.readFileSync(memoFile, 'utf8'); } catch { return null; } };
  const c1 = core();
  await c1.onBoardState(FIX.before);
  ok(fs.existsSync(memoFile) && said.filter((s) => s.kind === 'desk').length === 0, '5 core: the first read writes the memo (desk-state.json) and says nothing');
  await c1.onBoardState(FIX.after);
  const desk1 = said.filter((s) => s.kind === 'desk');
  const keys1 = desk1.map((s) => s.payload.key).sort();
  ok(JSON.stringify(keys1) === JSON.stringify(['ask-31998-1@1', 'ask-90053@1', 'ask-90091@1', 'fb-28981', 'fb-31096', 'fb-31939'].sort()), '5 core: the next read says each new item once (replies + new asks), and nothing else', keys1);
  const pClient = desk1.find((s) => s.payload.key === 'fb-31096');
  ok(Boolean(pClient) && pClient.payload.text === FIXED && pClient.payload.title === '', '5 core: a client item reaches the scheduler as the fixed line with no title (the merge line cannot name it)', pClient && pClient.payload);
  const pReply = desk1.find((s) => s.payload.key === 'fb-31939');
  ok(Boolean(pReply) && pReply.payload.title === FIX.after.tasks.find((t) => t.id === 'L-01-BAND').title && pReply.payload.text.length > 0 && typeof pReply.payload.say === 'string', '5 core: an internal reply reaches the scheduler as {key, title, text, say}', pReply && Object.keys(pReply.payload));
  const before2 = readMemo();
  const n = said.length;
  for (const badState of [undefined, null, {}, { tasks: [] }, { messages: [] }]) await c1.onBoardState(badState);
  ok(said.length === n && before2 !== null && readMemo() === before2, '5 failed read: a state without messages/attention says nothing and leaves the memo byte for byte');
  const c2 = core();
  await c2.onBoardState(FIX.after);
  ok(said.length === n, '5 restart: a new core on the same data dir says nothing for the same read', said.slice(n).map((s) => s.payload.key));
  await c2.onBoardState(FIX.later);
  ok(said.length === n, '5 restart: the later read (a second reply, a new rev) says nothing', said.slice(n).map((s) => s.payload.key));
  // Public build: no desk at all.
  const pubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-pub-'));
  const pubSaid = [];
  const pub = createAgentCore({ dataDir: pubDir, settings: () => ({}), saveSettings: (p) => p, say: (k, p) => { pubSaid.push(k); return {}; }, ownerBuild: false, deskClients: () => CLIENTS });
  await pub.onBoardState(FIX.before); await pub.onBoardState(FIX.after);
  ok(!pubSaid.includes('desk') && !fs.existsSync(path.join(pubDir, 'desk-state.json')), '5 public build: no desk line and no memo file');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(pubDir, { recursive: true, force: true });
}

// ---------- 7. MF-1 (GATE-OPUS-P3P4): ONE money mask, ported from the push server (T-31-MOBILE-push-server d363672 maskMoney and its
// test cases), plus the gate's missing forms; every spoken or bubbled desk string goes through it (title, say, the speakable text) ----------
{
  const mm = await load('../src/main/money-mask.mjs');
  const maskMoney = mm && mm.maskMoney;
  ok(typeof maskMoney === 'function', '7 mask: src/main/money-mask.mjs exports maskMoney (the one masker)');
  if (typeof maskMoney === 'function') {
    const M = 'một khoản tiền';
    // push-redact.test.mjs, verbatim
    ok(maskMoney('Approve 500k and 1.5 triệu and $20 and 2tr, 3 tỷ, 100000đ, 50 USD, €5') === `Approve ${M} and ${M} and ${M} and ${M}, ${M}, ${M}, ${M}, ${M}`, '7 mask (push): the push server\'s mixed sentence', maskMoney('Approve 500k and 1.5 triệu and $20 and 2tr, 3 tỷ, 100000đ, 50 USD, €5'));
    const pushForms = ['USD 200', 'VND 500.000', '₫200', '₫ 200', 'EUR 1,200.50', 'vnđ 2.500.000', 'usd 15', 'US$200', '$1,200', '€30', '$ 50', 'đ500',
      '1.200.000đ', '1,200,000 VND', '200 USD', '500k', '5 triệu', '2tr', '3 tỷ', '250 nghìn', '250 ngàn', 'USD 2k', '$3 triệu', '₫2tr'];
    const gateForms = ['500.000 đồng', '20 đô', '20 đô la', '300 nghìn', '300 ngàn', '3 trăm nghìn', '1.2M VND', '10 euro', '2 triệu đồng', '500 nghìn đồng', '1,5tr', '20 USD', '€5'];
    for (const t of [...pushForms, ...gateForms]) ok(maskMoney(`pay ${t} now`) === `pay ${M} now`, `7 mask: "${t}" is masked`, maskMoney(`pay ${t} now`));
    ok(maskMoney('VND 500.000 and USD 200 and ₫200') === `${M} and ${M} and ${M}`, '7 mask (push): three currency-first amounts');
    for (const t of ['Phase 2 of 4', 'version 2k24', '5 km', 'the USDA rule', 'VNDX 5', 'task C-54', 'Walk 5 km, version 2k24, step 3 of 4', '3 trăm người', '5 m', '10 eurovision', 'đô thị 2']) ok(maskMoney(t) === t, `7 mask: "${t}" is left alone`, maskMoney(t));
  }
  if (feedMod && hostMod) {
    const it = { key: 'fb-1', kind: 'reply', id: 'fb-1', task_id: 'T-31-DESK', task_title: 'Quảng cáo 20 USD', say: 'Em đã chi 500.000 đồng và 20 đô cho quảng cáo.', say_src: 'author', text: 'x', reply_to: 'fb-0', ask: null };
    const sp = feedMod.speakable(it, { clients: CLIENTS, names: [] });
    ok(!/500\.000|20 đô|đồng/.test(sp) && sp.includes('một khoản tiền'), '7 speakable: đồng and đô amounts are masked', sp);
    // the host: the payload title (the merged line reads it) and the bubbles are masked too
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-mf1-'));
    const said = [];
    const host = hostMod.createDeskHost({ dataDir: dir, say: (k, p) => { said.push(p); }, clients: () => CLIENTS });
    const st = JSON.parse(JSON.stringify(FIX.after));
    const task = st.tasks.find((t) => t.id === 'L-01-BAND');
    task.title = 'Quảng cáo 20 USD trang chủ';
    const msg = st.messages.find((m) => m.id === 'fb-31939');
    msg.body = `NÓI: Em đã chi 1.2M VND cho quảng cáo rồi anh.\n${msg.body}`;
    host.onState(FIX.before);
    host.onState(st);
    const p = said.find((x) => x.key === 'fb-31939');
    ok(p && !/20 USD/.test(p.title) && p.title.includes('một khoản tiền') && !/1\.2M/.test(p.text), '7 host: the payload title (read by the merged line) and the spoken text are masked', p && { title: p.title, text: p.text });
    ok(p && !/1\.2M/.test(p.say), '7 host: the subtitle (say) is masked', p && p.say);
    const b = host.list().items.find((x) => x.key === 'fb-31939');
    ok(b && !/20 USD/.test(b.task_title) && !/1\.2M/.test(b.say), '7 bubble: the bubble\'s title and spoken line are masked', b && { title: b.task_title, say: b.say });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------- 8. SF-5 (GATE-OPUS-P3P4): a throw in the forced read after a write never becomes an unhandled rejection ----------
if (hostMod) {
  const { createCards } = await import('../tauri/sidecar/cards.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-sf5-'));
  let boom = false;
  const rejections = [];
  const onRej = (e) => rejections.push(String((e && e.message) || e));
  process.on('unhandledRejection', onRej);
  const logs = [];
  const host = hostMod.createDeskHost({
    dataDir: dir, clients: () => CLIENTS, log: (m) => logs.push(m),
    say: () => { if (boom) throw new Error('scheduler down'); },
    relay: { answer: async () => ({ status: 200, text: '{"ok":true}' }), askback: async () => ({ status: 200, text: '{"ok":true}' }) },
    boardStatus: () => ({ mode: 'live', configured: true, locked: false }),
    readNow: async () => ({ ok: true, state: FIX.after }),
  });
  host.attachCards(createCards({ dataDir: dir }));
  host.onState(FIX.before);
  const key = host.asks()[0] && host.asks()[0].key;
  boom = true;
  const r = await host.askback({ key, text: 'Còn bước nào nữa?', draft_id: 'sf5-draft-0001' });
  await new Promise((res) => setTimeout(res, 150));
  process.off('unhandledRejection', onRej);
  ok(r.ok === true && rejections.length === 0 && logs.some((l) => /forced read failed/.test(l)), '8 SF-5: a throw in the forced read is caught and logged, no unhandled rejection', { r, rejections, logs: logs.slice(-2) });
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---- 9. the sidecar's wiring (T-31-A16-INT, found on the built app: no card, no bubble) ----
// The desk's three host seams must reach createAgentCore: on createAiSettings (which ignores them) the desk refused every write (no board
// status), took no forced read and never told the page (no desk:change, so no bubble appeared).
{
  const main = fs.readFileSync(new URL('../tauri/sidecar/main.mjs', import.meta.url), 'utf8');
  const callArgs = (name) => {
    const i = main.indexOf(`${name}({`);
    if (i < 0) return '';
    let d = 0;
    for (let j = i + name.length; j < main.length; j++) { if (main[j] === '(') d++; else if (main[j] === ')' && --d === 0) return main.slice(i, j); }
    return '';
  };
  const agentArgs = callArgs('createAgentCore'), aiArgs = callArgs('createAiSettings');
  const seams = ['boardStatus:', 'deskRead:', 'onDeskChange:'];
  ok(agentArgs && seams.every((k) => agentArgs.includes(k)), '9 main.mjs hands boardStatus, deskRead and onDeskChange to createAgentCore', seams.filter((k) => !agentArgs.includes(k)));
  ok(aiArgs && seams.every((k) => !aiArgs.includes(k)), '9 and not to createAiSettings, which ignores them', seams.filter((k) => aiArgs.includes(k)));
}

console.log(`\ncheck:desk ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
