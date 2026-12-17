// 文件管理插件 → 闲鱼客服商品草稿
import os from 'node:os'
import path from 'node:path'
import { createStore } from '../lib/db.js'

const ACC = '2221917494599'
const ROOT = 'C:/myself/projects/my/open-source/dsh-vyra-plugins/.tmp-pkg/fm'
const PROD = path.join(ROOT, 'product')

const TITLE = 'DSH文件管理|右侧栏预览|分类筛选|拖拽引用'

const DESC = `【文件管理 · 工作区文件一眼看全】
DSH 里跑出来的图片、视频、文档、代码，散在一堆文件夹里，想找一张图要翻半天。这个插件把整个工作区变成一个能看能操作的资源库。

■ 解决这些麻烦
· 找文件靠翻目录：右侧栏直接列出全部文件，缩略图就是内容本身
· 不知道有多少东西：顶部实时统计文件数、文件夹数、占用空间
· 想看图片得一个个点开：网格里直接预览，还能放大看原图
· 文件太杂分不清：按图片 / 视频 / 音频 / 文档 / 压缩包 / HTML / 代码 / 其他自动分组
· 要改个名字得开关联软件：右键就地改名、复制、移动、删除
· 想把文件丢给 AI：点「引用到输入框」，路径直接进对话

【文件管理 · 核心功能】
· 右侧栏常驻：不占主界面，边聊天边看文件
· 智能缩略图：图片、视频、PDF、HTML 都出预览图，一眼认出来
· 7 种类型筛选：图片 / 视频 / 音频 / 文档 / 压缩包 / HTML / 代码 / 其他，各自带数量
· 实时搜索：按文件名、路径、类型搜，输入即过滤
· 缩略图缩放：滑块调节大小，找细节还是看整体随你
· 只看本会话文件：一秒钟过滤掉历史遗留，只看这次跑出来的
· 完整预览器：图片翻页（第 N / 总数）、缩放、下载、在标签页打开
· 就地操作：预览 / 播放、引用到输入框、移到文件夹、复制到、复制文件、复制文件地址、重命名、在资源管理器中打开、用系统应用打开、删除
· PDF 与 HTML 沙箱预览：不用下到本地再打开

【文件管理 · 其他特性】
· 纯本地操作，不联网、不上传
· 支持系统剪贴板复制文件，可以直接粘到其他软件
· 与 DSH 的 @ 引用打通，文件能直接带到对话里

■ 交付说明
· 付款后发网盘链接，当天到手
· 给的是图文安装教程，插件在 DSH 插件市场搜一下就能装，不需要下载安装包
· 不需要额外开会员，没有其他收费，代码透明可以修改，禁止商用

■ 注意
· 这是 DSH 插件，没有 DeepSeek Harness 客户端无法独立运行
· 需要先在 DSH 里装好「插件市场」，再在市场里搜索安装本插件（教程有详细步骤）
· 商店里搜「文件管理」或「File Manager」都能找到
· 虚拟内容，发出后不退不换，拍前想清楚
· 需要请直接拍！拿不准的先私聊。`

const IMAGES = [
  '00-封面.png',
  '01-分类筛选.png',
  '02-文件网格.png',
  '03-预览.png',
  '04-文件操作.png',
].map((n) => path.join(PROD, n))

const store = createStore(path.join(os.homedir(), '.dsh', 'xianyu-delivery', 'data.sqlite'))

const r = store.saveDraft({
  accountId: ACC,
  title: TITLE,
  desc: DESC,
  images: IMAGES,
  price: '1.99',
  original_price: '9.90',
  delivery: '无需邮寄',
  post_price: '0',
  card_source_path: '开源项目资源/产品/闲鱼/文件管理-安装教程.zip',
})

console.log('草稿:', JSON.stringify(r))
console.log('标题:', TITLE, `(${TITLE.length} 字)`)
console.log('描述:', DESC.length, '字')

const row = store.db.prepare('SELECT * FROM item_drafts WHERE id = ?').get(r.id)
const fs = await import('node:fs')
console.log('\n=== 复核 ===')
console.log('标题  :', row.title)
console.log('售价  : ¥' + row.price, '| 原价: ¥' + (row.original_price || '未设'))
console.log('网盘  :', row.card_source_path)
console.log('描述  :', row.desc.length, '字')
const imgs = JSON.parse(row.images)
console.log('图片  :', imgs.length, '张')
imgs.forEach((p, i) => console.log('  [' + (i + 1) + ']', path.basename(p), fs.existsSync(p) ? '✓' : '✗'))
store.db.close()
