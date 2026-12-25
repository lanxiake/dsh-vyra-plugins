# 闲鱼猎手 安装与使用教程 docx（基于真实截图）
import os
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn

ROOT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\猎手"
SHOTS = os.path.join(ROOT, "shots2")
PROD = os.path.join(ROOT, "产品图")
MKT = r"C:\Users\75791\Pictures\DSH插件市场安装"
OUT = os.path.join(ROOT, "闲鱼猎手-安装教程.docx")

BLUE = RGBColor(0x25, 0x63, 0xEB)
GREY = RGBColor(0x80, 0x80, 0x80)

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


# 封面
cover = os.path.join(PROD, "00-封面.png")
if os.path.exists(cover):
    doc.add_picture(cover, width=Inches(4.2))
    doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER

t = doc.add_heading("闲鱼猎手 · 安装与使用教程", level=0)
for r in t.runs:
    r.font.name = "微软雅黑"
    r.font.color.rgb = BLUE
para("版本：0.5.2", bold=True)
para("适用：DeepSeek Harness 桌面客户端（Windows）")

# ============ 0 ============
h1("0. 先看这里（1 分钟）")
para("这是给 DeepSeek Harness 用的选品分析插件，不是独立软件。", bold=True)
bullet("没有装 DeepSeek Harness（DSH），插件装了也打不开。")
bullet("插件在 DSH 的「插件市场」里搜一下就能装，不需要下载安装包。")
bullet("⚠ 采集数据还需要额外装 goofish-cli 并扫码登录闲鱼，这一步不能省。")
para("")
para("它能干什么（一句话）：", bold=True)
para("输入一个需求 → AI 拆成多个搜索词 → 采集闲鱼真实商品 → AI 判断哪些是同类 → "
     "算出供给/价格/机会分 → 给出可直接上架的商品方案。")
para("")
para("⚠ 只做研究，不会自动发布。上架还是你自己决定。", bold=True)

# ============ 1 ============
h1("1. 环境准备")

h2("1.1 需要什么")
bullet("Windows 桌面版 DeepSeek Harness")
bullet("uv（用来跑 goofish-cli）")
bullet("goofish-cli 登录态（必须自己扫码登录闲鱼一次）")
bullet("Edge 或 Chrome 浏览器（采集时要用）")

h2("1.2 检查 uv")
code("uv --version")
para("没有就装：https://docs.astral.sh/uv/getting-started/installation/")

h2("1.3 安装 goofish-cli 并登录")
code("uv tool install goofish-cli")
code("goofish auth login")
para("会弹出浏览器，用手机闲鱼 App 扫码登录。")
para("cookie 保存在 %USERPROFILE%\\.goofish-cli\\cookies.json")
para("")
para("⚠ 没有登录态，一次搜索都跑不了。面板会显示「运转正常」，但采集会失败。", bold=True)

# ============ 2 ============
h1("2. 安装插件")

h2("2.1 先装插件市场（如果还没有）")
bullet("点左侧「插件」→ 右上角「+ 添加插件」")
bullet("输入 vyra-plugin-market → 点「安装」")
bullet("弹窗里点「立即启用」")
para("左侧出现「插件市场」即成功。")
shot(os.path.join(MKT, "01-打开页面安装插件市场.png"),
     "图 2-1  ① 点左侧「插件」 ② 点右上角「+ 添加插件」③ 输入包名后安装", width=6.0)

h2("2.2 在插件市场装闲鱼猎手")
bullet("点左侧「插件市场」")
bullet("右上角搜索框输入：闲鱼猎手")
bullet("点卡片上的「安装」，等十几秒")
para("装完后左侧菜单出现「闲鱼猎手」。")

# ============ 3 ============
h1("3. 界面导览")
para("打开左侧「闲鱼猎手」，你会看到这样的界面：", bold=True)
shot(os.path.join(SHOTS, "调研-分析页.png"),
     "图 3-1  分析页：想要分析 / 价格带 / 头部卖家 / 搜索词贡献", width=6.4)
