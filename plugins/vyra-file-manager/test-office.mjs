import assert from 'node:assert/strict'
import test from 'node:test'
import { deflateRawSync } from 'node:zlib'
import { docxTextFromXml, officeExtOf, sheetTextFromXml, zipEntry } from './src/client/office.js'

/** Build a real zip (local headers + central directory + EOCD) from parts. */
function buildZip(files) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, content] of files) {
    const nameBytes = Buffer.from(name, 'utf8')
    const raw = Buffer.from(content, 'utf8')
    const body = deflateRawSync(raw)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)              // version needed
    local.writeUInt16LE(8, 8)               // deflate
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)            // version made by
    central.writeUInt16LE(20, 6)            // version needed
    central.writeUInt16LE(8, 10)            // deflate
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)       // relative offset of local header
    locals.push(local, nameBytes, body)
    centrals.push(central, nameBytes)
    offset += 30 + nameBytes.length + body.length
  }
  const centralStart = offset
  const centralBytes = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralBytes.length, 12)
  end.writeUInt32LE(centralStart, 16)
  return new Uint8Array(Buffer.concat([...locals, centralBytes, end]))
}

const DOC_XML = '<w:document><w:body><w:p><w:r><w:t>标题</w:t></w:r></w:p>'
  + '<w:p><w:r><w:t>第一</w:t></w:r><w:r><w:t xml:space="preserve"> 段 &amp; 结尾</w:t></w:r></w:p></w:body></w:document>'
const SHEET_XML = '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>名称</t></is></c><c r="B1"><v>12</v></c></row></sheetData></worksheet>'

test('zipEntry inflates a deflated entry out of a real zip layout', async () => {
  const zip = buildZip([
    ['[Content_Types].xml', '<Types/>'],
    ['word/document.xml', DOC_XML],
  ])
  const bytes = await zipEntry(zip, 'word/document.xml')
  assert.equal(new TextDecoder().decode(bytes), DOC_XML)
  assert.equal(await zipEntry(zip, 'missing.xml'), undefined)
  assert.equal(await zipEntry(new Uint8Array([1, 2, 3]), 'a'), undefined)
})

test('docxTextFromXml keeps paragraphs in reading order', () => {
  assert.equal(docxTextFromXml(DOC_XML), '标题\n第一 段 & 结尾')
})

test('sheetTextFromXml emits one tab-separated line per row', () => {
  assert.equal(sheetTextFromXml(SHEET_XML), '名称\t12')
})

test('officeExtOf knows the three previewable office extensions', () => {
  assert.equal(officeExtOf('C:\\work\\稿件.DOCX'), 'docx')
  assert.equal(officeExtOf('a.doc'), 'doc')
  assert.equal(officeExtOf('a.xlsx'), 'xlsx')
  assert.equal(officeExtOf('README'), '')
})
