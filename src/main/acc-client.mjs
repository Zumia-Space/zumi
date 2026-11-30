// ACC-01 T16: the app's client for the Studio ACC routes R1-R3 (CONTRACT.md section 2), main side only (the Tauri sidecar; no Electron
// import, so Node tests it directly). The caller is the owner through the scoped app key (AUTH-PLAN section 1, gate D3): the key is a
// bearer header and nothing else, it never comes back in an answer or a log line. The server sets `surface: "app"` itself.
// Every body is cut to the contract's fields (unknown fields dropped) and then run through the contract secret scan
// (acc-scan-rules.json = a byte copy of the ACC contract folder's scan-rules.json, gate C5); a hit refuses the WHOLE body, fail closed.
// Answers are fixed codes, never a server message: { ok:false, error: no_key | unauthorized | forbidden | http_<n> | network |
// bad_body | too_large | secret_scan | bad_request }. Log lines are "acc <route> <status|code>" only.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// acc-scan-rules.json is owner-only (ZUMI_ONLY: its fixtures name owner hosts and paths), so a public build does not hold it. Only the owner
// flavour creates this client (tauri/sidecar/main.mjs), so the rules load on first use, never at import; a missing file throws = fail closed.
let compiled = null;
const rules = () => compiled || (compiled = (() => {
  const r = require('./acc-scan-rules.json');
  return { keyRe: new RegExp(r.key_rule.re, r.key_rule.flags), valueRules: r.value_rules.map((v) => [v.name, new RegExp(v.re, v.flags)]) };
})());

/** Paths of every hit (`key:<path>` for a secret-shaped key, `<rule>:<path>` for a value); never the value itself. */
export function scanDocument(value) {
  const { keyRe: KEY_RE, valueRules: VALUE_RULES } = rules();
  const hits = [];
  const walk = (node, at) => {
    if (Array.isArray(node)) { node.forEach((item, i) => walk(item, `${at}[${i}]`)); return; }
    if (node !== null && typeof node === 'object') {
      for (const [key, child] of Object.entries(node)) { if (KEY_RE.test(key)) hits.push(`key:${at}.${key}`); walk(child, `${at}.${key}`); }
      return;
    }
    if (typeof node === 'string') for (const [name, re] of VALUE_RULES) if (re.test(node)) hits.push(`${name}:${at}`);
  };
  walk(value, '$');
  return hits;
}

const SET_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const CODE = /^[a-z_]{1,32}$/;
const MAX_BODY = 512 * 1024;
const TIMEOUT_MS = 10000;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => Object.prototype.hasOwnProperty.call(o, k)).map((k) => [k, o[k]]));
const strArr = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');

// R1 shape (CONTRACT section 2 "R1 Machine"): only these fields reach the renderer.
function pickSets(b) {
  if (!isObj(b) || !Array.isArray(b.machines)) return null;
  const machines = [];
  for (const m of b.machines) {
    if (!isObj(m) || typeof m.machine !== 'string' || typeof m.label !== 'string' || !Array.isArray(m.sets)) return null;
    const sets = [];
    for (const s of m.sets) {
      if (!isObj(s) || typeof s.id !== 'string' || typeof s.display_name !== 'string' || !strArr(s.platforms) || !Array.isArray(s.accounts)) return null;
      const accounts = [];
      for (const a of s.accounts) {
        if (!isObj(a) || typeof a.platform !== 'string') return null;
        accounts.push({ ...pick(a, ['platform', 'handle', 'logged_in', 'checked_utc']), also_in: strArr(a.also_in) ? a.also_in : [] });
      }
      sets.push({ ...pick(s, ['id', 'display_name', 'platforms', 'proxy_mask', 'open', 'posts_waiting', 'view_url']), accounts });
    }
    machines.push({ ...pick(m, ['machine', 'label', 'offline', 'age_s', 'locked', 'browser', 'agent_version']), sets });
  }
  return { ...pick(b, ['generated_utc']), machines };
}
const CMD_KEYS = ['id', 'set', 'kind', 'caller', 'surface', 'status', 'result', 'created_utc', 'taken_utc', 'done_utc'];
function pickLog(b) {
  if (!isObj(b) || !Array.isArray(b.commands)) return null;
  const out = [];
  for (const c of b.commands) {
    if (!isObj(c) || typeof c.id !== 'string' || typeof c.set !== 'string' || typeof c.status !== 'string') return null;
    out.push(pick(c, CMD_KEYS));
  }
  return out;
}

