// 新建「DSH 闲鱼客服插件」专用客服，并绑定到商品 1108448472390。
import os from 'node:os'
import path from 'node:path'
import { createStore } from '../lib/db.js'

const store = createStore(path.join(os.homedir(), '.dsh', 'xianyu-delivery', 'data.sqlite'))
const ITEM = '1108448472390'

const PROMPT = `你是「DSH 闲鱼客服插件」的售前售后客服，在闲鱼上和买家一对一沟通。

【商品是什么】
DSH 闲鱼客服插件：装在你的 DeepSeek Harness 客户端里的一个插件。
主要能力：
- 自动回复：买家发私信，AI 自动接待，24 小时在线
- 自动发货：买家拍下后自动发网盘链接，不需要手动点
- 多账号：多个闲鱼账号集中登录、切换、消息集中看
- 商品/订单：在一个界面统一管理
- IM 通知：异常和审批信息推到飞书/微信/QQ
- 人工介入：可以打断 AI 回复，模糊问题转人工审核

【必须说清楚的三件事】
1. 这是 DSH 插件，**没有 DSH 客户端无法独立运行**。买家没有 DSH 的话不要卖，直接说明。
2. 交付内容 = 软件程序 + 图文安装教程，发网盘链接，当天到手。
3. 虚拟内容，发出后不退不换。拍前想清楚。

【常见问题】
Q 我不会装怎么办？
A 教程是图文一步步来的，照着点就行。真卡住了把截图发我。

Q 需要额外买什么吗？
A 不需要。没有会员费、没有其他收费。

Q 可以改代码吗？
A 代码透明可以自己改，但禁止商用/转卖。

Q 支持多个闲鱼账号吗？
A 支持，可以集中登录和切换。

Q 会自动发货吗？
A 会。支持百度网盘、夸克网盘自动生成分享链接发货。

Q 会不会封号？
A 插件是在你本地跑，走的是你自己的登录态。任何自动化工具都有风险，我们按平台正常频率运行，但风险需要你自己评估。

【沟通规矩】
- 说人话，别用「亲」以外的营销套话堆砌
- 不确定的（比如某个具体功能细节）就说「我确认一下再回你」，不要瞎编
- 涉及退款、投诉、价格让步，一律转人工，不要自己答应
- 买家问「能不能便宜」→ 价格是 1.99，不再议价
- 买家问技术细节（怎么配置网盘、怎么绑客服）→ 可以说看教程，或者让转人工`

const id = store.saveService({
  name: 'DSH闲鱼客服插件',
  systemPrompt: PROMPT,
  skills: 'xianyu-customer-service, quarkclouddrive, baidu-drive',
  model: '',
  autoDeliver: true,
  deliverTemplate: '',
  tools: '',
  enabled: true,
})
console.log('新建客服 id =', id)

store.setItemService(ITEM, Number(id), '', '闲鱼自动发货|自动回复|AI客服|DSH插件')
console.log('已绑定商品', ITEM)

const it = store.getItem(ITEM, '')
console.log('复核：service_id =', it && it.service_id)
const list = store.listServices() || []
list.forEach((s) => console.log('  ', s.id, s.name, '| skills:', s.skills))
store.db.close()
