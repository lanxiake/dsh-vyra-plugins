/**
 * 前端 ↔ 后端契约测试（`lib/client.js` 的 descriptors vs `lib/remote.js` 的实现）。
 *
 * ## 为什么这个插件的前端测试长这样
 *
 * `lib/client.js` 是宿主 `window.__ModuleLoader__.load({id, factory})` 加载的
 * **CJS bundle**（190 万字符，banner/footer 都是包裹形态，没有 ESM export），
 * 所以不能 `import` 它来跑组件。真正能测、也真正会错的是它对外发布的那份
 * **descriptors 契约**：
 *
 *   `EXPERT_SOURCES_DESCRIPTORS` —— 每个 Remote 方法的 id、参数名、参数校验器，
 *   由 client 导出、host 侧 `lib/remote.js` 按同一份契约实现。
 *
 * 这条缝最容易出的问题是**两边漂移**：前端加了一个方法/参数，后端没跟上（点了没反应），
 * 或者后端改名了前端还按老名字调（报 method not found）。这种错误单元测试别的角度
 * 都抓不到，只能对着两份源码核。
 *
 * 注意：这里不做"解析 TS/JS 语法树"那种重活 —— 两份都是打包产物，用正则取方法名
 * 足够稳，而且失败信息能直接指到方法名。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const CLIENT_SRC = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
const REMOTE_SRC = readFileSync(new URL('../lib/remote.js', import.meta.url), 'utf8')

/** client 在 `EXPERT_SOURCES_DESCRIPTORS` 里声明的方法名（去重、保序）。 */
const clientMethods = [...new Set([...CLIENT_SRC.matchAll(/sourceMethod\("(\w+)"/gu)].map((m) => m[1]))]

/** `lib/remote.js` 里 `async xxx(` 形态的实现方法名。 */
const remoteMethods = [...new Set([...REMOTE_SRC.matchAll(/async (\w+)\(/gu)].map((m) => m[1]))]

test('★ 前端声明的每个 Remote 方法，后端都实现了（否则点了没反应）', () => {
  assert.ok(clientMethods.length >= 10, `client 应当声明若干方法（实际 ${clientMethods.length}）`)
  const missing = clientMethods.filter((name) => !remoteMethods.includes(name))
  assert.deepEqual(missing, [],
    `这些方法前端在调、后端没有实现：${missing.join(', ')}`)
})

test('★ 后端实现的每个 Remote 方法，前端都声明了（否则用户点不到）', () => {
  const orphan = remoteMethods.filter((name) => !clientMethods.includes(name))
  assert.deepEqual(orphan, [],
    `这些方法后端实现了但前端没暴露：${orphan.join(', ')}`)
})

test('方法集非空且两边数量一致（防止正则失效后"两边都空"假通过）', () => {
  assert.equal(clientMethods.length, remoteMethods.length,
    `client ${clientMethods.length} 个 vs remote ${remoteMethods.length} 个`)
  assert.ok(remoteMethods.length >= 10)
})

test('descriptor id 的前缀是 <pluginId>#expertSources 形状', () => {
  /**
   * host 侧按 `#expertSources` 这段路由到本服务。前缀（包名）写错不会立刻报错，
   * 而是变成"方法找不到"—— 所以把形状钉住。
   *
   * 真正的 descriptor id 是 `package + '#' + namespace + '/' + method` 拼出来的
   * （见 `TYPERT_REMOTE = { package: PLUGIN_ID, descriptors }`），所以源码里能搜到
   * 的是 `#expertSources` 这一段，而不是完整的 `#expertSources/<method>` 字符串。
   */
  assert.ok(CLIENT_SRC.includes('#expertSources'), '★ 缺少 #expertSources 路由段，宿主找不到这个服务')
  assert.match(CLIENT_SRC, /TYPERT_REMOTE\s*=\s*\{\s*package:\s*PLUGIN_ID/u,
    'descriptor id 由 package + descriptors 拼出，形态变了要跟着改')
})

test('乐观锁：写方法都带 expectedRevision（除非它整份覆盖提交）', () => {
  /**
   * 绝大多数写操作走 `expectedRevision` 乐观锁（防两个窗口同时改来源配置）。
   *
   * 例外是**整份覆盖型**的写入：`saveExpertProfiles` 提交的是一整份
   * `ExpertProfilesDoc`，语义就是"这就是新的全部内容"，没有"基于哪一版改"的概念。
   * 把它也要求 revision 反而是错的 —— 所以它单独列出，并要求它确实用整份 doc 提交。
   */
  const READ_ONLY = new Set(['getSources', 'getCustom', 'getExpertContent', 'getExpertProfiles'])
  const WHOLE_DOC_WRITE = new Set(['saveExpertProfiles'])
  const writes = clientMethods.filter((name) => !READ_ONLY.has(name) && !WHOLE_DOC_WRITE.has(name))
  assert.ok(writes.length > 0)

  const blockOf = (name, size = 1200) => {
    const at = CLIENT_SRC.indexOf(`sourceMethod("${name}"`)
    assert.ok(at > 0, `找不到 ${name} 的 descriptor`)
    const rest = CLIENT_SRC.slice(at + 10)
    const nextAt = rest.indexOf('sourceMethod("')
    return nextAt === -1 ? rest.slice(0, size) : rest.slice(0, Math.min(nextAt, size))
  }

  for (const name of writes) {
    assert.match(blockOf(name), /expectedRevision/u,
      `★ 写方法 ${name} 缺少 expectedRevision —— 这条路就成了无锁写`)
  }

  // 整份覆盖型：确认它真的是整份 doc 提交（而不是漏了 revision）
  for (const name of WHOLE_DOC_WRITE) {
    if (!clientMethods.includes(name)) continue
    assert.match(blockOf(name, 600), /ExpertProfilesDoc/u,
      `${name} 既然是整份覆盖写，参数就该是一整份 doc`)
  }
})

test('channel 取值域由 vEnum(DOWNLOAD_CHANNELS) 校验（github / cdn）', () => {
  // client 用 `channelParameter = vEnum(DOWNLOAD_CHANNELS)` 校验；host 按同一组值分派镜像。
  assert.match(CLIENT_SRC, /channelParameter\s*=\s*vEnum\(DOWNLOAD_CHANNELS\)/u,
    'channel 参数应当由 DOWNLOAD_CHANNELS 枚举校验')
  // 枚举里必须真有这两个下载通道
  assert.match(CLIENT_SRC, /DOWNLOAD_CHANNELS\s*=\s*\[[^\]]*github[^\]]*\]/u, 'DOWNLOAD_CHANNELS 应含 github')
  assert.match(CLIENT_SRC, /DOWNLOAD_CHANNELS\s*=\s*\[[^\]]*cdn[^\]]*\]/u, 'DOWNLOAD_CHANNELS 应含 cdn')
})

