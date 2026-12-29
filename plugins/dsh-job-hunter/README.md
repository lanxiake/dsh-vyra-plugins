# dsh-job-hunter · 求职侦探

把一次完整的求职调研跑成 DSH 标准管线的 skill 插件：

**读简历 → 采集求职约束 → 四路并行子代理调研 → 带来源 URL 与行动清单的方案报告。**

适用于：找工作、跳槽、简历分析、目标城市就业政策调研、远程/驻外机会挖掘、offer 对比。

## 它解决什么问题

让通用模型「帮我找找工作」通常得到一堆正确而无用的空话。job-hunter 把实战验证过的调研纪律固化成 SOP：

- **约束先行**：8 个标准题一次问清目标城市、家/通勤、社保连续性、薪资底线、政策补贴诉求——这些才是决定答案的变量；
- **四路并行**：政策核实 / 岗位公司 / 远程驻外 / 本地市场，4 个 subagent 一条消息同时出发（并发上限 8，正好）；
- **结论可溯**：每条关键结论带来源 URL 与发文年份；政策类给可核实的咨询电话；查不到就写「未查到」，禁止编造；
- **数据交叉**：薪资/政策类至少两个来源交叉，冲突时并列呈现，不擅自仲裁；
- **反爬自洽**：BOSS 直聘/拉勾/看准等反爬平台不硬抓，产出「平台 + 搜索词 + 筛选条件」交用户自查；
- **降级有序**：web_search 故障时走 web_fetch 直抓官方站点的降级链，全链失效则如实标注。

## 安装

```sh
dsh plugin add dsh-job-hunter
```

或从插件市场安装（dshmarket / dshopen）。安装后 skill 目录里出现 `job-hunter`，会话里直接说「帮我调研换工作 / 分析我的简历」即可触发。

## 流程总览

```
阶段0 读简历（office 技能解析 docx/pdf）→ 产出结构化「画像」
阶段1 约束采集（ask_user_question 八题）→ 写入 runtime memory
阶段2 四路并行调研（policy / jobs / remote / local 四个 subagent）
阶段3 汇总报告（九节模板，附录B「未查到与存疑清单」必填）
阶段4 收尾归档（报告落盘 + present + memory 更新）
```

详细 SOP 见 `skills/job-hunter/SKILL.md` 与 `skills/job-hunter/references/`（约束题集、四路调研 playbook、报告模板、降级链）。

## 文件结构

```
dsh-job-hunter/
├── lib/index.js               # 宿主半边：注册 skill（零依赖）
├── skills/job-hunter/SKILL.md # skill 主体（五阶段 SOP）
├── skills/job-hunter/references/
│   ├── constraints.md         # 八题约束题集 + 画像 schema + memory 模板
│   ├── research-playbook.md   # 四路并行调研 SOP（含每路输出契约）
│   ├── report-template.md     # 九节报告模板
│   └── fallbacks.md           # 降级链、反爬应对、数据交叉与编造红线
├── locale/zh.json, en.json    # 插件管理器显示元数据
├── docs/DETAIL.md             # 插件详情页
└── cordis.patch.yml           # 挂载层（inject: [skills]）
```

## 隐私

skill 只包含流程指令，不含任何网络调用与凭据；简历内容只进入当次会话，是否写入 runtime memory 由流程明确标注（仅写入结构化求职约束，不写简历原文）。

## Roadmap

- **V0.1（当前）**：MVP skill 包——零代码管线，复用 DSH 自带能力。
- **V0.2**：工具插件——docx 结构化解析、报告自动落盘、岗位跟踪存储。
- **V0.3**：工作台面板——历史报告浏览、投递状态管理。

## License

MIT

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

![QQ 交流群二维码，群号 1121362543](./assets/qq-group.png)