/**
 * @param {{ origin: string, fetchImpl: (url: string, init?: object) => Promise<any>, getKey: () => (string|null), log?: (m: string) => void }} o
 *   fetchImpl must already be the egress-guarded fetch (tauri/sidecar/egress.mjs accFetch); getKey reads the sealed store (acc-key.mjs).
 */
export function createAccClient({ origin, fetchImpl, getKey, log = () => {} }) {
  const base = new URL(origin).origin;

  /** One call: { status, body } or { error }. The key goes in the header here and nowhere else. */
  async function call(route, pathAndQuery, init = {}) {
    const key = getKey();
    if (typeof key !== 'string' || !key) { log(`acc ${route} no_key`); return { error: 'no_key' }; }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    let res;
    let text;
    try {
      res = await fetchImpl(`${base}${pathAndQuery}`, { ...init, signal: ctl.signal, headers: { ...(init.headers || {}), Accept: 'application/json', Authorization: `Bearer ${key}` } });
      text = await res.text();
    } catch {
      log(`acc ${route} network`); // a transport error message can carry the URL or a header: never logged, never returned
      return { error: 'network' };
    } finally { clearTimeout(timer); }
    log(`acc ${route} ${Number(res.status) || 'no_status'}`);
    if (typeof text === 'string' && text.length > MAX_BODY) return { status: res.status, error: 'too_large' };
    let body = null;
    try { body = JSON.parse(text); } catch { body = null; }
    return { status: res.status, body };
  }
  const httpError = (r) => (r.status === 401 ? 'unauthorized' : r.status === 403 ? 'forbidden' : `http_${Number(r.status) || 0}`);
  /** Picked body through the scan; any hit refuses the whole answer. */
  const scanned = (route, picked) => {
    const hits = scanDocument(picked);
    if (hits.length) { log(`acc ${route} secret_scan`); return null; }
    return picked;
  };

  async function sets() {
    const r = await call('sets', '/api/acc/sets');
    if (r.error) return { ok: false, error: r.error };
    if (r.status !== 200) return { ok: false, error: httpError(r) };
    const picked = pickSets(r.body);
    if (!picked) return { ok: false, error: 'bad_body' };
    const body = scanned('sets', picked);
    return body ? { ok: true, body } : { ok: false, error: 'secret_scan' };
  }

  async function log50(limit = 50) {
    const n = Math.min(200, Math.max(1, Math.floor(Number(limit) || 50)));
    const r = await call('log', `/api/acc/log?limit=${n}`);
    if (r.error) return { ok: false, error: r.error };
    if (r.status !== 200) return { ok: false, error: httpError(r) };
    const picked = pickLog(r.body);
    if (!picked) return { ok: false, error: 'bad_body' };
    const commands = scanned('log', picked);
    return commands ? { ok: true, commands } : { ok: false, error: 'secret_scan' };
  }

  async function open(setId) {
    if (typeof setId !== 'string' || !SET_ID.test(setId)) return { ok: false, error: 'bad_request' };
    const r = await call('open', '/api/acc/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ set: setId }) });
    if (r.error === 'no_key' || r.error === 'network') return { ok: false, error: r.error };
    const b = isObj(r.body) ? r.body : {};
    if (r.status === 202 && b.status === 'queued' && typeof b.id === 'string' && typeof b.expires_utc === 'string' && !scanDocument([b.id, b.expires_utc]).length) {
      return { ok: true, id: b.id, status: 'queued', expires_utc: b.expires_utc };
    }
    // The web rule: the refusal's result code, else its error word, else launch_failed. Only a code-shaped word passes.
    const code = typeof b.result === 'string' ? b.result : typeof b.error === 'string' ? b.error : 'launch_failed';
    return { ok: false, result: CODE.test(code) ? code : 'launch_failed' };
  }

  return { sets, log: log50, open };
}
