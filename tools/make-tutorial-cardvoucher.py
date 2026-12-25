# 卡券管理插件 安装与使用教程 docx
import os
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn

ROOT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\cardvoucher"
SHOTS = os.path.join(ROOT, "shots")
PROD = os.path.join(ROOT, "产品图")
MKT = r"C:\Users\75791\Pictures\DSH插件市场安装"
OUT = os.path.join(ROOT, "卡券管理-安装教程.docx")

BLUE = RGBColor(0x25, 0x63, 0xEB)
GREY = RGBColor(0x80, 0x80, 0x80)
ORANGE = RGBColor(0xE6, 0x50, 0x0A)

doc = Document()
st = doc.styles["Normal"]
st.font.name = "微软雅黑"
st.font.size = Pt(10.5)
try:
    st.element.rPr.rFonts.set(qn("w:eastAsia"), "微软雅黑")
except Exception:
    pass


def h1(t):
    p = doc.add_heading(t, level=1)
    for r in p.runs:
        r.font.name = "微软雅黑"
        r.font.color.rgb = BLUE


def h2(t):
    p = doc.add_heading(t, level=2)
    for r in p.runs:
        r.font.name = "微软雅黑"


def para(t, bold=False, color=None):
    p = doc.add_paragraph()
    r = p.add_run(t)
    r.bold = bold
    r.font.name = "微软雅黑"
    if color:
        r.font.color.rgb = color


def bullet(t):
    p = doc.add_paragraph(t, style="List Bullet")
    for r in p.runs:
        r.font.name = "微软雅黑"


def code(t):
    p = doc.add_paragraph()
    p.paragraph_format.left_indent = Pt(14)
    r = p.add_run(t)
    r.font.name = "Consolas"
    r.font.size = Pt(9.5)
    r.font.color.rgb = RGBColor(0x1F, 0x4E, 0x79)


def shot(path, cap, width=6.4):
    if not os.path.exists(path):
        para(f"（缺图：{os.path.basename(path)}）")
        return
    doc.add_picture(path, width=Inches(width))
    doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run(cap)
    r.font.size = Pt(9)
    r.font.color.rgb = GREY
    r.font.name = "微软雅黑"


def table(headers, rows):
    t = doc.add_table(rows=1, cols=len(headers))
    t.style = "Light Grid Accent 1"
    for i, htxt in enumerate(headers):
        cell = t.rows[0].cells[i]
        cell.text = htxt
        for p in cell.paragraphs:
            for r in p.runs:
                r.bold = True
                r.font.name = "微软雅黑"
                r.font.size = Pt(9.5)
    for row in rows:
        cells = t.add_row().cells
        for i, v in enumerate(row):
            cells[i].text = str(v)
            for p in cells[i].paragraphs:
                for r in p.runs:
                    r.font.name = "微软雅黑"
                    r.font.size = Pt(9)


# ============ 封面 ============
cover = os.path.join(PROD, "00-封面.png")
if os.path.exists(cover):
    doc.add_picture(cover, width=Inches(4.2))
    doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER

t = doc.add_heading("卡券管理 · 安装与使用教程", level=0)
for r in t.runs:
    r.font.name = "微软雅黑"
    r.font.color.rgb = BLUE
para("适用：DeepSeek Harness 桌面客户端（Windows）")
para("依赖：卡易信（cardshop.im01.cn）商户账号 + 闲鱼账号")

# ============ 0 ============
h1("0. 先看这里（2 分钟）")

para("这是什么", bold=True)
para("卡券管理是一个装在 DeepSeek Harness 里的闲鱼虚拟商品插件。它把"
     "「选品 → 上架 → 发货 → 守价」整条链路接起来：")
bullet("从卡易信拉 3900+ 个商品，按利润/销量帮你挑")
bullet("一键生成闲鱼草稿，自动做合规校验，校验不过不许发")
bullet("买家下单后自动去卡易信取卡密，发到闲鱼并确认发货")
bullet("上游调价时按策略自动跟价，上游下架时自动下架闲鱼")

