/**
 * 使用指引：四件事，按顺序讲一遍。
 *
 * 纯静态文本，不取数、没有状态，不会出错。语气是给同事讲怎么用，不是功能清单。
 *
 * @module dsh-vyra-media-studio/client/ui/guide
 */

import { createElement as h } from 'react'

import { Button, Dialog } from './kit.js'

/** 四个步骤，每一步指向负责它的页面。 */
const STEPS = [
  {
    page: 'inspire',
    label: '记灵感',
    tone: 'mint',
    text: '想到什么就在灵感页写一句，按回车记下。想马上查资料，就打开输入框旁边的「立即研究」。',
  },
  {
    page: 'works',
    label: '研究',
    tone: 'sky',
    text: '研究会先拆出搜索词，去网上找同类内容，再翻你写过的作品和经验，最后整理出参考文章、写作思路和一段总结。进度在作品卡上看得到。',
  },
  {
    page: 'works',
    label: '写作',
    tone: 'lilac',
    text: '在作品的「正文」页可以自己写，也可以让 AI 按思路写初稿、按一句话修改。改得不满意就点「回到上一版」。想去自媒体工作台排版配图，就生成写作包贴过去。',
  },
  {
    page: 'retro',
    label: '复盘',
    tone: 'sand',
    text: '发出去之后，在作品的「复盘」页填上数据和一句总结。AI 可以帮你提炼经验，记进经验库后，下次研究和写作都会参考。',
  },
]

/** 几条值得先知道的事。 */
const TIPS = [
  ['没有必填项', '灵感只要一句话，作品只要一个主题，其余都可以以后补。'],
  ['研究在后台跑', '点完就可以去做别的，研究好了作品会变成「已研究」。'],
  ['AI 改正文前会留一份', '不满意就点「回到上一版」。'],
  ['它不会替你发布', '这个插件没有平台登录，发布要你自己复制粘贴。'],
]

/**
 * 使用指引弹窗。
 * @param {{ onClose: () => void, go?: (page: string) => void }} props
 */
export function GuideDialog({ onClose, go }) {
  /** 关掉指引并跳到对应页面。 */
  const jump = (page) => {
    onClose?.()
    go?.(page)
  }

  return h(Dialog, {
    title: '使用指引',
    subtitle: '记灵感，查资料，写出来，再复盘。四页就是这四件事，每一步都可以跳过。',
    onClose,
    wide: true,
    footer: h(Button, { onClick: onClose }, '知道了'),
  },
  h('div', { className: 'ms-guide' },
    h('div', { className: 'ms-guide-h' }, '一篇内容的四步'),
    ...STEPS.map((step, index) => h('div', {
      key: step.label,
      className: 'ms-guide-step',
      'data-tone': step.tone,
      role: 'button',
      tabIndex: 0,
      title: `打开${step.label}页`,
      onClick: () => jump(step.page),
      onKeyDown: (event) => {
        if (event.target !== event.currentTarget) return
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        jump(step.page)
      },
    },
    h('span', { className: 'ms-guide-num' }, String(index + 1)),
    h('div', { style: { flex: 1, minWidth: 0 } },
      h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' } },
        h('span', { className: 'ms-guide-title' }, step.label),
        h('span', { className: 'ms-mini-go' }, '打开 →'),
      ),
      h('div', { className: 'ms-guide-text' }, step.text),
    ),
    )),
    h('div', { className: 'ms-guide-h' }, '先知道这几件事'),
    ...TIPS.map(([title, text]) => h('div', { key: title, className: 'ms-guide-rule' },
      h('span', { className: 'ms-guide-bullet', 'aria-hidden': 'true' }, '•'),
      h('span', { style: { display: 'inline-flex', gap: 6, flexWrap: 'wrap', minWidth: 0 } },
        h('b', null, title),
        h('span', null, text),
      ),
    )),
    h('div', { className: 'ms-guide-h' }, '不知道从哪开始'),
    h('div', { className: 'ms-guide-rule' },
      h('span', { className: 'ms-guide-bullet', 'aria-hidden': 'true' }, '•'),
      h('span', null, '先去「设置」写一句你是谁、写给谁，再回到「灵感」记下第一条想法。'),
    ),
  ),
  )
}
