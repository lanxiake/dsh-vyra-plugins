// 代码生图：用 HTML/CSS 描述画面，交给本机 Chromium/Edge/Chrome 无头渲染成图片。
// 不依赖付费生图模型，也不联网；找不到浏览器时直接报错，不静默回退。
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { imageBuffer } from './images.js'
import { tr } from './i18n.js'

const TIMEOUT_MS = 90_000

function browserCandidates() {
  const list = []
  const env = process.env
  if (env.MEDIA_DESK_BROWSER) list.push(env.MEDIA_DESK_BROWSER)
  if (process.platform === 'win32') {
    const roots = [env['ProgramFiles'], env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean)
    for (const root of roots) {
      list.push(join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
      list.push(join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'))
      list.push(join(root, 'Chromium', 'Application', 'chrome.exe'))
      list.push(join(root, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'))
    }
  } else if (process.platform === 'darwin') {
    list.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    list.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge')
    list.push('/Applications/Chromium.app/Contents/MacOS/Chromium')
  } else {
    for (const name of ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'microsoft-edge', 'microsoft-edge-stable']) {
      list.push(join(homedir(), '.local', 'bin', name))
      list.push(`/usr/bin/${name}`)
      list.push(`/usr/local/bin/${name}`)
    }
  }
  return list
}

let cachedBrowser = null

/** 找得到的外部浏览器；返回路径或 null。 */
export function findBrowser() {
  if (cachedBrowser && existsSync(cachedBrowser)) return cachedBrowser
  for (const candidate of browserCandidates()) {
    if (existsSync(candidate)) {
      cachedBrowser = candidate
      return candidate
    }
  }
  cachedBrowser = null
  return null
}

/** 解析尺寸字符串，支持 1080x1440（宽x高）和 3:4 之类比例时用默认宽度。 */
export function parseSize(value) {
  const raw = String(value ?? '').trim().toLowerCase()
  const wxh = /^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/.exec(raw)
  if (wxh) return { width: Number(wxh[1]), height: Number(wxh[2]) }
  const ratio = /^(\d{1,2})\s*[:：/]\s*(\d{1,2})$/.exec(raw)
  if (ratio) {
    const [w, h] = [Number(ratio[1]), Number(ratio[2])]
    if (w > 0 && h > 0) return { width: 1080, height: Math.round((1080 * h) / w) }
  }
  return { width: 1080, height: 1440 }
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/**
 * 把一段提示词变成可渲染的 HTML。提示词本身是 HTML 就原样用；否则用通用排版模板：
 * 标题（第一行）+ 要点（其余行），适合封面/配图。
 */
export function buildHtml(prompt, { size = '1080x1440', title = '', subtitle = '' } = {}) {
  const raw = String(prompt ?? '').trim()
  if (/^\s*<(!doctype|html)/i.test(raw) || /<body[\s>]/i.test(raw)) {
    return raw
  }
  const { width, height } = parseSize(size)
  const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const mainTitle = title || lines[0] || '封面'
  const points = lines.slice(1)
  const sub = subtitle || (points.length ? '' : '')
  const list = points.length
    ? `<ul>${points.map(point => `<li>${escapeHtml(point)}</li>`).join('')}</ul>`
    : ''
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><style>
  *{margin:0;padding:0;box-sizing:border-box}
  html,body{width:${width}px;height:${height}px;overflow:hidden}
  body{font-family:"Microsoft YaHei","PingFang SC",sans-serif;background:linear-gradient(135deg,#0e4f4a,#0d1b22);color:#fff;padding:96px 72px;display:flex;flex-direction:column;justify-content:center}
  h1{font-size:96px;line-height:1.18;font-weight:900;letter-spacing:2px}
  ${sub ? 'p{margin-top:28px;font-size:40px;color:#b9d6ce;letter-spacing:2px}' : ''}
  ul{margin-top:56px;list-style:none;display:flex;flex-direction:column;gap:26px}
  li{font-size:44px;line-height:1.4;padding-left:42px;position:relative}
  li:before{content:"";position:absolute;left:0;top:18px;width:20px;height:20px;border-radius:50%;background:#2bd39a}
</style></head><body>
  <h1>${escapeHtml(mainTitle)}</h1>
  ${sub ? `<p>${escapeHtml(sub)}</p>` : ''}
  ${list}
</body></html>`
}

/**
 * 用无头浏览器把 HTML 渲染成 PNG。
 * @param {object} image - 设置里的生图配置（size 用 image.size）。
 * @param {string} prompt - 提示词（HTML 或纯文本）。
 * @param {{signal?: AbortSignal, browser?: string, profileDir?: string}} [options]
 * @returns {Promise<{buffer: Buffer, ext: string}>}
 */
export async function generateCodeImage(image, prompt, { signal, browser = findBrowser(), profileDir } = {}) {
  if (!browser) {
    const error = new Error(tr('没找到 Chromium / Edge / Chrome，无法用代码生图。可以先安装 Edge 或 Chrome，或用环境变量 MEDIA_DESK_BROWSER 指定浏览器路径'))
    error.permanent = true
    throw error
  }
  const { width, height } = parseSize(image?.size)
  const html = buildHtml(prompt, { size: `${width}x${height}` })
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-code-'))
  const htmlFile = join(dir, 'index.html')
  const pngFile = join(dir, 'out.png')
  await writeFile(htmlFile, html, 'utf8')
  try {
    await new Promise((resolve, reject) => {
      const args = [
        '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
        `--user-data-dir=${profileDir ?? join(dir, 'profile')}`,
        `--window-size=${width},${height}`, '--force-device-scale-factor=1',
        `--screenshot=${pngFile}`, pathToFileURL(htmlFile).href,
      ]
      const child = execFile(browser, args, { timeout: TIMEOUT_MS, windowsHide: true }, (err) => {
        if (err) reject(err)
        else resolve()
      })
      const onAbort = () => {
        child.kill()
        reject(new Error('cancelled'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
    })
    if (signal?.aborted) throw new Error('cancelled')
    if (!existsSync(pngFile)) throw new Error(tr('代码生图没有产出图片'))
    const buffer = await readFile(pngFile)
    return imageBuffer(buffer)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/** 自检用：是否有浏览器可以生图。 */
export function codeImageAvailable() {
  return Boolean(findBrowser())
}
