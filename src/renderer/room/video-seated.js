// Video rooms type like the 3D room (T-31-DESK alpha.19): the video rooms get the same seated typing as the 3D room.
// While a video room shows on the painted room's talk view (seated, no float, no 3D guest), the 3D room's own seated controller
// (room/src/seated.js createSeatedRig) and motion director (room/src/motion-director.js) run here on the stage: the typing generator and
// its interludes, the work <-> talk turn, and the composed moves of /move and [move: ...] through the same gate (motion-player.js). The
// ReflexEngine keeps the face, the gaze timing, the blinks, the speech mouth and the gestures' head, torso and face; the root, legs, arms
// and fingers are the controller's (engine.limbsExternal). Its gaze camera sits on the virtual monitor at work, as in Room 2.
// alpha.19.1: the desk is the model lab's v1.2b talk desk (stage/talk-desk.js, as approved on the lab):
// the 3D room's desk set DRAWN at the painted room's talk seat, with the lab's seat options (hand spread, typist thumbs, no hover / chin /
// lean interludes, the free hand on the keys while the other is on the mouse), seated where the lab seats her. The talk crop is the
// unchanged chest-up one, so both hands on the keys are in the frame (alpha.19's invisible desk and framing (i) put them below it: Fable HOLD).
//   const vs = createVideoSeated({ engine, camera, scene, stateOf, deskTex });
//   vs.enter(vrm, { column: [x, z], yaw, scale });  // (re)seats her at the talk desk; a no-op for the same model on the same anchor
//   per frame: vs.update(dt, now); engine.update(dt); vs.afterCore();
//   vs.motion({ id, prog });  // the stage `motion` program (talk/motion-route.js): false when not seated in a video room
//   vs.leave({ restore });     // her scene back on the stage; the caller places her again
// room/ is owner-only source (scripts/lib/zumi-only.cjs: Zumia-licensed, not in a public source build), so the room's controller comes in
// through a build-time module (scripts/build-renderer.mjs, 'zumi-room-seated'): room/src in the owner tree, an inert stub where room/ is
// absent (a public source build, the scratch copies some checks build). With the stub `available` is false and nothing here runs.
import * as THREE from 'three';
import { ROOM_SEATED, DESK_TEX, createSeatedRig, createMotionDirector } from 'zumi-room-seated';
import { decodeMotion } from '../reflex/seated-motion.js';
import { stageQuaternion } from '../model-facing.js';
import { buildTalkDesk } from '../stage/talk-desk.js';

// Frees what a talk desk set allocated (its geometries, materials and their textures); the desk is rebuilt on every (re)seat.
function disposeDesk(group) {
  group.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    for (const m of o.material ? [].concat(o.material) : []) { for (const k of ['map', 'normalMap', 'roughnessMap']) if (m[k]) m[k].dispose(); m.dispose(); }
  });
}

/**
 * @param {object} o
 * @param {object} o.engine  the stage's ReflexEngine (its core's gaze, the speech mouth, limbsExternal, gazeCamera, lifeHold)
 * @param {THREE.Camera} o.camera  the stage camera (her talk gaze)
 * @param {THREE.Scene} o.scene  the stage scene (her holder and the talk desk go there)
 * @param {() => 'idle'|'thinking'|'speaking'} o.stateOf  what the agent is doing (thinking = she works faster, as the room's stage state)
 * @param {string|null} o.deskTex  URL folder of the 3D room's desk textures (oak_veneer_01/...; scripts/build-renderer.mjs DESK_TEX), or null: talk-desk.js's flat oak colour
 */
