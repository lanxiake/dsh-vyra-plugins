// 「PC微信」设置页：三个页签 + 设置页图标（迁移自 client.js，逻辑未改）。
import React from 'react'
import { useState } from 'react'
import { DistillView } from './distill.js'
import { PolicyView } from './policy.js'
import { StatusView } from './status.js'
import { Button, S } from './ui.js'

const h = React.createElement

function WechatPage() {
  const [tab, setTab] = useState('policy')
  return h('div', { 'data-wechat-local-ui': '', style: S.page },
    h('h2', {
      style: { fontSize: '18px', fontWeight: 600, margin: '0' },
      title: '用这台电脑上登录的微信读写消息。',
    }, 'PC微信'),
    h('div', {
      style: {
        display: 'flex',
        gap: '6px',
        paddingBottom: '8px',
        borderBottom: '1px solid var(--dsw-alias-border-l1, #e5e5e5)',
      },
    },
      h(Button, { primary: tab === 'policy', onClick: () => setTab('policy') }, '回复策略'),
      h(Button, { primary: tab === 'distill', onClick: () => setTab('distill') }, '画像蒸馏'),
      h(Button, { primary: tab === 'status', onClick: () => setTab('status') }, '状态信息')),
    tab === 'policy' ? h(PolicyView) : tab === 'distill' ? h(DistillView) : h(StatusView))
}

function ChatIcon() {
  return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
    h('path', { d: 'M2 3.5h12v8H6.5L3.5 14v-2.5H2z', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' }),
    h('path', { d: 'M5 6.5h6M5 9h4', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }))
}

export { WechatPage, ChatIcon }
