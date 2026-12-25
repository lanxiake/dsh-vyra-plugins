# 晴海无人小岛 · 视觉重设计

> 状态：**已定稿并落地**——用户在 B / B′ / B″ 中选定 **B″（`concept-b2-sunny-beach.webp`）**，并补充两项交互需求：① DSH 菜单在屏幕底部像 Windows / macOS Dock 一样单排展示、可展开成多排；② 运行中的 Agent 会话与常见状态用画面里的道具具现化展示。实施与验证结果见文末「7. 定稿与落地」。
>
> **v0.7「海岛慢生活」补充（最新视觉基准）**：后续在 `docs/island-redesign/` 新增了生活场景原型图 v1→v6，用户在 v6（`prototype-island-life-v6.webp`）确认后落地：镂空花架工位 + 椅子、全息投影屏、潮汐风车信息塔、海边厨房、钓鱼栈桥、吊床/躺椅/篝火区、木栈道；移除天空之城，只保留晴海小岛与玻璃海；本地时段 + DSH 深色主题驱动昼夜、银河星座与暖灯。本文档下文的 A 字告示牌 / 云上书房 / Dock 13 项等内容为 v0.4–v0.6 历史记录，v0.7 现状以插件根目录 `README.md` 与 `prototype/README.md` 为准。
>
> **v0.14–v0.15 进展**：v0.14 完成夜景重做（球体月亮 + 银河云带贴图）、跟随镜头旋转缩放（最近 1 m）、全岛及环岛浅水可行走，并出 4 座新建筑概念（`v14-buildings-proposal.md`）；v0.15 按用户批准落地 **B 案「沙丘观星木阁」**（`v15-stargazer-pavilion.md`），场景现有 15 个物件，A/C/D 三座仍待审批。v0.16 夜景重绘：月亮缩到 0.59 倍改为绘本风奶油月亮 + 暖色月晕，银河弃用噪声贴图改为插画式柔和星带（`v16-moon-milkyway-style.md`）。

## 1. 现状诊断（旧版 `shots/island.png`）

| 问题 | 具体表现 |
|---|---|
| 构图太满 | 大树、书架、告示牌、推车、两座传送门、棕榈、吊床全挤在岛心，天际线被顶栏压住；天空只剩顶部一条，海只是背景带 → 「像玩具陈列台」，不像「在海边」 |
| 色彩偏吵 | 草绿、暖黄饱和度高、明暗对比强；当背景板盯久了容易累 |
| 工位没有主角感 | 工作台缩在树后，台灯和漂流瓶挡在前面，看不到「这是我的海边工位」 |
| 动效偏多 | 篝火、蝴蝶、鱼跃、海鸥、灯笼齐上，作为「背景板」干扰太大 |
| 物件各自为政 | 12 个交互物 = 12 件家具摆在草地上，缺少「区」的概念 |

## 2. 设计原则（按「打工人看一天的背景板」定）

1. **构图先服务留白**：机位放低拉远，海平线落在画面上部 1/3～2/5，天空 + 海面占 55～60%，岛占下方 40% 左右。
2. **降饱和、提明度**：天青 / 薄荷青 / 米白 / 浅木色为主，珊瑚橙只做小面积点睛（台灯罩、遮阳伞边、救生圈、小旗）；草绿换成柔和的嫩绿。
3. **一个主角，两个配角**：树荫下的海边工位是主角；椰林吊床、潮池是配角；书架 / 工具板 / 工具箱收进同一个「树屋书架 / 木工作台」，不再一件件摊开。
4. **动静克制**：海鸥 2～3 只、蝴蝶少量、水面慢波纹 + 碎光；篝火 / 灯笼这类高干扰元素移除或改暖光小灯；Bloom 调低、阴影更柔。
5. **交互入口一个不能少**：10 个能力入口 + 2 座传送门，按「工位区 / 收纳区 / 休息区 / 摊车 / 潮池 / 海之门」重新落位。

## 3. 三个方向

| 方案 | 时间与气质 | 画面关键词 | 优势 | 实现成本 |
|---|---|---|---|---|
| **A 海风工位** | 上午 10 点 · 清透晴海 | 大圆冠树 + 树荫下的木工位（笔电 / 台灯 / 冰柠檬水 / 漂流瓶）、右侧椰林吊床、木栈桥 + 小木船、潮池 | 最贴合「晴海无人小岛」这个名字，旧版元素可复用最多 | 中 |
| **B 海上露台** | 正午 · 极简留白 | 奶白木露台架在玻璃浅海上，书桌 + 奶油色遮阳伞 + 小推车；右侧细长沙洲两棵椰树 + 吊床；远处灯塔小岛 | 天空海面最大、最安静，**最像「背景板」**，也最直接「在海边上班」 | 中（需新增水上露台 + 清透浅海） |
| **C 午后潮汐湾** | 下午 4 点 · 暖金时刻 | 月牙湾白沙滩、亚麻帘开放式小屋（工位在屋里）、木栈道、圆形潮池、椰林吊床、水里两座发光圆环传送门、帆船 | 氛围最足、最有「下班后的松弛感」 | 高（黄昏灯光 + 小屋 + 月牙地形） |

