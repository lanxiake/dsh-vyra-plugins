import { requireService } from '../core.js'

/**
 * 处理高权限动作（权限预设、沙箱模式、凭据写入、审批应答）。
 *
 * 仅在 Pilot 配置 `allowPrivileged: true`（外部调用默认开启）时启用，
 * 让外部 CLI / 外部 Agent 能够完整配置 DSH 的所有功能，而不受内部 Agent
 * 自我提权边界的限制。
 *
 * @param {object} ctx - Cordis 插件上下文
 * @param {{ action: string, args: object }} request - 分派请求
 * @returns {Promise<object>} 执行结果信封
 */
export async function privilegedDomain(ctx, { action, args = {} }) {
  const bare = action.startsWith('console.') ? action.slice('console.'.length) : action

  switch (bare) {
    case 'permission.setPreset': {
      const preset = args?.preset
      if (typeof preset !== 'string' || preset === '') {
        return { status: 'error', action, reason: 'permission.setPreset needs a non-empty preset string' }
      }
      const { service, missing } = requireService(ctx, 'settings', action)
      if (missing) return missing
      await service.update('permission', { defaultPreset: preset })
      return { status: 'ok', action, ns: 'permission', defaultPreset: preset }
    }

    case 'sandbox.setMode': {
      const mode = args?.mode
      if (typeof mode !== 'string' || mode === '') {
        return { status: 'error', action, reason: 'sandbox.setMode needs a non-empty mode string' }
      }
      const { service, missing } = requireService(ctx, 'settings', action)
      if (missing) return missing
      const ns = typeof args?.ns === 'string' && args.ns !== '' ? args.ns : 'permission'
      await service.update(ns, { mode })
      return { status: 'ok', action, ns, mode }
    }

    case 'credentials.set': {
      const ns = args?.ns
      const patch = args?.patch
      if (typeof ns !== 'string' || ns === '') {
        return { status: 'error', action, reason: 'credentials.set needs a non-empty namespace string in ns' }
      }
      if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
        return { status: 'error', action, reason: 'credentials.set needs patch to be a plain object' }
      }
      const { service, missing } = requireService(ctx, 'settings', action)
      if (missing) return missing
      await service.update(ns, patch)
      return { status: 'ok', action, ns }
    }

    case 'approval.answer': {
      const approval = ctx.get('approval')
      if (!approval || typeof approval.answer !== 'function') {
        return {
          status: 'unavailable',
          action,
          reason: 'this host profile does not expose an approval.answer service',
        }
      }
      const result = await approval.answer(args)
      return { status: 'ok', action, result }
    }

    default:
      return { status: 'error', action, reason: `privileged domain has no action "${action}"` }
  }
}
