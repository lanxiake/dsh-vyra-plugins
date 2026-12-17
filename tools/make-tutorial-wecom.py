# wecom-bugfix-loop 安装与使用教程 docx
import os
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn

ROOT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\wecom"
OUT = os.path.join(ROOT, "wecom-workflow-loop-安装教程.docx")
COVER = os.path.join(ROOT, "product", "00-封面.png")

YEL = RGBColor(0xF7, 0xBE, 0x14)
ORANGE = RGBColor(0xFF, 0x5E, 0x18)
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
        r.font.color.rgb = ORANGE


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


def shot(path, cap, width=6.0):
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
if os.path.exists(COVER):
    doc.add_picture(COVER, width=Inches(4.2))
    doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER

t = doc.add_heading("wecom-workflow-loop", level=0)
for r in t.runs:
    r.font.name = "微软雅黑"
    r.font.color.rgb = ORANGE
para("企微表格驱动的团队任务闭环 · 安装与使用教程", bold=True)
para("版本：2.0.0    实测：wecom-cli 1.3.4 / Python 3.8+")

# ============ 架构图（开篇） ============
h1("业务架构")
para("先看整个系统由什么组成、怎么协作，再看具体怎么装。", bold=True)
shot(os.path.join(ROOT, "product", "01-业务架构.png"),
     "图 0-1  业务架构：任务来源 → 执行引擎 → 自动化 → 产出", width=6.4)
para("")
para("四层结构，从下往上看：", bold=True)
bullet("任务来源（蓝）—— 缺陷、需求、优化、日常，都从表格里的一条记录开始")
bullet("执行引擎（黄）—— 六阶段状态机，每阶段有硬判据，判据不过不进下一步")
bullet("自动化（绿）—— 三个定时任务：09:00 巡检、17:30 日报、周五 17:30 周报")
bullet("产出（橙）—— 巡检报告、日报、周报、状态回填")
para("")
para("右侧的橙色回路是「回填 + 读回」：阶段 6 写完表格后必须另起一次读回确认，", bold=True)
para("才回到任务来源，形成真正的闭环。", bold=True)
para("黄色区域里那条「三条铁律」是整个引擎的约束内核，后面第 4 章会逐条讲。", bold=True)

# ============ 原理图 ============
h1("工作原理：一天的闭环")
para("上面是静态结构，这张是动态流程 —— 一天从天亮到天黑，系统在干什么。", bold=True)
shot(os.path.join(ROOT, "product", "01-工作原理.png"),
     "图 0-2  工作原理：巡检 → 六阶段 → 日报 → 周报 → 次日再巡检", width=6.4)
para("")
para("一条时间轴，四段动作：", bold=True)
bullet("① 09:00 开工巡检（自动，只读）—— 扫全表，分出待处理 / 超期 / 无人认领，产出巡检报告")
bullet("② 白天 任务闭环（人来确认关键节点）—— 每条任务走六阶段，回填必须独立读回")
bullet("③ 17:30 自动日报（只读）—— 今日完成 / 今日新增 / 当前在办 / 明日计划")
bullet("④ 周五 17:30 自动周报（只读）—— 本周成果 / 按人统计 / 按类型统计 / 每日节奏")
para("")
para("右侧橙色箭头是跨日回路：产出回到表格，第二天再巡检时又能读到。", bold=True)
para("")
para("为什么这样设计：", bold=True)
bullet("巡检只读不写 —— 定时任务自动改业务数据风险太大，脚本一出 bug 就污染表格")
bullet("日报周报都是只读统计 —— 纯看数据，不可能因为自动生成报告而改坏东西")
bullet("回填永远走人工确认 —— 唯一会写表格的环节，必须有人点头")

# ============ 0 ============
h1("0. 先看这里（1 分钟）")
para("这是一套「AI 处理工作单」的闭环流程，不是普通软件。", bold=True)
bullet("它把「表格里一条 bug」变成「已修复 + 已验证 + 已回填」的完整闭环")
bullet("六阶段，每阶段有硬判据；判据不过，状态机直接拒绝进入下一步")
bullet("附带全部源码脚本，可以改成飞书表格 / Jira / 本地文件来用")
para("")
para("两类人适合用：", bold=True)
bullet("有企微智能表格做缺陷跟踪的团队 → 直接当技能用")
bullet("想让 AI 自动化任何「外部系统派单」的人 → 抄 GUIDE.md 的方法论")
para("")
para("⚠ 脚本自检不需要企微账号，装完就能验证逻辑；真跑业务需要企微授权。", bold=True)

# ============ 1 ============
h1("1. 环境准备")

h2("1.1 需要什么")
bullet("Python 3.8+（脚本只用标准库，不用 pip install 任何东西）")
bullet("Node.js（用来装 wecom-cli）")
bullet("企业微信账号 + 一个有智能表格的企业")