para("")
para("左边是研究对象列表，右边是六个阶段标签：", bold=True)
bullet("立题 —— 建一个研究对象（关键词 / 商品 / 卖家）")
bullet("采集 —— 跑搜索，把商品数据和详情抓回来")
bullet("筛选 —— AI 判断哪些是同类商品（核心能力）")
bullet("分析 —— 算指标：供给、价格带、想要密度、机会分")
bullet("决策 —— 得出「值不值得做」的结论")
bullet("方案 —— 生成可直接上架的商品方案")
bullet("跟踪 —— 每天复采，看趋势变化")

# ============ 4 ============
h1("4. 建第一个研究对象")

h2("4.1 输入一句需求")
bullet("点右上角「+ 新课题」")
bullet("直接输入一句需求，比如：「微信小程序代上架」")
bullet("AI 会拆成多个搜索词，先验证每个词在闲鱼上有没有货")

h2("4.2 确认拆词结果")
para("拆完会弹确认框，每个词前面有勾选框：")
bullet("有货且未存在 → 默认勾上（显示「有货 · 30 条」）")
bullet("没货 → 标红并显示原因")
bullet("已在列表 → 标灰")
para("词是输入框，AI 拆得不准可以直接改。改完点底部「建立 N 个对象」。")

# ============ 5 ============
h1("5. 采集（关键步骤）")

h2("5.1 点「采集」标签 → 立即复采")
shot(os.path.join(SHOTS, "调研-采集页.png"),
     "图 5-1  采集页：多账号轮换、按课题意图判定、详情补抓", width=6.4)
para("")
para("采集分三步，页面上逐条能看到进度：", bold=True)
bullet("搜索：5 个词 × 30 条，多账号轮换，跨词去重")
bullet("判定：按课题意图把商品分成三类 —— 直接竞品 / 替代形态 / 无关")
bullet("详情：先抓 Top 20 直接竞品的详情（想要数、收藏、发布时间、卖家在售数等）")

h2("5.2 采集不到怎么办")
para("99% 是 goofish-cli 没登录。检查：", bold=True)
bullet("跑 goofish auth login 重新扫码")
bullet("确认 %USERPROFILE%\\.goofish-cli\\cookies.json 存在")
bullet("看「采集记录」里的具体错误")

# ============ 6 ============
h1("6. 筛选（AI 判相关性）")
shot(os.path.join(SHOTS, "调研-筛选页.png"),
     "图 6-1  筛选页：AI 逐条判定，带命中词和判定理由", width=6.4)
para("")
para("这是本插件最值钱的功能。", bold=True)
para("闲鱼搜索结果混有大量无关商品。比如搜「闲鱼客服」会混进微博会员、快递券。", bold=True)
para("插件用模型逐条判断「这是不是同类商品」，判定结果带理由：", bold=True)
bullet("直接竞品 —— 和你做的是同一个东西")
bullet("替代形态 —— 不是同一类，但用户在两个方案之间会纠结")
bullet("无关 —— 只是正文里顺带提了一句")
para("")
para("顶部三个标签可以切换看：直接竞品 38 / 替代形态 25 / 无关 83。")
para("鼠标悬停能看每条为什么被这么判。", bold=True)

# ============ 7 ============
h1("7. 分析（看指标）")
shot(os.path.join(SHOTS, "调研-分析页.png"),
     "图 7-1  分析页：核心指标概览", width=6.4)
