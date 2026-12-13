/**
 * The recycle bin and the data exit.
 *
 * Both exist for the same reason: the user has put months into this workspace
 * and must not be able to lose it by accident, nor be unable to take it
 * somewhere else. The bin keeps what was deleted (with its original text), and
 * the export writes everything to one file that this same page can read back.
 *
 * @module dsh-vyra-media-studio/client/pages/trash
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { del, get, post } from '../api.js'
import { Button, Card, Empty, PageIntro, Pill } from '../ui/kit.js'

/** What each trashed kind is called. */
const KIND_LABEL = {
  discovery: '线索',
  teardown: '拆解',
  material: '取材',
  idea: '选题',
  draft: '工单',
  publish: '发布',
}

/**
 * @param {{ state: object | null, reload: Function, toast: Function }} props
 */
export function TrashPage({ state, reload, toast , go }) {
  const accountId = state?.activeAccountId ?? null
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (!accountId) return
    setLoading(true)
    const answer = await get('/trash', { accountId })
    if (answer?.ok) setItems(answer.items)
    else if (answer?.errors) toast(answer.errors[0], true)
    setLoading(false)
  }, [accountId, toast])

  useEffect(() => { load() }, [load])

  const restore = useCallback(async (entry) => {
    const answer = await post(`/trash/${entry.id}/restore`, { accountId })
    if (!answer?.ok) return toast((answer?.errors ?? ['恢复失败'])[0], true)
    toast('已恢复')
    await load()
    await reload()
  }, [accountId, load, reload, toast])

  const purge = useCallback(async (entry) => {
    const answer = await del(`/trash/${entry.id}?accountId=${accountId}`)
    if (!answer?.ok) return toast((answer?.errors ?? ['删除失败'])[0], true)
    toast('已彻底删除')
    await load()
    await reload()
  }, [accountId, load, reload, toast])

  const emptyAll = useCallback(async () => {
    const answer = await del(`/trash?accountId=${accountId}`)
    if (!answer?.ok) return toast((answer?.errors ?? ['清空失败'])[0], true)
    toast(`已清空 ${answer.removed} 条`)
    await load()
    await reload()
  }, [accountId, load, reload, toast])

  /** Write the whole workspace to a file the user picks a home for. */
  const exportAll = useCallback(async () => {
    const answer = await get('/export')
    if (!answer?.ok) return toast((answer?.errors ?? ['导出失败'])[0], true)
    const blob = new Blob([JSON.stringify(answer.document, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `内容决策-${new Date().toISOString().slice(0, 10)}.json`
    anchor.click()
    URL.revokeObjectURL(url)
    toast('已导出')
  }, [toast])

  /** Read a previously exported file back in. */
  const importAll = useCallback(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'application/json'
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) return
      const text = await file.text()
      let document
      try {
        document = JSON.parse(text)
      } catch {
        return toast('这个文件不是合法 JSON', true)
      }
      const answer = await post('/import', { document })
      if (!answer?.ok) return toast((answer?.errors ?? ['导入失败'])[0], true)
      toast('已导入')
      await load()
      await reload()
    }
    input.click()
  }, [load, reload, toast])

  if (!accountId) return null

  return h('div', { className: 'ms-page' },
    h(PageIntro, {
      purpose: '删掉的都在这儿。恢复靠的是回收站自己那份副本，原来那条记录早就不在了。',
      next: { label: '回今日', onClick: () => go?.('today') },
    }),
    h(Card, { title: '数据' },
      h('div', { className: 'ms-row' },
        h(Button, { onClick: exportAll }, '导出全部数据'),
        h(Button, { onClick: importAll }, '从文件导入'),
        h('span', { className: 'ms-muted', style: { fontSize: 12 } },
          '导出是一个 JSON 文件，导入会覆盖当前全部数据。'),
      )),

    h('div', { className: 'ms-row', style: { marginBottom: 8 } },
      h('b', null, `回收站（${items.length}）`),
      h('span', { className: 'ms-spacer' }),
      items.length > 0 ? h(Button, { small: true, variant: 'danger', onClick: emptyAll }, '清空回收站') : null,
    ),

    loading
      ? h(Card, null, h(Empty, null, '载入中…'))
      : items.length === 0
        ? h(Card, null, h(Empty, null, '回收站是空的。'))
        : h(Card, null,
          h('table', { className: 'ms-table' },
            h('thead', null, h('tr', null,
              h('th', { style: { width: 70 } }, '类型'),
              h('th', null, '内容'),
              h('th', { style: { width: 150 } }, '删除时间'),
              h('th', { style: { width: 140 } }, ''),
            )),
            h('tbody', null, items.map((entry) => h('tr', { key: entry.id },
              h('td', null, h(Pill, null, KIND_LABEL[entry.kind] ?? entry.kind)),
              h('td', null, entry.item?.title || entry.item?.problem || entry.item?.name || '—'),
              h('td', { className: 'ms-muted' }, new Date(entry.at).toLocaleString()),
              h('td', null, h('div', { className: 'ms-actions' },
                h(Button, { small: true, onClick: () => restore(entry) }, '恢复'),
                h(Button, { small: true, variant: 'danger', onClick: () => purge(entry) }, '彻底删除'),
              )),
            ))),
          ),
        ),
  )
}