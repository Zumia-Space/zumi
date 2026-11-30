#!/usr/bin/env node
// T-31-DESK P4 end to end (CONTRACT-DESK 5, 6, rules 1-5): the desk against a LOCAL Laneboard (vendor/laneboard, in-process on loopback), never
// the live board. The real bridge (board-bridge.mjs, its RELAY channel), the real reader (board-reader.mjs), the real agent core with the desk
// (owner build) and the real card store, on a COPY of the owner profile (--data; the live profile is refused). Every row of the write table:
//   tap an option -> ask.answer {choice}; Duyệt -> ask.answer {verdict}; own words -> ask.answer {text}; "Hỏi lại" on a card -> feedback.add
//   askback with ask_id (the ask stays open); "Hỏi lại" on a reply bubble -> feedback.add askback; each with a zumi-relay-desk- id in the journal.
// Plus: a locked board writes nothing and keeps the card; a revision conflict (the ask moved on the web board) records nothing and the card
// is replaced at the new rev (M6); an ask answered elsewhere closes the card as answered (M6); a double tap writes once; an unknown key is
// refused; a retried askback is deduped; a forced read follows every write; the logs hold no say, text, question or answer.
//   node scripts/e2e-desk-board.mjs [--data <COPY of the profile>] [--out <dir for the journal and board read-back>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBridge } from '../src/main/board-bridge.mjs';
import { createBoardReader } from '../src/main/board-reader.mjs';
import { createAgentCore } from '../src/main/agent-core.mjs';
import { createCards } from '../tauri/sidecar/cards.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LANEBOARD = path.join(ROOT, 'vendor', 'laneboard');
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
let pass = 0, fail = 0;
const ok = (c, name, detail = '') => { if (c) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); } };
const until = async (fn, ms = 3000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise((r) => setTimeout(r, 20)); } };

