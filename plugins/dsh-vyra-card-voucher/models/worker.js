// 复用闲鱼客服插件的 vendor/worker.py（不复制）。
//
// 与 dsh-vyra-fishshop 同款做法：登录态、发布、改价、下架、发消息、确认发货全借它的
// worker，本插件不碰闲鱼登录逻辑。
// shortcut: 依赖同仓库 vyra-xianyu-delivery 已安装/存在；找不到时本插件的闲鱼侧调用会报错。
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
// plugins/dsh-vyra-card-voucher/models -> plugins/vyra-xianyu-delivery/vendor/worker.py
export const WORKER_PATH = join(here, '..', '..', 'vyra-xianyu-delivery', 'vendor', 'worker.py')
export const WORKER_ARGV_PREFIX = ['run', '--with', 'goofish-cli', '--with', 'portalocker', 'python', WORKER_PATH]

export function workerAvailable() {
  return existsSync(WORKER_PATH)
}

function execFileP(command, argv, opts) {
  return new Promise((resolve, reject) => {
    execFile(command, argv, opts, (err, stdout) => {
      if (err) { err.stdout = stdout; reject(err); return }
      resolve({ stdout: String(stdout) })
    })
  })
}

export function workerError(op, json) {
    const rawMsg = String(json?.error || `worker ${op} failed`)
    const err = new Error(rawMsg)
    err.type = json?.type || ''
    err.code = json?.code || ''
    if (json?.retryAfter != null) err.retryAfter = Number(json.retryAfter) || 0
    if (Array.isArray(json?.links)) err.links = json.links
    if (/FAIL_BIZ_NEED_PUBLISH_AUTH/.test(rawMsg)) {
      err.code = 'publish_auth_required'
      err.message = '闲鱼要求先完成当前类目的「发布认证」：这不是登录过期，重新扫码也不能跳过类目认证。请用当前发布的闲鱼账号打开闲鱼 App，按提示完成该类目/卖家认证后再发布'
        + (err.links && err.links.length ? `。相关链接：${err.links.join(' | ')}` : '。')
    } else if (/RateLimited|限流：bucket=/.test(rawMsg)) {
      err.code = err.code || 'rate_limited'
      if (!err.retryAfter) {
        const m = /再等\s*([\d.]+)\s*s/i.exec(rawMsg)
        if (m) err.retryAfter = Number(m[1]) || 0
      }
    }
    return err
  }

export function createWorkerCli({ command = 'uv', prefix, cwd, timeout = 120000 } = {}) {
  const argvPrefix = prefix || WORKER_ARGV_PREFIX

  async function run(op, args = {}) {
    if (!workerAvailable()) {
      throw new Error(`找不到 worker：${WORKER_PATH}。请先安装并启用 dsh-vyra-xianyu-delivery 插件。`)
    }
    const argv = [...argvPrefix, op, JSON.stringify(args ?? {})]
    const { stdout } = await execFileP(command, argv, {
      cwd,
      timeout,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, NO_COLOR: '1', PYTHONIOENCODING: 'utf-8', GOOFISH_NO_CHROME_BOOTSTRAP: '1' },
    })
    const text = String(stdout).trim()
    if (!text) throw new Error(`worker 无输出：${op}`)
    const line = text.split(/\r?\n/).filter(Boolean).pop()
    let json
    try { json = JSON.parse(line) } catch { throw new Error(`worker 输出无法解析：${op}`) }
    if (!json.ok) throw workerError(op, json)
    return json.data
  }

  return {
    run,
    status: () => run('status', {}),
    soldList: (pageNumber = 1, queryCode = 'NOT_SHIP') => run('sold-list', { pageNumber, queryCode }),
    confirm: (orderId, tradeText = '') => run('confirm', { orderId, tradeText }),
    send: ({ cid = '0', toid, itemId = '', text }) => run('send', { cid, toid, itemId, text }),
    history: (cid, limit = 10) => run('history', { cid, limit }),
    items: (limit = 50) => run('items', { limit }),
    orderDetail: (orderId) => run('order-detail', { orderId }),
    itemDetail: (itemId) => run('item-detail', { itemId }),
    publishItem: ({ title, desc, images, price, originalPrice, delivery, postPrice, locationJson, specs, skuRows, quantity }) =>
      run('publish', { title, desc, images, price, originalPrice, delivery, postPrice, locationJson, specs, skuRows, quantity }),
    saveXianyuDraft: ({ title, desc, images, price, originalPrice, delivery, postPrice, locationJson, specs, skuRows, quantity, draftId }) =>
      run('draft-publish', { title, desc, images, price, originalPrice, delivery, postPrice, locationJson, specs, skuRows, quantity, draftId: draftId || '' }),
    itemUpdate: (itemId, patch = {}) => run('item-update', { itemId: String(itemId || ''), patch }),
    itemEditDetail: (itemId) => run('item-edit-detail', { itemId: String(itemId || '') }),
    itemOnline: (itemId) => run('item-online', { itemId: String(itemId || '') }),
    itemOffline: (itemId) => run('item-offline', { itemId: String(itemId || '') }),
    itemDelete: (itemId) => run('item-delete', { itemId: String(itemId || '') }),
    itemPolish: (itemId) => run('item-polish', { itemId: String(itemId || '') }),
    mediaUpload: (path) => run('media-upload', { path: String(path || '') }),
    categoryRecommend: (title, imagesJson = '[]') => run('category-recommend', { title, imagesJson }),
    accountMode: () => run('account-mode', {}),
  }
}
