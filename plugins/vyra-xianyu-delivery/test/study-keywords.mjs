// 研究闲鱼真实搜索词：这几个词各有多少货、价格带、想要数
import { createCli } from '../lib/cli.js'

const cli = createCli({ command: 'uv', prefix: ['run', '--with', 'goofish-cli', '--with', 'portalocker', 'python', 'vendor/worker.py'] })

const KEYWORDS = process.argv.slice(2)

for (const kw of KEYWORDS) {
  try {
    const r = await cli.search(kw, 30)
    const list = r.items || r || []
    const prices = list.map((x) => Number(x.price)).filter((n) => n > 0)
    prices.sort((a, b) => a - b)
    const med = prices.length ? prices[Math.floor(prices.length / 2)] : 0
    const wants = list.map((x) => Number(x.wantCnt) || 0)
    console.log(`\n【${kw}】 命中 ${list.length} 条 · 价格中位 ¥${med} · 想要合计 ${wants.reduce((a, b) => a + b, 0)}`)
    list.slice(0, 5).forEach((x) => console.log('   ¥' + x.price, '| 想要', x.wantCnt || 0, '|', String(x.title || '').slice(0, 40)))
  } catch (e) {
    console.log(`\n【${kw}】 失败: ${String(e.message).slice(0, 100)}`)
  }
}
