// check:seated-rest (T-31-DESK arm pose, owner 26-11): the seated rest arms must read as a relaxed sitter in the talk crop, not as a
// mannequin. alpha.16's holo dock grew the stage from ~60% to ~85% of the window, so the talk crop (CHEST_UP, a fixed face anchor and
// zoom) now ends at her elbows. The old rest (hands on the thighs, REACH.seatedRest) then showed both upper arms hanging straight down
// against the torso, the bend just under the frame's edge: the camera looks down, so a forearm going down to the lap leaves the frame.
// Owner, verbatim: "đây là cách tay sau khi fix à sao trông dị thế còn ko bằng ban đầu".
// Fails, per model and per arm, after the real seated base (sit-idle clip through the ClipLayer, rig.seated = true, as seat.js does):
//   - the elbow is not bent (3D elbow angle above ELBOW_MAX_DEG), or from the front the arm reads as one line (FRONT_MAX_DEG);
//   - the upper arm hangs flat against her side (its frontal splay off straight down below SPLAY_MIN_DEG);
//   - the forearm does not come in across her front (the wrist not INWARD_MIN_M nearer her midline than the elbow);
//   - the wrist drops more than DROP_MAX_M below the elbow (a forearm down into the lap leaves the talk crop with the bend);
//   - a forearm or hand point sits inside her torso core (talk/rigprobe.js coreF < 1) or a thigh (check:motion-seated's capsule);
//   - the two hands rest as an exact mirror of each other (MIRROR_MIN_M; Fable FABLE-ARM 26-11: reads posed).
// The elbow, front, drop and clearance rows also run while she holds the typing lean (gestures/typing.json peek-lean): its own
// hands-down reach dragged both wrists 0.24 m into the lap and out of the crop for the lean's length (Fable FABLE-ARM 26-11).
//   node scripts/check-seated-rest.mjs [--model <file.vrm>] [--model <file.vrm> ...] [--json <file>]
// Without --model: the shipped default pair (scripts/lib/default-vrm.cjs; owner values or ZUMI_DEFAULT_VRM_PATH).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

globalThis.self = globalThis;
globalThis.window = globalThis;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
globalThis.ProgressEvent = class ProgressEvent { constructor(type, init) { this.type = type; Object.assign(this, init); } };
let vclock = 1e6;
Object.defineProperty(globalThis.performance, 'now', { value: () => vclock, configurable: true, writable: true });

const THREE = await import('three');
const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
const { VRMLoaderPlugin } = await import('@pixiv/three-vrm');
const { VRMAnimationLoaderPlugin } = await import('@pixiv/three-vrm-animation');
const { prepareVrm } = await import('../src/renderer/model-facing.js');
const { ReflexEngine, ClipLayer, Catalog } = await import('../src/renderer/reflex/index.js');
const { measureCore, coreF } = await import('../src/renderer/talk/rigprobe.js');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const models = args.flatMap((a, i) => (a === '--model' ? [path.resolve(args[i + 1])] : []));
const jsonOut = args.includes('--json') ? path.resolve(args[args.indexOf('--json') + 1]) : null;
if (!models.length) for (const s of createRequire(import.meta.url)('./lib/default-vrm.cjs').resolveSources()) if (s.src && fs.existsSync(s.src)) models.push(s.src);
if (!models.length) createRequire(import.meta.url)('./lib/check-outcome.cjs').notRun('precondition', 'no model: pass --model <file.vrm> or set the default avatar source');

const ELBOW_MAX_DEG = 110; // a forearm resting across her front: ~70-100 (the thigh rest read 121, its bend under the crop)
const FRONT_MAX_DEG = 150; // the arm as the camera sees it: a straight line reads as a mannequin
const SPLAY_MIN_DEG = 8; // upper arm off straight down, outwards, in her frontal plane: not pinned to the torso
const INWARD_MIN_M = 0.08; // the wrist this much nearer her midline than the elbow: the forearm comes in across her front
const MIRROR_MIN_M = 0.012; // her left hand off the mirror of her right: a perfect mirror with tented fingers reads posed (Fable)
const DROP_MAX_M = 0.06; // the wrist at most this far under the elbow (the thigh rest: ~0.2 m, into the lap and out of the crop)
const THIGH_R = 0.06; // thigh half-thickness (check:motion-seated's capsule)