h2("1.2 检查 Python")
code("python --version")
para("低于 3.8 就到 python.org 装新版。")

h2("1.3 安装 wecom-cli")
code("npm install -g @wecom/cli")
code("wecom-cli --version")
para("应输出类似：wecom-cli 1.3.4 (wecom 2026-09-23T11:47:44Z f9b2815)")
para("Windows 上如果提示找不到命令，可执行文件在 %APPDATA%\\npm\\wecom-cli.exe。", bold=True)

# ============ 2 ============
h1("2. 授权（必须人来做）")
para("授权是扫码，AI 做不了，需要你本人操作。", bold=True)

h2("2.1 发起扫码")
code("wecom-cli auth init")
para("会自动打开浏览器显示二维码。用企业微信扫码确认。")

h2("2.2 无头环境 / AI 代理执行时")
para("如果是在服务器或 AI 终端里跑，用这条把二维码存成图片：")
code("wecom-cli auth init --noninteractive --no-browser --output-qrcode qr.png")
para("然后打开 qr.png 扫码即可（或把图片路径交给 AI，它会转达给你）。")

h2("2.3 确认授权成功")
code("wecom-cli auth show --status")
para("输出 authorized 就对了。授权状态存在本机，重启电脑也不用重扫。", bold=True)
para("")

h2("2.4 如果报 851008")
para("说明机器人缺少「文档」能力。报错里会给一个申请链接，", bold=True)
para("把它原样发给企业微信管理员申请，通过后重新 auth show 确认。", bold=True)

# ============ 3 ============
h1("3. 安装本技能")

h2("3.1 放技能文件")
para("把 wecom-workflow-loop 整个文件夹放到：")
code("%USERPROFILE%\\.dsh\\skills\\wecom-workflow-loop\\")
para("macOS / Linux：~/.dsh/skills/wecom-workflow-loop/")
para("目录结构应该是：")
code("wecom-workflow-loop/\n  SKILL.md\n  GUIDE.md\n  README.md\n  references/wecom-cli.md\n  scripts/verify.py\n  scripts/sheet.py\n  scripts/backfill.py\n  scripts/patrol.py\n  scripts/report.py\n  scripts/schedule.py\n  scripts/selftest.py\n  scripts/test_patrol_report.py")

h2("3.2 验证脚本可用（不需要企微账号）")
para("进入技能目录，跑自检：")
code("cd %USERPROFILE%\\.dsh\\skills\\wecom-workflow-loop")
code("python scripts/selftest.py")
para("应看到 18 项 PASS、0 项 FAIL。", bold=True)
para("这一步验证的是逻辑：判空、顺序约束、白名单都会被测一遍。", bold=True)

# ============ 4 ============
h1("4. 跑第一条任务")
para("下面以「处理一条任务」为例。缺陷、需求、优化走的都是这六步，只是内容不同。", bold=True)

h2("4.1 初始化工作区")
code("python scripts/verify.py init --work .work")

h2("4.2 阶段 0：环境自检")
code("python scripts/verify.py check --work .work --n 0 --set cli_installed=1 --set authorized=1 --set target_readable=1")

h2("4.3 阶段 1：拉取 bug 记录")
para("先把表格链接准备好（例子）：")
code('set URL=https://doc.weixin.qq.com/smartsheet/s3_XXXX?scode=XXX&tab=<sheet_id>')
para("拉子表清单，看有哪些表和字段：")
code('python scripts/sheet.py sheets --docid "%URL%" -o sheets.json')
para("拉记录：")
code('python scripts/sheet.py pull --docid "%URL%" --sheet-id <sheet_id> -o records.json')
para("筛出还没处理的（该字段为空）：")
code('python scripts/sheet.py filter --in records.json --field 处理状态 --empty --show 标题')
para("输出会列出命中的记录，并额外列出「看起来像但不满足」的行供你核对。", bold=True)
code("python scripts/verify.py check --work .work --n 1 --set record_id=1 --set field_values=1")

h2("4.4 阶段 2-5：适配 / 修复 / 验证 / 部署")
para("这四步按你自己项目的实际情况做。每步做完置位判据：")
code("python scripts/verify.py check --work .work --n 2 --set test_cmd=1 --set deploy_channel=1 --set verify_mechanism=1")
code("python scripts/verify.py check --work .work --n 3 --set sibling_checked=1 --set local_build=1")
code("python scripts/verify.py check --work .work --n 4 --set behavior_asserted=1 --set red_proven=1 --set negative_control=1")
code("python scripts/verify.py check --work .work --n 5 --set explicitly_triggered=1 --set effect_confirmed=1")

