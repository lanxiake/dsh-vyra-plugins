// 卖家接管窗口：卖家一说话，AI 就该闭嘴。
//
// 语义（2026-12-10 定）：卖家在闲鱼里亲自回复买家之后，这个会话进入 manual
// 模式，窗口 30 分钟；**卖家每次再说话都续期**。窗口过期不需要任何人去清库，
// 靠时间戳自然失效。
//
// 为什么不塞进 chat_state：setChatState 是整行覆盖，会和 chat-sync 的水位
// 读写互相清空。接管状态单独一张表，互不干扰。
//
// 纯函数（时间由调用方注入），方便注入假时钟测试。

/** 卖家最后一次发言之后，AI 沉默多久。 */
export const MANUAL_WINDOW_MS = 30 * 60 * 1000

/**
 * 根据（卖家是否刚说过话 / 窗口截止时间 / 是否被手动恢复）算出一行 chat_control。
 *
 * @param {object} args
 * @param {number} args.now
 * @param {{ mode?: string, manual_until?: number } | null} args.current 当前行（可为空）
 * @param {boolean} [args.ownerSpoke] 卖家刚在闲鱼里说过话
 * @param {boolean} [args.released] 卖家在面板上点了「AI 回来」
 * @param {number} [args.windowMs]
 * @returns {{ mode: 'auto'|'manual', manualUntil: number, manualAt: number, manualReason: string, released: boolean }}
 */
export function nextControl({ now, current = null, ownerSpoke = false, released = false, windowMs = MANUAL_WINDOW_MS } = {}) {
  const at = Number(now) || Date.now()

  if (released) {
    return { mode: 'auto', manualUntil: 0, manualAt: 0, manualReason: '', released: true }
  }

  if (ownerSpoke) {
    return {
      mode: 'manual',
      manualUntil: at + Number(windowMs ?? MANUAL_WINDOW_MS),
      manualAt: at,
      manualReason: '卖家在闲鱼发过消息',
      released: false,
    }
  }

  // 卖家没说话：窗口没过就保持；过了就回到 auto（不需要写库）。
  const until = Number(current?.manual_until || 0)
  if (until && until > at) {
    return {
      mode: 'manual',
      manualUntil: until,
      manualAt: Number(current?.manual_at || 0),
      manualReason: String(current?.manual_reason || ''),
      released: false,
    }
  }
  return { mode: 'auto', manualUntil: 0, manualAt: 0, manualReason: '', released: false }
}

/**
 * 读「窗口截止时间」。
 *
 * 两种调用方都要兼容：数据库里定的列名是 manual_until，
 * 而 nextControl() 直接产出的对象是 manualUntil。上游谁漏了转换都会让窗口失效，
 * 所以这里两个键都认 —— 这是接管的最后一道闸，不能因为字段名对不上就放行。
 */
function untilOf(control) {
  if (!control) return 0
  const raw = control.manual_until ?? control.manualUntil
  return Number(raw) || 0
}

/**
 * 这条买家消息现在应该由谁回。
 *
 * @param {{ mode?: string, manual_until?: number, manualUntil?: number } | null} control
 * @param {number} now
 * @returns {{ blocked: boolean, reason: string }}
 */
export function manualGate(control, now) {
  if (!control || String(control.mode || '') !== 'manual') return { blocked: false, reason: '' }
  const until = untilOf(control)
  if (!until || until <= Number(now)) return { blocked: false, reason: '' }
  return { blocked: true, reason: 'manual' }
}

/** 会话标题上要不要挂「人工」。 */
export function manualSuffix(control, now) {
  return manualGate(control, now).blocked ? ' · 人工' : ''
}
