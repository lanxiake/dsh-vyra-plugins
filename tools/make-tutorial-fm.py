# 文件管理插件 图文安装教程
import os
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn

OUT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\fm\文件管理-安装教程.docx"
MKT = r"C:\Users\75791\Pictures\DSH插件市场安装"
PROD = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\fm\product"
COVER = os.path.join(PROD, "00-封面.png")

GREEN = RGBColor(0x0F, 0x9D, 0x6E)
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
        r.font.color.rgb = GREEN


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
    r.font.color.rgb = GREEN


def shot(path, cap, width=6.0):
    if not os.path.exists(path):
        para(f"（截图缺失：{os.path.basename(path)}）")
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
if os.path.exists(COVER):
    doc.add_picture(COVER, width=Inches(4.2))
    doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER

t = doc.add_heading("文件管理 · 安装教程", level=0)
for r in t.runs:
    r.font.name = "微软雅黑"
    r.font.color.rgb = GREEN
para("版本：0.5.2", bold=True)
para("适用：DeepSeek Harness 桌面客户端（Windows）")

# 0
h1("0. 先看这里（30 秒）")
para("这是给 DeepSeek Harness 用的文件浏览插件，不是独立软件。", bold=True)
bullet("没有装 DeepSeek Harness（DSH），插件装了也打不开。")
bullet("**本插件不需要下载安装包**，在 DSH 的插件市场里搜一下就能装。")
bullet("装完后入口在**右侧栏**，不在左侧主菜单 —— 这点很多人找不到。")
bullet("整个流程：装 DSH → 装插件市场 → 搜「文件管理」安装 → 打开右侧栏。")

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
shot(os.path.join(MKT, "01-打开页面安装插件市场.png"),
     "图 2-1  ① 点左侧「插件」 ② 点右上角「+ 添加插件」③ 输入 vyra-plugin-market 后安装")

h2("装完之后")
para("会弹出「已安装」窗口，点最下面的黑色按钮「立即启用」。", bold=True)
shot(os.path.join(MKT, "02-安装插件点击启用.png"), "图 2-2  装好后点「立即启用」")
para("启用后左侧菜单出现「插件市场」。")

# 3
h1("3. 在插件市场安装文件管理")
h2("第 1 步：打开「插件市场」")
bullet("点左侧「插件市场」")
bullet("第一次打开要加载一会儿")

h2("第 2 步：搜索「文件管理」")
bullet("右上角「搜索插件」输入：文件管理")
bullet("搜不到就试英文：File Manager")
big("文件管理")

h2("第 3 步：点卡片上的「安装」")
para("等十几秒，按钮变成「卸载 / 停用」、卡片左下角出现绿色「已安装」，说明装好了。")
shot(os.path.join(MKT, "03-在插件市场搜索闲鱼客服插件安装.png"),
     "图 3-1  在「插件市场」搜索插件名，点卡片上的「安装」")

# 4
h1("4. 打开文件管理（入口在右侧栏！）")
para("**这是最容易卡住的一步**：文件管理不在左侧菜单里，而在右侧栏。", bold=True)

h2("第 1 步：展开右侧栏")
para("如果右边没看到侧栏，按快捷键 Ctrl + Alt + B，或点右上角的侧栏按钮。")

h2("第 2 步：点「文件管理」标签")
para("右侧栏顶部会出现「文件管理」标签（也显示为「文件」），点它。")
para("第一次打开如果没看到，完全退出 DSH 再重开一次：右下角托盘图标右键 → 退出，不是关窗口。")

h2("第 3 步：等它扫描完")
para("插件会扫描你的工作区，顶部会显示统计：有多少文件、多少个文件夹、占多大空间。")
para("文件多的话要等几秒，扫描期间会显示进度。")

# 5
h1("5. 界面导览")

h2("5.1 顶部：统计与分类")
para("一行就能看出工作区里都有些什么：")
bullet("总统计：文件数 · 文件夹数 · 占用空间")
bullet("搜索框：按文件名、路径、类型搜，输入即过滤")
bullet("缩略图大小：滑块左右拖，找细节或看整体")
bullet("7 个分类标签，每个都带数量")
shot(os.path.join(PROD, "01-分类筛选.png"), "图 5-1  顶部统计 + 7 种类型筛选（每个标签带数量）")

para("7 种分类分别是：", bold=True)
bullet("图片 —— png / jpg / svg / webp 等")
bullet("视频 —— mp4 / webm / mov 等")
bullet("音频 —— mp3 / wav 等")
bullet("文档 —— pdf / docx / md / txt 等")
bullet("压缩包 —— zip / 7z / tar 等")
bullet("HTML —— 网页文件，可以在沙箱里预览")
bullet("代码 —— js / ts / py / json 等")
bullet("其他 —— 剩下的")

para("还有两个开关：")
bullet("「只看本会话文件」—— 过滤掉历史遗留，只看这次跑出来的")
bullet("「筛选」—— 按修改时间等条件再收窄")

