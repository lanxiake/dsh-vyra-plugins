// 链接策略：把一个网盘路径变成一段可以发给买家的文字。
//
// 两种策略：
//   reuse（默认）—— 同一商品复用一条未过期的分享。weflow.zip 有 260MB，
//                    每单新链接会被买家逐个转存，网盘空间随订单量膨胀。
//   fresh        —— 每单新建一条，适合「每人一条」的场景。
//
// 任何一步失败都抛错，由 dispatch 映射成 blocked + 待人工 + 通知，绝不返回半截文案。

const DAY = 86400000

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
        const cached = store.lastShare({ itemId: String(itemId), provider: nd.id || 'quark' })
        if (cached) {
          logger(`reuse share ${cached.share_url} for ${itemId} (${nd.id})`)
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