para("", bold=True)
para("⚠ 这不是独立软件，没有 DSH 客户端打不开。", bold=True)
para("⚠ 需要卡易信商户账号（有余额才能下单取卡），也需要闲鱼账号登录态。", bold=True)

para("", bold=True)
para("一句话看清它解决什么", bold=True)
para("以前卖卡券：手动进卡易信查价 → 手动算加价 → 手动发闲鱼 → 买家拍下还要手动去取卡密 → 手动发货。",
     bold=False)
para("现在：插件全自动跑，你只需要在「选品」页勾几个商品点生成草稿。", bold=True)

# ============ 1 ============
h1("1. 环境准备")

h2("1.1 你需要准备")
table(
    ["项", "说明", "没有会怎样"],
    [
        ["DeepSeek Harness", "桌面版客户端（Windows）", "插件打不开"],
        ["卡易信账号", "商户账号，需有余额", "查不到商品，下单取不到卡"],
        ["闲鱼账号", "鱼小铺或个人卖家均可", "发布/发货/改价全部失败"],
        ["Node.js", "18+（DSH 自带依赖）", "一般不用单独装"],
    ],
)

h2("1.2 检查 DSH 版本")
para("打开 DSH，左下角能看到版本号。建议用最新版；旧版可能没有「插件市场」。")

h2("1.3 卡易信需要什么")
para("进卡易信后台（cardshop.im01.cn）确认三件事：", bold=True)
bullet("有商户 ID（appid）和密钥（appSecret）—— 在「商户设置 → API 接口」里")
bullet("账户有余额 —— 余额为 0 时取不到卡密，自动发货会失败")
bullet("确认你的账号支持 API 调用（部分代理号不支持）")

para("", bold=True)
para("⚠ 密钥只在首次配置时填一次，之后不会明文显示。丢了要去卡易信重置。", bold=True)

# ============ 2 ============
h1("2. 安装插件")

h2("2.1 先装插件市场（如果还没有）")
bullet("点左侧「插件」→ 右上角「+ 添加插件」")
bullet("输入 vyra-plugin-market → 点「安装」")
bullet("弹窗里点「立即启用」")
para("左侧出现「插件市场」即成功。")
shot(os.path.join(MKT, "01-打开页面安装插件市场.png"),
     "图 2-1  ① 点左侧「插件」② 点右上角「+ 添加插件」③ 输入包名后安装", width=6.0)

h2("2.2 在插件市场装卡券管理")
bullet("点左侧「插件市场」")
bullet("右上角搜索框输入：卡券管理")
bullet("点卡片上的「安装」，等十几秒")
bullet("装完左侧菜单出现「卡券管理」")

para("", bold=True)
para("⚠ 装完左侧没有？完全退出 DSH 再重开（右下角托盘图标右键 → 退出，不是关窗口）。", bold=True)

# ============ 3 ============
h1("3. 首次配置（三件事）")

para("装完第一次打开，先去「设置」页把三样东西填上。不填，后面什么都干不了。", bold=True)

h2("3.1 填卡易信商户信息")
para("设置页最上面一块「商户与连接」：", bold=True)
bullet("商户 ID（appid）—— 卡易信后台的商户编号")
bullet("密钥（appSecret）—— 只在第一次填，之后显示「已保存」")
bullet("API 域名 —— 默认 https://cardshop.im01.cn，没改过别动")
para("填完点「测试连接（访问远程）」，显示成功就对了。")

h2("3.2 同步商品库")
para("回「选品」页，右上角有两个按钮：", bold=True)
bullet("重新拉取 —— 拉一页（100 个商品），够用先点这个")
bullet("全量同步 —— 拉全部约 3900 个商品，首次建议点这个，大概 30-60 秒")
para("同步完列表就有商品了。页面顶部会显示「共 N 个商品（本地库）· 上次同步 时间」。")

h2("3.3 登录闲鱼")
para("设置页或页面右上角点「扫码登录」，用手机闲鱼 App 扫码。", bold=True)
para("登录后右上角会显示你的闲鱼昵称和账号。")

