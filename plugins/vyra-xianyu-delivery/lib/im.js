// 常驻 IM 通道。
//
// 每条短命令都要 `uv run` 起一个新 Python（1~2 秒），而 chats/history/send
// 每次还会新开一条 IM 连接、把收消息的连接踢下线。这里只保留一个
// `worker.py serve` 进程：stdin 发命令，stdout 收结果和推送事件，全部复用
// 同一条连接。
//
// 进程挂了会自动重启（指数退避），重启期间请求直接报错，由调用方决定重试。
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { EventEmitter } from 'node:events'

export function createIm({
  command = 'uv',
  prefix,
  logger = () => {},
  requestTimeout = 25000,
} = {}) {
  const emitter = new EventEmitter()
  let child = null
  let starting = null
  let ready = false
  let stopped = false
  let nextId = 1
  let backoff = 500
  let retryTimer = null
  const pending = new Map()

  let superseded = false

  function failAll(reason) {
    for (const [, entry] of pending) {
      clearTimeout(entry.timer)
      entry.reject(new Error(reason))
    }
    pending.clear()
  }

  function handleLine(line) {
    let frame
    try {
      frame = JSON.parse(line)
    } catch {
      return
    }
    if (frame.event) {
      if (frame.event === 'ready') {
        ready = true
        backoff = 500
        logger(`im ready (unb ${frame.unb || ''})`)
        emitter.emit('ready', frame)
      } else if (frame.event === 'error' && /superseded/i.test(String(frame.message || ''))) {
        // 另一份插件实例已经在连 IM 了；本进程不该再抢连接，否则两边互相踢。
        superseded = true
        ready = false
        logger('im: 已有另一实例在运行，本实例让位（不再重连）')
        emitter.emit('superseded', frame)
      } else if (frame.event !== 'error') {
        emitter.emit('event', frame)
      } else {
        logger(`im error: ${frame.message || ''}`)
      }
      return
    }
    const entry = pending.get(frame.id)
    if (!entry) return
    pending.delete(frame.id)
    clearTimeout(entry.timer)
    if (frame.ok) entry.resolve(frame.data)
    else entry.reject(new Error(String(frame.error || 'im command failed')))
  }

  function start() {
    if (stopped) return Promise.resolve()
    child = spawn(command, [...prefix, 'serve'], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        NO_COLOR: '1',
        PYTHONIOENCODING: 'utf-8',
        GOOFISH_AUTO_REFRESH_TOKEN: '0',
        // 退出后 cookies.json 已删，禁止 Session.load() 从本机浏览器自动登录回来。
        GOOFISH_NO_CHROME_BOOTSTRAP: '1',
      },
    })
    createInterface({ input: child.stdout }).on('line', handleLine)
    /**
     * `stdin` can emit `error` (EPIPE, ECONNRESET) when the child dies with
     * data in flight. An EventEmitter `error` with no listener is THROWN, not
     * logged — so without this handler the pipe error becomes an uncaught
     * exception and takes the process down. The `exit` handler below does the
     * recovery; all this has to do is stop the error being fatal.
     */
    child.stdin.on('error', (err) => {
      logger(`im stdin: ${err?.code || ''} ${err?.message || err}`)
      ready = false
    })
    child.stderr.on('data', (chunk) => {
      const text = String(chunk || '').trim()
      if (text) logger(`im stderr: ${text.slice(0, 300)}`)
    })
    child.on('error', (err) => {
      logger(`im spawn failed: ${err?.message || err}`)
      ready = false
    })
    child.on('exit', () => {
      ready = false
      child = null
      failAll('im process exited')
      emitter.emit('down')
      if (stopped) return
      // 被别的实例顶替：主人可能随时退出，用 60s 长间隔探测，别每 15s 空转抢连接。
      const wasSuperseded = superseded
      superseded = false
      const waited = wasSuperseded ? 60000 : backoff
      retryTimer = setTimeout(() => {
        retryTimer = null
        starting = null
        logger('im restarting…')
        void ensure().catch(() => {})
      }, waited)
      // 正常退出才累加退避；被顶替是外部原因，不应该把退避越拖越长。
      if (!wasSuperseded) backoff = Math.min(backoff * 2, 15000)
    })
    return new Promise((resolve) => {
      const onReady = () => {
        emitter.off('ready', onReady)
        resolve()
      }
      emitter.on('ready', onReady)
      // 进程可能还没输出 ready，请求会自己排队等待；这里不阻塞调用方太久。
      setTimeout(() => {
        emitter.off('ready', onReady)
        resolve()
      }, 15000).unref?.()
    })
  }

  function ensure() {
    if (ready) return Promise.resolve()
    if (!starting) starting = start()
    return starting
  }

  function request(op, args = {}, timeout = requestTimeout) {
    return ensure().then(() => new Promise((resolve, reject) => {
      if (!child || !child.stdin.writable) {
        reject(new Error('IM 通道未就绪'))
        return
      }
      const id = nextId++
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`IM ${op} 超时`))
      }, timeout)
      timer.unref?.()
      pending.set(id, { resolve, reject, timer })
      /**
       * THE WRITE CAN THROW, AND AN UNCAUGHT EPIPE KILLS THE WHOLE HOST.
       *
       * `writable` is a check on the state at THIS instant. The child can exit
       * between it and the write — the pipe closes under us — and the write
       * then throws EPIPE synchronously. Nothing above catches it, so Node
       * reports an uncaught exception and the DSH host process exits 1; the
       * desktop app then reports "Desktop Host authentication failed" because
       * the host it expected is simply gone.
       *
       * That is how a messaging side-channel took the entire harness down.
       * A failed send is a failed send: reject THIS request, drop it from
       * `pending` so the timeout does not fire on it later, and let the
       * supervisor restart the child.
       */
      try {
        child.stdin.write(`${JSON.stringify({ id, op, args })}\n`)
      } catch (error) {
        clearTimeout(timer)
        pending.delete(id)
        ready = false
        reject(new Error(`IM 通道写入失败: ${error?.message || error}`))
      }
    }))
  }

  return {
    get ready() {
      return ready
    },
    onEvent(handler) {
      emitter.on('event', handler)
      return () => emitter.off('event', handler)
    },
    onDown(handler) {
      emitter.on('down', handler)
      return () => emitter.off('down', handler)
    },
    ensure,
    chats: (limit = 60) => request('chats', { limit }, 30000),
    history: (cid, limit = 30) => request('history', { cid, limit }, 30000),
    send: ({ cid = '', toid, itemId = '', text }) => request('send', { cid, toid, itemId, text }, 30000),
    sendImage: ({ cid = '', toid, itemId = '', url, width = 600, height = 600 }) =>
      request('send', { cid, toid, itemId, kind: 'image', url, width, height }, 30000),
    /**
     * 发一条「富文本」消息：正文里 `![alt](url)` 会被拆成图片消息发送。
     * 买家侧看到的是多条：文本 → 图片 → 文本。
     */
    async sendRich(message) {
      const { text = '', ...rest } = message
      const pattern = /!\[[^\]]*\]\(\s*(https?:\/\/[^)\s]+)\s*\)/g
      const parts = []
      let cursor = 0
      let match
      while ((match = pattern.exec(text)) !== null) {
        const before = text.slice(cursor, match.index).trim()
        if (before) parts.push({ kind: 'text', text: before })
        parts.push({ kind: 'image', url: match[1] })
        cursor = match.index + match[0].length
      }
      const tail = text.slice(cursor).trim()
      if (tail) parts.push({ kind: 'text', text: tail })
      if (parts.length === 0) parts.push({ kind: 'text', text: String(text) })

      const sent = []
      for (const part of parts) {
        if (part.kind === 'image') {
          sent.push(await this.sendImage({ ...rest, url: part.url }))
        } else {
          sent.push(await this.send({ ...rest, text: part.text }))
        }
      }
      return { parts: parts.length, results: sent }
    },
    // 切账号等场景：关掉当前进程再重新拉起（dispose 之后不能直接 ensure）。
    async restart() {
      this.dispose()
      stopped = false
      starting = null
      backoff = 500
      await ensure()
    },
    dispose() {
      stopped = true
      if (retryTimer) clearTimeout(retryTimer)
      failAll('im disposed')
      if (child) {
        try {
          child.stdin.end()
          child.kill()
        } catch {
          // 已退出
        }
        child = null
      }
      ready = false
    },
  }
}
