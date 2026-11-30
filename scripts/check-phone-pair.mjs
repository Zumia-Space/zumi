// T-31-MOBILE M3 (GATE-M3.md fix 8): the desktop side of phone pairing, against a local mock board on 127.0.0.1.
// Negative first: the page channel still refuses token.*, and revokeDeviceToken refuses anything that is not the
// phone token this app minted (tok-1 included) with no write sent. Then: the issue body is exactly the fixed one, the
// bundle carries exactly ten fields.
// T-31-MOBILE QR fix (GATE-OPTIONS.md 26-11, option A, tests T1-T5 of section 3b): the mock models W-42 5A (Laneboard
// c95286e): `token.issue` with `device`/`ui` is refused 403 owner_ui_only unless the caller is the owner web login
// (Basic and NO X-Laneboard-Token). The desktop is configured with a non-empty app token (the live shape). T1: the
// mint carries Basic + CSRF and no X-Laneboard-Token. T2: a refused mint revokes nothing. T3: mint, then revoke the
// previous. T4: a failed old revoke withdraws the new token, keeps the old one and settings.phonePairing unchanged (no
// orphan). T5 (guard): page and relay calls keep the app token.
// Secrets here are fakes. Usage: node scripts/check-phone-pair.mjs   (exit 0 = pass)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createBridge, PHONE_TOKEN_LABEL } from '../src/main/board-bridge.mjs';
import { createLiveBoard } from '../src/main/board-live.mjs';
import { createBoardHost } from '../tauri/sidecar/board-host.mjs';
import { readRedactStrict, phoneAiAndRedact, PHONE_REDACT_MAX_BYTES } from '../tauri/sidecar/phone-extras.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'vendor', 'laneboard', 'public');
const USER = 'kei-fake-user';
const PASS = 'fake-nginx-pass-7x7x';
const BASIC = `Basic ${Buffer.from(`${USER}:${PASS}`).toString('base64')}`;
// the desktop's own owner app token (fake, lb_ + 43): configured as in the live build, so it rides in X-Laneboard-Token
const APP_TOKEN = `lb_FAKE${'A'.repeat(39)}`;
const fakeSafeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from([...Buffer.from(s, 'utf8')].map((b) => b ^ 0x5a)),
  decryptString: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString('utf8'),
};
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`); } };

// ---- mock board: tokens + writes, every request recorded ----
const seen = [];
let tokens = [];
let revokeAnswer = null; // force a revoke answer: { status, body, only?: token id it applies to (default: every revoke) }
let issueAnswer = null; // force an issue answer: { status, body }
const minted = []; // ids of the tokens the mock issued since the last reset
function resetBoard() {
  seen.length = 0;
  minted.length = 0;
  revokeAnswer = null;
  issueAnswer = null;
  tokens = [
    { id: 'tok-1', name: 'owner', role: 'owner', revoked_at: null },
    { id: 'tok-7', name: 'phone-20261031-aaaa', role: 'owner', label: PHONE_TOKEN_LABEL, device: true, revoked_at: null },
    { id: 'tok-8', name: 'phone-20261031-bbbb', role: 'owner', label: 'other', device: true, revoked_at: null },
    { id: 'tok-9', name: 'phone-20261031-cccc', role: 'owner', label: PHONE_TOKEN_LABEL, revoked_at: null }, // not a device token
  ];
}
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const lbToken = req.headers['x-laneboard-token'] ?? null;
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, csrf: req.headers['x-requested-with'], lbToken, body: body ? JSON.parse(body) : null });
    const send = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.method === 'GET' && req.url === '/api/v1/tokens') return send(200, tokens);
    if (req.method === 'POST' && req.url === '/api/v1/write') {
      const w = JSON.parse(body);
      if (w.op === 'token.issue') {
        if (issueAnswer) return send(issueAnswer.status, issueAnswer.body);
        // W-42 5A (Laneboard server.mjs:223-227 + ops.mjs:1264): X-Laneboard-Token, when present, alone picks the actor,
        // so only a Basic request without it is the owner web login (via 'proxy'), the one caller that may mint device/ui.
        const viaProxy = lbToken === null && /^Basic /.test(req.headers.authorization || '');
        if ((w.data.device || w.data.ui) && !viaProxy) return send(403, { error: 'owner_ui_only' });
        const id = `tok-${tokens.length + 20}`;
        tokens.push({ id, name: w.target_id, role: w.data.role, label: w.data.label, device: w.data.device === true, revoked_at: null });
        minted.push(id);
        return send(200, { ok: true, id, revision: 1, token: `lb_${'Q'.repeat(43)}` });
      }
      if (w.op === 'token.revoke') { if (revokeAnswer && (!revokeAnswer.only || revokeAnswer.only === w.target_id)) return send(revokeAnswer.status, revokeAnswer.body); const t = tokens.find((x) => x.id === w.target_id); t.revoked_at = 'now'; return send(200, { ok: true, id: t.id, revision: 0 }); }
      return send(200, { ok: true });
    }
    return send(404, { error: 'not_found' });
  });
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const upstream = `http://127.0.0.1:${mock.address().port}`;
const writes = () => seen.filter((s) => s.method === 'POST');
const tokenById = (id) => tokens.find((t) => t.id === id);
const active = (id) => Boolean(tokenById(id)) && tokenById(id).revoked_at === null;

