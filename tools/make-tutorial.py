# 生成「DSH 闲鱼客服插件」图文安装教程 docx（v2）
# 重点补强：插件市场从零到装上插件的完整图文（通用流程，以后可复用）
import os
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH

SHOTS_UI = r"C:\Users\75791\Pictures\闲鱼客服"
SHOTS_MKT = r"C:\Users\75791\Pictures\DSH插件市场安装"
OUT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\DSH闲鱼客服插件-安装教程.docx"

doc = Document()

style = doc.styles["Normal"]
style.font.name = "微软雅黑"
style.font.size = Pt(10.5)
try:
    from docx.oxml.ns import qn
    style.element.rPr.rFonts.set(qn("w:eastAsia"), "微软雅黑")
except Exception:
    pass

GREEN = RGBColor(0x0F, 0x9D, 0x6E)
GREY = RGBColor(0x80, 0x80, 0x80)


def h1(text):
    p = doc.add_heading(text, level=1)
    for r in p.runs:
        r.font.name = "微软雅黑"
        r.font.color.rgb = GREEN
    return p


def h2(text):
    p = doc.add_heading(text, level=2)
    for r in p.runs:
        r.font.name = "微软雅黑"
    return p


def para(text, bold=False, color=None):
    p = doc.add_paragraph()
    r = p.add_run(text)
    r.bold = bold
    r.font.name = "微软雅黑"
    if color:
        r.font.color.rgb = color
    return p


def bullet(text):
    p = doc.add_paragraph(text, style="List Bullet")
    for r in p.runs:
        r.font.name = "微软雅黑"
    return p


def numbered(text):
    p = doc.add_paragraph(text, style="List Number")
    for r in p.runs:
        r.font.name = "微软雅黑"
    return p


def shot(path, caption):
    if not os.path.exists(path):
        para(f"（截图缺失：{os.path.basename(path)}）")
        return
    doc.add_picture(path, width=Inches(6.0))
    doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER
    cap = doc.add_paragraph()
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = cap.add_run(caption)
    r.font.size = Pt(9)
    r.font.color.rgb = GREY
    r.font.name = "微软雅黑"


def ui(name, caption):
    shot(os.path.join(SHOTS_UI, name), caption)


def mkt(name, caption):
    shot(os.path.join(SHOTS_MKT, name), caption)


# ==================== 封面 ====================
title = doc.add_heading("DSH 闲鱼客服插件 · 安装教程", level=0)
for r in title.runs:
    r.font.name = "微软雅黑"
    r.font.color.rgb = GREEN

para("版本：0.11.10", bold=True)
para("适用：DeepSeek Harness 桌面客户端（Windows）")
para("")

# ==================== 0 ====================
h1("0. 先看这里（30 秒）")
para("这个插件是给 DeepSeek Harness 用的，不是独立软件。", bold=True)
bullet("没有装 DeepSeek Harness（简称 DSH），插件装了也打不开。")
bullet("装完插件后，左侧菜单会出现「闲鱼客服」，点进去就能用。")
bullet("整个安装分三步：装 DSH → 装插件市场 → 在插件市场里搜「闲鱼」装上。")
para("")

# ==================== 1 ====================
h1("1. 安装 DeepSeek Harness（如果还没装）")
para("打开 https://deepseek.com/harness 下载 Windows 安装包，双击，一路「下一步」。")
para("装完打开，用 DeepSeek 账号登录。看到左侧有「新会话」「插件」「插件市场」，说明 DSH 装好了。")
para("")

# ==================== 2 插件市场 ====================
h1("2. 安装插件市场（一键，只需一次）")
para("插件市场本身也是一个插件，要先装上它，之后才能在市场里装别的插件。", bold=True)
para("如果左侧已经有「插件市场」，跳到第 3 章。没有就跟着下面三步做。")

h2("第 1 步：打开「插件」页")
para("点左侧菜单的「插件」（图里标注 1）。")
para("")