test('namespace / service 都是 expertSources（前后端必须同一个）', () => {
  // 服务挂载名。写错就等于前端去问一个不存在的服务。
  assert.match(CLIENT_SRC, /expertSources/u, 'client 里应当出现 expertSources')
  assert.match(REMOTE_SRC, /expertSources/u, 'remote 里应当出现 expertSources')
})

test('只读方法不带 expectedRevision（不要给对方一个用不上的必填参数）', () => {
  for (const name of ['getSources', 'getExpertProfiles']) {
    const at = CLIENT_SRC.indexOf(`sourceMethod("${name}"`)
    if (at < 0) continue // 某版本没有这个方法不算失败
    const rest = CLIENT_SRC.slice(at + 10)
    const nextAt = rest.indexOf('sourceMethod("')
    const block = nextAt === -1 ? rest.slice(0, 800) : rest.slice(0, Math.min(nextAt, 800))
    assert.doesNotMatch(block, /expectedRevision/u, `只读方法 ${name} 不该要求 expectedRevision`)
  }
})

test('bundle 形态：仍是 __ModuleLoader__ 的 CJS 包装（宿主按这个 load）', () => {
  assert.match(CLIENT_SRC, /__ModuleLoader__/u, '★ 换掉这个包装宿主就加载不了')
  assert.match(CLIENT_SRC, /factory/u)
  // 入口必须导出 inject 与 apply，否则宿主挂不上
  assert.match(CLIENT_SRC, /exports\.inject\s*=/u, '★ client 必须导出 inject')
  assert.match(CLIENT_SRC, /exports\.apply\s*=/u, '★ client 必须导出 apply')
})

test('不残留调试痕迹（console.log 会刷进用户控制台）', () => {
  // 允许 console.warn / console.error（真出错时该说），但不允许无条件的 log。
  const logs = [...CLIENT_SRC.matchAll(/console\.log\(/gu)].length
  assert.equal(logs, 0, `client bundle 里有 ${logs} 处 console.log，应当清掉`)
})