概念图：

- A：`concept-a-seabreeze-desk.webp`
- B：`concept-b-sea-terrace.webp`
- C：`concept-c-tide-cove.webp`

**建议**：以 **B（海上露台）** 为主方向——留白、呼吸感、海天占比最大，最像「上班时挂在旁边的背景板」；若想保留「岛 + 大树」的鲸屋味，选 **A**；想要暖调治愈感选 **C**。

## 4. 确认后要动的东西（实施清单）

- `scenes.js` 的 `island` 条目：`theme`（背景 / 雾 / 半球光 / 主光方向与颜色 / 补光）、`bounds`、`spawn`、`camera`、`lifeSpots`、12 个物件的 `position / rotation / stand / labelOffset`。
- `prefabs/island.js`：岛体轮廓与沙滩弧线、草坡、主树、椰子树、栈桥与木船 / 露台、潮池、云、海鸥（数量减）、蝴蝶、鱼跃（频率降）、水面着色（浅→深渐变 + 慢波纹 + 碎光）、岸线白沫。
- 背景板约束：去掉篝火 / 灯笼；Bloom 强度下调；阴影更柔；草地饱和度下调。
- 物件收纳：书架 + 工具板 + 工具箱并进「树屋书架 / 木工作台」一带；两座传送门 = 浅水里的「海之门」圆环。
- 验收：`prototype/test/glass-water.e2e.mjs` 同步选择器（`.label[data-id="portal-sea"]` 等）+ 新截图（`shots/island-*`）+ 真机 e2e `test/dsh-desktop.e2e.mjs` 复跑。

## 5. 生图提示词（seedream 5.5，1600×900，3/4 俯视游戏截图）

### A 海风工位

> 清晨十点的晴朗海面，一座被称作「晴海无人小岛」的治愈系小岛，3/4 俯视视角的 3D 游戏画面截图。画面上半部分是清透的浅蓝天空和几朵蓬松的白云，天空占画面约三分之一，中景是一望无际的青绿色清澈大海，远处有几座淡青色小岛剪影，海平线在画面中上部。画面左侧偏中是一棵圆润饱满的大树，树冠像一把大伞投下柔和树荫，树下有一张浅色木质工作台：一台打开的笔记本电脑、一盏散发暖光的小台灯、一杯冰柠檬水、一个漂流瓶，工作台搭在缓缓伸出的木栈台上，旁边立着一块小木告示牌。画面右侧，两棵细高的椰子树之间挂着一张奶白色吊床，沙滩上插着一把奶白色遮阳伞，前景是干净的米白色沙滩、几块礁石和一个清透的小潮池，池里有几条小鱼；右边一条低矮的木栈桥伸进清澈见底的浅海，系着一只奶白色小木船。浅水区是从透明薄荷绿过渡到青蓝的渐变，阳光在水面洒下碎金般的粼粼波光，岸边有一圈细细的白色浪花，几只海鸥在远处飞。整体配色为天青蓝、薄荷青、米白、浅木色，加一点珊瑚橙色点缀，画面通透、安宁、有海风感，留白多，不拥挤，柔和软阴影与轻微泛光，无 UI、无文字、无水印。

### B 海上露台

> 正午的晴朗浅海，一座建在清澈海面上的极简奶白色木质露台，3/4 俯视视角的 3D 游戏画面截图。画面上半部分是干净的浅天蓝到奶白的渐变天空和几朵柔软的白云，海平线位于画面中部偏上，远处只有一座带红白灯塔的极小孤岛，画面大留白。画面下半部分是清透见底、透出细碎水波光斑的薄荷色浅海，一座刷成奶白色的木平台架在浅水里，平台上有一张浅木色书桌：笔记本电脑、暖光台灯、一杯玻璃杯装的冰饮，桌边一把木椅，头顶撑着一把奶油色遮阳伞；平台左侧有一辆放着书本与暖光小灯笼的小推车，右侧一截细长沙洲上两棵纤细的椰子树之间挂着米色吊床。阳光在水面打出柔和的碎光，海鸥飞过，水底隐约可见细沙。配色极简：奶白、薄荷青、浅木色，仅用一点珊瑚橙点缀，安静、干净、松弛、高级度假感，像一块可以长时间看着放空的背景板，柔和软阴影与轻微泛光，无 UI、无文字、无水印。

