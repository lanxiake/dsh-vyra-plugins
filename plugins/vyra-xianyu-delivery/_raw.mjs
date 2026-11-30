import { createIm } from './lib/im.js'
import { defaultPrefix } from './lib/cli.js'
const im = createIm({ prefix: defaultPrefix(), logger: () => {} })
try {
  const d = await im.chats(60)
  const s = d.sessions || []
  console.log('got', s.length)
  const two = s.filter((x) => String(x.peer_nick || '').includes('快给')).slice(0, 2)
  for (const x of two) console.log('RAW:', JSON.stringify(x).slice(0, 600))
} catch (e) { console.log('ERR', String(e.message).slice(0, 200)) } finally { im.dispose?.() }
