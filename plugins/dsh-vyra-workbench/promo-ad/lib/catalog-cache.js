/**
 * vyra-cardshop-ad · 商品目录共享缓存（仅 Node 侧，CLI 用）
 *
 * 插件按 git 提交分发，每个插件各带一份 28 个分片会让仓库里多出几百个重复文件。
 * 所以分片只在本包 `data/catalog/` 留一份真源，其余插件运行时共用：
 *
 *   ~/.dsh/vyra-cardshop-ad/catalog/manifest.json
 *   ~/.dsh/vyra-cardshop-ad/catalog/shards/NN.json.gz
 *
 * 取目录的顺序：
 *  1. 包内自带的目录（本包 / 开发仓库）——直接用，并顺手刷新共享缓存
 *  2. 共享缓存未过期（默认 7 天）——直接用
 *  3. 从 GitHub 下载（先国内镜像，再直连），原子替换缓存
 *  4. 下载失败但有旧缓存——继续用旧的
 *
 * 浏览器内联包只打包 PURE_FILES，这个文件不会进浏览器。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const RAW_BASE = 'https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/plugins/vyra-cardshop-ad/data/catalog'

/** 下载源：国内镜像优先（与插件市场索引一致），再直连；可用 VYRA_AD_CATALOG_URL 覆盖 */
export const CATALOG_SOURCES = [
  `https://ghproxy.net/${RAW_BASE}`,
  RAW_BASE,
]

export const CATALOG_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 15000

/** manifest 里的分片路径只允许相对路径，防止被远端数据写到缓存目录之外 */
const SAFE_SHARD = /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)*$/

/**
 * 解析 DSH 数据目录：优先 DSH_HOME，否则 ~/.dsh（与 ad-skill.js 一致）。
 * @returns {string}
 */
export function resolveDshHome() {
  const fromEnv = process.env.DSH_HOME
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  return join(homedir(), '.dsh')
}

/**
 * 共享目录缓存所在文件夹。
 * @returns {string}
 */
export function sharedCatalogDir() {
  return join(resolveDshHome(), 'vyra-cardshop-ad', 'catalog')
}

/**
 * 读取并校验一个目录下的 manifest.json；不存在或不合法返回 null。
 * @param {string} dir
 * @returns {object | null}
 */