### C 午后潮汐湾

> 下午四点的金色阳光，一座月牙形白色沙滩环抱的潮汐小湾，治愈系低多边形 3D 游戏画面，3/4 俯视视角。天空是从淡桃色到浅蓝的渐变，飘着几朵被阳光镶上金边的云，太阳低低地挂在海平线上方，海面铺开一条闪亮的金色光路。弧形白沙滩围着一湾清透的绿松石色浅水，水里有一个圆形潮池，海星和几条小鱼清晰可见，一条木栈道沿着沙滩蜿蜒；沙滩左侧有一座四面通透的开放式小屋，奶白色亚麻帘被海风轻轻吹起，屋里是一张木书桌（笔记本电脑、暖光台灯、书和一杯茶）；右侧是一片椰子林，林间挂着吊床，沙滩上有遮阳伞和沙滩垫；浅水里立着两座圆环形的传送门，一座泛着天蓝色微光，一座泛着青绿色微光；远处海湾里停着一只白帆船。光线温暖柔和，长长的影子投在沙滩上，整体暖调、松弛、治愈、宁静，柔和软阴影与轻微泛光，无 UI、无文字、无水印。

## 6. B′ 修订版（用户确认 B 后补充的调整）

用户调整要求：

1. **远处全是开阔大海**，没有常驻岛屿/灯塔；**偶尔出现**景物与动物（远处帆船缓慢驶过、鲸鱼喷水、海鸥群飞过、鱼跃）。
2. **近处沙滩更大**，铺满画面下方与前景。
3. **沙滩附近布置办公场所和用品**（书桌+遮阳伞、书架、洞洞板工具墙、告示牌、工具箱、小推车、潮池鱼缸）→ **映射成菜单，可整体收起/折叠**（顶栏新增「工位：展开 / 收起」开关，折叠后只剩纯海滩背景，入口名牌同步隐藏）。
4. **小鱼、小虾、贝壳、海星**：潮池与浅水里有小鱼、小虾，沙滩上散落贝壳、海星、鹅卵石。

两张修订概念图（seedream 5.5，1600×900）：

- `concept-b1-beach-workspace.webp`：B′ 主推 —— 画面上部 1/3 天空+云+太阳光晕；海平线中上部，远海一只小帆船 + 几只海鸥；前景大沙滩；左中「海边工位」集群（遮阳伞+书桌+书架+洞洞板+告示牌+工具箱+小推车）；右侧两棵椰树间吊床；右下角潮池（小鱼、小虾、贝壳）+ 沙面贝壳海星。
- `concept-b2-sunny-beach.webp`：B″ 变体 —— 海面占比更大（约一半画面），沙滩退到左下；工位更集中；右侧椰树吊床延伸出画面；浅水边有小鱼群，沙面贝壳/海星更多；远海帆船 + 鲸鱼喷水 + 海鸥。

生图提示词（B′，对应 `concept-b1-beach-workspace.webp`）：

> 正午晴朗的晴天，治愈系低多边形（low-poly）3D 游戏画面截图，3/4 俯视视角。画面上方约三分之一是干净通透的浅蓝天空、几朵柔软的白云和柔和的太阳光晕；海平线横贯画面中上部，远处是一望无际的开阔大海，没有大岛，只有远处海面上一只小小的白色帆船和几只低飞的海鸥。画面中下部是一片宽阔的米白色大沙滩，沙滩缓缓延伸到画面底部；沙滩靠左中位置是一处海边工位：浅木色书桌（打开的笔记本电脑、暖光小台灯、一杯冰饮、一个漂流瓶），头顶撑着一把奶油色带珊瑚橙边的遮阳伞；旁边有一座装满彩色书本的矮书架、木架子上的洞洞板工具墙、一块软木告示牌、一只小木工具箱、一辆放着玻璃罐和小招牌的木质小推车；沙滩右侧两棵细高的椰子树之间挂着一张米白色吊床。沙滩右下角有一汪清透的圆形潮池，水里能看见几条小鱼、小虾和贝壳，潮池边散落着贝壳、海星和鹅卵石；沙滩背后的沙丘上长着柔和的嫩绿色草丛和野花。整体色调天青、薄荷青、米白、浅木色，珊瑚橙小面积点缀，画面通透、安静、松弛、留白多，柔和软阴影与轻微泛光，无 UI、无文字、无水印。

