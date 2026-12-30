// 闲鱼客服工作台：商品 / 聊天 / 订单查询 / 客服 / 网盘 / 卡券(可隐藏) / 设置。
//
// 所有读写都走 host 的 /api/xianyu-delivery/rpc，前端不直接碰数据库或子进程。
window.__ModuleLoader__.load({
  id: 'dsh-vyra-xianyu-delivery',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    const RPC = '/api/xianyu-delivery/rpc'

    /** 历史会话列表里的时间：短格式，空值不显示。 */
    function assistTimeText(ms) {
      const n = Number(ms)
      if (!Number.isFinite(n) || n <= 0) return ''
      const d = new Date(n)
      const p = (x) => String(x).padStart(2, '0')
      return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
    }

    // 闲鱼登录态里的昵称来自 cookie，平台以 URL 编码保存；显示前解码，
    // 坏数据原样保留。与 lib/display-name.js 保持一致（后端已解码，这里防旧快照）。
    function decodeDisplayName(value) {
      const text = String(value == null ? '' : value)
      if (!/%[0-9a-fA-F]{2}/.test(text)) return text
      try {
        return decodeURIComponent(text)
      } catch {
        return text
      }
    }

    const S = {
      // 页面根容器：必须和宿主主窗口严格同高，既不超长也不变短。
      //  - boxSizing: border-box —— 否则 height:100% + 上下 padding 会高出父级 44px，右侧多出滚动条
      //  - minHeight: 0 —— flex 子项默认 min-height:auto，内容一多就撑破容器
      //  - flex column —— 头部/标签固定，内容区自己滚，页面整体不滚
      page: {
        display: 'flex', flexDirection: 'column',
        padding: '18px 24px', height: '100%', minHeight: 0, boxSizing: 'border-box',
        overflow: 'hidden', font: 'inherit', color: 'inherit',
      },
      // 可滚动的页面主体（各 tab 的内容放在这里，只有它滚动）。
      // 用 grid 而不是 flex：flex column 会把超长内容压缩到容器高度（scrollHeight 顶不上去，
      // 于是滚不动）；grid 的子项按内容撑开，overflow 才有意义。
      // 聊天页要占满高度，所以给它一个「至少撑满」的行。
      body: {
        flex: 1, minHeight: 0, display: 'grid', gridTemplateRows: 'minmax(0, 1fr)',
        overflowY: 'auto', overflowX: 'hidden',
      },
      head: { display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '14px' },
      title: { fontSize: '20px', fontWeight: 700, margin: 0, letterSpacing: '-0.01em' },
      tabs: { display: 'flex', gap: '8px', marginBottom: '18px', flexWrap: 'wrap' },
      tab: (active) => ({
        padding: '7px 15px', borderRadius: '999px', cursor: 'pointer', fontSize: '13px',
        appearance: 'none', font: 'inherit', whiteSpace: 'nowrap',
        border: `1px solid ${active ? '#0f9d6e' : 'rgba(127,127,127,.28)'}`,
        background: active ? '#0f9d6e' : 'transparent', color: active ? '#fff' : 'inherit',
        fontWeight: active ? 600 : 400, transition: 'background .15s, color .15s',
      }),
      btn: { padding: '6px 12px', borderRadius: '8px', cursor: 'pointer', border: '1px solid rgba(127,127,127,.3)', background: 'transparent', font: 'inherit', color: 'inherit', fontSize: '13px', whiteSpace: 'nowrap' },
      card: { border: '1px solid rgba(127,127,127,.22)', borderRadius: '12px', padding: '16px 18px', marginBottom: '14px' },
      row: (n = 5) => ({
        display: 'grid',
        gridTemplateColumns: n === 7
          ? '1.5fr 1fr 1.5fr .7fr .8fr 1.4fr 1.1fr'
          : n === 6 ? '1.8fr 1fr .7fr .5fr 1.3fr 1.2fr' : '2fr 1.4fr 1fr 1fr 2fr',
        gap: '10px', padding: '9px 12px', borderBottom: '1px solid rgba(127,127,127,.12)', fontSize: '13px', alignItems: 'center',
      }),
      th: { fontWeight: 600, opacity: 0.65 },
      tableWrap: { border: '1px solid rgba(127,127,127,.22)', borderRadius: '10px', overflow: 'hidden' },
      empty: { padding: '28px 0', textAlign: 'center', opacity: 0.6, fontSize: '13px' },
      muted: { opacity: 0.6, fontSize: '13px' },
      input: { padding: '6px 10px', borderRadius: '8px', border: '1px solid rgba(127,127,127,.35)', background: 'transparent', color: 'inherit', font: 'inherit', width: '100%', boxSizing: 'border-box' },
      area: { padding: '8px 10px', borderRadius: '8px', border: '1px solid rgba(127,127,127,.35)', background: 'transparent', color: 'inherit', font: 'inherit', width: '100%', boxSizing: 'border-box', minHeight: '110px', resize: 'vertical' },
      label: { fontSize: '12px', opacity: 0.65, marginBottom: '4px', display: 'block' },
      err: {
        display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px', padding: '8px 12px',
        borderRadius: '8px', border: '1px solid rgba(220,38,38,.35)', background: 'rgba(220,38,38,.07)',
        color: '#d9534f', fontSize: '13px', lineHeight: 1.6,
      },
      info: {
        display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px', padding: '8px 12px',
        borderRadius: '8px', border: '1px solid rgba(127,127,127,.28)', background: 'rgba(127,127,127,.07)',
        fontSize: '13px', lineHeight: 1.6,
      },
      mask:{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 999 },
      modal: { background: 'Canvas', color: 'CanvasText', borderRadius: '14px', padding: '22px 24px', width: '320px', boxShadow: '0 18px 50px rgba(0,0,0,.35)', textAlign: 'center' },
      qr: { width: '220px', height: '220px', display: 'block', margin: '12px auto', borderRadius: '8px' },
      mono: { fontFamily: 'monospace', fontSize: '12px' },
      tag: (state) => tagStyle(state),
    }

    const TAG_COLORS = {
      ok: { fg: '#16a34a', bg: 'rgba(22,163,74,.12)', bd: 'rgba(22,163,74,.35)' },
      warn: { fg: '#d97706', bg: 'rgba(217,119,6,.12)', bd: 'rgba(217,119,6,.35)' },
      err: { fg: '#dc2626', bg: 'rgba(220,38,38,.12)', bd: 'rgba(220,38,38,.35)' },
      neutral: { fg: 'inherit', bg: 'rgba(127,127,127,.12)', bd: 'rgba(127,127,127,.3)' },
    }

    function tagStyle(state) {
      const text = String(state || '')
      const key = /completed|success|已发货|sent|ok/i.test(text)
        ? 'ok'
        : /failed|blocked|error|退款/i.test(text)
          ? 'err'
          : /confirm_failed|partial|pending|process|待发货/i.test(text)
            ? 'warn'
            : 'neutral'
      const color = TAG_COLORS[key]
      return {
        display: 'inline-block', padding: '2px 9px', borderRadius: '999px', fontSize: '12px', fontWeight: 500,
        color: color.fg, background: color.bg, border: `1px solid ${color.bd}`, whiteSpace: 'nowrap',
      }
    }

    async function rpc(body, timeout = 120000) {
      const res = await fetch(RPC, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      })
      const json = await res.json()
      if (!json.ok) throw new Error(json.error || 'rpc failed')
      return json.data
    }

    const EMPTY_CARD = { itemId: '', specName: '', specValue: '', content: '', mode: 'reuse', splitMode: 'sep' }

    // 订单失败原因的中文说明（数据库里存的是机器可读的 key）。
    const FAIL_TEXT = {
      no_card: '没有可用卡券',
      card_exhausted: '卡密已用完',
      ambiguous_card: '匹配到多张卡券',
      service_auto_deliver_off: '客服配置里关闭了自动发货',
      zero_amount: '0 元订单',
      refund: '买家退款中',
      generate_unavailable: '未启用生成型卡券',
      generate_empty: '网盘技能没有返回链接',
      path_required: '没有配置网盘路径',
    }
    function failText(reason) {
      const key = String(reason || '')
      if (FAIL_TEXT[key]) return FAIL_TEXT[key]
      if (/has no provider\/model/i.test(key)) return '没有可用模型：请设置默认模型'
      if (/FAIL_SYS_TOKEN_EXOIRED|令牌过期/i.test(key)) return '登录已过期，请重新扫码'
      if (/未登录|AuthRequired/i.test(key)) return '未登录，请先扫码登录'
      if (key.startsWith('sensitive:')) return `含敏感词：${key.slice(10)}`
      if (key.startsWith('generate_failed:')) {
        const detail = key.slice(16)
        if (detail === 'empty-reply') return '生成失败：网盘技能没有返回链接'
        if (/agent-unavailable|agents-unavailable/.test(detail)) return '生成失败：DSH Agent 不可用'
        return `生成失败：${detail}`
      }
      if (key.startsWith('send:')) return `发送失败：${key.slice(5)}`
      return key
    }

    const DEFAULT_SERVICE_PROMPT = [
      '你是闲鱼店铺的虚拟商品客服。语气自然、简短，像真人卖家。',
      '',
      '规则：',
      '- 只回答当前虚拟商品相关的问题，商品信息以随附「商品资料」和闲鱼商品详情为准。',
      '- 交付方式、有效期、使用限制按商品资料说明；不确定就让买家拍前确认，不编造。',
      '- 不主动降价，不报低于议价底线的价格；不承诺「最低价」「全网最低」。',
      '- 退款、纠纷、投诉一律转人工，按闲鱼平台流程处理，不私下转账或承诺平台外处理。',
      '- 不发微信、QQ、二维码或外部链接；买家要网盘链接时让系统发货或在订单内处理。',
      '- 不提"AI""机器人""自动回复"',
    ].join('\n')

    const DEFAULT_DELIVER_TEMPLATE = '{card}\n有效期 7 天，过期联系我补。'

    function OrdersTab(props) {
      const { orders, localOrders, onRefresh, loading, onDetail, pager, onPage } = props
      // 以**本地库**为准，远端列表只用来补平台状态（status / 平台侧字段）。
      //
      // 以前是 `orders.length ? orders : localOrders`——远端只要返回几条，
      // 就直接顶掉库里的全量，于是「先显示部分、刷新才出全部」。
      // 远端接口本身也只给最近一页，它从来不是完整集合。
      const byNo = new Map()
      for (const o of (localOrders || [])) {
        const k = String(o.order_no || o.id || '')
        if (k) byNo.set(k, { ...o })
      }
      for (const o of (orders || [])) {
        const k = String(o.order_no || o.id || '')
        if (!k) continue
        const base = byNo.get(k)
        // 远端字段覆盖同名项（拿它的平台状态），但本地独有的字段（local_state、
        // fail_reason、delivered…）必须保住。
        byNo.set(k, base ? { ...base, ...o, local_state: base.local_state || o.local_state } : o)
      }
      const list = [...byNo.values()].sort((a, b) => {
        const ta = Date.parse(String(a.updated_at || a.created_at || '').replace(' ', 'T')) || 0
        const tb = Date.parse(String(b.updated_at || b.created_at || '').replace(' ', 'T')) || 0
        return tb - ta
      })
      const when = (o) => o.updated_at || o.created_at || ''

      // 订单页只做查询：不再展示插件自己的虚拟发货状态，也不在这里发货。
      // 实物请去闲鱼 App 发货；虚拟订单由后台自动履约，异常只走通知。
      const renderPlatformStatus = (o) => h('span', { style: S.tag(o.status || '') }, String(o.status || '未知'))

      return h('div', null,
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' } },
          h('span', { style: S.muted },
            // 说清楚数字从哪来：本地记录立刻有，平台订单要等接口回来。
            // 否则用户只看到「先是几条、过一会儿变多」，以为是缓存没刷。
            `订单查询 ${list.length} 条`
            + (loading ? ' · 正在同步平台订单…' : (orders.length ? '（含平台订单）' : '（本地记录）'))),
          h('button', { style: S.btn, onClick: onRefresh, disabled: loading }, loading ? '读取中…' : '刷新')),
        (!loading && list.length === 0)
          ? h('div', { style: S.empty }, '暂无订单')
          : h('div', null,
            h('div', { style: { ...S.muted, fontSize: '12px', marginBottom: '8px' } },
              '这里只查询订单和平台状态，不发货、不改订单。实物订单请在闲鱼 App 发货。'),
            h('div', { style: S.tableWrap },
            h('div', { style: { ...S.row(6), ...S.th } },
              h('span', null, '订单号'), h('span', null, '买家'), h('span', null, '金额'),
              h('span', null, '数量'), h('span', null, '平台状态'), h('span', null, '时间')),
            list.map((o) =>
              h('div', {
                key: o.order_no,
                style: { ...S.row(6), cursor: 'pointer' },
                title: '点击查看订单详情',
                onClick: () => onDetail && onDetail(o),
              },
                h('span', { style: S.mono, title: o.order_no }, o.order_no),
                h('span', { title: o.buyer_nick || o.buyer_id || '' }, o.buyer_nick || o.buyer_id || '-'),
                h('span', null, o.amount ? `¥${o.amount}` : '-'),
                h('span', null, String(o.quantity || 1)),
                renderPlatformStatus(o),
                h('span', { style: { fontSize: '12px', opacity: 0.7 } }, when(o))
              )
            ))
          ),
          pager && pager.maxPage > 1
            ? h(Pager, { page: pager.page, maxPage: pager.maxPage, total: pager.total, unit: '单', onChange: onPage })
            : null
      )
    }

    // 卡券页：左边是已配置的卡券，右边是编辑器。模式决定字段和示例，
    // 所以每种模式给的是它自己的输入方式和真实样例，而不是同一个空文本框。
    function CardsTab(props) {
      const { cards, shopItems = [], draft, setDraft, saveCard, editingId, onEdit, onToggle, onRemove, onCancelEdit, busy } = props
      const virtualItems = shopItems.filter((it) => it.goods_type === 'virtual')

      const titleOf = (itemId) => {
        const hit = shopItems.find((it) => it.item_id === itemId)
        return hit ? (hit.title || hit.item_id) : itemId
      }

      const MODES = {
        reuse: {
          name: '复用链接',
          hint: '一条网盘分享链接，所有订单发同一份，不消耗',
          sample: '链接：https://pan.quark.cn/s/1cc79adb8f0e?pwd=xfrJ\n提取码：xfrJ\n有效期 7 天，过期联系我补。',
          needContent: true,
        },
        pool: {
          name: '多条库存',
          hint: '多条内容排成池子，每发一单消耗一条',
          sample: '链接：https://pan.quark.cn/s/aaaa?pwd=1111\n提取码：1111\n---\n链接：https://pan.quark.cn/s/bbbb?pwd=2222\n提取码：2222',
          needContent: true,
        },
        generate: {
          name: '每单生成',
          hint: '每笔订单调用夸克网盘技能，现做一条新链接',
          sample: '',
          needContent: false,
        },
      }
      const mode = draft.mode || 'reuse'
      const meta = MODES[mode] || MODES.reuse
      const isEditing = Boolean(editingId)

      // 池型两种粘贴方式：--- 分隔（一条内容可以多行），或每行一条（卡密列表）。
      const splitByLine = draft.splitMode === 'line'
      const blocks = splitByLine
        ? String(draft.content || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
        : String(draft.content || '').split(/\r?\n\s*---\s*\r?\n/).map((s) => s.trim()).filter(Boolean)

      // 买家实际会收到什么：用第一条内容 + 样例变量渲染。
      const previewCard = mode === 'generate'
        ? '链接：https://pan.quark.cn/s/新生成?pwd=xxxx\n提取码：xxxx\n有效期 7 天'
        : (blocks[0] || meta.sample.split('\n---\n')[0] || '（还没有内容）')
      const previewText = previewCard.replace(/\{card\}/g, previewCard)

      const panel = { border: '1px solid rgba(127,127,127,.22)', borderRadius: '12px', padding: '16px', background: 'rgba(127,127,127,.03)' }
      const tiny = { fontSize: '12px', opacity: 0.62, lineHeight: 1.6 }

      const stockCell = (c) => {
        if (c.mode === 'generate') return h('span', { style: { ...S.muted } }, '按需生成')
        if (c.mode === 'reuse') {
          return h('span', { style: { ...S.muted, color: c.remaining ? '#0f9d6e' : '#dc2626' } },
            c.remaining ? '可用，不消耗' : '内容为空')
        }
        const total = Number(c.total) || 0
        const left = Number(c.remaining) || 0
        const pct = total ? Math.max(0, Math.min(100, (left / total) * 100)) : 0
        return h('div', { style: { minWidth: '96px' } },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '3px' } },
            h('span', { style: { color: left ? 'inherit' : '#dc2626' } }, `剩 ${left}`),
            h('span', { style: { opacity: 0.55 } }, `共 ${total}`)),
          h('div', { style: { height: '4px', borderRadius: '2px', background: 'rgba(127,127,127,.18)', overflow: 'hidden' } },
            h('div', { style: { width: `${pct}%`, height: '100%', background: '#0f9d6e' } })))
      }

      const modeCard = (value) => {
        const m = MODES[value]
        const active = mode === value
        return h('button', {
          key: value,
          onClick: () => setDraft({ ...draft, mode: value }),
          'aria-pressed': active,
          style: {
            flex: '1 1 0', minWidth: '150px', textAlign: 'left', cursor: 'pointer',
            padding: '10px 12px', borderRadius: '10px', font: 'inherit', color: 'inherit',
            border: `1px solid ${active ? '#0f9d6e' : 'rgba(127,127,127,.28)'}`,
            background: active ? 'rgba(15,157,110,.08)' : 'transparent',
          },
        },
          h('div', { style: { fontWeight: 600, fontSize: '13px', color: active ? '#0f9d6e' : 'inherit' } }, m.name),
          h('div', { style: { ...tiny, marginTop: '3px' } }, m.hint))
      }

      const editor = h('div', { style: panel },
        h('div', { style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: '12px' } },
          h('div', { style: { fontWeight: 600, fontSize: '14px' } }, isEditing ? '编辑卡券' : '新建卡券'),
          isEditing ? h('button', { style: { ...S.btn, padding: '3px 8px', fontSize: '12px' }, onClick: onCancelEdit }, '取消') : null),

        h('label', { style: S.label }, '商品'),
        h('select', {
          style: { ...S.input, marginBottom: '10px' },
          value: draft.itemId,
          onChange: (e) => setDraft({ ...draft, itemId: e.target.value }),
        },
          h('option', { value: '' }, virtualItems.length ? '选择虚拟商品…' : '暂无虚拟商品（先在商品详情把商品类型设为虚拟）'),
          virtualItems.map((it) => h('option', { key: it.item_id, value: it.item_id }, `${it.title || '(无标题)'} · ${it.item_id}`))),

        h('div', { style: { display: 'flex', gap: '8px', marginBottom: '10px' } },
          h('div', { style: { flex: 1 } },
            h('label', { style: S.label }, '规格名'),
            h('input', { style: S.input, value: draft.specName, placeholder: '不填 = 通用', onChange: (e) => setDraft({ ...draft, specName: e.target.value }) })),
          h('div', { style: { flex: 1 } },
            h('label', { style: S.label }, '规格值'),
            h('input', { style: S.input, value: draft.specValue, placeholder: '不填 = 通用', onChange: (e) => setDraft({ ...draft, specValue: e.target.value }) }))),

        h('label', { style: S.label }, '发货方式'),
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' } },
          ['reuse', 'pool', 'generate'].map(modeCard)),

        meta.needContent
          ? h('div', null,
            h('div', { style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' } },
              h('label', { style: S.label }, mode === 'pool' ? '库存内容' : '发给买家的内容'),
              h('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } },
                mode === 'pool' ? [
                  ['sep', '--- 分隔'],
                  ['line', '每行一条'],
                ].map(([value, label]) => h('button', {
                  key: value,
                  onClick: () => setDraft({ ...draft, splitMode: value }),
                  title: value === 'line' ? '适合直接粘贴一大段卡密，每行是一条' : '一条内容可以有多行（如链接 + 提取码），用单独一行 --- 隔开',
                  style: {
                    ...S.btn, padding: '1px 8px', fontSize: '12px',
                    color: ((draft.splitMode === 'line') ? 'line' : 'sep') === value ? '#0f9d6e' : 'inherit',
                    border: 'none', background: 'transparent',
                  },
                }, label)) : null,
                h('button', {
                  style: { ...S.btn, padding: '1px 8px', fontSize: '12px', border: 'none', background: 'transparent', color: '#0f9d6e' },
                  title: '把这一种模式的样例填进输入框',
                  onClick: () => setDraft({ ...draft, content: meta.sample }),
                }, '填入示例'))),
            h('textarea', {
              style: { ...S.area, minHeight: '120px', fontFamily: mode === 'pool' ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : 'inherit' },
              value: draft.content,
              placeholder: mode === 'reuse'
                ? '链接：https://pan.quark.cn/s/xxxx?pwd=abcd\n提取码：abcd\n有效期 7 天，过期联系我补。'
                : (splitByLine
                  ? 'CARD-A1B2-C3D4\nCARD-E5F6-G7H8\n（一行一条，直接粘贴）'
                  : '链接：https://pan.quark.cn/s/aaaa?pwd=1111\n提取码：1111\n---\n链接：https://pan.quark.cn/s/bbbb?pwd=2222\n提取码：2222'),
              onChange: (e) => setDraft({ ...draft, content: e.target.value }),
            }),
            mode === 'pool'
              ? h('div', { style: { ...tiny, marginTop: '6px', color: blocks.length ? '#0f9d6e' : undefined } },
                blocks.length ? `已识别 ${blocks.length} 条库存，每单消耗 1 条` : '还没有识别到库存：用单独一行 --- 分隔每一条')
              : h('div', { style: { ...tiny, marginTop: '6px' } }, '所有订单都发这一段，内容不会被消耗。'))
          : h('div', { style: { border: '1px dashed rgba(127,127,127,.35)', borderRadius: '10px', padding: '12px', marginBottom: '4px' } },
            h('div', { style: { fontSize: '13px', fontWeight: 600, marginBottom: '6px' } }, '夸克网盘 · 自动生成'),
            h('div', { style: tiny }, '每笔订单调用内置的 quarkclouddrive 技能：新建分享链接，有效期 7 天、单次访问，然后把链接和提取码发给买家。'),
            h('div', { style: { ...tiny, marginTop: '6px' } }, '需要本机已配置夸克网盘 CLI 的登录态；生成失败时订单会标记为「生成失败」并保留原因，不会当作已发货。')),

        h('div', { style: { marginTop: '14px' } },
          h('div', { style: { ...S.label, marginBottom: '6px' } }, '买家会收到'),
          h('div', {
            style: {
              border: '1px solid rgba(127,127,127,.2)', borderRadius: '12px', borderTopLeftRadius: '4px',
              padding: '10px 12px', fontSize: '13px', lineHeight: 1.6, whiteSpace: 'pre-wrap',
              background: 'rgba(127,127,127,.08)', maxWidth: '92%', wordBreak: 'break-word',
            },
          }, previewText)),

        h('div', { style: { marginTop: '14px', display: 'flex', gap: '8px', alignItems: 'center' } },
          h('button', {
            style: { ...S.btn, background: '#0f9d6e', color: '#fff', border: 'none', padding: '7px 18px', fontWeight: 600 },
            onClick: saveCard,
            disabled: !!busy,
          }, busy === 'add' ? '保存中…' : (isEditing ? '保存修改' : '添加卡券')),
          h('span', { style: tiny }, '一个商品只绑一张启用的卡券')))

      const list = h('div', { style: { flex: '1 1 340px', minWidth: '300px' } },
        h('div', { style: { ...S.muted, marginBottom: '8px' } }, cards.length ? `${cards.length} 张卡券` : '还没有卡券'),
        cards.length === 0
          ? h('div', { style: { ...panel, textAlign: 'center', padding: '28px 16px' } },
            h('div', { style: { fontSize: '13px', marginBottom: '6px' } }, '还没有配置发货内容'),
            h('div', { style: tiny }, '先选一个商品，再把网盘链接粘到右边。一条链接就能开始自动发货。'))
          : cards.map((c) => h('div', {
            key: c.id,
            style: {
              ...panel, padding: '12px 14px', marginBottom: '8px',
              borderLeft: `3px solid ${c.enabled ? '#0f9d6e' : 'rgba(127,127,127,.35)'}`,
              opacity: c.enabled ? 1 : 0.7,
            },
          },
            h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '8px', marginBottom: '6px' } },
              h('div', { style: { flex: 1, fontWeight: 600, fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: c.item_id },
                titleOf(c.item_id)),
              h('span', { style: { ...tiny, flex: 'none' } }, MODES[c.mode] ? MODES[c.mode].name : '池型')),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
              h('div', { style: { flex: 1, minWidth: 0 } },
                h('div', { style: { fontSize: '12px', opacity: 0.75, marginBottom: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: c.content || '' },
                  c.mode === 'generate' ? '每单调用网盘技能生成新链接' : (String(c.content || '').split(/\r?\n/)[0] || '（内容为空）')),
                h('div', { style: { ...tiny, marginBottom: '4px' } }, c.spec_value ? `规格 ${c.spec_value}` : '通用（不限规格）'),
                stockCell(c)),
              h('div', { style: { display: 'flex', gap: '4px', flex: 'none' } },
                h('button', { style: { ...S.btn, padding: '3px 8px', fontSize: '12px' }, onClick: () => onEdit(c) }, '编辑'),
                h('button', {
                  style: {
                    ...S.btn, padding: '3px 8px', fontSize: '12px',
                    color: c.enabled ? '#d97706' : '#16a34a',
                    borderColor: c.enabled ? 'rgba(217,119,6,.35)' : 'rgba(22,163,74,.35)',
                  },
                  onClick: () => onToggle(c),
                }, c.enabled ? '停用' : '启用'),
                h('button', { style: { ...S.btn, padding: '3px 8px', fontSize: '12px', color: '#dc2626', borderColor: 'rgba(220,38,38,.35)' }, onClick: () => onRemove(c) }, '删除'))))))

      return h('div', { style: { display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'flex-start' } },
        list,
        h('div', { style: { flex: '1 1 380px', minWidth: '320px' } }, editor))
    }

    function DeliveriesTab(props) {
      const { deliveries, onDetail, pager, onPage } = props
      const note = h('div', { style: { ...S.muted, marginBottom: '10px', padding: '8px 12px', borderRadius: '8px', background: 'rgba(127,127,127,.06)' } },
        '这里只显示插件自动发货发出的消息；你在闲鱼 App 里手动发出的消息不在其中。点任意一行看订单详情。')
      if (!deliveries.length) return h('div', null, note, h('div', { style: S.empty }, '暂无发货记录'))
      return h('div', null, note,
        h('div', { style: S.tableWrap },
          h('div', { style: { ...S.row(7), ...S.th } },
            h('span', null, '订单号'), h('span', null, '买家'), h('span', null, '商品'),
            h('span', null, '金额'), h('span', null, '结果'), h('span', null, '内容'), h('span', null, '时间')),
          deliveries.map((d) =>
            h('div', {
              key: d.id,
              style: { ...S.row(7), cursor: d.order_no ? 'pointer' : 'default' },
              title: d.content ? `发货内容：${d.content}` : '',
              onClick: () => d.order_no && onDetail && onDetail({ order_no: d.order_no }),
            },
              h('span', { style: S.mono, title: d.order_no }, d.order_no),
              h('span', { title: d.buyer_id || '' }, d.buyer_id || '-'),
              h('span', { title: d.item_title || d.delivery_item_id || '' }, d.item_title || d.delivery_item_id || '-'),
              h('span', null, d.amount ? `¥${d.amount}` : '-'),
              h('span', { title: d.error || '' },
                h('span', { style: S.tag(d.send_state) }, d.send_state),
                d.error ? h('div', { style: { fontSize: '11px', color: '#dc2626', marginTop: '2px', whiteSpace: 'normal' } }, failText(d.error)) : null),
              h('span', { style: { ...S.mono, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, d.content),
              h('span', { style: { fontSize: '12px', opacity: 0.8 } }, d.created_at)
            )
          ),
          pager && pager.maxPage > 1
            ? h(Pager, { page: pager.page, maxPage: pager.maxPage, total: pager.total, unit: '条', onChange: onPage })
            : null
          )
      )
    }

    // 商品页：一条记录三件事——平台是什么样、本地配齐没有、要不要处理。
    // 以前是「在售商品网格 + 内存 join」：孤儿商品（本地有平台没有）静默消失，
    // 草稿看不见，缺配置看不见，分页写死 12 个。
    function ProductsTab({ onOpen }) {
      const [state, setState] = useState({ loading: true, error: '', items: [], counts: {}, platformError: '' })
      const [filter, setFilter] = useState('all')
      const [query, setQuery] = useState('')
      const PAGE = 20
      const [page, setPage] = useState(1)

      // refresh=true 才去拉平台（2-5 秒）；平时吃服务端 60 秒缓存，切页签秒开。
      const load = (refresh) => {
        setState((s) => ({ ...s, loading: true, error: '' }))
        rpc({ op: 'products', refresh: Boolean(refresh) }, 90000)
          .then((d) => setState({
            loading: false, error: '', items: d.items || [], counts: d.counts || {}, platformError: d.platformError || '',
          }))
          .catch((err) => setState({ loading: false, error: String(err.message || err), items: [], counts: {}, platformError: '' }))
      }
      useEffect(() => { load(false) }, [])

      const c = state.counts || {}
      const chips = [
        { key: 'all', label: '全部', n: c.all },
        { key: 'online', label: '在售', n: c.online },
        { key: 'risk', label: '待完善', n: c.risk },
        { key: 'offline', label: '已下架', n: c.offline },
        { key: 'draft', label: '草稿', n: c.draft },
        { key: 'failed', label: '发布失败', n: c.failed },
      ]
      const q = query.trim().toLowerCase()
      const rows = state.items.filter((r) => {
        if (q && !String(r.title || '').toLowerCase().includes(q) && !String(r.itemId || '').includes(q)) return false
        // 筛选口径由服务端 lib/product-filter.js 统一计算后随行下发：
        // 前端只认 filters，不再自己根据 statusCode / statusText 重判。
        return filter === 'all' || Boolean(r.filters[filter])
      })
      const maxPage = Math.max(Math.ceil(rows.length / PAGE), 1)
      const safePage = Math.min(page, maxPage)
      const paged = rows.slice((safePage - 1) * PAGE, safePage * PAGE)

      const healthTag = (r) => {
        if (r.kind === 'draft') {
          const tone = r.status === 'failed' ? 'bad' : (r.status === 'submitted' ? 'ok' : '')
          return h('span', { style: S.tag(tone) }, r.statusText)
        }
        if (r.orphan) return h('span', { style: S.tag() }, '平台上已找不到')
        if (!r.health) return null
        const miss = Array.isArray(r.health.missing) ? r.health.missing : []
        const text = r.health.level === 'g'
          ? (r.goodsType === 'virtual' ? '发货就绪' : '资料齐全')
          : ('缺 ' + miss.length + ' 项')
        return h('span', {
          title: miss.length ? miss.map((m) => m.label || m.code).join('、') : '',
          style: S.tag(r.health.level === 'g' ? 'ok' : (r.health.level === 'r' ? 'bad' : 'warn')),
        }, text)
      }

      return h('div', null,
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '10px' } },
          chips.map((x) => h('button', {
            key: x.key,
            style: {
              ...S.btn,
              padding: '4px 12px',
              fontSize: '12.5px',
              borderRadius: '999px',
              ...(filter === x.key ? { background: 'rgba(15,157,110,.14)', borderColor: 'rgba(15,157,110,.5)', color: '#0f9d6e', fontWeight: 600 } : {}),
            },
            onClick: () => { setFilter(x.key); setPage(1) },
          }, x.n === undefined ? x.label : (x.label + ' ' + x.n))),
          h('span', { style: { flex: 1 } }),
          h('input', {
            style: { ...S.input, width: '180px', flex: 'none' },
            placeholder: '搜标题 / 商品 ID',
            value: query,
            onChange: (e) => { setQuery(e.target.value); setPage(1) },
          }),
          h('button', { style: S.btn, disabled: state.loading, onClick: () => load(true) }, state.loading ? '读取中…' : '同步平台'),
          h('span', { style: { ...S.muted, fontSize: '12px' } }, '实物：人工回复/发货 · 虚拟：网盘与 AI')),

        state.platformError
          ? h('div', { style: { ...S.muted, marginBottom: '8px', color: '#d97706' } }, ('平台商品读取失败：' + state.platformError + '（下面只显示本地记录与草稿）'))
          : null,
        state.error ? h('div', { style: { color: '#dc2626', fontSize: '13px', marginBottom: '8px' } }, state.error) : null,

        rows.length === 0
          ? h('div', { style: S.empty }, state.loading ? '读取中…' : '没有匹配的商品')
          : h('div', null,
            h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '12px' } },
              paged.map((r) => h('div', {
                key: r.key || r.itemId,
                style: {
                  border: '1px solid rgba(127,127,127,.22)', borderRadius: '12px', overflow: 'hidden',
                  background: 'rgba(127,127,127,.04)', cursor: 'pointer', display: 'flex', flexDirection: 'column',
                },
                onClick: () => onOpen(r),
              },
                h('div', { style: { aspectRatio: '1 / 1', background: 'rgba(127,127,127,.12)', overflow: 'hidden', position: 'relative' } },
                  r.image
                    ? h('img', { src: r.image, alt: r.title || '', loading: 'lazy', style: { width: '100%', height: '100%', objectFit: 'cover', display: 'block', opacity: r.kind === 'draft' ? 0.75 : 1 } })
                    : h('div', { style: { height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: 0.35, fontSize: '22px' } },
                      r.kind === 'draft' ? '稿' : '无图'),
                  r.kind === 'draft'
                    ? h('span', { style: { position: 'absolute', left: '8px', top: '8px', ...S.tag(r.status === 'failed' ? 'bad' : (r.status === 'submitted' ? 'ok' : '')), background: 'rgba(0,0,0,.55)', border: 'none', color: '#fff' } }, r.statusText)
                    : null,
                  r.orphan
                    ? h('span', { style: { position: 'absolute', left: '8px', top: '8px', ...S.tag('warn'), background: 'rgba(0,0,0,.6)', border: 'none', color: '#fff' } }, '平台上已找不到')
                    : (r.health
                      ? h('span', {
                        title: (r.health.missing || []).map((m) => m.label || m.code).join('、'),
                        style: {
                          position: 'absolute', right: '8px', top: '8px',
                          ...S.tag(r.health.level === 'g' ? 'ok' : (r.health.level === 'r' ? 'bad' : 'warn')),
                          background: 'rgba(0,0,0,.55)', border: 'none', color: '#fff', maxWidth: '62%',
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        },
                      },
                        r.health.level === 'g'
                          ? (r.goodsType === 'virtual' ? '发货就绪' : '资料齐全')
                          : ((r.health.missing || [])[0]?.label || ('缺 ' + (r.health.missing || []).length + ' 项')))
                      : null)),
                h('div', { style: { padding: '10px 12px', display: 'flex', flexDirection: 'column', flex: 1 } },
                  h('div', { style: { fontSize: '13px', fontWeight: 600, lineHeight: 1.35, height: '2.7em', overflow: 'hidden' } }, r.title || '(无标题)'),
                  h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto', paddingTop: '8px' } },
                    h('span', { style: { color: '#ff5000', fontWeight: 700, fontSize: '15px', fontVariantNumeric: 'tabular-nums' } }, r.price ? ('¥' + r.price) : '面议'),
                    h('span', { style: { fontSize: '11.5px', opacity: 0.55, textAlign: 'right', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '55%' } },
                      r.kind === 'draft'
                        ? (r.error ? '失败' : (r.meta ? '编辑于 ' + String(r.meta).slice(5, 16) : '草稿'))
                        : (r.tags && r.tags.length ? r.tags[0] : (r.statusText || '')))),
                  r.kind === 'item'
                    ? h('div', { style: { display: 'flex', gap: '6px', marginTop: '6px', flexWrap: 'wrap' } },
                      h('span', { style: S.tag(r.goodsType === 'virtual' ? 'warn' : '') }, r.goodsType === 'virtual' ? '虚拟' : '实物'),
                      r.health && r.health.level !== 'g'
                        ? (r.health.missing || []).slice(0, 2).map((m) => h('span', { key: m.code, style: S.tag('warn') }, m.label || m.code))
                        : null)
                    : null,
                  r.kind === 'draft'
                    ? h('div', { style: { display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' } },
                      h('span', { style: S.tag() }, r.error ? String(r.error).slice(0, 24) : '待发布'))
                    : h('div', { style: { display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' } },
                      r.orphan
                        ? h('span', { key: 'o', style: S.tag('warn') }, '本地还有配置，平台上没了')
                        : (r.health && r.health.level === 'g'
                          ? h('span', { key: 'ok', style: S.tag('ok') }, r.goodsType === 'virtual' ? '发货已配置' : '资料已填写')
                          : null)))))),
            maxPage > 1 ? h(Pager, { page: safePage, maxPage, total: rows.length, unit: '个', onChange: setPage }) : null),
        h('div', { style: { marginTop: '14px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
          h('span', { style: { ...S.muted, fontSize: '12px' } }, '发布不是主流程；日常上新推荐在闲鱼 App 操作。'),
          h('button', { style: { ...S.btn, opacity: 0.78 }, onClick: () => onOpen({ kind: 'new' }) }, '发布新商品（可选）')))
    }

    // 商品详情：四段式，一段一个职责。
    //  ① 平台只读（多图 + 完整描述 + 写操作）  ② 本地可改  ③ 缺什么  ④ 关联
    function ProductDialog({ row, services, onClose, onChanged, onNotice }) {
      const itemId = row.itemId || ''
      const [state, setState] = useState({ loading: true, error: '', data: null })
      const [cfg, setCfg] = useState({ goodsType: 'physical', serviceId: 0, minPrice: '', maxDiscount: '', knowledge: '', skills: '', aiEnabled: false })
      const [busy, setBusy] = useState('')
      const [priceEdit, setPriceEdit] = useState('')
      const [activeImg, setActiveImg] = useState(0)
      const [descOpen, setDescOpen] = useState(false)
      const [descEditing, setDescEditing] = useState(false)
      const [descEdit, setDescEdit] = useState('')
      const [descEditH, setDescEditH] = useState('220px')
      const [zoom, setZoom] = useState('')

      const load = (refresh) => {
        if (!itemId) return
        setState((s) => ({ ...s, loading: true, error: '' }))
        rpc({ op: 'productDetail', itemId, refresh: Boolean(refresh) }, 60000)
          .then((d) => {
            setState({ loading: false, error: d.ok === false ? String(d.error || '读取失败') : '', data: d })
            const c = d.config || {}
            setCfg({
              goodsType: c.goods_type === 'virtual' ? 'virtual' : 'physical',
              serviceId: Number(c.service_id) || 0,
              minPrice: c.min_price ? String(c.min_price) : '',
              maxDiscount: c.max_discount ? String(c.max_discount) : '',
              knowledge: String(c.knowledge || ''),
              skills: String(c.skills || ''),
              aiEnabled: c.ai_enabled === 1,
              version: Number(c.version) || 0,
            })
          })
          .catch((err) => setState({ loading: false, error: String(err.message || err), data: null }))
      }
      useEffect(() => { load(false) }, [itemId])

      const save = async () => {
        setBusy('save')
        try {
          await rpc({
            op: 'updateItem',
            itemId,
            expectVersion: cfg.version,
            patch: {
              goodsType: cfg.goodsType === 'virtual' ? 'virtual' : 'physical',
              serviceId: Number(cfg.serviceId) || 0,
              minPrice: cfg.minPrice === '' ? 0 : Number(cfg.minPrice),
              maxDiscount: cfg.maxDiscount === '' ? 0 : Number(cfg.maxDiscount),
              knowledge: cfg.knowledge,
              aiEnabled: cfg.goodsType === 'virtual' && cfg.aiEnabled ? 1 : 0,
              title: row.title || '',
            },
          })
          onNotice && onNotice('商品配置已保存')
          onChanged && onChanged()
          load(false)
        } catch (err) {
          const msg = String(err.message || err)
          onNotice && onNotice(msg.includes('VERSION_CONFLICT') || msg.includes('重新加载') ? '别人先改了，已重新加载' : msg)
          if (msg.includes('重新加载')) load(false)
        } finally { setBusy('') }
      }

      const platform = state.data && state.data.detail
      const health = (state.data && state.data.health) || {}
      const missing = health.missing || []
      const missingLabels = (health.missing || []).map((m) => (typeof m === 'string' ? m : (m.label || m.code)))
      // 健康检查三项：卡券 / 客服 / 底线。网盘是可选的，不算缺。
      const card = { border: '1px solid rgba(127,127,127,.16)', borderRadius: '12px', marginBottom: '12px', overflow: 'hidden' }
      const head = (n, title, hint, right) => h('div', {
        style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '9px 14px', background: 'rgba(127,127,127,.05)' },
      },
        h('span', { style: { width: '18px', height: '18px', borderRadius: '50%', background: 'rgba(127,127,127,.4)', color: '#fff', fontSize: '11px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' } }, String(n)),
        h('span', { style: { fontSize: '13px', fontWeight: 700 } }, title),
        h('span', { style: { fontSize: '11.5px', opacity: 0.5 } }, hint || ''),
        h('span', { style: { flex: 1 } }),
        right || null)

      // 平台数据区：多图轮播（大图 + 缩略图）、完整描述、真实写操作。
      const platformBody = (p) => {
        const imgs = (p.images || []).filter(Boolean)
        const big = imgs.length ? imgs[Math.min(activeImg, imgs.length - 1)] : ''
        return [
          h('div', { key: 'head', style: { display: 'flex', gap: '14px' } },
            imgs.length
              ? h('div', { style: { width: '200px', flex: 'none' } },
                h('img', {
                  src: big, alt: '', onClick: () => setZoom(big),
                  style: { width: '100%', aspectRatio: '1 / 1', objectFit: 'cover', borderRadius: '10px', display: 'block', cursor: 'zoom-in' },
                }),
                h('div', { style: { fontSize: '11px', opacity: 0.45, marginTop: '4px', textAlign: 'center' } },
                  ('第 ' + (Math.min(activeImg, imgs.length - 1) + 1) + ' / ' + imgs.length + ' 张 · 点图放大')))
              : h('div', {
                style: {
                  width: '200px', aspectRatio: '1 / 1', borderRadius: '10px', background: 'rgba(127,127,127,.12)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: 0.4, flex: 'none',
                },
              }, '无图'),
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap' } },
                h('span', { style: { color: '#ff5000', fontSize: '20px', fontWeight: 700 } }, p.price ? ('¥' + p.price) : '面议'),
                h('span', { style: S.tag(p.statusCode === '0' ? 'ok' : '') }, p.status || '未知状态'),
                p.categoryName ? h('span', { style: S.tag() }, p.categoryName) : null),
              h('div', { style: { display: 'flex', gap: '18px', marginTop: '8px', fontSize: '12px' } },
                [['浏览', p.browseCount], ['想要', p.wantCount], ['库存', p.quantity], ['收藏', p.collectCount]]
                  .map(([k, v]) => h('div', { key: k },
                    h('div', { style: { fontWeight: 700, fontVariantNumeric: 'tabular-nums' } }, String(v ?? 0)),
                    h('div', { style: { opacity: 0.5, fontSize: '11px' } }, k)))),
              h('div', { style: { fontSize: '11.5px', opacity: 0.5, marginTop: '8px' } },
                [p.sellerNick, p.sellerCity, p.itemId ? ('ID ' + p.itemId) : ''].filter(Boolean).join(' · ')))),
          h('div', { key: 'desc', style: { marginTop: '12px' } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' } },
              h('span', { style: { fontSize: '11.5px', opacity: 0.5 } },
                descEditing ? ('编辑描述 · ' + descEdit.length + ' / 5000') : '商品描述'),
              h('span', { style: { flex: 1 } }),
              descEditing
                ? [
                  h('button', { key: 'c', style: { ...S.btn, padding: '2px 8px', fontSize: '11.5px' }, onClick: () => { setDescEditing(false); setDescEdit(String(p.description || '')) } }, '取消'),
                  h('button', {
                    key: 's',
                    style: { ...S.btn, padding: '2px 8px', fontSize: '11.5px', background: '#0f9d6e', color: '#fff', border: 'none' },
                    disabled: busy === 'desc',
                    onClick: async () => {
                      if (descEdit === String(p.description || '')) { setDescEditing(false); return }
                      if (!window.confirm('确认修改商品描述？这是真实写操作，买家会立刻看到新描述。')) return
                      setBusy('desc')
                      try {
                        await rpc({ op: 'itemUpdate', itemId, patch: { desc: descEdit } }, 60000)
                        onNotice && onNotice('描述已更新')
                        setDescEditing(false)
                        load(true)
                      } catch (err) { onNotice && onNotice('改描述失败：' + String(err.message || err)) } finally { setBusy('') }
                    },
                  }, busy === 'desc' ? '保存中…' : '保存描述'),
                ]
                : h('button', {
                  key: 'e',
                  style: { ...S.btn, padding: '2px 8px', fontSize: '11.5px' },
                  disabled: p.statusCode !== '0',
                  title: p.statusCode !== '0' ? '只有在售商品能改' : '',
                  onClick: () => { setDescEdit(String(p.description || '')); setDescEditing(true) },
                }, '编辑描述')),
            descEditing
              ? h('div', null,
                h('textarea', {
                  style: {
                    ...S.area,
                    minHeight: '220px',
                    height: descEditH,
                    resize: 'vertical',
                    lineHeight: 1.65,
                    fontSize: '13px',
                  },
                  value: descEdit,
                  onChange: (e) => setDescEdit(e.target.value),
                }),
                h('div', { style: { display: 'flex', gap: '8px', marginTop: '4px', alignItems: 'center' } },
                  h('button', {
                    style: { ...S.btn, padding: '2px 8px', fontSize: '11.5px' },
                    onClick: () => setDescEditH(descEditH === '220px' ? '65vh' : '220px'),
                  }, descEditH === '220px' ? '放大编辑' : '缩小'),
                  h('span', { style: { fontSize: '11px', opacity: 0.45 } }, '也可以直接拖右下角调高度')))
              : h('div', {
                style: {
                  fontSize: '13px', lineHeight: 1.7, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                  maxHeight: descOpen ? 'none' : '7.2em', overflow: 'hidden',
                  padding: '8px 10px', borderRadius: '8px', background: 'rgba(127,127,127,.06)',
                },
              }, String(p.description || '（平台没有描述）')),
            !descEditing && String(p.description || '').length > 120
              ? h('button', {
                style: { ...S.btn, padding: '2px 8px', fontSize: '11.5px', marginTop: '4px' },
                onClick: () => setDescOpen(!descOpen),
              }, descOpen ? '收起' : '展开全部')
              : null),
          imgs.length > 1
            ? h('div', { key: 'gal', style: { marginTop: '12px' } },
              h('div', { style: { fontSize: '11.5px', opacity: 0.5, marginBottom: '4px' } }, ('全部图片（' + imgs.length + ' 张）')),
              h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
                imgs.map((u, i) => h('img', {
                  key: u + i, src: u, alt: '', onClick: () => setActiveImg(i),
                  style: {
                    width: '56px', height: '56px', objectFit: 'cover', borderRadius: '6px', cursor: 'pointer',
                    border: i === Math.min(activeImg, imgs.length - 1) ? '2px solid #0f9d6e' : '2px solid rgba(127,127,127,.25)',
                    opacity: i === Math.min(activeImg, imgs.length - 1) ? 1 : 0.7,
                  },
                }))))
            : null,
          h('div', { key: 'ops', style: { display: 'flex', gap: '8px', marginTop: '12px', flexWrap: 'wrap' } },
            h('input', {
              style: { ...S.input, width: '100px', flex: 'none' },
              placeholder: '新价格',
              value: priceEdit,
              onChange: (e) => setPriceEdit(e.target.value.replace(/[^0-9.]/g, '')),
            }),
            h('button', {
              style: S.btn,
              disabled: !priceEdit || busy === 'price' || p.statusCode !== '0',
              title: p.statusCode !== '0' ? '只有在售商品能改价' : '',
              onClick: async () => {
                if (!window.confirm('确认把价格改成 ¥' + priceEdit + '？这是真实写操作。')) return
                setBusy('price')
                try {
                  await rpc({ op: 'itemUpdate', itemId, patch: { price: Number(priceEdit) } }, 60000)
                  setPriceEdit('')
                  onNotice && onNotice('价格已更新')
                  load(true)
                } catch (err) { onNotice && onNotice('改价失败：' + String(err.message || err)) } finally { setBusy('') }
              },
            }, '改价格'),
            h('button', {
              style: S.btn,
              disabled: busy === 'polish' || p.statusCode !== '0',
              onClick: async () => {
                setBusy('polish')
                try {
                  await rpc({ op: 'itemPolish', itemId }, 60000)
                  onNotice && onNotice('已擦亮')
                } catch (err) { onNotice && onNotice('擦亮失败：' + String(err.message || err)) } finally { setBusy('') }
              },
            }, '擦亮'),
            h('button', {
              style: { ...S.btn, color: '#dc2626' },
              disabled: busy === 'delist' || p.statusCode !== '0',
              onClick: async () => {
                if (!window.confirm('确认下架这个商品？下架后要上架得去闲鱼 App 操作。')) return
                setBusy('delist')
                try {
                  await rpc({ op: 'itemDelist', itemId }, 60000)
                  onNotice && onNotice('已下架')
                  load(true)
                } catch (err) { onNotice && onNotice('下架失败：' + String(err.message || err)) } finally { setBusy('') }
              },
            }, '下架')),
          h('div', { key: 'tip', style: { fontSize: '11.5px', opacity: 0.5, marginTop: '8px' } },
            '编辑走闲鱼接口，都是真实写操作。已下架商品不能改——编辑会把它在平台上静默重新上架。'),
        ]
      }

      return h('div', { style: S.mask, onClick: onClose },
        h('div', {
          style: { ...S.modal, width: 'min(780px, 94vw)', maxHeight: '88vh', display: 'flex', flexDirection: 'column', textAlign: 'left', padding: '16px 18px' },
          onClick: (e) => e.stopPropagation(),
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' } },
            h('h3', { style: { ...S.title, fontSize: '16px', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
              ('商品详情 · ' + (row.title || itemId))),
            h('button', { style: S.btn, onClick: onClose }, '关闭')),

          h('div', { style: { overflow: 'auto', flex: 1 } },
            state.loading && !state.data ? h('div', { style: S.empty }, '读取中…')
              : state.error ? h('div', { style: { color: '#dc2626', fontSize: '13px' } }, state.error)
                : [
                  h('div', { key: 'p', style: card },
                    head(1, '平台数据', '只读' + (state.data && state.data.detailSource === 'cache' ? ' · 缓存' : ''),
                      h('button', { style: { ...S.btn, padding: '3px 10px', fontSize: '12px' }, disabled: state.loading, onClick: () => load(true) }, '刷新')),
                    h('div', { style: { padding: '14px' } },
                      platform ? platformBody(platform) : h('div', { style: { ...S.muted } }, '平台数据读取失败，只剩本地配置'))),
                  h('div', { key: 'c', style: card },
                    head(2, '本地配置', '一次提交所有字段'),
                    h('div', { style: { padding: '14px' } },
                      h('div', null,
                        h('label', { style: S.label }, '商品类型'),
                        h('select', {
                          style: { ...S.input, maxWidth: '320px' },
                          value: cfg.goodsType,
                          onChange: (e) => {
                            const goodsType = e.target.value === 'virtual' ? 'virtual' : 'physical'
                            setCfg({ ...cfg, goodsType, aiEnabled: goodsType === 'virtual' ? cfg.aiEnabled : false })
                          },
                        },
                          h('option', { value: 'physical' }, '实物商品（人工聊天 / 闲鱼 App 发货）'),
                          h('option', { value: 'virtual' }, '虚拟商品（可用网盘 / 卡券 / AI）')),
                        h('div', { style: { fontSize: '11.5px', opacity: 0.55, marginTop: '4px' } },
                          cfg.goodsType === 'virtual'
                            ? '虚拟商品才允许 AI、网盘和自动发货；AI 还受客服总开关与单商品开关双重控制。'
                            : '实物商品不会接入 AI，也不会进入自动发货；下单后由你在闲鱼 App 人工发货。')),
                      cfg.goodsType === 'virtual' ? h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 14px', marginTop: '12px' } },
                        h('div', null,
                          h('label', { style: S.label }, '绑定客服（AI 必须显式绑定）'),
                          h('select', {
                            style: S.input,
                            value: String(cfg.serviceId || 0),
                            onChange: (e) => setCfg({ ...cfg, serviceId: Number(e.target.value) }),
                          },
                            h('option', { value: '0' }, '不绑定（不自动回复）'),
                            (services || []).map((s) => h('option', { key: s.id, value: String(s.id) }, s.name)))),
                        h('div', null,
                          h('label', { style: S.label }, 'AI 自动回复'),
                          h('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', paddingTop: '8px' } },
                            h('input', { type: 'checkbox', checked: cfg.aiEnabled, onChange: (e) => setCfg({ ...cfg, aiEnabled: e.target.checked }) }),
                            '为该虚拟商品开启'))) : null,
                      h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 14px', marginTop: '12px' } },
                        h('div', null,
                          h('label', { style: S.label }, '议价底线（元）'),
                          h('input', {
                            style: S.input, placeholder: '留空 = 不设底线', value: cfg.minPrice,
                            onChange: (e) => setCfg({ ...cfg, minPrice: e.target.value.replace(/[^0-9]/g, '') }),
                          }),
                          h('div', { style: { fontSize: '11px', opacity: 0.5, marginTop: '3px' } }, 'AI 开启时用于约束报价；0 = 不设')),
                        h('div', null,
                          h('label', { style: S.label }, '最大让价（元）'),
                          h('input', {
                            style: S.input, placeholder: '可留空', value: cfg.maxDiscount,
                            onChange: (e) => setCfg({ ...cfg, maxDiscount: e.target.value.replace(/[^0-9]/g, '') }),
                          }))),
                      h('label', { style: { ...S.label, marginTop: '12px' } }, '商品资料（实物用于聊天时查用，虚拟用于 AI）'),
                      h('textarea', {
                        style: { ...S.input, minHeight: '90px', resize: 'vertical', lineHeight: 1.6 },
                        value: cfg.knowledge,
                        onChange: (e) => setCfg({ ...cfg, knowledge: e.target.value }),
                      }),
                      h('div', { style: { fontSize: '11.5px', opacity: 0.55, marginTop: '4px' } },
                        '建议写清成色、尺码、瑕疵、配件、购买来源与发货方式；AI 只会在虚拟商品上使用这份资料。'),
                      h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: '10px' } },
                        h('button', {
                          style: { ...S.btn, background: '#0f9d6e', color: '#fff', border: 'none', fontWeight: 600 },
                          disabled: busy === 'save',
                          onClick: save,
                        }, busy === 'save' ? '保存中…' : '保存配置')))),
                  h('div', { key: 'h', style: card },
                    head(3, '准备情况', '按商品类型检查'),
                    h('div', { style: { padding: '10px 14px' } },
                      (() => {
                        const checks = health.checks || {}
                        const rows = cfg.goodsType === 'virtual'
                          ? [
                            { key: 'delivery', ok: Boolean(checks.delivery), label: '虚拟发货已配置（网盘映射或卡券）', fix: '去「网盘」映射这个虚拟商品' },
                            { key: 'knowledge', ok: Boolean(checks.knowledge), label: '商品资料已填写', fix: '补充成色/规格/交付说明' },
                            { key: 'service', ok: Boolean(checks.service), label: '已绑定客服', fix: '在上面选择客服', optional: true },
                            { key: 'ai', ok: Boolean(checks.ai), label: '该商品已开 AI（还需客服总开关）', fix: '勾选上面的 AI 自动回复', optional: true },
                            { key: 'floorPrice', ok: Boolean(checks.floorPrice), label: '议价底线（可选）', fix: '', optional: true },
                          ]
                          : [
                            { key: 'knowledge', ok: Boolean(checks.knowledge), label: '商品资料已填写（人工回复时可直接查用）', fix: '补充成色、尺码、瑕疵、配件与发货方式' },
                            { key: 'floorPrice', ok: Boolean(checks.floorPrice), label: '议价底线（可选，人工议价参考）', fix: '', optional: true },
                          ]
                        if (!state.data) return h('div', { style: { fontSize: '12.5px', opacity: 0.5 } }, '读取中…')
                        return rows.map((row) => h('div', {
                          key: row.key,
                          style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '5px 0', fontSize: '13px' },
                        },
                          h('span', {
                            style: {
                              width: '7px', height: '7px', borderRadius: '50%', flex: 'none',
                              background: row.ok ? '#0f9d6e' : (row.optional ? 'rgba(127,127,127,.5)' : '#dc2626'),
                            },
                          }),
                          h('span', { style: { flex: 1 } }, row.label),
                          row.ok
                            ? h('span', { style: { fontSize: '11px', color: '#0f9d6e' } }, '✓')
                            : (row.fix
                              ? h('span', { style: { fontSize: '11.5px', color: '#d97706' } }, row.fix)
                              : h('span', { style: { fontSize: '11px', opacity: 0.45 } }, '可选'))))
                      })())),
                  h('div', { key: 'r', style: card },
                    head(4, '关联', ''),
                    h('div', { style: { padding: '12px 14px', display: 'flex', gap: '8px', flexWrap: 'wrap', fontSize: '12.5px' } },
                      h('span', { style: S.tag() }, ('发布记录 ' + ((state.data && state.data.drafts && state.data.drafts.length) || 0))),
                      h('span', { style: S.tag() }, ('商品 ID ' + itemId)))),
                ],
          zoom
            ? h('div', {
              style: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2147483000, cursor: 'zoom-out' },
              onClick: (e) => { e.stopPropagation(); setZoom('') },
            }, h('img', { src: zoom, alt: '', style: { maxWidth: '92vw', maxHeight: '92vh', borderRadius: '8px' } }))
            : null))
      )
    }

    // 发布新商品。核心两条：自动存草稿（关掉再回来还在）+ 预检随打随算。
    // draftId：点商品列表里的草稿卡片进来时带上，表单按它恢复，保存时续用同一条草稿。
    function PublishDialog({ onClose, onPublished, onNotice, draftId = 0 }) {
      const [id, setId] = useState(Number(draftId) || 0)
      // 自动存草稿的句柄。必须在下面的「恢复草稿」effect 之前声明——
      // 那段 effect 要写 saveRef.current.id，声明在后面就是 TDZ，组件一挂就抛错。
      const saveRef = useRef({ id: Number(draftId) || 0, timer: null })
      const [restoring, setRestoring] = useState(Boolean(draftId))
      const [f, setF] = useState({
        title: '', desc: '', images: [], price: '', original_price: '',
        delivery: '无需邮寄', post_price: '', cat_id: '', cat_name: '', channel_cat_id: '', tb_cat_id: '',
      })
      const [cat, setCat] = useState({ busy: false, error: '', confidence: null })
      const [pre, setPre] = useState({ ok: false, blocking: [], warning: [] })
      const [busy, setBusy] = useState('')
      const set = (k, v) => setF((cur) => ({ ...cur, [k]: v }))

      // 从草稿进来才读；新建时保持空白。
      useEffect(() => {
        if (!draftId) return undefined
        let alive = true
        rpc({ op: 'draftDetail', id: Number(draftId) }, 20000)
          .then((d) => {
            if (!alive || !d || d.ok === false) return
            const fx = d.fields || {}
            // 只覆盖草稿里有的字段：老草稿可能缺某个键，不能把它清成空串。
            setF((cur) => ({ ...cur, ...fx }))
            // 续用同一条草稿：再保存时是 UPDATE，不是又插一条新的。
            saveRef.current.id = Number(d.id) || 0
            setId(Number(d.id) || 0)
          })
          .catch((err) => onNotice && onNotice('草稿打不开：' + String(err.message || err)))
          .finally(() => { if (alive) setRestoring(false) })
        return () => { alive = false }
      }, [draftId])

      const recompute = (current, draftId) => {
        if (!draftId) {
          setPre({ ok: false, blocking: [{ code: 'title.empty', message: '先填标题和描述' }], warning: [] })
          return
        }
        rpc({ op: 'draftPreflight', id: draftId })
          .then((r) => setPre(r || { ok: false, blocking: [], warning: [] }))
          .catch(() => setPre({ ok: false, blocking: [], warning: [] }))
      }

      // 自动存草稿：800ms 防抖，首次保存拿到 id 之后原地更新。
      const scheduleSave = (next) => {
        if (saveRef.current.timer) clearTimeout(saveRef.current.timer)
        saveRef.current.timer = setTimeout(async () => {
          try {
            const r = await rpc({ op: 'draftSave', id: saveRef.current.id, fields: next })
            if (r && r.id) {
              saveRef.current.id = r.id
              setId((cur) => cur || r.id)
              recompute(next, r.id)
            }
          } catch { /* 自动保存失败不打断输入 */ }
        }, 800)
      }
      const change = (k, v) => {
        const next = { ...f, [k]: v }
        setF(next)
        scheduleSave(next)
      }

      const detectCategory = async () => {
        if (!f.title.trim()) { setCat({ busy: false, error: '先填标题', confidence: null }); return }
        setCat({ busy: true, error: '', confidence: null })
        try {
          const r = await rpc({ op: 'categoryRecommend', title: f.title }, 60000)
          if (!r || !r.catId) { setCat({ busy: false, error: '接口没有返回可用分类', confidence: null }); return }
          const next = {
            ...f, cat_id: r.catId, cat_name: r.catName,
            channel_cat_id: r.channelCatId, tb_cat_id: r.tbCatId || '',
          }
          setF(next)
          setCat({ busy: false, error: '', confidence: r.confidence })
          scheduleSave(next)
        } catch (err) {
          setCat({ busy: false, error: String(err.message || err), confidence: null })
        }
      }

      // 选图：浏览器里 File 没有 path（那是 Electron 的扩展属性），
      // 直接用 file.path 会永远 undefined，选完什么都不发生。这里读成 dataURL 交给后端落盘。
      const addImages = async (e) => {
        const files = Array.from((e.target && e.target.files) || [])
        if (!files.length) return
        const readOne = (file) => new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve({ name: file.name, dataUrl: String(reader.result || '') })
          reader.onerror = () => reject(reader.error || new Error('读取失败'))
          reader.readAsDataURL(file)
        })
        try {
          const picked = await Promise.all(files.map(readOne))
          const incoming = []
          for (const it of picked) {
            if (!it.dataUrl.startsWith('data:image/')) { onNotice && onNotice(`${it.name} 不是图片`); continue }
            // 后端把 dataURL 落盘后返回本地路径；存路径才能被 worker 上传。
            const saved = await rpc({ op: 'saveImage', name: it.name, dataUrl: it.dataUrl }, 60000)
            if (saved && saved.path) incoming.push(saved.path)
          }
          if (!incoming.length) return
          const next = { ...f, images: [...f.images, ...incoming].slice(0, 9) }
          setF(next)
          scheduleSave(next)
        } catch (err) {
          onNotice && onNotice('选图失败：' + String(err.message || err))
        } finally {
          // 允许重复选同一张
          if (e.target) e.target.value = ''
        }
      }

      // 发布前有未配置项时要二次确认。原来的 window.confirm 在 WebView 里可能被
      // 宿主屏蔽（返回 false 或直接不弹），表现为「点发布没反应」——改成内联确认条。
      const [pendingWarn, setPendingWarn] = useState(null)

      const doPublish = async (confirmWarnings) => {
        if (!saveRef.current.id) { onNotice && onNotice('先填点内容'); return }
        setBusy('publish')
        setPendingWarn(null)
        try {
          const r = await rpc({ op: 'draftPublish', id: saveRef.current.id, confirmWarnings: Boolean(confirmWarnings) }, 180000)
          if (r.ok) {
            onNotice && onNotice('已提交到闲鱼，待平台审核')
            onPublished && onPublished(r.itemId)
            onClose()
            return
          }
          if (r.needsConfirm) {
            setPendingWarn(r.warning || [])
            return
          }
          const msg = (r.blocking || []).map((b) => '· ' + b.message).join(NL)
          setPre({ ok: false, blocking: r.blocking || [], warning: r.warning || [] })
          if (r.status === 'unknown') {
            onNotice && onNotice('结果未知：请求超时，商品可能已经发出去了。请先到闲鱼 App 确认，不要直接重试。')
          } else if (msg) {
            onNotice && onNotice('还不能发布：' + ((r.blocking || [])[0] || {}).message)
          }
        } catch (err) {
          onNotice && onNotice('发布出错：' + String(err.message || err))
        } finally { setBusy('') }
      }

      return h('div', { style: S.mask, onClick: onClose },
        h('div', {
          style: { ...S.modal, width: 'min(720px, 94vw)', maxHeight: '90vh', display: 'flex', flexDirection: 'column', textAlign: 'left', padding: '16px 18px' },
          onClick: (e) => e.stopPropagation(),
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' } },
            h('h3', { style: { ...S.title, fontSize: '16px', flex: 1 } }, '发布新商品'),
            h('span', { style: S.tag(id ? 'ok' : '') }, id ? '草稿已保存' : '草稿'),
            h('button', { style: S.btn, onClick: onClose }, '关闭')),
          h('div', { style: { overflow: 'auto', flex: 1 } },
            h('label', { style: S.label }, '标题'),
            h('input', { style: S.input, value: f.title, onChange: (e) => change('title', e.target.value), placeholder: '商品标题' }),
            h('label', { style: { ...S.label, marginTop: '12px' } }, '描述'),
            h('textarea', {
              style: { ...S.input, minHeight: '110px', resize: 'vertical', lineHeight: 1.6 },
              value: f.desc, placeholder: '描述一下宝贝的品牌型号、货品来源…',
              onChange: (e) => change('desc', e.target.value),
            }),
            h('div', { style: { fontSize: '11.5px', opacity: 0.5, textAlign: 'right' } }, (f.desc.length + ' / 1500')),
            h('label', { style: { ...S.label, marginTop: '12px' } }, ('图片（' + f.images.length + ' / 9，第一张是首图）')),
            h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } },
              f.images.map((p, i) => h(ImageThumb, {
                key: p + i,
                path: p,
                index: i,
                removable: true,
                onRemove: (idx) => {
                  const next = { ...f, images: f.images.filter((_, k) => k !== idx) }
                  setF(next)
                  scheduleSave(next)
                },
              }),
              f.images.length < 9 ? h('label', {
                style: { width: '64px', height: '64px', borderRadius: '8px', border: '1.5px dashed rgba(127,127,127,.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '20px', opacity: 0.6 },
              }, '+', h('input', { type: 'file', accept: 'image/*', multiple: true, style: { display: 'none' }, onChange: addImages })) : null),
            h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 14px', marginTop: '12px' } },
              h('div', null,
                h('label', { style: S.label }, '售价（元）'),
                h('input', { style: S.input, value: f.price, onChange: (e) => change('price', e.target.value.replace(/[^0-9.]/g, '')) })),
              h('div', null,
                h('label', { style: S.label }, '原价（可选，须 ≥ 售价）'),
                h('input', { style: S.input, value: f.original_price, onChange: (e) => change('original_price', e.target.value.replace(/[^0-9.]/g, '')) }))),
            h('label', { style: { ...S.label, marginTop: '12px' } }, '发货方式'),
            h('select', { style: S.input, value: f.delivery, onChange: (e) => change('delivery', e.target.value) },
              ['无需邮寄', '包邮', '一口价', '按距离计费', '运费模板'].map((x) => h('option', { key: x, value: x }, x))),
            f.delivery === '一口价'
              ? h('input', { style: { ...S.input, marginTop: '8px', width: '120px' }, placeholder: '运费（元）', value: f.post_price, onChange: (e) => change('post_price', e.target.value.replace(/[^0-9.]/g, '')) })
              : null,
            h('label', { style: { ...S.label, marginTop: '12px' } }, '分类'),
            h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
              h('div', {
                style: { flex: 1, padding: '7px 10px', borderRadius: '8px', border: '1px solid rgba(127,127,127,.25)', fontSize: '13px' },
              }, f.cat_name || '还没确定（发布前必须确定，不会自动兜底）',
                cat.confidence !== null ? h('span', { style: { fontSize: '11px', opacity: 0.5, marginLeft: '8px' } }, ('置信度 ' + cat.confidence)) : null),
              h('button', { style: S.btn, disabled: cat.busy, onClick: detectCategory }, cat.busy ? '识别中…' : '自动识别')),
            cat.error ? h('div', { style: { fontSize: '12px', color: '#d97706', marginTop: '4px' } }, cat.error) : null,
            h('div', { style: { fontSize: '11.5px', opacity: 0.5, marginTop: '4px' } }, '只传标题给平台，不上传图片；不会每打一个字就重传一遍。'),
            // 预检
            h('div', { style: { marginTop: '14px', border: '1px solid rgba(127,127,127,.16)', borderRadius: '10px', padding: '10px 12px' } },
              h('div', { style: { fontSize: '12.5px', fontWeight: 700, marginBottom: '6px' } }, '预检'),
              pre.blocking.length === 0 && pre.warning.length === 0
                ? h('div', { style: { fontSize: '12.5px', opacity: 0.5 } }, '填了内容会实时检查')
                : [
                  pre.blocking.map((b, i) => h('div', { key: 'b' + i, style: { fontSize: '12.5px', color: '#dc2626', padding: '2px 0' } }, ('✕ ' + b.message))),
                  pre.warning.map((w, i) => h('div', { key: 'w' + i, style: { fontSize: '12.5px', color: '#d97706', padding: '2px 0' } }, ('! ' + w.message))),
                ])),
          // 有未配置项时的二次确认（替代 window.confirm，WebView 里更可靠）
          pendingWarn && pendingWarn.length ? h('div', {
            style: {
              marginTop: '10px', padding: '10px 12px', borderRadius: '10px',
              background: 'rgba(217,119,6,.10)', border: '1px solid rgba(217,119,6,.35)',
            },
          },
            h('div', { style: { fontSize: '12.5px', fontWeight: 700, color: '#b45309', marginBottom: '6px' } },
              ('还有 ' + pendingWarn.length + ' 项没配好，确定要发布吗？')),
            pendingWarn.map((w, i) => h('div', { key: 'pw' + i, style: { fontSize: '12px', color: '#92400e', lineHeight: 1.6 } },
              ('· ' + w.message))),
            h('div', { style: { display: 'flex', gap: '8px', marginTop: '8px' } },
              h('button', {
                style: { ...S.btn, background: '#d97706', color: '#fff', border: 'none', fontWeight: 600 },
                disabled: busy === 'publish',
                onClick: () => doPublish(true),
              }, busy === 'publish' ? '发布中…' : '仍然发布'),
              h('button', { style: S.btn, onClick: () => setPendingWarn(null) }, '先去配好')),
          ) : null,
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '12px' } },
            h('span', { style: { fontSize: '11.5px', opacity: 0.5 } },
              (pre.warning.length ? (pre.warning.length + ' 项未配置') : '预检通过')),
            h('span', { style: { flex: 1 } }),
            h('button', { style: S.btn, onClick: onClose }, '存草稿并关闭'),
            h('button', {
              style: { ...S.btn, background: '#0f9d6e', color: '#fff', border: 'none', fontWeight: 600 },
              disabled: busy === 'publish' || !pre.ok,
              onClick: () => doPublish(false),
            }, busy === 'publish' ? '发布中…' : '发布'))))
      )
    }

    function AgentConfigDialog({ item, agents, skills, current, onSave, onClose }) {
      const [agent, setAgent] = useState(current.agentPreset || 'builtin')
      const [aiOn, setAiOn] = useState(current.ai_enabled === 1)
      const [picked, setPicked] = useState(new Set(String(current.skills || '').split(/[,，\s]+/).filter(Boolean)))
      const [busy, setBusy] = useState(false)
      const [skillQuery, setSkillQuery] = useState('')
      const q = skillQuery.trim().toLowerCase()
      const filtered = skills.filter((s) => !q
        || String(s.name || '').toLowerCase().includes(q)
        || String(s.description || '').toLowerCase().includes(q))
      const toggle = (name) => {
        const next = new Set(picked)
        if (next.has(name)) next.delete(name)
        else next.add(name)
        setPicked(next)
      }
      const chip = {
        display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '5px 10px', borderRadius: '8px',
        cursor: 'pointer', border: '1px solid rgba(127,127,127,.3)', fontSize: '13px', background: 'transparent',
      }
      return h('div', { style: S.mask, onClick: onClose },
        h('div', {
          style: { ...S.modal, width: 'min(720px, 92vw)', maxHeight: '84vh', display: 'flex', flexDirection: 'column', textAlign: 'left' },
          onClick: (e) => e.stopPropagation(),
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' } },
            h('h3', { style: { ...S.title, fontSize: '16px', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
              `AI 配置 · ${item.title || item.item_id}`),
            h('button', { style: S.btn, onClick: onClose }, '关闭')),
          h('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', marginBottom: '12px' } },
            h('input', { type: 'checkbox', checked: aiOn, onChange: (e) => setAiOn(e.target.checked) }),
            '为该商品开启 AI 自动回复'),
          h('label', { style: S.label }, 'AGENT'),
          h('select', { style: S.input, value: agent, onChange: (e) => setAgent(e.target.value) },
            h('option', { value: 'builtin' }, '内置客服（插件自带）'),
            agents.map((a) => h('option', { key: a.id, value: a.id }, `${a.name}（${a.id}）`))),
          h('div', { style: { ...S.muted, marginTop: '6px' } }, '需要新的 Agent 可以到「智能体管理」创建，再回这里选择。'),
          h('label', { style: { ...S.label, marginTop: '14px' } }, `技能（已选 ${picked.size} / 共 ${skills.length}）`),
          h('input', {
            style: { ...S.input, marginTop: '6px' },
            placeholder: '搜索技能名称或描述…',
            value: skillQuery,
            onChange: (e) => setSkillQuery(e.target.value),
          }),
          h('div', { style: { flex: 1, overflow: 'auto', marginTop: '8px', border: '1px solid rgba(127,127,127,.2)', borderRadius: '8px', maxHeight: '320px' } },
            filtered.length === 0
              ? h('div', { style: { ...S.muted, padding: '12px' } }, skills.length === 0 ? '没有扫描到已安装的技能' : '没有匹配的技能')
              : filtered.map((s) => h('div', {
                key: s.name,
                style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 12px', borderBottom: '1px solid rgba(127,127,127,.1)' },
              },
                h('input', { type: 'checkbox', checked: picked.has(s.name), onChange: () => toggle(s.name) }),
                h('div', { style: { flex: 1, minWidth: 0 } },
                  h('div', { style: { fontSize: '13px', fontWeight: 600 } }, s.name),
                  h('div', { style: { fontSize: '12px', opacity: 0.6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, s.description || '无描述')),
                h('button', {
                  style: { ...S.btn, padding: '2px 8px', fontSize: '12px', flex: 'none' },
                  title: '打开技能所在位置',
                  onClick: () => { rpc({ op: 'openSkillDir', name: s.name }).catch(() => {}) },
                }, '打开')))),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '12px' } },
            h('button', { style: S.btn, onClick: onClose }, '取消'),
            h('button', {
              style: { ...S.btn, background: '#0f9d6e', color: '#fff', border: 'none', fontWeight: 600 },
              disabled: busy,
              onClick: async () => {
                setBusy(true)
                try { await onSave(item, agent, [...picked].join(', '), aiOn ? 1 : 0) } finally { setBusy(false) }
              },
            }, busy ? '保存中…' : '保存')))
      )
    }

    function ItemDetailDialog({ item, onClose }) {
      const [state, setState] = useState({ loading: true, error: '', data: null })
      // 点击图片放大：{ list, index }
      const [lightbox, setLightbox] = useState(null)
      useEffect(() => {
        let alive = true
        rpc({ op: 'itemDetail', itemId: item.item_id }, 60000)
          .then((data) => { if (alive) setState({ loading: false, error: '', data }) })
          .catch((err) => { if (alive) setState({ loading: false, error: String(err.message || err), data: null }) })
        return () => { alive = false }
      }, [item.item_id])
      const d = state.data || {}
      const raw = (d.raw && d.raw.data) || {}
      const it = raw.itemDO || {}
      // 详情里所有图（平台返回 imageInfos，可能有多张）
      const imgs = ((it.imageInfos || []).map((x) => x && x.url).filter(Boolean))
      const firstImg = imgs[0] || item.image_url || ''
      return h('div', { style: S.mask, onClick: onClose },
        h('div', {
          style: { ...S.modal, width: 'min(760px, 92vw)', maxHeight: '86vh', display: 'flex', flexDirection: 'column', textAlign: 'left' },
          onClick: (e) => e.stopPropagation(),
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' } },
            h('h3', { style: { ...S.title, fontSize: '16px', flex: 1 } }, '商品详情'),
            h('button', { style: S.btn, onClick: onClose }, '关闭')),
          state.loading
            ? h('div', { style: S.empty }, '读取中…')
            : state.error
              ? h('div', { style: { color: '#dc2626', fontSize: '13px' } }, state.error)
              : h('div', { style: { overflow: 'auto' } },
                h('div', { style: { display: 'flex', gap: '14px' } },
                  firstImg
                    ? h('img', {
                      src: firstImg, alt: d.title,
                      onClick: () => setLightbox({ list: imgs.length ? imgs : [firstImg], index: 0 }),
                      style: { width: '220px', height: '220px', objectFit: 'cover', borderRadius: '10px', flex: 'none', cursor: 'zoom-in' },
                    })
                    : null,
                  h('div', { style: { flex: 1, minWidth: 0 } },
                    h('div', { style: { fontSize: '16px', fontWeight: 700, lineHeight: 1.4 } }, d.title || item.title),
                    h('div', { style: { color: '#ff5000', fontSize: '22px', fontWeight: 700, marginTop: '8px' } }, d.price ? `¥${d.price}` : ''),
                    h('div', { style: { ...S.muted, marginTop: '6px' } }, [d.status, d.category, d.location].filter(Boolean).join(' · ')),
                    h('div', { style: { ...S.muted, marginTop: '4px' } },
                      `库存 ${it.quantity ?? '-'} · 想要 ${it.wantCnt ?? 0} · 浏览 ${it.browseCnt ?? 0}`))),
                // 多图：全部列出，点任意一张进灯箱
                imgs.length > 1 ? h('div', { style: { marginTop: '12px' } },
                  h('div', { style: { fontSize: '12px', opacity: 0.6, marginBottom: '6px' } }, `商品图片（${imgs.length} 张，点击放大）`),
                  h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: '8px' } },
                    imgs.map((u, i) => h('img', {
                      key: 'im' + i, src: u, alt: '图' + (i + 1),
                      onClick: () => setLightbox({ list: imgs, index: i }),
                      style: { width: '100%', aspectRatio: '1 / 1', objectFit: 'cover', borderRadius: '8px', cursor: 'zoom-in' },
                    })))) : null,
                h('div', { style: { marginTop: '14px', fontSize: '13px', lineHeight: 1.7, whiteSpace: 'pre-wrap', color: 'var(--dsw-alias-label-primary)' } },
                  d.description || it.desc || '暂无描述'))
        ),
        lightbox ? h(Lightbox, { list: lightbox.list, index: lightbox.index, onIndex: (i) => setLightbox((s) => ({ ...s, index: i })), onClose: () => setLightbox(null) }) : null)
    }
    // 全屏看图：点击放大、左右翻页、ESC 关闭
    function Lightbox({ list, index, onIndex, onClose }) {
      const total = list.length
      const go = (delta) => onIndex((index + delta + total) % total)
      useEffect(() => {
        const onKey = (e) => {
          if (e.key === 'Escape') onClose()
          else if (e.key === 'ArrowLeft') go(-1)
          else if (e.key === 'ArrowRight') go(1)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      })
      return h('div', {
        style: {
          position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,.88)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        },
        onClick: onClose,
      },
        total > 1 ? h('button', {
          style: { ...S.btn, position: 'absolute', left: '24px', fontSize: '28px', padding: '8px 18px', background: 'rgba(255,255,255,.15)', color: '#fff', border: 'none' },
          onClick: (e) => { e.stopPropagation(); go(-1) },
        }, '‹') : null,
        h('img', {
          src: list[index], alt: '预览',
          onClick: (e) => e.stopPropagation(),
          style: { maxWidth: '88vw', maxHeight: '86vh', objectFit: 'contain', borderRadius: '6px' },
        }),
        total > 1 ? h('button', {
          style: { ...S.btn, position: 'absolute', right: '24px', fontSize: '28px', padding: '8px 18px', background: 'rgba(255,255,255,.15)', color: '#fff', border: 'none' },
          onClick: (e) => { e.stopPropagation(); go(1) },
        }, '›') : null,
        h('div', { style: { position: 'absolute', bottom: '20px', color: '#fff', fontSize: '13px', opacity: 0.8 } },
          `${index + 1} / ${total}  ·  点击空白处或按 ESC 关闭`),
      )
    }
    function OrderDetailDialog({ orderId, onClose }) {
      const [state, setState] = useState({ loading: true, error: '', data: null })
      const load = (refresh) => {
        let alive = true
        setState((s) => ({ loading: true, error: '', data: s.data }))
        rpc({ op: 'orderDetail', orderId, refresh: Boolean(refresh) }, 60000)
          .then((data) => { if (alive) setState({ loading: false, error: '', data }) })
          .catch((err) => { if (alive) setState({ loading: false, error: String(err.message || err), data: null }) })
        return () => { alive = false }
      }
      // 和后端一致：先读库秒开；库里没有才去拉平台（后端会自动回写缓存）。
      useEffect(() => load(false), [orderId])

      const d = state.data || {}
      const comps = d.components || []
      const statusInfo = (comps[0] && comps[0].data && comps[0].data.orderStatusInfo) || {}
      const itemData = (comps[1] && comps[1].data) || {}
      const item = itemData.itemInfo || {}
      const orderInfo = itemData.orderInfoList || []
      const priceInfo = itemData.priceInfo || {}
      const countdown = (statusInfo.descRichText || []).map((x) => x.text || '').join('')

      const card = (children) => h('div', {
        style: {
          border: '1px solid rgba(127,127,127,.18)', borderRadius: '12px', padding: '14px 16px',
          marginBottom: '12px', background: 'rgba(127,127,127,.03)',
        },
      }, children)

      return h('div', { style: S.mask, onClick: onClose },
        h('div', {
          style: { ...S.modal, width: 'min(680px, 92vw)', maxHeight: '86vh', display: 'flex', flexDirection: 'column', textAlign: 'left', padding: '18px 20px' },
          onClick: (e) => e.stopPropagation(),
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' } },
            h('h3', { style: { ...S.title, fontSize: '16px', flex: 1 } }, '订单详情'),
            // 平时显示的是库里的缓存；这个按钮才是「重新拉平台」。
            h('button', { style: S.btn, disabled: state.loading, onClick: () => load(true) }, '刷新平台数据'),
            h('button', { style: S.btn, onClick: onClose }, '关闭')),
          h('div', { style: { overflow: 'auto', flex: 1 } },
            state.loading && !state.data ? h('div', { style: S.empty }, '读取中…')
              : state.error ? h('div', { style: { color: '#dc2626', fontSize: '13px' } }, state.error)
                : [
                  card(h('div', { style: { display: 'flex', gap: '16px', alignItems: 'center' } },
                    h('div', { style: { flex: 1 } },
                      h('div', { style: { fontSize: '17px', fontWeight: 700, color: '#ff6a00' } }, statusInfo.title || '订单状态未知'),
                      countdown ? h('div', { style: { fontSize: '13px', color: '#ff8c00', marginTop: '6px' } }, countdown) : null),
                    statusInfo.rightImageUrl ? h('img', { src: statusInfo.rightImageUrl, alt: '', style: { width: '54px', height: '54px', flex: 'none' } }) : null)),
                  card(h('div', { style: { display: 'flex', gap: '12px' } },
                    item.itemMainPictCdnUrl ? h('img', { src: item.itemMainPictCdnUrl, alt: item.title, style: { width: '80px', height: '80px', objectFit: 'cover', borderRadius: '8px', flex: 'none' } }) : null,
                    h('div', { style: { flex: 1, minWidth: 0 } },
                      h('div', { style: { fontSize: '14px', fontWeight: 600, lineHeight: 1.4 } }, item.title || ''),
                      item.skuInfo ? h('div', { style: { ...S.muted, marginTop: '4px' } }, item.skuInfo) : null,
                      h('div', { style: { marginTop: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' } },
                        h('span', { style: { color: '#ff5000', fontWeight: 700 } }, item.price ? `¥${item.price}` : ''),
                        h('span', { style: S.muted }, `× ${item.buyAmount || 1}`))),
                    h('div', { style: { width: '110px', textAlign: 'right', flex: 'none' } },
                      h('div', { style: { ...S.muted } }, (priceInfo.amount && priceInfo.amount.title) || '成交价'),
                      h('div', { style: { fontSize: '16px', fontWeight: 700, marginTop: '4px' } }, (priceInfo.amount && priceInfo.amount.value) || item.price || '')))),
                  card(h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                    orderInfo.map((row, i) => h('div', { key: i, style: { display: 'flex', gap: '12px', fontSize: '13px' } },
                      h('span', { style: { width: '84px', flex: 'none', opacity: 0.6 } }, row.title || ''),
                      h('span', { style: { flex: 1, wordBreak: 'break-all' } }, row.value || ''))))),
                ]))
      )
    }

    const AVATAR_COLORS = ['#0f9d6e', '#2563eb', '#7c3aed', '#db2777', '#d97706', '#0891b2']

    function avatarOf(name) {
      const text = String(name || '?')
      let hash = 0
      for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0
      return { letter: text.slice(0, 1).toUpperCase(), color: AVATAR_COLORS[hash % AVATAR_COLORS.length] }
    }

    function fmtTime(ts) {
      if (!ts) return ''
      const d = new Date(Number(ts))
      if (Number.isNaN(d.getTime())) return ''
      const now = new Date()
      return d.toDateString() === now.toDateString()
        ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : d.toLocaleDateString()
    }

    function Avatar({ name, src, size = 34 }) {
      if (src) {
        return h('img', {
          src, alt: name || '', loading: 'lazy',
          style: { width: `${size}px`, height: `${size}px`, borderRadius: '50%', flex: 'none', objectFit: 'cover', background: 'rgba(127,127,127,.15)' },
          onError: (e) => { e.currentTarget.style.display = 'none' },
        })
      }
      const { letter, color } = avatarOf(name)
      return h('div', {
        style: {
          width: `${size}px`, height: `${size}px`, borderRadius: '50%', flex: 'none',
          background: color, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: `${Math.round(size * 0.42)}px`, fontWeight: 600,
        },
      }, letter)
    }

    function ServicesTab(props) {
      const { services, items, onEdit, onCreate, onDelete, onViewChats, autoReply, runtimeReady, onToggleAi, busy } = props
      const virtualItems = items.filter((it) => it.goods_type === 'virtual')
      const countOf = (id) => virtualItems.filter((it) => it.service_id === id).length
      return h('div', null,
        h('div', {
          style: {
            border: '1px solid rgba(127,127,127,.22)', borderRadius: '12px', padding: '14px 16px',
            marginBottom: '14px', background: 'rgba(127,127,127,.03)',
          },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' } },
            h('div', { style: { flex: 1, minWidth: '280px' } },
              h('div', { style: { fontWeight: 700 } }, 'AI 自动回复（仅虚拟商品）'),
              h('div', { style: { ...S.muted, marginTop: '4px', fontSize: '12px', lineHeight: 1.7 } },
                '默认关闭。开启后还必须同时满足：商品是虚拟商品、已绑定启用的客服、该商品单独打开 AI。实物商品永远不会接入 AI。')),
            h('button', {
              style: {
                ...S.btn,
                background: autoReply ? '#0f9d6e' : 'transparent',
                color: autoReply ? '#fff' : 'inherit',
                borderColor: autoReply ? 'transparent' : 'rgba(127,127,127,.35)',
                fontWeight: 700,
              },
              disabled: busy === 'ai',
              onClick: onToggleAi,
            }, autoReply ? '已开启' : '已关闭（点击开启）')),
          autoReply && !runtimeReady
            ? h('div', { style: { marginTop: '8px', fontSize: '12px', color: '#d97706' } },
              'AI 开关已打开，但当前运行环境不可用；此时买家消息会按人工处理并提醒。')
            : null),
        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' } },
          h('span', { style: S.muted }, `AI 客服配置 ${services.length} 个（仅绑定到虚拟商品时使用）`),
          h('button', {
            style: { ...S.btn, background: '#0f9d6e', color: '#fff', border: 'none', fontWeight: 600 },
            onClick: onCreate,
          }, '新建客服')),
        services.length === 0
          ? h('div', { style: S.empty }, '还没有客服配置')
          : h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '12px' } },
            services.map((s) => h('div', {
              key: s.id,
              style: { border: '1px solid rgba(127,127,127,.22)', borderRadius: '12px', padding: '14px 16px', background: 'rgba(127,127,127,.04)' },
            },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
                h('span', { style: { fontWeight: 700, fontSize: '15px' } }, s.name),
                h('span', { style: S.tag(s.enabled ? 'completed' : '') }, s.enabled ? '启用' : '停用')),
              h('div', { style: { ...S.muted, marginTop: '8px' } },
                `技能 ${String(s.skills || '').split(/[,，\s]+/).filter(Boolean).length} · 商品 ${countOf(s.id)} · ${s.auto_deliver ? '自动发货' : '不自动发货'}`),
              h('div', { style: { display: 'flex', gap: '6px', marginTop: '12px' } },
                // 点开看这个客服处理过的全部买家对话。
                h('button', {
                  style: { ...S.btn, color: '#0f9d6e', borderColor: 'rgba(15,157,110,.45)', fontWeight: 600 },
                  onClick: () => props.onViewChats(s),
                }, '对话记录'),
                // 试问答效果：只看回复质量，不发消息。
                h('button', {
                  style: { ...S.btn, color: '#2563eb', borderColor: 'rgba(37,99,235,.45)', fontWeight: 600 },
                  onClick: () => props.onTest(s),
                }, '测试'),
                h('button', { style: S.btn, onClick: () => onEdit(s) }, '编辑'),
                h('button', { style: { ...S.btn, color: '#dc2626', borderColor: 'rgba(220,38,38,.35)' }, onClick: () => onDelete(s) }, '删除')))))
      )
    }

    /**
     * 某个客服的对话记录：左边列出它处理过的买家会话，右边看完整对话。
     * 数据来自插件库（不依赖 DSH 会话），因为 agent 循环被拦截后 DSH 那边是空的。
     */
    function ServiceChatsDialog({ service, onClose }) {
      const [data, setData] = useState(null)
      const [active, setActive] = useState(null)
      const [messages, setMessages] = useState([])
      const [loading, setLoading] = useState(true)
      const [err, setErr] = useState('')
      const bodyRef = useRef(null)

      useEffect(() => {
        let alive = true
        ;(async () => {
          try {
            const out = await rpc({ op: 'serviceChats', serviceId: service.id }, 60000)
            if (!alive) return
            setData(out)
            if (out.chats && out.chats.length) setActive(out.chats[0])
          } catch (e) {
            if (alive) setErr(String(e.message || e))
          } finally {
            if (alive) setLoading(false)
          }
        })()
        return () => { alive = false }
      }, [service.id])

      useEffect(() => {
        if (!active) return
        let alive = true
        setMessages([])
        ;(async () => {
          try {
            const out = await rpc({ op: 'serviceChatMessages', cid: active.session_id }, 60000)
            if (alive) setMessages(out.messages || [])
          } catch (e) {
            if (alive) setErr(String(e.message || e))
          }
        })()
        return () => { alive = false }
      }, [active && active.session_id])

      useEffect(() => {
        const el = bodyRef.current
        if (el) el.scrollTop = el.scrollHeight
      }, [messages])

      const chats = (data && data.chats) || []
      return h('div', { style: S.mask, onClick: onClose },
        h('div', {
          style: { ...S.modal, width: 'min(1040px, 96vw)', height: 'min(760px, 88vh)', display: 'flex', flexDirection: 'column', textAlign: 'left' },
          onClick: (e) => e.stopPropagation(),
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 16px', borderBottom: '1px solid rgba(127,127,127,.18)' } },
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('div', { style: { fontWeight: 700, fontSize: '15px' } }, `${service.name} · 对话记录`),
              h('div', { style: { ...S.muted, marginTop: '2px' } },
                loading ? '加载中…' : `商品 ${(data && data.items || []).length} 个 · 会话 ${chats.length} 个${data && data.awaiting ? ` · 待回复 ${data.awaiting}` : ''}`)),
            h('button', { style: S.btn, onClick: onClose }, '关闭')),
          err ? h('div', { style: { padding: '10px 16px', color: '#dc2626', fontSize: '13px' } }, err) : null,
          h('div', { style: { flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: '300px 1fr' } },
            // 左：会话列表
            h('div', { style: { overflow: 'auto', borderRight: '1px solid rgba(127,127,127,.18)' } },
              chats.length === 0 && !loading
                ? h('div', { style: S.empty }, '这个客服还没有产生过对话')
                : null,
              chats.map((c) => {
                const isActive = active && active.session_id === c.session_id
                return h('div', {
                  key: c.session_id,
                  onClick: () => setActive(c),
                  style: {
                    padding: '10px 12px', cursor: 'pointer', borderBottom: '1px solid rgba(127,127,127,.1)',
                    background: isActive ? 'rgba(15,157,110,.10)' : 'transparent',
                  },
                },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
                    h('span', { style: { fontSize: '13px', fontWeight: 600, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, c.label),
                    c.awaiting ? h('span', { style: { fontSize: '10px', padding: '1px 5px', borderRadius: '6px', background: 'rgba(220,38,38,.15)', color: '#dc2626', fontWeight: 600, flex: 'none' } }, '待回复') : null),
                  h('div', { style: { fontSize: '12px', opacity: 0.6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: '2px' } }, c.last_msg || ''),
                  h('div', { style: { fontSize: '11px', opacity: 0.45, marginTop: '2px' } }, `${c.msgCount} 条 · ${fmtTime(c.ts)}`))
              })),
            // 右：对话内容
            h('div', { style: { display: 'flex', flexDirection: 'column', minHeight: 0 } },
              active === null
                ? h('div', { style: { ...S.empty, padding: '60px 0' } }, '选择左侧会话查看对话')
                : [
                  h('div', { key: 'h', style: { padding: '10px 14px', borderBottom: '1px solid rgba(127,127,127,.18)', fontWeight: 600, fontSize: '13px' } },
                    `${active.label}${active.item_title ? ` · ${active.item_title}` : ''}`),
                  h('div', { key: 'b', ref: bodyRef, style: { flex: 1, minHeight: 0, overflow: 'auto', padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' } },
                    messages.length === 0
                      ? h('div', { style: S.empty }, '没有对话内容')
                      : messages.map((m, i) => h('div', {
                        key: i,
                        style: { display: 'flex', flexDirection: 'column', alignItems: m.mine ? 'flex-end' : 'flex-start' },
                      },
                        h('div', { style: { fontSize: '11px', opacity: 0.5, marginBottom: '3px' } },
                          `${m.mine ? '我方（AI 客服）' : (m.send_user_name || '买家')} · ${fmtTime(m.created_at)}`),
                        h('div', {
                          style: {
                            maxWidth: '78%', padding: '8px 12px', borderRadius: '12px', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: '13px',
                            background: m.mine ? 'rgba(15,157,110,.14)' : 'rgba(127,127,127,.12)',
                          },
                        }, m.text || `（${m.content_type} 类消息）`)))),
                ]))))
    }

    /**
     * 测试 AI 客服（弹窗）：从客服卡片点「测试」进入，锁定这个客服。
     * 走 aiDryRun（只生成不发送），随便问，不会真的给买家发消息。
     */
    function TestDialog({ service, items, onNotice, onClose }) {
      const serviceItems = items.filter((it) => (
        String(it.service_id || '') === String(service.id) && it.goods_type === 'virtual'
      ))
      const [itemId, setItemId] = useState(serviceItems[0] ? String(serviceItems[0].item_id) : '')
      const [question, setQuestion] = useState('这个多少钱')
      const [result, setResult] = useState(null)
      const [busy, setBusy] = useState(false)
      const [err, setErr] = useState('')

      async function run() {
        if (!itemId) { setErr('这个客服还没绑定虚拟商品；先去商品页把商品类型设为虚拟并绑定客服'); return }
        if (!question.trim()) { setErr('先输入买家会问的话'); return }
        setBusy(true); setErr(''); setResult(null)
        try {
          const out = await rpc({ op: 'aiDryRun', text: question.trim(), itemId }, 180000)
          setResult(out)
          if (out && out.ok) onNotice && onNotice('测试成功（没有真的发消息）')
        } catch (e) {
          setErr(String(e.message || e))
        } finally {
          setBusy(false)
        }
      }

      return h('div', { style: S.mask, onClick: onClose },
        h('div', {
          style: { ...S.modal, width: 'min(820px, 94vw)', maxHeight: '86vh', display: 'flex', flexDirection: 'column', textAlign: 'left' },
          onClick: (e) => e.stopPropagation(),
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 16px', borderBottom: '1px solid rgba(127,127,127,.18)' } },
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('div', { style: { fontWeight: 700, fontSize: '15px' } }, `测试 · ${service.name}`),
              h('div', { style: { ...S.muted, marginTop: '2px' } },
                `只生成不发送 · 模型 ${service.model || '跟随宿主'}`)),
            h('button', { style: S.btn, onClick: onClose }, '关闭')),

          h('div', { style: { padding: '14px 16px', overflow: 'auto', flex: 1, minHeight: 0 } },
            h('label', { style: S.label }, '商品（决定用哪份资料/技能）'),
            h('select', {
              style: S.input, value: itemId,
              onChange: (e) => setItemId(e.target.value),
            },
              serviceItems.length === 0
                ? h('option', { value: '' }, '（这个客服还没有绑定虚拟商品）')
                : serviceItems.map((it) => h('option', { key: it.item_id, value: String(it.item_id) },
                  `${String(it.title || '').slice(0, 30) || it.item_id} · ${it.item_id}`))),

            h('div', { style: { marginTop: '10px' } },
              h('label', { style: S.label }, '买家会问什么'),
              h('textarea', {
                style: { ...S.input, minHeight: '64px', resize: 'vertical' },
                value: question,
                onChange: (e) => setQuestion(e.target.value),
                placeholder: '例如：这个多少钱？能便宜点吗？',
              })),
            h('div', { style: { display: 'flex', gap: '8px', marginTop: '12px', alignItems: 'center' } },
              h('button', {
                style: { ...S.btn, background: '#0f9d6e', color: '#fff', border: 'none', fontWeight: 600 },
                disabled: busy,
                onClick: run,
              }, busy ? '生成中…' : '试回答'),
              h('span', { style: S.muted }, '不会真的发给买家')),

            err ? h('div', { style: { marginTop: '12px', color: '#dc2626', fontSize: '13px' } }, err) : null,

            result
              ? h('div', { style: { marginTop: '14px', borderTop: '1px solid rgba(127,127,127,.18)', paddingTop: '12px' } },
                h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' } },
                  h('span', { style: { fontWeight: 600 } }, '结果'),
                  h('span', { style: S.tag(result.ok ? 'completed' : 'err') }, result.ok ? '有回复' : '没回复'),
                  result.answer ? h('button', {
                    style: { ...S.btn, marginLeft: 'auto', padding: '3px 10px', fontSize: '12px' },
                    onClick: () => { navigator.clipboard?.writeText(result.answer).then(() => onNotice && onNotice('已复制')).catch(() => {}) },
                  }, '复制答复') : null),
                result.answer
                  ? h('div', {
                    style: {
                      whiteSpace: 'pre-wrap', wordBreak: 'break-word', padding: '10px 12px', borderRadius: '10px',
                      background: 'rgba(15,157,110,.10)', fontSize: '13px', lineHeight: 1.7,
                    },
                  }, result.answer)
                  : h('div', { style: S.muted }, `没有产出回复：${result.reason || '未知原因'}`),
                result.detail ? h('div', { style: { ...S.muted, marginTop: '6px', wordBreak: 'break-all' } }, result.detail) : null,
                (result.missingSkills && result.missingSkills.length)
                  ? h('div', { style: { ...S.muted, marginTop: '6px', color: '#d97706' } }, `缺少技能：${result.missingSkills.join('、')}`)
                  : null)
              : null)))
    }

    function ServiceDialog({ service, skills, toolNames = [], models = [], onSave, onDelete, onClose, busy }) {
      const fallback = {
        name: '闲鱼客服',
        system_prompt: DEFAULT_SERVICE_PROMPT,
        skills: 'xianyu-customer-service',
        model: '',
        auto_deliver: 1,
        deliver_template: DEFAULT_DELIVER_TEMPLATE,
        tools: '',
        enabled: 1,
      }
      const draft = service || fallback
      const [name, setName] = useState(draft.name || '')
      const [prompt, setPrompt] = useState(draft.system_prompt || '')
      const [model, setModel] = useState(draft.model || '')
      const [template, setTemplate] = useState(draft.deliver_template || '')
      const [autoDeliver, setAutoDeliver] = useState(draft.auto_deliver !== 0)
      const [enabled, setEnabled] = useState(draft.enabled !== 0)
      const [picked, setPicked] = useState(new Set(String(draft.skills || '').split(/[,，\s]+/).filter(Boolean)))
      const toolName = (tool) => (typeof tool === 'string' ? tool : tool.name)
      const [toolPicked, setToolPicked] = useState(() => {
        const fromDraft = String(draft.tools || '').split(/[,，\s]+/).filter(Boolean)
        return new Set(fromDraft.length ? fromDraft : toolNames.map(toolName))
      })
      const [query, setQuery] = useState('')
      const [saving, setSaving] = useState(false)
      const [promptH, setPromptH] = useState('260px')
      const q = query.trim().toLowerCase()
      const filtered = skills.filter((s) => !q
        || String(s.name || '').toLowerCase().includes(q)
        || String(s.description || '').toLowerCase().includes(q))

      const toggle = (key) => {
        const next = new Set(picked)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        setPicked(next)
      }

      const toggleTool = (key) => {
        const next = new Set(toolPicked)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        setToolPicked(next)
      }

      const field = (label, node) => h('div', { style: { marginBottom: '10px' } },
        h('label', { style: S.label }, label), node)

      return h('div', { style: S.mask, onClick: onClose },
        h('div', {
          style: { ...S.modal, width: 'min(760px, 92vw)', maxHeight: '88vh', display: 'flex', flexDirection: 'column', textAlign: 'left' },
          onClick: (e) => e.stopPropagation(),
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' } },
            h('h3', { style: { ...S.title, fontSize: '16px', flex: 1 } }, service ? '编辑客服' : '新建客服'),
            h('button', { style: S.btn, onClick: onClose }, '关闭')),
          h('div', { style: { fontSize: '12px', opacity: 0.62, marginBottom: '10px', lineHeight: 1.7 } },
            'AI 客服只服务虚拟商品，并受「客服」页总开关与单商品 AI 开关控制；实物商品不会接入 AI。提示词里不要写死具体商品，具体资料放在对应虚拟商品的资料里。'),
          h('div', { style: { overflow: 'auto', flex: 1 } },
            field('名称', h('input', { style: S.input, value: name, placeholder: '例如：闲鱼客服·主号', onChange: (e) => setName(e.target.value) })),
            h('div', { style: { display: 'flex', gap: '16px', marginBottom: '10px' } },
              h('label', { style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px' } },
                h('input', { type: 'checkbox', checked: enabled, onChange: (e) => setEnabled(e.target.checked) }), '启用'),
              h('label', { style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px' } },
                h('input', { type: 'checkbox', checked: autoDeliver, onChange: (e) => setAutoDeliver(e.target.checked) }), '自动发货')),
            h('div', { style: { marginBottom: '10px' } },
              h('label', { style: S.label }, ('系统提示词（留空用内置客服）· ' + prompt.length + ' 字')),
              h('textarea', {
                style: {
                  ...S.area,
                  minHeight: '260px',
                  height: promptH,
                  // 提示词常常几千字，允许往下拽；右上角再给一个「放大」。
                  resize: 'vertical',
                  lineHeight: 1.65,
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                  fontSize: '12.5px',
                },
                value: prompt,
                placeholder: '角色、议价底线、发货/退款规则…',
                onChange: (e) => setPrompt(e.target.value),
              }),
              h('div', { style: { display: 'flex', gap: '8px', marginTop: '4px', alignItems: 'center' } },
                h('button', {
                  style: { ...S.btn, padding: '2px 8px', fontSize: '11.5px' },
                  onClick: () => setPromptH(promptH === '260px' ? '70vh' : '260px'),
                }, promptH === '260px' ? '放大看全部' : '收起'),
                h('span', { style: { fontSize: '11px', opacity: 0.45 } }, '也可以直接拖右下角调高度'))),
            field('模型（留空用 profile 默认）',
              h('select', { style: S.input, value: model, onChange: (e) => setModel(e.target.value) },
                h('option', { value: '' }, '默认（profile 模型）'),
                models.map((m) => h('option', { key: `${m.provider}:${m.id}`, value: `${m.provider}:${m.id}` },
                  `${m.name}（${m.provider}）`)))),
            field('发货文案模板（可选，留空直接发卡券原文）',
              h('textarea', { style: S.area, value: template, placeholder: '可用 {card} {order_no} {buyer_nick}', onChange: (e) => setTemplate(e.target.value) })),
            h('label', { style: S.label }, `技能（已选 ${picked.size} / 共 ${skills.length}）`),
            h('input', { style: { ...S.input, marginTop: '6px' }, placeholder: '搜索技能名称或描述…', value: query, onChange: (e) => setQuery(e.target.value) }),
            h('div', { style: { marginTop: '8px', border: '1px solid rgba(127,127,127,.2)', borderRadius: '8px', maxHeight: '220px', overflow: 'auto' } },
              filtered.length === 0
                ? h('div', { style: { ...S.muted, padding: '12px' } }, skills.length === 0 ? '没有扫描到已安装的技能' : '没有匹配的技能')
                : filtered.map((s) => h('div', {
                  key: s.name,
                  style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 12px', borderBottom: '1px solid rgba(127,127,127,.1)' },
                },
                  h('input', { type: 'checkbox', checked: picked.has(s.name), onChange: () => toggle(s.name) }),
                  h('div', { style: { flex: 1, minWidth: 0 } },
                    h('div', { style: { fontSize: '13px', fontWeight: 600 } }, s.name),
                    h('div', { style: { fontSize: '12px', opacity: 0.6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, s.description || '无描述')),
                  h('button', {
                    style: { ...S.btn, padding: '2px 8px', fontSize: '12px', flex: 'none' },
                    onClick: () => { rpc({ op: 'openSkillDir', name: s.name }).catch(() => {}) },
                  }, '打开'))))),
          h('label', { style: { ...S.label, marginTop: '14px' } }, `可调用工具（已选 ${toolPicked.size} / 共 ${toolNames.length}）`),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '6px' } },
            toolNames.length === 0
              ? h('div', { style: S.muted }, '没有可用工具')
              : toolNames.map((tool) => {
                const name = toolName(tool)
                return h('label', {
                  key: name,
                  title: tool.description || name,
                  style: {
                    display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px', padding: '3px 8px',
                    borderRadius: '6px', border: '1px solid rgba(127,127,127,.3)',
                    background: toolPicked.has(name) ? 'rgba(15,157,110,.12)' : 'transparent',
                  },
                },
                  h('input', { type: 'checkbox', checked: toolPicked.has(name), onChange: () => toggleTool(name) }),
                  name)
              })),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '12px' } },
            service ? h('button', {
              style: { ...S.btn, color: '#dc2626', marginRight: 'auto' },
              disabled: saving,
              onClick: async () => { setSaving(true); try { await onDelete(service) } finally { setSaving(false) } },
            }, '删除') : null,
            h('button', { style: S.btn, onClick: onClose }, '取消'),
            h('button', {
              style: { ...S.btn, background: '#0f9d6e', color: '#fff', border: 'none', fontWeight: 600 },
              disabled: saving || !name.trim(),
              onClick: async () => {
                setSaving(true)
                try {
                  await onSave({
                    id: service ? service.id : 0,
                    name: name.trim(),
                    systemPrompt: prompt,
                    skills: [...picked].join(', '),
                    model,
                    autoDeliver,
                    deliverTemplate: template,
                    tools: [...toolPicked].join(', '),
                    enabled,
                  })
                } finally {
                  setSaving(false)
                }
              },
            }, saving ? '保存中…' : '保存')))
      )
    }
    function BindServiceDialog({ item, services, current, onSave, onClose }) {
      const [serviceId, setServiceId] = useState(Number(current.service_id) || 0)
      return h('div', { style: S.mask, onClick: onClose },
        h('div', { style: { ...S.modal, width: '440px', textAlign: 'left' }, onClick: (e) => e.stopPropagation() },
          h('h3', { style: { ...S.title, fontSize: '16px', marginBottom: '12px' } }, `绑定客服 · ${item.title || item.item_id}`),
          h('select', { style: S.input, value: serviceId, onChange: (e) => setServiceId(Number(e.target.value)) },
            h('option', { value: 0 }, '不绑定（不自动回复）'),
            services.map((s) => h('option', { key: s.id, value: s.id }, s.name))),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '14px' } },
            h('button', { style: S.btn, onClick: onClose }, '取消'),
            h('button', {
              style: { ...S.btn, background: '#0f9d6e', color: '#fff', border: 'none', fontWeight: 600 },
              onClick: () => onSave(item, serviceId),
            }, '保存')))
      )
    }

    // 消息正文容器。两种数据形状都要支持：
    //   IM 直出 → { message: { contentType, text: {text} }, ... }
    //   读本地库 → { raw: '{"contentType":1,...}', text: '正文', content_type: 1, ... }
    // 只认前者会让「从库里读的历史」整片变成 [暂不支持]（2026-12-01 现场症状）。
    function normalizeMessage(m) {
      if (m && m.message && typeof m.message === 'object') return m.message
      if (!m) return {}
      // 数据库行：优先解 raw（信息最全），失败再退回列字段。
      if (typeof m.raw === 'string' && m.raw) {
        try {
          const parsed = JSON.parse(m.raw)
          if (parsed && typeof parsed === 'object') {
            // 老版本只把正文写进了 text 列，raw 里可能是空壳，用列值兜住。
            if (!parsed.text || (!parsed.text.text && !parsed.text.content)) {
              const col = String(m.text || '')
              if (col) parsed.text = { ...(parsed.text || {}), text: col }
            }
            if (parsed.contentType === undefined && m.content_type !== undefined) {
              parsed.contentType = Number(m.content_type) || 0
            }
            return parsed
          }
        } catch {
          // raw 坏了就退到列字段
        }
      }
      const col = String(m.text || '')
      return col
        ? { contentType: Number(m.content_type) || 1, text: { text: col } }
        : { contentType: Number(m.content_type) || 0 }
    }

    function MessageContent({ message, mine }) {
      const c = message || {}
      const bubble = {
        padding: '8px 12px', borderRadius: '12px', fontSize: '13px', lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        background: mine ? '#0f9d6e' : 'rgba(127,127,127,.13)', color: mine ? '#fff' : 'inherit',
      }
      // 平台文案里混着 HTML（<a size=13 href=...>），按纯文本显示。
      const plain = (s) => String(s || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
      const centered = (text) => h('div', { style: { textAlign: 'center', fontSize: '12px', opacity: 0.55 } }, text)

      // 文字：正常是 text.text；空壳（撤回/已删除）是 text.content === ''。
      if (c.text && (c.text.text || c.text.content)) return h('div', { style: bubble }, String(c.text.text || c.text.content))
      if (c.tip && c.tip.tip) {
        return h('div', { style: { fontSize: '12px', opacity: 0.6, textAlign: 'center', padding: '4px 0' } }, plain(c.tip.tip))
      }
      // 文本卡片（6）：正文在 textCard.content，标题在 textCard.title，都是 HTML 片段。
      if (c.textCard) {
        const body = plain(c.textCard.content)
        const title = plain(c.textCard.title)
        if (body || title) {
          return h('div', {
            style: { border: '1px solid rgba(127,127,127,.25)', borderRadius: '10px', padding: '9px 11px', background: 'rgba(127,127,127,.06)', fontSize: '12px', lineHeight: 1.6, maxWidth: '320px' },
          }, title ? h('div', { style: { fontWeight: 600, marginBottom: '3px' } }, title) : null, body || null)
        }
      }
      if (c.dxCard) {
        const main = (c.dxCard.item && c.dxCard.item.main) || {}
        const ex = main.exContent || {}
        const title = main.title || ex.title || ex.text || '卡片消息'
        const desc = main.desc || ex.desc || ''
        const pic = main.picUrl || ex.picUrl || ''
        const btn = (ex.button && (ex.button.text || '')) || ''
        // 订单卡片：标题 + 说明 + 按钮文案，一眼能看出是「已拍下 / 待付款」还是「已付款」。
        return h('div', {
          style: { border: '1px solid rgba(127,127,127,.25)', borderRadius: '10px', overflow: 'hidden', maxWidth: '280px', background: 'rgba(127,127,127,.06)' },
          title: desc || title,
        },
          pic ? h('img', { src: pic, alt: title, style: { width: '100%', display: 'block' } }) : null,
          h('div', { style: { padding: '9px 11px' } },
            h('div', { style: { fontSize: '13px', fontWeight: 600 } }, title),
            desc ? h('div', { style: { fontSize: '12px', opacity: 0.6, marginTop: '3px', lineHeight: 1.5 } }, desc) : null,
            btn ? h('div', {
              style: {
                marginTop: '8px', fontSize: '12px', textAlign: 'center', padding: '5px 0',
                borderRadius: '6px', background: '#ffe60f', color: '#333', fontWeight: 600,
              },
            }, btn) : null))
      }
      // 图片：真实结构是 { image: { pics: [{ url, width, height }] } }，
      // 旧代码只认 image.picUrl / image.url，于是所有图片都被判成「暂不支持」。
      const picList = Array.isArray(c.image && c.image.pics) ? c.image.pics : []
      const picUrls = picList.map((p) => (p && p.url) || '').filter(Boolean)
      const single = (c.image && (c.image.picUrl || c.image.url)) || c.picUrl || c.imageUrl
      const urls = picUrls.length ? picUrls : (single ? [single] : [])
      if (urls.length) {
        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
          urls.slice(0, 9).map((u, i) => h('img', {
            key: i, src: u, alt: '图片', loading: 'lazy',
            style: { maxWidth: '220px', borderRadius: '10px', display: 'block' },
          })))
      }
      // 表情（5）/ 语音等：没正文但有类型，给一个中性说明而不是类型号。
      const ct = Number(c.contentType)
      if (ct === 5) return h('div', { style: bubble }, '[表情]')
      // 交易/评价类系统消息（25）
      if (ct === 25) return centered('[交易提醒]')
      if (ct === 26) return centered('[订单卡片]')
      if (ct === 14) return centered('[提示]')
      // 正文为空的文字消息（平台对撤回/已删除会回空壳）：别把类型号甩给用户。
      if (ct === 1) return h('div', { style: { ...bubble, opacity: 0.6, fontStyle: 'italic' } }, '[消息内容为空或已撤回]')
      // 兜底：带上类型号，方便以后定位是哪种消息没渲染。
      return h('div', { style: { ...bubble, opacity: 0.6 } },
        c.contentType ? `[暂不支持的消息类型 ${c.contentType}]` : '[暂不支持的消息类型]')
    }

    // 分物条：订单/发货记录/商品 都用
    function Pager(props) {
      const { page = 1, maxPage = 1, total = 0, onChange } = props
      const unit = props.unit || '条'
      if (maxPage <= 1) return h('div', { style: { ...S.muted, fontSize: '12px', marginTop: '8px' } }, `共 ${total} ${unit}`)
      const btn = (label, target, disabled) => h('button', {
        style: { ...S.btn, padding: '3px 10px', fontSize: '12px', opacity: disabled ? 0.4 : 1 },
        disabled,
        onClick: () => !disabled && onChange(target),
      }, label)
      return h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px', fontSize: '12px' } },
        h('span', { style: S.muted }, `共 ${total} ${unit} · 第 ${page}/${maxPage} 页`),
        btn('首页', 1, page <= 1),
        btn('上第页', page - 1, page <= 1),
        btn('下第页', page + 1, page >= maxPage),
        btn('末页', maxPage, page >= maxPage))
    }

    // 会话显示名：后端已经算好 label（真实昵称 / 系统会话类型名 / 「闲鱼买家」）。
    // 前端不再用「买家 + userId 后四位」兜底——现场看到的「买家 1500」「买家 9」
    // 就是那串兜底，用户根本认不出是谁。
    function peerLabel(c) {
      const label = String((c && c.label) || '').trim()
      if (label) return label
      const nick = String((c && c.peer_nick) || '').trim()
      if (nick) return nick
      const type = Number((c && c.session_type) || 0)
      if (type !== 0 && type !== 1) return '系统通知'
      return '闲鱼买家'
    }

    // AI 行为审计：独立组件，ChatTab 里只用一行挂载。
    // 「最近消息处理（诊断）」已经移出会话区——排查工具不该天天摆在买家对话下面。
    function ChatDiagnostics({ replyLog }) {
      const logRows = Array.isArray(replyLog) ? replyLog.slice(0, 6) : []
      const box = { flex: 'none', padding: '10px 12px', borderTop: '1px solid rgba(127,127,127,.18)' }
      const title = { fontWeight: 600, fontSize: '13px', marginBottom: '6px' }
      const mute = { fontSize: '12px', opacity: 0.6 }
      const cell = (first) => ({
        display: 'grid', gridTemplateColumns: '.7fr .4fr 1.4fr 1fr', gap: '10px',
        padding: '4px 0', fontSize: '12px',
        borderTop: first ? 'none' : '1px solid rgba(127,127,127,.08)',
      })
      return h('div', { style: box },
        h('div', { style: title }, 'AI 最近行为（审计）'),
        logRows.length === 0
          ? h('div', { style: mute }, '这个会话还没有 AI 回复记录')
          : logRows.map((r, i) => h('div', { key: i, title: r.error || '', style: cell(i === 0) },
            h('span', { style: { fontWeight: 600 } }, REPLY_STATE_TEXT[r.state] || r.state || ''),
            h('span', { style: { opacity: 0.6 } }, (r.ms || 0) + 'ms'),
            h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
              String(r.answer || r.reason || r.error || '').slice(0, 40)),
            h('span', { style: { opacity: 0.6, textAlign: 'right' } }, String(r.created_at || '').slice(5, 16)))))
    }

    const REPLY_STATE_TEXT = {
      pending: '生成中',
      sent: '已发送',
      failed: '发送失败',
      silent: 'AI 选择不回',
      ask_owner: '已转卖家',
      blocked: '被拦截',
    }

    function ChatTab(props) {
      const {
        chats: rawChats, activeChat, messages, replyText, setReplyText, onPick, onSend, onRefresh, busy,
        selfUserId, avatars = {}, handoffTasks = [], onResolveHandoff, onOpenHandoff,
      } = props
      const chats = [...rawChats].sort((a, b) => (b.ts || 0) - (a.ts || 0))
      // 「谁在等回复」是客服每天最关心的两件事之一（另一件是发货）。
      // 默认把待回复的顶到最前：不然 49 个会话里翻找哪个买家还没人理，
      // 太容易漏掉——现场就有买家等了几个小时没人回。
      const [onlyAwaiting, setOnlyAwaiting] = useState(false)
      const [showHandoff, setShowHandoff] = useState(false)
      // 商品资料弹窗：实物商品不接 AI，但人工回复时更需要随时查资料。
      const [knowledge, setKnowledge] = useState(null)
      const [showKnowledge, setShowKnowledge] = useState(false)
      // 只有「本店商品 + 买家最后发来文字 + 未忽略 + 非系统会话」才是等我回复。
      // 买家侧会话（我去问别家）和平台通知绝不能标红，也不能计入待处理。
      const isWaitingOnMe = (c) => Boolean(
        c && c.awaiting && c.ownItem && !c.ignored && Number(c.system) !== 1,
      )
      const awaitingCount = chats.filter(isWaitingOnMe).length
      // 待处理 = AI 转人工 + 本店会话里买家最后发言、尚未人工处理的会话。
      // 已由 AI 转人工任务覆盖的会话不重复列出。
      const handoffCids = new Set(handoffTasks.map((t) => String(t.cid || '')).filter(Boolean))
      const awaitingOwnChats = chats.filter((c) => (
        isWaitingOnMe(c) && !handoffCids.has(String(c.session_id))
      ))
      const pendingCount = handoffTasks.length + awaitingOwnChats.length
      const shownChats = onlyAwaiting ? chats.filter(isWaitingOnMe) : [...chats].sort((a, b) => {
        const waitingA = isWaitingOnMe(a)
        const waitingB = isWaitingOnMe(b)
        if (waitingA !== waitingB) return waitingA ? -1 : 1
        return (b.ts || 0) - (a.ts || 0)
      })
      /** 标记/取消忽略：对话收尾（「谢谢」「好的」）后不该一直算待回复。 */
      const toggleIgnore = async (c) => {
        try {
          await rpc({ op: 'ignoreChat', cid: c.session_id, ignore: !c.ignored }, 30000)
          if (typeof props.onIgnoreChanged === 'function') await props.onIgnoreChanged()
        } catch (e) {
          window.alert(`操作失败：${e.message || e}`)
        }
      }
      const bodyRef = useRef(null)
      async function openKnowledge() {
        const itemId = activeChat && activeChat.item_id
        setShowKnowledge(true)
        if (!itemId) {
          setKnowledge({ loading: false, error: '这个会话没有关联商品，无法读取商品资料' })
          return
        }
        setKnowledge({ loading: true, itemId })
        try {
          const d = await rpc({ op: 'productDetail', itemId, refresh: false }, 60000)
          setKnowledge({
            loading: false,
            itemId,
            title: String((d && d.detail && d.detail.title) || activeChat.item_title || itemId),
            goodsType: String((d && d.config && d.config.goods_type) === 'virtual' ? 'virtual' : 'physical'),
            knowledge: String((d && d.config && d.config.knowledge) || ''),
            description: String((d && d.detail && d.detail.description) || ''),
            error: d && d.ok === false ? String(d.error || '读取失败') : '',
          })
        } catch (err) {
          setKnowledge({ loading: false, itemId, error: String(err.message || err) })
        }
      }
      useEffect(() => {
        const el = bodyRef.current
        if (el) el.scrollTop = el.scrollHeight
      }, [messages, activeChat])
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px', flex: 1, minHeight: 0, height: '100%' } },
        h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(280px, 300px) minmax(0, 1fr)', gap: '14px', flex: 1, minHeight: 0 } },
        h('div', { style: { border: '1px solid rgba(127,127,127,.22)', borderRadius: '12px', overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0 } },
          // 侧栏只有 280–300px：标题与刷新放第一行，两个筛选按钮独占第二行、等宽不换行。
          // 以前四个控件全挤在一行，按钮被压成一字一行。
          h('div', {
            'data-testid': 'chat-sidebar-header',
            style: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px 12px', borderBottom: '1px solid rgba(127,127,127,.18)' },
          },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 } },
              h('span', {
                title: `会话（${chats.length}）${awaitingCount ? ` · 待回复 ${awaitingCount}` : ''}`,
                style: {
                  flex: 1, minWidth: 0, fontWeight: 600, fontSize: '13px',
                  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                },
              }, `会话（${chats.length}）${awaitingCount ? ` · 待回复 ${awaitingCount}` : ''}`),
              h('button', {
                type: 'button',
                style: { ...S.btn, padding: '3px 10px', fontSize: '12px', flex: 'none' },
                onClick: onRefresh, disabled: busy === 'chats',
              }, busy === 'chats' ? '…' : '刷新')),
            h('div', { 'data-testid': 'chat-sidebar-actions', style: { display: 'flex', gap: '6px', minWidth: 0 } },
              h('button', {
                type: 'button',
                style: {
                  ...S.btn, flex: 1, padding: '4px 10px', fontSize: '12px', textAlign: 'center',
                  ...(pendingCount ? { background: 'rgba(217,119,6,.12)', borderColor: 'rgba(217,119,6,.5)', color: '#b45309', fontWeight: 600 } : {}),
                },
                title: 'AI 转人工与等待人工回复的买家',
                onClick: () => setShowHandoff(true),
              }, `待处理${pendingCount ? `(${pendingCount})` : ''}`),
              // 一键只看待回复：客服最怕漏掉在等的买家。
              h('button', {
                type: 'button',
                style: {
                  ...S.btn, flex: 1, padding: '4px 10px', fontSize: '12px', textAlign: 'center',
                  ...(onlyAwaiting ? { background: 'rgba(220,38,38,.12)', borderColor: 'rgba(220,38,38,.5)', color: '#dc2626' } : {}),
                },
                onClick: () => setOnlyAwaiting((v) => !v),
              }, onlyAwaiting ? '显示全部' : `只看待回复${awaitingCount ? `(${awaitingCount})` : ''}`))),
          h('div', { style: { overflow: 'auto', flex: 1 } },
            chats.length === 0 ? h('div', { style: S.empty }, '暂无会话') : null,
            shownChats.length === 0 && chats.length > 0
              ? h('div', { style: S.empty }, '没有待回复的会话（点「显示全部」看全部）')
              : null,
            shownChats.map((c) => {
              const active = activeChat && activeChat.session_id === c.session_id
              return h('div', {
                key: c.session_id,
                onClick: () => onPick(c),
                style: {
                  display: 'flex', gap: '10px', alignItems: 'center', padding: '10px 12px', cursor: 'pointer',
                  borderBottom: '1px solid rgba(127,127,127,.1)',
                  background: active ? 'rgba(15,157,110,.10)' : 'transparent',
                },
              },
                h(Avatar, { name: peerLabel(c), src: avatars[c.session_id] }),
                h('div', { style: { flex: 1, minWidth: 0 } },
                  h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px' } },
                    h('span', { style: { fontSize: '13px', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, peerLabel(c)),
                    // 待回复的给一个明确红点：光看时间戳分不出「谁在等」。
                    // 系统会话（评价消息 / 热门活动 / 互动消息）：看得见，但标出来「不用回」。
                    Number(c.system) === 1 ? h('span', {
                      style: { flex: 'none', fontSize: '10px', padding: '1px 5px', borderRadius: '6px', background: 'rgba(127,127,127,.16)', opacity: 0.75 },
                    }, '通知') : null,
                    isWaitingOnMe(c) ? h('span', {
                      style: { flex: 'none', fontSize: '10px', padding: '1px 5px', borderRadius: '6px', background: 'rgba(220,38,38,.15)', color: '#dc2626', fontWeight: 600 },
                    }, '待回复') : null,
                    c.ignored ? h('span', {
                      style: { flex: 'none', fontSize: '10px', padding: '1px 5px', borderRadius: '6px', background: 'rgba(127,127,127,.15)', opacity: 0.7 },
                    }, '已忽略') : null,
                    h('span', { style: { fontSize: '11px', opacity: 0.55, flex: 'none' } }, fmtTime(c.ts))),
                  h('div', { style: { fontSize: '12px', opacity: 0.65, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: '2px' } }, c.last_msg || ''),
                ),
                c.unread > 0 ? h('span', { style: { flex: 'none', minWidth: '18px', height: '18px', borderRadius: '9px', background: '#dc2626', color: '#fff', fontSize: '11px', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px' } }, String(c.unread)) : null
              )
            }))),
        h('div', { style: { display: 'flex', flexDirection: 'column', border: '1px solid rgba(127,127,127,.22)', borderRadius: '12px', overflow: 'hidden', minHeight: 0 } },
          activeChat === null
            ? h('div', { style: { ...S.empty, padding: '60px 0' } }, '选择左侧会话查看聊天记录')
            : [
              h('div', { key: 'head', style: { flex: 'none', display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 14px', borderBottom: '1px solid rgba(127,127,127,.18)' } },
                h(Avatar, { name: peerLabel(activeChat), src: avatars[activeChat.session_id], size: 28 }),
                h('div', { style: { flex: 1, minWidth: 0 } },
                  h('div', { style: { fontWeight: 600, fontSize: '14px' } }, peerLabel(activeChat)),
                  activeChat.item_title ? h('div', { style: { ...S.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, activeChat.item_title) : null),
                activeChat.item_id ? h('button', {
                  style: { ...S.btn, flex: 'none', padding: '4px 10px', fontSize: '12px', fontWeight: 600 },
                  title: '查看这个商品的资料和平台描述（人工回复时参考）',
                  onClick: openKnowledge,
                }, '商品资料') : null,
                // 对话收尾了就忽略掉，别让它一直占着「待回复」。
                // （原来这里是「打开 DSH 会话」按钮，已移除：回复不走 DSH 会话，
                //   点开只会是个空壳，反而误导。）
                h('button', {
                  style: {
                    ...S.btn, flex: 'none', padding: '4px 10px', fontSize: '12px',
                    ...(activeChat.ignored
                      ? { color: '#0f9d6e', borderColor: 'rgba(15,157,110,.45)' }
                      : { color: '#d97706', borderColor: 'rgba(217,119,6,.4)' }),
                  },
                  title: activeChat.ignored ? '恢复为待回复状态' : '对话已收尾，不再标记为待回复',
                  onClick: () => toggleIgnore(activeChat),
                }, activeChat.ignored ? '取消忽略' : '标记忽略'),
                                // 卖家接管中：AI 已退场 30 分钟（每次卖家发言续期）。
                props.manual && props.manual.blocked ? h('span', {
                  title: props.manual.manualReason || '卖家在闲鱼亲自回复过',
                  style: { flex: 'none', fontSize: '11px', padding: '2px 8px', borderRadius: '999px', background: 'rgba(217,119,6,.15)', color: '#b45309' },
                }, '人工接管中') : null,
                props.manual && props.manual.blocked ? h('button', {
                  style: { ...S.btn, flex: 'none', padding: '4px 10px', fontSize: '12px' },
                  onClick: () => props.onReleaseManual && props.onReleaseManual(activeChat.session_id),
                }, '恢复 AI') : null,
h('span', { style: { ...S.muted, flex: 'none' } }, fmtTime(activeChat.ts))),
              h('div', { key: 'body', ref: bodyRef, style: { flex: 1, minHeight: 0, overflow: 'auto', padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' } },
                messages.length === 0 ? h('div', { style: S.empty }, '没有可显示的消息') : null,
                messages.map((m) => {
                  const mine = String(m.send_user_id) === String(selfUserId)
                  const c = normalizeMessage(m)
                  const isTip = Boolean(c.tip && c.tip.tip) && !(c.text && c.text.text)
                  const key = m.message_id || `${m.created_at}-${Object.keys(c).join('')}`
                  if (isTip) {
                    return h('div', { key, style: { textAlign: 'center' } }, h(MessageContent, { message: c, mine }))
                  }
                  return h('div', { key, style: { display: 'flex', gap: '8px', flexDirection: mine ? 'row-reverse' : 'row', alignItems: 'flex-start' } },
                    h(Avatar, { name: mine ? '我' : (m.send_user_name || activeChat.peer_nick), src: mine ? '' : avatars[activeChat.session_id], size: 28 }),
                    h('div', { style: { maxWidth: '70%' } },
                      h(MessageContent, { message: c, mine }),
                      h('div', { style: { fontSize: '11px', opacity: 0.5, textAlign: mine ? 'right' : 'left', marginTop: '3px' } }, fmtTime(m.created_at)))
                  )
                })),
              Number(activeChat.system) === 1
                ? h('div', { key: 'noreply', style: { flex: 'none', padding: '12px', borderTop: '1px solid rgba(127,127,127,.18)', fontSize: '12.5px', opacity: 0.6 } },
                  '这是系统通知（评价 / 活动 / 互动消息），只读，不需要回复。')
                : null,
              Number(activeChat.system) === 1 ? null : h('div', { key: 'compose', style: { flex: 'none', display: 'flex', gap: '8px', padding: '12px', borderTop: '1px solid rgba(127,127,127,.18)' } },
                h('button', {
                  style: { ...S.btn, padding: '6px 10px', flex: 'none' },
                  title: '插入表情（闲鱼把 [表情名] 当表情渲染）',
                  onClick: () => setReplyText(`${replyText}[微笑]`),
                }, '😊'),
                h('input', {
                  style: S.input, value: replyText, placeholder: '回复买家…',
                  onChange: (e) => setReplyText(e.target.value),
                  onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSend() } },
                }),
                h('button', {
                  style: { ...S.btn, background: '#0f9d6e', color: '#fff', border: 'none', padding: '6px 16px', fontWeight: 600 },
                  onClick: onSend, disabled: busy === 'send' || !replyText.trim(),
                }, busy === 'send' ? '发送中…' : '发送')),
              // 诊断面板：悬浮在消息区底部，排查「为什么没回」。
              h(ChatDiagnostics, { key: 'diag', replyLog: props.replyLog }),
            ]
        )
      ),
        showHandoff ? h('div', { style: S.mask, onClick: () => setShowHandoff(false) },
          h('div', {
            style: {
              ...S.modal, width: 'min(760px, 94vw)', maxHeight: '82vh', display: 'flex', flexDirection: 'column', textAlign: 'left', padding: '16px 18px',
            },
            onClick: (e) => e.stopPropagation(),
          },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' } },
              h('div', { style: { fontWeight: 700, fontSize: '15px', flex: 1 } }, `待处理 / 转人工（${pendingCount}）`),
              h('button', { style: S.btn, onClick: () => setShowHandoff(false) }, '关闭')),
            h('div', { style: { ...S.muted, fontSize: '12px', marginBottom: '10px', lineHeight: 1.7 } },
              'AI 拿不准的转人工与本店买家在等回复的会话都在这里。打开会话直接回复；实物商品始终由人工处理。'),
            pendingCount === 0
              ? h('div', { style: S.empty }, '没有待处理事项')
              : h('div', { style: { overflow: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '10px' } },
                handoffTasks.length ? h('div', { key: 'handoff-label', style: { fontSize: '12px', fontWeight: 600, opacity: 0.65 } }, `AI 转人工（${handoffTasks.length}）`) : null,
                handoffTasks.map((task) => h('div', {
                  key: `task-${task.id}`,
                  style: { border: '1px solid rgba(127,127,127,.2)', borderRadius: '10px', padding: '12px 14px', background: 'rgba(127,127,127,.03)' },
                },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' } },
                    h('span', { style: { fontWeight: 600 } }, task.buyer_nick || '买家'),
                    h('span', { style: S.tag('warn') }, 'AI 转人工'),
                    h('span', { style: { flex: 1 } }),
                    h('span', { style: { ...S.muted, fontSize: '11px' } }, task.created_at || '')),
                  h('div', { style: { fontSize: '13px', lineHeight: 1.7, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } },
                    task.buyer_text || '（未记录买家原话）'),
                  task.detail ? h('div', { style: { ...S.muted, fontSize: '12px', marginTop: '5px', lineHeight: 1.6 } },
                    `转人工原因：${task.detail}`) : null,
                  h('div', { style: { display: 'flex', gap: '8px', marginTop: '10px' } },
                    h('button', {
                      style: { ...S.btn, color: '#0f9d6e', borderColor: 'rgba(15,157,110,.45)', fontWeight: 600 },
                      onClick: () => { setShowHandoff(false); props.onOpenHandoff && props.onOpenHandoff(task) },
                    }, '打开会话'),
                    h('button', {
                      style: S.btn,
                      onClick: () => props.onResolveHandoff && props.onResolveHandoff(task),
                    }, '标记已处理')))),
                awaitingOwnChats.length ? h('div', { key: 'await-label', style: { fontSize: '12px', fontWeight: 600, opacity: 0.65, marginTop: '4px' } }, `买家在等回复（${awaitingOwnChats.length}）`) : null,
                awaitingOwnChats.map((c) => h('div', {
                  key: `chat-${c.session_id}`,
                  style: { border: '1px solid rgba(127,127,127,.2)', borderRadius: '10px', padding: '12px 14px', background: 'rgba(127,127,127,.03)' },
                },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' } },
                    h('span', { style: { fontWeight: 600 } }, peerLabel(c)),
                    h('span', { style: S.tag('warn') }, '待回复'),
                    h('span', { style: { flex: 1 } }),
                    h('span', { style: { ...S.muted, fontSize: '11px' } }, fmtTime(c.ts))),
                  c.item_title ? h('div', { style: { ...S.muted, fontSize: '12px', marginBottom: '4px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, c.item_title) : null,
                  h('div', { style: { fontSize: '13px', lineHeight: 1.7, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } },
                    c.last_msg || '（没有消息预览，请打开会话查看）'),
                  h('div', { style: { display: 'flex', gap: '8px', marginTop: '10px' } },
                    h('button', {
                      style: { ...S.btn, color: '#0f9d6e', borderColor: 'rgba(15,157,110,.45)', fontWeight: 600 },
                      onClick: () => { setShowHandoff(false); onPick(c) },
                    }, '打开会话'),
                    h('button', {
                      style: S.btn,
                      onClick: async () => { await toggleIgnore(c); setShowHandoff(false) },
                    }, '标记已处理')))))))
        : null,
        showKnowledge ? h('div', { style: S.mask, onClick: () => setShowKnowledge(false) },
          h('div', {
            style: {
              ...S.modal, width: 'min(720px, 94vw)', maxHeight: '82vh', display: 'flex', flexDirection: 'column', textAlign: 'left', padding: '16px 18px',
            },
            onClick: (e) => e.stopPropagation(),
          },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' } },
              h('div', { style: { fontWeight: 700, fontSize: '15px', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                `商品资料 · ${knowledge && knowledge.title ? knowledge.title : '读取中…'}`),
              h('button', { style: S.btn, onClick: () => setShowKnowledge(false) }, '关闭')),
            !knowledge || knowledge.loading
              ? h('div', { style: S.empty }, '正在读取商品资料…')
              : knowledge.error
                ? h('div', { style: { color: '#dc2626', fontSize: '13px' } }, knowledge.error)
                : h('div', { style: { overflow: 'auto', flex: 1 } },
                  h('div', { style: { marginBottom: '10px' } },
                    h('span', { style: S.tag(knowledge.goodsType === 'virtual' ? 'warn' : '') },
                      knowledge.goodsType === 'virtual' ? '虚拟商品' : '实物商品'),
                    h('span', { style: { ...S.muted, fontSize: '12px', marginLeft: '8px' } },
                      knowledge.goodsType === 'virtual' ? 'AI 只在开启后才使用这份资料' : '人工回复时直接查阅；不接入 AI')),
                  h('div', { style: { fontWeight: 600, fontSize: '13px', marginBottom: '6px' } }, '本店商品资料'),
                  knowledge.knowledge
                    ? h('div', { style: { whiteSpace: 'pre-wrap', lineHeight: 1.75, fontSize: '13px', padding: '10px 12px', borderRadius: '10px', background: 'rgba(127,127,127,.06)' } }, knowledge.knowledge)
                    : h('div', { style: { ...S.muted, fontSize: '12.5px' } }, '还没有填写商品资料；可以在「商品」里补充成色、尺码、瑕疵、配件和发货方式。'),
                  h('div', { style: { fontWeight: 600, fontSize: '13px', margin: '14px 0 6px' } }, '平台商品描述'),
                  h('div', { style: { whiteSpace: 'pre-wrap', lineHeight: 1.75, fontSize: '13px' } }, knowledge.description || '（没有读取到平台描述）')))
        ) : null
      )
    }

    function InfoDialog({ title, loading, error, data, onClose }) {
      return h('div', { style: S.mask, onClick: onClose },
        h('div', {
          style: { ...S.modal, width: 'min(720px, 92vw)', maxHeight: '82vh', display: 'flex', flexDirection: 'column', textAlign: 'left' },
          onClick: (e) => e.stopPropagation(),
        },
          h('div', { style: { display: 'flex', alignItems: 'center', marginBottom: '10px', gap: '10px' } },
            h('h3', { style: { ...S.title, fontSize: '16px', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, title),
            h('button', { style: S.btn, onClick: onClose }, '关闭')),
          loading
            ? h('div', { style: S.empty }, '读取中…')
            : error
              ? h('div', { style: { color: '#dc2626', fontSize: '13px' } }, error)
              : h('pre', {
                style: {
                  flex: 1, overflow: 'auto', margin: 0, fontSize: '12px', lineHeight: 1.5, whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word', background: 'rgba(127,127,127,.06)', borderRadius: '8px', padding: '12px',
                },
              }, JSON.stringify(data, null, 2))))
    }

    function LoginDialog(props) {
      const { login, onClose } = props
      let body
      if (login.state === 'waiting' && login.qr) {
        body = h('img', { style: S.qr, src: login.qr, alt: '闲鱼登录二维码' })
      } else if (login.state === 'done') {
        body = login.verified === false
          // 扫码成功但平台还没认下这份 session：如实告诉用户，别让他以为已经登上了。
          ? h('div', { style: { padding: '16px 0', color: '#b45309', fontSize: '13px', lineHeight: 1.6 } },
            h('div', { style: { fontWeight: 600 } }, '已扫码，但登录态还没生效'),
            h('div', { style: { marginTop: 6, opacity: 0.85 } },
              login.warning || '平台暂未下发有效登录态。插件会自动重试；若一直显示「登录已过期」，请再扫一次。'))
          : h('div', { style: { padding: '40px 0', color: '#2ea043' } }, '登录成功')
      } else if (login.state === 'error') {
        body = h('div', { style: { padding: '20px 0', color: '#d9534f', fontSize: '13px' } }, login.message || '登录失败')
      } else {
        body = h('div', { style: { padding: '40px 0' } }, '正在准备二维码…')
      }

      return h('div', { style: S.mask, onClick: onClose },
        h('div', { style: S.modal, onClick: (e) => e.stopPropagation() },
          h('div', { style: { fontWeight: 600 } }, '扫码登录闲鱼'),
          body,
          h('div', { style: { ...S.muted, marginTop: 8 } }, '用闲鱼 App 扫码，手机端确认'),
          h('div', { style: { marginTop: 12 } },
            h('button', { style: S.btn, onClick: onClose }, '关闭'))))
    }

    // 开始使用：把「能不能用」拆成几件能点的事，不懂技术也能照着做。
    function StartTab(props) {
      const { steps, shopItems = [], onLogin, onGo, onQuickSetup, busy, notice } = props
      const [itemId, setItemId] = useState('')
      const [content, setContent] = useState('')
      const [mode, setMode] = useState('reuse')
      const [local, setLocal] = useState('')

      const s = steps || {}
      const rows = [
        {
          key: 'login', done: Boolean(s.loggedIn),
          title: '登录闲鱼账号',
          hint: s.loggedIn ? `已登录 ${s.account || ''}` : '用小号扫码，插件要靠它收发消息',
          action: s.loggedIn ? null : { label: '扫码登录', onClick: onLogin },
        },
        {
          key: 'service', done: Number(s.serviceCount) > 0,
          title: '有一个客服配置',
          hint: '决定 Agent 用什么提示词、哪些技能和工具',
          action: { label: '去客服页', onClick: () => onGo('services') },
        },
        {
          key: 'bind', done: Number(s.boundCount) > 0,
          title: '商品绑定到客服',
          hint: '买家问这个商品时走对应客服',
          action: { label: '去商品页', onClick: () => onGo('items') },
        },
        {
          key: 'card', done: Number(s.cardCount) > 0,
          title: '配置发货内容',
          hint: '网盘链接或卡密，拍下自动发',
          action: { label: '去卡券页', onClick: () => onGo('cards') },
        },
        {
          key: 'im', done: Boolean(s.imReady) && !(s.imHealth && s.imHealth.circuit),
          title: (s.imHealth && s.imHealth.circuit) ? '消息通道已熔断（频繁掉线）' : '消息通道已连接',
          hint: (s.imHealth && s.imHealth.circuit)
            ? '5 分钟内连续掉线 5 次，已暂停重连 15 分钟；先用手机端确认账号是否正常'
            : (Boolean(s.imReady)
              ? `自动回复${s.watchOn ? '已开启' : '只在轮询'} · AI 客服${s.aiOn ? '可用' : '不可用'}`
              : '正在连接，稍等几秒'),
          action: null,
        },
        // AI 链路自检：DSH 升级后 agent 可能悄悄失效，每天自动跑一次。
        {
          key: 'ai',
          done: Boolean(s.selfCheck && s.selfCheck.ok),
          title: (s.selfCheck && !s.selfCheck.ok) ? 'AI 自检未通过' : 'AI 会自动回复',
          hint: (s.selfCheck && !s.selfCheck.ok)
            ? `上次自检：${s.selfCheck.reason || '失败'}${s.selfCheck.detail ? '（' + s.selfCheck.detail + '）' : ''}`
            : (s.selfCheck && s.selfCheck.ok ? '上次自检通过' : '还没跑过自检（启动 5 分钟后自动跑一次）'),
          action: null,
        },
      ]
      const doneCount = rows.filter((r) => r.done).length
      const panel = { border: '1px solid rgba(127,127,127,.22)', borderRadius: '12px', padding: '16px', background: 'rgba(127,127,127,.03)' }

      const submit = async () => {
        if (!itemId) { setLocal('先选一个商品'); return }
        if (mode !== 'generate' && !content.trim()) { setLocal('把网盘链接粘进来'); return }
        setLocal('')
        await onQuickSetup({ itemId, content: content.trim(), mode })
      }

      return h('div', { style: { display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'flex-start' } },
        h('div', { style: { flex: '1 1 360px', minWidth: '320px' } },
          h('div', { style: { ...panel, marginBottom: '12px' } },
            h('div', { style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: '10px' } },
              h('div', { style: { fontWeight: 600 } }, '准备情况'),
              h('div', { style: { ...S.muted } }, `${doneCount} / ${rows.length}`)),
            rows.map((r) => h('div', {
              key: r.key,
              style: { display: 'flex', gap: '10px', alignItems: 'center', padding: '8px 0', borderTop: '1px solid rgba(127,127,127,.1)' },
            },
              h('span', {
                style: {
                  width: '18px', height: '18px', borderRadius: '50%', flex: 'none', fontSize: '11px',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: r.done ? '#0f9d6e' : 'rgba(127,127,127,.18)',
                  color: r.done ? '#fff' : 'inherit',
                },
              }, r.done ? '✓' : ''),
              h('div', { style: { flex: 1, minWidth: 0 } },
                h('div', { style: { fontSize: '13px', fontWeight: r.done ? 400 : 600 } }, r.title),
                h('div', { style: { fontSize: '12px', opacity: 0.6 } }, r.hint)),
              r.action ? h('button', { style: { ...S.btn, padding: '3px 10px', fontSize: '12px', flex: 'none' }, onClick: r.action.onClick }, r.action.label) : null))),

          notice ? h('div', { style: { ...S.muted, marginBottom: '10px' } }, notice) : null),

        h('div', { style: { flex: '1 1 380px', minWidth: '320px' } },
          h('div', { style: panel },
            h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, '一键配置一个商品'),
            h('div', { style: { fontSize: '12px', opacity: 0.6, marginBottom: '12px' } },
              '选商品、粘链接，剩下的（客服、绑定、卡券）自动完成。'),
            h('label', { style: S.label }, '商品'),
            h('select', {
              style: { ...S.input, marginBottom: '10px' },
              value: itemId,
              onChange: (e) => setItemId(e.target.value),
            },
              h('option', { value: '' }, shopItems.length ? '选择商品…' : '暂无在售商品'),
              shopItems.map((it) => h('option', { key: it.item_id, value: it.item_id }, `${it.title || '(无标题)'} · ${it.item_id}`))),
            h('label', { style: S.label }, '发货方式'),
            h('div', { style: { display: 'flex', gap: '6px', marginBottom: '10px' } },
              [['reuse', '复用链接'], ['pool', '多条库存'], ['generate', '每单生成']].map(([value, label]) => h('button', {
                key: value,
                onClick: () => setMode(value),
                style: {
                  ...S.btn, padding: '3px 10px', fontSize: '12px',
                  color: mode === value ? '#0f9d6e' : undefined,
                  borderColor: mode === value ? '#0f9d6e' : undefined,
                },
              }, label))),
            mode === 'generate'
              ? h('div', { style: { fontSize: '12px', opacity: 0.6, marginBottom: '10px' } }, '每单调用夸克网盘技能生成新链接，不用填内容。')
              : h('div', null,
                h('label', { style: S.label }, mode === 'pool' ? '库存内容（每条之间用 --- 分隔）' : '网盘链接'),
                h('textarea', {
                  style: { ...S.area, minHeight: '90px' },
                  value: content,
                  placeholder: '链接：https://pan.quark.cn/s/xxxx?pwd=abcd\n提取码：abcd',
                  onChange: (e) => setContent(e.target.value),
                })),
            local ? h('div', { style: { color: '#dc2626', fontSize: '12px', margin: '8px 0' } }, local) : null,
            h('button', {
              style: { ...S.btn, marginTop: '12px', background: '#0f9d6e', color: '#fff', border: 'none', fontWeight: 600, width: '100%', padding: '8px' },
              onClick: submit,
              disabled: !!busy,
            }, busy === 'quick' ? '配置中…' : '一键配置')),
          h('div', { style: { fontSize: '12px', opacity: 0.55, marginTop: '10px', lineHeight: 1.7 } },
            '配置完成后，买家拍下会自动发货，咨询由客服 Agent 回复。卡券和客服都可以在各自页面继续微调。')))
    }

    // 网盘：只服务虚拟商品。授权 → 扫描网盘目录/文件 → 映射到闲鱼商品。
    // 映射是「网盘虚拟商品 ↔ 闲鱼商品」的唯一写入口：映射时会自动把闲鱼商品
    // 标记为虚拟商品，并创建/接通生成型卡券，保证自动发货真正跑得通。
    function NetdiskTab(props) {
      const { onNotice, onChanged } = props
      const [status, setStatus] = useState(null)
      const [busy, setBusy] = useState('')
      const [authCode, setAuthCode] = useState('')
      const [local, setLocal] = useState('')
      const [shopItems, setShopItems] = useState([])
      const [sources, setSources] = useState([])
      const [authUrl, setAuthUrl] = useState('')
      const [activeProvider, setActiveProvider] = useState('')
      const [browsePath, setBrowsePath] = useState('')
      const [pathInput, setPathInput] = useState('')
      const [entries, setEntries] = useState([])
      const [browsing, setBrowsing] = useState(false)
      const [choice, setChoice] = useState({})
      const [strategy, setStrategy] = useState('reuse')
      const [expireDays, setExpireDays] = useState(7)
      const [tested, setTested] = useState(null)

      const panel = { border: '1px solid rgba(127,127,127,.22)', borderRadius: '12px', padding: '16px 18px', marginBottom: '14px', background: 'rgba(127,127,127,.03)' }
      const tiny = { fontSize: '12px', opacity: 0.62, lineHeight: 1.6 }
      const normPath = (value) => String(value || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/')
      const itemOf = (itemId) => shopItems.find((it) => String(it.item_id) === String(itemId))

      const loadSources = useCallback(async () => {
        try {
          const src = await rpc({ op: 'cardSources' }, 30000).catch(() => [])
          setSources(Array.isArray(src) ? src : [])
        } catch { /* 保留旧列表 */ }
      }, [])

      const loadItems = useCallback(async () => {
        try {
          const items = await rpc({ op: 'shopItems', limit: 50 }, 60000).catch(() => ({ items: [] }))
          setShopItems((items && items.items) || [])
        } catch { /* 下拉拉不到不影响授权和扫描 */ }
      }, [])

      const load = useCallback(async (provider) => {
        await Promise.all([loadSources(), loadItems()])
        try {
          const st = await rpc({ op: 'netdiskStatus', provider: provider || undefined }, 120000)
          setStatus(st)
          if (st?.provider) setActiveProvider(st.provider)
          return st
        } catch (err) {
          setLocal(String(err.message || err))
          return null
        }
      }, [loadSources, loadItems])

      useEffect(() => { void load() }, [load])

      const auth = (status && status.auth) || {}
      const authorized = auth.state === 'authorized' || auth.state === 'ok'

      const scan = useCallback(async (provider = activeProvider, path = browsePath) => {
        if (!provider) return
        setBrowsing(true)
        try {
          const out = await rpc({ op: 'netdiskVirtualList', provider, path: normPath(path) }, 120000)
          setEntries(Array.isArray(out?.entries) ? out.entries : [])
          const nextPath = String(out?.path || normPath(path))
          setBrowsePath(nextPath)
          setPathInput(nextPath)
        } catch (err) {
          setEntries([])
          setLocal(`读取网盘目录失败：${err.message || err}`)
        } finally {
          setBrowsing(false)
        }
      }, [activeProvider, browsePath])

      useEffect(() => {
        if (!activeProvider || !authorized) { setEntries([]); return undefined }
        void scan(activeProvider, browsePath)
        return undefined
      }, [activeProvider, browsePath, authorized, scan])

      async function doAuth() {
        if (!authCode.trim()) { setLocal('请粘贴授权码'); return }
        setBusy('auth'); setLocal('')
        try {
          await rpc({ op: 'netdiskAuth', provider: activeProvider || undefined, authCode: authCode.trim() }, 180000)
          setAuthCode('')
          await load(activeProvider || undefined)
          if (onNotice) onNotice('授权成功')
        } catch (err) {
          setLocal(`授权失败：${err.message || err}`)
        } finally { setBusy('') }
      }

      async function doLogin() {
        setBusy('auth'); setLocal('')
        try {
          const out = await rpc({ op: 'netdiskAuth', provider: 'baidu', authConfirmed: true }, 200000)
          if (out && out.pending && out.authUrl) {
            const url = String(out.authUrl)
            setAuthUrl(url)
            try { window.open(url, '_blank', 'noopener,noreferrer') } catch { /* 弹窗被拦就给复制按钮 */ }
            setLocal('已打开浏览器授权页。授权成功后回到这里点「刷新状态」；没弹出就点下面的复制按钮。')
            return
          }
          setAuthUrl('')
          const st = await load('baidu')
          const state = st?.auth?.state
          if (state === 'authorized' || state === 'ok') {
            setLocal('百度网盘授权成功')
            if (onNotice) onNotice('百度网盘授权成功')
          } else {
            setLocal(`授权未完成：${(st && st.auth && st.auth.hint) || '请在浏览器里完成登录后点「刷新状态」'}`)
          }
        } catch (err) {
          setLocal(String(err.message || err))
        } finally { setBusy('') }
      }

      async function copyAuthUrl() {
        if (!authUrl) return
        try {
          await navigator.clipboard.writeText(authUrl)
          setLocal('授权链接已复制，粘贴到浏览器打开即可')
        } catch {
          setLocal('复制失败，请手动选中下方链接复制')
        }
      }

      async function switchProvider(pv) {
        setBusy('switch'); setLocal('')
        try {
          await rpc({ op: 'selectNetdisk', provider: pv.id }, 30000)
          setBrowsePath('')
          setPathInput('')
          setEntries([])
          setTested(null)
          await load(pv.id)
          if (onNotice) onNotice(`已切换到${pv.label}`)
        } catch (err) {
          setLocal(String(err.message || err))
        } finally { setBusy('') }
      }

      function selectPath(next) {
        const p = normPath(next)
        setPathInput(p)
        if (p === browsePath) { void scan(activeProvider, p); return }
        setBrowsePath(p)
        setTested(null)
      }

      function enterDir(entry) {
        if (!entry?.isDir) return
        selectPath(entry.path)
      }

      async function mapEntry(entry) {
        const itemId = String(choice[entry.path] !== undefined ? choice[entry.path] : (entry.mapped?.itemId || ''))
        if (!itemId) { setLocal('先选择要映射的闲鱼商品'); return }
        const item = itemOf(itemId)
        const title = String(item?.title || entry.mapped?.itemTitle || itemId)
        const convert = item && item.goods_type !== 'virtual'
          ? `该商品当前是实物商品，映射后会自动改为虚拟商品。\n`
          : ''
        if (window.confirm && !window.confirm(`把「${entry.path}」映射到闲鱼商品「${title}」？\n\n${convert}映射后会自动创建网盘生成型卡券。`)) return
        setBusy('map'); setLocal(''); setTested(null)
        try {
          await rpc({
            op: 'mapVirtualAsset', provider: activeProvider, path: entry.path, itemId, title,
            strategy, expireDays: Number(expireDays) || 7,
          }, 120000)
          await loadItems()
          await loadSources()
          await scan(activeProvider, browsePath)
          if (onNotice) onNotice(`已映射：${entry.name} → ${title}`)
          if (onChanged) await onChanged()
        } catch (err) {
          setLocal(`映射失败：${err.message || err}`)
        } finally { setBusy('') }
      }

      async function unmapEntry(entry, source = null) {
        const provider = source?.provider || activeProvider
        const target = source?.item_id || entry?.mapped?.itemId || ''
        const path = source?.path || entry?.path || ''
        const label = source?.item_id
          ? `商品 ${source.item_id}`
          : `「${entry?.name || path}」`
        if (window.confirm && !window.confirm(`解除 ${label} 的网盘映射？\n\n对应的生成型卡券会被停用，避免继续发旧链接。`)) return
        setBusy('unmap'); setLocal(''); setTested(null)
        try {
          await rpc({
            op: 'unmapVirtualAsset', provider, path, itemId: target,
          }, 60000)
          await loadSources()
          if (activeProvider === provider) await scan(activeProvider, browsePath)
          if (onNotice) onNotice('已解除网盘映射')
          if (onChanged) await onChanged()
        } catch (err) {
          setLocal(`解除失败：${err.message || err}`)
        } finally { setBusy('') }
      }

      async function testEntry(entry) {
        if (!entry?.path) return
        setBusy('test'); setLocal(''); setTested(null)
        try {
          const out = await rpc({
            op: 'netdiskTestShare', provider: activeProvider, path: entry.path,
            expireDays: Number(expireDays) || 7,
          }, 180000)
          setTested(out)
        } catch (err) {
          setLocal(`测试失败：${err.message || err}`)
        } finally { setBusy('') }
      }

      const parts = browsePath ? browsePath.split('/').filter(Boolean) : []
      const mappedEntries = entries.filter((e) => e.mapped)
      const pathButton = (label, path, active = false) => h('button', {
        key: path || 'root',
        style: { ...S.btn, padding: '2px 8px', fontSize: '12px', ...(active ? { fontWeight: 700, color: '#0f9d6e', borderColor: 'rgba(15,157,110,.45)' } : {}) },
        onClick: () => selectPath(path),
      }, label)

      return h('div', null,
        local ? h('div', { style: { color: '#dc2626', fontSize: '13px', marginBottom: '10px' } }, local) : null,
        tested ? h('div', {
          style: { border: '1px solid rgba(15,157,110,.35)', borderRadius: '10px', padding: '12px', background: 'rgba(15,157,110,.06)', marginBottom: '12px' },
        },
          h('div', { style: { fontWeight: 600, marginBottom: '6px' } }, '测试成功，买家将收到：'),
          h('div', { style: { whiteSpace: 'pre-wrap', lineHeight: 1.7, fontSize: '13px' } }, tested.text)) : null,

        h('div', { style: { ...panel, padding: '12px 14px' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
            h('div', { style: { fontWeight: 600, marginRight: '4px' } }, '网盘'),
            ((status && status.providers) || [{ id: 'quark', label: '夸克网盘', state: 'unknown' }, { id: 'baidu', label: '百度网盘', state: 'unknown' }])
              .map((pv) => h('button', {
                key: pv.id,
                style: { ...S.btn, ...(activeProvider === pv.id ? { background: '#2563eb', color: '#fff', borderColor: '#2563eb' } : {}) },
                disabled: !!busy,
                onClick: () => switchProvider(pv),
              }, `${pv.label}${pv.ok ? ' ✓' : ''}`)),
            h('div', { style: { flex: 1 } }),
            h('button', { style: S.btn, disabled: !!busy, onClick: () => load(activeProvider || undefined) }, '刷新状态')),
          h('div', { style: { ...tiny, marginTop: '6px' } },
            '网盘只服务虚拟商品；实物账号可以完全不配置网盘。授权后扫描网盘里的虚拟商品目录/文件，再映射到闲鱼商品。')),

        h('div', { style: panel },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' } },
            h('div', { style: { fontWeight: 600, flex: 1 } }, (status && status.label) || '网盘'),
            h('span', { style: S.tag(authorized ? 'completed' : (status && status.probe && status.probe.ok ? 'warn' : 'err')) },
              authorized ? '已授权' : (status && status.probe && status.probe.ok ? '工具就绪，未授权' : '未安装')),
            status && status.probe && status.probe.version
              ? h('span', { style: tiny }, `CLI ${status.probe.version}`)
              : null),
          status && status.probe && !status.probe.ok
            ? h('div', { style: { ...tiny, color: '#dc2626' } },
              /cli_not_installed/.test(String(status.probe.error))
                ? (activeProvider === 'baidu' ? '找不到 bdpan：请先安装百度网盘官方 CLI。' : '没有找到夸克 CLI。到「Skill 市场」安装「夸克网盘」后再点「刷新状态」。')
                : /node_not_found/.test(String(status.probe.error))
                  ? '找不到 node：设置环境变量 DSH_NODE_BINARY 指向 node.exe 后刷新。'
                  : `无法调用网盘 CLI：${status.probe.error || ''}`)
            : null,
          authorized
            ? h('div', { style: tiny }, `账号：${auth.account || '已授权'} · 映射时按目录/文件解析，不依赖关键词搜索。`)
            : (activeProvider === 'baidu'
              ? h('div', null,
                h('button', {
                  style: { ...S.btn, background: '#0f9d6e', color: '#fff', border: 'none', fontWeight: 600 },
                  disabled: !!busy, onClick: doLogin,
                }, busy === 'auth' ? '正在打开授权页…' : '去百度网盘授权登录'),
                h('div', { style: { ...tiny, marginTop: '8px' } }, '会自动打开浏览器；授权成功后回到这里点「刷新状态」。'),
                authUrl ? h('div', { style: { marginTop: '10px' } },
                  h('button', { style: { ...S.btn, fontWeight: 600 }, onClick: copyAuthUrl }, '复制授权链接'),
                  h('div', { style: { ...tiny, marginTop: '6px', wordBreak: 'break-all', userSelect: 'all' } }, authUrl)) : null)
              : h('div', null,
                h('label', { style: S.label }, '授权码（夸克网盘 Skill 里获取，形如 CAC-…）'),
                h('div', { style: { display: 'flex', gap: '8px' } },
                  h('input', { style: S.input, value: authCode, placeholder: '粘贴授权码', onChange: (e) => setAuthCode(e.target.value) }),
                  h('button', {
                    style: { ...S.btn, background: '#0f9d6e', color: '#fff', border: 'none', fontWeight: 600, whiteSpace: 'nowrap' },
                    disabled: !!busy, onClick: doAuth,
                  }, busy === 'auth' ? '授权中…' : '保存并自检'))))),

        h('div', { style: panel },
          h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, '网盘里的虚拟商品'),
          h('div', { style: tiny, marginBottom: '10px' },
            '这里列的是网盘里真实存在的目录/文件。一个目录或文件都可以映射成一个闲鱼虚拟商品；映射会自动把商品转为虚拟，并接通生成型卡券。'),
          !authorized
            ? h('div', { style: S.empty }, '先完成上面当前网盘的授权，才能扫描虚拟商品列表')
            : [
              h('div', { key: 'path', style: { display: 'flex', gap: '8px', alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: '8px' } },
                h('div', { style: { flex: '1 1 300px' } },
                  h('label', { style: S.label }, '网盘目录（留空 = 根目录）'),
                  h('input', {
                    style: S.input, value: pathInput, placeholder: '例如 虚拟商品/资料包',
                    onChange: (e) => setPathInput(e.target.value),
                    onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); selectPath(pathInput) } },
                  })),
                h('button', { style: S.btn, disabled: !!busy, onClick: () => selectPath(pathInput) }, '打开目录'),
                h('button', { style: S.btn, disabled: !!busy, onClick: () => selectPath('') }, '根目录'),
                h('button', { style: S.btn, disabled: !!busy || browsing, onClick: () => scan(activeProvider, browsePath) }, browsing ? '扫描中…' : '重新扫描')),
              h('div', { key: 'crumb', style: { display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', marginBottom: '10px', fontSize: '12px' } },
                pathButton('根目录', '', browsePath === ''),
                parts.map((part, i) => [
                  h('span', { key: `slash-${i}`, style: { opacity: 0.45 } }, '/'),
                  pathButton(part, parts.slice(0, i + 1).join('/'), i === parts.length - 1),
                ])),
              h('div', { key: 'opts', style: { display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '10px' } },
                h('span', { style: { ...tiny, opacity: 0.75 } }, '新映射默认：'),
                h('select', {
                  style: { ...S.input, width: 'auto' }, value: strategy,
                  onChange: (e) => setStrategy(e.target.value),
                },
                  h('option', { value: 'reuse' }, '复用分享链接'),
                  h('option', { value: 'fresh' }, '每单新建链接')),
                h('span', { style: tiny }, '有效期'),
                h('input', {
                  style: { ...S.input, width: '72px' }, type: 'number', min: 1, max: 180,
                  value: expireDays, onChange: (e) => setExpireDays(e.target.value),
                }),
                h('span', { style: tiny }, '天')),
              browsing
                ? h('div', { key: 'loading', style: S.empty }, '正在读取网盘目录…')
                : entries.length === 0
                  ? h('div', { key: 'empty', style: S.empty }, '这个目录是空的')
                  : h('div', { key: 'table', style: S.tableWrap },
                    h('div', { style: { display: 'grid', gridTemplateColumns: '1.7fr .7fr 1.2fr 1.9fr 1.35fr', gap: '10px', padding: '9px 12px', borderBottom: '1px solid rgba(127,127,127,.12)', fontSize: '13px', fontWeight: 600, opacity: 0.65 } },
                      h('span', null, '网盘目录 / 文件'),
                      h('span', null, '类型'),
                      h('span', null, '映射状态'),
                      h('span', null, '映射到闲鱼商品'),
                      h('span', null, '操作')),
                    entries.map((entry) => {
                      const selected = String(choice[entry.path] !== undefined ? choice[entry.path] : (entry.mapped?.itemId || ''))
                      const mappedTitle = entry.mapped
                        ? (itemOf(entry.mapped.itemId)?.title || entry.mapped.itemTitle || entry.mapped.itemId)
                        : ''
                      return h('div', {
                        key: entry.path,
                        style: { display: 'grid', gridTemplateColumns: '1.7fr .7fr 1.2fr 1.9fr 1.35fr', gap: '10px', padding: '10px 12px', borderBottom: '1px solid rgba(127,127,127,.1)', fontSize: '13px', alignItems: 'center' },
                      },
                        h('div', { style: { minWidth: 0 } },
                          entry.isDir
                            ? h('button', {
                              style: { background: 'transparent', border: 'none', padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'left', fontWeight: 600 },
                              title: '进入目录', onClick: () => enterDir(entry),
                            }, `📁 ${entry.name}`)
                            : h('span', { title: entry.name }, `📄 ${entry.name}`),
                          h('div', { style: { ...tiny, fontSize: '10.5px', wordBreak: 'break-all' } }, entry.path)),
                        h('span', { style: tiny }, entry.isDir ? '目录' : `${entry.size ? `${(entry.size / 1024 / 1024).toFixed(1)} MB` : '文件'}`),
                        h('div', null, entry.mapped
                          ? h('span', { style: S.tag('completed'), title: mappedTitle }, '已映射')
                          : h('span', { style: S.tag('warn') }, '未映射')),
                        h('select', {
                          style: { ...S.input, padding: '5px 8px', fontSize: '12px' },
                          value: selected,
                          onChange: (e) => setChoice((prev) => ({ ...prev, [entry.path]: e.target.value })),
                        },
                          h('option', { value: '' }, '选择闲鱼商品…'),
                          shopItems.map((it) => h('option', { key: it.item_id, value: String(it.item_id) },
                            `${it.title || '(无标题)'} · ${it.item_id}${it.goods_type === 'virtual' ? ' · 虚拟' : ' · 实物→映射后转虚拟'}`))),
                        h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
                          entry.isDir ? h('button', { style: { ...S.btn, padding: '3px 8px', fontSize: '12px' }, disabled: !!busy, onClick: () => enterDir(entry) }, '进入') : null,
                          h('button', {
                            style: { ...S.btn, padding: '3px 8px', fontSize: '12px', color: '#0f9d6e', borderColor: 'rgba(15,157,110,.45)', fontWeight: 600 },
                            disabled: !!busy || !selected, onClick: () => mapEntry(entry),
                          }, busy === 'map' ? '…' : (entry.mapped ? '改映射' : '映射')),
                          entry.mapped ? h('button', {
                            style: { ...S.btn, padding: '3px 8px', fontSize: '12px' }, disabled: !!busy,
                            onClick: () => testEntry(entry),
                          }, busy === 'test' ? '…' : '测试') : null,
                          entry.mapped ? h('button', {
                            style: { ...S.btn, padding: '3px 8px', fontSize: '12px', color: '#dc2626' }, disabled: !!busy,
                            onClick: () => unmapEntry(entry),
                          }, busy === 'unmap' ? '…' : '解除') : null))
                    })),
            ]),

        sources.length ? h('div', { style: { ...panel, marginTop: '2px' } },
          h('div', { style: { fontWeight: 600, marginBottom: '6px' } }, `已映射的虚拟商品（${sources.length}）`),
          h('div', { style: tiny, marginBottom: '8px' }, '同一商品可以只保留一条生效映射；改映射会自动更新生成型卡券指向的网盘来源。'),
          h('div', { style: S.tableWrap },
            h('div', { style: { display: 'grid', gridTemplateColumns: '1.8fr .8fr 2.2fr 1fr .6fr', gap: '10px', padding: '9px 12px', borderBottom: '1px solid rgba(127,127,127,.12)', fontSize: '13px', fontWeight: 600, opacity: 0.65 } },
              h('span', null, '闲鱼商品'), h('span', null, '网盘'), h('span', null, '网盘路径'), h('span', null, '策略'), h('span', null, '操作')),
            sources.map((src) => h('div', { key: src.id, style: { display: 'grid', gridTemplateColumns: '1.8fr .8fr 2.2fr 1fr .6fr', gap: '10px', padding: '9px 12px', borderBottom: '1px solid rgba(127,127,127,.1)', fontSize: '13px', alignItems: 'center' } },
              h('span', { title: src.item_id }, itemOf(src.item_id)?.title || src.item_id),
              h('span', { style: S.tag(src.provider === 'baidu' ? 'warn' : 'completed') }, src.provider === 'baidu' ? '百度' : '夸克'),
              h('span', { style: { ...S.mono, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: src.path }, src.path || '（空）'),
              h('span', { style: tiny }, `${src.strategy === 'fresh' ? '每单新链接' : '复用链接'} · ${src.expire_days}天`),
              h('button', { style: { ...S.btn, padding: '2px 8px', fontSize: '12px', color: '#dc2626' }, disabled: !!busy, onClick: () => unmapEntry(null, src) }, '解除'))))) : null,
        h('div', { style: { ...tiny, marginTop: '8px' } },
          '百度网盘只授权了 /apps/bdpan 目录；这里的路径都相对该目录。映射后无需再去卡券页手动建卡。'))
    }

    // 通知页：选 dsh-im 已绑定的机器人 → 选目标 → 保存后收到失败推送。
    function NotifyTab(props) {
      const { onNotice } = props
      const [status, setStatus] = useState(null)
      const [busy, setBusy] = useState('')
      const [local, setLocal] = useState('')
      const [botId, setBotId] = useState('')
      const [targetId, setTargetId] = useState('')

      const load = useCallback(async () => {
        try {
          const st = await rpc({ op: 'notifyStatus' }, 120000)
          setStatus(st)
        } catch (err) {
          setLocal(String(err.message || err))
        }
      }, [])

      useEffect(() => { void load() }, [load])

      const bots = (status && status.bots) || []
      const targets = (status && status.targets) || {}
      const options = (status && status.options) || {}
      const channels = (status && status.channels) || []
      const rules = (status && status.rules) || {}
      const kinds = (status && status.kinds) || {}
      // 下拉选项＝已建目标 + 会话推荐 + 历史会话，去重后按来源排序（历史会话最可信）。
      const list = options[botId] || []
      const targetList = Array.isArray(list) ? list : []
      const panel = { border: '1px solid rgba(127,127,127,.22)', borderRadius: '12px', padding: '16px 18px', marginBottom: '14px', background: 'rgba(127,127,127,.03)' }
      const tiny = { fontSize: '12px', opacity: 0.62, lineHeight: 1.6 }
      const SOURCE_LABEL = { target: '已建目标', suggestion: '会话推荐', history: '历史会话' }

      // 机器人下拉默认选第一个，目标下拉也默认选第一个，省掉手动点两步。
      useEffect(() => {
        if (!botId && bots.length) {
          setBotId(String(bots[0].botId || bots[0].id || ''))
          return
        }
        if (!targetId && targetList.length) setTargetId(String(targetList[0].targetId || ''))
      }, [botId, bots.length, targetId, targetList.length])

      // 绑定：优先走 bindTarget（会顺手在 dsh-im 建目标），失败再退回 addChannel。
      async function addChannel() {
        if (!botId || !targetId) { setLocal('先选择机器人和目标'); return }
        setBusy('add'); setLocal('')
        const picked = targetList.find((t) => String(t.targetId) === String(targetId)) || {}
        try {
          const out = await rpc({
            op: 'bindTarget',
            botId,
            targetId,
            label: picked.label || targetId,
            kind: picked.kind || 'private',
            channel: (bots.find((b) => String(b.botId) === botId) || {}).channel || '',
          }, 120000)
          if (out && out.warning) setLocal(`已保存，但 dsh-im 建目标时提示：${out.warning}`)
          else if (onNotice) onNotice('通知目标已绑定')
          setTargetId('')
          await load()
        } catch (err) { setLocal(String(err.message || err)) } finally { setBusy('') }
      }

      async function toggle(ch) {
        try {
          await rpc({ op: 'toggleChannel', id: ch.id, enabled: !ch.enabled })
          await load()
        } catch (err) { setLocal(String(err.message || err)) }
      }

      async function remove(ch) {
        try {
          await rpc({ op: 'removeChannel', id: ch.id })
          await load()
        } catch (err) { setLocal(String(err.message || err)) }
      }

      async function test() {
        setBusy('test'); setLocal('')
        try {
          const out = await rpc({ op: 'testNotify' }, 90000)
          if (!out || out.state !== 'sent') {
            setLocal(`测试没发出去：${(out && out.error) || '未知原因'}`)
          } else if (onNotice) onNotice('测试通知已发出，请查看你的 IM')
          await load()
        } catch (err) { setLocal(String(err.message || err)) } finally { setBusy('') }
      }

      async function toggleRule(kind) {
        try {
          await rpc({ op: 'setNotifyRule', kind, enabled: !rules[kind] })
          await load()
        } catch (err) { setLocal(String(err.message || err)) }
      }

      return h('div', null,
        status && !status.available
          ? h('div', { style: { ...panel, borderColor: 'rgba(220,38,38,.35)' } },
            h('div', { style: { fontWeight: 600, marginBottom: '6px', color: '#dc2626' } }, 'dsh-im 不可用'),
            h('div', { style: tiny }, '没检测到 IM 机器人插件（@xmanrui/dsh-im）。装好并连上至少一个机器人后，这里才能选择推送目标。'))
          : null,

        h('div', { style: panel },
          h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, '推送出口'),
          h('div', { style: tiny, marginBottom: '12px' }, '从 dsh-im 已经绑定的机器人里选一个目标。买家新消息、新订单、AI 转人工、登录失效与虚拟发货异常都会推给它。'),
          h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' } },
            h('div', { style: { flex: 1, minWidth: '180px' } },
              h('label', { style: S.label }, '机器人'),
              h('select', { style: S.input, value: botId, onChange: (e) => { setBotId(e.target.value); setTargetId('') } },
                h('option', { value: '' }, bots.length ? '选择机器人…' : '没有已绑定的机器人'),
                bots.map((b) => {
                  const id = String(b.botId || b.id || '')
                  return h('option', { key: id, value: id }, `${b.name || b.channel || b.label || id}（${b.channel || 'im'}）`)
                }))),
            h('div', { style: { flex: 1, minWidth: '180px' } },
              h('label', { style: S.label }, '投递目标'),
              h('select', { style: S.input, value: targetId, onChange: (e) => setTargetId(e.target.value) },
                h('option', { value: '' },
                  targetList.length ? `选择目标…（${targetList.length} 个，默认第一个）` : '这个机器人还没有可用的目标'),
                targetList.map((t) => {
                  const id = String(t.targetId || t.id || '')
                  const tag = SOURCE_LABEL[t.source] ? `［${SOURCE_LABEL[t.source]}］` : ''
                  return h('option', { key: id, value: id }, `${tag}${t.label || t.name || id}`)
                })))),
          targetList.length && !targetId
            ? h('div', { style: { ...tiny, color: '#0f9d6e', marginBottom: '8px' } },
              `已自动选中第一个：${(targetList[0] && (targetList[0].label || targetList[0].targetId)) || ''}`)
            : null,
          !targetList.length && botId
            ? h('div', { style: { ...tiny, color: '#d97706', marginBottom: '8px' } },
              '这个机器人还没有任何会话记录：先在对应的 IM 里和它聊一次，回来刷新就能从「历史会话」里绑定。')
            : null,
          h('div', { style: { display: 'flex', gap: '8px' } },
            h('button', { style: { ...S.btn, background: '#0f9d6e', color: '#fff', border: 'none', fontWeight: 600 }, disabled: !!busy, onClick: addChannel }, '添加'),
            h('button', { style: S.btn, disabled: !!busy, onClick: test }, busy === 'test' ? '发送中…' : '发送测试通知'),
            h('button', { style: S.btn, onClick: () => { setBusy('reload'); load().finally(() => setBusy('')) } }, '刷新')),
          local ? h('div', { style: { color: '#dc2626', fontSize: '13px', marginTop: '8px' } }, local) : null,
          status && status.unsent > 0
            ? h('div', { style: { ...tiny, color: '#dc2626', marginTop: '8px' } }, `有 ${status.unsent} 条通知没有送出去（见下方记录）。`)
            : null,
          channels.length
            ? h('div', { style: { marginTop: '12px' } },
              channels.map((ch) => h('div', { key: ch.id, style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '6px 0', borderTop: '1px solid rgba(127,127,127,.12)', fontSize: '13px' } },
                h('span', { style: S.tag(ch.enabled ? 'completed' : '') }, ch.enabled ? '启用' : '停用'),
                h('span', { style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' } }, `${ch.label || ''} ${ch.bot_id} / ${ch.target_id}`),
                ch.last_error ? h('span', { style: { ...tiny, color: '#dc2626' }, title: ch.last_error }, ch.last_error.slice(0, 40)) : null,
                h('button', { style: { ...S.btn, padding: '2px 8px', fontSize: '12px' }, onClick: () => toggle(ch) }, ch.enabled ? '停用' : '启用'),
                h('button', { style: { ...S.btn, padding: '2px 8px', fontSize: '12px', color: '#dc2626' }, onClick: () => remove(ch) }, '移除'))))
            : null),

        h('div', { style: panel },
          h('div', { style: { fontWeight: 600, marginBottom: '8px' } }, '通知哪些事'),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } },
            Object.keys(kinds).map((kind) => h('label', {
              key: kind,
              title: kind,
              style: {
                display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '4px 10px',
                borderRadius: '999px', cursor: 'pointer',
                border: `1px solid ${rules[kind] ? 'rgba(15,157,110,.45)' : 'rgba(127,127,127,.3)'}`,
                background: rules[kind] ? 'rgba(15,157,110,.1)' : 'transparent',
              },
            },
              h('input', { type: 'checkbox', checked: !!rules[kind], onChange: () => toggleRule(kind) }),
              kinds[kind]))),
          h('div', { style: { ...tiny, marginTop: '8px' } }, '同类事件 10 分钟内合并；买家消息和 AI 转人工按会话、新订单提醒按订单单独计数，避免互相吞掉。')),

        h('div', { style: S.tableWrap },
          h('div', { style: { ...S.row(5), ...S.th } },
            h('span', null, '时间'), h('span', null, '类型'), h('span', null, '订单'), h('span', null, '状态'), h('span', null, '内容')),
          !status || !status.recent || status.recent.length === 0
            ? h('div', { style: S.empty }, '还没有通知记录')
            : status.recent.map((n) => h('div', { key: n.id, style: S.row(5) },
              h('span', { style: { fontSize: '12px', opacity: 0.7 } }, n.created_at),
              h('span', null, kinds[n.kind] || n.kind),
              h('span', { style: S.mono }, n.ref || '-'),
              h('span', { style: S.tag(n.state === 'sent' ? 'completed' : n.state === 'failed' ? 'err' : '') }, n.state),
              h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: n.text }, n.error || n.text))))
      )
    }

    // 待人工页：失败订单在这里排队，修好后一键重试，不用去翻日志。
    function PendingTab(props) {
      const { onNotice } = props
      const [tasks, setTasks] = useState([])
      const [busy, setBusy] = useState('')
      const [local, setLocal] = useState('')

      const load = useCallback(async () => {
        try {
          const list = await rpc({ op: 'pendingTasks' })
          setTasks(Array.isArray(list) ? list : [])
        } catch (err) { setLocal(String(err.message || err)) }
      }, [])

      useEffect(() => { void load() }, [load])

      const KIND_LABEL = {
        generate_failed: '生成失败', send_failed: '发送失败', resend: '需补发',
        suspicious: '可疑发货', refund: '退款争议', review_reminder: '待好评提醒',
      }

      async function retry(task) {
        setBusy(String(task.id)); setLocal('')
        try {
          const out = await rpc({ op: 'retryPending', id: task.id }, 60000)
          if (onNotice) onNotice((out && out.message) || '已加入重试队列')
          await load()
        } catch (err) { setLocal(String(err.message || err)) } finally { setBusy('') }
      }

      async function resolve(task) {
        setBusy(String(task.id))
        try {
          await rpc({ op: 'resolvePending', id: task.id, state: 'ignored' })
          await load()
        } catch (err) { setLocal(String(err.message || err)) } finally { setBusy('') }
      }

      return h('div', null,
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' } },
          h('span', { style: S.muted }, tasks.length ? `${tasks.length} 条待人工` : '没有待人工的订单'),
          h('button', { style: S.btn, onClick: load }, '刷新')),
        local ? h('div', { style: { color: '#dc2626', fontSize: '13px', marginBottom: '8px' } }, local) : null,
        tasks.length === 0
          ? h('div', { style: S.empty }, '发货失败、内容被拦下、卡密耗尽的订单会出现在这里')
          : h('div', { style: S.tableWrap },
            h('div', { style: { ...S.row(6), ...S.th } },
              h('span', null, '时间'), h('span', null, '类型'), h('span', null, '订单'),
              h('span', null, '买家'), h('span', null, '原因'), h('span', null, '操作')),
            tasks.map((t) => h('div', { key: t.id, style: S.row(6) },
              h('span', { style: { fontSize: '12px', opacity: 0.7 } }, t.created_at),
              h('span', { style: S.tag('warn') }, KIND_LABEL[t.kind] || t.kind),
              h('span', { style: S.mono, title: t.order_no }, t.order_no || '-'),
              h('span', null, t.buyer_nick || '-'),
              h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '12px' }, title: t.detail },
                failText(t.detail)),
              h('div', { style: { display: 'flex', gap: '6px' } },
                h('button', { style: { ...S.btn, padding: '3px 8px', fontSize: '12px', color: '#0f9d6e' }, disabled: busy === String(t.id), onClick: () => retry(t) }, '重新生成链接'),
                h('button', { style: { ...S.btn, padding: '3px 8px', fontSize: '12px' }, disabled: busy === String(t.id), onClick: () => resolve(t) }, '忽略'))))))
    }

    // 设置：低频配置与通知统一收在这里，不再占用一级导航。
    function SettingsTab({ showCards, onToggleShowCards, onGo, onNotice }) {
      const panel = {
        border: '1px solid rgba(127,127,127,.22)', borderRadius: '12px', padding: '16px 18px',
        marginBottom: '14px', background: 'rgba(127,127,127,.03)',
      }
      const tiny = { fontSize: '12px', opacity: 0.62, lineHeight: 1.6 }
      return h('div', null,
        h('div', { style: panel },
          h('div', { style: { fontWeight: 700, fontSize: '15px', marginBottom: '6px' } }, '显示与模块'),
          h('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', cursor: 'pointer' } },
            h('input', {
              type: 'checkbox',
              checked: Boolean(showCards),
              onChange: (e) => onToggleShowCards(e.target.checked),
            }),
            '显示卡券管理'),
          h('div', { ...tiny, marginTop: '6px' },
            '卡券只服务虚拟商品。实物二手账号建议保持隐藏；网盘映射会自动创建生成型卡券，不需要手动建卡。')),
        h('div', { style: { ...panel, display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
          h('div', { style: { flex: 1, minWidth: '260px' } },
            h('div', { style: { fontWeight: 600, fontSize: '13.5px' } }, 'AI 客服'),
            h('div', { ...tiny }, 'AI 默认关闭，且只用于虚拟商品。开关、提示词、测试与回复记录在「客服」页；实物商品不会接入 AI。'),
          h('button', { style: S.btn, onClick: () => onGo('services') }, '去客服设置'))),
        h('div', { style: { ...panel, display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
          h('div', { style: { flex: 1, minWidth: '260px' } },
            h('div', { style: { fontWeight: 600, fontSize: '13.5px' } }, '配置迁移'),
            h('div', { ...tiny }, '换机器时导入导出客服、虚拟商品映射与设置。不含登录态与聊天记录。'),
          h('button', { style: S.btn, onClick: () => onGo('migrate') }, '导入导出'))),
        h('div', { style: { fontWeight: 700, fontSize: '15px', margin: '18px 0 10px' } }, '通知'),
        h('div', { ...tiny, marginBottom: '10px' },
          '通知事件已按实物经营重做：买家新消息、新订单、AI 转人工、登录失效与虚拟发货异常。没有配置推送通道时只会在本地留痕。'),
        h(NotifyTab, { onNotice }),
      )
    }

    // 导入导出：把卡券、客服、网盘路径、商品绑定、发货记录搬到另一台机器。
    function MigrateTab(props) {
      const { onNotice, onImported } = props
      const [busy, setBusy] = useState('')
      const [local, setLocal] = useState('')
      const [preview, setPreview] = useState(null)
      const [mode, setMode] = useState('merge')
      const fileRef = useRef(null)

      async function doExport() {
        setBusy('export'); setLocal('')
        try {
          const data = await rpc({ op: 'exportConfig' }, 60000)
          const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = `xianyu-config-${data.account || 'account'}-${new Date().toISOString().slice(0, 10)}.json`
          document.body.appendChild(a)
          a.click()
          a.remove()
          setTimeout(() => URL.revokeObjectURL(url), 1000)
          setLocal(`已导出：卡券 ${data.cards.length} 张、客服 ${data.services.length} 个、网盘路径 ${data.sources.length} 条、商品 ${data.items.length} 个、发货记录 ${data.deliveries.length} 条`)
          if (onNotice) onNotice('配置已导出为 JSON 文件')
        } catch (err) {
          setLocal(`导出失败：${err.message || err}`)
        } finally { setBusy('') }
      }

      function pickFile() {
        if (fileRef.current) fileRef.current.value = ''
        fileRef.current && fileRef.current.click()
      }

      async function onFile(e) {
        const file = e.target.files && e.target.files[0]
        if (!file) return
        setLocal('')
        try {
          const text = await file.text()
          const bundle = JSON.parse(text)
          if (!bundle || bundle.kind !== 'xianyu-delivery-config') throw new Error('不是本插件导出的配置文件')
          setPreview(bundle)
        } catch (err) {
          setPreview(null)
          setLocal(`读取失败：${err.message || err}`)
        }
      }

      async function doImport() {
        if (!preview) return
        setBusy('import'); setLocal('')
        try {
          const r = await rpc({ op: 'importConfig', bundle: preview, mode }, 60000)
          setLocal(`导入完成：客服 +${r.services}、商品 +${r.items}、卡券 +${r.cards}、网盘路径 +${r.sources}、发货记录 +${r.deliveries}`)
          if (onNotice) onNotice('配置已导入')
          setPreview(null)
          if (onImported) await onImported()
        } catch (err) {
          setLocal(`导入失败：${err.message || err}`)
        } finally { setBusy('') }
      }

      const panel = { border: '1px solid rgba(127,127,127,.22)', borderRadius: '12px', padding: '16px 18px', marginBottom: '14px', background: 'rgba(127,127,127,.03)' }
      const tiny = { fontSize: '12px', opacity: 0.62, lineHeight: 1.7 }

      const count = preview ? {
        cards: (preview.cards || []).length, services: (preview.services || []).length,
        sources: (preview.sources || []).length, items: (preview.items || []).length,
        deliveries: (preview.deliveries || []).length,
      } : null

      return h('div', null,
        h('input', {
          ref: fileRef, type: 'file', accept: 'application/json,.json',
          style: { display: 'none' }, onChange: onFile,
        }),
        h('div', { style: panel },
          h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, '导出配置'),
          h('div', { style: tiny, marginBottom: '12px' },
            '把当前账号的卡券、客服、网盘路径、商品绑定和发货记录打包成一个 JSON 文件。不含登录态和聊天记录，可以安全地拷到另一台机器。'),
          h('button', {
            style: { ...S.btn, background: '#0f9d6e', color: '#fff', border: 'none', fontWeight: 600 },
            disabled: !!busy, onClick: doExport,
          }, busy === 'export' ? '导出中…' : '导出为 JSON 文件')),
        h('div', { style: panel },
          h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, '导入配置'),
          h('div', { style: tiny, marginBottom: '12px' },
            '选择在另一台机器导出的 JSON 文件。导入到当前登录账号名下；合并模式不会覆盖已有的同名卡券/客服。'),
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '10px' } },
            h('button', { style: S.btn, disabled: !!busy, onClick: pickFile }, '选择 JSON 文件…'),
            count ? h('span', { style: tiny }, `客服 ${count.services} · 商品 ${count.items} · 卡券 ${count.cards} · 路径 ${count.sources} · 发货 ${count.deliveries}`) : null),
          count ? h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
            h('label', { style: { ...tiny, display: 'flex', alignItems: 'center', gap: '4px' } },
              h('input', { type: 'radio', checked: mode === 'merge', onChange: () => setMode('merge') }), '合并（保留已有）'),
            h('label', { style: { ...tiny, display: 'flex', alignItems: 'center', gap: '4px' } },
              h('input', { type: 'radio', checked: mode === 'replace', onChange: () => setMode('replace') }), '覆盖（先清空当前账号卡券/网盘路径）'),
            h('div', { style: { flex: 1 } }),
            h('button', {
              style: { ...S.btn, background: '#0f9d6e', color: '#fff', border: 'none', fontWeight: 600 },
              disabled: !!busy, onClick: doImport,
            }, busy === 'import' ? '导入中…' : '确认导入')) : null),
        local ? h('div', { style: { ...tiny, marginTop: '4px' } }, local) : null)
    }

    // 面板切页回来会整组件重挂载，state 全丢。把「最近一次成功结果」按账号存在
    // localStorage 里，下一次挂载先拿它当初始值画出来，再静默换成真实数据。
    // 只做展示用缓存：读它不触发任何平台请求，失效了也只是短暂显示旧值。
    const SNAPSHOT_KEY = 'dsh.xianyu.snapshot.v1'
    function readSnapshot(unb = '') {
      try {
        const raw = localStorage.getItem(SNAPSHOT_KEY)
        if (!raw) return {}
        const all = JSON.parse(raw)
        const key = String(unb || all.__last || '')
        const snap = (all.__byAccount || {})[key] || {}
        return snap && typeof snap === 'object' ? snap : {}
      } catch {
        return {}
      }
    }
    function writeSnapshot(unb, patch) {
      try {
        const raw = localStorage.getItem(SNAPSHOT_KEY)
        const all = raw ? (JSON.parse(raw) || {}) : {}
        const byAccount = all.__byAccount || {}
        const key = String(unb || all.__last || '')
        byAccount[key] = { ...(byAccount[key] || {}), ...patch }
        localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ __byAccount: byAccount, __last: key }))
      } catch {
        // 存不下（隐私模式/配额满）只影响「重进时先显示旧值」，不影响功能
      }
    }

    // 一张商品图。存的是本地路径（worker 拿路径去上传），浏览器不能直接显示，
    // 所以过 imagePreview 换成 dataURL。按路径缓存，反复开关表单不必重读磁盘。
    const thumbCache = new Map()
    function ImageThumb({ path, index, removable, onRemove }) {
      const [src, setSrc] = useState(() => thumbCache.get(path) || '')
      const [err, setErr] = useState(false)
      // 点缩略图放大。宿主没有 portal，直接用 fixed 覆盖层。
      const [big, setBig] = useState('')
      useEffect(() => {
        if (!path) return undefined
        if (thumbCache.has(path)) { setSrc(thumbCache.get(path)); return undefined }
        let alive = true
        rpc({ op: 'imagePreview', path }, 30000)
          .then((r) => {
            const url = (r && r.dataUrl) || ''
            thumbCache.set(path, url)
            if (alive) setSrc(url)
          })
          .catch(() => { if (alive) setErr(true) })
        return () => { alive = false }
      }, [path])
      return h('div', {
        style: { width: '96px', height: '96px', borderRadius: '8px', background: 'rgba(127,127,127,.12)', position: 'relative', overflow: 'hidden', flex: 'none' },
        title: path + '（点击放大）',
      },
        src
          ? h('img', {
            src, alt: '', loading: 'lazy',
            onClick: () => setBig(src),
            style: { width: '100%', height: '100%', objectFit: 'cover', cursor: 'zoom-in' },
          })
          : h('div', { style: { width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px', opacity: 0.5 } }, err ? '读不到' : '…'),
        h('span', {
          style: { position: 'absolute', left: '3px', top: '3px', padding: '0 4px', borderRadius: '4px', background: 'rgba(0,0,0,.55)', color: '#fff', fontSize: '10px', lineHeight: '14px', pointerEvents: 'none' },
        }, index === 0 ? '首图' : String(index + 1)),
        removable
          ? h('button', { type: 'button', title: '移除这张', onClick: () => onRemove(index),
              style: { position: 'absolute', right: '2px', top: '2px', width: '18px', height: '18px', borderRadius: '50%', border: 'none', cursor: 'pointer', background: 'rgba(0,0,0,.6)', color: '#fff', fontSize: '12px', lineHeight: '16px', padding: 0 },
            }, '×')
          : null,
        // 点开后覆盖整个窗口的大图
        big
          ? h('div', {
            style: {
              position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,.88)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'zoom-out',
            },
            onClick: (e) => { e.stopPropagation(); setBig('') },
          },
          h('img', { src: big, alt: '预览', style: { maxWidth: '92vw', maxHeight: '92vh', objectFit: 'contain', borderRadius: '6px' } }),
          h('div', { style: { position: 'absolute', bottom: '24px', color: '#fff', fontSize: '13px', opacity: 0.75 } }, '点击任意处关闭'))
          : null)
    }

    // ───────────────────────── 闲鱼管家浮窗 ─────────────────────────
    //
    // 一个常驻右下角的助手窗口。它背后是一条**真实的 DSH 会话**，不是插件自己画的对话：
    // 所以输入框、模型选择、上传、流式都是宿主原生的——插件只负责把哪条会话塞给它。

    /** 三个 Vyra 助手共用的浮窗几何、图标与样式（与内容决策、闲鱼猎手保持一致）。 */
    const ASSIST_MIN_W = 384
    const ASSIST_MIN_H = 432
    const ASSIST_EDGE = 12
    const ASSIST_DOCK = 24
    const ASSIST_BOX_KEY = 'dsh.vyra.assist.xianyu.box.v1'
    // 旧版存下来的尺寸（320×360）重新打开还是小的：版本号不匹配就按新默认尺寸重新落位。
    const ASSIST_BOX_VERSION = 2

    function assistInitialBox() {
      const vw = typeof window === 'undefined' ? 1200 : (window.innerWidth || 1200)
      const vh = typeof window === 'undefined' ? 800 : (window.innerHeight || 800)
      const width = Math.max(ASSIST_MIN_W, Math.min(648, Math.round(vw * 0.48)))
      const height = Math.max(ASSIST_MIN_H, Math.min(744, Math.round(vh * 0.8)))
      return {
        left: Math.max(ASSIST_EDGE, vw - width - ASSIST_DOCK),
        top: Math.max(ASSIST_EDGE, vh - height - ASSIST_DOCK - 56),
        width,
        height,
      }
    }
    function assistClampBox(next) {
      const vw = window.innerWidth
      const vh = window.innerHeight
      const width = Math.max(ASSIST_MIN_W, Math.min(next.width, vw - ASSIST_EDGE * 2))
      const height = Math.max(ASSIST_MIN_H, Math.min(next.height, vh - ASSIST_EDGE * 2))
      return {
        left: Math.max(ASSIST_EDGE, Math.min(next.left, vw - width - ASSIST_EDGE)),
        top: Math.max(ASSIST_EDGE, Math.min(next.top, vh - height - ASSIST_EDGE)),
        width,
        height,
      }
    }
    function AssistIcon({ size = 15 } = {}) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true', focusable: 'false', className: 'va-icon',
      },
      h('path', { d: 'M12 2.5l2.1 6.4 6.4 2.1-6.4 2.1L12 19.5l-2.1-6.4L3.5 11l6.4-2.1z' }),
      h('path', { d: 'M19 16.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z' }))
    }
    function assistHideSetup(container, markers) {
      if (!container) return () => {}
      const hide = () => {
        const nodes = container.querySelectorAll('[data-slot="conversation.chat.node"], [data-message-bubble], [data-context-source]')
        for (const node of nodes) {
          if (!node || node.nodeType !== 1) continue
          let row = null
          if (node.matches && node.matches('[data-slot="conversation.chat.node"]')) row = node
          else if (node.closest) row = node.closest('[data-slot="conversation.chat.node"]') || node.closest('[data-message-bubble]')
          if (!row) continue
          const sourceEl = row.querySelector('[data-context-source]')
          const sourceText = sourceEl
            ? `${sourceEl.getAttribute('data-context-source') || ''} ${sourceEl.textContent || ''}`
            : ''
          const text = (row.textContent || '').slice(0, 4000)
          const hit = markers.some((m) => m.kind && sourceText.includes(m.kind))
            || markers.some((m) => m.text && text.includes(m.text))
          if (hit) {
            row.setAttribute('data-va-hidden', '1')
            row.style.setProperty('display', 'none', 'important')
          }
        }
      }
      hide()
      const observer = new MutationObserver(hide)
      observer.observe(container, { childList: true, subtree: true, characterData: true })
      return () => observer.disconnect()
    }
    const BUTLER_HIDE_MARKERS = [
      { kind: 'xianyu-butler-panel' },
      { text: '[[xianyu-butler-panel]]' },
      { text: '管家已就位。' },
    ]

    const ASSIST_CSS = `
.va-launch, .va-panel {
  --va-bg: var(--dsw-alias-bg-layer-2, #ffffff);
  --va-bg-soft: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.08));
  --va-ink: var(--dsw-alias-label-primary, #1f2328);
  --va-ink-2: var(--dsw-alias-label-secondary, #57606a);
  --va-ink-3: var(--dsw-alias-label-tertiary, #8b949e);
  --va-line: var(--dsw-alias-border-l1, rgba(127,127,127,.26));
  --va-line-soft: var(--dsw-alias-border-l2, rgba(127,127,127,.15));
  --va-accent: var(--dsw-alias-link, #2563eb);
  --va-on-accent: var(--dsw-alias-label-on-color, #ffffff);
  --va-ok: var(--dsw-alias-state-success-primary, #16a34a);
  --va-font: var(--dsw-font-family), "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  --va-radius: var(--dsw-radius-lg, 14px);
  --va-radius-sm: var(--dsw-radius-md, 10px);
}
.va-launch { position: fixed; right: 24px; bottom: 24px; z-index: 905; pointer-events: auto;
  display: inline-flex; align-items: center; gap: 7px; padding: 10px 15px;
  border-radius: 999px; border: 1px solid var(--va-line); background: var(--va-bg); color: var(--va-ink);
  font-family: var(--va-font); font-size: 13px; font-weight: 600; line-height: 1; cursor: pointer;
  box-shadow: 0 6px 20px rgba(0,0,0,.18); transition: transform 120ms ease, box-shadow 120ms ease; }
.va-launch:hover { transform: translateY(-2px); box-shadow: 0 10px 26px rgba(0,0,0,.24); }
.va-launch:focus-visible { outline: 2px solid var(--va-accent); outline-offset: 2px; }
.va-panel { position: fixed; z-index: 905; pointer-events: auto; box-sizing: border-box;
  display: flex; flex-direction: column; min-width: 384px; min-height: 432px;
  background: var(--va-bg); border: 1px solid var(--va-line); border-radius: var(--va-radius);
  box-shadow: 0 18px 56px rgba(0,0,0,.28); font-family: var(--va-font); color: var(--va-ink); overflow: hidden; }
.va-head { display: flex; align-items: center; gap: 8px; padding: 11px 12px;
  border-bottom: 1px solid var(--va-line-soft); flex: none; min-width: 0;
  cursor: move; user-select: none; background: var(--va-bg); }
.va-icon { display: block; flex: none; }
.va-head-title { display: flex; align-items: center; gap: 6px; font-size: 13.5px; font-weight: 700; white-space: nowrap; }
.va-head-sub { font-size: 11px; color: var(--va-ink-3); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.va-head-fill { flex: 1; min-width: 4px; }
.va-head-btn { border: 1px solid transparent; background: none; color: var(--va-ink-2);
  font-family: inherit; font-size: 12px; line-height: 1.2; padding: 5px 8px;
  border-radius: 999px; cursor: pointer; white-space: nowrap; }
.va-head-btn:hover { background: var(--va-bg-soft); color: var(--va-ink); }
.va-head-btn:disabled { opacity: .5; cursor: default; }
.va-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--va-ink-3); flex: none; }
.va-dot.is-live { background: var(--va-ok); box-shadow: 0 0 0 3px color-mix(in srgb, var(--va-ok) 18%, transparent); }
.va-body { flex: 1; min-height: 0; overflow-y: auto; padding: 10px 12px 12px;
  display: flex; flex-direction: column; gap: 8px; }
.va-welcome { border: 1px solid var(--va-line-soft); background: var(--va-bg-soft);
  border-radius: var(--va-radius-sm); padding: 8px 10px; display: flex; flex-direction: column; gap: 5px; flex: none; }
.va-welcome-title { font-size: 12.5px; font-weight: 700; color: var(--va-ink); }
.va-welcome-text { font-size: 11.5px; line-height: 1.5; color: var(--va-ink-2); }
.va-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.va-chip { border: 1px solid var(--va-line-soft); background: var(--va-bg); color: var(--va-ink-2);
  font-family: inherit; font-size: 11.5px; line-height: 1.35; padding: 4px 8px;
  border-radius: 999px; cursor: pointer; text-align: left; }
.va-chip:hover { border-color: var(--va-accent); color: var(--va-accent); }
.va-chip:disabled { opacity: .5; cursor: default; }
.va-host { flex: 1 1 0; min-height: 140px; display: flex; flex-direction: column; overflow: hidden; }
.va-scroll { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 9px; padding: 2px; }
.va-note { font-size: 12.5px; line-height: 1.7; color: var(--va-ink-2); background: var(--va-bg-soft);
  border-radius: var(--va-radius-sm); padding: 10px 12px; }
.va-row { display: flex; }
.va-row.is-user { justify-content: flex-end; }
.va-bubble { max-width: 88%; padding: 8px 12px; border-radius: 12px; font-size: 13px; line-height: 1.65;
  white-space: pre-wrap; word-break: break-word; background: var(--va-bg-soft); color: var(--va-ink); }
.va-row.is-user .va-bubble { background: color-mix(in srgb, var(--va-accent) 14%, var(--va-bg)); }
.va-tool { align-self: flex-start; display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px;
  color: var(--va-ink-3); background: var(--va-bg-soft); border-radius: 999px; padding: 3px 9px; }
.va-history { position: absolute; top: 56px; right: 10px; left: 10px; z-index: 8;
  max-height: 62%; overflow-y: auto; background: var(--va-bg); border: 1px solid var(--va-line);
  border-radius: var(--va-radius-sm); box-shadow: 0 14px 36px rgba(0,0,0,.24);
  padding: 6px; display: flex; flex-direction: column; gap: 4px; }
.va-history-head { display: flex; align-items: center; gap: 6px; padding: 2px 4px 4px;
  font-size: 11.5px; font-weight: 700; color: var(--va-ink-2); }
.va-history-head span { flex: 1; min-width: 0; }
.va-history-item { display: flex; flex-direction: column; gap: 2px; align-items: stretch;
  text-align: left; width: 100%; border: 1px solid transparent; background: none;
  color: var(--va-ink); font-family: inherit; padding: 6px 8px; border-radius: 8px; cursor: pointer; }
.va-history-item:hover { background: var(--va-bg-soft); }
.va-history-item.is-current { border-color: var(--va-accent); background: var(--va-bg-soft); }
.va-history-title { font-size: 12px; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.va-history-meta { font-size: 10.5px; color: var(--va-ink-3); }
.va-history-empty { font-size: 11.5px; color: var(--va-ink-3); padding: 8px 6px; }
.va-compose { border-top: 1px solid var(--va-line-soft); padding: 10px 12px 12px; flex: none; }
.va-input { width: 100%; resize: none; padding: 9px 11px; font-family: inherit; font-size: 13px; line-height: 1.55;
  color: var(--va-ink); background: var(--va-bg-soft); border: 1px solid var(--va-line); border-radius: var(--va-radius-sm); }
.va-input:focus { outline: 2px solid var(--va-accent); outline-offset: -1px; }
.va-actions { display: flex; align-items: center; gap: 10px; margin-top: 8px; }
.va-hint { font-size: 11px; color: var(--va-ink-3); }
.va-send { margin-left: auto; border: none; cursor: pointer; padding: 7px 16px; border-radius: var(--va-radius-sm);
  font-family: inherit; font-size: 12.5px; font-weight: 600; background: var(--va-accent); color: var(--va-on-accent); }
.va-send:disabled { opacity: .5; cursor: not-allowed; }
.va-resize { position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; cursor: nwse-resize; z-index: 3;
  background: linear-gradient(135deg, transparent 50%, var(--va-line) 50%); opacity: .7; }
.va-resize:hover { opacity: 1; }
`

    /**
     * 把会话正文渲染进浮窗。
     *
     * SessionProvider 的源码是 `const explicit = Object.hasOwn(props, "session")`：
     * **没有 session 这个键**时不报错，而是继承外层作用域的会话——也就是你最近打开的那条。
     * 所以「先渲染一帧、等 retain 好了再换」是错的：那一帧显示的是别人的对话。
     * 正确做法是没有 reference、或会话还没 open 完，就根本不渲染它。
     */
    function ButlerHost({ SessionProvider, renderFactorySlot, reference, ready, error }) {
      const noKit = typeof SessionProvider !== 'function' || typeof renderFactorySlot !== 'function'
      if (noKit) {
        return h('div', { className: 'va-note' },
          '这个宿主没把会话正文交给插件，浮窗里嵌不了输入框。',
          h('br'),
          '可以在左侧会话列表里找到「闲鱼管家」那条，直接在那里说话。')
      }
      if (error) {
        return h('div', { className: 'va-note' }, error)
      }
      if (!reference || !ready) {
        return h('div', { className: 'va-note' }, '正在打开管家会话…')
      }
      return h(SessionProvider, { session: reference },
        renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false }))
    }

    /** 管家开场提示：每次打开浮窗都显示，点一句直接发进真实会话。 */
    function ButlerWelcome({ onPick, disabled }) {
      const rows = [
        ['查', '今天有几个买家在等回复', '读会话、聊天记录、未读'],
        ['单', '今天有哪些新订单待发货', '查订单、待处理、商品资料'],
        ['货', '哪些买家还在等回复', '查会话、待处理、商品资料'],
        ['品', '帮我把这个商品的价格改成 1.9', '改价、改描述、改图片、上下架'],
      ]
      return h('div', { className: 'va-welcome' },
        h('div', { className: 'va-welcome-title' }, '闲鱼管家'),
        h('div', { className: 'va-welcome-text' },
          '直接说你想干什么就行。界面上点得到的事，它都能替你点——发货、改价、下架前它会先说一句要做什么，你回「行」它就做。'),
        h('div', { className: 'va-chips' },
          rows.map(([k, q, what]) => h('button', {
            key: k,
            type: 'button',
            className: 'va-chip',
            disabled,
            title: `${what} · 点一下直接发出去`,
            onClick: () => onPick && onPick(q),
          }, q))))
    }

    /** 浮窗本体。 */
    function ButlerPanel({ onClose, SessionProvider, renderFactorySlot, sessions }) {
      const [info, setInfo] = useState({ loading: true, available: false, reason: '', sessionId: '', presets: [], model: '' })
      const [reference, setReference] = useState(null)
      // 会话 open 落定没有。没落定就不渲染 SessionProvider（见 ButlerHost 注释）。
      const [ready, setReady] = useState(false)
      const [openError, setOpenError] = useState('')
      const [starting, setStarting] = useState(false)
      // 自动建会话只试一次：建失败时不能每帧重试，否则会刷出一串空会话。
      const autoTried = useRef(false)
      const [asking, setAsking] = useState(false)
      const [notice, setNotice] = useState('')
      const [history, setHistory] = useState({ open: false, loading: false, error: '', items: [] })
      // startSession 定义在 loadInfo 之前，通过 ref 拿最新的那个。
      const loadInfoRef = useRef(async () => {})

      const loadHistory = useCallback(async () => {
        setHistory((h) => ({ ...h, loading: true, error: '' }))
        try {
          const r = await rpc({ op: 'butlerSessions' }, 30000)
          if (r && r.ok === false) throw new Error(r.reason || r.error || '读取历史会话失败')
          const items = Array.isArray(r && r.items) ? r.items : []
          setHistory((h) => ({ ...h, loading: false, error: '', items }))
        } catch (err) {
          setHistory((h) => ({
            ...h,
            loading: false,
            error: `读取历史会话失败：${String(err.message || err)}`,
          }))
        }
      }, [])

      const useSession = useCallback(async (sessionId) => {
        const id = String(sessionId || '')
        if (!id) return
        try {
          const r = await rpc({ op: 'butlerUse', sessionId: id }, 30000)
          if (r && r.ok === false) throw new Error(r.reason || r.error || '切换会话失败')
          setNotice('')
          setInfo((prev) => ({ ...prev, sessionId: id }))
          setHistory((h) => ({ ...h, open: false, error: '' }))
        } catch (err) {
          setHistory((h) => ({ ...h, error: `打开历史会话失败：${String(err.message || err)}` }))
        }
      }, [])

      const startSession = useCallback(async () => {
        setStarting(true)
        setNotice('')
        try {
          const r = await rpc({ op: 'butlerSession', model: info.model || '' }, 120000)
          if (!r || r.ok === false) {
            setNotice(r && r.reason ? r.reason : '建会话失败')
            return false
          }
          setHistory((h) => ({ ...h, open: false }))
          await loadInfoRef.current()
          return true
        } catch (err) {
          setNotice(String(err.message || err))
          return false
        } finally {
          setStarting(false)
        }
      }, [info.model])

      const loadInfo = useCallback(async () => {
        try {
          const r = await rpc({ op: 'butlerState' }, 30000)
          const next = r || {}
          setInfo({
            loading: false,
            available: next.available !== false,
            reason: String(next.reason || ''),
            sessionId: String(next.sessionId || ''),
            presets: Array.isArray(next.presets) ? next.presets : [],
            model: String(next.model || ''),
          })
        } catch (err) {
          setInfo((prev) => ({ ...prev, loading: false, available: false, reason: String(err.message || err) }))
        }
      }, [])
      useEffect(() => { loadInfoRef.current = loadInfo }, [loadInfo])
      useEffect(() => { void loadInfo() }, [loadInfo])

      // 打开就建：第一次用管家的人不该先去找「新建会话」在哪。
      useEffect(() => {
        if (info.loading || !info.available || info.sessionId || autoTried.current) return
        autoTried.current = true
        void startSession()
      }, [info.loading, info.available, info.sessionId, startSession])

      const sessionId = info.sessionId || ''
      useEffect(() => {
        if (!sessionId) {
          setReference(null)
          setReady(false)
          setOpenError('')
          return undefined
        }
        if (!sessions || typeof sessions.retain !== 'function') {
          setReference(null)
          setReady(false)
          setOpenError('这个宿主没有把会话服务交给插件，浮窗打不开管家会话。')
          return undefined
        }
        let held = null
        let alive = true
        setReference(null)
        setReady(false)
        setOpenError('')
        const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
        const acquire = async () => {
          let lastError = null
          // 刚由宿主建好的会话，客户端的会话目录不一定马上有它。refresh 列表再给
          // 目录一点同步时间，不能只试一次就把 unknown session 当成会话已经没了。
          for (let attempt = 0; attempt < 8 && alive; attempt += 1) {
            if (typeof sessions.refresh === 'function') {
              try { await sessions.refresh() } catch (err) { lastError = lastError || err }
            }
            if (!alive) return
            try {
              held = sessions.retain(sessionId, { source: 'xianyuButler' })
              setReference(held)
              try {
                // reference.ready 是这次 open 尝试的落定信号。只看 retain 返回了对象不够。
                await Promise.resolve(held && held.ready)
              } catch (readyError) {
                if (!alive) return
                try { held && held.release && held.release() } catch { /* 释放失败不阻塞报错 */ }
                held = null
                setReference(null)
                setReady(false)
                setOpenError('这条管家会话打不开了（可能已被删除），点右上角「新建会话」重开一条。')
                return
              }
              if (alive) setReady(true)
              return
            } catch (err) {
              lastError = err
              if (!/unknown session/i.test(String((err && err.message) || err))) break
              await pause(180)
            }
          }
          if (!alive) return
          setReference(null)
          setReady(false)
          const detail = lastError ? String((lastError && lastError.message) || lastError) : '会话没有出现在会话列表里'
          setOpenError(`这条管家会话打不开了（${detail}），点右上角「新建会话」重开一条。`)
        }
        void acquire()
        return () => {
          alive = false
          setReady(false)
          setReference(null)
          try { held && held.release && held.release() } catch { /* 还不回去不该影响关闭 */ }
        }
      }, [sessionId, sessions])

      // 点能力卡片 = 把这句话当成卖家说的发进管家会话。
      // 走 RPC butlerAsk（宿主半调 sessionController.prompt），不自己拼消息、不自己发。
      const ask = useCallback(async (text) => {
        const body = String(text || '').trim()
        if (!body || !sessionId || asking) return
        setNotice('')
        setAsking(true)
        try {
          const r = await rpc({ op: 'butlerAsk', text: body }, 120000)
          if (r && r.ok === false) setNotice(String(r.reason || r.error || '没发出去'))
        } catch (err) {
          setNotice(String(err.message || err))
        } finally {
          setAsking(false)
        }
      }, [sessionId, asking])

      const [box, setBox] = useState(() => {
        try {
          const raw = window.localStorage.getItem(ASSIST_BOX_KEY)
          if (raw) {
            const parsed = JSON.parse(raw)
            if (parsed && parsed.v === ASSIST_BOX_VERSION) return assistClampBox(parsed)
          }
        } catch { /* 读写失败不影响浮窗 */ }
        return assistInitialBox()
      })
      const hostRef = useRef(null)
      const dragRef = useRef(null)

      useEffect(() => {
        if (!sessionId || !ready) return undefined
        return assistHideSetup(hostRef.current, BUTLER_HIDE_MARKERS)
      }, [sessionId, ready, openError, notice])

      const follow = useCallback((compute) => {
        const onMove = (event) => {
          if (!dragRef.current) return
          event.preventDefault()
          setBox(assistClampBox(compute(dragRef.current.start, event)))
        }
        const onUp = () => {
          dragRef.current = null
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', onUp)
          window.removeEventListener('blur', onUp)
          document.body.style.userSelect = ''
        }
        window.addEventListener('mousemove', onMove)
        window.addEventListener('mouseup', onUp)
        window.addEventListener('blur', onUp)
        document.body.style.userSelect = 'none'
      }, [])

      const beginDrag = useCallback((event) => {
        if (event.button !== 0) return
        if (event.target && event.target.closest && event.target.closest('button')) return
        event.preventDefault()
        dragRef.current = { start: { ...box, x: event.clientX, y: event.clientY } }
        follow((start, now) => ({
          ...start,
          left: start.left + (now.clientX - start.x),
          top: start.top + (now.clientY - start.y),
        }))
      }, [box, follow])

      const beginResize = useCallback((event) => {
        if (event.button !== 0) return
        event.preventDefault()
        dragRef.current = { start: { ...box, x: event.clientX, y: event.clientY } }
        follow((start, now) => ({
          ...start,
          width: start.width + (now.clientX - start.x),
          height: start.height + (now.clientY - start.y),
        }))
      }, [box, follow])

      const dock = useCallback(() => setBox(assistInitialBox()), [])

      useEffect(() => {
        const onResize = () => setBox((current) => assistClampBox(current))
        window.addEventListener('resize', onResize)
        try { window.localStorage.setItem(ASSIST_BOX_KEY, JSON.stringify({ ...box, v: ASSIST_BOX_VERSION })) } catch { /* ignore */ }
        return () => window.removeEventListener('resize', onResize)
      }, [box])

      return h('div', {
        className: 'va-panel',
        role: 'dialog',
        'aria-label': '闲鱼管家',
        'aria-modal': 'false',
        style: { left: box.left, top: box.top, width: box.width, height: box.height, boxSizing: 'border-box' },
      },
        h('style', null, ASSIST_CSS),
        h('header', {
          className: 'va-head',
          onMouseDown: beginDrag,
          onDoubleClick: dock,
          title: '拖动标题栏移动，双击回到右下角',
        },
        h(AssistIcon, { size: 15 }),
        h('div', { style: { minWidth: 0 } },
          h('div', { className: 'va-head-title' },
            '闲鱼管家',
            (starting || asking) ? h('span', { className: 'va-dot is-live', title: '正在处理' }) : null),
          h('div', { className: 'va-head-sub' }, '后台是一条真实的 DSH 会话，能做界面上能做的事')),
        h('span', { className: 'va-head-fill' }),
        h('button', {
          type: 'button', className: 'va-head-btn',
          title: '查看并继续历史会话',
          'data-assist-history': '1',
          onClick: () => {
            setHistory((h) => {
              const open = !h.open
              if (open) void loadHistory()
              return { ...h, open }
            })
          },
        }, '历史'),
        h('button', { type: 'button', className: 'va-head-btn', onClick: () => { void startSession() }, disabled: starting }, starting ? '开会话中…' : '新建会话'),
        h('button', { type: 'button', className: 'va-head-btn', onClick: onClose }, '关闭')),
        history.open ? h('div', { className: 'va-history', role: 'list', 'aria-label': '历史会话' },
          h('div', { className: 'va-history-head' },
            h('span', null, '历史会话'),
            h('button', {
              type: 'button', className: 'va-head-btn',
              disabled: history.loading,
              onClick: () => { void loadHistory() },
            }, history.loading ? '刷新中…' : '刷新')),
          history.error ? h('div', { className: 'va-history-empty' }, history.error) : null,
          history.loading && !history.items.length
            ? h('div', { className: 'va-history-empty' }, '正在读取历史会话…')
            : history.items.length
              ? history.items.map((it) => h('button', {
                  key: it.sessionId,
                  type: 'button',
                  role: 'listitem',
                  'data-session-id': it.sessionId,
                  className: `va-history-item${it.sessionId === sessionId ? ' is-current' : ''}`,
                  onClick: () => { void useSession(it.sessionId) },
                },
                  h('span', { className: 'va-history-title' }, it.title || '未命名会话'),
                  h('span', { className: 'va-history-meta' },
                    [
                      it.sessionId === sessionId ? '当前' : '',
                      it.running ? '运行中' : '',
                      assistTimeText(it.updatedAt),
                    ].filter(Boolean).join(' · '))))
              : (history.error ? null : h('div', { className: 'va-history-empty' }, '还没有历史会话')),
        ) : null,
        h('div', { className: 'va-body' },
          h(ButlerWelcome, {
            disabled: asking || !sessionId || starting,
            onPick: (q) => { void ask(q) },
          }),
          notice ? h('div', { className: 'va-note' }, notice) : null,
          info.reason ? h('div', { className: 'va-note' }, info.reason) : null,
          h('div', { className: 'va-host', ref: hostRef },
            sessionId
              ? h(ButlerHost, { SessionProvider, renderFactorySlot, reference, ready, error: openError })
              : h('div', { className: 'va-note' },
                  starting ? '正在开一条管家会话…' : '正在准备管家会话…'))),
        h('div', {
          className: 'va-resize',
          'aria-hidden': 'true',
          onMouseDown: beginResize,
          title: '拖动右下角调整大小',
        }))
    }

    function XianyuDelivery(props = {}) {
      // 宿主在 main 座位里交给我们的会话能力（声明了 session 子座位才有）。
      const { SessionProvider, renderFactorySlot, sessions } = props || {}
      // 商品是首页；不再因为「卡券数 = 0」永远落在虚拟商品引导页。
      const [tab, setTab] = useState('items')
      // 面板每次切页回来都会重新挂载组件，所有 state 归零。
      // 用一份「最近一次成功的结果」做初始值，回到页面就能先画出上次的样子，
      // 再由后台静默更新——不再出现「正在读取登录态…」的空窗，也就不会看起来像重新登录。
      const seed = readSnapshot()
      const [status, setStatus] = useState(seed.status || null)
      const [orders, setOrders] = useState(seed.orders || [])
      const [deliveries, setDeliveries] = useState(seed.deliveries || [])
      const [cards, setCards] = useState(seed.cards || [])
      const [items, setItems] = useState(seed.items || [])
      const [itemDraft, setItemDraft] = useState({ itemId: '', title: '', skills: '', minPrice: '', maxDiscount: '' })
      const [auth, setAuth] = useState(seed.auth || null)
      const [settings, setSettings] = useState(null)
      const [skillList, setSkillList] = useState([])
      const [agentList, setAgentList] = useState([])
      const [models, setModels] = useState([])
      const [shopItems, setShopItems] = useState([])
      const [chats, setChats] = useState([])
      const [activeChat, setActiveChat] = useState(null)
      const [chatMessages, setChatMessages] = useState([])
      // AI 行为审计：这个会话最近 10 条回复的结局（已发送/选择不回/转卖家/被拦）。
      const [chatReplyLog, setChatReplyLog] = useState([])
      // 当前会话是不是被卖家接管了（AI 暂停中）。
      const [manual, setManual] = useState(null)
      const [replyText, setReplyText] = useState('')
      const [remoteOrders, setRemoteOrders] = useState([])
      const [remoteOrdersLoading, setRemoteOrdersLoading] = useState(false)
      const [accounts, setAccounts] = useState([])
      const [services, setServices] = useState([])
      const [editingCard, setEditingCard] = useState(null)
      const [events, setEvents] = useState([])
      const [serviceDialog, setServiceDialog] = useState(null)
      // 客服页里点「对话记录」时，这个 state 装的是那个客服。
      const [chatsOfService, setChatsOfService] = useState(null)
      // 客服页里点「测试」时，这个 state 装的是被测试的客服。
      const [testOfService, setTestOfService] = useState(null)
      const [bindItem, setBindItem] = useState(null)
      const [avatars, setAvatars] = useState({})
      const [selfAvatar, setSelfAvatar] = useState('')
      const [orderDetailId, setOrderDetailId] = useState(null)
      const [itemDetailItem, setItemDetailItem] = useState(null)
      // 商品详情/发布用一个入口：kind=new 是发布新商品，其余是打开某个商品。
      const [productOpen, setProductOpen] = useState(null)
      const [agentConfig, setAgentConfig] = useState(null)
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [draft, setDraft] = useState(EMPTY_CARD)
      const [loginOpen, setLoginOpen] = useState(false)
      const [login, setLogin] = useState({ state: 'idle' })
      const [chatDegraded, setChatDegraded] = useState(false)
      const [steps, setSteps] = useState(null)
      const [handoffTasks, setHandoffTasks] = useState([])

      // 切换页面时清掉上一页留下的一次性提示（例如「已切换到百度网盘」），
      // 并让错误横幅随页面切换消失；同一页面重复点击不清，避免误关刚出的结果。
      const navigate = (next) => {
        if (next === tab) return
        setNotice('')
        setError('')
        setTab(next)
      }

      const refresh = useCallback(async (opts = {}) => {
        try {
          // 每项单独容错：auth 拉起 worker 慢或失败时，不能把订单和发货记录一起清空。
          const safe = (p) => p.catch((err) => ({ __error: String(err.message || err) }))
          const [st, od, dl, cd, il, au, se, ac, sv, ev, ck, ht] = await Promise.all([
            safe(rpc({ op: 'status' })),
            safe(rpc({ op: 'orders', limit: 50 })),
            safe(rpc({ op: 'deliveries', limit: 100 })),
            safe(rpc({ op: 'cards' })),
            safe(rpc({ op: 'itemLinks' })),
            // 只有首次和用户手动刷新才去读登录态；登录态要拉起 worker，很慢。
            // forceAuth：登录状态刚被改变（扫码成功/退出/切账号），必须越过后端 30 秒缓存。
            opts.skipAuth ? Promise.resolve(null) : safe(rpc({ op: 'auth', force: Boolean(opts.forceAuth) })),
            safe(rpc({ op: 'settings' })),
            safe(rpc({ op: 'accounts' })),
            safe(rpc({ op: 'services' })),
            safe(rpc({ op: 'events' })),
            safe(rpc({ op: 'checklist' })),
            safe(rpc({ op: 'handoffTasks' })),
          ])
          if (st && !st.__error) setStatus(st)
          if (od && !od.__error) setOrders(od)
          if (dl && !dl.__error) setDeliveries(dl)
          if (cd && !cd.__error) setCards(cd)
          if (il && !il.__error) setItems(il)
          if (au && !au.__error) setAuth(au)
          if (se && !se.__error) setSettings(se)
          if (ac && !ac.__error && Array.isArray(ac)) setAccounts(ac)
          if (sv && !sv.__error && Array.isArray(sv)) setServices(sv)
          if (ev && !ev.__error && Array.isArray(ev)) setEvents(ev)
          if (ht && !ht.__error && Array.isArray(ht)) setHandoffTasks(ht)
          // 只把「这一轮真正拿到」的字段写进快照，失败字段保留上次的值。
          const unbKey = (au && !au.__error && au.unb) ? String(au.unb) : ''
          writeSnapshot(unbKey, {
            ...(st && !st.__error ? { status: st } : {}),
            ...(od && !od.__error ? { orders: od } : {}),
            ...(dl && !dl.__error ? { deliveries: dl } : {}),
            ...(cd && !cd.__error ? { cards: cd } : {}),
            ...(il && !il.__error ? { items: il } : {}),
            ...(au && !au.__error ? { auth: au } : {}),
          })
          if (ck && !ck.__error) {
            setSteps(ck)
          }
          setError('')
        } catch (err) {
          setError(String(err.message || err))
        }
      }, [])

      useEffect(() => {
        // 首屏：先秒开。
        //   1) 有本地快照 → 先用快照渲染（登录态/订单/卡券/清单都是上次的真实结果），
        //      不显示「正在读取登录态…」，也就不像重新登录；
        //   2) 登录态校验放后台：它要拉起 worker，冷启动可能要十几秒，
        //      让它阻塞首屏正是「重进一次像重新登录」的根源；
        //   3) 剩下每 5 秒只做轻量刷新（跳过登录态）。
        refresh({ skipAuth: true })
        const verifyTimer = setTimeout(() => {
          // 后台校验一次真实登录态并静默替换；失败也不清空已有画面。
          void refresh({ forceAuth: true })
        }, 300)
        const timer = setInterval(() => { void refresh({ skipAuth: true }) }, 5000)
        return () => {
          clearTimeout(verifyTimer)
          clearInterval(timer)
        }
      }, [refresh])

      async function quickSetup({ itemId, content, mode }) {
        setBusy('quick')
        setNotice('')
        try {
          const result = await rpc({ op: 'quickSetup', itemId, content, mode }, 120000)
          setNotice(`已配置：客服 #${result.serviceId} · 卡券 #${result.cardId}`)
          await refresh()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy('')
        }
      }

      async function runTick() {
        setBusy('tick')
        setNotice('')
        try {
          const result = await rpc({ op: 'tick' }, 180000)
          setNotice(result && result.paused ? '熔断中，已暂停' : `本轮处理 ${(result && result.results && result.results.length) || 0} 单`)
          await refresh()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy('')
        }
      }

      async function addCard() {
        if (!draft.itemId || !draft.content.trim()) {
          setNotice('商品 ID 和卡券内容必填')
          return
        }
        setBusy('add')
        setNotice('')
        try {
          await rpc({
            op: 'addCard',
            itemId: draft.itemId.trim(),
            specName: draft.specName.trim(),
            specValue: draft.specValue.trim(),
            name: draft.itemId.trim(),
            type: 'data',
            content: draft.content,
          })
          setDraft(EMPTY_CARD)
          setNotice('卡券已添加')
          await refresh()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy('')
        }
      }

      async function saveItem() {
        if (!itemDraft.itemId.trim()) {
          setNotice('商品 ID 必填')
          return
        }
        setBusy('item')
        setNotice('')
        try {
          await rpc({
            op: 'setItem',
            itemId: itemDraft.itemId.trim(),
            title: itemDraft.title.trim(),
            skills: itemDraft.skills.trim(),
            // 议价底线：留空表示「不设」，不会覆盖已存的值。
            minPrice: itemDraft.minPrice === undefined || itemDraft.minPrice === '' ? null : Number(itemDraft.minPrice),
            maxDiscount: itemDraft.maxDiscount === undefined || itemDraft.maxDiscount === '' ? null : Number(itemDraft.maxDiscount),
          })
          setNotice('商品资料已保存')
          await refresh()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy('')
        }
      }

      function openOrderDetail(order) { setOrderDetailId(order.order_no) }

      function openItemDetail(item) { setItemDetailItem(item) }
      function openProduct(row) {
        if (row && row.kind === 'draft' && row.draftId) {
          setProductOpen({ kind: 'draft', draftId: Number(row.draftId) })
          return
        }
        setProductOpen(row || { kind: 'new' })
      }

      function editCard(card) {
        setEditingCard(card.id)
        setDraft({
          itemId: card.item_id,
          specName: card.spec_name || '',
          specValue: card.spec_value || '',
          content: card.content || '',
          mode: card.mode || 'pool',
          splitMode: 'sep',
        })
        navigate('cards')
      }

      async function saveCard() {
        const mode = draft.mode || 'reuse'
        if (!draft.itemId) { setNotice('商品必填'); return }
        if (mode !== 'generate' && !String(draft.content || '').trim()) {
          setNotice('卡券内容必填')
          return
        }
        // 池型选了「每行一条」时，存库前统一转成 --- 分隔的标准格式。
        const content = mode === 'pool' && draft.splitMode === 'line'
          ? String(draft.content || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean).join('\n---\n')
          : draft.content
        setBusy('add')
        try {
          if (editingCard) {
            await rpc({ op: 'updateCard', id: editingCard, name: draft.itemId, content, specName: draft.specName, specValue: draft.specValue, mode })
            setEditingCard(null)
            setDraft(EMPTY_CARD)
            setNotice('卡券已更新')
          } else {
            await rpc({ op: 'addCard', itemId: draft.itemId, specName: draft.specName, specValue: draft.specValue, name: draft.itemId, type: 'data', content, mode })
            setDraft(EMPTY_CARD)
            setNotice('卡券已添加')
          }
          await refresh()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy('')
        }
      }

      async function toggleCard(card) {
        try {
          await rpc({ op: 'updateCard', id: card.id, enabled: card.enabled ? 0 : 1 })
          await refresh()
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      async function removeCard(card) {
        if (typeof window !== 'undefined' && window.confirm && !window.confirm('删除这张卡券？')) return
        try {
          await rpc({ op: 'deleteCard', id: card.id })
          if (editingCard === card.id) {
            setEditingCard(null)
            setDraft(EMPTY_CARD)
          }
          await refresh()
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      async function saveService(data) {
        try {
          await rpc({ op: 'saveService', ...data })
          setServiceDialog(null)
          setNotice('客服配置已保存')
          await refresh()
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      async function removeService(service) {
        if (!service) return
        if (typeof window !== 'undefined' && window.confirm && !window.confirm(`删除客服「${service.name}」？绑定它的商品会解除绑定。`)) return
        try {
          await rpc({ op: 'deleteService', id: service.id })
          setServiceDialog(null)
          await refresh()
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      async function bindService(item, serviceId) {
        try {
          await rpc({ op: 'setItemService', itemId: item.item_id, serviceId })
          setBindItem(null)
          await refresh()
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      async function saveAgentConfig(item, agent, skills, aiEnabled = 0) {
        try {
          await rpc({ op: 'setSetting', key: 'ai.agentPreset', value: agent })
          await rpc({ op: 'setItem', itemId: item.item_id, title: item.title || '', skills, aiEnabled })
          setSettings((s) => ({ ...(s || {}), agentPreset: agent }))
          setAgentConfig(null)
          setNotice('AI 配置已保存')
          await refresh()
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      async function toggleAi() {
        const next = !(status && status.autoReply)
        setBusy('ai')
        try {
          await rpc({ op: 'setAutoReply', enabled: next })
          setStatus((s) => (s ? { ...s, autoReply: next } : s))
          setNotice(next
            ? 'AI 自动回复已开启：只对已标记虚拟、绑定客服并单独开启 AI 的商品生效'
            : 'AI 自动回复已关闭：所有商品按人工回复')
          await refresh()
        } catch (err) {
          setError(String(err.message || err))
        } finally { setBusy('') }
      }

      async function toggleShowCards(enabled) {
        try {
          await rpc({ op: 'setSetting', key: 'ui.showCards', value: enabled ? '1' : '0' })
          setSettings((s) => ({ ...(s || {}), showCards: enabled }))
          if (!enabled && tab === 'cards') setTab('settings')
          setNotice(enabled ? '已显示卡券管理' : '已隐藏卡券管理')
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      async function resolveHandoff(task) {
        try {
          await rpc({ op: 'resolvePending', id: task.id, state: 'resolved' })
          setHandoffTasks((prev) => prev.filter((t) => t.id !== task.id))
          setNotice('这条转人工已标记为已处理')
          await refresh()
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      function openHandoffChat(task) {
        const cid = String(task.cid || '')
        if (!cid) {
          setNotice('这条待处理没有会话信息，无法直接打开；请到聊天列表按买家查找')
          return
        }
        const found = chats.find((c) => String(c.session_id) === cid)
        const chat = found || {
          session_id: cid,
          label: String(task.buyer_nick || '买家'),
          peer_nick: String(task.buyer_nick || '买家'),
          peer_user_id: '',
          item_id: String(task.item_id || ''),
          item_title: '',
        }
        navigate('chat')
        void loadChat(chat)
      }

      async function switchAccount(unb) {
        if (!unb) return
        setBusy('switch')
        setNotice('')
        try {
          await rpc({ op: 'switchAccount', unb }, 60000)
          setRemoteOrders([])
          setChats([])
          setActiveChat(null)
          setChatMessages([])
          await refresh()
          const target = accounts.find((a) => String(a.unb) === String(unb))
          setNotice(`已切换到 ${decodeDisplayName(target && target.tracknick) || unb}`)
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy('')
        }
      }

      async function doLogout() {
        setBusy('logout')
        setNotice('')
        try {
          await rpc({ op: 'logout' }, 30000)
          setAuth({ loading: false, valid: false, state: 'logged_out', unb: '', tracknick: '' })
          // 退出后所有账号级数据必须立刻从界面消失（后端已返回空，这里同步清一下，
          // 免得刷新完成前旧列表还挂在屏幕上）。
          setChats([])
          setActiveChat(null)
          setChatMessages([])
          setOrders([])
          setRemoteOrders([])
          setDeliveries([])
          setCards([])
          setItems([])
          setShopItems([])
          await refresh()
          setNotice('已退出登录：本地数据已隐藏（未删除），重新扫码登录即可恢复')
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy('')
        }
      }

      async function setAgentPreset(value) {
        try {
          await rpc({ op: 'setSetting', key: 'ai.agentPreset', value })
          setSettings((s) => ({ ...(s || {}), agentPreset: value }))
          setNotice(value ? `AGENT 已切换为 ${value}` : 'AGENT 已恢复默认')
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      // 列表与消息优先读本地库（秒开、不占 IM 连接）；只有 refresh=true 才去打闲鱼接口。
      async function loadChats({ refresh = false } = {}) {
        setBusy(refresh ? 'chats' : '')
        try {
          const data = await rpc({ op: 'chats', fetchNum: 200, refresh }, refresh ? 120000 : 15000)
          const next = (data && data.sessions) || []
          // 会话列表降级（IM 分页接口不可用、走备用通道）时提示一句：
          // 用户看到「手机发了消息插件没显示」时，至少知道是通道问题而不是消息丢了。
          if (data && data.degraded) {
            setChatDegraded(true)
          } else {
            setChatDegraded(false)
          }
          // 增量合并：没变化的会话复用原对象，避免整表重渲染和闪烁。
          setChats((prev) => {
            const old = new Map(prev.map((c) => [c.session_id, c]))
            return next.map((s) => {
              const before = old.get(s.session_id)
              return before && before.ts === s.ts && before.unread === s.unread && before.peer_nick === s.peer_nick
                ? before
                : s
            })
          })
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy('')
        }
      }

      // 卖家点「恢复 AI」：立刻结束人工接管，下一条买家消息重新交给 AI。
      async function releaseManual(cid) {
        try {
          await rpc({ op: 'releaseManual', cid })
          setManual(null)
        } catch (err) {
          setNotice(`恢复失败：${err.message || err}`)
        }
      }

      async function loadChat(chat, keepMessages = false, { refresh = false } = {}) {
        setActiveChat(chat)
        if (!keepMessages) setChatMessages([])
        try {
          const res = await rpc({
            op: 'history', cid: chat.session_id, limit: 300, refresh,
          }, refresh ? 120000 : 15000)
          // 新协议返回 { messages, source }；兼容旧数组返回。
          const list = Array.isArray(res) ? res : (res && res.messages) || []
          setChatMessages(list)
          // 审计记录单独拉：它回答「AI 说过什么、发出去没有」。
          void rpc({ op: 'manualControl', cid: chat.session_id })
            .then((row) => setManual(row && !row.__error ? row : null))
            .catch(() => setManual(null))
          void rpc({ op: 'replyLog', cid: chat.session_id, limit: 10 })
            .then((rows) => setChatReplyLog(Array.isArray(rows) ? rows : []))
            .catch(() => setChatReplyLog([]))
          if (!Array.isArray(res) && res && res.stale && !list.length) {
            setNotice('这条会话的本地记录还没同步，点「刷新消息」从闲鱼拉一次')
          }
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      async function sendReply() {
        const text = replyText.trim()
        if (!text || !activeChat) return
        setBusy('send')
        try {
          await rpc({
            op: 'sendMessage',
            cid: activeChat.session_id,
            toid: activeChat.peer_user_id,
            itemId: activeChat.item_id || '',
            text,
          }, 60000)
          setReplyText('')
          await loadChat(activeChat)
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy('')
        }
      }

      async function openLogin() {
        setLoginOpen(true)
        setLogin({ state: 'starting' })
        try {
          const st = await rpc({ op: 'login-start' }, 30000)
          setLogin(st || { state: 'starting' })
        } catch (err) {
          setLogin({ state: 'error', message: String(err.message || err) })
        }
      }

      async function closeLogin() {
        try {
          await rpc({ op: 'login-cancel' })
        } catch {
          // 取消失败不影响关闭弹层
        }
        setLoginOpen(false)
        setLogin({ state: 'idle' })
      }

      useEffect(() => {
        // 技能和 Agent 是本地扫描，只在挂载时读一次。
        void (async () => {
          try {
            const [s, a, m] = await Promise.all([
              rpc({ op: 'skills' }),
              rpc({ op: 'agents' }),
              rpc({ op: 'models' }, 60000),
            ])
            setSkillList(s || [])
            setAgentList(a || [])
            setModels(m || [])
          } catch {
            // 扫描失败不影响其它面板
          }
        })()
      }, [])

      useEffect(() => {
        if (tab !== 'chat') return undefined
        // 进页面只读库；新消息由后台轮询写库，这里隔 10 秒重读一次库即可（不碰闲鱼接口）。
        void loadChats()
        const timer = setInterval(() => { void loadChats() }, 10000)
        return () => clearInterval(timer)
      }, [tab])

      // 会话列表刷新后，当前打开的会话有新消息就重拉正文（不清空，避免闪）。
      useEffect(() => {
        if (!activeChat) return
        const next = chats.find((c) => c.session_id === activeChat.session_id)
        if (next && next.ts !== activeChat.ts) void loadChat(next, true)
      }, [chats])

      // 头像走 user.query 接口，逐个补；先补列表前 15 个，串行避免风控。
      useEffect(() => {
        if (tab !== 'chat' || chats.length === 0) return undefined
        let alive = true
        void (async () => {
          for (const c of chats.slice(0, 15)) {
            if (!c.session_id) continue
            try {
              const info = await rpc({ op: 'userInfo', cid: c.session_id }, 30000)
              if (!alive) return
              if (info && info.avatar) setAvatars((prev) => ({ ...prev, [c.session_id]: info.avatar }))
            } catch {
              // 单个头像失败不影响列表
            }
          }
        })()
        return () => { alive = false }
      }, [tab, chats.length])

      // 当前账号头像：借任意一个会话查 owner 资料。
      useEffect(() => {
        if (!(auth && auth.valid) || chats.length === 0 || selfAvatar) return undefined
        let alive = true
        void (async () => {
          try {
            const info = await rpc({ op: 'userInfo', cid: chats[0].session_id, owner: true }, 30000)
            if (alive && info && info.avatar) setSelfAvatar(info.avatar)
          } catch {
            // 查不到就继续用首字头像
          }
        })()
        return () => { alive = false }
      }, [auth && auth.unb, chats.length])

      async function loadRemoteOrders() {
        // 库里已有订单时不要先清空列表：先显示库里的，接口回来再替换，避免「先几条再卡一下」。
        setRemoteOrdersLoading(true)
        try {
          const data = await rpc({ op: 'remoteOrders', queryCode: 'ALL' }, 60000)
          const list = (data && data.orders) || []
          if (list.length) setRemoteOrders(list)
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setRemoteOrdersLoading(false)
        }
      }

      // 订单分页：以库为准（远程列表只补平台状态），翻页不会漏数据。
      const [orderPaged, setOrderPaged] = useState(null)
      const loadOrderPage = useCallback(async (page) => {
        try {
          const data = await rpc({ op: 'orders', page, pageSize: 20 }, 30000)
          if (data && Array.isArray(data.rows)) setOrderPaged(data)
        } catch (err) {
          setError(String(err.message || err))
        }
      }, [])
      useEffect(() => {
        if (tab !== 'orders') return undefined
        void loadOrderPage(1)
        // 进订单页就把平台订单拉回来（不设 remoteOrders.length 条件）。
        // 以前只在「远端为空」时才拉，于是先渲染本地的几条、过一会儿才补齐，
        // 形成「先露几条再变多」的闪烁。
        void loadRemoteOrders()
        return undefined
      }, [tab])

      // 发货记录同样分页：数据量会随发货增长。
      const [deliveryPaged, setDeliveryPaged] = useState(null)
      // 管家浮窗开关。放在这一串的最后：test/message-render 按 useState 的调用序号
      // 定位状态，插在中间会把后面所有序号顶掉，症状是「消息渲染不出正文」。
      const [butlerOpen, setButlerOpen] = useState(false)
      const loadDeliveryPage = useCallback(async (page) => {
        try {
          const data = await rpc({ op: 'deliveries', page, pageSize: 20 }, 30000)
          if (data && Array.isArray(data.rows)) setDeliveryPaged(data)
        } catch (err) {
          setError(String(err.message || err))
        }
      }, [])
      useEffect(() => {
        if (tab !== 'deliveries') return undefined
        void loadDeliveryPage(1)
        return undefined
      }, [tab])

      useEffect(() => {
        // 商品列表要走闲鱼接口，只在第一次打开商品页时拉。
        if ((tab !== 'items' && tab !== 'cards') || shopItems.length > 0 || busy === 'shop') return
        setBusy('shop')
        rpc({ op: 'shopItems', limit: 50 }, 60000)
          .then((r) => setShopItems((r && r.items) || []))
          .catch((err) => setError(String(err.message || err)))
          .finally(() => setBusy(''))
      }, [tab])

      useEffect(() => {
        if (!loginOpen) return undefined
        let settled = false
        const timer = setInterval(async () => {
          if (settled) return
          try {
            const st = await rpc({ op: 'login-status' })
            setLogin(st)
            if (st.state === 'done' || st.state === 'error') {
              // 只会收尾一次：以前 done 之后定时器还在跑，每秒都强制重读登录态
              // （每次都拉起 worker），网络差的时候能把面板拖住。
              settled = true
              // 扫码成功必须强制重读登录态：否则后端缓存里还是扫码前的 expired，
              // 弹层关了但顶上依然显示「登录已过期」，用户会以为没登上。
              await refresh({ forceAuth: true })
              if (st.state === 'done' && st.verified !== false) {
                setTimeout(() => {
                  setLoginOpen(false)
                  setLogin({ state: 'idle' })
                }, 1200)
              }
              // verified === false：留在弹层里把原因说清楚，用户自己关。
            }
          } catch {
            // 轮询失败不打扰用户
          }
        }, 1000)
        return () => clearInterval(timer)
      }, [loginOpen, refresh])

      // 登录态四态：用户需要一眼看出「能刷新」还是「只能看本地」。
      // 没有 auth 时只在这台机器上真的没有快照时才说「正在读取」；
      // 有快照却还没拿到新结果，就先按快照显示，别一闪而过像重新登录。
      const authNick = decodeDisplayName(auth && auth.tracknick)
      const authLabel = authNick || String((auth && auth.unb) || '') || '未知账号'
      const authState = (auth && auth.state) || (auth && auth.valid ? 'ok' : 'never')
      const authLine = auth
        ? (authState === 'ok'
          ? `已登录 ${authLabel}${authNick && auth.unb ? `（unb ${auth.unb}）` : ''}`
          : (authState === 'expired'
            ? `登录已过期（${authLabel}）· 本地数据仍可查看，刷新需要重新扫码`
            : (authState === 'logged_out'
              ? '已退出登录 · 本地数据已隐藏，重新登录即可恢复'
              : (authState === 'unknown'
                ? `登录态无法确认：${auth.error || '网络异常'}` : '未登录'))))
        : '正在读取登录态…'

      // 只要还可能存在登录痕迹（有账号、有过 unb），就给「退出」入口。
      // 但真的退出过一次（logged_out）就不需要再显示，否则点它没意义。
      const canLogout = Boolean(auth) && authState !== 'logged_out'
        && (authState === 'expired' || authState === 'unknown' || Boolean(auth.valid)
          || Boolean(auth.unb) || accounts.length > 0)

      // 过期/未登录时给一条显眼的横幅，把「重新扫码」放到伸手可及的地方。
      const needLogin = Boolean(auth) && !auth.loading && auth.valid !== true && authState !== 'unknown'
      // 已确认登录时，顶部不再出现「扫码登录」；只有未登录 / 过期 / 退出后才提供，
      // 首屏读取快照期间也不闪一下按钮。
      const showScanLogin = Boolean(auth) && !auth.loading && auth.valid !== true
      const loginBanner = needLogin
        ? h('div', {
          style: {
            display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap',
            padding: '10px 14px', borderRadius: '10px', marginBottom: '12px',
            border: '1px solid rgba(220,38,38,.45)', background: 'rgba(220,38,38,.08)',
          },
        },
          h('span', { style: { fontSize: '13px', fontWeight: 600, color: '#dc2626' } },
            authState === 'expired'
              ? '登录已过期：可以继续查看本地历史数据，但无法刷新、无法发货、无法回复。'
              : (authState === 'logged_out'
                ? '已退出登录：本地数据已全部隐藏（数据仍然保留，未删除）。'
                : '还没有登录闲鱼账号。')),
          h('span', { style: { flex: 1 } }),
          h('button', {
            type: 'button',
            style: { ...S.btn, background: '#dc2626', color: '#fff', border: 'none', fontWeight: 600 },
            onClick: openLogin,
          }, '重新扫码登录'))
        : null

      const meta = status
        ? `${authLine} · 轮询 ${status.config.pollSeconds}s · AI ${status.autoReply ? '仅虚拟·开' : '关'}`
        : '正在读取状态…'

      const toggleWatch = async () => {
        try {
          await rpc({ op: 'setWatch', enabled: !status.watchEnabled })
          await refresh()
        } catch (err) {
          setError(String(err.message || err))
        }
      }
      const watchChip = status
        ? h('button', {
          type: 'button',
          'aria-pressed': Boolean(status.watch),
          title: status.watchEnabled ? '点击关闭实时监听（只用轮询）' : '点击开启实时监听',
          onClick: toggleWatch,
          style: {
            cursor: 'pointer', padding: '1px 8px', borderRadius: '999px', marginLeft: '6px',
            appearance: 'none', font: 'inherit', fontSize: 'inherit', lineHeight: 1.4,
            border: '1px solid ' + (status.watch ? 'rgba(15,157,110,.45)' : 'rgba(127,127,127,.35)'),
            background: status.watch ? 'rgba(15,157,110,.14)' : 'transparent',
            color: status.watch ? '#0f9d6e' : 'inherit',
            fontWeight: 600,
          },
        }, `实时 ${status.watch ? '开' : '关'}`)
        : null

      return h('div', { style: S.page },
        h('div', { style: S.head },
          h('h2', { style: S.title }, '闲鱼客服'),
          (auth && auth.valid)
            ? h(Avatar, { name: authLabel, src: selfAvatar, size: 28 })
            : h('span', {
              title: '未登录',
              style: { width: '8px', height: '8px', borderRadius: '50%', background: '#dc2626', flex: 'none' },
            }),
          accounts.length > 0 || (auth && auth.valid)
            ? h('select', {
              style: { padding: '5px 10px', borderRadius: '8px', border: '1px solid rgba(127,127,127,.3)', background: 'transparent', color: 'inherit', font: 'inherit', fontSize: '13px' },
              value: (auth && auth.unb) || '',
              disabled: busy === 'switch',
              title: '切换账号',
              'aria-label': '切换闲鱼账号',
              onChange: (e) => switchAccount(e.target.value),
            },
              (auth && auth.valid) ? null : h('option', { value: '' }, '未登录'),
              accounts.map((a) => {
                const label = decodeDisplayName(a.tracknick) || a.unb
                return h('option', { key: a.unb, value: a.unb },
                  `${label}${a.unb === (auth && auth.unb)
                    ? '（当前）'
                    : (auth && auth.valid ? '' : '（已保存，选择即登录）')}`)
              }),
              (auth && auth.valid && auth.unb && !accounts.some((a) => a.unb === auth.unb))
                ? h('option', { value: auth.unb }, `${authLabel}（当前）`)
                : null)
            : null,
          h('div', { style: { flex: 1 } }),
          showScanLogin
            ? h('button', { type: 'button', style: S.btn, onClick: openLogin }, '扫码登录')
            : null,
          // 退出按钮只在登录态可用时才出现 → 过期后没有任何退出入口，用户被卡死。
          // 只要「还有账号数据 / cookie 存在」就给退出：过期、未知都算。
          canLogout
            ? h('button', {
              type: 'button',
              style: { ...S.btn, color: '#dc2626', borderColor: 'rgba(220,38,38,.4)' },
              title: authState === 'expired' ? '当前登录已过期，退出可以清空本地展示' : '退出登录',
              onClick: doLogout, disabled: busy === 'logout',
            }, busy === 'logout' ? '退出中…' : '退出')
            : null),
        h('div', { style: { ...S.muted, marginBottom: '14px', padding: '8px 12px', borderRadius: '8px', background: 'rgba(127,127,127,.08)', display: 'flex', alignItems: 'center', flexWrap: 'wrap' } }, meta, watchChip),
        loginBanner,
        error ? h('div', { 'data-testid': 'error-banner', role: 'alert', style: S.err },
          h('span', { style: { flex: 1, minWidth: 0, wordBreak: 'break-word' } }, error),
          h('button', {
            type: 'button',
            'aria-label': '关闭错误提示',
            style: { ...S.btn, padding: '2px 8px', fontSize: '12px', flex: 'none' },
            onClick: () => setError(''),
          }, '关闭')) : null,
        notice ? h('div', { 'data-testid': 'notice-banner', role: 'status', 'aria-live': 'polite', style: S.info },
          h('span', { style: { flex: 1, minWidth: 0, wordBreak: 'break-word' } }, notice),
          h('button', {
            type: 'button',
            'aria-label': '关闭提示',
            style: { ...S.btn, padding: '2px 8px', fontSize: '12px', flex: 'none' },
            onClick: () => setNotice(''),
          }, '关闭')) : null,
        h('nav', { 'data-testid': 'main-nav', style: { ...S.tabs, flex: 'none' }, 'aria-label': '功能导航' },
          ['items', 'chat', 'orders', 'services', 'netdisk',
            ...(settings && settings.showCards ? ['cards'] : []), 'settings'].map((k) => {
            const active = (tab === 'migrate' ? 'settings' : tab) === k
            return h('button', {
              key: k,
              type: 'button',
              style: S.tab(active),
              'aria-current': active ? 'page' : undefined,
              onClick: () => navigate(k),
            }, {
                items: '商品', chat: '聊天', orders: '订单查询', services: '客服',
                netdisk: '网盘', cards: '卡券', settings: '设置',
              }[k])
          })),
        // 只有这块滚动：头部、横幅、标签栏固定不动，窗口怎么缩放都对齐。
        h('div', { style: S.body },
          // 会话列表降级提示：不阻断使用，但要让用户知道「可能不全」。
          tab === 'chat' && chatDegraded
            ? h('div', {
              style: {
                flex: 'none', marginBottom: '8px', padding: '7px 12px', borderRadius: '8px', fontSize: '12px',
                border: '1px solid rgba(217,119,6,.4)', background: 'rgba(217,119,6,.08)', color: '#b45309',
              },
            }, '会话列表正在走备用通道，可能不全。点上方「刷新」重试；若长期如此，检查是否有其它客户端占着闲鱼登录。')
            : null,
        tab === 'chat' ? h(ChatTab, {
          chats, activeChat, messages: chatMessages, replyText, setReplyText,
          onPick: loadChat, onSend: sendReply,
          // 面板「刷新」= 真正去闲鱼拉一次增量；平时切页只读库。
          onRefresh: () => loadChats({ refresh: true }), busy,
          selfUserId: (auth && auth.unb) || '', avatars, events,
          replyLog: chatReplyLog,
          manual,
          onReleaseManual: releaseManual,
          handoffTasks,
          onResolveHandoff: resolveHandoff,
          onOpenHandoff: openHandoffChat,
          // 透传给 ChatTab 头部的「标记忽略」按钮：改完要重拉列表。
          onIgnoreChanged: () => loadChats({ refresh: false }),
        }) : null,
        tab === 'orders' ? h(OrdersTab, {
          orders: remoteOrders,
          // 关键：优先用**本地全量**（orders state 来自库里的 orders op），
          // 分页数据只在翻页时才用。
          // 以前写的是 `orderPaged?.rows : orders` —— 一进页先拿到 null 就退到
          // remoteOrders（异步且不全），等 orderPaged 回来又只有第 1 页 20 条，
          // 于是「先露几条、过一会儿才齐」。
          localOrders: (orderPaged && orderPaged.page > 1 && Array.isArray(orderPaged.rows))
            ? orderPaged.rows
            : orders,
          pager: orderPaged,
          onPage: loadOrderPage,
          onRefresh: loadRemoteOrders, loading: remoteOrdersLoading,
          onDetail: openOrderDetail,
        }) : null,
        tab === 'cards' ? h(CardsTab, {
          cards, shopItems, draft, setDraft,
          saveCard, editingId: editingCard,
          onEdit: editCard,
          onToggle: toggleCard,
          onRemove: removeCard,
          onCancelEdit: () => { setEditingCard(null); setDraft(EMPTY_CARD) },
          busy,
        }) : null,
        tab === 'items' ? h(ProductsTab, { onOpen: openProduct }) : null,
        tab === 'services' ? h(ServicesTab, {
          services, items,
          autoReply: Boolean(status && status.autoReply),
          runtimeReady: Boolean(status && status.ai),
          onToggleAi: toggleAi,
          busy,
          onCreate: () => setServiceDialog({ service: null }),
          onEdit: (s) => setServiceDialog({ service: s }),
          onDelete: removeService,
          onViewChats: (s) => setChatsOfService(s),
          onTest: (s) => setTestOfService(s),
        }) : null,
        // 测试 AI 客服改成弹窗（从客服卡片进入），不再占独立标签页。
        tab === 'services' && testOfService ? h(TestDialog, {
          service: testOfService,
          items,
          onNotice: setNotice,
          onClose: () => setTestOfService(null),
        }) : null,
        tab === 'netdisk' ? h(NetdiskTab, { onNotice: setNotice, onChanged: refresh }) : null,
        tab === 'settings' ? h(SettingsTab, {
          showCards: Boolean(settings && settings.showCards),
          onToggleShowCards: toggleShowCards,
          onGo: navigate,
          onNotice: setNotice,
        }) : null,
        tab === 'migrate' ? h('div', null,
          h('button', { type: 'button', style: { ...S.btn, marginBottom: '10px' }, onClick: () => navigate('settings') }, '← 返回设置'),
          h(MigrateTab, { onNotice: setNotice, onImported: refresh })) : null
        ),
        // 弹窗放在滚动区之外：otherwise 会被 body 的 overflow 裁掉。
        loginOpen ? h(LoginDialog, { login, onClose: closeLogin }) : null,
        orderDetailId ? h(OrderDetailDialog, { orderId: orderDetailId, onClose: () => setOrderDetailId(null) }) : null,
        itemDetailItem ? h(ItemDetailDialog, { item: itemDetailItem, onClose: () => setItemDetailItem(null) }) : null,
        // new = 空白新商品；draft = 从草稿继续编辑。两者是同一个对话框——
        // 草稿就是「没发出去的商品」，只差一个 itemId，没必要画两套表单。
        productOpen && (productOpen.kind === 'new' || productOpen.kind === 'draft') ? h(PublishDialog, {
          draftId: productOpen.kind === 'draft' ? productOpen.draftId : 0,
          onClose: () => setProductOpen(null),
          onPublished: () => { setProductOpen(null); refresh() },
          onNotice: setNotice,
        }) : null,
        productOpen && productOpen.kind !== 'new' && productOpen.kind !== 'draft' ? h(ProductDialog, {
          row: productOpen,
          services,
          onClose: () => setProductOpen(null),
          onChanged: refresh,
          onNotice: setNotice,
        }) : null,
        agentConfig ? h(AgentConfigDialog, {
          item: agentConfig.item,
          agents: agentList,
          skills: skillList,
          current: { agentPreset: agentConfig.agentPreset, skills: (agentConfig.current && agentConfig.current.skills) || '' },
          onSave: saveAgentConfig,
          onClose: () => setAgentConfig(null),
        }) : null,
        serviceDialog ? h(ServiceDialog, {
          service: serviceDialog.service,
          skills: skillList,
          toolNames: (settings && settings.tools) || [],
          models,
          onSave: saveService,
          onDelete: removeService,
          onClose: () => setServiceDialog(null),
        }) : null,
        // 客服 →「对话记录」：看这个客服处理过的买家会话与完整对话。
        chatsOfService ? h(ServiceChatsDialog, {
          service: chatsOfService,
          onClose: () => setChatsOfService(null),
        }) : null,
        bindItem ? h(BindServiceDialog, {
          item: bindItem,
          services,
          current: items.find((x) => x.item_id === bindItem.item_id) || {},
          onSave: bindService,
          onClose: () => setBindItem(null),
        }) : null,

        // 管家：右下角统一浮窗入口。
        !butlerOpen
          ? h(React.Fragment, null,
              h('style', null, ASSIST_CSS),
              h('button', {
                type: 'button',
                className: 'va-launch',
                title: '打开闲鱼管家（真实的 DSH 会话）',
                'aria-label': '打开闲鱼管家',
                onClick: () => setButlerOpen(true),
              }, h(AssistIcon, { size: 15 }), h('span', null, '助手')))
          : null,
        butlerOpen
          ? h(ButlerPanel, {
              SessionProvider,
              renderFactorySlot,
              sessions,
              onClose: () => setButlerOpen(false),
            })
          : null
      )
    }

    function Icon(props) {
      const size = props.size || 20
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
      },
      h('path', { d: 'M3 8l9-5 9 5v9a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z' }),
      h('path', { d: 'M8 12h8M8 16h5' }))
    }

    function hostSessions(ctx) {
      try {
        if (ctx && typeof ctx.get === 'function') {
          const got = ctx.get('sessions')
          if (got) return got
        }
        return (ctx && ctx.sessions) || null
      } catch {
        return null
      }
    }

    return {
      // slots：注册入口；sessions：管家浮窗 retain 会话用的宿主服务。
      inject: ['slots', 'sessions'],
      apply(ctx) {
        const sessions = hostSessions(ctx)
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: 'xianyu-delivery', order: 60, label: () => '闲鱼客服' },
            Icon
          )
        )
        ctx.slots.inject('main', () =>
          // 包装只为给 props 一个默认值：精简宿主/test 替身会无参调用组件，
          // 展开 undefined 会把整个面板打崩。
          //
          // children 里这条声明是管家浮窗能不能嵌宿主输入框的关键：
          // 只要有一个孩子声明了非 root 的 scope，宿主就会把 SessionProvider 和
          // renderFactorySlot 放进 props。少了它，浮窗里只剩一句「嵌不了输入框」。
          ctx.slots.register({
            name: 'main',
            key: 'xianyu-delivery',
            children: { 'xianyu-delivery.butler': { kind: 'single', scope: 'session' } },
          },
            (props = {}) => h(XianyuDelivery, { ...props, sessions: sessions || (props && props.sessions) || null })))
        // shell.overlay 只登记座位、不渲染：真正的浮窗画在 main 里，
        // 因为只有 session 作用域拿得到 SessionProvider（overlay 是 root 作用域）。
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register({ name: 'shell.overlay', id: 'xianyu-delivery-butler' }, () => null))
      },
    }
  },
})
