// check:ask-user (T-31 alpha.16 L4, FABLE-ORCA-LEARN-PLAN 5.3 producer 2): the sidecar half of the agent door. The Rust loop's ask.user raises
// ONE run card through the host-only __host.cardsAsk (a card the person may answer in own words), the page cannot raise one (no
// __host.cardsAsk in the inventory, the generated allow-list or the shim), and an answer by button or in own words goes back to the host
// once as __sidecarHost.agent.resume [card id, { option } | { text }], never by time. The Rust half is tests/ask_user.rs.
//   node scripts/check-ask-user.mjs     (exit 1 on any failure)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, name, detail = '') => { if (c) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${detail}`); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const load = async (rel) => { try { return await import(new URL(rel, import.meta.url)); } catch (e) { ok(false, `import ${rel}`, (e && e.message) || String(e)); return {}; } };
const { createCards } = await load('../tauri/sidecar/cards.mjs');
const { createRunAsks, HOST_RESUME } = await load('../tauri/sidecar/run-asks.mjs');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zumi-ask-user-check-'));
let n = 0;
const dirFor = () => { const d = path.join(tmpRoot, `d${++n}`); fs.mkdirSync(d); return d; };
const tick = () => new Promise((r) => setTimeout(r, 20));
// What the Rust tool sends (ask_user.rs card_spec): ref = the chain's first run, option ids o1..o4.
const spec = (over = {}) => ({ ref: 'chat-1795000000001', title: 'Flowers or a cake?', context: 'Two ways to do it.', options: [{ id: 'o1', label: 'Flowers' }, { id: 'o2', label: 'Cake' }], recommended: 'o2', ...over });

try {
  if (typeof createRunAsks !== 'function') throw new Error('run-asks.mjs exports no createRunAsks');
  ok(HOST_RESUME === '__sidecarHost.agent.resume', 'the resume request name is the one agent_host.rs answers', HOST_RESUME);
  ok(read('tauri/src-tauri/src/agent_host.rs').includes(`pub const HOST_RESUME: &str = "${HOST_RESUME}";`), 'agent_host.rs answers that name');

  // ---------- a run card: one, ask kind, own words allowed, source run ----------
  {
    const calls = [];
    const cards = createCards({ dataDir: dirFor() });
    const asks = createRunAsks({ cards, hostCall: async (m, p) => { calls.push([m, p]); return { ok: true, id: 'chat-2' }; } });
    const r = asks.handlers['__host.cardsAsk'](spec());
    ok(r.ok === true && r.card.kind === 'ask' && r.card.source.type === 'run' && r.card.source.ref === 'chat-1795000000001', 'a run card is raised with source run and the chain ref', JSON.stringify(r));
    ok(r.card && r.card.allowText === true && r.card.recommended === 'o2' && r.card.options.length === 2, 'it may be answered in own words; the suggested choice is kept');
    const second = asks.handlers['__host.cardsAsk'](spec({ title: 'And the colour?' }));
    ok(second.ok === false && second.error === 'one_at_a_time', 'a second open ask of the same chain is refused (the store rule)', JSON.stringify(second));
    const bad = asks.handlers['__host.cardsAsk'](spec({ ref: 'chat-9', options: [{ id: 'o1', label: 'Only one' }] }));
    ok(bad.ok === false && bad.error === 'options_count', 'the store refuses a broken card and the code goes back to the loop', JSON.stringify(bad));
    ok(calls.length === 0, 'raising a card asks the host for nothing');

    // ---------- the answer goes back to the host once ----------
    const answered = cards.answer(r.card.id, { option: 'o1' }, 'button');
    await tick();
    ok(answered.ok === true && answered.card.answer.result && answered.card.answer.result.next === 'run', 'the button answer is recorded with the run resolver result', JSON.stringify(answered));
    ok(calls.length === 1 && calls[0][0] === HOST_RESUME && calls[0][1][0] === r.card.id && JSON.stringify(calls[0][1][1]) === '{"option":"o1"}', 'the host gets [card id, { option }] once', JSON.stringify(calls));
    const again = cards.answer(r.card.id, { option: 'o2' }, 'button');
    await tick();
    ok(again.ok === false && again.error === 'already_answered' && calls.length === 1, 'a second answer reaches nothing', JSON.stringify(again));
  }

  // ---------- own words: only the person's text, and via chat too ----------
  {
    const calls = [];
    const cards = createCards({ dataDir: dirFor() });
    const asks = createRunAsks({ cards, hostCall: async (m, p) => { calls.push([m, p]); return { ok: true }; } });
    const r = asks.ask(spec({ ref: 'chat-text' }));
    cards.answer(r.card.id, { text: '  white flowers  ' }, 'chat');
    await tick();
    ok(calls.length === 1 && JSON.stringify(calls[0][1][1]) === '{"text":"white flowers"}', 'a typed answer goes back as { text } only (no via, no option)', JSON.stringify(calls));
  }

  // ---------- never by time; dismiss and stale start nothing ----------
  {
    let t = Date.parse('2026-11-23T10:00:00');
    const calls = [];
    const cards = createCards({ dataDir: dirFor(), now: () => t });
    const asks = createRunAsks({ cards, hostCall: async (m, p) => { calls.push([m, p]); return { ok: true }; } });
    const a = asks.ask(spec({ ref: 'chat-stale' }));
    const b = asks.ask(spec({ ref: 'chat-dismiss' }));
    cards.dismiss(b.card.id);
    t += 8 * 24 * 3600000;
    const listed = cards.list({ all: true });
    await tick();
    ok(listed.items.find((c) => c.id === a.card.id).state === 'stale' && calls.length === 0, 'a stale or dismissed run card starts no run (the suggested choice is never applied by time)', JSON.stringify(calls));
  }

  // ---------- a host that fails is logged, never retried, never thrown ----------
  {
    const logs = [];
    const cards = createCards({ dataDir: dirFor() });
    const asks = createRunAsks({ cards, hostCall: async () => { throw new Error('host_timeout'); }, log: (m) => logs.push(m) });
    const r = asks.ask(spec({ ref: 'chat-fail' }));
    const answered = cards.answer(r.card.id, { option: 'o1' });
    await tick();
    ok(answered.ok === true && logs.length === 1 && logs[0].includes('host_timeout'), 'a failed resume is logged once and the answer stays recorded', JSON.stringify(logs));
  }

  // ---------- the page cannot raise a run card ----------
  {
    const inventory = read('docs/migration/api-inventory.json');
    const allow = read('tauri/src-tauri/src/rpc_allow_list.rs');
    const shim = read('tauri/shim/zumi-shim.js');
    ok(!inventory.includes('__host.cardsAsk') && !allow.includes('__host.cardsAsk') && !shim.includes('cardsAsk'), '__host.cardsAsk is in no inventory, allow-list or shim');
    ok(!inventory.includes('agent.resume') && !allow.includes('agent.resume') && !read('tauri/zumi-agent-loop/src/runs.rs').match(/"agent\.resume"/), 'no page rpc starts a resume');
    const main = read('tauri/sidecar/main.mjs');
    ok(main.includes("'__host.cardsAsk': (spec) => runAsks.handlers['__host.cardsAsk'](spec)"), 'main.mjs serves __host.cardsAsk from run-asks.mjs');
    ok(read('tauri/src-tauri/src/lib.rs').includes('if method == agent_host::HOST_RESUME'), 'the host routes the sidecar request to agent_host::resume');
  }
} catch (e) {
  ok(false, 'check-ask-user crashed', (e && e.stack) || String(e));
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
console.log(`\ncheck:ask-user ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