生图提示词（B″，对应 `concept-b2-sunny-beach.webp`）：

> 晴朗上午的海边，治愈系低多边形（low-poly）3D 游戏画面截图，3/4 俯视视角，机位略高、画面安静。画面上半部分是浅天蓝到奶白的渐变天空和几朵蓬松白云，海平线位于画面中部偏上；大片清透的薄荷青色大海从海平线一直铺到沙滩边，远处海面上一只小帆船缓缓驶过，更远处有一抹白色的鲸鱼喷水水雾，几只海鸥飞过。画面下半部分是一大片明亮的米白色沙滩，沙滩上靠左的位置摆着一组海边办公用品：一张木书桌（笔记本电脑、暖光台灯、冰饮、漂流瓶）、一把奶油色遮阳伞、矮书架、告示牌、洞洞板、小木工具箱和一辆木质小推车；沙滩右侧是一张系在两棵椰树间的米白色吊床，旁边沙地上的浅水里游着几条小鱼，沙滩上散落着贝壳、小海星和鹅卵石，还有两只小虾。整体色调天青、薄荷青、米白、浅木色，珊瑚橙点缀，松弛、美观、舒朗，留白充足，柔和软阴影与轻微泛光，无 UI、无文字、无水印。

## 7. 定稿与落地（B″ + Apple 风 Dock + 状态道具 + 即时响应）

### 7.1 画面落地对照（第二轮按 B″ 重新反解机位、整体重写）

| 画面元素（B″） | 代码位置 | 说明 |
|---|---|---|
| 机位反解：海平线约屏幕 35%，`O=(9.11,1.85,12.42)` | `scenes.js` island `camera{position:[16.45,3.0,26.09], target:[7.34,1.15,13.67]}`、`spawn{7.34,13.67}` | `scratch/solve-layout.mjs` 反解，pitch 6.85°；跟随模式 target = 角色，改 spawn 平移构图 |
| 通透渐变天空（天蓝→奶白→暖沙） | `prefabs/island.js` `makeSky()`（0.34→0.50 七个 stop）；太阳只留左上角 additive halo | 不再画太阳圆盘 |
| 低多边形碎面海（近景）+ 远海平面 | `prefabs/island/ocean.js` | 近景非索引三角碎面层 `NEAR`（0.92 步长，6 色 `FACET_PALETTE` 逐面顶点色 + 白浪/亮面/暗面随机）+ 480×480 远海；5 条光带 + 26 碎光 + 浪花圈/贴岸泡沫；泻湖内青绿染色 |
| 大沙滩 + 右侧泻湖（与外海相通） | `prefabs/island/terrain.js` | `ISLAND{cx:5.2,cz:16.2,rx:14.0,rz:9.4,waterY:-0.62}`、`POOL{x:14.2,z:13.4,rx:4.8,rz:2.2,floorY:-0.44,waterY:-0.06}`，泻湖底染绿松石色 |
| 浅木色工位集群（10 件，遮阳伞无名牌） | `scenes.js` island `objects`（`palette:'beach'`，`group:'office'`） | desk(7.53,19.37) / bottle / bookshelf(4.64,19.14) / memo(7.96,17.62) / fishtank(9.1,17.3) / pegboard(6.75,17.77) / cart(6.9,21.8) / lamp(6.87,19.7) / toolbox(10.27,20.42) / hammock(14.4,17.25)；`furniture.js`/`desk.js` 新增 `beach` 浅木配色分支 |
| 右侧两棵椰树 + 象牙白吊床 | `prefabs/island.js` palmNear(16.25,16.7) / palmFar(16.3,12.2)、`hammock` | 椰树改 7 节弯干 + 11 片羽状叶；吊床改象牙白布面 + 木撑杆/绳/枕头 |
| 新增道具：A 字状态牌 + 四轮木推车 | `prefabs/island/extras.js`（新文件）`createStatusSign()` / `createWagon()` | 状态牌 canvas 动态绘制（运行中/空闲、Agent N/M、任务 N、待办/完成、DSH · 鲸屋状态）；`extras` 挂在 `islandShell` |
| 泻湖小鱼（4 色）、小虾、贝壳/海星/鹅卵石/礁石/多肉 | `prefabs/island/critters.js`、`beach-props.js` | 鱼 `FISH_SCALE=1.75` 纺锤体+尾鳍+背鳍+胸鳍+白眼，巡游 + 运行中上浮气泡/涟漪；18 贝壳、4 海星、15 鹅卵石、10 礁石、8 多肉、4 沙草、3 木箱 |
| 远海偶发：远山剪影 / 云 / 海鸥 / 帆船 / 鲸鱼喷水 / 跃鱼 | `prefabs/island/scenery.js` | 5 座远山；云改纯白 MeshBasicMaterial（不再灰块）；海鸥 44s 一轮；帆船 90s；鲸鱼 busy 30s / 空闲 58s；喷水水珠 12 颗 |
| 两座传送门 | `scenes.js` island `portal` 天空之城(2.0,20.2) / `portal-sea` 玻璃海(10.4,13.6 泻湖水面) | 名牌仍为 `.label[data-id="portal-sea"]`，玻璃海 e2e 不变 |

