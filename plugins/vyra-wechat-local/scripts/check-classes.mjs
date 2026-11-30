// 核对：样式表里「外观层」引用的类名，JS 里到底有没有真的用到。
//
// 为什么值得跑：写外观时很容易凭印象写类名（`.wl-stat-card` 之类），JS 里根本没这个
// 类名的话，那条规则就是一条**死规则**——看着改了，实际什么都没发生。用户说的
// 「感觉很多样式都没有生效」有一部分就是这种。
//
// 跑法：node scripts/check-classes.mjs
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.name.endsWith('.js')) out.push(full)
  }
  return out
}

/** JS 里实际出现过的 `wl-*` 类名。 */
export function usedClasses(dir = 'src/live') {
  const used = new Set()
  for (const file of walk(dir)) {
    const code = readFileSync(file, 'utf8')
    // 单引号 / 双引号
    for (const match of code.matchAll(/className:\s*(?:'([^']+)'|"([^"]+)")/g)) {
      const value = match[1] ?? match[2] ?? ''
      value.split(/\s+/).forEach((cls) => {
        if (cls.startsWith('wl-')) used.add(cls)
      })
    }
    // 模板字符串：抓前面那段静态部分，以及 `${...}` 之后可能接的静态部分
    for (const match of code.matchAll(/className:\s*`([^`]+)`/g)) {
      for (const piece of match[1].matchAll(/(^|[}\s])(wl-[a-z0-9-]+)/g)) {
        used.add(piece[2])
      }
    }
  }
  return used
}

/**
 * 样式表里**只可能由外观层引入**的那些选择器里的类名。
 *
 * 不去扫整份 CSS（那里面有些是 :hover / [data-*] 状态类，JS 里本来就不出现），
 * 而是列一份「这些必须真有对应元素」的清单——漏了说明规则落在空气里。
 */
const MUST_EXIST = [
  'wl-content', 'wl-res-toolbar', 'wl-res-selection', 'wl-res-empty', 'wl-res-tile',
  'wl-res-action', 'wl-chip', 'wl-analytics-stat', 'wl-analytics-stat-value',
  'wl-analytics-block', 'wl-analytics-block-title', 'wl-report-block', 'wl-report-block-title',
  'wl-foot-block', 'wl-foot-block-title', 'wl-xp-pick', 'wl-xp-list', 'wl-xp-table',
  'wl-empty', 'wl-button', 'wl-button-primary', 'wl-row', 'wl-person',
  'wl-composer-input', 'wl-search-input', 'wl-search-box', 'wl-avatar', 'wl-msg-bubble',
  'wl-bar', 'wl-nav-item',
]

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  const used = usedClasses()
  const missing = MUST_EXIST.filter((cls) => !used.has(cls))
  console.log('JS 里实际用到的 wl- 类名:', used.size)
  if (missing.length > 0) {
    console.log('死规则（样式写了、JS 没用）:', missing.join(', '))
    process.exitCode = 1
  } else {
    console.log('死规则：无（外观层引用的类名全部存在）')
  }
}
