// 把「闲鱼猎手」的商品文案 + 图片写进闲鱼客服的发布草稿（不发布）。
import os from 'node:os'
import path from 'node:path'
import { createStore } from '../lib/db.js'

const ACC = '2221917494599'
const IMG_DIR = 'C:/myself/projects/my/open-source/dsh-vyra-plugins/.tmp-pkg/猎手/产品图'

const TITLE = '闲鱼选品|AI拆词搜索|竞品分析|数据洞察'

const DESC = `【闲鱼猎手 · 选品不再瞎猜】
选品最怕三件事：不知道搜什么词、搜出来一堆不相关的、看到数据不知道能不能做。这款插件把这三步都交给 AI。

■ 解决这些麻烦
· 不知道搜什么词：输入一句需求（比如「能自动回复买家的工具」），AI 拆成多个搜索词，还会先验证每个词在闲鱼上真的有货，没货的词不建
· 搜索结果很脏：搜「闲鱼客服」会混进微博会员、快递券。AI 逐条判断是不是同类商品，剔除的还能看理由
· 数据看不懂：供给多少算多？价格定多少合适？直接给指标 + 洞察 + 上架方案
· 不知道标题怎么写：从真实高想要商品里学，照着写自己的标题和介绍
· 每天要盯：设好研究对象后每天自动采集，看趋势变化

【闲鱼猎手 · 核心功能】
· AI 拆词：一句话需求 → 多个搜索词，先验货再建对象
· AI 相关性筛选：模型逐条判断同类与否，带理由，可切「被剔除」逐个看
· 多关键词对比：3 个词横向比供给、价格、机会分，一眼看出哪个更值得做
· 机会洞察：供给量、价格分位、需求密度，拆开告诉你哪个指标拖后腿
· 上架方案：标题、定价、正文、素材清单，照着发就行
· 研究对象：盯关键词 / 盯指定商品 / 盯某个卖家的全部在售
· 深度研究：后台跑完整流程，报告落盘成 markdown，关掉窗口也不丢

【闲鱼猎手 · 其他特性】
· 只做研究，不会自动发布 —— 上架还是你自己决定
· 数据全在本地：%USERPROFILE%\\.dsh\\xianyu-hunter\\
· 快照只读：界面删掉的样本不会真删，重新采集也不会冲掉你的手动修改
· 内置 AI 技能，可以让 AI 帮你操作整个流程

■ 交付说明
· 付款后发网盘链接，当天到手
· 给的是插件程序 + 图文安装教程，自己下载自己装
· 不需要额外开会员，没有其他收费，代码透明可以修改，禁止商用

■ 注意
· 这是 DSH 插件，没有 DeepSeek Harness 客户端无法独立运行
· 采集需要本机具备：uv、goofish-cli 登录态（需自己扫码登录闲鱼一次）、Edge 浏览器
· 没有登录态，一次搜索都跑不了 —— 面板会显示正常，但采集会失败
· 虚拟内容，发出后不退不换，拍前想清楚
· 需要请直接拍！拿不准的先私聊。`

const IMAGES = [
  '00-封面.png',
  '01-调研.png',
  '02-对比.png',
  '03-洞察.png',
  '04-出方案.png',
].map((n) => path.join(IMG_DIR, n))

const store = createStore(path.join(os.homedir(), '.dsh', 'xianyu-delivery', 'data.sqlite'))

const id = store.saveDraft({
  accountId: ACC,
  title: TITLE,
  desc: DESC,
  images: IMAGES,
  price: '1.99',
  originalPrice: '9.90',
  delivery: '无需邮寄',
  postPrice: '0',
})

console.log('草稿 id =', id)
console.log('标题:', TITLE, `(${TITLE.length} 字)`)
console.log('描述:', DESC.length, '字')
console.log('图片:', IMAGES.length, '张')

// 复核
const d = store.getDraft ? store.getDraft(id) : null
if (d) {
  console.log('\n=== 复核 ===')
  console.log('title:', d.title)
  console.log('price:', d.price, '| original:', d.original_price)
  console.log('images:', JSON.parse(d.images || '[]').length)
  console.log('status:', d.status)
  console.log('desc 前 30 字:', String(d.desc).slice(0, 30))
}
store.db.close()