para("")
para("重点看这几个数：", bold=True)
bullet("想要合计 —— 样本里想买的总人数（不是销量，闲鱼不公开销量）")
bullet("价格中位 / P25-P75 —— 市场主流价位区间")
bullet("想要转化率中位数 —— 想要数 ÷ 浏览数，判断需求真实度")
bullet("头部 3 家集中度 —— 75.7% 说明市场被少数卖家吃掉")
bullet("机会分 —— 综合评分，越低空间越大")
para("")
para("下面还有三块：", bold=True)
bullet("多少人想要 · 按上架时长分组 —— 新上架的商品还能不能拿到想要")
bullet("他们怎么做 · 头部卖家 —— 头部卖家的标题、卖点原句、交付方式")
bullet("用哪个词 · 各搜索词贡献 —— 哪个词带来的竞品和想要最多")
para("")
para("⚠ 数字卡片、表格行、柱子都可以点开，看口径、覆盖率和背后的商品。", bold=True)

# ============ 8 ============
h1("8. 决策 + 出方案")
para("点「决策」标签，插件会给出「值不值得做」的结论和理由。")
para("点「方案」标签，生成三套可直接上架的商品方案：", bold=True)
bullet("方案 A 功能流 —— 强调你能提供什么服务")
bullet("方案 B 痛点流 —— 从买家的痛点切入")
bullet("方案 C 价格流 —— 用价格优势切入")
para("")
para("每套方案都带必答项检查（流程、交付周期、买家需要提供什么、不成功怎么办）。")
para("点「交给发布插件建草稿」可以直接送到闲鱼客服插件建商品草稿。", bold=True)

# ============ 9 ============
h1("9. 跟踪（每天自动复采）")
para("研究对象建好后每天自动采一次，你可以在「跟踪」标签看趋势：", bold=True)
bullet("供给量变化 —— 是不是越来越多人进场")
bullet("价格中位变化 —— 是不是在打价格战")
bullet("想要数变化 —— 需求在涨还是在跌")
para("")
para("复用采集是有规律的：只抓新出现的直接竞品，再补抓想要 Top 5 —— 不会重复抓同一批。", bold=True)

# ============ 10 ============
h1("10. 常见问题")

h2("Q：装完左侧没有「闲鱼猎手」？")
para("完全退出 DSH 再重开（右下角托盘图标右键 → 退出，不是关窗口）。", bold=True)

h2("Q：插件市场里搜不到？")
bullet("搜索词用「闲鱼猎手」，不要只搜「闲鱼」")
bullet("点搜索框右边的刷新按钮")

h2("Q：面板显示正常，但采集一直失败？")
para("99% 是 goofish-cli 没登录。跑 goofish auth login 重新扫码。", bold=True)

h2("Q：提示 uv 找不到？")
para("重装 uv 后要重启 DSH（环境变量不会自动刷新）。", bold=True)

h2("Q：采集很慢？")
para("平台有风控，采集有频率限制。一轮 5 个词大约 55 秒是正常的。", bold=True)

h2("Q：想要数和销量是一回事吗？")
para("不是。闲鱼不公开成交量，「想要数」只是点过「我想要」的人数。", bold=True)

h2("Q：机会分多少算好？")
para("权重总和上限 100，越低空间越大。50 左右算中性，30 以下机会明显。", bold=True)

h2("Q：它会自动帮我上架吗？")
para("不会。设计上只做研究，上架交给发布插件或你自己。", bold=True)

h2("Q：数据存哪？")
para("%USERPROFILE%\\.dsh\\xianyu-hunter\\ ，不上传、不联网。", bold=True)

# ============ 11 ============
h1("11. 卸载")
bullet("插件市场 → 找到「闲鱼猎手」→ 卸载")
bullet("数据一起清掉：删 %USERPROFILE%\\.dsh\\xianyu-hunter 文件夹")
bullet("goofish-cli 不想留：uv tool uninstall goofish-cli")

p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
r = p.add_run("本教程随插件一起分发 · 仅供个人使用，禁止商用转卖")
r.font.size = Pt(8.5)
r.font.color.rgb = RGBColor(0x99, 0x99, 0x99)
r.font.name = "微软雅黑"

doc.save(OUT)
print("OK", os.path.getsize(OUT))
