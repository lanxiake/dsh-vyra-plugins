// 文件管理草稿 v3：按用户模板的文案 + 新封面 + 9 张图
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { createStore } from '../lib/db.js'

const ACC = '2221917494599'
const PROD = 'C:/myself/projects/my/open-source/dsh-vyra-plugins/.tmp-pkg/fm/product'
const DRAFT_ID = 4

// 标题选 B：DeepSeek Harness 全称（实测 1947 条供给、想要 1790，全是 DSH 相关商品）
// + DSH 缩写（<100 条供给，虽然混香水，但覆盖搜缩写的人）。27 字，留 3 字余量。
const TITLE = 'DeepSeek Harness文件管理|DSH插件'

const DESC = `【文件管理 · DSH 工作区文件一站式管理】

跑完 AI 一堆文件散落各处，找张图要翻半天？
装上它，整个工作区摊在右侧栏，看图、找文件、改名字，一步到位。

■ 为什么需要他
· 节省时间：缩略图直接显示内容，不用一个个点开
· 减少切换：改名/复制/移动/删除都在插件里做，不用开关联软件
· 提升效率：8 大类自动分组 + 实时搜索，5000 个文件也能秒定位
· 专注当前：点「只看本会话文件」，瞬间过滤掉历史遗留

■ 核心能力
· 右侧栏常驻，边聊天边看文件
· 图片 / 视频 / 音频 / 文档 / 压缩包 / HTML / 代码 / 其他，8 类自动分组
· 智能缩略图：图片、视频、PDF、HTML 都出预览
· 大图轮播：左右翻看，支持缩放
· 时间线视图：按轮次查看 AI 每次生成了什么
· 文件树 / 列表 / 网格三种视图切换
· 完整文件操作：预览、引用到对话、移动、复制、改名、删除
· 一键「引用到输入框」，文件直接丢给 AI

■ 为什么选我们
· 自研插件，不是搬运别人的
· 支持定制开发 —— 有特殊需求直接聊，可以按你的场景改
· 库存充足，拍下秒发，不用等

■ 关于 1.99
· 插件本身不值钱
· 1.99 是我们交个朋友的开始，也是我们的第一次联系
· 用着有问题、有想改的地方，随时找我聊

■ 交付
· 拍下自动发网盘链接，里面是安装教程 + 使用教程，跟着做就能上手
· 不额外收费，代码透明可改，禁止商用转卖

■ 注意
· 这是 DSH 插件，需要 DeepSeek Harness 客户端，没有 DSH 无法独立运行
· 支持最新的 DSH 客户端
· 虚拟商品，发出后不退不换，拍前确认环境
· 需要直接拍，拿不准先私聊`

const IMAGES = [
  '00-封面.png',
  '01-图片网格.png',
  '02-视频网格.png',
  '03-音频网格.png',
  '04-文档网格.png',
  '05-时间线.png',
  '06-轮播预览.png',
  '07-文件树.png',
  '08-列表视图.png',
].map((n) => path.join(PROD, n))

const missing = IMAGES.filter((p) => !fs.existsSync(p))
if (missing.length) {
  console.error('图片缺失:', missing)
  process.exit(1)
}

const store = createStore(path.join(os.homedir(), '.dsh', 'xianyu-delivery', 'data.sqlite'))
store.saveDraft({
  id: DRAFT_ID,
  title: TITLE,
  desc: DESC,
  images: IMAGES,
  price: '1.99',
  original_price: '9.90',
  delivery: '无需邮寄',
  post_price: '0',
  quantity: 1000,
  card_source_path: '开源项目资源/产品/闲鱼/文件管理-安装教程.zip',
})

const row = store.db.prepare('SELECT * FROM item_drafts WHERE id = ?').get(DRAFT_ID)
console.log('标题  :', row.title, `(${row.title.length} 字)`)
console.log('售价  : ¥' + row.price, '| 原价: ¥' + row.original_price, '| 库存:', row.quantity)
console.log('描述  :', row.desc.length, '字')
console.log('图片  :', JSON.parse(row.images).length, '张')
console.log('网盘  :', row.card_source_path)
store.db.close()
