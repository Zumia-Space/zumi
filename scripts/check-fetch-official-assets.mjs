// check:fetch-official-assets (OSS-02 0.3.9, CoS 706601e472ad). The release workflow's fetch step (scripts/fetch-official-assets.mjs) must hand
// the build EVERY pinned default model under its own variable: the main pin of resources-pinned/default-model/PIN-MANIFEST.json under its
// sourceEnvVar (ZUMI_DEFAULT_VRM_PATH = zumi-default-0910.vrm) and each `pair` model under its own (ZUMI_DEFAULT_LOOK4_VRM_PATH, ...), since
// tauri/stage-bundle.mjs stages all of them (scripts/lib/default-vrm.cjs stageIntoTauriBundle -> verifyPairSources).
// The real script runs in a scratch copy of the repo layout (a fresh git repo, because it stages what it copies), against a stand-in asset
// folder of small files pinned by a scratch official-assets.json with the same model names. Nothing in this tree is touched. No network.
//   node scripts/check-fetch-official-assets.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkOutDir } from './lib/check-out-dir.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, name, detail = '') => { if (c) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name}${detail !== '' ? `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); } };
const out = checkOutDir('check-fetch-official-assets');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

const PIN = JSON.parse(fs.readFileSync(path.join(ROOT, 'resources-pinned', 'default-model', 'PIN-MANIFEST.json'), 'utf8'));
const models = [PIN, ...(Array.isArray(PIN.pair) ? PIN.pair : [])].map((p) => ({ file: p.file, env: p.sourceEnvVar }));
const realPins = JSON.parse(fs.readFileSync(path.join(ROOT, 'official-assets.json'), 'utf8'));
const pinnedVrms = Object.keys(realPins).filter((k) => k.endsWith('.vrm'));
ok(models.length >= 2 && models.every((m) => m.file && /^ZUMI_[A-Z0-9_]+$/.test(m.env || '')), 'PIN-MANIFEST.json names every default model with its own source variable', models);
ok(models.every((m) => pinnedVrms.some((k) => path.posix.basename(k) === m.file)) && pinnedVrms.length === models.length, 'official-assets.json pins exactly the PIN-MANIFEST models', { pinnedVrms, models: models.map((m) => m.file) });

// the scratch repo: the script, the PIN-MANIFEST it may read, and a scratch official-assets.json
const repo = path.join(out, 'repo');
fs.mkdirSync(path.join(repo, 'scripts'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'scripts', 'fetch-official-assets.mjs'), path.join(repo, 'scripts', 'fetch-official-assets.mjs'));
fs.mkdirSync(path.join(repo, 'resources-pinned', 'default-model'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'resources-pinned', 'default-model', 'PIN-MANIFEST.json'), path.join(repo, 'resources-pinned', 'default-model', 'PIN-MANIFEST.json'));
const assets = path.join(out, 'assets');
const files = { 'ASSETS-LICENSE.md': 'stand-in', 'rooms-video/01-cozy-study.mp4': 'stand-in video', ...Object.fromEntries(pinnedVrms.map((k) => [k, `stand-in ${path.posix.basename(k)}`])) };
const pins = {};
for (const [rel, text] of Object.entries(files)) {
  const f = path.join(assets, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text);
  pins[rel] = { bytes: Buffer.byteLength(text), sha256: sha(Buffer.from(text)) };
}
fs.writeFileSync(path.join(repo, 'official-assets.json'), `${JSON.stringify(Object.fromEntries(Object.keys(pins).sort().map((k) => [k, pins[k]])), null, 2)}\n`);
const git = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
git('init', '-q');
const env = { ...process.env }; delete env.GITHUB_ENV;
const r = spawnSync(process.execPath, [path.join(repo, 'scripts', 'fetch-official-assets.mjs'), '--from', assets], { cwd: repo, encoding: 'utf8', env });
ok(r.status === 0, 'the fetch runs on the stand-in assets', `${r.stdout || ''}${r.stderr || ''}`.slice(-300));
const vars = Object.fromEntries([...`${r.stdout || ''}`.matchAll(/\b(ZUMI_[A-Z0-9_]+)=(\S+)/g)].map((m) => [m[1], m[2]]));
for (const m of models) {
  ok(Boolean(vars[m.env]) && path.basename(vars[m.env]) === m.file && fs.existsSync(vars[m.env]), `the fetch hands ${m.file} to the build as ${m.env}`, vars[m.env] || 'unset');
}
ok(Boolean(vars.ZUMI_ROOMS_SRC_DIR) && path.resolve(vars.ZUMI_ROOMS_SRC_DIR) === path.join(assets, 'rooms-video'), 'the fetch hands the room videos folder as ZUMI_ROOMS_SRC_DIR', vars.ZUMI_ROOMS_SRC_DIR || 'unset');
// the same lines go to GITHUB_ENV in CI
const ghEnv = path.join(out, 'github-env.txt'); fs.writeFileSync(ghEnv, '');
const repo2 = path.join(out, 'repo2'); fs.cpSync(repo, repo2, { recursive: true });
spawnSync(process.execPath, [path.join(repo2, 'scripts', 'fetch-official-assets.mjs'), '--from', assets], { cwd: repo2, encoding: 'utf8', env: { ...env, GITHUB_ENV: ghEnv } });
const written = fs.readFileSync(ghEnv, 'utf8');
ok(models.every((m) => new RegExp(`^${m.env}=.*${m.file.replace(/\./g, '\\.')}$`, 'm').test(written)), 'in CI the same model lines are appended to GITHUB_ENV', written.trim().split(/\r?\n/));

console.log(`check:fetch-official-assets: ${pass} passed, ${fail} failed (scratch ${out})`);
process.exit(fail ? 1 : 0);
