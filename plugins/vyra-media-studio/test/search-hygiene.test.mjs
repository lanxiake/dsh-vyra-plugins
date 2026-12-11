/**
 * Search-result hygiene.
 *
 * The cases come from a real failure: searching 「微信自动回复」 returned five
 * 小红书 notes, two of which were the platform's own search page and its
 * company footer. A list like that makes the whole feature look broken, so the
 * rules that keep it out are pinned here.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { cleanText, isUsefulLead, parseSearchOutput } from '../lib/bridge/agent-reach.js'

/** The footer 小红书's search page echoes into every result. */
const FOOTER = '行吟信息科技（上海）有限公司 地址：上海市黄浦区马当路388号C座 电话：9501-3888'

describe('search results · 垃圾不进来', () => {
  it('占位符链接不算结果', () => {
    assert.equal(isUsefulLead({
      url: 'https://www.xiaohongshu.com/search_result/?keyword=%25s',
      title: '- 小红书搜索',
      body: '- 小红书搜索',
    }), false)
  })

  it('标题就是链接的不算结果', () => {
    assert.equal(isUsefulLead({ url: 'https://x/1', title: 'https://x/1', body: '有内容' }), false)
  })

  it('只剩网站页脚的不算结果', () => {
    assert.equal(isUsefulLead({ url: 'https://x/2', title: '某条笔记', body: FOOTER }), false)
  })

  it('页脚旁边有真内容就留下，页脚被剔掉', () => {
    const lead = { url: 'https://x/3', title: '微信新功能', body: `微信新功能对追星女很友好\n${FOOTER}` }
    assert.equal(isUsefulLead(lead), true)
    assert.equal(cleanText(lead.body), '微信新功能对追星女很友好')
  })

  it('短但真实的正文留着', () => {
    // Two honest sentences are an answer; the page marks them as a summary.
    assert.equal(isUsefulLead({
      url: 'https://x/4',
      title: '自动回复',
      body: '管理员可根据客户常见问题设置标准回复内容。',
    }), true)
  })

  it('只有标题和链接也留着', () => {
    assert.equal(isUsefulLead({ url: 'https://x/5', title: '一条只有标题的结果' }), true)
  })

  it('解析整个搜索结果时，垃圾被丢掉，正文被清理', () => {
    const payload = JSON.stringify({
      items: [
        { url: 'https://www.xiaohongshu.com/search_result/?keyword=%25s', title: '- 小红书搜索', text: '- 小红书搜索' },
        { url: 'https://x/6', title: '微信新功能对追星女很友好', text: `微信新功能对追星女很友好\n${FOOTER}` },
        { url: 'https://x/7', title: '微信自动回复怎么设置', text: '# 微信自动回复\n公众号后台自带自动回复。' },
      ],
    })
    const leads = parseSearchOutput(payload)
    assert.equal(leads.length, 2)
    assert.ok(leads.every((lead) => !lead.body.includes('行吟信息科技')))
    assert.equal(leads[0].body, '微信新功能对追星女很友好')
  })

  it('干净的正文原样返回，不被改动', () => {
    const text = '第一段\n\n第二段'
    assert.equal(cleanText(text), text)
  })
})
