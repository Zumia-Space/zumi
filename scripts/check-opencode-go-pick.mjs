// check:opencode-go, part 2 (T-31 alpha.15 L0, owner 23-11; PLAN FABLE-ORCA-LEARN section 7). Plain Node: fixture auth.json with fake keys, fixture data dirs,
// a stubbed fetch, the real ai-settings and chat host. No network, no real key, no paid call, the real auth.json is never read (every case passes its own file).
// The owner build picks OpenCode Go + the CLI login by itself, only when chat would otherwise be off. Seven cases:
//   1 no provider saved, no key, login present -> Go + login, chat on      2 openrouter pinned with no key (the owner's 22-11 state) -> same
//   3 a provider with a key -> unchanged                                    4 goAutoPick 'user' (hand pick, login turned off) -> unchanged
//   5 no login / broken auth.json / wrong key shape -> unchanged, no throw  6 public build -> unchanged
//   7 the fixture key is in no log line and no file of the data dir
// Kept in its own file: check-opencode-go.mjs is an existing check script, frozen by BH-11e since the alpha.14 anchor.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkOutDir } from './lib/check-out-dir.mjs';
import { createAiSettings } from '../tauri/sidecar/ai-settings.mjs';
import { createChatHost } from '../tauri/sidecar/chat-host.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, name, detail = '') => { if (c) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${detail}`); } };
const dir = checkOutDir('check-opencode-go-pick');
const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() };
const scratch = (n) => fs.mkdtempSync(path.join(dir, `${n}-`));