### 7.2 Apple 风格底部 Dock（macOS 托盘 / Launchpad 多排）

- **图标体系**（`src/icons.js` 重写）：每个入口是一枚 48×48 圆角方形渐变「图标砖」——径向渐变底（系统蓝/绿/紫/橙/粉/黄/灰）+ 内描边高光 + 顶部玻璃反光 + 白色 2.5px 线性 glyph；`dockIconOf()` 按 `def.icon ?? def.capability ?? 'scene:${action.scene}'` 取图标（天空之城 / 玻璃海各有独立图标）。
- **托盘**（`prototype/index.html`）：毛玻璃胶囊 `rgba(255,255,255,.42) + blur(30px) saturate(180%)`，`inset 0 1px 0` 高光；状态胶囊（绿/灰圆点 + 文案）在左，工具胶囊（收起工位 / 展开）在右；分隔线 1×34。
- **单排**：12 个入口竖排图标+名称，悬停上浮 -3px、图标放大 1.08；徽标为 iOS 红渐变 + 白描边。
- **展开（Launchpad 风）**：点「展开 ▴」→ `#dock[data-expanded="true"]`，6 列网格卡片（12 项 = 2 行），每项显示副标题（`物件 · 功能`），底部显示操作提示；`aria-expanded` 同步。
- **统一视觉语言**：顶栏 `.brand/.btn`、名牌 `.label`、面板 `#panel`（`rgba(255,255,255,.78) + blur(34px)`、iOS 开关、系统蓝主按钮、iMessage 气泡）、`#toast` 全部重写为 iOS 毛玻璃 + 中性墨色 + 系统蓝/绿/红。

### 7.3 状态具现化（看画面就知道 DSH 在干什么）

| 道具 | 映射 | 实现 |
|---|---|---|
| A 字告示牌（画面左下） | 全局状态总览 | `extras.js`：`● 运行中 / ○ 空闲休息`、`Agent running/total`、`运行 N · 空闲 M`、`任务 N 进行中`、`待办 N · 完成 N`；状态变化时重绘 canvas 贴图 |
| 潮池小鱼（4 色） | 运行中的 Agent 会话 | `critters.js`：`running` → 上浮贴近水面巡游 + 气泡 + 涟漪；`idle` → 停靠在池边歇息点 |
| 台灯 | 是否有 Agent 在跑（`busy`） | `desk.js`：`busy` 全亮 + 暖光光晕 Sprite 放大；全空闲降到 28% 亮度并收缩光晕 |
| 笔记本屏幕 | 同上 | `desk.js`：canvas 128×80 滚动代码贴图（IDE 深色底 + 彩色代码行 + 行号 + 底部状态条闪烁）；`busy` 时滚动并亮（自发光 0.62），`idle` 时静止变暗（0.18） |
| 桌面小风扇 | 同上 | `desk.js`：`busy` 时叶片旋转（最高 14 rad/s），`idle` 停转 |
| 任务便签板 | 进行中任务数（`tasks.doing`） | `furniture.js` `memoBoard`：亮色「进行中」便签按数量逐张显示；Dock「任务便签」徽标同步 |
| 鲸鱼喷水 | 同上 | `scenery.js`：`busy` 30s 一轮，空闲 58s 一轮，水珠加高加大 |
| 「子 Agent」徽标 | 运行中的 Agent 数 | `main.js` `updateDockStatus()` → `setBadge('fishtank', n)` |
| Dock 状态胶囊 | 全局 | 圆点（运行中绿 / 空闲灰）+ `运行中 \| 空闲 · Agent N · 任务 M` |

### 7.4 交互与稳定性修复

