/**
 * Office document preview. `.docx` is laid out by docx-preview (styles, images,
 * tables, pagination); `.xlsx` becomes plain text, which the text preview
 * already renders; `.doc` goes through the Host (Word COM, Windows only).
 */

const MAX_BYTES = 10 * 1024 * 1024
const MAX_TEXT = 1024 * 1024
const MAX_CELLS = 3000

/** @param {string} name - file name. @returns {string} lower-case extension. */
export function officeExtOf(name) {
  const base = String(name ?? '').split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  return dot <= 0 ? '' : base.slice(dot + 1).toLowerCase()
}

/** @param {string} ext - lower-case extension. @returns {boolean} */
export function isOfficeExtension(ext) {
  return ext === 'docx' || ext === 'doc' || ext === 'xlsx'
}

/**
 * Read one file out of a zip central directory.
 * @param {Uint8Array} bytes - whole zip.
 * @param {string} name - exact entry name.
 * @returns {Promise<Uint8Array | undefined>} inflated entry, when present.
 */
export async function zipEntry(bytes, name) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 65558; i -= 1) {
    if (view.getUint32(i, true) !== 0x06054b50) continue
    const count = view.getUint16(i + 10, true)
    let offset = view.getUint32(i + 16, true)
    // Tolerate writers that wrote absolute FileOffsets instead of zip-relative ones.
    if (offset + 46 <= bytes.length && view.getUint32(offset, true) !== 0x02014b50) offset = i - 22
    for (let n = 0; n < count; n += 1) {
      if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) return undefined
      const method = view.getUint16(offset + 10, true)
      const compressed = view.getUint32(offset + 20, true)
      const nameLength = view.getUint16(offset + 28, true)
      const extraLength = view.getUint16(offset + 30, true)
      const commentLength = view.getUint16(offset + 32, true)
      const localOffset = view.getUint32(offset + 42, true)
      const entryName = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLength))
      offset += 46 + nameLength + extraLength + commentLength
      if (entryName !== name) continue
      const start = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true)
      const data = bytes.subarray(start, start + compressed)
      if (method === 0) return data
      if (method !== 8) return undefined
      if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持解压 docx')
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      return new Uint8Array(await new Response(stream).arrayBuffer())
    }
    return undefined
  }
  return undefined
}

/**
 * Pick cell text out of a worksheet, one tab-separated line per row.
 * Capped so a huge sheet cannot lock the panel.
 * @param {string} xml - xl/worksheets/sheet1.xml.
 * @returns {string} plain text.
 */
export function sheetTextFromXml(xml) {
  const rows = []
  let row = []
  let cell = null
  for (const match of String(xml).matchAll(/<(\/?)(?:c|row)\b[^>]*>|<v>([\s\S]*?)<\/v>|<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gu)) {
    const tag = match[0]
    if (match[2] === undefined && match[3] === undefined) {
      if (tag.startsWith('</row>')) {
        rows.push(row.join('\t'))
        row = []
        if (rows.length >= MAX_CELLS) break
      } else if (tag.startsWith('<row')) {
        row = []
      } else if (tag.startsWith('</c')) {
        row.push(decodeEntities(cell ?? ''))
        cell = null
      } else if (tag.startsWith('<c')) {
        cell = ''
      }
      continue
    }
    const value = match[2] ?? match[3] ?? ''
    cell = cell === null ? value : cell + value
  }
  if (row.length > 0 && rows.length < MAX_CELLS) rows.push(row.join('\t'))
  return rows.join('\n')
}

/** @param {string} value - XML text. @returns {string} unescaped text. */
function decodeEntities(value) {
  return String(value)
    .replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'").replace(/&#(\d+);/gu, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/gu, '&')
}

/**
 * Fetch one workspace file, refusing what no preview can handle.
 * @param {string} src - file URL from the panel.
 * @returns {Promise<ArrayBuffer>} bytes.
 */
export async function fetchOfficeBytes(src) {
  const response = await fetch(src, { credentials: 'same-origin' })
  if (!response.ok) throw new Error(`读取失败（HTTP ${response.status}）`)
  if (Number(response.headers.get('content-length') ?? 0) > MAX_BYTES) throw new Error('文件超过 10 MB，用系统应用打开更快')
  const buffer = await response.arrayBuffer()
  if (buffer.byteLength > MAX_BYTES) throw new Error('文件超过 10 MB，用系统应用打开更快')
  return buffer
}

/**
 * Plain text for `.xlsx` (first worksheet) and `.doc` (via the Host).
 * `.docx` does not come here: docx-preview lays it out itself.
 * @param {{ buffer: ArrayBuffer, ext: string, relativePath: string, sessionId: string, apiUrl: Function }} args
 * @returns {Promise<{ text: string, truncated: boolean, notice: string }>} text and limits hit.
 */
export async function officeText({ buffer, ext, relativePath, sessionId, apiUrl }) {
  if (ext === 'doc') {
    const response = await fetch(apiUrl('api/vyra-media/office-text', { sessionId, path: relativePath }), {
      credentials: 'same-origin',
    })
    const body = await response.json().catch(() => undefined)
    if (!response.ok || body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
    return { text: body.text ?? '', truncated: body.truncated === true, notice: '由本机 Word 转换 · 排版不保留' }
  }

  const xml = await zipEntry(new Uint8Array(buffer), 'xl/worksheets/sheet1.xml')
  if (xml === undefined) throw new Error('这个表格不是标准 .xlsx，或第一张工作表被加密了')
  const text = sheetTextFromXml(new TextDecoder().decode(xml))
  const truncated = text.length > MAX_TEXT
  return {
    text: truncated ? text.slice(0, MAX_TEXT) : text,
    truncated,
    notice: '只显示第一张工作表 · 只读',
  }
}
