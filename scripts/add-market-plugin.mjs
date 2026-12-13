/**
 * 把 `dsh-vyra-media-studio` 作为**新条目**收进市场清单。
 *
 * ## 为什么需要单独一个脚本
 *
 * 它不是"给已有条目加一个版本"，而是**新插件收录**：这个目录曾经也叫
 * `vyra-media-studio`，但那个包在 0.4.0 改名为 `dsh-vyra-file-manager`（manifest 里有注释
 * 记录），所以现在这个 0.1.0 是**另一个插件**（内容决策：线索→拆解→选题→交稿→发布→归因）。
 * 索引里没有 `dsh-vyra-media-studio` 这个名字，必须新建条目。
 *
 * 新收录要人判断（它该不该出现在市场里、叫什么、归什么类），所以不塞进 `add-market-version`
 * 那个"补版本"脚本 —— 那个脚本刻意拒绝不存在的条目，就是为了让这类决定保持显式。
 *
 * 用法：node scripts/add-market-plugin.mjs --commit <40位SHA> [--apply]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const file = join(root, 'scripts', 'market-manifest.ts')

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const commitIndex = args.indexOf('--commit')
const commit = commitIndex >= 0 ? args[commitIndex + 1] : ''

if (!/^[0-9a-f]{40}$/.test(commit ?? '')) {
  console.error('用法：node scripts/add-market-plugin.mjs --commit <40位commit SHA> [--apply]')
  process.exit(2)
}

const NAME = 'dsh-vyra-media-studio'
let text = readFileSync(file, 'utf8')

if (text.includes(`name: '${NAME}',`)) {
  console.log(`= ${NAME} 已在清单里，跳过`)
  process.exit(0)
}

/**
 * 插入位置：`dsh-vyra-file-manager` 那条**之后**。
 *
 * 理由不只是"挨着放好看"：file-manager 就是 media-studio 改名后的后继，两者历史上是同一个
 * 包，放在一起能让读清单的人看见这条脉络（改名注释就在上面几行）。
 */
const anchor = "name: 'dsh-vyra-file-manager',"
const anchorAt = text.indexOf(anchor)
if (anchorAt < 0) {
  console.error('✖ 找不到 file-manager 条目，无法确定插入位置')
  process.exit(1)
}
// 从 anchor 往后找到该条目的收尾 `    },`（四个空格缩进的 `},`），在它后面插入。
const afterEntry = text.indexOf('\n    },', anchorAt)
if (afterEntry < 0) {
  console.error('✖ 找不到 file-manager 条目的收尾')
  process.exit(1)
}
const insertAt = afterEntry + '\n    },'.length

const block = `

    {
      name: '${NAME}',
      title: {
        en: 'Media Studio',
        zh: '内容工作室',
      },
      description: {
        en: 'A content-decision workbench for a creator account: lead capture, breakdown, topic selection, drafting, publishing and attribution, all sourced from one account profile. Audience, angle, hook and series accumulate as four kinds of reusable assets instead of being re-invented per post, so the next topic starts from what already worked.',
        zh: '面向创作者账号的内容决策工作台：线索→拆解→选题→交稿→发布→归因，全部以一份账号画像为源头。受众、角度、钩子、系列沉淀成四类可复用资产，而不是每篇重想一遍——下一个选题从"已经验证过的"开始。',
      },
      author: 'lanxiake',
      homepage: 'https://github.com/lanxiake/dsh-vyra-plugins#readme',
      repository: {
        url: 'https://github.com/lanxiake/dsh-vyra-plugins',
        directory: 'plugins/vyra-media-studio',
      },
      versions: {
        '0.1.0': {
          publishTimestamp: 1796688000,
          source: {
            type: 'git',
            url: 'https://github.com/lanxiake/dsh-vyra-plugins.git',
            commit: '${commit}',
            path: 'plugins/vyra-media-studio',
          },
        },
      },
      metadata: {
        category: 'productivity',
        keywords: ['media', 'content', 'topic', 'publishing', 'attribution', '内容', '选题', '创作'],
      },
    },`

const next = `${text.slice(0, insertAt)}${block}${text.slice(insertAt)}`
writeFileSync_guard(next)

function writeFileSync_guard(output) {
  console.log(`${apply ? '✔' : '·'} 新增条目 ${NAME} @ ${commit.slice(0, 8)}（插在 file-manager 之后）`)
  if (apply) {
    writeFileSync(file, output, 'utf8')
    console.log('已写入 scripts/market-manifest.ts')
  } else {
    console.log('（dry run：加 --apply 才真改）')
  }
}