- **点菜单即时响应**：`main.js` `handleObjectClick()` 改为先 `openPanel(def)` 再让角色 `walkTo(stand)` 并挥手示意（`options.instant === false` 才保留「走到才开」的旧行为）；`handleDockClick()` / 点大肥鱼同步；实测点 Dock「工作台」→ 面板 183ms 打开。
- **「退出鲸屋」真机点击无效修复**：根因是 DSH Windows 客户端顶部窗口拖拽带（`.mP3x-q_frame::before { app-region: drag }`）盖住 `.dsh-whale-room-exit`（top 14px），真实鼠标点击被 Electron 当作拖动窗口吞掉（CDP 点击不走 OS 命中测试所以自动化测不出来）。修复：`.dsh-whale-room-root` / `.dsh-whale-room-exit` / `.dsh-whale-room-launcher` 以及原型 `.topbar .btn` / `.label` / `.dock` / `#panel` / `.adapter-exit` 全部声明 `-webkit-app-region: no-drag`；同时把 `open` 状态提升为模块级 store（`overlayOpen` + `openListeners`），组件重挂载不会把「已退出」重置回打开。已用 Win32 `SetCursorPos + mouse_event` 在真机 DSH 窗口（1280×820，DPR 1）做真实 OS 点击验证：点击退出 → 满屏层卸载出现「进入鲸屋」浮标；真实点击浮标 → 重新进入鲸屋。

### 7.5 验证与截图

| 验证 | 结果 |
|---|---|
| `node prototype/test/island.e2e.mjs` | 29/29：首屏 island + 真实 GLB 角色就位（Chibi 23 网格 / 11 段动画 / 43 弹簧骨关节 / 8 表情目标 / 待机 `Chibi_Idle`）→ 悬停角色 cursor=pointer → 点角色立即开「大肥鱼 · 对话」并挥手 `Chibi_Wave`；Dock 12 项 / 单排→2 行→单排、工位收起（10 件隐藏）→ 点 Dock 自动展开 → 面板 239ms 即开（`< 2.5s`）→ Esc、setStatus 徽标 / 状态文案 / 台灯(1→0.284) / 屏幕(0.62→0.182) 联动、无控制台错误 |
| `node prototype/test/glass-water.e2e.mjs` | 18/18：首屏 island → 点玻璃海传送门名牌 → 启航 → 返回 → 再进 → island↔sky |
| 真机 `test/dsh-desktop.e2e.mjs`（DSH 客户端 9222） | 23/23：满屏层 / iframe 就绪 / 玻璃海 / 退出鲸屋回原生界面 / 浮标重进 / 路由边界 |
| 真机真实鼠标点击（Win32） | 退出按钮（screen 1720,315）→ `hasRoot:false / hasLauncher:true`；浮标（screen 2291,1070）→ `hasRoot:true` |
| 插件单测 + 客户端构建校验 | 8/8 通过，`client.js` 与源码同步（8.4KB） |

截图（`prototype/shots/`）：`island-beach.png`（首屏）、`island-character.png`（点角色开对话面板 + 挥手）、`island-dock-expanded.png`（Dock 6 列多排）、`island-office-folded.png`（工位收起）、`island-panel.png`（工作台面板）、`island-idle.png`（空闲状态）、`dsh-whale-room-island.png`（真机满屏层，含新 Dock 与「✕ 退出鲸屋」）。

## 8. 真实 3D 角色接入（替换程序化大肥鱼）

用真实 3D 骨骼角色替换 `src/character.js` 里程序化拼装的 Q 版大肥鱼，对外接口保持完全兼容（`root / inner / update / walkTo / wave / stop / reset / setLookPoint / mode / state`，另加 `ready / animations / model / stats / rig`），场景、Dock、e2e 无需改动。

> 演进：第一版接入上游 `dafeiyu.glb`（24.8MB / 16 段 10s 循环动作 / 474k 三角形）；现已替换为本地「Q 版大肥鱼」建模管线导出的 **`whale_chibi_anim.glb`**（二头身 · 鲸鱼女仆，10.8MB / 11 段 Chibi·Video 动作 / 159k 三角形，带弹簧骨物理与表情形态键），并与插件内查看页 `viewer/chibi.html` 的观感保持一致；性能开销降到上一版的约 1/6（+45 draw calls、+31.8 万三角形）。

### 8.1 资产与许可

