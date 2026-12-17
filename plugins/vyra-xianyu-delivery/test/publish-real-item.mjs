// 发布「闲鱼自动发货|自动回复|AI客服|DSH插件」。
// 走插件自己的 cli.publishItem，和面板点「发布」完全同一条链路。
import { createCli } from '../lib/cli.js'

const cli = createCli({ command: 'uv', prefix: ['run', '--with', 'goofish-cli', '--with', 'portalocker', 'python', 'vendor/worker.py'] })

const DIR = 'C:/Users/75791/Pictures/闲鱼客服'
const IMAGES = ['01-聊天', '02-订单', '03-卡券', '04-商品', '05-客服', '06-网盘', '07-通知']
  .map((n) => `${DIR}/${n}.png`)

const TITLE = '闲鱼自动发货|自动回复|AI客服|DSH插件'

const DESC = `【闲鱼客服 · 自动回复】
还在因为回复慢、没空看私信丢订单？多个闲鱼账号切来切去、消息看不完、订单对不上——这款软件帮你把客服、消息、商品、订单统一管起来。拍下当天发链接，自己下载。

■ 解决这些麻烦
· 回复慢：闲鱼客服自动回复，收到私信自动接待，24小时在线，不用一直守着手机
· 账号多：多账号统一管理，支持多个闲鱼账号集中登录和切换，客服账号、全部账号可快速筛选
· 消息乱：多个账号的消息集中查看，不用来回翻手机切账号
· 订单散：商品和订单在一个界面管理，日常运营效率更高
· IM通知：可以通过飞书、微信、QQ等，将异常信息和审批信息推送到你的手机上
· AI乱回复：支持人工介入，打断AI回复，设定模糊问题人工审核

【闲鱼客服 · 自动发货】
· 全平台通用，运行在DSH客户端
· 无卡卡密，下单自动发送网盘链接
· 支持百度、夸克网盘自动生成分享链接发货

【闲鱼客服 · 其他特性】
· 懒人福利：所有功能均可以让AI自动操作，内置闲鱼客服插件技能
· 隐私保护：所有数据和服务都运行在你本地，数据不出户
· 不会配置：下载插件安装即可使用，无需复杂配置

■ 交付说明
· 付款后发网盘链接，当天到手
· 给的是软件程序加基础教程，自己下载自己装
· 不需要额外开会员，没有其他收费，代码透明可以修改，禁止商用

■ 注意
· 注意这是DSH插件，没有DSH无法独立运行，支持最新的DSH客户端
· 虚拟内容，发出后不退不换，拍前想清楚
· 需要请直接拍！拿不准的先私聊。`

const r = await cli.publishItem({
  title: TITLE,
  desc: DESC,
  images: IMAGES,
  price: 1.99,
  delivery: '无需邮寄',
  postPrice: 0,
})

console.log('标题:', TITLE, `(${TITLE.length} 字)`)
console.log('描述:', DESC.length, '字')
console.log('图片:', IMAGES.length, '张')
console.log('价格: 1.99 元')
console.log('----- 发布结果 -----')
console.log(JSON.stringify(r, null, 1))
