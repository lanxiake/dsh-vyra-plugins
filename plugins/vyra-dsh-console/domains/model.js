import { present, requireService } from '../core.js'

/**
 * Model discovery and selection over the Host's own services.
 *
 * `agentDefaultModel` (see `@deepseek-ai/dsh-agent-default-model/src/index.ts`)
 * owns the default selection an Agent is created with: `currentSelection()`
 * returns a detached `ModelSelection`, and `saveSelection(next)` persists one to
 * the profile. Neither touches the running session's own route, which is why
 * this domain can change the default without changing what is answering now.
 *
 * `ModelSelection` is `{ provider, model, reasoningEffort? }`
 * (`@deepseek-ai/dsh-agent/src/model-selection.ts`): `reasoningEffort` is
 * optional, so it is spread through `present()` and never emitted as
 * `undefined`.
 */
export async function modelDomain(ctx, { action, args }) {
  switch (action) {
    case 'model.list': {
      const { service, missing } = requireService(ctx, 'agentDefaultModel', action)
      if (missing) return missing
      const current = service.currentSelection()
      // `llm` is a separate, optional service: a profile can hold a default
      // selection without any provider adapter registered. `listProviders()` is
      // synchronous and returns detached `{ id, name }` metadata.
      const llm = ctx.get('llm')
      const providers = llm ? llm.listProviders().map(({ id, name }) => ({ id, name })) : []
      return {
        status: 'ok',
        current: present({
          provider: current.provider,
          model: current.model,
          reasoningEffort: current.reasoningEffort,
        }),
        providers,
      }
    }
    case 'model.select': {
      // Validate before resolving the service, so a malformed call is reported
      // as a bad request rather than as a missing service.
      if (typeof args.provider !== 'string' || args.provider === '') {
        return { status: 'error', action, reason: 'model.select needs a non-empty provider string' }
      }
      if (typeof args.model !== 'string' || args.model === '') {
        return { status: 'error', action, reason: 'model.select needs a non-empty model string' }
      }
      const { service, missing } = requireService(ctx, 'agentDefaultModel', action)
      if (missing) return missing

      // A typo must not be PERSISTED as the profile's default model.
      //
      // `saveSelection` writes whatever it is given — it has no catalog to
      // check against — so an unknown provider or model used to be stored and
      // reported back as the new `current` with status ok. The profile then
      // pointed at a route that cannot answer, and the failure surfaced much
      // later as "the agent does not respond" rather than here (found by the
      // 2026-12-06 console write test).
      //
      // The catalog is `llm.listProviders()`. When no `llm` service is mounted
      // there is nothing to validate against, so the write proceeds — the
      // previous behaviour — instead of refusing every selection.
      const llm = ctx.get('llm')
      if (llm && typeof llm.listProviders === 'function') {
        const providers = llm.listProviders() ?? []
        const provider = providers.find((entry) => entry?.id === args.provider)
        if (provider === undefined) {
          return {
            status: 'error',
            action,
            reason: `no provider "${args.provider}"; known providers: ${providers.map((entry) => entry?.id).filter(Boolean).join(', ') || '(none)'}`,
            known: providers.map((entry) => entry?.id).filter(Boolean),
          }
        }
        // A provider entry may expose its models inline (`models: [{id}]`);
        // one that does not cannot be checked, so it is accepted.
        const models = Array.isArray(provider.models) ? provider.models : null
        if (models !== null && models.length > 0) {
          const ids = models.map((entry) => (typeof entry === 'string' ? entry : entry?.id)).filter(Boolean)
          if (ids.length > 0 && !ids.includes(args.model)) {
            return {
              status: 'error',
              action,
              reason: `provider "${args.provider}" has no model "${args.model}"; known models: ${ids.join(', ')}`,
              known: ids,
            }
          }
        }
      }

      const next = present({
        provider: args.provider,
        model: args.model,
        reasoningEffort: typeof args.reasoningEffort === 'string' && args.reasoningEffort !== ''
          ? args.reasoningEffort
          : undefined,
      })
      await service.saveSelection(next)
      const current = service.currentSelection()
      return {
        status: 'ok',
        current: present({
          provider: current.provider,
          model: current.model,
          reasoningEffort: current.reasoningEffort,
        }),
      }
    }
    default:
      return { status: 'error', action, reason: `model domain has no action "${action}"` }
  }
}
