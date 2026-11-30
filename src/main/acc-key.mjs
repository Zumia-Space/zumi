// ACC-01 T16: the owner app key's store (AUTH-PLAN section 2, ACC_APP_KEY). CoS drops the key in ONE import file (the owner value
// accKeyImport); at app start it is read, trimmed, shape-checked, sealed with safeStorage (DPAPI: Electron's, or the sidecar's
// zumi-vault adapter) into <data dir>/acc-app-key.bin, and the import file is deleted. The plain key lives in memory only, is handed
// to the Studio client's header and to nothing else (never IPC, never a log). No Electron import, so Node tests it directly.
// Log lines are fixed words.
import fs from 'node:fs';
import path from 'node:path';

export const KEY_FILE = 'acc-app-key.bin';
// 48 random bytes as base64url = 64 chars (AUTH-PLAN section 2); accept a sane base64url range, nothing else (no spaces, no CR).
const KEY_SHAPE = /^[A-Za-z0-9_-]{32,128}$/;

/**
 * @param {{ safeStorage: {isEncryptionAvailable():boolean, encryptString(s:string):Buffer, decryptString(b:Buffer):string},
 *           dataDir: string, importPath: string|null, log?: (m: string) => void, fsImpl?: typeof fs }} o
 */
export function createAccKey({ safeStorage, dataDir, importPath, log = () => {}, fsImpl = fs }) {
  const keyFile = path.join(dataDir, KEY_FILE);
  let key = null; // memory only
  const available = () => { try { return safeStorage.isEncryptionAvailable() === true; } catch { return false; } };

  /** 'none' | 'imported' | 'bad_shape' | 'no_encryption' | 'io'. Never throws; a refused import file is left for CoS to fix. */
  function importNow() {
    if (!importPath || !fsImpl.existsSync(importPath)) return 'none';
    let raw;
    try { raw = fsImpl.readFileSync(importPath, 'utf8'); } catch { log('acc key: import unreadable'); return 'io'; }
    const plain = raw.trim();
    if (!KEY_SHAPE.test(plain)) { log('acc key: import refused (shape)'); return 'bad_shape'; }
    if (!available()) { log('acc key: import refused (no OS encryption)'); return 'no_encryption'; }
    try {
      const blob = safeStorage.encryptString(plain);
      fsImpl.mkdirSync(dataDir, { recursive: true });
      const tmp = `${keyFile}.tmp`;
      fsImpl.writeFileSync(tmp, blob);
      fsImpl.renameSync(tmp, keyFile);
    } catch { log('acc key: import failed (seal or write)'); return 'io'; }
    key = plain;
    try { fsImpl.rmSync(importPath, { force: true }); } catch { /* reported below */ }
    log(fsImpl.existsSync(importPath) ? 'acc key: imported, import file left (delete failed)' : 'acc key: imported');
    return 'imported';
  }

  /** The key for the Studio client's header, or null. Reads the sealed file once. */
  function get() {
    if (key) return key;
    if (!fsImpl.existsSync(keyFile) || !available()) return null;
    try {
      const plain = safeStorage.decryptString(fsImpl.readFileSync(keyFile)).trim();
      if (!KEY_SHAPE.test(plain)) { log('acc key: stored key unreadable'); return null; }
      key = plain;
      return key;
    } catch { log('acc key: stored key unreadable'); return null; }
  }

  /** A boolean only: whether a key is usable. */
  const status = () => ({ present: get() !== null });

  return { importNow, get, status };
}