h2("5.2 文件网格")
para("每个文件一张卡片：缩略图 + 类型徽章 + 文件名 + 所在路径。")
bullet("图片、视频、PDF、HTML 都会出真实缩略图")
bullet("卡片右上角的徽章告诉你这是什么类型")
bullet("底部路径帮你确认是哪个目录下的同名文件")
shot(os.path.join(PROD, "02-文件网格.png"), "图 5-2  文件网格：缩略图就是内容本身")

h2("5.3 预览")
para("点卡片的缩略图，右侧弹出预览器：")
bullet("上边显示文件名和路径")
bullet("「N / 总数」表示这是第几张，左右箭头翻页")
bullet("「@ 引用到输入框」—— 把文件直接引用到对话里")
bullet("「在标签页打开」—— 大窗口看，不挡右侧栏")
bullet("下载按钮把文件存回本地")
bullet("底部缩略图条可以快速跳到别的图")
shot(os.path.join(PROD, "03-预览.png"), "图 5-3  预览器：翻页、缩放、引用到对话")

h2("5.4 文件操作")
para("卡片右下角的「⋯」点开是完整操作菜单：")
bullet("预览 / 播放")
bullet("引用到输入框 —— 文件路径直接进对话")
bullet("移到文件夹… / 复制到…")
bullet("复制文件 —— 进系统剪贴板，可以粘到其他软件")
bullet("复制文件地址 —— 复制完整路径")
bullet("重命名")
bullet("在资源管理器中打开 —— 跳到 Windows 文件夹")
bullet("用系统应用打开 —— 用你默认的软件打开")
bullet("删除（红色，不可恢复）")
shot(os.path.join(PROD, "04-文件操作.png"), "图 5-4  完整操作菜单，右键一样能调出来")

# 6
h1("6. 三个最有用的用法")

h2("6.1 把文件丢给 AI")
para("以前要复制文件路径再粘贴。现在：", bold=True)
bullet("找到文件 → 点「⋯」→「引用到输入框」")
bullet("文件路径直接进输入框，接着写你要让它干什么")
para("图片、文档、代码都行，不用先打开再复制。")

h2("6.2 只看这次跑出来的文件")
para("AI 跑完一轮可能生成几十个文件，混在历史里找不着。")
bullet("点「只看本会话文件」")
bullet("瞬间只剩这次的结果")

h2("6.3 批量整理")
para("同一个目录下的文件可以直接在插件里改名、移动：")
bullet("点「⋯」→「重命名」就地改")
bullet("「移到文件夹…」可以把文件挪到别处")
bullet("「复制文件地址」拿来批量处理很方便")

# 7
h1("7. 常见问题")

h2("装完左侧没有「文件管理」？")
para("**这是正常的。** 文件管理的入口在右侧栏，不在左侧主菜单。", bold=True)
bullet("按 Ctrl + Alt + B 展开右侧栏")
bullet("看右侧栏顶部有没有「文件管理」标签")
bullet("还是没有就完全退出 DSH 再重开（托盘右键 → 退出）")

h2("右侧栏没有「文件管理」标签？")
bullet("回插件市场确认卡片显示「已安装」而不是「安装」")
bullet("插件装了但没启用 —— 在插件市场点「启用」")

h2("插件市场里搜不到？")
bullet("搜索词用「文件管理」，不要只搜「文件」")
bullet("或者搜英文「File Manager」")
bullet("点搜索框右边的刷新按钮")

h2("点「安装」一直转圈？")
bullet("检查能否访问 npmjs.com 和 github.com")
bullet("关掉 VPN / 代理再试")

h2("看不到缩略图，全是图标？")
bullet("等扫描完 —— 文件多的时候要几秒")
bullet("素材特别大的话，缩略图生成会慢一些")
bullet("把缩略图滑块调小一点会更快")

h2("文件太多，打开很卡？")
bullet("点「只看本会话文件」先过滤")
bullet("用搜索框直接找")
bullet("关掉不用的文件类型标签")

h2("删掉的文件能找回吗？")
para("**不能。删除是不可恢复的。** 重要文件先点「复制文件」备份一份。", bold=True)

h2("数据存哪？")
para("插件只读你工作区里的文件，不上传、不联网。所有操作都在你本机完成。", bold=True)

# 8
h1("8. 卸载")
bullet("插件市场 → 找到「文件管理」→ 卸载")
bullet("或者直接删 ...\\node_modules\\dsh-vyra-file-manager 文件夹")
para("卸载不会删除你的文件，只是移除浏览界面。")

p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
r = p.add_run("本教程随插件一起分发 · 仅供个人使用，禁止商用转卖")
r.font.size = Pt(8.5)
r.font.color.rgb = RGBColor(0x99, 0x99, 0x99)
r.font.name = "微软雅黑"

doc.save(OUT)
print("OK", os.path.getsize(OUT))
