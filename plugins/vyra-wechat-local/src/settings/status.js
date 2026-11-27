// 状态信息：侧车状态、环境自检、已注册工具（迁移自 client.js，逻辑未改）。
import React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { call } from './rpc.js'
import { Avatar, Button, S, StatusPill, WechatMark } from './ui.js'

const h = React.createElement

// ---------------------------------------------------------------------------
// Status settings page — sidecar state, environment self-check, tool chips.
// ---------------------------------------------------------------------------

const DB_SOURCE_LABELS = {
  env: '环境变量',
  ini: '微信设置',
  registry: '注册表',
  default: '默认路径',
  scan: '磁盘扫描',
}

function environmentLines(env, state) {
  if (!env) return { lines: ['环境自检：检测中…'], actions: [], versionHint: '' }
  const db = env.db_ok
    ? `数据目录：${env.db_root}（来源：${DB_SOURCE_LABELS[env.db_source] || env.db_source || '自动探测'}）`
    : '数据目录：未找到（确认微信已登录；换机后在微信「设置 → 文件管理」核对路径）'
  const wechat = !env.weixin_running
    ? '微信：未运行（打开并登录微信后重新检测）'
    : env.ok
      ? '微信：就绪'
      : `微信：已登录 · ${env.reason || '窗口不在前台'}`
  const missing = env.deps && !env.deps.ok
    ? ['pycryptodome', 'zstandard'].filter((name) => env.deps[name] === false)
    : []
  const deps = env.deps?.ok
    ? '依赖：pycryptodome / zstandard 就绪'
    : `依赖：缺少 ${missing.length > 0 ? missing.join('、') : 'pycryptodome'}`
  const version = env.wechat_version?.version
    ? `微信版本：${env.wechat_version.version}${env.wechat_version.verified ? '' : '（未验证）'}`
    : ''
  const account = env.active_account
    ? `账号：${env.active_account}${(env.accounts?.length ?? 0) > 1 ? `（共 ${env.accounts.length} 个）` : ''}`
    : ''
  const voice = env.asr
    ? env.asr.ready ? '语音转写：就绪' : `语音转写：${env.asr.hint || '未就绪'}`
    : ''
  const actions = []
  if (!env.weixin_running) actions.push('打开并登录微信')
  if (env.weixin_running && !env.db_ok) actions.push('确认微信数据目录')
  if (missing.length > 0) actions.push(`安装依赖：${missing.join('、')}`)
  if (state !== 'ready') actions.push('侧车未就绪：重启侧车')
  return {
    lines: [db, wechat, deps, voice, version, account].filter(Boolean),
    actions,
    versionHint: env.wechat_version?.hint || '',
  }
}

