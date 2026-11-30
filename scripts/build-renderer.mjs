// Bundles the renderer (three.js + three-vrm, no CDN at runtime) and copies static files + gesture data.
import { build } from 'esbuild';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rigSrcHash } from './rig-version.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src', 'renderer');
// ZUMI_RENDERER_OUT: the third-party licence gate (scripts/check-third-party.mjs) builds into a scratch folder to learn what the
// installer would carry (and which npm packages esbuild inlines, via the metafile); a normal build never sets it.
const inspectOut = process.env.ZUMI_RENDERER_OUT ? path.resolve(process.env.ZUMI_RENDERER_OUT) : null;
const out = inspectOut || path.join(root, 'build', 'renderer');
// ZUMI_NEXT_UI (ADR 2026-10-27-next-version-path-flag): the next-version UI (src/renderer/next/**) is built in only when this
// is on. Default ON since the owner sign-off of 28-10 (evt-10115, see the ADR's 28-10 note); ZUMI_NEXT_UI=0 still builds the old
// UI, ZUMI_NEXT_UI=1|0 overrides the default for one build (dev shots, scripts/check-next-ui-boots-without-next.mjs).
const NEXT_UI_DEFAULT = true;
const nextUi = process.env.ZUMI_NEXT_UI ? process.env.ZUMI_NEXT_UI === '1' : NEXT_UI_DEFAULT;

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'gestures'), { recursive: true });
fs.mkdirSync(path.join(out, 'speech'), { recursive: true });
// T-31 slice 3a-3 (GATE-SEC C4): the host reads THIS, never the env var, to decide whether Brain's three board calls exist (Electron main,
// and the Tauri sidecar via stage-bundle). Same value as __ZUMI_NEXT_UI__ below; it sits in `out`, so ZUMI_RENDERER_OUT builds carry it too.
fs.writeFileSync(path.join(out, 'next-ui.json'), `${JSON.stringify({ nextUi })}\n`);


