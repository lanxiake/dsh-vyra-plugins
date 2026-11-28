// 「画像蒸馏」页签：**只剩一个跳转**。
//
// 整页（账号页签、好友搜索多选、蒸馏选中、自动蒸馏、画像清单与编辑器）在微信 Live 的
// 「用户画像」里——那里才是它的使用现场：看完聊天、看完分析，顺手看一眼这个人的画像。
//
// 所以设置页这里**不画第二份**，只说明白两件事：搬去哪了、怎么过去。跳转本身走
// `src/live/open-live.js`（请宿主打开 `main` 面板并停在 `profile`）。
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
        h('div', { style: S.name }, '画像蒸馏已搬到「微信 Live → 用户画像」'),
        h('div', { style: S.descRow },
          h('span', { style: S.description },
            '在那边选账号、挑好友、蒸馏、编辑与删除；这里不再重复一份。'))),
      h('div', { style: S.actions },
        h(Button, {
          primary: true,
          'data-open-live': 'profile',
          onClick: () => { void go() },
          title: '打开微信 Live，停在「用户画像」',
        }, '去用户画像'))),
    error ? h('div', { style: S.error }, error) : null,
    h('div', { style: { ...S.hint, padding: '0 16px 12px' } },
      '自动蒸馏（回复前先检查对方画像）也在那一页里：它跟着画像一起走，不留在设置页。'))
}

export { DistillLinkView }