| 项 | 说明 |
|---|---|
| 模型 | `prototype/assets/character/whale_chibi_anim.glb`（11,303,052 字节 ≈ 10.8MB）：23 个网格对象（20 个 glTF mesh 拆分，全部带贴图）/ 92 根骨骼 / 159,138 三角形 / 6 张贴图（约 3.7MB）/ 8 个形态键目标；无 glTF 扩展依赖，根节点 `WhaleRig`，**正面朝 +Z**（与场景朝向约定一致） |
| 动画（11 段） | `Chibi_Idle` 3.97s（待机）/ `Chibi_Walk` 0.87s（原地小碎步，无根位移）/ `Chibi_Wave` 2.27s（挥手）/ `Chibi_Bow` 2.80s（女仆鞠躬，一次性）/ `Chibi_Shy` 3.17s（害羞扭捏）/ `Chibi_Twirl` 2.10s（原地转圈，一次性）/ `Chibi_Clap` 1.07s（拍手）/ `Chibi_Happy_Bounce` 2.47s（开心蹦跳）/ `Video_Wave`、`Video_Happy_Bounce`、`Video_Bow`（视频重定向，各 3.33s，当前场景不使用） |
| 弹簧骨 | 43 个关节：`Hair0..5_1..3`（18）/ `Skirt0..7_1..2`（16）/ `Tail01..05`（5）/ `Ahoge_1..2`（2）/ `Ear_L/R`（2）+ 7 个球形碰撞体（Head / Spine02 / Hip / 双腿大腿小腿），配置 `WHALE_SPRING_CONFIG`（Blender 骨架 rest 坐标） |
| 表情 | 8 个形态键目标（左右眼皮 ×2 双面、嘴部补片 ×2 双面、左右眉毛）：语义表情 `blink / smile_eyes / mouth_close / brow_up / brow_sad / brow_angry` → 形态键权重；每条动作有表情时间轴（如 `Chibi_Bow` 0.7s 起笑眼、`Chibi_Shy` 垂眉闭嘴、`Chibi_Walk` 闭嘴），叠加 2.2~5.5s 自动眨眼 + 20% 连眨 |
| 来源 / 许可 | 本地「Q 版大肥鱼」建模工程 `3D模型/whale_chibi_anim.glb`，由插件 `scripts/` 的 Blender 管线（`chibi_anim.py` 姿势库关键帧 + IK、`video_motion_fit.py` 视频重定向、`game_face_rig.py` 表情形态键）导出；外形沿用 **CC BY-NC-SA 4.0**（署名 上善无形 / ZipZipPipe / merzlin，非商业，演绎同许可）→ `prototype/assets/character/NOTICE.md` 与 `LICENSE-CC-BY-NC-SA-4.0.txt`；对应查看页 `viewer/chibi.html`（未入库） |
| 加载依赖 | `prototype/vendor/addons/loaders/GLTFLoader.js` + `utils/BufferGeometryUtils.js`（three r170 官方 addons，importmap 不变）；`serve.mjs` 与 `index.js` 的 MIME / 白名单 `".glb": model/gltf-binary` |

### 8.2 分层与实现（`prototype/src/character.js` + `prototype/src/character/`）

| 层 | 文件 | 职责 |
|---|---|---|
| 行为状态机 | `src/character.js` | `idle / walk / wave` 模式切换、位移与朝向、到达判定、bounds clamp、`body[data-character]` / `body[data-walking]`；不可见胶囊拾取代理 `hitProxy`（r0.70 × h2.15，`visible=false` 仍可被 Raycaster 命中，真实网格 `raycast=()=>{}`） |
| 模型装配 | `src/character/chibi-rig.js` | `createChibiRig(gltf, { parent, height })`：toon 化 → 按蒙皮包围盒缩放到 2.15 高并居中贴地 → `AnimationMixer`（`CLIP_SPECS` 标循环/一次性，`LoopOnce + clampWhenFinished`，`finished` 事件回调 `onFinished`）→ `createSpringSystem` + `createFaceController`；每帧 `update(dt)` 顺序与 `chibi.html` 一致：`mixer.update → model.updateMatrixWorld(true) → spring.update → face.setExpression(clipExpressionAt) → face.update`；`reset()` 停掉全部动作 → 待机第一帧 → 弹簧骨归位 → 表情瞬切 |
| 弹簧骨 | `src/character/spring-bones.js` | 移植自 `viewer/spring_bones.js`（Verlet 尾端积分 + drag/stiffness/gravity + 球形碰撞 + maxAngle 限位 + 大 dt 子步），`WHALE_SPRING_CONFIG` 原样保留 |
| 表情 | `src/character/face-expression.js` | 移植自 `viewer/face_expression.js`（`EXPRESSION_KEYS`、`expressionWeights`、`CLIP_EXPRESSIONS`、`MANUAL_PRESETS`、`createFaceController`、`clipExpressionAt`） |
| 卡通材质 | `src/character/toon-materials.js` | `applyToonMaterials(model)`：5 级柔和渐变 `DataTexture`（120/165/205/235/255）→ `MeshToonMaterial`（保留 map/color/side，anisotropy 4），隐藏 `/icosphere/i` 辅助球，统一 `castShadow=true / receiveShadow=false / frustumCulled=false / raycast=()=>{}` |

