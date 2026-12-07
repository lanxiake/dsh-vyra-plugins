/**
 * Wire `PageIntro` into every page.
 *
 * One-off codemod, kept in the tree because it documents exactly what each page
 * claims to be for — the copy here is product copy, not scaffolding.
 */
import { readFileSync, writeFileSync } from 'node:fs'

const INTRO = {
  discover: {
    purpose: '把看到的爆款和线索记下来。同一条链接只存一次，拆过的会被标记。',
    next: ['去拆解', 'teardown'],
  },
  teardown: {
    purpose: '五层填满才算拆完：人群、钩子、结构、动作、分发。没填满的拆解不能拿来拆选题。',
    next: ['去选题池', 'ideas'],
  },
  assets: {
    purpose: '受众、角度、钩子、系列 —— 这些是可复用的零件，选题时从这里取，不用每次重想。',
    next: ['去选题', 'ideas'],
  },
  drafts: {
    purpose: '一条内容从灵感到已发的工单。状态只能一步步往前走，跳到 待发 前必须有钩子。',
    next: ['去排期', 'calendar'],
  },
  review: {
    purpose: '录首小时和 24 小时两轮数据，看完播和点击偏离基线多少，再把结论写回画像或选题。',
    next: ['回今日', 'today'],
  },
  account: {
    purpose: '定位句三格是全系统的源头：谁、他卡在哪、你帮他解决哪一步。写不实，后面全部会空转。',
    next: ['去资产库', 'assets'],
  },
  trash: {
    purpose: '删掉的东西都在这。恢复用的是回收站自己的条目，原记录 id 早就不可用了。',
    next: ['回今日', 'today'],
  },
}

for (const [page, spec] of Object.entries(INTRO)) {
  const path = `client/pages/${page}.js`
  let source = readFileSync(path, 'utf8')

  if (!source.includes('PageIntro')) {
    // Add the import next to the existing kit import, keeping it alphabetical.
    source = source.replace(
      /import \{([^}]*)\} from '\.\.\/ui\/kit\.js'/,
      (whole, names) => {
        const list = names.split(',').map((name) => name.trim()).filter(Boolean)
        if (!list.includes('PageIntro')) list.push('PageIntro')
        list.sort((a, b) => a.localeCompare(b))
        return `import { ${list.join(', ')} } from '../ui/kit.js'`
      },
    )
  }

  if (!source.includes('<PageIntro>') && !source.includes('h(PageIntro')) {
    const anchor = "return h('div', { className: 'ms-page' },"
    const intro = [
      anchor,
      '    h(PageIntro, {',
      `      purpose: '${spec.purpose}',`,
      `      next: { label: '${spec.next[0]}', onClick: () => go?.('${spec.next[1]}') },`,
      '    }),',
    ].join('\n')
    const at = source.indexOf(anchor)
    if (at === -1) {
      console.log(`skip ${page}: no anchor`)
      continue
    }
    source = source.slice(0, at) + intro + source.slice(at + anchor.length)
  }

  writeFileSync(path, source, 'utf8')
  console.log(`wired ${page}`)
}