export function readCatalogManifest(dir) {
  try {
    return validManifest(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')))
  } catch {
    return null
  }
}

/**
 * 校验 manifest 形状并返回它；分片路径不安全时整份作废。
 * @param {unknown} manifest
 * @returns {object | null}
 */
function validManifest(manifest) {
  if (!manifest || manifest.v !== 2 || !Array.isArray(manifest.cats)) return null
  for (const cat of manifest.cats) {
    if (cat?.f !== undefined && !isSafeShard(cat.f)) return null
  }
  return manifest
}

/** @param {unknown} file */
function isSafeShard(file) {
  return typeof file === 'string' && SAFE_SHARD.test(file) && !file.split('/').includes('..')
}

/** manifest 里列出的全部分片文件（去重） */
function shardFiles(manifest) {
  return [...new Set(manifest.cats.map((cat) => cat?.f).filter(isSafeShard))]
}

/** 目录里的 manifest 与分片是否齐全 */
function isComplete(dir, manifest) {
  return shardFiles(manifest).every((file) => existsSync(join(dir, file)))
}

/**
 * 把一份完整目录写进临时文件夹，再整体替换目标目录，避免留下半套分片。
 * @param {string} target
 * @param {string} manifestText
 * @param {Map<string, Buffer>} shards
 */
function writeCatalogAtomically(target, manifestText, shards) {
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`
  try {
    for (const [file, bytes] of shards) {
      mkdirSync(dirname(join(tmp, file)), { recursive: true })
      writeFileSync(join(tmp, file), bytes)
    }
    mkdirSync(tmp, { recursive: true })
    writeFileSync(join(tmp, 'manifest.json'), manifestText)
    mkdirSync(dirname(target), { recursive: true })
    rmSync(target, { recursive: true, force: true })
    renameSync(tmp, target)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

/**
 * 用包内自带的目录刷新共享缓存：缓存缺失、不完整或比包内旧时才写。
 * @param {string} bundledDir
 * @param {object} bundled  已校验的包内 manifest
 * @param {string} cacheDir
 */
function seedCacheFromBundled(bundledDir, bundled, cacheDir) {
  const cached = readCatalogManifest(cacheDir)
  const bundledText = readFileSync(join(bundledDir, 'manifest.json'), 'utf8')
  if (cached !== null && isComplete(cacheDir, cached)) {
    const cachedText = readFileSync(join(cacheDir, 'manifest.json'), 'utf8')
    if (cachedText === bundledText) return
    if (String(cached.updatedAt ?? '') > String(bundled.updatedAt ?? '')) return
  }
  const shards = new Map(shardFiles(bundled).map((file) => [file, readFileSync(join(bundledDir, file))]))
  writeCatalogAtomically(cacheDir, bundledText, shards)
}

/**
 * 带超时地取一个 URL 的字节。
 * @param {Function} fetchImpl
 * @param {string} url
 * @returns {Promise<Buffer>}
 */
async function fetchBytes(fetchImpl, url) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  if (!res || !res.ok) throw new Error(`HTTP ${res?.status ?? '?'} ${url}`)
  return Buffer.from(await res.arrayBuffer())
}

/**
 * 从一个下载源取完整目录（manifest + 全部分片），并写入缓存。
 * @param {Function} fetchImpl
 * @param {string} base
 * @param {string} cacheDir
 */
async function downloadCatalog(fetchImpl, base, cacheDir) {
  const root = base.replace(/\/+$/, '')
  const manifestBytes = await fetchBytes(fetchImpl, `${root}/manifest.json`)
  const manifest = validManifest(JSON.parse(manifestBytes.toString('utf8')))
  if (manifest === null) throw new Error(`manifest 不合法：${root}`)
  const shards = new Map()
  for (const file of shardFiles(manifest)) {
    const bytes = await fetchBytes(fetchImpl, `${root}/${file}`)
    // gzip 魔数 1f 8b：镜像返回 HTML 错误页时在这里就拦下来
    if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) throw new Error(`分片不是 gzip：${file}`)
    shards.set(file, bytes)
  }
  writeCatalogAtomically(cacheDir, manifestBytes.toString('utf8'), shards)
}

/**
 * 拿到一个可用的商品目录文件夹。
 *
 * @param {object} [opts]
 * @param {string[]} [opts.bundledDirs]  包内候选目录（按顺序，取第一个完整的）
 * @param {string} [opts.cacheDir]       共享缓存目录（默认 ~/.dsh/vyra-cardshop-ad/catalog）
 * @param {string[]} [opts.sources]      下载源（默认 VYRA_AD_CATALOG_URL 或 CATALOG_SOURCES）
 * @param {number} [opts.maxAgeMs]       缓存有效期
 * @param {Function} [opts.fetchImpl]
 * @param {number} [opts.now]
 * @returns {Promise<{ dir: string | null, source: 'bundled' | 'cache' | 'download' | 'stale-cache' | 'none', error?: string }>}
 */
export async function ensureCatalog(opts = {}) {
  const {
    bundledDirs = [],
    cacheDir = sharedCatalogDir(),
    sources = process.env.VYRA_AD_CATALOG_URL ? [process.env.VYRA_AD_CATALOG_URL] : CATALOG_SOURCES,
    maxAgeMs = CATALOG_MAX_AGE_MS,
    fetchImpl = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined,
    now = Date.now(),
  } = opts

  for (const dir of bundledDirs) {
    const bundled = readCatalogManifest(dir)
    if (bundled === null || !isComplete(dir, bundled)) continue
    try { seedCacheFromBundled(dir, bundled, cacheDir) } catch { /* 缓存写不了不影响直接读包内目录 */ }
    return { dir, source: 'bundled' }
  }

  const cached = readCatalogManifest(cacheDir)
  const cacheUsable = cached !== null && isComplete(cacheDir, cached)
  if (cacheUsable) {
    const age = now - statSync(join(cacheDir, 'manifest.json')).mtimeMs
    if (age >= 0 && age < maxAgeMs) return { dir: cacheDir, source: 'cache' }
  }

  const errors = []
  if (typeof fetchImpl === 'function') {
    for (const base of sources) {
      try {
        await downloadCatalog(fetchImpl, base, cacheDir)
        return { dir: cacheDir, source: 'download' }
      } catch (error) {
        errors.push(String(error?.message ?? error))
      }
    }
  } else {
    errors.push('当前环境没有 fetch')
  }

  if (cacheUsable) {
    // 下载失败时刷新 mtime，避免离线时每次调用都卡在超时上
    try { utimesSync(join(cacheDir, 'manifest.json'), new Date(now), new Date(now)) } catch { /* ignore */ }
    return { dir: cacheDir, source: 'stale-cache', error: errors.join('；') }
  }
  return { dir: null, source: 'none', error: errors.join('；') }
}