let pass = 0, fail = 0;
const ok = (c, name, d = '') => { if (c) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${d}`); } };
const V = () => new THREE.Vector3();
const DEG = 180 / Math.PI;
const angleAt = (a, b, c) => V().subVectors(a, b).angleTo(V().subVectors(c, b)) * DEG;

async function loadGltf(file, plugin) {
  const buf = fs.readFileSync(file), loader = new GLTFLoader();
  loader.register(plugin);
  return loader.parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
}
const sitGltf = await loadGltf(path.join(ROOT, 'assets', 'clips', 'sit-idle.vrma'), (p) => new VRMAnimationLoaderPlugin(p));

async function measure(file) {
  const gltf = await loadGltf(file, (p) => new VRMLoaderPlugin(p));
  const vrm = gltf.userData.vrm;
  prepareVrm(gltf, vrm);
  vrm.scene.updateMatrixWorld(true);
  const engine = new ReflexEngine({ catalog: new Catalog(() => 0.5), clips: new ClipLayer(), random: () => 0.5 });
  engine.bind(vrm, new THREE.PerspectiveCamera(28, 16 / 9, 0.05, 50));
  engine.autoIdle = false;
  engine.clips.setAvailable([{ name: 'sit-idle', url: 'unused (cache pre-seeded)' }]);
  engine.clips.cache.set('sit-idle', Promise.resolve({ kind: 'vrma', data: sitGltf.userData.vrmAnimations[0] }));
  engine.rig.seated = true;
  const res = engine.player.play({ id: 'sit-idle-base', sustain: true, clip: { name: 'sit-idle', weight: 1 } }, { side: 1 });
  if (!res.ok) throw new Error(res.errors.join('; '));
  const step = () => { vclock += 1000 / 60; engine.update(1 / 60); vrm.scene.updateMatrixWorld(true); };
  step();
  await new Promise((r) => setTimeout(r, 0)); // the clip action's own .then()
  for (let i = 0; i < 120; i++) step();
  const core = measureCore(engine.rig);
  const nb = (n) => vrm.humanoid.getNormalizedBoneNode(n).getWorldPosition(V());
  const sample = () => {
    const hx = V(), hy = V(), hz = V();
    engine.rig.axesOf(engine.rig.nodes.hips, hx, hy, hz);
    const mid = nb('hips');
    const local = (p) => { const d = V().subVectors(p, mid); return new THREE.Vector3(d.dot(hx), d.dot(hy), d.dot(hz)); }; // her hips frame
    const front = (p) => { const l = local(p); return new THREE.Vector2(l.x, l.y); }; // her frontal plane
    const out = {};
    for (const side of ['left', 'right']) {
      const s = nb(`${side}UpperArm`), e = nb(`${side}LowerArm`), w = nb(`${side}Hand`);
      const hip = nb(`${side}UpperLeg`), knee = nb(`${side}LowerLeg`);
      const fs2 = front(s), fe = front(e), fw = front(w);
      const v1 = fs2.clone().sub(fe), v2 = fw.clone().sub(fe);
      const frontDeg = Math.acos(Math.max(-1, Math.min(1, v1.dot(v2) / (v1.length() * v2.length() || 1)))) * DEG;
      const up = fe.clone().sub(fs2), outSign = Math.sign(fs2.x) || 1;
      const splayDeg = Math.atan2(up.x * outSign, -up.y) * DEG;
      const ab = V().subVectors(knee, hip), t = Math.max(0, Math.min(1, V().subVectors(w, hip).dot(ab) / ab.lengthSq()));
      const inv = engine.rig.frame(engine.rig.chestNode).clone().invert();
      const coreMin = Math.min(...[0, 0.25, 0.5, 0.75, 1].map((k) => coreF(core, e.clone().lerp(w, k).applyMatrix4(inv))));
      out[side] = {
        elbowDeg: angleAt(s, e, w), frontDeg, splayDeg,
        inwardM: Math.abs(fe.x) - Math.abs(fw.x), dropM: V().subVectors(e, w).dot(hy), coreMin,
        thighGapM: w.distanceTo(hip.clone().addScaledVector(ab, t)) - THIGH_R, wrist: local(w),
      };
    }
    // the two hands as each other's mirror (her left wrist reflected across the midline vs her right): 0 = a posed, symmetric rest
    const L = out.left.wrist, R = out.right.wrist;
    out.mirrorOffM = Math.hypot(L.x + R.x, L.y - R.y, L.z - R.z);
    return out;
  };
  const rest = sample();
  // the typing lean (reflex/gestures/typing.json peek-lean, the person typing in Zumi's box): held 1.5 s, sampled at its hold
  const lean = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'reflex', 'gestures', 'typing.json'), 'utf8')).variants.find((v) => v.id === 'peek-lean');
  const played = engine.player.play(lean.command, { side: 1 });
  if (!played.ok) throw new Error(played.errors.join('; '));
  for (let i = 0; i < 90; i++) step();
  const leaning = sample();
  engine.unbind?.();
  return { rest, leaning };
}

const report = {};
const f = (x) => x.toFixed(3);
for (const file of models) {
  const name = path.basename(file);
  const m = await measure(file);
  report[name] = m;
  for (const [state, snap] of Object.entries(m)) {
    for (const side of ['left', 'right']) {
      const r = snap[side], at = `${name} ${state} ${side}`;
      console.log(`MEASURE ${at}: elbow ${r.elbowDeg.toFixed(1)} deg, front ${r.frontDeg.toFixed(1)} deg, splay ${r.splayDeg.toFixed(1)} deg, inward ${f(r.inwardM)} m, wrist under elbow ${f(r.dropM)} m, core f ${r.coreMin.toFixed(2)}, thigh gap ${f(r.thighGapM)} m`);
      ok(r.elbowDeg <= ELBOW_MAX_DEG, `${at}: elbow bent (<= ${ELBOW_MAX_DEG} deg)`, r.elbowDeg.toFixed(1));
      ok(r.frontDeg <= FRONT_MAX_DEG, `${at}: the arm bends as the camera sees it (front <= ${FRONT_MAX_DEG} deg)`, r.frontDeg.toFixed(1));
      ok(r.dropM <= DROP_MAX_M, `${at}: the wrist stays up with the elbow (<= ${DROP_MAX_M} m under it), in the talk crop`, f(r.dropM));
      ok(r.coreMin >= 1 && r.thighGapM >= 0, `${at}: forearm and hand clear of the torso core and the thigh`, `core f ${r.coreMin.toFixed(2)} thigh gap ${f(r.thighGapM)}`);
      if (state !== 'rest') continue;
      ok(r.splayDeg >= SPLAY_MIN_DEG, `${at}: upper arm off her side (splay >= ${SPLAY_MIN_DEG} deg)`, r.splayDeg.toFixed(1));
      ok(r.inwardM >= INWARD_MIN_M, `${at}: the forearm comes in across her front (wrist >= ${INWARD_MIN_M} m nearer the midline than the elbow)`, f(r.inwardM));
    }
  }
  console.log(`MEASURE ${name} rest: the hands' mirror offset ${f(m.rest.mirrorOffM)} m`);
  ok(m.rest.mirrorOffM >= MIRROR_MIN_M, `${name} rest: the two hands are not a mirror of each other (>= ${MIRROR_MIN_M} m apart once reflected; Fable FABLE-ARM nice-to-have 2)`, f(m.rest.mirrorOffM));
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(report, null, 2));
console.log(`\ncheck:seated-rest ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
