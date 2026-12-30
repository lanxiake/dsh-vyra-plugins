// 每次故障只尝试一次无头续期。之后仍复查共享登录态，识别其他插件的新扫码。
export function createAuthRecovery({ current, suspended, check, renew, reconnect }) {
  let attemptedFor = null
  let running = false
  const blocked = () => suspended() || current().state === 'logged_out'
  return async function recover() {
    if (running || blocked() || current().loading) return
    // 手动扫码也会结束上次故障，不应占用新会话的续期机会。
    if (current().valid) attemptedFor = null
    running = true
    try {
      let auth = await check()
      if (blocked()) return
      if (auth.state === 'expired' && attemptedFor !== auth.unb) {
        attemptedFor = auth.unb
        await renew()
        if (blocked()) return
        auth = await check()
      }
      if (auth.valid && !blocked()) {
        attemptedFor = null
        await reconnect()
      }
    } finally {
      running = false
    }
  }
}
