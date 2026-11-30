// ACC-01 T16: the "Bộ nick" panel's host side, OWNER FLAVOUR ONLY (main.mjs creates it only when the flavour has ownerAdmin; a public
// build registers no acc.* handler, so every call answers not_implemented). Wires the key store (src/main/acc-key.mjs, sealed with the
// vault safeStorage) to the Studio client (src/main/acc-client.mjs) behind the egress guard pinned to ONE Studio origin
// (the owner value accStudioOrigin; T16 = the staging tunnel, T20 switches it). The key is imported once, here, at app start.
// `viewVerdict(setId)` answers the Rust open seam (lib.rs app_open_target: acc.openView -> __host.accViewVerdict): the page names a set
// id, the URL is that set's https `view_url` from the last R1 answer, under the shared external-URL policy.
import { createAccKey } from '../../src/main/acc-key.mjs';
import { createAccClient } from '../../src/main/acc-client.mjs';
import { decideExternalUrl } from './adapters.mjs';
import { accFetch } from './egress.mjs';

/**
 * @param {{ safeStorage: object, dataDir: string, origin: string|null, importPath: string|null,
 *           fetchImpl: (url: string, init?: object) => Promise<any>, log?: (m: string) => void }} o
 *   fetchImpl = the sidecar's base fetch; the guard to `origin` is applied here.
 */
export function createAccHost({ safeStorage, dataDir, origin, importPath, fetchImpl, log = () => {} }) {
  const key = createAccKey({ safeStorage, dataDir, importPath, log });
  key.importNow();
  const client = origin ? createAccClient({ origin, fetchImpl: accFetch(fetchImpl, origin, log), getKey: () => key.get(), log }) : null;
  let viewUrls = new Map(); // set id -> view_url, from the last good R1 answer

  const noOrigin = { ok: false, error: 'no_origin' };
  const handlers = {
    'acc.sets': async () => {
      if (!client) return noOrigin;
      const r = await client.sets();
      if (r.ok) viewUrls = new Map(r.body.machines.flatMap((m) => m.sets).filter((s) => typeof s.view_url === 'string').map((s) => [s.id, s.view_url]));
      return r;
    },
    'acc.log': (limit) => (client ? client.log(limit) : noOrigin),
    'acc.open': (setId) => (client ? client.open(setId) : noOrigin),
  };

  function viewVerdict(setId) {
    const url = typeof setId === 'string' ? viewUrls.get(setId) : undefined;
    if (!url) return { action: 'refuse', reason: 'acc_no_view' };
    let u;
    try { u = new URL(url); } catch { return { action: 'refuse', reason: 'acc_bad_view' }; }
    if (u.protocol !== 'https:') return { action: 'refuse', reason: 'acc_view_not_https' };
    return decideExternalUrl(url);
  }

  return { handlers, viewVerdict };
}