# ============ 4 ============
h1("4. 界面导览：六个页签")

para("插件主面板顶部六个页签，从左到右就是卖卡券的完整流程：", bold=True)
para("")
para("选品 → 草稿 → 已上架 → 订单 → 价格 → 设置", bold=True)
para("")
table(
    ["页签", "干什么", "什么时候用"],
    [
        ["选品", "浏览 3900+ 个商品，按利润/销量筛", "每天看看有什么新机会"],
        ["草稿", "生成的闲鱼商品草稿，编辑后发布", "要上架新商品时"],
        ["已上架", "已在闲鱼的商品，编辑/上下架", "改价、改描述、临时下架"],
        ["订单", "买家订单与发货记录", "查有没有发货失败"],
        ["价格", "上游调价流水与跟价策略", "上游涨价了要在意"],
        ["设置", "商户、加价模板、自动策略", "第一次配置，或调策略"],
    ],
)

# ============ 5 ============
h1("5. 选品：从 3900+ 里挑出值得卖的")
shot(os.path.join(SHOTS, "1-选品.png"),
     "图 5-1  选品页：搜索/筛选条 + 商品列表（拿货价、建议售价、利润、销量、上架状态）", width=6.4)
para("")
para("每一行显示：", bold=True)
bullet("商品名 + Gid（卡易信内部编号）+ 标签（直充/卡券/天数）")
bullet("分类（比如「游戏专区 / CF端游」）")
bullet("拿货价 —— 你从卡易信买的价格")
bullet("建议售价 —— 插件按加价规则算出来的闲鱼卖价")
bullet("利润 —— 建议售价 - 拿货价")
bullet("销量 —— 卡易信上这个商品的累计销量")
bullet("站内状态 —— 在售 / 下架")
bullet("上架状态 —— 未上架 / 草稿中 / 已上架")

h2("5.1 筛选条怎么用")
table(
    ["筛选", "说明"],
    [
        ["搜索商品名 / Gid", "按名字或编号找"],
        ["全部分类", "一级/二级分类树"],
        ["全部状态", "在售 / 下架（卡易信端状态）"],
        ["上架状态", "未上架 / 草稿中 / 已上架（闲鱼端状态）"],
        ["全部类型", "卡券（能自动发货）/ 直充（不能）"],
        ["售价 / 拿货价 / 销量 区间", "按价格带挑"],
    ],
)

para("", bold=True)
para("⚠ 只有「卡券」类型能上闲鱼自动发货。直充商品（goods_type=3）会被拦下来，不要选。", bold=True)

h2("5.2 挑品的实用思路")
bullet("先按「利润高→低」排，找利润 ¥1 以上、销量不为 0 的")
bullet("点商品名看详情：买前须知、库存、是否稳定")
bullet("勾选商品左边的方框，可以多选，右下角批量生成草稿")

# ============ 6 ============
h1("6. 草稿：生成可发布的闲鱼商品")
shot(os.path.join(SHOTS, "2-草稿.png"),
     "图 6-1  草稿页：待发布草稿列表 + 编辑/发布/删除", width=6.4)
para("")
para("在选品页勾选商品后点「生成草稿」，插件会自动做这些事：", bold=True)
bullet("按定价策略算出售价（含分段加价和利润保底）")
bullet("生成标题和正文（带必要说明：自动发卡密、不退不换）")
bullet("自动跑一遍合规校验：有没有站外引流、绝对化用语、虚假承诺")
bullet("不合规的草稿会被标记 blocked，不能发布")

h2("6.1 编辑草稿")
para("点草稿卡片进编辑，可以改：", bold=True)
table(
    ["字段", "说明", "注意"],
    [
        ["标题", "闲鱼商品标题", "30 字以内，遵守规范"],
        ["内容", "商品描述正文", "写清自动发卡、不退不换"],
        ["售价", "闲鱼卖价", "> 0"],
        ["库存", "可售数量", "1-999999"],
        ["运费方式", "无需邮寄/包邮/按距离", "虚拟商品选无需邮寄"],
        ["图片", "最多 9 张，第 1 张主图", "从本地选，自动上传"],
        ["规格/规格价", "多规格时填 skuRows", "可选"],
    ],
)