// T-31-DESK alpha.19: the video rooms run the 3D room's seated controller (src/renderer/room/video-seated.js imports 'zumi-room-seated').
// room/ is owner-only source (scripts/lib/zumi-only.cjs), so that module is room/src's seated.js + motion-director.js where room/ is in
// the tree (the owner build), and an inert stub where it is not (a public source build, the scratch copies some checks build): the
// renderer never needs room/ to build, and a public build carries none of it. A package room/src imports (three) resolves as the app's
// own copy: from room/src it would find a dev tree's room/node_modules first and bundle a second three.js (+300 KB, two of every class).
// OSS-02 0.3.9 (plan 4d, GATE-REV2 C5/C7): the official installer is built in CI from the PUBLIC source, so its room/src files come from
// the private asset repo (scripts/fetch-official-assets.mjs copies them to these same paths). ZUMI_BUILD_FLAVOUR (tauri/build.ps1 -Flavour)
// decides: public = always the inert stub, even where room/ exists; official = the real controller or NO build (never the stub silently);
// unset or any other value = as before (the real one where room/ is in the tree). ZUMI_ROOM_DIR is a test seam for the room folder.
const buildFlavour = process.env.ZUMI_BUILD_FLAVOUR || null;
const roomDir = path.resolve(process.env.ZUMI_ROOM_DIR || path.join(root, 'room')) + path.sep;
const roomOnDisk = fs.existsSync(path.join(roomDir, 'src', 'seated.js')) && fs.existsSync(path.join(roomDir, 'src', 'motion-director.js'));
const roomSeated = buildFlavour !== 'public' && roomOnDisk;
if (buildFlavour === 'official' && !roomSeated) {
  throw new Error(`build-renderer: an official build needs the video-room seated controller (${path.join(roomDir, 'src', 'seated.js')} + motion-director.js, fetched from the official assets); refusing to ship the inert stub`);
}
const fwd = (p) => p.split(path.sep).join('/');
// alpha.19.1: the talk desk (stage/talk-desk.js) wears the 3D room's oak veneer, as in the model lab the owner approved. With room/ in the tree
// and its fetched assets matching room/assets.lock.json (CC0, the Room pack's own files), the three maps are copied next to the bundle
// (room-tex/) and DESK_TEX names that folder; otherwise DESK_TEX is null and the desk falls back to talk-desk.js's flat oak colour.
const DESK_TEX_FILES = ['oak_veneer_01_Diffuse.jpg', 'oak_veneer_01_nor_gl.jpg', 'oak_veneer_01_Rough.jpg'].map((f) => `textures/oak_veneer_01/${f}`);
function copyDeskTex() {
  if (!roomSeated) return null;
  const lockFile = path.join(roomDir, 'assets.lock.json'), assets = path.join(roomDir, 'public', 'assets');
  if (!fs.existsSync(lockFile) || !DESK_TEX_FILES.every((f) => fs.existsSync(path.join(assets, f)))) return null;
  const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8')).files || {};
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const bad = DESK_TEX_FILES.filter((f) => !lock[f] || sha(path.join(assets, f)) !== lock[f].sha256);
  if (bad.length) throw new Error(`build-renderer: room/public/assets ${bad.join(', ')} differ from room/assets.lock.json (the approved look); re-fetch the room assets`);
  for (const f of DESK_TEX_FILES) { const d = path.join(out, 'room-tex', path.relative('textures', f)); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(path.join(assets, f), d); }
  return 'room-tex';
}
const deskTex = copyDeskTex();
const roomSeatedPlugin = {
  name: 'zumi-room-seated',
  setup(b) {
    b.onResolve({ filter: /^zumi-room-seated$/ }, () => ({ path: 'zumi-room-seated', namespace: 'zumi-room' }));
    b.onLoad({ filter: /.*/, namespace: 'zumi-room' }, () => ({
      resolveDir: src, loader: 'js',
      contents: roomSeated
        ? `globalThis.ROOM_SEATED_ID = "official";\nexport const ROOM_SEATED = true;\nexport const DESK_TEX = ${JSON.stringify(deskTex)};\nexport { createSeatedRig } from ${JSON.stringify(fwd(path.join(roomDir, 'src', 'seated.js')))};\nexport { createMotionDirector } from ${JSON.stringify(fwd(path.join(roomDir, 'src', 'motion-director.js')))};\n`
        : 'export const ROOM_SEATED = false;\nexport const DESK_TEX = null;\nexport const createSeatedRig = null;\nexport const createMotionDirector = null;\n',
    }));
    b.onResolve({ filter: /^[^./]/ }, (a) => (a.importer.startsWith(roomDir) && a.pluginData !== 'app' ? b.resolve(a.path, { kind: a.kind, resolveDir: src, pluginData: 'app' }) : undefined));
  },
};