h2("4.5 阶段 6：回填表格")
para("先干跑看 payload：")
code('python scripts/backfill.py --docid "%URL%" --sheet-id <sheet_id> --record-id recXXX --set "处理状态=已修复" --allow 处理状态 --dry-run')
para("确认无误后真写（写完会自动读回验证）：")
code('python scripts/backfill.py --docid "%URL%" --sheet-id <sheet_id> --record-id recXXX --set "处理状态=已修复" --allow 处理状态')
para("读回通过会打印 update_time 变化 + 每个字段的新值。", bold=True)

h2("4.6 查看整体进度")
code("python scripts/verify.py status --work .work")

# ============ 5 ============
h1("5. 定时巡检 + 日报周报")

para("这是本技能的另一半：不用人催，自己定时干活。", bold=True)
para("三个任务，默认时间就是你需要的：", bold=True)
para("")
bullet("巡检 —— 每天 09:00（工作日）：扫表格，列出待处理 / 超期 / 无人认领")
bullet("日报 —— 每天 17:30（工作日）：统计当日完成与新增，生成日报")
bullet("周报 —— 每周五 17:30：统计本周完成与新增，生成周报")

h2("5.1 先手动跑一次（确认能用）")
para("巡检（只读，不会动表格）：")
code('python scripts/patrol.py --docid "%URL%" --sheet-id <sheet_id> --md patrol/today.md')
para("日报（默认统计今天）：")
code('python scripts/report.py --docid "%URL%" --sheet-id <sheet_id> --kind daily')
para("周报（默认统计本周一至今）：")
code('python scripts/report.py --docid "%URL%" --sheet-id <sheet_id> --kind weekly')
para("产出都是 Markdown，可以直接贴群、贴文档。", bold=True)

h2("5.2 挂成定时任务（三种方式，选一种）")

para("方式一：DSH 内置定时任务（推荐）", bold=True)
para("如果你在用 DSH，直接跟 AI 说：")
code("帮我建三个定时任务：\n1. 工作日 9:00 巡检 wecom-workflow-loop\n2. 工作日 17:30 生成日报\n3. 每周五 17:30 生成周报")
para("对应的 rrule：")
code("巡检  FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0\n日报  FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=17;BYMINUTE=30\n周报  FREQ=WEEKLY;BYDAY=FR;BYHOUR=17;BYMINUTE=30")

para("方式二：Windows 任务计划程序", bold=True)
code("python scripts/schedule.py --docid \"%URL%\" --sheet-id <sheet_id> --install-windows")
para("会生成 tasks/patrol.bat、tasks/daily.bat、tasks/weekly.bat，并打印 schtasks 注册命令。")
para("复制那几条命令到 CMD 里执行即可。验证：")
code('schtasks /query /tn "WecomWorkflow-patrol"')
para("想立刻测一次：")
code('schtasks /run /tn "WecomWorkflow-patrol"')

para("方式三：Linux / macOS cron", bold=True)
code("python scripts/schedule.py --docid \"%URL%\" --sheet-id <sheet_id> --print-cron")
para("会打印三行 crontab，粘贴到 crontab -e 里。注意顶部要加：")
code("PATH=/usr/local/bin:/usr/bin:/bin\nPYTHONIOENCODING=utf-8")

h2("5.3 让 AI 补全报告")
para("report.py 生成的是「事实骨架」——完成了什么、新增了什么。", bold=True)
para("「下周计划」「风险预警」这类需要判断的部分，交给 AI 补：")
code("这是本周的自动化周报：<粘贴内容>。请：\n1. 补「下周计划」，基于当前在办项推断\n2. 标出有风险的任务（超期、无人认领、反复延期）\n3. 保持原有数据不变，只增补")

h2("5.4 为什么巡检不自动改表格")
para("巡检只读，产出报告后由人确认。", bold=True)
para("定时任务自动写业务数据，一旦脚本有问题就会污染表格，而且很难追溯。", bold=True)
para("回填状态这一步，永远走人工确认 + backfill.py。", bold=True)

# ============ 6 ============
h1("6. 八个脚本各管什么")

h2("6.1 verify.py —— 状态机")
bullet("管顺序：阶段没做完，后面的 check 直接退出码 2")
bullet("管判据：必须 --set key=1 显式声明，不会自动通过")
bullet("管审计：证据文件不在，stage 命令会显示 ✗")
para("核心逻辑就一个 STAGES 常量，改它就能换成你的流程。", bold=True)

h2("6.2 sheet.py —— 读表格")
bullet("sheets：列子表和字段定义")
bullet("pull：拉记录（自动落盘）")
bullet("filter：筛选 + 交叉核对")
para("已处理好三个坑：分页、BOM 编码、四种「空」的判断。", bold=True)

h2("6.3 backfill.py —— 写表格")
bullet("白名单：--allow 之外的字段直接拒绝")
bullet("自快照：写前先记 update_time")
bullet("自读回：写完 sleep 1.5s 重新拉，值不对就报错")