h2("6.2 发布前确认")
para("点「发布」前，插件会再跑一次合规校验，同时检查余额。", bold=True)
para("余额不足会直接拒绝——因为发布后买家下单你取不到卡。", bold=True)
para("发布成功后草稿自动移到已上架，并自动和卡易信商品绑定。", bold=True)

# ============ 7 ============
h1("7. 已上架：日常维护")
shot(os.path.join(SHOTS, "3-已上架.png"),
     "图 7-1  已上架页：商品列表 + 同步上游/编辑/下架/解绑", width=6.4)
para("")
para("每行右侧四个按钮：", bold=True)
table(
    ["按钮", "作用", "是否写闲鱼"],
    [
        ["同步上游", "从卡易信拉最新价格/库存", "否"],
        ["编辑", "改标题/描述/价格/图片", "默认只存本地草稿，确认后才同步"],
        ["下架", "在闲鱼下架这个商品", "是（需确认）"],
        ["解绑", "断开与卡易信商品的绑定", "否"],
    ],
)
para("")
para("顶部还有批量操作：批量上架、批量下架、同步上游、同步闲鱼信息、切换本页启停。", bold=True)

h2("7.1 改价要注意什么")
para("点「编辑」后：", bold=True)
bullet("默认 saveDraft=true：只保存为本地编辑草稿，闲鱼端不变")
bullet("确认无误后点「保存并同步」：标题/内容/售价/原价/图片真实写闲鱼")
bullet("库存/运费/规格只保存在本地，不同步（平台侧字段受限）")
bullet("已下架的商品不能同步——先上架再改")

# ============ 8 ============
h1("8. 订单与自动发货")
shot(os.path.join(SHOTS, "4-订单.png"),
     "图 8-1  订单页：订单号/买家/商品/金额/状态", width=6.4)
para("")
para("买家在闲鱼下单后，插件自动跑这条链路：", bold=True)
para("轮询发现新订单 → 去卡易信下单取卡密 → 发到闲鱼聊天 → 确认发货 → 状态变 delivered",
     bold=True)
para("")
para("整个过程你不用管，只有三种情况需要人介入：", bold=True)
table(
    ["状态", "含义", "怎么办"],
    [
        ["blocked", "被拦截（卡易信库存不足/限购/余额不足）", "查错误原因，补货或充值后用「重试」"],
        ["failed", "取卡或发货失败", "看 error 字段，重试；反复失败考虑退款"],
        ["delivered", "已成功发货", "正常，不用管"],
    ],
)

h2("8.1 异常处理")
bullet("重试：重新走一遍取卡+发货")
bullet("退款：真实退款给买家（卡密已发要慎用）")
bullet("作废卡券：如果卡密本身有问题，向卡易信申请作废")
bullet("申诉：售后纠纷走卡易信申诉通道，可带截图")

# ============ 9 ============
h1("9. 价格：上游调价自动跟")
shot(os.path.join(SHOTS, "5-价格.png"),
     "图 9-1  价格页：定价策略说明 + 上游调价流水（含涨跌幅与策略判定）", width=6.4)
para("")
para("这张表的每一行是一次上游调价：", bold=True)
bullet("调价时间 → 卡易信什么时候改的价")
bullet("商品 + Gid")
bullet("调价前 → 调价后（带涨跌幅，红涨绿跌）")
bullet("本地拿货价 —— 你本地记的成本")
bullet("绑定与判定 —— 未绑定 / apply（会跟价）/ skip（跳过，带原因）")

h2("9.1 不是每次调价都跟")
para("插件按策略判断，避免被小波动带着来回改价：", bold=True)
bullet("拿货价变动 ≥ 阈值（默认 3%）才考虑")
bullet("建议售价与当前售价差额 ≥ 最小价差（默认 ¥0.10）才动手")
bullet("两个条件都满足才判定为 apply")

