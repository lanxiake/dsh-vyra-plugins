/**
 * Read a legacy binary .doc by asking the local Word (COM automation) to save a
 * plain-text copy into a temp folder. Windows with Word installed only; every
 * other environment gets a clear refusal instead of a silent empty preview.
 */
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const TIMEOUT_MS = 45_000
const MAX_TEXT = 1024 * 1024

// Word's FileFormat for plain text.
const WD_FORMAT_TEXT = 2

/**
 * @param {object} args - inputs.
 * @param {string} args.absolutePath - source .doc on the local disk.
 * @param {AbortSignal} [args.signal] - request cancellation.
 * @param {Function} [args.spawnProcess] - injection seam for tests.
 * @returns {Promise<{ text: string, truncated: boolean }>} extracted text.
 */
export async function docTextOf({ absolutePath, signal, spawnProcess = spawn }) {
  if (process.platform !== 'win32') {
    throw Object.assign(new Error('旧版 .doc 需要本机安装 Word（仅 Windows）才能预览，请用系统应用打开'), {
      status: 501, code: 'doc-needs-word',
    })
  }
  const folder = await mkdtemp(join(tmpdir(), 'vyra-doc-'))
  try {
    const out = join(folder, 'out.txt')
    // Paths go through PowerShell single-quoted literals, never the shell line.
    const script = [
      '$ErrorActionPreference = "Stop"',
      `$doc = $null; $word = New-Object -ComObject Word.Application`,
      '$word.Visible = $false; $word.DisplayAlerts = 0',
      'try {',
      `  $doc = $word.Documents.Open('${absolutePath.replace(/'/gu, "''")}', $false, $true)`,
      `  $doc.SaveAs([ref]'${out.replace(/'/gu, "''")}', [ref]${WD_FORMAT_TEXT})`,
      '} finally { if ($doc) { $doc.Close(0) }; $word.Quit() }',
    ].join('; ')

    await new Promise((resolve, reject) => {
      let child
      try {
        child = spawnProcess('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
          windowsHide: true,
        })
      } catch (error) {
        reject(Object.assign(new Error(`无法启动 Word 转换：${error.message}`), { status: 500, code: 'doc-failed' }))
        return
      }
      let stderr = ''
      const timer = setTimeout(() => {
        child.kill()
        reject(Object.assign(new Error('Word 转换超时'), { status: 504, code: 'doc-timeout' }))
      }, TIMEOUT_MS)
      signal?.addEventListener('abort', () => {
        clearTimeout(timer)
        child.kill()
        reject(Object.assign(new Error('cancelled'), { status: 499, code: 'cancelled' }))
      }, { once: true })
      child.stderr?.on('data', chunk => { stderr += String(chunk) })
      child.on('error', error => {
        clearTimeout(timer)
        reject(Object.assign(new Error(`无法启动 Word 转换：${error.message}`), { status: 500, code: 'doc-failed' }))
      })
      child.on('close', code => {
        clearTimeout(timer)
        if (code === 0) resolve()
        else reject(Object.assign(new Error(`Word 转换失败${stderr.trim() === '' ? '' : `：${stderr.trim().slice(0, 200)}`}`), {
          status: 422, code: 'doc-failed',
        }))
      })
    })

    const written = (await readdir(folder)).find(name => name.toLowerCase().endsWith('.txt'))
    if (written === undefined) throw Object.assign(new Error('Word 没有生成文本，这个 .doc 可能已损坏'), { status: 422, code: 'doc-empty' })
    const text = (await readFile(join(folder, written), 'utf8')).replace(/^\uFEFF/u, '')
    const truncated = text.length > MAX_TEXT
    return { text: truncated ? text.slice(0, MAX_TEXT) : text, truncated }
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {})
  }
}
