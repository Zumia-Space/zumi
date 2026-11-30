// The nick-sets host is owner flavour only; the public source ships this stub in its place (scripts/lib/zumi-only.cjs PUBLIC_REPO_STUBS),
// so the sidecar still loads. main.mjs only calls it in an owner build; a null host means "no acc.* handlers" (not_implemented).

/** Public build: no nick-sets host. */
export function createAccHost() {
  return null;
}