h2("9.2 五个按钮")
table(
    ["按钮", "作用", "是否写闲鱼"],
    [
        ["拉取上游调价", "从卡易信拉最新调价流水", "否"],
        ["拉取全部调价", "拉全部历史（约 92 页，慢）", "否"],
        ["同步站内价格", "更新本地商品快照的价格/销量", "否"],
        ["生成改价预览", "按策略算出哪些要改、改成多少", "否"],
        ["应用触发的改价", "真正改闲鱼价格", "是（需确认）"],
    ],
)

para("", bold=True)
para("⚠ 建议流程：先「生成改价预览」看一遍 → 确认没问题 → 再「应用触发的改价」。", bold=True)
para("⚠ 自动改价默认关闭。想开去设置页勾「自动改价」，但开之前先跑几天预览看看策略合不合适。",
     bold=True)

# ============ 10 ============
h1("10. 设置：定价与自动化")
shot(os.path.join(SHOTS, "6-设置.png"),
     "图 10-1  设置页：商户连接 / 定价策略（分段模板）/ 状态一致性检测", width=6.4)
para("")

h2("10.1 定价策略：按成本分段")
para("默认按拿货价分段加价，成本越低加价率越高（因为低价商品绝对利润太小）：", bold=True)
table(
    ["模板", "名称", "费率", "适用成本"],
    [
        ["472", "分段1·超低价", "50%", "< ¥1"],
        ["473", "分段2·低价", "15%", "¥1 – 5"],
        ["474", "分段3·中低", "10%", "¥5 – 20"],
        ["475", "分段4·中", "8%", "¥20 – 50"],
        ["476", "分段5·中高", "6%", "¥50 – 100"],
        ["477", "分段6·高价", "5%", "¥100+"],
    ],
)

para("")
para("最终售价按这个公式算：", bold=True)
code("建议售价 = max(拿货价 × (1 + 分段费率) + 固定加价,\n              拿货价 + 最低利润,\n              拿货价 × (1 + 最低毛利率))")
para("")
para("意思是不管怎么算，至少要保证最低利润（默认 ¥0.10）和最低毛利率（默认 3%）。")
para("设置页有个试算框：输个拿货价，直接告诉你命中哪段、算出多少、利润多少。", bold=True)

h2("10.2 关键设置项")
table(
    ["设置", "默认", "说明"],
    [
        ["最低单件利润", "¥0.10", "售价再怎么低也要留这么多"],
        ["最低毛利率", "3%", "毛利率保底"],
        ["拿货价变动阈值", "3%", "小于这个波动不改价"],
        ["售价最小价差", "¥0.10", "改动幅度太小就不动"],
        ["上游调价拉取间隔", "900 秒", "多久去卡易信看一次调价"],
        ["自动改价", "关闭", "关了只出预览，不会真改闲鱼"],
        ["状态检测间隔", "600 秒", "多久检查一次上游商品是否下架"],
        ["上游异常自动下架", "开启", "上游下架了就自动下架闲鱼，防止卖了发不出货"],
        ["状态异常桌面通知", "开启", "有异常弹系统通知"],
    ],
)

para("", bold=True)
para("右上角「填入推荐值」可以一键恢复默认策略，改乱了先点这个。", bold=True)

# ============ 11 ============
h1("11. 合规：闲鱼这条线不能踩")

para("插件内置闲鱼社区规范校验，生成的文案会自动过一遍。这些是硬红线：", bold=True)
table(
    ["类型", "禁止内容", "后果"],
    [
        ["站外引流", "微信号、QQ、手机号、二维码、外部链接", "发布被拒 / 商品被删"],
        ["绝对化用语", "100%、官方授权、最便宜、第一", "发布被拒"],
        ["虚假承诺", "包过、100% 成功、永久有效", "发布被拒"],
        ["违禁品", "按平台规则", "账号处罚"],
    ],
)

para("")
para("虚拟商品还必须写清：自动发卡密、发出后不退不换。", bold=True)
para("")
para("想知道当前规范细则，可以点设置页的「同步规范」拉最新官方文档。", bold=True)