| 行为 | 实现 |
|---|---|
| 待机 | `Chibi_Idle` 循环；连续 idle 10~20s 后随机穿插小动作（`IDLE_FIDGETS` 表）：`Chibi_Shy`（截 2.6~3.2s）、`Chibi_Clap`（1.8~2.6s）、`Chibi_Happy_Bounce`（2.2~3.2s）按计时收尾；`Chibi_Twirl`、`Chibi_Bow` 为一次性动作（`once: true`），由 mixer `finished` 事件触发 `endFidget()` 回待机 |
| 行走 | `Chibi_Walk` 是 0.87s/周期的原地小碎步（实测单步幅约 0.13 世界单位），位移仍按 `state.walkSpeed = 2.2` 单位/秒推进；播放倍率 `WALK_CLIP_TIME_SCALE = 2.6`（≈0.33s/周期、约 3 步/秒，读起来像轻快小跑）；速度变化只更新 `timeScale` 不重启动作；走路时头发/裙摆/尾巴靠弹簧骨自然甩动 |
| 挥手 | `Chibi_Wave` 循环，持续 `waveDur` 后 crossfade 回待机并回调 `onDone`（点角色立即开面板 + 挥手 0.95s；走到工位后 `wave(1.0)`） |
| 尺寸 | `CHARACTER_HEIGHT = 2.15`（实测世界 bbox 高 2.15、宽 1.84、深 1.28，脚底 y=0，root 1:1 不缩放）；原模型 raw 高约 1.06、脚底 y≈-0.07，由 `fitToHeight` 自动缩放居中 |
| 加载状态 | `document.body.dataset.character = 'loading' \| 'ready' \| 'error'`；`character.ready` Promise；加载失败 `console.error` 并标 `error`；模型未就绪时的 `walkTo / wave / reset` 记为 `pending`，加载完成时对齐 |
| 诊断 | `character.animations`（11 个动作名）、`character.stats`（`{ meshes: 23, bones: 92, springJoints: 43, faceTargets: 8, animations: 11, height: 2.15 }`）、`character.rig`（模型层对象） |

性能：角色 +45 draw calls、每帧 +约 31.8 万三角形（159k × 主通道 + 阴影 pass），约为旧 `dafeiyu.glb`（+276 calls、+94.9 万三角形）的 1/6；本机 GPU 帧率约 53fps（无角色 57.5fps）；23 个网格统一关闭视锥裁剪（蒙皮/表情网格包围球不可靠，开销可忽略）。GLB 经 localhost 加载约 2.3s（11MB）。

### 8.3 验证

| 验证 | 结果 |
|---|---|
| `node prototype/test/island.e2e.mjs` | 29/29（角色就位：`meshes=23 anim=11 spring=43 face=8`、待机 `Chibi_Idle`、悬停 pointer、点角色 → 对话面板 + `Chibi_Wave` 挥手） |
| `node prototype/test/glass-water.e2e.mjs` | 18/18（island→玻璃海→返回→再进→island↔sky，角色常驻 scene 跨场景不重建） |
| `npm test`（插件单测） | 8/8（`.glb` 路由 200 + `model/gltf-binary` + `glTF` 魔数、`GLTFLoader.js` 200） |
| 浏览器交互核验（本机 Chrome GPU） | 待机 / 挥手 / 鞠躬（闭眼笑形态键生效）/ 转圈 / 拍手 / 害羞 / 蹦跳 / 走路连拍逐帧核对；9 轮强制触发 idle 小动作（含 `Chibi_Twirl` 约 1.9s、`Chibi_Bow` 约 2.7s 一次性动作）全部自动回 `Chibi_Idle`；`wave(0.7)` 结束回 `idle`；切 sky/island 正常；全程无 console 错误 |
| 真机 `test/dsh-desktop.e2e.mjs`（DSH 客户端 9222，1280×820） | 29/29：「真机 DSH 中真实 GLB 角色加载完成（11 段动画）」+ 待机列表、GLB 路由 200 `model/gltf-binary`（11,303,052 字节）、GLTFLoader.js 200、退出重进后角色仍正常加载；截图 `dsh-whale-room-island.png` 已更新 |
| 真机性能备注 | 10.8MB GLB 经 `dsh-app://` 协议传输约 3~6s（页面先建场景，角色就绪后自然出现）；Host 静态路由统一 `no-store` |