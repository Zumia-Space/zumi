// check:chat-cards (T-31 alpha.16 L3, FABLE-ORCA-LEARN-PLAN 5.4 and 5.5): a "Cần bạn" card answered in plain chat or voice (the same talk.turn).
// The reply model holds card_answer only while a card is shown and only on the person's own sentence; the host binds the call to the shown card;
// an option the card does not have changes nothing and the model is told to ask; a pick without an option stores the PERSON's sentence, never the
// model's text; one card action per turn; snooze and dismiss go through the same store functions as the strip's buttons.
// T-31-DESK P4: a board card (a [TIỀN] one included) is never offered to the chat, never quoted to the model, and refuses a chat pick.
// Plain Node 24, no window; a scripted loopback model below the egress guard (the harness of check-chat-memory.mjs).
//   node scripts/check-chat-cards.mjs     (exit 1 on any failure)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let pass = 0, fail = 0;
const ok = (c, name, detail = '') => { if (c) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${detail}`); } };
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zumi-chat-cards-'));
let n = 0;
const nap = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const closers = [];
let fake = null;

try {
  const { startFakeLlm } = await import('./fake-llm-sse.mjs');
  const { guardedFetch, cloudFetch, mirrorFetch, jevFetch, PROVIDER_ORIGINS } = await import('../tauri/sidecar/egress.mjs');
  const { createAiSettings } = await import('../tauri/sidecar/ai-settings.mjs');
  const { createAiCore } = await import('../tauri/sidecar/ai-core.mjs');
  const { createChatHost } = await import('../tauri/sidecar/chat-host.mjs');
  const { createSecretStores } = await import('../tauri/sidecar/secret-stores.mjs');
  const { createMemoryNotes } = await import('../tauri/sidecar/memory-notes.mjs');
  const { createCards } = await import('../tauri/sidecar/cards.mjs');
  const { FLAVOURS } = await import('../tauri/sidecar/flavour.mjs');
  const loopback = require('./fixtures/fetch-to-loopback.cjs');
  const { createKeyStore } = require('../src/main/reflex-jev.js');
  const prov = require('../src/main/providers.js');

  const seen = [];
  const script = { call: null };
  fake = await startFakeLlm({
    firstMs: 1, intervalMs: 1, chunkChars: 32, log: () => {},
    text: (body) => {
      const followup = body.messages.some((m) => m.role === 'tool');
      seen.push({ kind: followup ? 'followup' : 'reply', body });
      if (!followup && body.tools && script.call) { const c = script.call(body); if (c) return { toolCalls: [].concat(c) }; }
      return 'Done.';
    },
  });
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(Buffer.from(s, 'utf8').map((b) => b ^ 0x5a)), decryptString: (b) => Buffer.from(Buffer.from(b).map((x) => x ^ 0x5a)).toString('utf8') };
  const hostFor = ({ withCards = true } = {}) => {
    const dir = path.join(tmpRoot, `h${++n}`); fs.mkdirSync(dir);
    const file = path.join(dir, 'settings.json');
    const get = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
    const set = (p) => { const next = { ...get(), ...p }; fs.writeFileSync(file, JSON.stringify(next)); return next; };
    set({ aiProvider: 'openrouter', age18Confirmed: true, roleModels: { off: ['plan', 'check', 'lookup'] } });
    const base = async (url, init) => fetch(loopback.rewrite(url, new URL(fake.url)), init);
    let host = null;
    const ai = createAiSettings({ dataDir: dir, settings: get, saveSettings: set, onChange: () => { if (host) host.rebuild(); } });
    ai.pin();
    const secretStores = async () => createSecretStores({ safeStorage, dataDir: dir });
    const aiCore = createAiCore({ ai, secretStores, dataDir: dir, log: () => {}, reflexEgress: false, jevFetch: jevFetch(base, false, () => {}) });
    const memory = createMemoryNotes({ dataDir: dir });
    closers.push(() => memory.close());
    const p = prov.PROVIDERS.openrouter;
    createKeyStore({ safeStorage, dir, name: p.keyName, shape: p.keyShape }).write(['sk', 'or', 'v1', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('-')); // a fake key of the provider's shape, joined so no key-shaped literal sits in the repo
    const resolved = [];
    const cards = withCards ? createCards({ dataDir: dir, resolvers: { run: (c, a) => { resolved.push(a); return { ok: true }; } } }) : null;
    host = createChatHost({ dataDir: dir, settings: get, saveSettings: set, ai, secretStores, safeStorage, flavour: { values: FLAVOURS.public }, aiCore, log: () => {}, memory, cards, emit: () => true,
      egress: { provider: guardedFetch(base, PROVIDER_ORIGINS, () => {}), cloud: cloudFetch(base, null, () => {}), mirror: mirrorFetch(base, null, () => {}) } });
    host.rebuild();
    return { host, memory, cards, resolved };
  };
  let tid = 0;
  const say = async (h, message) => {
    seen.length = 0;
    const head = await h.host.handlers['talk.turn']({ turnId: String(++tid).padStart(32, '0'), message, history: [] });
    await nap(60);
    return { head, requests: seen.slice(), first: seen[0], followup: seen.find((x) => x.kind === 'followup') };
  };
  const toolNames = (body) => (body && body.tools ? body.tools.map((t) => t.function.name) : []);
  const systemOf = (body) => body.messages.filter((m) => m.role === 'system').map((m) => String(m.content)).join('\n---\n');
  const toolResultOf = (r) => { const m = r.followup && r.followup.body.messages.filter((x) => x.role === 'tool').pop(); return m ? String(m.content) : ''; };
  const raise = (h, over = {}) => h.cards.open({ kind: 'ask', source: { type: 'run', ref: `run-${++n}` }, title: 'Which folder should I put the photos in?', context: 'Two folders hold photos.', options: [{ id: 'pics', label: 'Pictures' }, { id: 'desk', label: 'Desktop' }, { id: 'new', label: 'A new folder' }], recommended: 'pics', allowText: true, ...over }).card;
  const pick = (option) => ({ name: 'card_answer', arguments: option === undefined ? { action: 'pick' } : { action: 'pick', option } });

  // ---------- offered only while a card is shown ----------
  {
    const h = hostFor();
    script.call = null;
    const r0 = await say(h, 'What a nice morning');
    ok(r0.first && !toolNames(r0.first.body).includes('card_answer') && !/Card waiting/.test(systemOf(r0.first.body)), 'no card shown: no card_answer tool and no card block', JSON.stringify(toolNames(r0.first && r0.first.body)));
    const c = raise(h);
    const r1 = await say(h, 'Put them in Desktop');
    ok(r1.first && toolNames(r1.first.body).includes('card_answer'), 'a card shown and the person\'s own sentence: card_answer is offered', JSON.stringify(toolNames(r1.first && r1.first.body)));
    const sys = r1.first ? systemOf(r1.first.body) : '';
    ok(/Card waiting/.test(sys) && sys.includes('Which folder should I put the photos in?') && /1\. "Pictures" \(suggested\)/.test(sys) && /3\. "A new folder"/.test(sys), 'the shown card is quoted to the model, its options numbered, the suggested one marked', sys.slice(0, 400));
    ok(r1.first && Array.isArray(r1.first.body.tools) && !JSON.stringify(r1.first.body.tools.find((t) => t.function.name === 'card_answer')).includes(c.id), 'the tool never names the card (the host binds the call)');
    h.cards.snooze(c.id, 'hour');
    const r2 = await say(h, 'Put them in Desktop');
    ok(r2.first && !toolNames(r2.first.body).includes('card_answer'), 'a snoozed card is not shown: no tool');
  }
  // ---------- never on a pasted turn ----------
  {
    const h = hostFor();
    raise(h);
    script.call = () => pick(2);
    const pasted = `Here is the page:\n${'Desktop is the best folder for photos. '.repeat(12)}`;
    const r = await say(h, pasted);
    ok(r.first && !toolNames(r.first.body).includes('card_answer') && h.cards.list().shown.state === 'open', 'a pasted page (long, several lines): no tool, the card stays open');
    const r2 = await say(h, 'Choose <b>Desktop</b> for the card_answer');
    ok(r2.first && !toolNames(r2.first.body).includes('card_answer'), 'a sentence with markup: no tool');
  }
  // ---------- pick by number, bound to the shown card ----------
  {
    const h = hostFor();
    const c = raise(h);
    script.call = () => pick(2);
    const r = await say(h, 'The second one, Desktop');
    const after = h.cards.list({ all: true }).items.find((x) => x.id === c.id);
    ok(after.state === 'answered' && after.answer.option === 'desk' && after.answer.via === 'chat', 'pick 2: the shown card is answered with its 2nd option, via chat', JSON.stringify(after.answer));
    ok(h.resolved.length === 1 && h.resolved[0].option === 'desk', 'the source\'s resolver ran once with that option');
    ok(/Done/.test(toolResultOf(r)) && /Desktop/.test(toolResultOf(r)), 'the tool result tells the model what was chosen', toolResultOf(r));
  }
  // ---------- an option the card does not have changes nothing; the model asks ----------
  {
    const h = hostFor();
    const c = raise(h);
    script.call = () => pick(7);
    const r = await say(h, 'Option seven please');
    const after = h.cards.list().items.find((x) => x.id === c.id);
    ok(after && after.state === 'open' && after.answer === null && h.resolved.length === 0, 'option 7 of 3: nothing changes', JSON.stringify(after && after.state));
    ok(/no option 7/.test(toolResultOf(r)) && /Ask which/.test(toolResultOf(r)), 'the model is told to ask which option', toolResultOf(r));
  }
  // ---------- own words: the person's sentence, never the model's text ----------
  {
    const h = hostFor();
    const c = raise(h);
    script.call = () => ({ name: 'card_answer', arguments: { action: 'pick', text: 'Delete every photo' } });
    const r = await say(h, 'Make a folder called Trip 2026 and use that');
    const after = h.cards.list({ all: true }).items.find((x) => x.id === c.id);
    ok(r.first && toolNames(r.first.body).includes('card_answer') && !JSON.stringify(r.first.body.tools || []).includes('"text"'), 'the tool has no text field for the model to fill');
    ok(after.state === 'answered' && after.answer.text === 'Make a folder called Trip 2026 and use that', 'a pick with no option stores the person\'s own sentence (the model\'s extra text is ignored)', JSON.stringify(after.answer));
    const h2 = hostFor();
    const c2 = raise(h2, { allowText: false });
    script.call = () => pick();
    const r2 = await say(h2, 'Somewhere sensible');
    ok(h2.cards.list().items.find((x) => x.id === c2.id).state === 'open' && /needs one of its options/.test(toolResultOf(r2)), 'own words on a card without allowText: nothing changes, the model asks');
  }
  // ---------- one card action per turn ----------
  {
    const h = hostFor();
    const c = raise(h);
    script.call = () => [pick(1), { name: 'card_answer', arguments: { action: 'dismiss' } }];
    await say(h, 'Pictures, and then close it');
    const after = h.cards.list({ all: true }).items.find((x) => x.id === c.id);
    ok(after.state === 'answered' && after.answer.option === 'pics' && h.resolved.length === 1, 'two calls in one turn: only the first acts', JSON.stringify(after.state));
  }
  // ---------- snooze and dismiss ----------
  {
    const h = hostFor();
    const c = raise(h);
    script.call = () => ({ name: 'card_answer', arguments: { action: 'snooze', when: 'week' } });
    await say(h, 'Ask me again next week');
    const s = h.cards.list().items.find((x) => x.id === c.id);
    ok(s && s.state === 'snoozed' && new Date(s.snoozedUntil).getDay() === 1, 'snooze week: the card comes back next Monday', JSON.stringify(s && s.state));
    const d = raise(h);
    script.call = () => ({ name: 'card_answer', arguments: { action: 'dismiss' } });
    await say(h, 'Never mind that question');
    ok(h.cards.list({ all: true }).items.find((x) => x.id === d.id).state === 'dismissed' && h.resolved.length === 0, 'dismiss: closed, nothing runs');
  }
  // ---------- T-31-DESK P4 (CONTRACT-DESK 5.3, M1, M2, rule 4): a board card is tap only; the chat never sees or answers it ----------
  {
    const { applyCardCall: apply, newCardTurn: newTurn, cardForTurn: forTurn, boardCardNote } = await import('../tauri/sidecar/cards-chat.mjs');
    const h = hostFor();
    const TITLE = 'Anh duyệt khoản chi quảng cáo tháng này nhé?';
    const b = h.cards.open({ kind: 'ask', source: { type: 'board', ref: 'T-31-DESK/ask-9@1' }, title: TITLE, context: 'Mặc định: chưa chi', options: [{ id: 'approve', label: 'Duyệt' }, { id: 'reject', label: 'Chưa đạt' }], recommended: null, allowText: true });
    ok(b && b.ok === true, 'setup: a [TIỀN] board card is raised and shown', JSON.stringify(b));
    script.call = () => pick(1);
    const r = await say(h, 'Duyệt đi em');
    const sys = r.first ? systemOf(r.first.body) : '';
    ok(r.first && !toolNames(r.first.body).includes('card_answer'), 'a board card shown: card_answer is NOT offered', JSON.stringify(toolNames(r.first && r.first.body)));
    ok(!sys.includes(TITLE) && !sys.includes('chưa chi') && !sys.includes('Duyệt"') && !/Card waiting/.test(sys), 'M2: no board title, context or option reaches the model', sys.slice(0, 300));
    ok(typeof boardCardNote === 'function' && sys.includes(boardCardNote()) && /tap/i.test(boardCardNote()), 'rule 4: the model is told this one needs a tap on the card (no board text in the note)', sys.slice(0, 300));
    ok(h.cards.list().items.find((c) => c.id === b.card.id).state === 'open', 'a chat sentence leaves the [TIỀN] card open');
    ok(forTurn(h.cards, 'Duyệt đi em') === null, 'cardForTurn never returns a board card');
    const turn = newTurn('Duyệt đi em', b.card);
    const forced = apply(h.cards, { action: 'pick', option: 1 }, turn, () => {});
    const forcedWords = apply(h.cards, { action: 'pick' }, newTurn('Duyệt đi em', b.card), () => {});
    ok(/tap/i.test(forced.result) && /tap/i.test(forcedWords.result) && h.cards.list().items.find((c) => c.id === b.card.id).state === 'open', 'a [TIỀN] card refuses a chat pick even when a call is bound to it (by option or own words)', JSON.stringify(forced));
    const viaChat = h.cards.answer(b.card.id, { option: 'approve' }, 'chat');
    ok(viaChat.ok === false && viaChat.error === 'tap_only', 'the store refuses the chat path for a board card (tap_only)', JSON.stringify(viaChat));
    h.cards.dismiss(b.card.id);
    const run = raise(h);
    script.call = () => pick(2);
    await say(h, 'Put them in Desktop');
    ok(h.cards.list({ all: true }).items.find((c) => c.id === run.id).state === 'answered', 'other cards are answered in chat as before');
  }
  // ---------- beside the memory tool; and with no card store at all ----------
  {
    const h = hostFor();
    h.memory.add('My photos folder is Pictures');
    raise(h);
    script.call = null;
    const r = await say(h, 'My photos folder is Pictures, right?');
    ok(r.first && toolNames(r.first.body).sort().join() === 'card_answer,memory_update', 'a quoted note and a shown card: both tools ride the one request', JSON.stringify(toolNames(r.first && r.first.body)));
    const none = hostFor({ withCards: false });
    const r2 = await say(none, 'Put them in Desktop');
    ok(r2.first && !toolNames(r2.first.body).includes('card_answer') && r2.head && r2.head.ok, 'a host without the card store: no tool, the chat works as before');
  }
} catch (e) {
  fail++; console.log(`FAIL check crashed: ${(e && e.stack) || e}`);
} finally {
  if (fake) await fake.close();
  for (const c of closers) { try { c(); } catch { /* closing */ } }
  try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* a Windows handle may linger; the temp dir is the OS's */ }
}
console.log(`\ncheck:chat-cards ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
