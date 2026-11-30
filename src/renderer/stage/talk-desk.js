// The talk desk (src/renderer/stage/talk-desk.js) is official-only (OSS-02 0.3.9, CoS decision 4): its sizes and helper are the
// Zumia-licensed Room's. The public source ships this stub at that path (scripts/lib/zumi-only.cjs PUBLIC_REPO_STUBS). A public build has
// no seated controller either (scripts/build-renderer.mjs: ROOM_SEATED false), so video-seated.js never calls it.

/** Public build: no talk desk. */
export function buildTalkDesk() {
  return null;
}
