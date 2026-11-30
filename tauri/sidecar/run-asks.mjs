// The agent door, sidecar half (T-31 alpha.16 L4, FABLE-ORCA-LEARN-PLAN 5.3 producer 2). The Rust agent loop's `ask.user` raises one
// "Cần bạn" card through the host-only `__host.cardsAsk` (never a page rpc), with source { type: 'run', ref: <the chain's first run> }.
// The person's answer (a button or their own words in chat) goes back to the host as `__sidecarHost.agent.resume` [card id, answer];
// the host records it in its chain file and starts the next run. This module decides nothing about trust: the host keeps the chain,
// the taint flag and the rule that a tapped option's label is model text.
export const HOST_RESUME = '__sidecarHost.agent.resume';

/**
 * @param {{ cards: { open: Function, setResolver: Function }, hostCall: (method: string, params: unknown[]) => Promise<unknown>, log?: (m: string) => void }} o
 */
export function createRunAsks({ cards, hostCall, log = () => {} }) {
  /** `__host.cardsAsk`: the loop's card spec -> cards.open's answer ({ ok, card } | { ok:false, error }). */
  function ask(spec) {
    const s = spec && typeof spec === 'object' ? spec : {};
    return cards.open({
      kind: 'ask', source: { type: 'run', ref: typeof s.ref === 'string' ? s.ref : '' }, title: s.title, context: typeof s.context === 'string' ? s.context : '',
      options: s.options, recommended: s.recommended == null ? null : s.recommended, allowText: true,
    });
  }

  /** The `run` resolver: runs once, when the person answers. The host's reply comes later; a failure is logged, never retried. */
  function resolve(card, answer) {
    const a = typeof answer.option === 'string' ? { option: answer.option } : { text: answer.text };
    Promise.resolve()
      .then(() => hostCall(HOST_RESUME, [card.id, a]))
      .then((r) => { if (!r || r.ok !== true) log(`[run-asks] the host did not start the next run of ${card.source.ref}: ${JSON.stringify(r && r.error)}`); })
      .catch((e) => log(`[run-asks] resume of ${card.source.ref} failed: ${String((e && e.message) || e).slice(0, 120)}`));
    return { ok: true, next: 'run' };
  }

  cards.setResolver('run', resolve);
  return { ask, resolve, handlers: { '__host.cardsAsk': (spec) => ask(spec) } };
}