function StatusView() {
  const [status, setStatus] = useState(null)
  const [env, setEnv] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await call('status'))
      setError('')
    } catch (err) {
      setError(String(err?.message ?? err))
    }
  }, [])

  const diagnose = useCallback(async () => {
    setBusy('check')
    setError('')
    try {
      const next = await call('diagnose')
      setStatus(next.status)
      setEnv(next.env)
    } catch (err) {
      setError(String(err?.message ?? err))
    } finally {
      setBusy('')
    }
  }, [])

  useEffect(() => {
    void diagnose()
    const timer = setInterval(refreshStatus, 5000)
    return () => clearInterval(timer)
  }, [diagnose, refreshStatus])

  const run = async (op, tag) => {
    setBusy(tag)
    setError('')
    try {
      const next = await call(op)
      setStatus(op === 'repair' || op === 'diagnose' ? next.status : next)
      if (op === 'repair' || op === 'diagnose') setEnv(next.env)
      if (op === 'restart') {
        setEnv(null)
        void diagnose()
      }
    } catch (err) {
      setError(String(err?.message ?? err))
    } finally {
      setBusy('')
    }
  }

  const state = status?.state ?? 'idle'
  const runtime = status?.runtime
  const ready = state === 'ready'
  // A hidden/tray window is still a live connection: the sender wakes it on
  // demand, so only the process and the data directory decide "connected".
  const connected = ready && env?.weixin_running === true && env?.db_ok === true
  const tone = connected ? 'connected' : state === 'failed' ? 'error' : state === 'starting' ? 'pending' : 'idle'
  const label = connected ? '已连接' : state === 'starting' ? '启动中' : state === 'failed' ? '未就绪' : ready ? '未就绪' : '未启动'
  const environment = environmentLines(env, state)
  const registered = status?.registered ?? []
  const available = status?.tools?.length ?? 0
  // Sidecar status carries {name, description}; older hosts may still send names.
  const toolNotes = new Map((status?.tools ?? []).map((tool) => (
    typeof tool === 'string' ? [tool, ''] : [tool?.name ?? '', tool?.description || '']
  )))

  return h('section', { style: S.card },
      h('div', { style: S.row },
        h('span', { style: S.icon }, h(WechatMark)),
        h('div', { style: S.text },
          h('div', { style: S.name }, '状态信息'),
          h('div', { style: S.descRow },
            h('span', { style: S.description }, '侧车与环境自检'),
            h('span', { style: S.capability }, '读取 · 发送 · 导出'))),
        h(StatusPill, { tone, label }),
        h('div', { style: S.actions },
          h(Button, { onClick: () => void run('restart', 'restart'), disabled: busy !== '' },
            busy === 'restart' ? '重启中…' : '重启侧车'))),

      error || status?.error
        ? h('div', { style: S.error }, error || status.error)
        : null,

      h('dl', { style: S.meta },
        h('div', { style: S.metaItem },
          h('dt', { style: S.metaLabel }, '助手'),
          h('dd', { style: S.metaValue }, status?.version ? `PC微信侧车 v${status.version}` : 'PC微信侧车')),
        h('div', { style: S.metaItem },
          h('dt', { style: S.metaLabel }, '在线'),
          h('dd', { style: S.metaValue }, connected
            ? env?.ok === true ? 'PC微信已就绪' : '已连接 · 窗口未显示（发送时自动唤醒）'
            : env?.reason || status?.error || '检测中…')),
        h('div', { style: S.metaItem },
          h('dt', { style: S.metaLabel }, '工具'),
          h('dd', { style: S.metaValue }, `${registered.length} 个已注册 · ${available} 个可用`)),
        h('div', { style: S.metaItem },
          h('dt', { style: S.metaLabel }, '运行方式'),
          h('dd', { style: S.metaValue },
            runtime?.error ? '未找到解释器' : runtime?.source === 'uv' ? 'uv（依赖自动获取）' : '自定义 Python'))),

      h('div', { style: S.children },
        h('div', { style: S.divider },
          h('div', { style: S.envHead },
            h('span', { style: S.envTitle }, '环境自检'),
            h('span', { style: { display: 'flex', gap: '6px' } },
              h(Button, { quiet: true, onClick: () => void run('diagnose', 'check'), disabled: busy !== '' },
                busy === 'check' ? '检测中…' : '重新检测'),
              h(Button, { onClick: () => void run('repair', 'repair'), disabled: busy !== '' },
                busy === 'repair' ? '修复中…' : '一键修复'))),
          h('div', { style: S.envBody },
            environment.lines.map((line, index) => h('div', { key: index }, line)),
            environment.actions.length > 0
              ? h('div', { style: { opacity: 0.75 } }, environment.actions.join('；'))
              : null),
          environment.versionHint
            ? h('p', { style: S.note }, environment.versionHint)
            : null,
          status?.proxyPrompt && status.proxyPrompt !== 'ok'
            ? h('p', { style: { ...S.note, color: 'var(--dsw-alias-state-error-primary, #d1242f)' } },
              `代聊提示注入失败：${status.proxyPrompt}`)
            : null),

        h('div', { style: S.divider },
          h('div', { style: S.chipsLabel }, `已注册工具 · ${registered.length}`),
          registered.length === 0
            ? h('div', { style: S.chipsLabel }, '侧车未就绪，暂时没有工具')
            : h('div', { style: S.chips },
              registered.map((tool) => h('span', {
                key: tool,
                style: S.chip,
                title: toolNotes.get(tool) || '无描述',
              },
                h('span', { style: S.chipDot }),
                tool)))),

        status?.stderrTail?.length
          ? h('details', { style: S.chipsLabel },
            h('summary', null, '侧车最近输出'),
            h('pre', {
              style: {
                margin: '6px 0 0',
                padding: '10px',
                borderRadius: '8px',
                background: 'var(--dsw-alias-bg-layer-3, #fff)',
                border: '1px solid var(--dsw-alias-border-l1, #e5e5e5)',
                fontSize: '12px',
                lineHeight: 1.5,
                maxHeight: '240px',
                overflow: 'auto',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              },
            }, status.stderrTail.join('\n')))
          : null))
}

export { StatusView }
