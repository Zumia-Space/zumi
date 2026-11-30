// Meta-check: every scripts/check-*.mjs and tauri/verify/check-*.mjs must be referenced by a package.json script
// (so `npm run check:*` suites cannot silently skip a check). Helpers/probes go on the allowlist, each with a reason.
//   node scripts/check-checks-registered.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { isPublicRepoExcluded } = createRequire(import.meta.url)('./lib/zumi-only.cjs');
const ALLOW = {
  'scripts/check-kokoro-tts.mjs': 'real Kokoro model latency measurement; needs the model weights and a quiet CPU, not a pass/fail gate',
  'scripts/check-mouth-sync.mjs': 'measurement on real Kokoro-synthesized WAV bytes; needs the model weights',
  'scripts/check-speech-stream.mjs': 'needs headless Chromium (playwright-core) and a real AudioContext; run by hand',
  'scripts/check-fix-round-mutations.mjs': 'mutation proofs for the renderer-side fix-round checks: edits repo files in place (restored by sha256), run by hand',
  'scripts/check-room-live-real.mjs': 'the real app run of the live 3D room (live, A1, A3, video rooms, shots): built owner payload, the spare box and the HEAVY lock',
  'scripts/check-tab-switch-app.mjs': 'T-31-A15 P3 app path: the built app off-screen with the 3D room on, tab round trips and resizes over CDP, window shots; needs a built app (target/unpacked) and the HEAVY lock',
  'scripts/check-stage-guest.mjs': 'real-guest N1-N7 run: needs a built app payload, the spare box and the HEAVY lock (room-live-b bridge RESULT.md)',
  'scripts/check-stage-guest-mutations.mjs': 'mutation proofs for the real-guest tests: builds the app per mutation (about 30 min), HEAVY lock',
  'scripts/check-stage-mutations.mjs': 'host mutation proofs: one cargo build + test run per mutation (about 35 min), HEAVY lock',
  'scripts/check-toe-gap-offline.mjs': 'takes a saved sweep directory as an argument; not runnable without input',
};

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const registered = new Set();
for (const [name, cmd] of Object.entries(pkg.scripts || {})) {
  if (!name.startsWith('check:')) continue;
  for (const m of String(cmd).matchAll(/(?:scripts|tauri\/verify)\/check-[\w.-]+\.mjs/g)) registered.add(m[0]);
}
const files = [];
for (const dir of ['scripts', 'tauri/verify']) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) continue;
  for (const f of fs.readdirSync(abs)) if (/^check-.*\.mjs$/.test(f)) files.push(`${dir}/${f}`);
}
const missing = files.filter((f) => !registered.has(f) && !(f in ALLOW));
// an entry for a file the public source export drops (scripts/lib/zumi-only.cjs) is not stale in that export, where the file is absent
const stale = Object.keys(ALLOW).filter((f) => (!files.includes(f) && !isPublicRepoExcluded(f)) || registered.has(f));
for (const f of missing) console.log(`FAIL unregistered check: ${f}`);
for (const f of stale) console.log(`FAIL stale allowlist entry: ${f}`);
console.log(`${files.length} check files, ${registered.size} registered, ${Object.keys(ALLOW).length} allowlisted`);
process.exit(missing.length || stale.length ? 1 : 0);
