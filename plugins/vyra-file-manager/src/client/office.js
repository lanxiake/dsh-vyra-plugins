/**
 * Office document text extraction: .docx / .xlsx in the browser, .doc via the
 * Host (Word COM automation, Windows only). Everything returns the same shape
 * the text preview already renders, so no new renderer is needed.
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

/** @param {ArrayBuffer} buffer - bytes. @returns {Uint8Array} */
function bytesOf(buffer) {
  return new Uint8Array(buffer)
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
 * Pick document text nodes out of WordprocessingML, one line per paragraph.
 * Tabs and breaks become spaces; run formatting is dropped.
 * @param {string} xml - word/document.xml.
 * @returns {string} plain text.
 */
export function docxTextFromXml(xml) {
  const out = []
  const pattern = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<w:cr\s*\/>|<\/w:p>/gu
  for (const match of String(xml).matchAll(pattern)) {
    const token = match[0]
    if (match[1] !== undefined) out.push(match[1])
    else if (token === '</w:p>') out.push('\n')
    else out.push(' ')
  }
  // One line per paragraph; table cells line up because each cell is a paragraph.
  return decodeEntities(out.join('')).replace(/\n{3,}/gu, '\n\n').trim()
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
 * Extract text from one Office file. `doc` goes through the Host because a
 * binary .doc cannot be parsed in the browser; it is answered as a URL instead.
 * @param {{ src?: string, fileName: string, relativePath: string, sessionId: string, apiUrl: Function }} args
 * @returns {Promise<{ text: string, truncated: boolean, notice: string }>} text and limits hit.
 */
export async function officeText({ src, fileName, relativePath, sessionId, apiUrl }) {
  const ext = officeExtOf(fileName ?? relativePath)
  if (ext === 'doc') {
    const response = await fetch(apiUrl('api/vyra-media/office-text', { sessionId, path: relativePath }), {
      credentials: 'same-origin',
    })
    const body = await response.json().catch(() => undefined)
    if (!response.ok || body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
    return { text: body.text ?? '', truncated: body.truncated === true, notice: '由本机 Word 转换 · 只读' }
  }

  const response = await fetch(src, { credentials: 'same-origin' })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  if (Number(response.headers.get('content-length') ?? 0) > MAX_BYTES) throw new Error('文件超过 10 MB')
  const bytes = bytesOf(await response.arrayBuffer())
  if (bytes.length > MAX_BYTES) throw new Error('文件超过 10 MB')

  const part = ext === 'xlsx' ? 'xl/worksheets/sheet1.xml' : 'word/document.xml'
  const xml = await zipEntry(bytes, part)
  if (xml === undefined) throw new Error('读取失败：这个文件可能不是标准格式，或被加密了')
  const full = new TextDecoder().decode(xml)
  const text = ext === 'xlsx' ? sheetTextFromXml(full) : docxTextFromXml(full)
  const truncated = text.length > MAX_TEXT
  return {
    text: truncated ? text.slice(0, MAX_TEXT) : text,
    truncated,
    notice: ext === 'xlsx' ? '只读预览 · 只显示第一张工作表' : '只读预览',
  }
}