export function createVideoSeated({ engine, camera, scene, stateOf = () => 'idle', deskTex = DESK_TEX }) {
  let on = null; // { vrm, holder, key, desk, rig, director, t }
  let face = null; // a composed move's face this frame (seated.js player.face)
  // The room's avatar core, as the rig uses it, served by the engine: the core's own gaze (pointer, blinks), the mouth and state for the
  // talk turn, the composed move's face (the engine's held-expression slot; the work loop that also writes it is stopped while seated), and
  // the hold that stills the sway and the breath while a planned move waits.
  const core = {
    snapshot: () => ({ state: stateOf(), mouth: engine.speechMouth || null, emotion: null }),
    gaze: engine.gaze,
    setEmotion(name, weight) { face = name ? { name, weight } : null; },
    setHold(k) { engine.lifeHold = Math.min(1, Math.max(0, Number(k) || 0)); },
  };
  const keyOf = (a) => [a.column[0], a.column[1], a.yaw, a.scale || 1].map((v) => Number(v).toFixed(4)).join(',');
  const dropDesk = () => { if (on && on.desk) { scene.remove(on.desk.group); disposeDesk(on.desk.group); on.desk = null; } };

  function leave({ restore = true } = {}) {
    if (!on) return;
    dropDesk();
    const { vrm, holder, rig } = on;
    on = null;
    rig.motion.cancel('left the video room');
    holder.remove(vrm.scene);
    scene.remove(holder);
    if (restore) { scene.add(vrm.scene); vrm.humanoid.resetNormalizedPose(); }
    engine.limbsExternal = false; engine.gazeCamera = null; engine.lifeHold = 0;
    engine.setWorkExpression(null);
  }

  return {
    available: ROOM_SEATED, // false in a build without room/ (see the import note)
    get active() { return Boolean(on); },
    /** Seats `vrm` at the talk desk for `anchor` ({ column: [x, z] the talk seat's chair column on the floor, yaw (rad) her facing, scale
     *  her model scale; the desk itself is the 3D room's, 1:1, as in the lab): true when it (re)fitted, false when she already sits there. */
    enter(vrm, anchor) {
      if (!ROOM_SEATED) return false;
      const key = keyOf(anchor);
      if (on && on.vrm === vrm && on.key === key) return false;
      if (on && on.vrm !== vrm) leave();
      if (!on) {
        const holder = new THREE.Group(); holder.name = 'zumi-video-seated';
        scene.add(holder);
        holder.add(vrm.scene); // out of the stage placement: the holder carries her facing, the rig her seat height
        const rig0 = engine.rig;
        if (rig0 && rig0.hipsNode && rig0.hipsRestLocal) rig0.hipsNode.position.copy(rig0.hipsRestLocal); // the engine's root channel lets go
        on = { vrm, holder };
        engine.limbsExternal = true;
      }
      // every fit starts from her own base orientation (VRM 0.x flip only) and scale: a lean of the last rig must not become the new base
      vrm.scene.position.set(0, 0, 0);
      vrm.scene.quaternion.copy(stageQuaternion(vrm.scene, new THREE.Quaternion()));
      vrm.scene.scale.setScalar(anchor.scale || 1);
      vrm.humanoid.resetNormalizedPose();
      dropDesk(); // a re-fit (a changed talk seat) builds the desk at the new spot
      on.desk = buildTalkDesk({ column: anchor.column, yaw: anchor.yaw, texBase: deskTex });
      scene.add(on.desk.group);
      const seat = on.desk.seat;
      on.key = key; on.seat = seat; on.t = performance.now();
      on.rig = createSeatedRig({ holder: on.holder, getVrm: () => vrm, core, camera, seat });
      on.rig.fit();
      on.director = createMotionDirector({ motion: on.rig.motion, now: () => on.t });
      engine.gazeCamera = on.rig.gazeCamera;
      return true;
    },
    leave,
    /** Before engine.update: the rig's frame (talk weight, lean, legs, arms, gaze camera) and the composed move's face. */
    update(dt, now) {
      if (!on) return;
      on.t = now; face = null;
      on.rig.update(dt, now);
      engine.setWorkExpression(face);
    },
    /** After engine.update: the arms re-solved on this frame's torso, then the director's next job. */
    afterCore() { if (on) { on.rig.afterCore(); on.director.tick(); } },
    /** The stage `motion` message ({ id, prog }, talk/motion-route.js): decoded and validated again, then the director, as in the room. */
    motion(payload) {
      if (!on || !payload) return false;
      const d = decodeMotion(payload.prog);
      on.director.receive(d);
      return d.ok;
    },
    /** Dev seam (window.__zumiScene.seated): what she is doing, her desk anchor and the director's log. */
    state() {
      if (!on) return { active: false };
      return { active: true, anchor: on.seat.userData, motion: on.rig.motion.state(), ready: on.rig.motion.ready(), director: on.director.status() };
    },
  };
}
