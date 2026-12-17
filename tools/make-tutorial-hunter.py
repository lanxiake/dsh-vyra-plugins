# 按 dsh-plugin-to-xianyu 技能生成「闲鱼猎手」图文安装教程
import os
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn

OUT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\猎手\闲鱼猎手-安装教程.docx"
SHOTS_MKT = r"C:\Users\75791\Pictures\DSH插件市场安装"
SHOTS_UI = r"C:\Users\75791\Pictures\闲鱼客服"
COVER = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\猎手\00-封面.png"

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


def big(t):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run(t)
    r.bold = True
    r.font.size = Pt(14)
    r.font.name = "Consolas"
    r.font.color.rgb = BLUE


def shot(path, cap):
    if not os.path.exists(path):
        para(f"（截图缺失：{os.path.basename(path)}）")
        return
    doc.add_picture(path, width=Inches(6.0))
    doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run(cap)
    r.font.size = Pt(9)
    r.font.color.rgb = GREY
    r.font.name = "微软雅黑"


# 封面
if os.path.exists(COVER):
    doc.add_picture(COVER, width=Inches(4.2))
    doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER

t = doc.add_heading("闲鱼猎手 · 安装教程", level=0)
for r in t.runs:
    r.font.name = "微软雅黑"
    r.font.color.rgb = BLUE
para("版本：0.4.0", bold=True)
para("适用：DeepSeek Harness 桌面客户端（Windows）")

# 0
h1("0. 先看这里（30 秒）")
para("这是给 DeepSeek Harness 用的选品插件，不是独立软件。", bold=True)
bullet("没有装 DeepSeek Harness（DSH），插件装了也打不开。")
bullet("装完左侧会出现「闲鱼猎手」。")
bullet("注意：这个插件要能采集数据，还需要额外装 goofish-cli 并扫码登录（第 4 章）。")
bullet("整个流程：装 DSH → 装插件市场 → 装猎手 → 装 goofish-cli 登录 → 建第一个研究对象。")

# 1
h1("1. 安装 DeepSeek Harness（如果还没装）")
para("https://deepseek.com/harness 下载 Windows 安装包，双击一路下一步，用 DeepSeek 账号登录。")
para("看到左侧有「新会话」「插件」「插件市场」，说明装好了。")

# 2
h1("2. 安装插件市场（一键，只需一次）")
para("插件市场本身也是一个插件，要先装上它。左侧已经有「插件市场」就跳到第 3 章。", bold=True)

h2("第 1 步：点左侧「插件」")
h2("第 2 步：点右上角「+ 添加插件」")
h2("第 3 步：填入下面这个包名，点「安装」")
big("vyra-plugin-market")
shot(os.path.join(SHOTS_MKT, "01-打开页面安装插件市场.png"),
     "图 2-1  ① 点左侧「插件」 ② 点右上角「+ 添加插件」③ 输入 vyra-plugin-market 后安装")

h2("装完之后")
para("会弹出「已安装」窗口，点最下面的黑色按钮「立即启用」。", bold=True)
shot(os.path.join(SHOTS_MKT, "02-安装插件点击启用.png"), "图 2-2  装好后点「立即启用」")
para("启用后左侧菜单出现「插件市场」。")

# 3
h1("3. 在插件市场安装闲鱼猎手")
h2("第 1 步：打开「插件市场」")
bullet("点左侧「插件市场」")
bullet("第一次打开要加载一会儿")

h2("第 2 步：搜索「闲鱼猎手」")
bullet("右上角「搜索插件」输入：闲鱼猎手")
big("闲鱼猎手")

h2("第 3 步：点卡片上的「安装」")
para("等十几秒，按钮变成「卸载 / 停用」、卡片左下角出现绿色「已安装」，说明装好了。")
shot(os.path.join(SHOTS_MKT, "03-在插件市场搜索闲鱼客服插件安装.png"),
     "图 3-1  在「插件市场」搜索插件名，点卡片上的「安装」")
para("装完左侧菜单出现「闲鱼猎手」。点开它。")
para("（没出现就完全退出 DSH 再重开：右下角托盘图标右键 → 退出，不是关窗口。）")

# 4
h1("4. 装 goofish-cli 并登录（关键步骤）")
para("猎手的采集能力靠 goofish-cli，不装它一次搜索都跑不了。", bold=True)

h2("4.1 检查有没有 uv")
para("打开 PowerShell（Win 键搜「PowerShell」），输入：")
big("uv --version")
para("有版本号就跳过这步。提示「不是内部或外部命令」就装 uv：")
para("https://docs.astral.sh/uv/getting-started/installation/")

h2("4.2 安装 goofish-cli")
big("uv tool install goofish-cli")

h2("4.3 扫码登录闲鱼")
big("goofish auth login")
para("会弹出浏览器，用手机闲鱼 App 扫码登录。")
para("登录成功后，cookie 保存在 %USERPROFILE%\\.goofish-cli\\cookies.json")

h2("4.4 浏览器依赖")
para("采集默认用 Edge（Windows 自带）。如果你卸载了 Edge，设置环境变量：")
big("GOOFISH_BROWSER_CHANNEL=chrome")

