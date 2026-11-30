// T-31-A15 P3 (owner 22-11: "anh cũng chưa swap được bộ quần áo khác"; P0 measured it: in every 3D-room mode a pick changed the picker and
// settings but the room kept the old outfit, avatar revs []). The room guest refetches its avatar only on a stage `avatarRev` whose number
// differs from the FIRST one it was given (room/src/stage-sink.js: the first rev is the baseline, the model it loaded at boot), and nothing in
// the app ever sent one. This module sends them: the baseline once a stage guest's session is ready, then a new number on every avatar change.
// Numbers only (ADR D2); the guest reads the file itself from GET /<pack>/__zumi/avatar.vrm, which the host resolves from settings.

/**
 * @param {object} o
 * @param {(op: string, payload: object) => Promise<{ active?: boolean }>} o.produce  window.zumi.stage.produce
 * @param {(ms: number) => Promise<void>} [o.wait]
 * @param {number} [o.tries]  how many 1 s polls `opened` makes for a ready session before it gives up
 */
export function createAvatarAnnouncer({ produce, wait = (ms) => new Promise((r) => setTimeout(r, ms)), tries = 60 }) {
  let rev = 1;
  let openCount = 0; // a newer open supersedes an older one still polling
  const send = async (n) => { try { const out = await produce('avatarRev', { rev: n }); return Boolean(out && out.active); } catch { return false; } };
  return {
    /** A stage guest opened (the Zumi tab's 3D room, the Room tab's viewer): once its session is ready, hand it the baseline (the avatar it
     *  loaded), then the current number if the avatar changed while it was starting. After the first delivery the current number is sent
     *  again every second for the rest of the `tries` window: the session that answered may be the OUTGOING room's (Room 1 -> Room 2 is the
     *  same pack, and the host answers `active` from the old session until the new guest's stage.ready replaces it; measured 23-11: the
     *  baseline went to Room 1 and Room 2 took the next pick as its baseline). A guest ignores a number equal to its baseline.
     *  Resolves true when the baseline was delivered. */
    async opened() {
      const mine = ++openCount;
      const atOpen = rev;
      let delivered = false;
      for (let i = 0; i < tries && mine === openCount; i++) {
        if (delivered) await send(rev);
        else if (await send(atOpen)) { delivered = true; if (rev !== atOpen) await send(rev); }
        await wait(1000);
      }
      return delivered;
    },
    /** The avatar changed (a pick, an opened file, the restore): an open guest refetches it. Without an open guest nothing is due: the next
     *  guest loads the current avatar at boot. */
    changed() { rev += 1; return send(rev); },
  };
}
