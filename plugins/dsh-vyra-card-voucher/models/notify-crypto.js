// 订单回调卡券解密：AES-256-ECB + PKCS7，密钥 = appSecret，密文 base64。
// 文档（卡券解密说明）：cards 为 base64 字符串，解密后是 [{cardId,cardNo,cardPwd,status}]
// 由 order/create 的 notifyUrl 回调传过来；解密失败绝不能当成功处理。
import { createDecipheriv, createCipheriv } from 'node:crypto'

/** 按 PKCS7 去填充；非法填充返回 null（不抛，交给上层判定）。 */
function unpad(buf) {
  if (!buf.length) return null
  const pad = buf[buf.length - 1]
  if (pad < 1 || pad > 16 || pad > buf.length) return null
  for (let i = 0; i < pad; i += 1) {
    if (buf[buf.length - 1 - i] !== pad) return null
  }
  return buf.subarray(0, buf.length - pad)
}

/**
 * 解密卡券密文。
 * @param {string} cardsBase64 回调里的 cards 字段（base64）
 * @param {string} appSecret 商户 KEY（32 字节，AES-256）
 * @returns {Array<{cardId:string,cardNo:string,cardPwd:string}>}
 * @throws 密钥/密文/填充非法时抛错
 */
export function decryptCards(cardsBase64, appSecret) {
  if (!cardsBase64) throw new Error('cards 为空')
  if (!appSecret) throw new Error('缺少 appSecret')
  const key = Buffer.from(String(appSecret), 'utf8')
  if (key.length !== 32) throw new Error(`appSecret 需为 32 字节（当前 ${key.length}），无法用 AES-256 解密`)
  const raw = Buffer.from(String(cardsBase64), 'base64')
  if (!raw.length) throw new Error('cards 不是合法 base64')
  const decipher = createDecipheriv('aes-256-ecb', key, null)
  decipher.setAutoPadding(false)
  const out = Buffer.concat([decipher.update(raw), decipher.final()])
  const unpadded = unpad(out)
  if (!unpadded) throw new Error('PKCS7 填充非法，解密失败')
  let json
  try { json = JSON.parse(unpadded.toString('utf8')) } catch { throw new Error('解密后不是合法 JSON') }
  if (!Array.isArray(json)) throw new Error('解密后不是卡券数组')
  return json.map((c) => ({
    cardId: String(c?.cardId ?? ''),
    cardNo: String(c?.cardNo ?? ''),
    cardPwd: String(c?.cardPwd ?? ''),
    cancelRequest: Number(c?.cancelRequest ?? 0),
  }))
}

/** 加密（仅测试/自检用，AES-256-ECB + PKCS7，输出 base64）。 */
export function encryptCards(cards, appSecret) {
  const key = Buffer.from(String(appSecret), 'utf8')
  if (key.length !== 32) throw new Error('appSecret 需为 32 字节')
  const data = Buffer.from(JSON.stringify(cards), 'utf8')
  const padLen = 16 - (data.length % 16 || 16)
  const padBuf = Buffer.alloc(padLen, padLen)
  const c = createCipheriv('aes-256-ecb', key, null)
  c.setAutoPadding(false)
  return Buffer.concat([c.update(Buffer.concat([data, padBuf])), c.final()]).toString('base64')
}
