// The video-room seated controller (the typing idle) in a built renderer (OSS-02 0.3.9, GATE-REV2 C7). The official installer is built in
// CI from the public source plus the fetched official assets; scripts/build-renderer.mjs marks the real controller with
// ROOM_SEATED_ID="official". release.yml runs this on the frontendDist after the build: an official build without the marker (the inert
// stub, a frozen idle) or a public build with it fails the release.
//   node scripts/check-seated-sentinel.mjs <app.js> official|public
//   node scripts/check-seated-sentinel.mjs            (no arguments: the detector's own bite test, for check:seated-sentinel)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SENTINEL = /ROOM_SEATED_ID\s*[=:]\s*["']official["']/;

/** The problem with `appJs` (the bundle's text) for `flavour`, or null. */
export function sentinelProblem(appJs, flavour) {
  const has = SENTINEL.test(String(appJs));
  if (flavour === 'official' && !has) return 'the official renderer has no seated controller (ROOM_SEATED_ID="official" missing): the inert stub was built';
  if (flavour === 'public' && has) return 'a public renderer carries the official seated controller (ROOM_SEATED_ID="official")';
  return null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [file, flavour] = process.argv.slice(2);
  if (!file) {
    const real = 'var a=1;globalThis.ROOM_SEATED_ID="official";', stub = 'var ROOM_SEATED=!1;';
    const rows = [[sentinelProblem(real, 'official') === null, 'an official bundle with the marker passes'], [sentinelProblem(stub, 'official') !== null, 'an official bundle without it fails'],
      [sentinelProblem(stub, 'public') === null, 'a public bundle without it passes'], [sentinelProblem(real, 'public') !== null, 'a public bundle with it fails']];
    for (const [ok, name] of rows) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
    process.exit(rows.every(([ok]) => ok) ? 0 : 1);
  }
  if (!['official', 'public'].includes(flavour)) { console.error('usage: node scripts/check-seated-sentinel.mjs <app.js> official|public'); process.exit(2); }
  const problem = sentinelProblem(fs.readFileSync(file, 'utf8'), flavour);
  if (problem) { console.error(`seated controller (${flavour}): ${problem}`); process.exit(1); }
  console.log(`seated controller (${flavour}): ${flavour === 'official' ? 'present' : 'absent'}, as it must be`);
}