const bundle = await build({
  plugins: [roomSeatedPlugin],
  entryPoints: [path.join(src, 'app.js')],
  outfile: path.join(out, 'app.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'chrome130',
  minify: process.env.ZUMI_DEBUG_BUILD !== '1', // ZUMI_DEBUG_BUILD=1: readable stack traces for diagnosis
  sourcemap: false,
  legalComments: 'none',
  // The gesture cache key carries a hash of everything that decides how a GestureCommand looks on the model, so a rig
  // or schema change makes every cached gesture stale (the loaded model's own hash is added at runtime).
  define: { __RIG_SRC_HASH__: JSON.stringify(rigSrcHash()), __ZUMI_NEXT_UI__: String(nextUi) },
  logLevel: 'warning',
  metafile: Boolean(inspectOut),
});
if (inspectOut) fs.writeFileSync(`${inspectOut}.metafile.json`, JSON.stringify(bundle.metafile));

fs.copyFileSync(path.join(src, 'styles.css'), path.join(out, 'styles.css'));
// index.html carries one marker comment where the next UI's stylesheets go (no flash of the old look). Off: the marker is removed.
// On: it becomes the two links and <html> gets the zumi-next class that scopes the look A tokens (src/next-tokens/tokens-a.css).
const NEXT_LINKS = '<link rel="stylesheet" href="next/tokens-a.css">\n  <link rel="stylesheet" href="next/theme-a.css">';
let indexHtml = fs.readFileSync(path.join(src, 'index.html'), 'utf8').replace('<!-- next-ui:head -->', nextUi ? NEXT_LINKS : '');
if (nextUi) {
  if (!indexHtml.includes('<html lang="en" class="dark">')) throw new Error('index.html: <html lang="en" class="dark"> not found, cannot add zumi-next');
  // data-theme="blue" = the default theme (look A) from the first paint; src/renderer/theme.js swaps it at boot when the owner picked another.
  indexHtml = indexHtml.replace('<html lang="en" class="dark">', '<html lang="en" class="dark zumi-next" data-theme="blue">');
}
fs.writeFileSync(path.join(out, 'index.html'), indexHtml);
fs.copyFileSync(path.join(src, 'hud', 'hud.css'), path.join(out, 'hud.css')); // talk-camera HUD (T-31 hud-react)
// T-31 slice 1 (look A): the Track-2 theme layer is src/renderer/next/*.css plus src/next-tokens/tokens-a.css (served at app://zumi/next/...); the .js in next/ is bundled into app.js.
if (nextUi) {
  const ndir = path.join(src, 'next');
  fs.mkdirSync(path.join(out, 'next'), { recursive: true });
  for (const f of fs.readdirSync(ndir).filter((x) => x.endsWith('.css'))) fs.copyFileSync(path.join(ndir, f), path.join(out, 'next', f));
  fs.copyFileSync(path.join(root, 'src', 'next-tokens', 'tokens-a.css'), path.join(out, 'next', 'tokens-a.css'));
  // T-31 alpha.12: the Pricing hero image, rendered from the bundled avatar (Zumi-only: prep-ui leaves it out of a public frontendDist).
  const heroImg = path.join(root, 'assets', 'pricing', 'pricing-zumi.webp'); // absent in a public source export (Zumi-only)
  if (fs.existsSync(heroImg)) fs.copyFileSync(heroImg, path.join(out, 'next', 'pricing-zumi.webp'));
  // T-31 slice 3: the Brain stylesheet (next/brain/brain.css) is linked by next/brain/brain.js when the card is built.
  fs.mkdirSync(path.join(out, 'next', 'brain'), { recursive: true });
  for (const f of fs.readdirSync(path.join(ndir, 'brain')).filter((x) => x.endsWith('.css'))) fs.copyFileSync(path.join(ndir, 'brain', f), path.join(out, 'next', 'brain', f));
}
const bdir = path.join(src, 'brand');
fs.mkdirSync(path.join(out, 'brand'), { recursive: true });
for (const f of fs.readdirSync(bdir)) fs.copyFileSync(path.join(bdir, f), path.join(out, 'brand', f));
const gdir = path.join(src, 'reflex', 'gestures');
for (const f of fs.readdirSync(gdir).filter((x) => x.endsWith('.json'))) fs.copyFileSync(path.join(gdir, f), path.join(out, 'gestures', f));
const sdir = path.join(src, 'reflex', 'speech');
for (const f of fs.readdirSync(sdir).filter((x) => x.endsWith('.json'))) fs.copyFileSync(path.join(sdir, f), path.join(out, 'speech', f));
// R6c D / R7b M4: the v4 avatar presets the bundle asks for (`avatars/v4/<preset>.svg`, src/renderer/avatars.js). check-avatars asserts the built copy.
const adir = path.join(src, 'avatars', 'v4');
fs.mkdirSync(path.join(out, 'avatars', 'v4'), { recursive: true });
for (const f of fs.readdirSync(adir).filter((x) => x.endsWith('.svg'))) fs.copyFileSync(path.join(adir, f), path.join(out, 'avatars', 'v4', f));

const kb = (f) => (fs.statSync(path.join(out, f)).size / 1024).toFixed(0);
console.log(`renderer built -> ${path.relative(root, out)} (app.js ${kb('app.js')} KB, next UI ${nextUi ? 'ON' : 'off'}, video-room seated controller ${roomSeated ? 'ON' : buildFlavour === 'public' ? 'off: public flavour' : 'off: no room/'}, talk desk ${deskTex ? 'oak veneer' : 'flat colour'})`);