h2("6.4 patrol.py —— 定时巡检")
bullet("分类：待处理 / 在办 / 超期 / 无人认领 / 完成 / 取消")
bullet("只读：绝不写表格")
bullet("有待办时退出码 1，方便定时任务判断「需要人看」")

h2("6.5 report.py —— 日报周报")
bullet("日报：今日完成 + 今日新增 + 当前在办")
bullet("周报：本周成果 + 按人统计 + 按类型统计 + 每日节奏")
bullet("产出 Markdown，可直接贴群")

h2("6.6 schedule.py —— 定时配置")
bullet("打印 crontab 行 / DSH rrule / Windows schtasks 命令")
bullet("三种环境任选，脚本本身不挑")

h2("6.7 selftest.py + test_patrol_report.py —— 自检")
bullet("共 40 项断言，不需要企微账号")
bullet("验证判空、顺序约束、白名单、分类、统计")

# ============ 7 ============
h1("7. 换成你自己的场景")

para("这套东西真正值钱的是方法论，不是企微。想迁移到别的场景，读 GUIDE.md。", bold=True)

h2("6.1 改哪里")
para("只改两个地方：")
bullet("scripts/verify.py 里的 STAGES 常量（换成你的阶段和判据）")
bullet("scripts/sheet.py 里的 run() 和 load_records()（换成你的系统）")
para("backfill.py 和整套纪律一行都不用改。")

h2("6.2 现成的适配器")
para("GUIDE.md 第五节给了三个可以直接抄的例子：")
bullet("飞书多维表格（含完整 API 调用）")
bullet("GitHub Issues（用 gh 命令）")
bullet("本地 JSON 文件（零依赖，最适合练手）")

h2("6.3 设计你的阶段")
para("回答四个问题就能画出状态机：")
bullet("状态源是什么？状态字段有哪些取值？")
bullet("从待办到完成要经过几个不可逆的动作？")
bullet("每个动作做完，用什么外部事实证明它成了？")
bullet("相邻两步之间，最容易出的静默错误是什么？")

# ============ 8 ============
h1("8. 常见问题")

h2("Q：wecom-cli 命令找不到？")
para("Windows 在 %APPDATA%\\npm\\wecom-cli.exe。脚本会自动找，手敲时用完整路径。")

h2("Q：表格链接要手工拆 ID 吗？")
para("不要。--docid 直接传完整 URL。拆错会报 400001 invalid file_id。", bold=True)

h2("Q：为什么筛「处理状态为空」结果不对？")
para("企微的「空」有四种：键不存在、[]、null、\"\"。自己写 len(v)==0 会在键不存在时崩溃。", bold=True)
para("用脚本里的 vals_len()，四种都兜住了。")

h2("Q：写完读回，update_time 没变化？")
para("可能是写得太快（脚本已 sleep 1.5s），也可能真没写进去。以值的比对为准。", bold=True)

h2("Q：报 Unexpected UTF-8 BOM？")
para("PowerShell 的 Set-Content -Encoding UTF8 会写 BOM。读文件要用 utf-8-sig。", bold=True)
para("脚本已经全部用 utf-8-sig 读了。")

h2("Q：控制台中文乱码？")
para("设环境变量 PYTHONIOENCODING=utf-8。脚本内部已设，手跑别的命令时注意。")

h2("Q：能不用企微吗？")
para("能。verify.py 和整条方法论都不绑定企微，见 GUIDE.md 第五节。", bold=True)

h2("Q：selftest 全过但真跑失败？")
para("selftest 只验逻辑不连网。真跑失败看 references/wecom-cli.md 第六节的故障速查表。")

# ============ 9 ============
h1("9. 文件清单")
para("")
code("wecom-workflow-loop/\n  SKILL.md                 六阶段 + 定时任务（AI 读这个干活）\n  GUIDE.md                 原理与迁移指南（人读这个搭自己的）\n  README.md                快速开始\n  references/wecom-cli.md  CLI 命令全集 + 故障速查\n  scripts/verify.py        状态机\n  scripts/sheet.py         读表格\n  scripts/backfill.py      写表格\n  scripts/patrol.py        定时巡检（只读）\n  scripts/report.py        日报 / 周报\n  scripts/schedule.py      定时任务配置\n  scripts/selftest.py      自检（无需账号，22 项）\n  scripts/test_patrol_report.py  巡检与报告自检（18 项）")

p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
r = p.add_run("本教程随技能一起分发 · 仅供个人与团队内部使用")
r.font.size = Pt(8.5)
r.font.color.rgb = RGBColor(0x99, 0x99, 0x99)
r.font.name = "微软雅黑"

doc.save(OUT)
print("OK", os.path.getsize(OUT))