# ============ 12 ============
h1("12. AI 助手")

para("面板右下角有个「✦ AI 助手」按钮，点开是个真实的 DSH 会话，已经注入了本插件的技能。", bold=True)
para("")
para("你可以直接说人话：", bold=True)
bullet("「看看今天有什么值得上的新品」")
bullet("「这个商品为什么没自动发货」")
bullet("「帮我把这个商品的价格改成 1.9」")
bullet("「上游涨价了，哪些商品需要跟价」")
para("")
para("AI 会调插件的接口去做，但涉及真实改闲鱼的（发布/改价/下架/退款）会先问你确认。", bold=True)

# ============ 13 ============
h1("13. 常见问题")

h2("Q：装完左侧没有「卡券管理」？")
para("完全退出 DSH 再重开。托盘图标右键 → 退出，不是点窗口的 X。", bold=True)

h2("Q：设置页「测试连接」失败？")
bullet("检查 appid / appSecret 有没有填错")
bullet("检查 API 域名是不是 https://cardshop.im01.cn")
bullet("卡易信后台确认账号支持 API")
bullet("公司网络有代理的话，DSH 要能出网")

h2("Q：选品页一直显示「共 0 个商品」？")
para("先点「全量同步」。首次必须同步一次，之后可以只点「重新拉取」。", bold=True)

h2("Q：生成草稿时报「直充商品不支持」？")
para("直充商品（goods_type=3）没有卡密，无法自动发货。换成「卡券」类型的商品。", bold=True)

h2("Q：发布时提示余额不足？")
para("去卡易信充值。余额为 0 时即使发布了，买家下单也取不到卡。", bold=True)

h2("Q：买家下单了但没自动发货？")
para("按这个顺序查：", bold=True)
bullet("订单页看这条订单的状态和 error")
bullet("卡易信后台确认这个商品还有库存")
bullet("卡易信后台确认余额够")
bullet("闲鱼登录态还在不在（右上角有昵称就是还在）")
para("都不是就点「重试」。")

h2("Q：上游涨价了，我的闲鱼价为什么没变？")
para("两个条件都要满足才跟价：变动 ≥ 3%、价差 ≥ ¥0.10。", bold=True)
para("去价格页点「生成改价预览」看判定原因，每个 skip 都有理由。")

h2("Q：开了自动改价会不会亏？")
para("不会亏，但可能改得太频繁。公式里有最低利润和最低毛利率保底。", bold=True)
para("建议先不开，跑几天「生成改价预览」看策略合不合适再开。", bold=True)

h2("Q：上游商品下架了，我的闲鱼商品还在卖？")
para("默认「上游异常自动下架」是开的，会在状态检测（默认 10 分钟一轮）时自动下架闲鱼。", bold=True)
para("如果你关了这个开关，只会收到通知，要自己去已上架页点下架。", bold=True)

h2("Q：数据存哪？")
para("%USERPROFILE%\\.dsh\\card-voucher\\data.sqlite", bold=True)
para("15 张表全本地，不上传。要备份就把这个文件复制走。", bold=True)

h2("Q：换电脑怎么搬？")
para("把 data.sqlite 拷到新机器同样位置，重装插件即可。", bold=True)
para("但卡易信密钥和闲鱼登录态要重新配一次（安全考虑，不随库走）。", bold=True)

# ============ 14 ============
h1("14. 卸载")

bullet("插件市场 → 找到「卡券管理」→ 卸载")
bullet("数据一起清掉：删 %USERPROFILE%\\.dsh\\card-voucher 文件夹")
bullet("注意：卸载不影响已经发到闲鱼的商品，也不影响卡易信那边的记录")
bullet("如果还想卖卡券，记得先把闲鱼上的商品手动下架")

p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
r = p.add_run("本教程随插件一起分发 · 仅供个人使用，禁止商用转卖")
r.font.size = Pt(8.5)
r.font.color.rgb = RGBColor(0x99, 0x99, 0x99)
r.font.name = "微软雅黑"

doc.save(OUT)
print("OK", os.path.getsize(OUT))