# 5
h1("5. 建第一个研究对象")
h2("5.1 一句话建对象")
bullet("点左侧「闲鱼猎手」")
bullet("点「新建研究对象」")
bullet("直接输入一句需求，比如：能自动回复买家的工具")
bullet("AI 会拆成多个搜索词，并先验证每个词在闲鱼上有没有货")
para("拆完会弹确认框，每个词前面有勾选框：")
bullet("有货且未存在 → 默认勾上")
bullet("没货 → 标红并显示原因")
bullet("已在列表 → 标灰")
para("词是输入框，AI 拆得不准可以直接改。改完点底部「建立 N 个对象」。")

h2("5.2 看采集结果")
bullet("对象建好后每天自动采集一次")
bullet("点对象进入详情，能看供给量、价格分布、想要数分布")
bullet("「被剔除」标签页可以看到 AI 判定为不相关商品的理由")

h2("5.3 生成上架方案")
bullet("在对象详情里点「生成方案」")
bullet("会给出：值不值得做、建议定价、标题、正文、素材清单")

# 6
h1("6. 界面导览")
para("插件主要分四块：", bold=True)
bullet("研究对象 —— 关键词 / 商品 / 卖家，三种类型")
bullet("研究结果 —— 采集回的商品列表、指标、洞察")
bullet("采集记录 —— 每次采集的时间、条数、失败原因")
bullet("问 AI —— 深度研究，输入一句需求跑完整流程")

h2("6.1 研究对象")
para("左边是研究对象列表，每条显示采集天数、样本数、样本状态。点右上角「+ 新建」加一个。")
SHOT_SHOTS = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\猎手\shots"
shot(os.path.join(SHOT_SHOTS, "01-研究对象.png"), "图 6-1  研究对象列表")

h2("6.2 核心指标")
para("选中对象后，顶上一排是采集出来的关键数字：")
bullet("供给量 —— 闲鱼上同类商品有多少（搜索匹配数，含擦边货）")
bullet("价格中位 / P25–P75 —— 市场主流价位区间")
bullet("想要密度 —— 平均每个商品有多少人想要，越高说明需求越集中")
bullet("想要合计 —— 样本里想买的总人数")
bullet("机会分 —— 综合评分，低于 100 说明还有空间")
shot(os.path.join(SHOT_SHOTS, "02-指标.png"), "图 6-2  核心指标（实测数据）")

h2("6.3 趋势与价格带")
para("价格中位数和供给量随时间怎么变，一眼看出是在打价格战还是在缩表。")
shot(os.path.join(SHOT_SHOTS, "03-趋势.png"), "图 6-3  趋势与价格带")

h2("6.4 样本商品")
para("采集回来的真实商品。默认只看 AI 判定为「相关」的，可以切到「被剔除」看 AI 为什么判它不相关。")
para("顶部一行会显示：相关 N 条 · 剔除 M 条 · 共 K 条。", bold=True)
shot(os.path.join(SHOT_SHOTS, "04-样本.png"), "图 6-4  样本商品 + AI 判定结果")

h2("6.5 AI 洞察面板")
para("右侧常驻的阅读口径提醒，告诉你每个指标该怎么理解：")
bullet("「想要数」不是成交量 —— 闲鱼不公开销量")
bullet("「供给量」含擦边与重复铺货，单日大幅波动多半是索引变化")
bullet("标题红线词 —— 这些词写进标题会违规，直接列出来")
shot(os.path.join(SHOT_SHOTS, "05-AI分析.png"), "图 6-5  AI 洞察与标题红线词")

para("数据存放：%USERPROFILE%\\.dsh\\xianyu-hunter\\")
bullet("subjects.json —— 研究对象")
bullet("snapshots-YYYY-MM-DD.jsonl —— 每日采集快照")
bullet("item-overrides.json —— 你在界面上的手动修改")
para("快照是只读的：界面里删掉的商品不会真删，重新采集也不会冲掉你的修改。", bold=True)

# 7
h1("7. 常见问题")

h2("装完左侧没有「闲鱼猎手」？")
bullet("完全退出 DSH 再重开（托盘图标右键 → 退出）")
bullet("回插件市场确认卡片显示「已安装」")

h2("插件市场里搜不到？")
bullet("搜索词用「闲鱼猎手」，不要只搜「闲鱼」")
bullet("点搜索框右边的刷新按钮")

h2("点「安装」一直转圈？")
bullet("检查能否访问 npmjs.com 和 github.com")
bullet("关掉 VPN / 代理再试")

h2("面板显示正常，但采集一直失败？")
para("99% 是 goofish-cli 没登录。检查：", bold=True)
bullet("跑 `goofish auth login` 重新扫码")
bullet("确认 %USERPROFILE%\\.goofish-cli\\cookies.json 存在")
bullet("看「采集记录」里的具体错误信息")

h2("提示 uv 找不到？")
bullet("重装 uv 后**重开 DSH**（环境变量不会自动刷新）")

h2("采集很慢或失败？")
bullet("平台有风控，采集频率过高会被限流")
bullet("等一会儿再试，或减少研究对象数量")

h2("建议用 Edge 吗？")
bullet("默认就是 Edge。卸载了 Edge 就设 GOOFISH_BROWSER_CHANNEL=chrome")

h2("数据存哪？")
para("%USERPROFILE%\\.dsh\\xianyu-hunter\\ ，不上传、不联网、不外发。", bold=True)

# 8
h1("8. 卸载")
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