const dataArg = arg('--data');
if (dataArg && /AppData[\\/]Roaming[\\/]space\.zumia\.preview/i.test(path.resolve(dataArg))) { console.error('refused: --data must be a COPY of the profile, never the live one'); process.exit(2); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zumi-desk-e2e-'));
const dataDir = dataArg ? path.resolve(dataArg) : path.join(tmp, 'profile');
fs.mkdirSync(dataDir, { recursive: true });
const outDir = arg('--out') ? path.resolve(arg('--out')) : null;

const { createBoard } = await import(pathToFileURL(path.join(LANEBOARD, 'src', 'board.mjs')).href);
const { createServer } = await import(pathToFileURL(path.join(LANEBOARD, 'src', 'server.mjs')).href);

// Words that must never reach a log line (S6): every say, text, question and typed answer below.
const SECRET_WORDS = ['Anh chọn giọng nào', 'Giọng Việt', 'Anh duyệt bản dựng', 'trang giới thiệu', 'Thêm phần giá và liên hệ', 'chạy thử quảng cáo', 'ngân sách nào', 'Bản mới thế nào', 'Em gửi bản mới rồi', 'Câu chữ trang chủ', 'Bước 3 khi nào xong'];

let upstream = null;
let bridge = null;
try {
  // ---------- the local board: one task, five owner asks, a coordinator ----------
  const board = createBoard({ dataDir: path.join(tmp, 'board') });
  const owner = fs.readFileSync(board.bootstrapTokenFile, 'utf8').trim();
  upstream = createServer(board);
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  let seq = 0;
  const W = (tok, op, target_id, data, extra = {}) => board.write(tok, { version: 1, request_id: `seed-e2e-${String(++seq).padStart(4, '0')}`, op, target_id, data, ...extra });
  const T = 'T-31-DESK';
  const steps = ['s1', 's2', 's3', 's4', 's5'].map((id) => ({ id, label: `decide ${id}`, zone: 'owner', state: 'todo' }));
  const made = W(owner, 'task.create', T, { title: 'Zumi front desk', status: 'open', steps }, { expected_revision: 0 });
  ok(made.ok, 'setup: the local board holds the task', made);
  const coord = W(owner, 'token.issue', 'cos-e2e', { role: 'coordinator' });
  ok(coord.ok && typeof coord.token === 'string', 'setup: a coordinator token on the local board', coord.ok);
  const raise = (step, text, options) => W(owner, 'ask.raise', T, { step_id: step, text, ...(options ? { options } : {}) });
  const A = {
    opt: raise('s1', '[GIỌNG] Chọn giọng nào cho bản tin?\nMặc định: giọng Việt\nNÓI: Anh chọn giọng nào cho bản tin nhé?', [{ key: 'vi', label: 'Giọng Việt' }, { key: 'en', label: 'Giọng Anh' }]).id,
    ok: raise('s2', 'Duyệt bản dựng tối nay?\nMặc định: duyệt\nNÓI: Anh duyệt bản dựng tối nay nhé?').id,
    note: raise('s3', 'Cần thêm gì cho trang giới thiệu?\nNÓI: Anh muốn thêm gì cho trang giới thiệu?').id,
    money: raise('s4', '[TIỀN] Chi 500k chạy thử quảng cáo?\nMặc định: chưa chi\nNÓI: Anh duyệt khoản chạy thử quảng cáo nhé?').id,
    back: raise('s5', 'Câu chữ trang chủ đã ổn chưa?\nNÓI: Câu chữ trang chủ đã ổn chưa anh?').id,
  };
  ok(Object.values(A).every((id) => /^ask-\d+$/.test(id)), 'setup: five owner asks are waiting', A);

  // ---------- the app side: bridge, reader, agent core with the desk, the card store ----------
  let locked = false;
  bridge = createBridge({ upstreamOrigin: `http://127.0.0.1:${upstream.address().port}`, getToken: () => owner, publicDir: path.join(LANEBOARD, 'public') });
  await bridge.port();
  const liveBoard = {
    status: () => ({ mode: 'live', configured: true, locked }),
    bridgePort: () => bridge.port(),
    bridgeHeaders: async () => bridge.callerHeaders(),
    relay: (op, body) => bridge.relay(op, body),
  };
  let reads = 0;
  const reader = createBoardReader({ liveBoard, fetchImpl: (url, init) => { reads++; return fetch(url, init); } });
  const logs = [];
  const said = [];
  let changes = 0;
  const settingsFile = path.join(dataDir, 'settings.json');
  const settings = () => { try { return JSON.parse(fs.readFileSync(settingsFile, 'utf8')); } catch { return {}; } };
  const agent = createAgentCore({
    dataDir, settings, saveSettings: (p) => ({ ...settings(), ...p }), ownerBuild: true,
    say: (kind, payload) => { said.push({ kind, key: payload.key }); return { action: 'say' }; },
    relay: (op, body) => liveBoard.relay(op, body),
    deskClients: () => ({ v: 1, prefixes: ['C-', '3K-', 'R-', 'PAY-'], codes: [], names: [], fixedLine: 'Có tin mới ở một việc của khách, anh xem chữ trên màn hình nhé.' }),
    boardStatus: () => liveBoard.status(), deskRead: (o) => reader.getState(o), onDeskChange: () => { changes++; },
    log: (m) => logs.push(m),
  });
  const cards = createCards({ dataDir, log: (m) => logs.push(m) });
  agent.attachCards(cards);
  const read = async () => { const r = await reader.getState({ maxAgeMs: 0 }); if (r.ok) await agent.onBoardState(r.state); return r; };
  const r0 = await read();
  ok(r0.ok, 'read: the reader reads the local board through the bridge', r0.reason);
  const boardCards = () => cards.list().items.filter((c) => c.source.type === 'board');
  const cardOf = (askId) => boardCards().find((c) => c.source.ref.startsWith(`${T}/${askId}@`));
  ok(boardCards().length === 5 && Object.values(A).every((id) => cardOf(id)), 'cards: the five waiting asks are five board cards (baseline: none spoken)', boardCards().map((c) => c.source.ref));
  ok(said.length === 0 && agent.desk.list().items.length === 0, 'baseline: nothing spoken, no bubble');
  const money = cardOf(A.money);
  ok(money && money.recommended === null && money.title === 'Hỏi: Anh duyệt khoản chạy thử quảng cáo nhé?', 'cards: the [TIỀN] card suggests nothing; its title is the NÓI line after the Hỏi label (SPEC-rev2 4.1)', money && [money.title, money.recommended]);

  // a front-desk reply arrives -> a bubble
  const msg = W(owner, 'feedback.add', T, { kind: 'note', text: 'Bản mới thế nào em?' });
  const reply = W(coord.token, 'feedback.add', T, { kind: 'reply', reply_to: msg.id, text: 'Chốt: em đã gửi bản mới.\nNÓI: Em gửi bản mới rồi, anh nghe thử nhé.' });
  ok(reply.ok, 'setup: the front desk replies to the owner message', reply);
  await read();
  const bubble = agent.desk.list().items.find((b) => b.key === reply.id);
  ok(bubble && bubble.say === 'Em gửi bản mới rồi, anh nghe thử nhé.' && said.some((s) => s.kind === 'desk' && s.key === reply.id), 'bubble: the reply is a bubble and one desk line', bubble);

  const events = () => board.events(owner, 0, 5000).filter((e) => String(e.request_id || '').startsWith('zumi-relay-desk-'));
  const forcedReadAfter = async (n0) => until(() => reads > n0, 2000);
  const answer = (askId, ans) => { const c = cardOf(askId); return cards.handlers['cards.answer'](c.id, ans); };

  // ---------- the write table ----------
  let n0 = reads;
  const rOpt = await answer(A.opt, { option: 'o1' });
  ok(rOpt.ok && rOpt.card.state === 'answered', 'row 1: a tap on an option closes the card on the board\'s ok', rOpt);
  ok(await forcedReadAfter(n0), 'row 1: a forced read follows the write');
  n0 = reads;
  const rOk = await answer(A.ok, { option: 'approve' });
  ok(rOk.ok, 'row 2: Duyệt closes the card', rOk);
  await forcedReadAfter(n0);
  const rNote = await answer(A.note, { text: 'Thêm phần giá và liên hệ.' });
  ok(rNote.ok, 'row 3: own words in the card\'s field close the card', rNote);
  const keyOf = (askId) => { const c = cardOf(askId); return c ? c.source.ref.split('/').pop() : null; };
  n0 = reads;
  const backKey = keyOf(A.back);
  const rBack = await agent.desk.askback({ key: backKey, text: 'Câu chữ trang chủ cần sửa đoạn nào?', draft_id: 'e2e-card-0001' });
  ok(rBack.ok === true, 'row 4: "Hỏi lại" on a card writes an askback', rBack);
  ok(await forcedReadAfter(n0), 'row 4: a forced read follows the askback');
  const rReply = await agent.desk.askback({ key: reply.id, text: 'Bước 3 khi nào xong?', draft_id: 'e2e-reply-0001' });
  ok(rReply.ok === true, 'row 5: "Hỏi lại" on the reply bubble writes an askback', rReply);
  const rRetry = await agent.desk.askback({ key: reply.id, text: 'Bước 3 khi nào xong?', draft_id: 'e2e-reply-0001' });
  ok(rRetry.ok === true && events().filter((e) => e.request_id === 'zumi-relay-desk-e2e-reply-0001').length === 1, 'row 5: a retry of the same words is deduped by the board (one journal entry)', rRetry);
  const rUnknown = await agent.desk.askback({ key: 'fb-999999', text: 'x', draft_id: 'e2e-unknown-01' });
  ok(rUnknown.ok === false && rUnknown.reason === 'bad_request', 'askback: an unknown key is refused (bad_request)', rUnknown);
  const rLong = await agent.desk.askback({ key: reply.id, text: 'y'.repeat(501), draft_id: 'e2e-long-0001' });
  ok(rLong.ok === false && rLong.reason === 'bad_text', 'askback: over 500 characters is refused, never cut', rLong);

  // ---------- locked, M6, double tap ----------
  await until(async () => { await read(); return cardOf(A.back) && cardOf(A.back).source.ref.endsWith('@2'); });
  ok(cardOf(A.back) && cardOf(A.back).source.ref === `${T}/${A.back}@2`, 'rev: after its askback the ask waits at rev 2 and its card is replaced (not spoken again)', cardOf(A.back) && cardOf(A.back).source.ref);
  const before = events().length;
  locked = true;
  const rLocked = await answer(A.money, { option: 'approve' });
  ok(rLocked.ok === false && rLocked.error === 'locked' && cardOf(A.money) && cardOf(A.money).state === 'open' && events().length === before, 'locked: the tap is refused before any write; the card stays open', rLocked);
  locked = false;
  const webBack = W(owner, 'feedback.add', T, { kind: 'askback', ask_id: A.money, text: 'web askback' });
  ok(webBack.ok, 'setup (M6): the ask moves to rev 2 on the web board, the app has not read it yet');
  const stale = cardOf(A.money);
  const rConflict = await cards.handlers['cards.answer'](stale.id, { option: 'approve' });
  ok(rConflict.ok === false && rConflict.error === 'changed' && !cards.list({ all: true }).items.some((c) => c.id === stale.id && c.state === 'answered'), 'M6: a revision conflict records nothing; the person is told the question changed', rConflict);
  await until(() => cardOf(A.money) && cardOf(A.money).source.ref.endsWith('@2'));
  ok(cardOf(A.money) && cardOf(A.money).source.ref === `${T}/${A.money}@2` && !cards.list({ all: true }).items.some((c) => c.id === stale.id), 'M6: the forced read replaces the card with the new rev', cardOf(A.money) && cardOf(A.money).source.ref);
  const fresh = cardOf(A.money);
  const [d1, d2] = await Promise.all([cards.handlers['cards.answer'](fresh.id, { option: 'approve' }), cards.handlers['cards.answer'](fresh.id, { option: 'approve' })]);
  const moneyWrites = events().filter((e) => e.op === 'ask.answer' && e.target_id === A.money);
  ok([d1, d2].filter((r) => r.ok).length === 1 && [d1, d2].some((r) => r.error === 'in_flight') && moneyWrites.length === 1, 'double tap: one write, the second tap in_flight', { d1, d2, writes: moneyWrites.length });
  // M6, the other branch: the ask was answered elsewhere -> the card closes as answered
  await read();
  const backCard = cardOf(A.back);
  W(owner, 'ask.answer', A.back, { text: 'answered on the web board' }, { expected_revision: 2 });
  const rGone = await cards.handlers['cards.answer'](backCard.id, { option: 'approve' });
  const goneCard = cards.list({ all: true }).items.find((c) => c.id === backCard.id);
  ok(rGone.ok === true && goneCard.state === 'answered' && goneCard.answer.result && goneCard.answer.result.already_answered === true, 'M6: an ask answered elsewhere closes the card as answered (already_answered)', { rGone, result: goneCard && goneCard.answer });

  // ---------- the board, read back ----------
  const view = board.view(owner);
  const ask = (id) => view.asks.find((a) => a.id === id) || {};
  const journal = events();
  const byTarget = (id) => journal.filter((e) => e.target_id === id);
  const evOpt = byTarget(A.opt)[0], evOk = byTarget(A.ok)[0], evNote = byTarget(A.note)[0];
  ok(ask(A.opt).status === 'answered' && evOpt && evOpt.op === 'ask.answer' && evOpt.data.choice === 'vi', 'read-back row 1: ask.answer { choice: vi } (o1 -> the board key)', evOpt && evOpt.data);
  ok(ask(A.ok).status === 'answered' && evOk && evOk.data.verdict === 'approve', 'read-back row 2: ask.answer { verdict: approve }', evOk && evOk.data);
  ok(ask(A.note).status === 'answered' && evNote && evNote.data.text === 'Thêm phần giá và liên hệ.' && ask(A.note).answer.text === 'Thêm phần giá và liên hệ.', 'read-back row 3: ask.answer { text } verbatim', evNote && evNote.data);
  const backs = journal.filter((e) => e.op === 'feedback.add');
  const cardBack = backs.find((e) => e.data.ask_id === A.back);
  const replyBack = backs.find((e) => e.request_id === 'zumi-relay-desk-e2e-reply-0001');
  ok(cardBack && cardBack.data.kind === 'askback' && cardBack.data.step_id === 's5' && cardBack.data.text === 'Câu chữ trang chủ cần sửa đoạn nào?' && cardBack.target_id === T, 'read-back row 4: feedback.add askback with ask_id and step_id, text verbatim', cardBack && cardBack.data);
  ok(replyBack && replyBack.data.kind === 'askback' && !replyBack.data.ask_id && replyBack.data.text === 'Bước 3 khi nào xong?', 'read-back row 5: feedback.add askback on the task, no ask_id', replyBack && replyBack.data);
  ok(journal.length > 0 && journal.every((e) => /^zumi-relay-desk-[a-z0-9-]+$/.test(e.request_id)) && journal.every((e) => ['ask.answer', 'feedback.add'].includes(e.op)), 'journal: every desk write is ask.answer or feedback.add with a zumi-relay-desk- id', journal.map((e) => `${e.op}:${e.request_id}`));
  ok(!board.events(owner, 0, 5000).some((e) => e.op === 'ping.send'), 'journal: no ping.send');
  const sameIds = new Set(journal.map((e) => e.request_id));
  ok(sameIds.size === journal.length, 'journal: every attempt has its own request id', journal.length);
  ok(changes > 0, 'desk:change fired for the bubble');
  // ---------- S6: no say, text, question or answer in the logs ----------
  const leaked = logs.filter((l) => SECRET_WORDS.some((w) => l.includes(w)));
  ok(logs.length > 0 && leaked.length === 0, 'S6: the logs carry ids, keys, kinds and codes only', leaked.slice(0, 3));
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'journal-desk.json'), JSON.stringify(journal.map((e) => ({ seq: e.seq, op: e.op, target_id: e.target_id, request_id: e.request_id, data: e.data })), null, 1));
    fs.writeFileSync(path.join(outDir, 'board-readback.json'), JSON.stringify({ asks: Object.values(A).map((id) => ({ id, status: ask(id).status, rev: ask(id).rev, answer: ask(id).answer || null })), askbacks: backs.map((e) => ({ target_id: e.target_id, request_id: e.request_id, data: e.data })) }, null, 1));
    fs.writeFileSync(path.join(outDir, 'desk-log.txt'), logs.join('\n'));
    console.log(`wrote ${outDir}`);
  }
} catch (e) {
  fail++; console.log(`FAIL e2e crashed: ${(e && e.stack) || e}`);
} finally {
  try { if (bridge && typeof bridge.close === 'function') await bridge.close(); } catch (e) { console.log(`note: bridge close: ${(e && e.message) || e}`); }
  if (upstream) await new Promise((r) => upstream.close(r));
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`\ne2e-desk-board ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
