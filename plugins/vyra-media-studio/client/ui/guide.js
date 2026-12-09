/**
 * The guide: what this panel is for, in the order the work actually happens.
 *
 * The panel has ten pages and one visible page at a time, so a new user has no
 * way to learn the shape of the loop from a single screen. Every page carries
 * its own one-line intro, but the intro only helps once you already know which
 * page you should be on. This dialog answers "I opened the panel and I don't
 * know what to do", which is a question asked at the start.
 *
 * The copy is written the way a person would explain the loop to a colleague,
 * not the way a manual lists features: second person when giving directions,
 * short sentences for the hard rules, and no em dashes. A dash welds an
 * explanation onto a conclusion, which is exactly the texture this panel is
 * trying to avoid.
 *
 * It is deliberately static text: no fetch, no state, nothing that can fail. A
 * guide that shows an error is worse than no guide.
 *
 * @module dsh-vyra-media-studio/client/ui/guide
 */

import { createElement as h } from 'react'

import { Button, Dialog } from './kit.js'

/**
 * The eight steps of the loop, each naming the page that owns it.
 *
 * The labels match the page captions exactly (`app.js` NAV labels), so a reader
 * can go from the guide to the menu without translating vocabulary.
 */
const STEPS = [
  {
    page: 'account',
    label: '账号画像',
    tone: 'lilac',
    text: '先写定位句三格：谁、他卡在哪、你帮他解决哪一步。这三格写虚了，后面的选题和钩子全是空的。',
  },
  {
    page: 'discover',
    label: '发现',
    tone: 'mint',
    text: '刷到的爆款、看着像线索的，都记在这儿。加一个订阅源，以后它自己去看有没有新的，同一个地址只入库一次。',
  },
  {
    page: 'teardown',
    label: '拆解',
    tone: 'sky',
    text: '五层填满才算拆完：人群、钩子、结构、动作、分发。缺一层就不能拿它生选题，页面会说缺哪几层。',
  },
  {
    page: 'research',
    label: '研究',
    tone: 'lilac',
    text: '上半页是数据自己算出来的：哪种钩子点得动、开头该留多大的口子。下半页记你还没答完的问题，查到什么记一条，带上原话。',
  },
  {
    page: 'ideas',
    label: '选题',
    tone: 'sand',
    text: '每条选题都要能追回受众、角度和来源。写「职场人」「效率低」这种换谁都能套的，会被退回来。',
  },
  {
    page: 'drafts',
    label: '工单',
    tone: 'blush',
    text: '一条内容从灵感到发出去，就是一张工单。大纲会照着你拆过的结构铺好，一节一节填，别从空白页开始。',
  },
  {
    page: 'packages',
    label: '发布包',
    tone: 'mint',
    text: '按平台打一个包：标题、正文、标签、排期。发布前检查不过就不让标成可以发。到日子复制出去，粘到平台上。',
  },
  {
    page: 'review',
    label: '复盘',
    tone: 'lilac',
    text: '录两轮数：首小时和 24 小时。看完读和点击比平时差多少，再把结论写回画像或选题。',
  },
]

/**
 * The rules the host actually enforces.
 *
 * These are not advice. Each one is a gate in the host half, and the second
 * column says what breaks when you skip it — which is more useful than
 * restating the rule in longer words.
 */
const RULES = [
  ['三格缺一不可', '少一项，账号就建不起来。'],
  ['支柱必须挂受众', '不挂受众，它会退化成栏目名。'],
  ['没有钩子不能派工', '没钩子的内容，没人有理由点开。'],
  ['状态只能逐级推进', '直接跳到「已发」，等于没写就发。'],
  ['工单必须由选题派生', '凭空建工单，每篇都说不清为什么存在。'],
  ['画像事实只能手写或采纳', '它不会自己往画像里塞结论，画像才可信。'],
  ['发布前检查不过就不能标成可发', '合规话术和超长标题，平台会退回。'],
  ['它不会替你发布', '这个插件没有平台登录。要发，人复制粘贴。'],
]

/**
 * @param {{ onClose: () => void, go?: (page: string) => void }} props
 */
export function GuideDialog({ onClose, go }) {
  const jump = (page) => {
    onClose?.()
    go?.(page)
  }

  return h(Dialog, {
    title: '使用指引',
    subtitle: '它决定写什么，不负责写。生成、封面、分镜在「自媒体工作台」。这里管两件事：动手之前把话讲清楚，发布之后把学到的留下来。',
    onClose,
    wide: true,
    footer: h(Button, { onClick: onClose }, '知道了'),
  },
  h('div', { className: 'ms-guide' },
    h('div', { className: 'ms-guide-h' }, '整条线的八步'),
    ...STEPS.map((step, index) => h('div', {
      key: step.page,
      className: 'ms-guide-step',
      'data-tone': step.tone,
    },
    h('span', { className: 'ms-guide-num' }, String(index + 1)),
    h('div', { style: { flex: 1, minWidth: 0 } },
      h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' } },
        h('span', { className: 'ms-guide-title' }, step.label),
        h('button', {
          type: 'button',
          className: 'ms-btn ms-ghost ms-small',
          onClick: () => jump(step.page),
        }, '打开'),
      ),
      h('div', { className: 'ms-guide-text' }, step.text),
    ),
    )),
    h('div', { className: 'ms-guide-h' }, '几条会拦你的硬规矩'),
    ...RULES.map(([title, text]) => h('div', { key: title, className: 'ms-guide-rule' },
      h('span', { className: 'ms-guide-bullet', 'aria-hidden': 'true' }, '•'),
      h('span', { style: { display: 'inline-flex', gap: 6, flexWrap: 'wrap', minWidth: 0 } },
        h('b', null, title),
        h('span', null, text),
      ),
    )),
    h('div', { className: 'ms-guide-h' }, '不知道从哪开始'),
    h('div', { className: 'ms-guide-rule' },
      h('span', { className: 'ms-guide-bullet', 'aria-hidden': 'true' }, '•'),
      h('span', null, '打开先点「今日」。哪里堵着、今天该写哪篇，它都摆在最上面。'),
    ),
    // The guide is a dialog, so it can only hold the loop in outline. The page
    // that holds it in full has to be named, or the outline is all you get.
    h('div', { className: 'ms-guide-rule' },
      h('span', { className: 'ms-guide-bullet', 'aria-hidden': 'true' }, '•'),
      h('span', null, '想看完整走法就点菜单最上面的「闭环」：八步各吃什么吐什么、按什么顺序走、'
        + '哪部分能交给 Agent、卡住时点哪，都在那一页。'),
    ),
  ),
  )
}