// 网盘供应商工厂。
//
// 夸克：走官方 quarkctl/quark-drive.cjs
// 百度：走官方 bdpan CLI（share 是付费接口）
//
// 两个 provider 对外接口一致（probe/authState/login/list/resolve/share/verify/info），
// 面板可以在网盘菜单里切换、分别登录；发货时按 (商品,规格) 选到哪家就用哪家。
import { createQuark } from './quark.js'
import { createBaidu } from './baidu.js'

export const PROVIDERS = ['quark', 'baidu']

export const PROVIDER_LABELS = {
  quark: '夸克网盘',
  baidu: '百度网盘',
}

/** 造一个 provider 实例。 */
export function createProvider(providerId = 'quark', config = {}) {
  const provider = String(providerId || 'quark')
  if (provider === 'quark') return createQuark(config)
  if (provider === 'baidu') return createBaidu(config)
  return {
    id: provider,
    unsupported: true,
    label: PROVIDER_LABELS[provider] || provider,
    async probe() { return { ok: false, error: 'unsupported' } },
    async authState() { return { state: 'unsupported', hint: '尚未接入' } },
    async login() { throw new Error('unsupported') },
    async list() { return [] },
    async browsePath() { return { path: '', entries: [] } },
    async resolve() { throw new Error('unsupported') },
    async share() { throw new Error('unsupported') },
    async verify() { return { ok: false, status: 0, error: 'unsupported' } },
    info() { return { root: '', cwd: '', credentials: [], searched: [] } },
  }
}

/** 兼容旧调用：默认返回夸克实例。 */
export function createNetdisk(config = {}) {
  return createProvider(config.provider || 'quark', config)
}