// ---------- 6. L0: the owner build picks Go by itself, only when chat would otherwise be off ----------
{
  const GO_KEY = `oc_go_${'g'.repeat(40)}`, CONSOLE_KEY = `oc_console_${'c'.repeat(40)}`;
  const authFile = (entries) => { const f = path.join(scratch('auth'), 'auth.json'); fs.writeFileSync(f, typeof entries === 'string' ? entries : JSON.stringify(entries)); return f; };
  const goLogin = () => authFile({ opencode: { type: 'api', key: CONSOLE_KEY }, 'opencode-go': { type: 'api', key: GO_KEY } });
  const boot = ({ owner = true, start = {}, keyFor = null, auth }) => {
    const d = scratch('l0');
    let st = { ...start };
    const save = (p) => { st = { ...st, ...p }; fs.writeFileSync(path.join(d, 'settings.json'), JSON.stringify(st)); return st; };
    if (keyFor) fs.writeFileSync(path.join(d, `${keyFor}-key.bin`), 'blob'); // presence only: a key file in the data dir
    const logs = [], calls = [];
    const a = createAiSettings({ dataDir: d, settings: () => st, saveSettings: save, ownerBuild: owner });
    let threw = null;
    try { a.pin(); if (typeof a.autoPickGo === 'function') a.autoPickGo({ authFile: auth }); } catch (e) { threw = e; }
    const h = createChatHost({
      dataDir: d, settings: () => st, saveSettings: save, ai: a, secretStores: async () => ({ brainKey: () => ({ noteChatResult: () => {} }) }), safeStorage,
      flavour: { values: { ownerAdmin: owner } }, emit: () => {}, aiCore: {}, egress: { provider: fetch, cloud: fetch, mirror: fetch },
      log: (m) => logs.push(String(m)), cliAuthFile: auth, appVersion: 'check',
      chatFetch: async (url, o) => { calls.push({ url: String(url), auth: o.headers.authorization }); return new Response(JSON.stringify({ choices: [{ message: { content: '[greet] Chào anh.' } }], usage: { total_tokens: 3 } }), { status: 200 }); },
    });
    return { d, a, st: () => st, h: h.handlers, logs, calls, threw };
  };
  const files = (d) => fs.readdirSync(d, { recursive: true }).map((n) => path.join(d, String(n))).filter((p) => fs.statSync(p).isFile());
  const leaked = (b) => [GO_KEY, CONSOLE_KEY].some((k) => b.logs.join('\n').includes(k) || files(b.d).some((f) => fs.readFileSync(f, 'latin1').includes(k)));
  const unchanged = (b, provider) => b.a.providerId() === provider && b.st().goCliLogin === undefined && b.st().goAutoPick === undefined;

  // case 1: owner, nothing saved, no key, login present
  {
    const b = boot({ auth: goLogin() });
    ok(b.a.providerId() === 'opencode-go' && b.st().aiProvider === 'opencode-go' && b.st().goCliLogin === true && b.st().goAutoPick === 'picked', 'L0 case 1: owner, no provider saved, no key, login present -> Go + CLI login', JSON.stringify({ p: b.a.providerId(), cli: b.st().goCliLogin, pick: b.st().goAutoPick }));
    const status = await b.h['talk.status']();
    ok(status && status.enabled === true, 'L0 case 1: chat is on', JSON.stringify(status));
    const turn = await b.h['talk.turn']({ message: 'xin chào', history: [] });
    ok(turn.ok === true && b.calls.length > 0 && b.calls.every((c) => c.auth === `Bearer ${GO_KEY}` && c.url.startsWith('https://opencode.ai/inference/go/')), 'L0 case 1: a turn goes to Go with the login key', JSON.stringify(turn).slice(0, 120));
    ok(!leaked(b), 'L0 case 7: the login key is in no log line and no file of the data dir (after a pick and a turn)');
    ok(typeof b.a.autoPickGo === 'function' && (b.a.autoPickGo({ authFile: authFile({}) }), b.st().aiProvider === 'opencode-go' && b.st().goAutoPick === 'picked'), 'L0 case 1: a second start changes nothing (once)');
    b.h['brainKey.cliLoginSet'](false);
    ok(b.st().goAutoPick === 'user' && b.st().goCliLogin === false, 'L0 case 4: turning the CLI login off by hand saves goAutoPick: user', JSON.stringify(b.st()));
  }
  // case 2: the owner's 22-11 state: openrouter pinned, no key, login present
  {
    const b = boot({ start: { aiProvider: 'openrouter', aiDefaultsLegacy: false }, auth: goLogin() });
    ok(b.a.providerId() === 'opencode-go' && b.st().goCliLogin === true && b.st().goAutoPick === 'picked', 'L0 case 2: openrouter pinned with no key, login present -> Go + CLI login', JSON.stringify({ p: b.a.providerId(), cli: b.st().goCliLogin }));
    const status = await b.h['talk.status']();
    ok(status && status.enabled === true, 'L0 case 2: chat is on', JSON.stringify(status));
  }
  // case 3: a provider that has a key is never moved
  {
    const b = boot({ start: { aiProvider: 'openrouter', aiDefaultsLegacy: true }, keyFor: 'jev', auth: goLogin() });
    ok(unchanged(b, 'openrouter') && b.threw === null, 'L0 case 3: OpenRouter with a key stays', JSON.stringify(b.st()));
    const g = boot({ start: { aiProvider: 'groq', aiDefaultsLegacy: false }, keyFor: 'groq', auth: goLogin() });
    ok(unchanged(g, 'groq'), 'L0 case 3: Groq with a key stays');
  }
  // case 4: a hand pick is final
  {
    const b = boot({ start: { aiProvider: 'openrouter', aiDefaultsLegacy: false, goAutoPick: 'user' }, auth: goLogin() });
    ok(b.a.providerId() === 'openrouter' && b.st().goCliLogin === undefined && b.st().goAutoPick === 'user', 'L0 case 4: goAutoPick user -> unchanged');
    const h = boot({ start: { aiProvider: 'openrouter', aiDefaultsLegacy: false }, auth: authFile({}) });
    const r = typeof h.a.setProviderByHand === 'function' ? h.a.setProviderByHand('groq') : { ok: false };
    ok(r.ok === true && h.st().aiProvider === 'groq' && h.st().goAutoPick === 'user', 'L0 case 4: picking a provider by hand (even with no key yet) saves goAutoPick: user', JSON.stringify(r));
    if (typeof h.a.autoPickGo === 'function') h.a.autoPickGo({ authFile: goLogin() });
    ok(h.a.providerId() === 'groq' && h.st().goCliLogin === undefined, 'L0 case 4: a later start with a login present leaves that hand pick alone');
    const g = boot({ start: { aiProvider: 'opencode-go' }, auth: goLogin() });
    ok(g.a.providerId() === 'opencode-go' && g.st().goCliLogin === undefined && g.st().goAutoPick === undefined, 'L0 case 4: Go picked by hand before this build, login off: his profile is untouched');
    const m = fs.readFileSync(path.join(ROOT, 'tauri/sidecar/main.mjs'), 'utf8');
    ok(/'ai\.setProvider': \(id\) => ai\.setProviderByHand\(id\)/.test(m) && /ai\.pin\(\);\s*\n\s*ai\.autoPickGo\(\)/.test(m), 'L0 case 4: the sidecar start runs autoPickGo right after pin, and the rpc is the hand pick');
  }
  // case 5: no login / broken / wrong shape -> unchanged, no throw
  for (const [name, auth] of [['no login file', path.join(scratch('none'), 'auth.json')], ['no Go entry', authFile({ opencode: { type: 'api', key: CONSOLE_KEY } })], ['broken auth.json', authFile(`{"opencode-go":{"key":"${GO_KEY}`)], ['wrong key shape', authFile({ 'opencode-go': { type: 'api', key: 'AIza-not-a-go-key' } })], ['key is not a string', authFile({ 'opencode-go': { type: 'api', key: 12345 } })]]) {
    const b = boot({ start: { aiProvider: 'openrouter', aiDefaultsLegacy: false }, auth });
    ok(b.threw === null && unchanged(b, 'openrouter'), `L0 case 5: ${name} -> unchanged, no throw`, `${b.threw && b.threw.message} ${JSON.stringify(b.st())}`);
    ok(!leaked(b), `L0 case 5: ${name} -> no key in logs or files`);
  }
  // case 6: public build, login present
  {
    const b = boot({ owner: false, auth: goLogin() });
    ok(b.threw === null && unchanged(b, 'gemini') && b.st().aiProvider !== 'opencode-go', 'L0 case 6: public build with a login present -> unchanged', JSON.stringify(b.st()));
  }
}

console.log(`
check:opencode-go (L0 pick) ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