h2("第 2 步：点右上角「+ 添加插件」")
para("在页面右上角，播放按钮旁边的「+ 添加插件」（图里标注 2）。会弹出一个「添加插件」窗口。")
para("")

h2("第 3 步：填入 vyra-plugin-market，点「安装」")
para("在弹出的输入框里输入（图里标注 3，注意全是小写、用减号连接）：")
p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
r = p.add_run("vyra-plugin-market")
r.bold = True
r.font.size = Pt(14)
r.font.name = "Consolas"
r.font.color.rgb = GREEN

para("然后点下面的黑色「安装」按钮。")
mkt("01-打开页面安装插件市场.png",
    "图 2-1  ① 点左侧「插件」 ② 点右上角「+ 添加插件」 ③ 输入 vyra-plugin-market 后安装")

h2("装完之后")
para("会弹出「已安装」的窗口，窗口里能看到安装命令 `pnpm add vyra-plugin-market` 和版本号。")
para("")
para("点窗口最下面的黑色按钮「立即启用」。", bold=True)
mkt("02-安装插件点击启用.png", "图 2-2  装好后点「立即启用」")
para("启用后，左侧菜单就出现「插件市场」了。", bold=True)
para("")

# ==================== 3 ====================
h1("3. 在插件市场安装闲鱼客服插件")

h2("第 1 步：打开「插件市场」")
bullet("点左侧菜单的「插件市场」（图里标注 1）")
bullet("第一次打开会加载一会儿，等它显示出一排插件卡片")

h2("第 2 步：搜索「闲鱼自动」")
para("右上角有个「搜索插件」输入框（图里标注 2）。输入：")
p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
r = p.add_run("闲鱼自动")
r.bold = True
r.font.size = Pt(14)
r.font.name = "微软雅黑"
r.font.color.rgb = GREEN
para("列表会过滤到只剩「闲鱼自动客服」这一个插件。")
mkt("03-在插件市场搜索闲鱼客服插件安装.png",
    "图 3-1  ① 点左侧「插件市场」 ② 搜索「闲鱼自动」 ③ 找到「闲鱼自动客服」")

h2("第 3 步：点卡片上的安装")
para("卡片右下角会有一个绿色的「安装」按钮（图里标注 3 的红框区域）。点它，等十几秒。")
para("装完后按钮会变成「卸载」和「停用」，卡片左下角出现绿色「已安装」——说明装好了。", bold=True)

h2("第 4 步：确认出现在左侧菜单")
para("左侧菜单往下看，会出现「闲鱼客服」。点击它就能打开面板。")
para("（如果没出现，完全退出 DSH 再重开一次：不是关窗口，是右下角托盘图标右键 → 退出。）")
para("")

# ==================== 4 ====================
h1("4. 登录你的闲鱼账号")
h2("4.1 扫码登录")
bullet("点左侧「闲鱼客服」")
bullet("右上角点「扫码登录」")
bullet("用手机闲鱼 App 扫弹出的二维码")
bullet("扫码成功后，顶部会显示你的闲鱼昵称")
para("登录态保存在你本机，插件不会把账号信息发到任何服务器。", bold=True)
para("")

# ==================== 5 ====================
h1("5. 界面导览")

h2("5.1 聊天页")
para("所有买家私信都在这里。左边会话列表，右边具体对话。")
bullet("红点数字 = 未读条数")
bullet("「只看待回复」筛出还没人回的买家")
bullet("底部输入框直接回复，回车发送")
ui("01-聊天.png", "图 5-1  聊天页")

h2("5.2 订单页")
para("闲鱼真实订单。点任意一行看详情（状态、商品、金额、买家、时间）。")
ui("02-订单.png", "图 5-2  订单页")

h2("5.3 卡券页")
para("卡券 = 拍下后自动发给买家的内容（卡密、网盘链接等）。")
bullet("下拉选商品 → 粘贴卡券内容 → 保存")
bullet("多条卡券用单独一行 --- 分隔")
ui("03-卡券.png", "图 5-3  卡券页")

