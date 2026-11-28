// `~/.dsh/wechat-local/live-ui.json` 里**属于插件控制**的那几个键：侧栏开关、系统通知开关。
//
// ## 为什么单独一个模块
//
// 同一个文件还有「上次看的是哪一页」（`page`），那一半在 `lib/live/rpc.js` 的
// `ui.get` / `ui.set` 里。两边**写的是同一份文件**，所以写入规则必须只有一份：
//   - 读：**任何**读不出来的情况都回到默认（文件不存在、JSON 坏了、键不是布尔）。一个状态文件
//     读不出来，不该让设置页卡在「读取中」，也不该让面板打不开。
//   - 写：先读、改这一次要改的键、**其余键原样带回去**，再临时文件 + 改名落盘。中途失败不会
//     留下半截 JSON，也不会把 `page` 冲掉。
//
// ## 为什么不直接复用 `rpc.js` 的两个私函数
//
// `rpc.js` 的 `readUiPage` / `writeUiPage` 只认 `page` 一个键，而且写的时候**整份覆盖**成
// `{ page }`。设置页在另一条通道（`/api/wechat-local/rpc`，见 `src/settings/rpc.js`）上，
// 两边各自写会互相冲掉对方。所以这里给出「合并写」，`rpc.js` 保持只写自己那个键——它只把
// 它接管的那一个键合并进去（`{ ...parsed, page }`），两边的语义因此对齐。
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { liveUiFile } from './paths.js'

/** 两个开关的键，顺序就是设置页上的显示顺序。 */
export const LIVE_SWITCHES = Object.freeze(['sidebar', 'notify'])

/** 缺省页由 `pages.js` 说了算（它才是 id 的唯一来源）；这里只借它的名字与判定。 */
import { DEFAULT_PAGE, isPageId } from './pages.js'

/**
 * 缺省值：都打开。
 *
 * 侧栏默认显示，是「装好就能用」；通知默认开，是因为它管的是监听看到的「只提醒我」——
 * 关掉它是用户的选择，不该是默认。`page` 也跟着给：读出来的永远是**完整的一份**，调用方
 * 不必再自己补缺省页（缺省页是谁由 `pages.js` 的 `DEFAULT_PAGE` 决定）。
 */
export const DEFAULT_LIVE_UI = Object.freeze({ sidebar: true, notify: true, page: DEFAULT_PAGE })

/** 只留布尔；不是布尔的键当作「没设过」，由缺省值补上。 */
function pickSwitches(raw) {
  const out = {}
  for (const key of LIVE_SWITCHES) {
    out[key] = raw && typeof raw[key] === 'boolean' ? raw[key] : DEFAULT_LIVE_UI[key]
  }
  return out
}

/** 读整份文件（读不出来给 `{}`，不抛）。 */
function readRaw() {
  let parsed
  try {
    parsed = JSON.parse(readFileSync(liveUiFile(), 'utf8'))
  } catch {
    return {}
  }
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
}

/**
 * 读两个开关，并**带上文件里其它键**（`page` 等）原样返回。
 *
 * 调用方拿到的一定是**完整的一份**：`sidebar` / `notify` 永远是布尔，`page` 也一定有值
 * （文件里没有、或坏到读不出来时回到缺省页）。「读不出来就别猜一半」——这是这个模块唯一的
 * 承诺，所以不把补缺省的责任留给调用方。
 */
export function readLiveUi() {
  const raw = readRaw()
  const switches = pickSwitches(raw)
  const page = isPageId(raw.page) ? raw.page : DEFAULT_PAGE
  // 其它不认识的键原样带着（这一份文件不归我们独占，见文件头）。
  return { ...raw, ...switches, page }
}

/**
 * 写两个开关（只写给了的那几个），其余键原样保留。
 *
 * @param {{ sidebar?: boolean, notify?: boolean }} patch
 * @returns {object} 写完之后磁盘上的那一份（连同 `page` 等其它键）
 */
export function writeLiveUi(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new TypeError('writeLiveUi 要一个对象：{ sidebar?, notify? }')
  }
  for (const [key, value] of Object.entries(patch)) {
    if (!LIVE_SWITCHES.includes(key)) continue
    // 只认真布尔：`'no'` / `0` 这类值写进去，下一次读会当作「没设过」而被默认值覆盖——
    // 用户会看到开关自己弹回来。与其那样，不如在这里当场拒掉。
    if (typeof value !== 'boolean') {
      throw new TypeError(`${key} 只能是布尔（true / false）：收到 ${JSON.stringify(value)}`)
    }
  }
  const next = readLiveUi()
  for (const key of LIVE_SWITCHES) {
    if (key in patch) next[key] = patch[key]
  }
  const file = liveUiFile()
  mkdirSync(dirname(file), { recursive: true })
  // 先写临时文件再改名：与 `rpc.js` / `cache.js` 同一套做法，中途失败不留半截 JSON。
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  try {
    renameSync(tmp, file)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
  return next
}