try {
  // ---- 1. negative: the page channel never forwards token.* (unchanged bridge rule) ----
  resetBoard();
  // the live shape: Basic login AND the desktop's app token (a '' token here hid the 5A refusal before 26-11)
  const bridge = createBridge({ upstreamOrigin: upstream, getToken: () => APP_TOKEN, getBasicAuth: () => ({ user: USER, pass: PASS }), publicDir });
  const port = await bridge.port();
  for (const op of ['token.issue', 'token.revoke']) {
    const r = await fetch(`http://127.0.0.1:${port}/api/v1/write`, { method: 'POST', headers: { ...bridge.callerHeaders(), 'Content-Type': 'application/json', 'X-Requested-With': 'laneboard' }, body: JSON.stringify({ op, target_id: 'phone-x', data: { role: 'owner', device: true } }) });
    check(`page channel refuses ${op} (403 before upstream)`, r.status === 403 && writes().length === 0, r.status);
  }

  // ---- 2. negative: revokeDeviceToken refuses every token that is not ours, with no write ----
  for (const [id, name, why] of [['tok-1', 'owner', 'tok-1 (owner)'], ['tok-7', 'phone-20261031-zzzz', 'name mismatch'], ['tok-8', 'phone-20261031-bbbb', 'other label'], ['tok-9', 'phone-20261031-cccc', 'not a device token']]) {
    resetBoard();
    const r = await bridge.revokeDeviceToken({ id, name });
    check(`revokeDeviceToken refuses ${why}`, r.ok === false && r.error === 'not_a_phone_token' && writes().length === 0, r);
  }
  resetBoard();
  revokeAnswer = { status: 500, body: { error: 'boom' } };
  const r500 = await bridge.revokeDeviceToken({ id: 'tok-7', name: 'phone-20261031-aaaa' });
  check('revokeDeviceToken fails closed on an unexpected answer', r500.ok === false && r500.status === 500, r500);
  for (const [status, error] of [[404, 'token_not_found'], [409, 'already_revoked']]) {
    resetBoard();
    revokeAnswer = { status, body: { error } };
    const r = await bridge.revokeDeviceToken({ id: 'tok-7', name: 'phone-20261031-aaaa' });
    check(`revokeDeviceToken treats ${status} ${error} as already gone`, r.ok === true && r.gone === error, r);
  }

  // ---- 3. positive: the issue body is exactly the fixed one; revoke sends the id ----
  resetBoard();
  const issued = await bridge.issueDeviceToken({ now: new Date('2026-11-01T05:00:00Z') });
  const w = writes()[0];
  check('T1 issueDeviceToken (app token configured): one write, Basic auth, CSRF header, NO X-Laneboard-Token, minted', writes().length === 1 && w.auth === BASIC && w.csrf === 'laneboard' && w.lbToken === null && issued.ok === true, w && { auth: Boolean(w.auth), csrf: w.csrf, lbToken: Boolean(w.lbToken), issued: issued.error || 'ok' });
  check('issueDeviceToken: op token.issue, name phone-<date>-<hex4>, data exactly { role owner, device true, label phone-test }',
    w.body.op === 'token.issue' && /^phone-20261101-[0-9a-f]{4}$/.test(w.body.target_id) && JSON.stringify(w.body.data) === JSON.stringify({ role: 'owner', device: true, label: PHONE_TOKEN_LABEL }) && /^zumi-host-/.test(w.body.request_id), w.body);
  check('issueDeviceToken returns the revealed token, id and name', issued.ok && issued.token.startsWith('lb_') && issued.id && issued.name === w.body.target_id, { ...issued, token: issued.token ? 'lb_…' : null });
  resetBoard();
  const rv = await bridge.revokeDeviceToken({ id: 'tok-7', name: 'phone-20261031-aaaa' });
  check('revokeDeviceToken revokes our phone token by id', rv.ok && writes().length === 1 && writes()[0].body.op === 'token.revoke' && writes()[0].body.target_id === 'tok-7' && JSON.stringify(writes()[0].body.data) === '{}', rv);

  // ---- T5 (guard): the Basic-only mint must not leak into the shared auth. With an app token configured, a page
  // write, a page read and a relay write still identify with X-Laneboard-Token (making them proxy-owner writes would
  // breach 5A and misattribute every desktop write). Green before and after the fix; red if buildAuthHeaders/auth()
  // drops the app token. ----
  resetBoard();
  await fetch(`http://127.0.0.1:${port}/api/v1/write`, { method: 'POST', headers: { ...bridge.callerHeaders(), 'Content-Type': 'application/json', 'X-Requested-With': 'laneboard' }, body: JSON.stringify({ op: 'task.update', target_id: 'T-1', data: {} }) });
  await fetch(`http://127.0.0.1:${port}/api/v1/whoami`, { headers: bridge.callerHeaders() });
  await bridge.relay('feedback.add', { target_id: 'T-1', data: { text: 'fake' } });
  const t5 = ['POST /api/v1/write task.update', 'GET /api/v1/whoami', 'POST /api/v1/write feedback.add'].map((k, i) => ({ k, s: seen[i] }));
  check('T5 guard: page write, page read and relay write still carry X-Laneboard-Token (app token) + Basic', seen.length === 3 && t5.every(({ s }) => s.lbToken === APP_TOKEN && s.auth === BASIC) && seen[0].body.op === 'task.update' && seen[2].body.op === 'feedback.add', t5.map(({ k, s }) => [k, s && Boolean(s.lbToken)]));
  await bridge.close();

  // ---- 4. board-live phone.pair: mint first; revoke the previous only after a successful mint; bundle shape ----
  const dir = path.join(root, `.check-phone-pair-${process.pid}`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    const lb = createLiveBoard({ safeStorage: fakeSafeStorage, secretsDir: dir, publicDir, upstream, allowTestUpstream: true });
    check('pair refused while the board is not configured', (await lb.phone.pair()).error === 'locked_or_unconfigured');
    lb.secrets.configureOs({ user: USER, pass: PASS, token: APP_TOKEN });
    const prevRef = { id: 'tok-7', name: 'phone-20261031-aaaa' };
    const opsOf = () => writes().map((x) => x.body.op);
    // T1 + T3: the live shape pairs; the mint is the owner web login (Basic + CSRF, no app token); mint, THEN revoke
    resetBoard();
    const extras = { ai: { provider: 'openrouter', key: 'sk-or-v1-fakefakefakefakefake0000', model: 'google/gemma-4-31b-it:free' }, voice: { owner: true, voiceProviderVi: 'zumia-owner', voiceProviderEn: 'kokoro', voiceReplyLang: 'auto', talkVoiceLang: 'vi' }, redact: ['Fake Client Co'] };
    const p = await lb.phone.pair({ previous: prevRef, nowS: 1_793_000_000, extras });
    const issueW = writes().find((x) => x.body.op === 'token.issue');
    check('T1 live shape (app token configured): pair() ok; its token.issue has Basic + CSRF and NO X-Laneboard-Token', p.ok === true && Boolean(issueW) && issueW.auth === BASIC && issueW.csrf === 'laneboard' && issueW.lbToken === null, { ok: p.ok, error: p.error, lbToken: issueW && Boolean(issueW.lbToken) });
    const revokeW = writes().find((x) => x.body.op === 'token.revoke');
    check('T3 success order: ops are exactly ["token.issue","token.revoke"], the revoke targets the previous id, the new token stays active', p.ok === true && JSON.stringify(opsOf()) === '["token.issue","token.revoke"]' && revokeW.body.target_id === prevRef.id && !active(prevRef.id) && minted.length === 1 && active(minted[0]) && p.id === minted[0], { ops: opsOf(), minted: [...minted] });
    // T2: a refused mint (the 5A 403, or a 500) revokes NOTHING, the previous phone keeps working, the error comes back
    for (const [status, error] of [[403, 'owner_ui_only'], [500, 'boom']]) {
      resetBoard();
      issueAnswer = { status, body: { error } };
      const r = await lb.phone.pair({ previous: prevRef, nowS: 1_793_000_000 });
      check(`T2 mint refused (${status} ${error}): pair() not ok, zero token.revoke sent, previous token still active`, r.ok === false && r.status === status && r.error === error && !opsOf().includes('token.revoke') && active(prevRef.id), { r, ops: opsOf() });
    }
    // T4: mint ok, the OLD revoke fails -> not ok, the NEW token is revoked (no orphan), the old one stays active
    resetBoard();
    revokeAnswer = { status: 500, body: { error: 'boom' }, only: prevRef.id };
    const r4 = await lb.phone.pair({ previous: prevRef, nowS: 1_793_000_000 });
    check('T4 old revoke 500 after a good mint: pair() not ok, no bundle, the new token revoked, the old token active', r4.ok === false && /^previous_not_revoked:boom/.test(r4.error || '') && !('bundle' in r4) && minted.length === 1 && !active(minted[0]) && active(prevRef.id) && JSON.stringify(opsOf()) === '["token.issue","token.revoke","token.revoke"]', { r4: { ...r4, bundle: r4.bundle ? '…' : undefined }, ops: opsOf(), minted: [...minted] });
    const b = p.ok ? JSON.parse(p.bundle) : {};
    check('bundle v2 has exactly v, kind, iat, user, pass, token, name, ai, voice, redact', JSON.stringify(Object.keys(b).sort()) === JSON.stringify(['ai', 'iat', 'kind', 'name', 'pass', 'redact', 'token', 'user', 'v', 'voice']) && b.v === 2 && b.kind === 'zumi-phone-pair' && b.iat === 1_793_000_000 && b.user === USER && b.pass === PASS && b.name === p.name, Object.keys(b));
    check('bundle ai is exactly { provider, key, model } and voice is the host object', JSON.stringify(b.ai) === JSON.stringify(extras.ai) && JSON.stringify(b.voice) === JSON.stringify(extras.voice), b.ai && Object.keys(b.ai));
    resetBoard();
    const bareR = await lb.phone.pair({ nowS: 1_793_000_000 });
    const bare = bareR.ok ? JSON.parse(bareR.bundle) : {};
    {
      // negative first: a list that cannot be trusted or does not fit never travels with the key
      const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.phone-extras-'));
      const file = path.join(dir, 'redact-names.json');
      const key = { provider: 'openrouter', key: 'x', model: null };
      const shared = () => phoneAiAndRedact(readRedactStrict(file), () => key);
      check('list file missing: no key', shared().ai === null);
      fs.writeFileSync(file, '{not json');
      check('list file corrupt: no key', shared().ai === null);
      fs.writeFileSync(file, '{"a":1}');
      check('list file not an array: no key', shared().ai === null);
      fs.writeFileSync(file, JSON.stringify(['ệ'.repeat(Math.ceil(PHONE_REDACT_MAX_BYTES / 3))]));
      check('over the limit in UTF-8 bytes though under it in characters: no key', JSON.stringify(readRedactStrict(file)).length < PHONE_REDACT_MAX_BYTES && shared().ai === null && shared().redact.length === 0);
      fs.writeFileSync(file, '[]');
      check('an empty list the file really says: key shared', shared().ai === key && shared().redact.length === 0);
      fs.writeFileSync(file, JSON.stringify(['Fake Client Co', 7, '  ']));
      check('names travel with the key, junk entries dropped', shared().ai === key && JSON.stringify(shared().redact) === '["Fake Client Co"]');
      fs.rmSync(dir, { recursive: true, force: true });
    }
    check('bundle redact is the host list', JSON.stringify(b.redact) === JSON.stringify(extras.redact));
    check('no extras: ai and voice are null (no key travels), redact is an empty list', bare.ai === null && bare.voice === null && bare.v === 2 && JSON.stringify(bare.redact) === '[]');
    check('the bundle never carries the PC\'s own token', p.ok === true && !p.bundle.includes(APP_TOKEN) && !p.bundle.includes('lb_FAKE'));
    await lb.close();

    // ---- 5. sidecar: the phone names exist in the owner build only ----
    const mk = (ownerAdmin) => createBoardHost({ safeStorage: fakeSafeStorage, dataDir: dir, flavour: { name: ownerAdmin ? 'owner' : 'public', values: { ownerAdmin } }, settings: () => ({}), saveSettings: () => {}, env: {}, idleLock: false });
    const pub = mk(false);
    check('public build: no phone.status / __host.phonePairBundle / __host.phoneUnpair', !pub.handlers['phone.status'] && !pub.handlers['__host.phonePairBundle'] && !pub.handlers['__host.phoneUnpair']);
    const own = mk(true);
    check('owner build: phone.status answers without a secret', JSON.stringify(own.handlers['phone.status']()) === '{"paired":false}');
    pub.dispose?.(); own.dispose?.();

    // ---- T2/T4 at the host: settings.phonePairing is written only after mint AND old revoke both succeeded ----
    const hostDir = path.join(dir, 'host');
    fs.mkdirSync(hostDir, { recursive: true });
    const before = { id: prevRef.id, name: prevRef.name, iat: 1_792_000_000 };
    const store = { phonePairing: { ...before } };
    const host = createBoardHost({ safeStorage: fakeSafeStorage, dataDir: hostDir, flavour: { name: 'owner-test', values: { ownerAdmin: true, test: true } }, settings: () => store, saveSettings: (patch) => Object.assign(store, patch), env: { ZUMI_BOARD_UPSTREAM: upstream }, idleLock: false });
    check('host test setup: owner test flavour signs in with an app token', host.handlers['board.setSecretsOs']({ user: USER, pass: PASS, token: APP_TOKEN }).ok === true);
    resetBoard();
    issueAnswer = { status: 403, body: { error: 'owner_ui_only' } };
    const h2 = await host.handlers['__host.phonePairBundle']();
    check('T2 host: a refused mint -> not ok, phonePairing unchanged, zero token.revoke, the previous token active', h2.ok === false && JSON.stringify(store.phonePairing) === JSON.stringify(before) && !opsOf().includes('token.revoke') && active(prevRef.id), { h2, ops: opsOf() });
    resetBoard();
    revokeAnswer = { status: 500, body: { error: 'boom' }, only: prevRef.id };
    const h4 = await host.handlers['__host.phonePairBundle']();
    check('T4 host: old revoke 500 -> not ok, no bundle, phonePairing unchanged, the new token revoked, the old one active', h4.ok === false && !('bundle' in h4) && JSON.stringify(store.phonePairing) === JSON.stringify(before) && minted.length === 1 && !active(minted[0]) && active(prevRef.id), { h4: { ...h4, bundle: h4.bundle ? '…' : undefined }, phonePairing: store.phonePairing, ops: opsOf() });
    resetBoard();
    const hs = await host.handlers['__host.phonePairBundle']();
    check('host success: phonePairing names the new token only after mint + old revoke', hs.ok === true && minted.length === 1 && store.phonePairing && store.phonePairing.id === minted[0] && store.phonePairing.name === tokenById(minted[0]).name && !active(prevRef.id) && JSON.stringify(opsOf()) === '["token.issue","token.revoke"]', { ok: hs.ok, error: hs.error, phonePairing: store.phonePairing, ops: opsOf() });
    await host.dispose?.();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
} finally {
  mock.close();
}
console.log(`\ncheck-phone-pair: ${pass} passed, ${fail} failed`);
// exitCode, not process.exit(): exiting while the mock's sockets are still closing tripped a libuv assertion (REVIEW-M3 F2)
process.exitCode = fail ? 1 : 0;