h2("5.4 商品页")
para("在售商品卡片。点卡片看详情，点「绑定客服」选择这个商品用哪套客服配置。")
ui("04-商品.png", "图 5-4  商品页")

h2("5.5 客服页")
para("给每个商品配一套话术 + 技能。一个客服可以覆盖多个商品。")
bullet("系统提示词：告诉 AI 它是谁、怎么说话、什么不能答应")
bullet("技能：勾选这个客服能用的技能")
ui("05-客服.png", "图 5-5  客服页")

h2("5.6 网盘页")
para("配置夸克/百度网盘的授权和发货路径。")
ui("06-网盘.png", "图 5-6  网盘页")

h2("5.7 通知页")
para("把异常信息、待人工处理的消息推送到手机（飞书 / 微信 / QQ）。")
ui("07-通知.png", "图 5-7  通知页")
para("")

# ==================== 6 ====================
h1("6. 让自动发货跑起来（15 分钟）")
para("三步：配卡券 → 绑客服 → 开自动回复。", bold=True)

h2("第 1 步：给商品配卡券")
bullet("点「卡券」→ 下拉选商品 → 粘贴要发的内容")
bullet("比如网盘链接 + 提取码，或者一串卡密")
bullet("保存")

h2("第 2 步：给商品绑客服")
bullet("点「商品」→ 找到那个商品 → 点「绑定客服」")
bullet("选一个客服配置，或者在「客服」页新建一个")

h2("第 3 步：打开 AI 自动回复")
bullet("右上角「立即处理一轮」旁边的开关打开")
bullet("顶部显示「AI 客服 开」就生效了")
para("")

# ==================== 7 ====================
h1("7. 常见问题")

h2("装完左侧没有「闲鱼客服」？")
bullet("完全退出 DSH 再重开（托盘图标右键 → 退出，不是关窗口）")
bullet("回插件市场确认「闲鱼自动客服」卡片显示的是「已安装」而不是「安装」")

h2("插件市场里搜不到「闲鱼自动客服」？")
bullet("确认搜索词是「闲鱼自动」，不是「闲鱼」")
bullet("点搜索框右边的刷新按钮，重新拉一次列表")

h2("点「安装」一直转圈或失败？")
bullet("检查网络能不能打开 github.com 和 npmjs.com")
bullet("关掉 VPN/代理再试一次（有些代理会拦 npm）")

h2("扫码后还是显示未登录？")
bullet("重新点「扫码登录」，用手机闲鱼 App 扫")
bullet("检查网络能不能打开 goofish.com")

h2("自动回复不工作？")
bullet("顶部「AI 客服」开关是不是「开」")
bullet("这个商品有没有绑客服")
bullet("买家必须从商品页点「联系卖家」进来；从聊天列表直接点的没有商品上下文，不会自动回")

h2("自动发货不工作？")
bullet("这个商品有没有配卡券")
bullet("卡券是不是启用状态")
bullet("订单是不是「待发货」状态")

h2("会不会被封号？")
para("插件在你本地运行，用的是你自己的登录态，按正常频率操作。")
para("任何自动化工具都有风险，这一点需要你自己评估。", bold=True)

h2("数据存在哪？")
para("全部在你本机：%USERPROFILE%\\.dsh\\xianyu-delivery\\data.sqlite")
para("不上传、不联网、不外发。", bold=True)
para("")

# ==================== 8 ====================
h1("8. 卸载")
bullet("插件市场 → 找到「闲鱼自动客服」→ 卸载")
bullet("数据想一起清掉：删掉 %USERPROFILE%\\.dsh\\xianyu-delivery 文件夹")
para("")

# ==================== 页脚 ====================
p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
r = p.add_run("本教程随插件一起分发 · 仅供个人使用，禁止商用转卖")
r.font.size = Pt(8.5)
r.font.color.rgb = RGBColor(0x99, 0x99, 0x99)
r.font.name = "微软雅黑"

doc.save(OUT)
print("OK")
print(os.path.getsize(OUT))
