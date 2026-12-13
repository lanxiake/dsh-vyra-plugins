// 链接策略：把一个网盘路径变成一段可以发给买家的文字。
//
// 两种策略：
//   reuse（默认）—— 同一商品复用一条未过期的分享。weflow.zip 有 260MB，
//                    每单新链接会被买家逐个转存，网盘空间随订单量膨胀。
//   fresh        —— 每单新建一条，适合「每人一条」的场景。
//
// 任何一步失败都抛错，由 dispatch 映射成 blocked + 待人工 + 通知，绝不返回半截文案。
//
// 复用的两条硬约束（2026-12-10）：
//   1. 必须按 (商品, 规格, 网盘) 找，不能只按 (商品, 网盘)：同商品不同规格往往
//      是不同的文件，串了链接就是发错货。
//   2. 剩余有效期必须够久：只剩一天半的分享拿来回用，买家还没下完就失效，
//      而文案写着「有效期 7 天」——链接是真的，承诺是假的。

const DAY = 86400000
// 复用一条分享时，剩余有效期至少要剩这么多天；不够就新建一条。
const MIN_REUSE_DAYS = 2

function fail(code, message) {
  const err = new Error(message ? `${code}:${message}` : code)
  err.code = code
  return err
}

export function createLinkService({ store, netdisk, resolveNetdisk, account = () => '', logger = () => {}, verify = true }) {
  const accountId = () => String(account() || '')

  /**
   * 取这一单要用的网盘实例。
   * 传入 provider 时按它取（夸克/百度各自一套）；没传就用默认的那个。
   * resolveNetdisk 由调用方注入，保证同一份 provider 配置只实例化一次。
   */
  const pick = (provider) => {
    const want = String(provider || '').trim()
    if (!want) return netdisk
    if (typeof resolveNetdisk === 'function') {
      try {
        const got = resolveNetdisk(want)
        if (got) return got
      } catch (err) {
        logger(`resolve netdisk ${want} failed: ${err?.message || err}`)
      }
    }
    // 没有工厂就只接受「和默认一致」的情况，避免拿错网盘去分享。
    if (netdisk?.id === want) return netdisk
    const err = new Error(`unsupported:${want}`)
    err.code = 'unsupported'
    throw err
  }

  async function build(text, share, expireDays) {
    return {
      text: `链接：${share.share_url}\n提取码：${share.passcode || ''}\n有效期 ${expireDays} 天`.replace(
        '提取码：\n', '',
      ),
      share,
    }
  }

  /**
   * 这条链接现在还能发给买家吗。
   *
   * 「复用」只按 (商品, 网盘) 找导致两种事故：
   *   - 商品换了网盘路径，旧分享还指向老文件，复用等于发旧货；
   *   - 两个规格共用一条分享，A 规格的买家收到 B 规格的文件。
   * 所以复用前先核对：来源路径与当前配置一致、剩余有效期够 MIN_REUSE_DAYS。
   * 任何一项不满足就当作「没有可复用的」，去新建一条。
   */
  function reusable(cached, { path, days }) {
    if (!cached) return false
    const sourcePath = String(cached.source_path || '').trim()
    if (sourcePath && sourcePath !== String(path).trim()) {
      logger(`share ${cached.id} 指向的路径已变（${sourcePath} ≠ ${path}），不复用`)
      return false
    }
    const expiredAt = Date.parse(String(cached.expired_at || ''))
    if (Number.isFinite(expiredAt)) {
      const leftDays = (expiredAt - Date.now()) / DAY
      if (leftDays < Math.min(MIN_REUSE_DAYS, days)) {
        logger(`share ${cached.id} 只剩 ${leftDays.toFixed(1)} 天，不够复用，改新建`)
        return false
      }
    }
    return true
  }

  return {
    /**
     * @param {{ itemId: string, specValue?: string, path: string,
     *           strategy?: 'reuse'|'fresh', expireDays?: number, orderNo?: string }} args
     * @returns {Promise<{ text: string, share: object }>}
     */
    async obtain({ itemId, specValue = '', path, strategy = 'reuse', expireDays = 7, orderNo = '', provider = '' }) {
      const days = Number(expireDays) || 7
      const nd = pick(provider)
      if (!String(path || '').trim()) throw fail('path_required')

      if (strategy === 'reuse') {
        const cached = store.lastShare({
          itemId: String(itemId),
          provider: nd.id || 'quark',
          // 规格一起传：不同规格可能是不同文件，不能共用一个链接。
          specValue: String(specValue || ''),
          minRemainingDays: MIN_REUSE_DAYS,
          // 只复用**验过**的链接：台账里 verified=0 的行（校验失败，或当年还没接
          // 校验闸门时写入的）从没被证明可用，拿它复用等于把没验过的链接发出去。
          // 关掉校验（verify=false，测试或紧急配置）时不做这个限制。
          verifiedOnly: verify,
        })
        if (reusable(cached, { path, days })) {
          logger(`reuse share ${cached.share_url} for ${itemId} (${nd.id}, spec=${specValue || '-'})`)
          return build('', {
            share_url: cached.share_url,
            passcode: cached.passcode,
            url_type: cached.url_type,
          }, days)
        }
      }

      const target = await nd.resolve(String(path).replace(/\\/g, '/'))
      const share = await nd.share({
        fid: target.fid,
        path: target.path,
        title: String(itemId || 'Xianyu'),
        expireDays: days,
      })

      if (verify) {
        const check = await nd.verify({ shareUrl: share.share_url, passcode: share.passcode })
        if (!check?.ok) {
          throw fail('verify_failed', check?.error || `status_${check?.status ?? 0}`)
        }
      }

      store.addShare({
        accountId: accountId(),
        provider: nd.id || 'quark',
        itemId: String(itemId || ''),
        specValue: String(specValue || ''),
        sourcePath: String(path),
        fid: target.fid,
        shareUrl: share.share_url,
        passcode: share.passcode,
        urlType: share.url_type ?? 2,
        expiredAt: new Date(Date.now() + days * DAY).toISOString(),
        strategy,
        orderNo: String(orderNo || ''),
        verified: verify ? 1 : 0,
      })

      return build('', share, days)
    },
  }
}
