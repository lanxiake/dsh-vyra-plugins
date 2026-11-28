// 「画像蒸馏」页签：**生成在这里，读在「用户画像」**。
//
// 整页的生成入口（账号、好友搜索多选、蒸馏选中、自动蒸馏、画像清单与编辑器）都在设置页的
// `distill.js` 里——那需要「建一个 DSH 会话、把一长串工具调用投进去」，是设置页那条通道
// （`/api/wechat-local/rpc` 的 `distill.*`）的事，微信 Live 的 RPC 不管生成。
//
// 微信 Live 的「用户画像」一页（`profile`，面板的缺省页）**只读**：列出已经蒸馏出来的画像，
// 点一份读它的原文。所以这个页签说两件事：去哪看、怎么过去。跳转本身走
// `src/live/open-live.js`（请宿主打开 `main` 面板，并让它停在 `profile`）。
//
// ⚠️ 别把这里写成「整页已经搬走」：终审 C7 之前它就是这句话，而那一页当时只是一块占位。
// 现在那一页真的有了，但它**只读**——生成并没有搬走，说搬走了会让人在那边找不到生成按钮。
import React from 'react'
import { useState } from 'react'
import { openLive } from '../live/open-live.js'
import { Button, S } from './ui.js'

const h = React.createElement

function DistillLinkView() {
  const [error, setError] = useState('')
  const go = async () => {
    setError('')
    try {
      // 宿主没给 `layout` 时回 `false`：如实说「还没接上」，不假装打开了。
      const opened = await openLive('profile')
      if (!opened) setError('这个版本的宿主还没有接上「打开面板」这一步：请从左侧菜单的「微信 Live」进去。')
    } catch (err) {
      setError(`没能打开：${String(err?.message ?? err)}`)
    }
  }
  return h('section', { style: S.card },
    h('div', { style: S.row },
      h('div', { style: S.text },
        h('div', { style: S.name }, '在这里蒸馏；去「微信 Live → 用户画像」看结果'),
        h('div', { style: S.descRow },
          h('span', { style: S.description },
            '生成画像仍然在上面的页签里（选账号、挑好友、点「蒸馏选中」）。生成之后，「用户画像」那一页会把每一份列出来，点开读原文。'))),
      h('div', { style: S.actions },
        h(Button, {
          primary: true,
          'data-open-live': 'profile',
          onClick: () => { void go() },
          title: '打开微信 Live，停在「用户画像」',
        }, '去用户画像'))),
    error ? h('div', { style: S.error }, error) : null,
    h('div', { style: { ...S.hint, padding: '0 16px 12px' } },
      '自动蒸馏（回复前先检查对方画像）的开关在本页；「用户画像」那一页只读，不能在那里生成或删除画像。'))
}

export { DistillLinkView }
