import { present } from '../core.js'

/**
 * The pilot's own self description: the actions this plugin registers, the
 * forbidden boundary, and which domains are degraded (their backing service is
 * absent or the console plugin is not installed).
 *
 * This is the `action=pilot.actions` answer, and it deliberately reports
 * capability instead of hiding it: a caller that just booted needs to know it
 * can drive sessions but cannot reach a team before it wastes a turn trying.
 */
export async function pilotDomain(ctx, { action, args, spec }, deps = {}) {
  if (action !== 'pilot.actions') {
    return { status: 'error', action, reason: `pilot domain has no action "${action}"` }
  }

  const lister = deps.listActions ?? (() => [])
  const actions = lister()
  const domains = [...new Set(actions.map((entry) => entry.domain))]

  // Degradation is per domain, decided live: the same plugin in another
  // profile may have every service. Reported as data, never guessed.
  const degraded = []
  const probes = deps.serviceProbes ?? []
  for (const probe of probes) {
    try {
      const value = probe.check(ctx)
      if (value !== true) degraded.push(probe.degraded)
    } catch {
      degraded.push(probe.degraded)
    }
  }

  const forbidden = deps.forbidden ?? []
  return present({
    status: 'ok',
    action,
    actions: actions.map((entry) => present({
      name: entry.name,
      domain: entry.domain,
      mutating: entry.mutating,
      destructive: entry.destructive,
      requiresClient: entry.requiresClient,
      // 说明与示例：entry 来自 core 的 actionMeta，已带 riskLevel/confirmation；
      // 这里逐字段转发（present 丢 undefined），不另拼一份形状。
      summary: entry.summary,
      example: entry.example,
      target: entry.target,
      riskLevel: entry.riskLevel,
      confirmation: entry.confirmation,
    })),
    domains,
    degraded,
    forbidden,
    hint: args.detail === true
      ? 'Every action runs in the live harness process through its own services. console.* proxies the vyra-dsh-console plugin; session.* drives real conversations via the session controller; team.* calls dsh-vyra-agent-team\'s HTTP surface; host.relaunch restarts a standalone dsh web instance (desktop-shell-hosted instances are refused with guidance).'
      : undefined,
  })
}
