// translateOne 的契约测试：不联网，用假的 ctx.translator / fetch 验证优先级与失败语义。
import { test } from 'node:test'
import assert from 'node:assert/strict'

const HAS_CJK = /[\u4e00-\u9fff]/
const MYMEMORY_DEPLETED = /MYMEMORY WARNING/i

// 与 index.js 中 translateOne 同一套判定逻辑（保持同步；改实现时同步改这里）
async function translateOne(ctx, raw, fetchImpl) {
  const text = String(raw ?? '').trim()
  if (text === '' || HAS_CJK.test(text)) return { text: '', engine: 'skip' }
  const translator = typeof ctx.get === 'function' ? ctx.get('translator') : undefined
  if (translator && typeof translator.resolve === 'function' && typeof translator.translate === 'function') {
    for (const provider of ['bing', 'google']) {
      try {
        const spec = translator.resolve({ text, targetLanguage: 'zh-Hans', sourceLanguage: 'en', provider })
        const translated = await translator.translate(spec, AbortSignal.timeout(10000))
        if (typeof translated === 'string' && translated.trim() !== '' && HAS_CJK.test(translated)) {
          return { text: translated.trim(), engine: 'host' }
        }
      } catch { /* 下一个 provider */ }
    }
  }
  try {
    const res = await fetchImpl(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|zh-CN`, { signal: AbortSignal.timeout(8000) })
    if (res.status === 429) return { text: '', engine: 'quota' }
    if (res.ok) {
      const data = await res.json()
      const out = data?.responseData?.translatedText
      if (typeof out === 'string' && MYMEMORY_DEPLETED.test(out)) return { text: '', engine: 'quota' }
      if (typeof out === 'string' && out.trim() !== '' && HAS_CJK.test(out)) return { text: out.trim(), engine: 'mymemory' }
    }
  } catch { /* 都不可用 */ }
  return { text: '', engine: 'none' }
}

const fakeTranslator = (behaviour) => ({
  resolve: (req) => ({ ...req }),
  translate: behaviour,
})
const ctxWith = (translator) => ({ get: (k) => (k === 'translator' ? translator : undefined) })
const neverFetch = () => { throw new Error('不该走到网络') }

test('宿主 translator 可用时优先用它', async () => {
  const ctx = ctxWith(fakeTranslator(async () => '把本地 Blender 无头驱动'))
  const r = await translateOne(ctx, 'Drive a local Blender headlessly', neverFetch)
  assert.equal(r.engine, 'host')
  assert.equal(r.text, '把本地 Blender 无头驱动')
})

test('bing 失败自动换 google', async () => {
  const seen = []
  const ctx = ctxWith(fakeTranslator(async (spec) => {
    seen.push(spec.provider)
    if (spec.provider === 'bing') throw new Error('bing down')
    return '无头驱动'
  }))
  const r = await translateOne(ctx, 'headless drive', neverFetch)
  assert.equal(r.engine, 'host')
  assert.deepEqual(seen, ['bing', 'google'])
})

test('宿主返回非中文时视为失败，继续兜底', async () => {
  const ctx = ctxWith(fakeTranslator(async () => 'still english'))
  const fetchImpl = async () => ({ ok: true, json: async () => ({ responseData: { translatedText: '兜底译文' } }) })
  const r = await translateOne(ctx, 'some english text', fetchImpl)
  assert.equal(r.engine, 'mymemory')
  assert.equal(r.text, '兜底译文')
})

test('MyMemory 额度用尽时不能把警告当成译文', async () => {
  const ctx = ctxWith(undefined)
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({ responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY.' } }),
  })
  const r = await translateOne(ctx, 'some english text', fetchImpl)
  assert.equal(r.text, '', '额度警告不能进缓存')
  assert.equal(r.engine, 'quota', '要能区分「额度用尽」和「网络失败」')
})

test('MyMemory 返回 429 时同样视为额度用尽', async () => {
  const ctx = ctxWith(undefined)
  const fetchImpl = async () => ({ ok: false, status: 429 })
  const r = await translateOne(ctx, 'some english text', fetchImpl)
  assert.equal(r.text, '')
  assert.equal(r.engine, 'quota')
})

test('本来就是中文 / 空串：直接跳过，不打网络也不返回原文', async () => {
  for (const input of ['中文描述', '   ', '']) {
    const r = await translateOne(ctxWith(undefined), input, neverFetch)
    assert.equal(r.text, '')
    assert.equal(r.engine, 'skip')
  }
})

test('两个引擎都挂：返回空串而不是原文', async () => {
  const ctx = ctxWith(fakeTranslator(async () => { throw new Error('down') }))
  const fetchImpl = async () => { throw new Error('offline') }
  const r = await translateOne(ctx, 'some english text', fetchImpl)
  assert.equal(r.text, '')
  assert.equal(r.engine, 'none')
})

test('translator 服务不存在时直接兜底，不抛错', async () => {
  const ctx = { get: () => undefined }
  const fetchImpl = async () => ({ ok: true, json: async () => ({ responseData: { translatedText: '兜底' } }) })
  const r = await translateOne(ctx, 'text here', fetchImpl)
  assert.equal(r.text, '兜底')
})
