/**
 * 用户绑定的持久化。
 *
 * 为什么不写进插件目录：插件升级会覆盖。用户改的东西必须存在插件之外。
 * 这里先用 localStorage —— 即时、不需要服务端往返、好测。
 * 将来要跨设备同步，只需要换掉 `backend` 的实现，调用方一行不用改。
 *
 * 存储格式刻意**扁平**：
 *   { "bookshelf": { "capability": "sessions.list", "approach": "walk-greet" }, ... }
 * 不存锚点坐标——坐标跟着背景图走，不属于用户配置。
 *
 * 版本号放在 key 里（`:v1`）。将来结构变了就换 key，旧数据自然失效，
 * 不需要写迁移逻辑——用户最多丢一次配置，不会读到不兼容的数据。
 */

export const STORAGE_KEY = 'dsh-whale-room:bindings:v1'

/**
 * 拿一个可用的 localStorage。
 *
 * 隐私模式、被策略禁用、SSR 环境里访问 localStorage 会抛错。
 * 这里降级成内存实现——配置在当次会话有效，刷新后丢失。
 * **丢失配置比整个房间打不开好得多。**
 */
export function safeLocalStorage() {
  try {
    const probe = '__dsh_whale_room_probe__'
    window.localStorage.setItem(probe, '1')
    window.localStorage.removeItem(probe)
    return window.localStorage
  } catch {
    return memoryStorage()
  }
}

function memoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: (k) => { map.delete(k) },
  }
}

/**
 * @param backend  { getItem, setItem, removeItem }
 * @param warn     警告回调（测试用）
 */
export function createBindingStorage(backend = safeLocalStorage(), warn = () => {}) {
  return {
    /**
     * 读取用户绑定。
     *
     * **任何异常都返回空对象**，绝不抛错——配置坏了不该让房间打不开。
     * 单条绑定是否合法由 model.js 的 normalizeBinding 兜底（那是它的职责）。
     */
    load() {
      try {
        const raw = backend.getItem(STORAGE_KEY)
        if (!raw) return {}
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          warn('保存的绑定不是一个对象，忽略')
          return {}
        }
        return parsed
      } catch (error) {
        warn(`读取配置失败，用默认值: ${error?.message ?? error}`)
        return {}
      }
    },

    /** @returns {boolean} 是否写成功。失败时界面要提示，不能假装存好了。 */
    save(bindings) {
      try {
        backend.setItem(STORAGE_KEY, JSON.stringify(bindings ?? {}))
        return true
      } catch (error) {
        warn(`保存配置失败: ${error?.message ?? error}`)
        return false
      }
    },

    clear() {
      try {
        backend.removeItem(STORAGE_KEY)
        return true
      } catch {
        return false
      }
    },
  }
}