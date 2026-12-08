/**
 * 检查**每个 profile 里装的那份**是否与本仓库源码一致。
 *
 * ## 为什么需要这个脚本
 *
 * 2026-12-07 踩到的真问题：改了 `lib/client/*`、重建了 `client.js`、跑了全部门禁、
 * 浏览器里却"什么都没变"。原因是**桌面版 GUI 加载的是 `~/.dsh/profiles/desktop`**，
 * 而我一直在验证 `~/.dsh/profiles/web` —— 前者是一份**旧拷贝**（457KB，没有 overlay /
 * plan / archive），后者是源码的符号链接。
 *
 * `check-installable.mjs` 只检查"这个包能不能被安装和加载"，它**不看 profile**。
 * 于是"包是好的"与"用户看到的是旧的"可以同时成立，而且没有任何东西会提醒你。
 *
 * ## 判据
 *
 * 对每个 profile 里存在的 `dsh-vyra-agent-team`：
 *
 * | 形态 | 判据 |
 * |---|---|
 * | 符号链接 / junction | 指回源码 → OK；指向别处 → 报"目标不对" |
 * | 真实目录拷贝 | 逐字节比 `client.js` 与 `index.js` → 不一致就报"这份是旧的" |
 *
 * 只读：不修任何东西，只报告。
 *
 * 用法：
 *   node scripts/check-profiles.mjs          # 报告
 *   node scripts/check-profiles.mjs --strict # 有任何 profile 过期就 exit 1
 */
import { readdir, readFile, lstat, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
const PLUGIN = 'dsh-vyra-agent-team'
/** 源码目录：默认是本脚本所在的那个包；`--source <path>` 可以指别处（用例要能造场景）。 */
const sourceArg = process.argv.indexOf('--source')
const SOURCE = resolve(sourceArg >= 0 && process.argv[sourceArg + 1] !== undefined ? process.argv[sourceArg + 1] : HERE)
const PROFILES = join(process.env.USERPROFILE || homedir(), '.dsh', 'profiles')
/** 只比这几个文件：它们是"用户能看见的东西"的唯一来源。 */
const COMPARED = ['client.js', 'index.js', 'package.json', 'cordis.patch.yml']

const strict = process.argv.includes('--strict')

/** 读一个文件，不存在就是 null。 */
async function maybe(path) {
  try {
    return await readFile(path)
  } catch {
    return null
  }
}

const sourceFiles = new Map()
for (const name of COMPARED) sourceFiles.set(name, await maybe(join(SOURCE, name)))

let profiles = []
try {
  profiles = (await readdir(PROFILES, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
} catch {
  console.log(`没有 ${PROFILES}：这台机器还没装过 profile，跳过`)
  process.exit(0)
}

let stale = 0
let checked = 0
for (const profile of profiles.sort()) {
  const target = join(PROFILES, profile, 'node_modules', PLUGIN)
  const info = await lstat(target).catch(() => null)
  if (info === null) continue
  checked += 1

  // ① 链接（符号链接或 Windows junction）：看它指向哪儿。
  if (info.isSymbolicLink() || (typeof info.isSymbolicLink === 'function' && info.isSymbolicLink())) {
    let real = null
    try {
      real = await realpath(target)
    } catch {
      real = null
    }
    if (real === null) {
      console.log(`✖ ${profile.padEnd(10)} 链接指不到任何地方（断链）`)
      stale += 1
      continue
    }
    if (resolve(real) === SOURCE) {
      console.log(`✔ ${profile.padEnd(10)} 链接到源码（永远最新）`)
    } else {
      console.log(`✖ ${profile.padEnd(10)} 链接到别处：${real}`)
      stale += 1
    }
    continue
  }

  // ② 真实目录：这是最容易出问题的一种 —— 它看起来"装了"，但内容是旧的。
  const drifted = []
  for (const name of COMPARED) {
    const local = await maybe(join(target, name))
    const source = sourceFiles.get(name)
    if (local === null || source === null) continue
    if (!local.equals(source)) drifted.push(name)
  }
  if (drifted.length === 0) {
    console.log(`✔ ${profile.padEnd(10)} 目录拷贝，与源码一致`)
  } else {
    console.log(`✖ ${profile.padEnd(10)} 目录拷贝**已过期**：${drifted.join(', ')} 与源码不同`)
    console.log(`             ${' '.repeat(10)} 这个 profile 里的 ${PLUGIN} 是一份静态拷贝，源码改了它不会变。`)
    console.log(`             ${' '.repeat(10)} 换成链接：移走该目录，再执行`)
    console.log(`             ${' '.repeat(10)}   cmd /c mklink /J "${target}" "${SOURCE}"`)
    stale += 1
  }
}

if (checked === 0) {
  console.log(`没有任何 profile 装过 ${PLUGIN}（改完源码需要先装一次才会出现在界面上）`)
  process.exit(0)
}

console.log('')
if (stale === 0) {
  console.log(`全部 ${checked} 个 profile 都是最新的：改源码 + 重建 client.js 后刷新页面即可生效`)
  process.exit(0)
}
console.log(`${checked} 个 profile 里有 ${stale} 个**不是最新的**：用户可能正打开着其中之一`)
if (strict) process.exit(1)
