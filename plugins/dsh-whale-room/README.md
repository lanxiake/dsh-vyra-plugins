# dsh-whale-room · 鲸屋 v0.18（真背景 3D 皮肤 · 海岛慢生活）

把 DSH 客户端变成一间「住在海边的办公室」：3D 鲸屋作为**真正的页面背景**跑在 `z-index:-1`，
DSH 原生菜单、历史会话、对话面板、设置弹窗、文件预览**全部保持原样**，只把画布与侧栏做透明化
（默认 15%，与 `dsh-video-skin` 同一套边界：只覆盖 `--dsw-alias-bg-base` / `--dsw-specific-sidebar-fill`，
不碰 `layer-1/2/3`，对话框依旧不透明；侧栏 / 宿主浮窗玻璃底用 `+0.10 / +0.20 / +0.30` 联动）。交互始终使用 DSH 原生界面与原生服务。

## 功能截图

![鲸屋功能截图 1](./assets/screenshots/01-island-day.jpg)
![鲸屋功能截图 2](./assets/screenshots/02-island-night.jpg)

## 2026-12-27 更新：V2 嘴角修复 + 房间设置接入「伙伴动作 / 时段光景」+ 模型素材包

- **V2 嘴角折面修复（P1-11）**：`assets-src/blender/character-v2/mouth_corner.py` 在保留原闭唇目标曲线的前提下，只对嘴角外侧旧位移翻面的外皮做局部平滑；已重新导出 `prototype/assets/character/whale_v2.glb`（56 骨 / 16 动作 / 3 张贴图不变）。
- **伙伴动作接入宿主界面**：房间设置新增「伙伴动作」7 个按钮（挥手 / 跳跃 / 说话 / 思考 / 打字 / 吃饭 / 睡觉），点一下即经 embed 桥 `action` 消息驱动背景里的大肥鱼，隐去工作界面时也能表演；暂停动画时会先自动恢复。
- **时段光景接入宿主界面**：房间设置新增「时段光景」5 项（自动 / 清晨 / 白天 / 黄昏 / 夜晚），自动跟随本地时间，手动选择后固定该时段（晴海小岛生效），经 embed 桥 `time` 消息下发，偏好字段 `timePhase` 随 Host `/prefs` 落盘。
- **模型素材包**：`model-store/dafeiyu-v2/` 把高模白模、低模展开、骨骼绑定、贴图成品、动作、脚本整理成 5 档独立素材目录（¥5–¥25），含 `catalog.json` 与一键分档打包脚本；授权沿用 CC BY-NC-SA 4.0（仅非商业）。
- 验证：`npm test` 15/15；`node test/mock-dsh.e2e.mjs` 113/113。

## v0.18「服装补洞 + 扭腰内衬 + 动作重做 + 自由活动录屏」更新

- **补洞与扭腰**：`skirt` 左右肘下/裙侧边界环与 `arm_L/R` 边洞、`chest` 肩洞/底环补上同材质补片（独立节点 `cloth_patch_arm_L/R / skirt / belt / chest`，随 `WhaleRig` 蒙皮）；`skirt` 腰部顶点权重重做（y≥0.365 跟 Spine01 0.93 / Spine02 0.07，y0.325~0.365 过渡），并新增椭圆筒内衬 `waist_core`，扭腰不再露空腔。GLB 现 30 meshes / 20 animations。
- **动作重做**：`Chibi_Walk3` 重做（手臂自然下垂前后摆、手腕旋转朝下、脚有抬落过渡），`manifest.js` 走路速度与步幅匹配改为 `baseSpeed 0.88 / clipTimeScale 1.35`；`Chibi_Jump / Type / Eat` 重新设计手脚目标与时间轴。
- **自由活动录屏**：`docs/media/dafeiyu_free_life.mp4`（1280×720 / 30fps / H.264 / 约 36s）——打招呼、跳跃、挥手、思考、走去吊床、吊床卧姿小睡、走到泻湖浅水涉水与情绪气泡。
- 验证：`island.e2e` 95/95、`life.e2e` 12/12、`glass-water.e2e` 18/18、`plugin.test.mjs` 15/15。

## v0.17「旧眉修复 + 生活动作 / 浅水涉水 / 情绪气泡」更新

- **P0 画面缺陷**：旧眉补片 `hole_fill_R/L` 改深度测试 + 正面剔除 + `polygonOffset`，背后不再穿透；补片贴图重建为干净肤色并补实 alpha 后重嵌 GLB，额头无旧眉弧；裙子两侧“破洞”根因是局部面反向绕序，`skirt` 改双面渲染后补好。
- **待机与表情**：`Chibi_Idle` 保持原模张嘴，新增呼吸、头身微动、待机眼神扫视；自动眨眼/闭眼/说话口型沿用原模几何形态键。
- **新动作**：`Chibi_Walk3`（自然摆臂步态）与 `Chibi_Jump / Eat / Type / Sleep / Talk / Think2` 共 7 段新动画烘焙并合并进 `whale_chibi_anim.glb`（共 20 段，保留旧 92 骨/弹簧骨/形态键）；`character.playAction()` 统一驱动，循环动作到时自动收尾回待机。
- **场景交互**：独立页面左下角 7 键动作面板；键盘 `空格` 跳跃、`E` 就近锚点交互、`1~6` 生活动作；点击工位/全息屏→打字、厨房/篝火→吃饭、吊床/躺椅→睡觉、观星阁/漂流瓶→思考；空闲自动生活动作按锚点工种触发；DSH 嵌入消息桥新增 `action` / `bubble` / `wade` 消息。
- **吊床卧姿小睡**：靠近吊床（相距 ≤2.8m）或点击吊床/休息活动触发“睡觉”时，角色在 0.7s 内平滑旋转平移躺到吊床布面上闭眼呼吸摇摆，气泡悬在吊床正上方；按移动键、点地面、挥手或切换其它动作立即打断并回到站姿（`startHammockNap / endHammockNap / getNapState` 可从 `window.__whale` 调用）。
- **浅水涉水**：放开泻湖池塘与环岛近岸浅水（池底钳制在水面下 0.22m，水位到小腿），移速 ×0.78，移动/站立在水面生成扩散涟漪并随人物移动落点；`life.e2e.mjs` 覆盖。
- **情绪气泡**：本地文案库（开心 / 想法 / 牢骚 / 抱怨 / 伤心 / 犯困 / 涉水 / 说话 / 招呼）+ 表情符号；头顶单条 Sprite 气泡、面向相机、自动缩小字号防孤字换行、淡入淡出与 9~17 秒频控，压低亮度避免 Bloom 过曝。
- 验证：`island.e2e` 95/95、`glass-water.e2e` 18/18、`life.e2e` 12/12、`plugin.test.mjs` 15/15。

## v0.16「绘本风小月亮 + 插画式银河」夜景重绘 更新

- **月亮**：球体半径 5.8 → **3.4**（约 0.59 倍），默认机位直径约 100px；月面贴图从写实环形山 / 月壤改为绘本风奶油月亮（奶油底色 + 暖杏 / 蜂蜜色柔和月海 + 奶油色手绘弧线 + 3 个小环形山亮暗弧）；球面明暗更柔和；月晕从冷蓝硬边环改为暖奶油 + 淡紫晕边（半径 42 → 23）；海面月光倒影转暖珍珠色。
- **银河**：弃用逐像素 fBm 噪声贴图与 17000 颗贴图星尘，改为插画式「星之河」——半分辨率画布上三层柔和笔触（蓝紫雾 → 薰衣草 / 冰蓝 / 暖杏丝带 → 细丝高光）轻微模糊后铺开，再用断续深蓝软笔触擦出暗尘带，只保留 980 颗细碎星尘 + 16 颗手绘四角小星；过曝白像素占比降到 0.01%，亮部占比 1.83%。
- **闪星收敛**：大星占比 2.8% → 1.4%、中星 9.5% → 4.6%，大星尺寸 4.6–6.4 → 3.8–4.8，光晕与十字星芒同步减弱，去掉成片「大白球」。
- 验证：`island.e2e` 95/95（新增 2 项 v0.16 断言）、`mock-dsh.e2e` 99/99、`plugin.test.mjs` 15/15、`glass-water.e2e` 18/18、真实 DSH 客户端 `dsh-desktop.e2e` 72/72。详见 `docs/island-redesign/v16-moon-milkyway-style.md`。

## v0.15「沙丘观星木阁」新建筑 B 案落地 更新

- 新建筑 **B 沙丘观星木阁**：位于北岸后景沙丘 `(10.2, 10.8)`，圆形架高木平台 + 正面两级短台阶 + 贝壳状镂空木格穹顶（8 主肋 + 8 次肋 + 3 道环形檩条 + 两圈交错斜编织条）+ 黄铜天窗环 + 可转动黄铜望远镜 + 星图桌罗盘 + 条纹 / 热带 / 奶白坐垫 + 藤编坐墩 + 落地灯球 + 8 段暖灯串 + 月牙吊饰 + 4 串壳片风铃；Blender 5.2 建模 `stargazer.glb`（28,738 tris / 15,107 verts / 25 材质 / 8 可动节点）。
- 动效与交互：512² Canvas 星图圆盘缓慢旋转（北斗 / 仙后 / 猎户 / 天鹅），望远镜北天扫掠，月牙 / 罗盘 / 风铃（读取共享风场）持续微动；夜晚星图、灯串、月牙与点光源自动增强；专属面板 `island.stargazer` 含 3 个统计 tile + 3 个行动，夜晚可「一起等一场流星雨」触发现场流星雨。
- 可行走与碰撞：圆形甲板 + 两级台阶支持真实行走（`inDeck` 圆形判定），16 个碰撞体（8 柱 + 望远镜 + 木凳 + 星图桌 + 2 坐垫 + 坐墩 + 落地灯 + 毯篮），新增 `stargaze` 活动锚点（`golden / night`，容量 1），空闲时人物会自主走去观星。
- 验证：`island.e2e` 93/93（含 4 项 v0.15 断言）、`mock-dsh.e2e` 99/99、`plugin.test.mjs` 15/15、`glass-water.e2e` 18/18、真实 DSH 客户端 `dsh-desktop.e2e` 72/72。详见 `docs/island-redesign/v15-stargazer-pavilion.md`。

## v0.14「夜景重做 + 跟随镜头控制 + 全岛可行走 + 新建筑概念」更新

- 夜景：月亮改为实体球 Mesh + 1024×512 月面贴图（带球面明暗）；银河改为逐像素分形噪声云带贴图 + 细碎星尘 + 920 颗 3D 闪星，修正主画布星点被球面压成横向短划的问题；月亮贴图跟随 FOV 自适应（16:10 / 4:3 / 竖屏月亮不出画）；夜间自动天气偏晴。
- 镜头：跟随人物状态下同样支持左键拖动旋转、滚轮缩放，距人物最近 1 米；暂停时也生效。
- 可行走范围：放开到全岛沙滩与环岛浅水边（约没过脚踝），泻湖内仍不可走（栈桥除外）。
- 新建筑：出 4 座概念方案（玻璃花房 / 观星木阁 / 船坞工坊 / 茶书亭）供审批，尚未写入场景。详见 `docs/island-redesign/v14-stars-follow-camera-walk-range.md` 与 `docs/island-redesign/v14-buildings-proposal.md`。

## v0.13「暂停相机 + 真实夜空流星 + 风场生态 + 天气模型」更新

暂停动画时仍可自由看风景；夜空更接近真实观感并偶发流星雨；海水、树叶、船与访客随共享风场活动，并把玻璃海的天气模型搬进小岛。逐项记录见 `docs/island-redesign/v13-weather-stars-visitors.md`。

- **暂停动画 · 相机可动**：暂停只冻结时间推进与动画/角色，拖动旋转、滚轮缩放、双击复位仍然生效；暂停帧按需重绘，恢复播放时重置时钟避免跳帧；按 W/A/S/D 或点击场景才会自动解除暂停。
- **真实夜空 + 流星**：银河降饱和、星尘与星点数量收敛；普通星/亮星改在 3072×1536 主画布全分辨率绘制（正圆星点 + 少量十字星芒），闪烁星 Shader 缩到 640 颗；新增偶发流星与可触发的流星雨（多颗错峰、带拖尾与辐射方向），夜里有行星点缀；彩虹夜间彻底隐去。
- **共享风场（`wind.js`）**：海面浪高/碎浪/闪烁、椰叶摆动与顺风压弯、潮汐站风车/风速杯/风向标/风铃、帆船横摇与访客出现的概率统一读取风场与天气。海水、树叶、船不再是固定节奏。
- **天气模型（`weather.js` / `weather-fx.js`）**：从 `glass-water` 迁入 8 个预设（万里无云 / 微风和煦 / 阴云密布 / 细雨绵绵 / 雷雨交加 / 海雾弥漫 / 狂风飓风 / 海上龙卷），自动轮换 + 平滑渐变；世界坐标斜雨幕与落地涟漪、闪电提亮、彩虹拱、低空雾团、龙卷漏斗与碎屑、狂风落花瓣；`main.js` 把 `gray / dark / rain / flash / fogMul` 混入背景、雾、曝光、bloom、调色与主光/补光/半球光。
- **路过访客与生态**：新增 3 只跃水海豚、7 条巡游鱼群、周期靠岸的钓鱼小木船（灯笼夜间亮、浮标咬钩涟漪）、4 只彩色小鸟（花架顶 / 椰树 / 沙地跳飞）、7 只蝴蝶（花架与泻湖边）、3 只停栖海鸥；与原盘旋/过境海鸥、鲸鱼、跃鱼、萤火、帆船共存，按昼夜/雨雾/风决定是否露面。
- **测试**：插件单测 15/15、模拟 DSH 96/96、原型 `island.e2e` 84/84（含暂停相机、天气/雨幕/雷暴/彩虹、夜晚流星雨、访客数量与运动断言）、`glass-water.e2e` 18/18、真实 DSH 客户端 `dsh-desktop.e2e` 72/72；`build-client --check` 同步。

## v0.12「夜景精细化 + 操作恢复 + 自然动效」更新

修复「WASD 与固定视角失灵」，重做深色模式星空/月面/远景，并给岛上的景与物加上持续的自然运动与光照变化。逐项记录见 `docs/island-redesign/v12-night-nature-motion.md`。

- **操作恢复**：`paused` 从 Host 偏好 / localStorage 持久化字段中移除（旧偏好里的 `paused: true` 启动时忽略）；任何按键 / 拖动 / 滚轮 / 点击都会自动解除暂停，暂停开关只作为临时动画开关。
- **夜景**：星空纹理改在等距虚拟画布上绘制银河（3072×264 → 3072×1536，避免星云/星座被横向拉宽），190 个星云团 + 9200 颗星尘 + 2400 颗全天星 + 44 颗亮星 + 6 组星座；新增 680 颗自定义 Shader 闪烁星、512² 高清月面 + 月晕、双层 7 片近地平线流云、2 条周期流星。
- **远景**：帆船重做船壳 / 船舱 / 栏杆 / 鼓风弧线主帆与前帆 / 船尾水痕，新增夜间暖色船灯（桅顶 + 船尾 + 甲板光晕）；海鸥改为水滴身体 + 后掠渐尖双翼；夜间海面白色水痕压暗为蓝灰月光色。
- **自然动效**：`palm_tree.glb` 的 8 个羽状叶网格绕树冠 pivot 随风错开摆动；新增 4 只常驻盘旋海鸥与 9 片远海碎浪白沫；海面涌浪加入长浪强弱包络；保留原有帆船往返、鲸鱼、跃鱼、鱼群、篝火、风车、全息屏等动效。
- **动态光照**：日光方位缓慢漂移（影子跟着移动）、主光强度带云影般起伏、补光与半球光微弱呼吸；夜晚幅度收敛。
- **测试**：插件单测 15/15、模拟 DSH 93/93、原型 `island.e2e` 78/78、`glass-water.e2e` 18/18、真实 DSH 客户端 `dsh-desktop.e2e` 72/72；`build-client --check` 同步。

## v0.11「物件碰撞 + 细节贴图」更新

给晴海小岛 13 件主角物件加上碰撞逻辑避免穿模，并把木纹 / 藤编 / 条纹布 / 热带印花 / 水磨石 / 手绘花砖等精细花色改用贴图表现。逐项记录见 `docs/island-redesign/v11-collision-textures.md`。

- **碰撞与寻路**：新增纯 JS 模块 `prototype/src/collision.js`（圆 / 旋转盒碰撞体、16 方向 `nearestFree` 吸附、网格 A* + 视线拉直 `route`）；13 件物件配置 `colliders`，工位折叠时碰撞体同步失效；`character.js` 新增 `slideMove` 贴边滑行，`main.js` 点击寻路改走 `collision.route`，角色被压进碰撞体时自动挪出。
- **摆放编辑拦截**：拖动物件与已有物件重叠时拒绝落位，选框变红并提示冲突物件名。
- **盒投影 UV**：`propkit.py` 给 13 件 GLB 自动生成 `UVMap`（1 UV 单位 = 1 米），重出全部模型（三角面仍 40 352）。
- **新贴图**：ComfyUI（Qwen-Image 2.1 Turbo）生成蜜色木纹、藤编、热带印花、手绘花砖、水磨石 5 张，程序合成条纹布 1 张；`manifest.js` 新增 `ISLAND_PBR_MATERIAL_TEXTURES` 按 GLB 材质名挂图（46 个材质实例命中），`assets.js` 按 repeat 克隆缓存贴图。
- **测试**：插件单测 15/15、原型 `island.e2e` 78/78、`glass-water.e2e` 18/18、模拟 DSH 90/90，`build-client --check` 同步。

## v0.10「Blender 重制主角物件」更新

把仍是程序化拼装的 13 件主角物件用 Blender 5.2 重做成独立 GLB，经 `manifest.js → assets.js → prefabs` 管线接入，旧程序化分支保留兜底。逐项记录见 `docs/island-redesign/v10-blender-assets.md`。

- **13 件 GLB**（共 40 352 三角面）：花架工位（pergola）、台灯、漂流瓶、便签本、鱼缸柜、工具箱、全息底座、潮汐风车信息塔、海边厨房、钓鱼栈桥、躺椅休闲角、篝火角、吊床；木栈道保持程序化。
- **材质放宽**：新增 `ISLAND_PBR_MODELS`——新 GLB 保留自身金属度 / 粗糙度 / 透明 / 自发光（玻璃、水体不投影），旧的 Poly Haven / 自建件仍走原 `tuneMaterial`。
- **动效不烘焙**：GLB 只存静态主体，节点 pivot 在 Blender 中设好；藤蔓花（InstancedMesh）、灯串、笔记本屏 canvas、全息屏 canvas / 扫描线 / 光锥、风车 / 风速杯 / 鱼风向标 / 指针 / 风铃、蒸汽 / 炉火、浮漂 / 涟漪、火焰 / 火星、吊床摆动、夜间点光全部由 JS 运行时叠加层驱动。
- **建模工具**：`scripts/island_assets/blender52/`（`propkit.py` + `props_workstation.py` + `props_leisure.py` + `build_v10_props.py`），headless 重建一条命令；`.blend` 源文件在 `assets-src/blender/`。
- **测试**：插件单测 15/15、原型 `island.e2e` 75/75、`glass-water.e2e` 18/18、模拟 DSH 90/90。

## v0.9「精修还原 + 手动摆放」更新

再对照 v6 原型（2047×1152）逐区块放大读数、反解世界坐标重排，并新增**手动摆放编辑模式**；逐项记录见 `docs/island-redesign/v9-alignment-checklist.md`。

- **位置重排**：泻湖扩大右移（`POOL {x:14.8, z:19.6, rx:3.9, rz:3.45}`）；大椰树 (13.97, 24.91)、小椰树 (18.95, 17.95)、吊床（左粗柱 12.42, 22.70 → 右端系在大椰树干上）、躺椅 (13.53, 24.5) rot −1.45 及随行的吉他 / 木桩 / 面包篮 / 小圆几、篝火 (11.87, 25.23) 与三根原木、厨房 (6.36, 25.5) 及方凳、鱼缸柜，均按 v6 像素坐标重算。
- **造型打磨**：海边厨房（L 形台面 + 披萨炉 + 砧板 / 果碗 + 方凳）、躺椅休闲角、篝火原木（细长平切）、吊床（下垂布面 + 白枕头 + 鹅黄靠垫 + 系绳）、潮汐站（6 叶风车 + 信息牌 + 挂绳）、全息屏改浅青半透明屏、花架藤蔓细化（叶片 0.10、每簇 +2、垂藤 / 粉玫瑰加密）。
- **性能**：花架几百片叶子 / 花合并为 3 个 `InstancedMesh`（几何 1928 → 939；1440×810 独立预览 27 → 35.7 fps），顺带修掉模拟宿主下「收起工位」折叠超时。
- **手动摆放编辑**：独立原型顶栏「摆放编辑」/ `G` 进入；点选物件拖动摆放（`Alt` 吸附 0.1）、`Q / E` 旋转 5°、`[ ]` 缩放 4%、方向键微调 0.05（`Shift` 0.25）、工具条 ⟲ / ⟳ 15°、±5% 缩放、复位单个 / 全部、导出 JSON（改动过的物件的 `position / rotation / scale / stand / activity`，可贴回 `scenes.js`）；选中物件带蓝色选框，`stand / activity` 随物件平移；`Esc` 取消选中 / 退出。
- **持久化**：写入 `localStorage['whale.room.layout.v1'] = { [sceneId]: { [objId]: { x, z, r, s } } }`；重新打开原型以及嵌入 DSH 背景的 iframe 都会套用。编辑入口只在独立原型显示（`html[data-embed]` 下隐藏），嵌入模式不可进入编辑。
- **测试**：原型 `island.e2e` 75/75、`glass-water.e2e` 18/18、插件单测 15/15、模拟 DSH 90/90；摆放编辑专项自测 34 项通过。

## v0.8「对齐 v6 原型」更新

基准图：`docs/island-redesign/prototype-island-life-v6.webp`（最终确认稿）。逐项差异与修复记录见 `docs/island-redesign/v8-alignment-checklist.md`。

- **构图**：固定机位改为正对北的全景（`[9,3.4,33] → [9,−0.66,13.4]`，俯角 11.7°），海平线落在画面 23%；天空球放大到半径 760 并给海面加天际线外延层，远海不再被天空挡住。
- **岛体与泻湖**：超椭圆岛体 + 右中大泻湖，水线位置与 v6 一致；栈桥从栈道分出斜向右下。
- **14 个物件逐项对齐位置 / 数量 / 样式**：潮汐信息站、花架（镂空四面通透）、书桌 + 椅子、全息投影屏（1.7×1.37，画布 496×400）、鱼缸柜、工具箱、海边厨房、栈桥、小推车、吊床、篝火、躺椅、椰树、冲浪板与救生圈木架、木栈道（加宽到 1.26）。
- **移除与替换**：3D「玻璃海传送门」物件移除（入口保留在 Dock「更多」→「玻璃海」）；`memo` 告示牌改为桌上便签本。
- **角色按 v6 比例缩小**到 1.56 高（`prototype/shared/character/manifest.js` 单一来源）。
- **帆船常驻画面内往返**（120s 一轮，两端平滑掉头），帆面改为侧看可见的三角帆。
- **绕泻湖寻路**：人物去钓鱼 / 对岸时沿水线外侧与桥头绕行，点进水里走不到。
- **光照更柔**：半球光 1.2 / 主光 1.75，远海色调亮一档。
- **测试**：原型 `island.e2e` 75 项、`glass-water.e2e` 18 项、单元 15 项、模拟 DSH 90 项、真机 72 项全部通过。

## v0.7「海岛慢生活」更新

> v0.8 已按 v6 原型调整：全息屏改为 1.7×1.37、物件改为 14 个且全部带活动锚点、3D 传送门与告示牌已移除（见上）。

- **晴海小岛按 v6 原型重构**（视觉基准 `docs/island-redesign/prototype-island-life-v6.webp`）：镂空花架工位 + 椅子、全息投影屏、潮汐风车信息塔、海边厨房、钓鱼栈桥、吊床/躺椅/篝火区与木栈道；移除天空之城，只保留晴海小岛与玻璃海两个场景。
- **本地时段 + DSH 深色主题驱动昼夜**：清晨/白天/黄昏/夜晚四时段；夜晚有银河、闪烁星、月亮与海面月光、暖色灯串、萤火与篝火；DSH 切深色主题时小岛同步进入夜晚，切回浅色恢复本地时段。
- **全息投影屏**：花架工作台旁面向工位的 3.0×1.62 悬浮半透明屏，实时绘制 Agent 运行状态与任务/待办卡片。
- **可交互的生活场景**：15 个场景物件中 14 个带活动锚点（工作/观察/做饭/钓鱼/休息/围炉/阅读/浏览/触碰），空闲时大肥鱼会按时段自己走到可达的活动点；点物件立即打开面板，不必等角色走过去。
- **Dock 改为 8 +「更多」**：底栏常驻 8 个 DSH 原生项（对话 / 新会话 / 历史会话 / 任务便签 / 子 Agent / 已装插件 / 插件市场 / 设置）+ 右侧「更多」；点「更多」底栏不变形，原地向上浮出 4 个鲸屋自有项（房间设置 / 休息角 / 玻璃海 / 隐去界面）。
- **真机稳定性修复**：运行时桥不再缓存冷启动时的 `null`（Bundle client 晚于运行时 8s 挂好也能继续工作）；侧栏收起等待真实 DOM 反映并短暂看护，避免首屏 hydration / 重负载下二次 toggle 又展开。

## 两种模式

| 模式 | 界面 | 保留的东西 |
|---|---|---|
| **背景模式**（`skin`） | 只把 3D 当动态壁纸：DSH 原生 UI 透明化 + 右下角一个小浮钮 | 浮钮（切模式 / 场景 / 镜头 / 不透明度 / 蒙版 / 暂停 / 工位 / HUD / 隐去界面） |
| **沉浸模式**（`immersive`，默认） | 同一背景 + 底部 Dock + 右上角折叠胶囊 HUD + 右下角浮钮；原生侧栏自动收起 | Dock 8 个 DSH 原生项在前、4 个鲸屋自有项收在「更多」向上浮层；鼠标离开底部自动收起，移到底部自动滑出；默认固定机位，操作人物后自动跟随并持续直到手动切回 |

### 沉浸体验要点

- **界面可见时不穿透**：沉浸模式下只要 DSH 工作界面还可见，点击与 WASD 一律不转发给 3D 场景，避免误触；隐去界面后才可点击场景 / WASD 散步 / 操作镜头。背景模式（`skin`）始终不转发。
- **顶部快捷「隐去窗口」**：沉浸模式且界面可见时，屏幕顶部居中显示「隐去窗口」胶囊，一键进入纯净观景；隐去后同一位置变为「返回工作界面」。Dock「更多」里的「隐去界面 / 返回界面」与房间设置开关仍保留。
- **HUD 胶囊可拖动**：右上角折叠胶囊支持按住拖动到任意位置（避开文件工作区按钮等原生控件），松手写入偏好 `hudPosition` 并跨重启恢复；双击胶囊复位到默认右上角；展开面板会按胶囊所在边缘自动翻转，不溢出视口。
- **固定机位自由视角**：隐去界面且处于固定机位时，按住场景拖动旋转视角、滚轮拉近 / 拉远，双击场景重置为默认构图；自定义视角（相对默认构图的 `yaw / pitch / zoom`）按场景写入 `fixedCameraViews` 并跨重启恢复，手动切到固定机位 / 切换场景时恢复对应场景视角。
- **宿主浮窗最外层**：`#whale-room-ui` 使用 `z-index: 2147483000`，Dock / HUD / 浮钮 / toast / 顶部胶囊不会被原生 composer、面板或模态遮挡；隐藏态 Dock 的项不接收指针，避免吞掉 composer 输入。
- **HUD 默认折叠为胶囊**：右上角只占一小枚（时间 + 未完成待办数）；鼠标移入自动展开，移开自动收起；点击胶囊固定展开，再点 / 点外部 / Esc 收起；房间设置里可整体隐藏（`hudVisible`）。
- **原生窗口可关闭**：Dock 的「任务便签 / 已装插件 / 插件市场 / 子 Agent」再次点击会调用原生 `closePanel` / `closeRightbar` 关闭；其他菜单照常调用真实功能。
- **镜头**：嵌入模式默认**固定机位**（不随人物走路晃动）；当用户操作人物（WASD / 点沙滩 / 点角色或道具 / 休息角）时自动切为跟随，并**持续跟随直到手动切回固定**（房间设置「镜头：固定机位 / 跟随人物」，手动偏好持久化；自动跟随是瞬态不落盘）。
- **真背景主题桥**：`runtime/theme-bridge.js` 读取 DSH 的 `html/body` 主题属性（`data-ds-dark-theme` / `data-ds-theme` / `data-theme` / `.dark`）与 `--dsw-alias-*` token，把深色/浅色和 token 同步到背景 iframe（主题色、图标与昼夜联动）。

### 底部 Dock（8 原生项 +「更多」浮层 4 自有项）

| # | 文案 | 调用 |
|---|---|---|
| 1 | 对话 | `layout.selectPanel(null)` + 聚焦原生 composer 输入框 |
| 2 | 新会话 | `uiWorkspace.startSession()`（回退：原生按钮 / `session.new` 快捷键） |
| 3 | 历史会话 | 展开 DSH 原生侧栏 |
| 4 | 任务便签 | `layout.selectPanel('schedules')`（自动化任务面板；服务异常回退原生「自动化任务」按钮）；再次点击 `closePanel` 关闭 |
| 5 | 子 Agent | 切回对话 + 点会话头部的子智能体目录按钮（打开右栏）；再次点击 `closeRightbar` 关闭 |
| 6 | 已装插件 | `pluginNavigation.openList()`；再次点击关闭 |
| 7 | 插件市场 | `openList()` 后切到「发现」标签页；再次点击关闭 |
| 8 | 设置 | `shortcuts.registry.invoke('settings.open', { modal: null })`（回退：原生设置按钮） |
| ⋯ | 更多 | 原地向上浮出下面 4 项，底栏尺寸位置不变；再点 / 点外部 / Esc / 鼠标离开 Dock 收起 |
| 9 | 房间设置 | 打开右下角「房间设置」面板（沉浸/背景模式、双场景、镜头、界面不透明度、背景蒙版、暂停动画、收起沙滩工位、显示右上角 HUD、隐去工作界面） |
| 10 | 休息角 | 角色走向吊床休息一阵（抑制自动散步；会触发镜头自动跟随） |
| 11 | 玻璃海 | 背景切到 `glass-water` 场景（嵌入模式自动启航、隐藏标题/HUD、静音） |
| 12 | 隐去界面 / 返回界面 | 切换「纯净观景」：隐藏 DSH 原生界面只留场景与宿主浮窗（瞬态，不落盘） |

右上角 HUD：默认折叠胶囊（HH:MM + 未完成待办数）；悬停/点击展开后显示时钟（秒 + 日期星期 + 今日进度条）+ 今日待办（点击切换状态，联动 Dock 徽标与背景 3D 全息屏 / 小鱼）。
所有持久化偏好（模式 / 场景 / 不透明度 / 蒙版 / 暂停 / 工位 / Dock 展开 / HUD 显示 / HUD 位置 / 镜头 / 固定机位各场景视角 / 待办）双层持久化：
`localStorage['whale.room.prefs.v3']` + Host `$DSH_HOME/dsh-whale-room-prefs.json`（自定义协议下 localStorage 不可靠时仍可恢复）；`sceneOnly` 与自动跟随 `cameraAutoFollow` 为瞬态不落盘。

### 场景（只有两个）

| 场景 | 说明 |
|---|---|
| **晴海小岛**（island） | 默认。按 v6 原型重构的「海岛慢生活」：花架工位 + 椅子、全息投影屏、潮汐风车信息塔、海边厨房、钓鱼栈桥、吊床/躺椅/篝火、木栈道；本地时段 + DSH 深色主题驱动昼夜/银河星座/暖灯/生态。角色为真实 GLB 模型（11 段动画），场景模型与贴图来自 Blender 4.2 / 5.2 管线 + ComfyUI，Poly Haven CC0 模型减面重着色（v0.10 起 13 件主角物件为 Blender 5.2 重制 GLB），详见 `prototype/README.md` 与 `prototype/assets/island/NOTICE.md` |
| **玻璃海 · 胖墩船长**（glass-water） | 独立页面 3D 游戏由适配器 iframe 挂进背景：嵌入模式下自动启航并静音 |

天空之城（sky）已移除：`SCENE_OPTIONS`、`PREF_SCENES`、`VALID_SCENES` 与场景定义同步删除；旧用户偏好里的 `scene:"sky"` 会被归一化回 `island`。

## 架构

```
DSH 桌面客户端
 ├─ Host 插件（index.js，Cordis）
 │   ├─ webserver/index-inject → style（runtime/whale-room.css）+ body script（boot.js 引导）
 │   ├─ 静态路由：prefix /plugins/dsh-whale-room/prototype（3D 原型 + GLB，白名单/防穿越/准入闸门）
 │   │            prefix /plugins/dsh-whale-room/runtime  （宿主层 ES Modules）
 │   └─ 精确路由：/config（enabled）、/prefs（GET/POST 合并/DELETE，落盘 $DSH_HOME）
 ├─ Bundle Client（client.js，由 src/client/index.js 生成）
 │   └─ window.__DSH_WHALE_ROOM_BRIDGE__（v1）— 把 DSH 懒加载服务包成原生动作
 └─ 页面运行时（runtime/，宿主注入）
     ├─ entries/main.js   编排：store → bridge → UI → backdrop → interactions
     ├─ constants.js      模式/场景/Dock 契约/默认待办与偏好
     ├─ state.js          偏好归一化 + store（双层持久化、debounce 写回 Host）
     ├─ bridge.js         等待并调用原生功能桥（事件 + 轮询；冷启动超时不缓存 null，后续重试）
     ├─ theme-bridge.js   DSH 主题属性/token → 背景 iframe 桥
     ├─ backdrop.js       #whale-backdrop 背景层（iframe ?embed=1&mode=&scene=）+ #whale-veil；消息队列与同步
     ├─ dock.js           Apple 风 Dock：底部热区呼出 / 离开收起 / 8+更多向上浮层 / 徽标 / 输入区避让
     ├─ hud.js            可拖动右上角折叠胶囊 + 展开面板（时钟 + 今日待办；双击复位、边缘翻转）
     ├─ knob.js           右下角小浮钮 + 房间设置面板
     ├─ interactions.js   隐去界面后的键鼠转发（WASD / 点击）；固定机位拖动旋转、滚轮缩放、双击重置；界面可见时不转发
     └─ ui.js             极简 DOM helper / 图标加载（动态 import 原型 icons.js，单一图标来源）
prototype/               纯浏览器 3D 原型（可独立开发预览；?embed=1 时隐藏自身 UI 并接入 embed.js 消息桥）
```

关键约定：

- 背景 iframe 永不接收指针事件（`pointer-events:none`）；隐去工作界面后的键盘 / 点击由宿主层 `interactions.js`
  监听后 `postMessage` 转发给原型（`click / key / keys-clear / prop / rest / office / status / pause / scene / mode / camera / reset-camera / camera-view / camera-orbit / camera-zoom / theme`），
  原型回报 `ready / scene / camera / camera-view`。这样 DSH 原生交互永远不会被背景抢走。
- 原型独立打开（不带 `?embed=1`）时保留开发用 UI，既有的 `island.e2e` / `glass-water.e2e` 测独立模式。
- z-index 规划：背景 `-1`；宿主浮窗容器 `#whale-room-ui` 为 `2147483000`（最外层，内部 Dock 880 / HUD 870 / 浮钮 900–901 / toast 889 / 顶部胶囊 890），
  不被 DSH 原生 composer、面板、模态遮挡；界面可见时 `interactions.js` 不转发任何点击与 WASD。
- 注入方式与 `dsh-video-skin` 一致（`webserver/index-inject`），桌面壳只在启动时收集一次注入表：
  **改完插件后必须完全重启 DSH 客户端**才会生效。

## 安装（本地 link）

1. profile（例如 `~/.dsh/profiles/desktop`）的 `package.json` `dependencies` 加：
   `"dsh-whale-room": "link:E:/my-project/dsh-vyra-plugins/plugins/dsh-whale-room"`
2. `dsh.profile.bundles` 加上 `"dsh-whale-room"`（= 启用）
3. 在 profile 目录执行 `pnpm install`
4. 完全重启 DSH 客户端

## 目录

```
index.js                 Host half：注入行 / 静态路由（prototype + runtime）/ config + prefs
client.js                Bundle Client（生成物，勿手改）
src/client/index.js      Client 源码：window.__DSH_WHALE_ROOM_BRIDGE__ 原生功能桥
scripts/build-client.mjs 生成 / 校验 client.js
runtime/                 宿主层运行时（CSS + boot + 模块化 ES Modules，见上）
prototype/               鲸屋 3D 原型（island / glass-water，详见 prototype/README.md）
  assets/island/         岛屿 GLB 模型 / 贴图 + NOTICE.md
  shared/island-assets/  岛屿素材单一来源清单 manifest.js
scripts/island_assets/   岛屿素材可复现管线（Blender 建模 / Poly Haven 重着色 / ComfyUI 贴图生成与后处理；blender52/ 为 v0.10 主角物件 GLB 建模脚本）
docs/                    需求与设计记录（island-redesign/ 含 v1→v6 原型图与夜景原型）
test/
  plugin.test.mjs        Host 路由 / 注入行 / prefs 校验 + Client 桥（假 DOM 单元测试）
  mock-dsh.e2e.mjs       模拟 DSH 页面集成 e2e（90 项）
  dsh-desktop.e2e.mjs    真实 DSH 桌面客户端真机 e2e（72 项，经 CDP 9222）
glass-water/             12-19 的旧版模块化玻璃海源码，保留不动（不参与运行）
```

## 开发与测试

```bash
node scripts/build-client.mjs                  # 改过 src/client/index.js 后重新生成 client.js
node scripts/build-client.mjs --check          # 校验 client.js 与源码同步
node --test test/plugin.test.mjs               # 纯逻辑自检
node test/mock-dsh.e2e.mjs                     # 模拟 DSH 集成 e2e（90 项；默认 GPU 跑，无 GPU 环境加 --swiftshader）
node prototype/serve.mjs                       # 独立预览原型 http://127.0.0.1:5190/
node prototype/scenes/glass-water/build.mjs    # 改过玻璃海源码后重建场景页
node prototype/test/island.e2e.mjs             # 原型（独立模式）晴海小岛 e2e（75 项）
node prototype/test/glass-water.e2e.mjs        # 原型（独立模式）玻璃海 e2e（18 项）
```

真机 e2e（在已安装并启用的 DSH 桌面客户端里跑，覆盖背景层 / 主题桥 / 原生桥 / 双模式 / 顶层浮窗 / HUD 胶囊拖动与复位 / Dock 8+「更多」浮层与原生开关 / 顶部隐去窗口与禁穿透 / 固定机位拖动旋转、滚轮缩放、双击重置与 Host 持久化 / 镜头跟随与回位 / 路由边界；72 项，已在 DSH 桌面 0.2.2-rc.5 实测通过）：

> 实测前提：DSH 窗口必须在**前台可见**。窗口最小化或被完全遮挡时 Chrome 会把整个渲染进程的 `requestAnimationFrame` 降到 1 Hz，Dock 滑出要等近 3 秒、WASD 几乎不动，测试会误报失败。

```bash
# 让 DSH 带远程调试端口启动（平时不要带）
"E:\mysoft\dsh\DeepSeek Harness.exe" --remote-debugging-port=9222
# 另开终端：PLAYWRIGHT_CORE 指向任意可用的 playwright-core 入口
PLAYWRIGHT_CORE=E:/my-project/dsh-vyra-plugins/plugins/vyra-free-theme/node_modules/playwright-core/index.mjs \
  node test/dsh-desktop.e2e.mjs
```

截图输出到 `prototype/shots/`（本地生成，不入库）：`mock-dsh-immersive-dock.png`、`mock-dsh-knob-panel.png`、`mock-dsh-skin.png`、
`mock-dsh-immersive.png`（模拟 DSH）；`dsh-whale-room-immersive.png`、`dsh-whale-room-dock-more.png`、`dsh-whale-room-hud.png`、`dsh-whale-room-skin.png`（真机）。

## 已知简化

- **岛屿 3D 素材来源与许可**：`prototype/assets/island/` 内 Poly Haven 模型为 **CC0 1.0**（`shell_conch / rock_beach_large / rock_beach_small / beach_succulent / planter_box / beach_crate / beach_basket / beach_stool`，经减面与顶点色重着色），自建模型（`palm_tree / beach_umbrella / shell_scallop / starfish / beach_cart`）与 ComfyUI 生成贴图（`sand_albedo / wood_light / fabric_cream / sky_panorama`）为仓库原创 MIT，详见 `prototype/assets/island/NOTICE.md`；运行时预加载失败自动回退程序化几何与渐变天穹。
- **角色模型署名与许可**：`prototype/assets/character/whale_chibi_anim.glb`（16.2MB，Chibi 骨骼角色 + 原模几何表情叠加层，由本仓库自有 Blender 管线嫁接导出）沿用 **CC BY-NC-SA 4.0** 约定（署名 上善无形 / ZipZipPipe / merzlin，**仅限非商业用途**），详见 `prototype/assets/character/NOTICE.md`；Host 静态白名单已允许 `.glb`。
- 右上角 HUD 的「今日待办」是本插件自己的清单，暂不联动 DSH 的会话 / 自动化任务数据；点 Dock「任务便签」打开的才是 DSH 原生自动化任务面板。
- 全息投影屏 / 潮汐信息塔 / 厨房 / 钓鱼 / 躺椅 / 篝火面板里的潮汐、菜谱等是演示内容，暂不接入真实数据；运行时状态（Agent / 任务）由默认演示 Agent 数据与 HUD 待办生成。
- Dock 的「子 Agent」依靠会话头部的子智能体目录按钮（`aria-haspopup="dialog"` 的计数按钮）；如果某版本 DSH 改了这个 DOM，会回退提示 toast，不影响其余功能。
- 冷启动时 Bundle Client 可能比页面运行时晚数秒注入：`runtime/bridge.js` 不缓存超时结果，后续调用会继续等待桥就绪；原生侧栏收起会等待 DOM 真正反映并短暂看护，避免首屏 hydration 或重负载下误判。
- Dock 的 composer 避让按**实际输入卡片**的几何范围判断（从 `[data-composer-input]` 向上找到不贴屏幕底的最外层祖先），指针在 composer 卡片上不弹 Dock，移到输入框下方 / 两侧底部边缘即滑出。
- 隐去工作界面通过把 `.mP3x-q_frame`（`[class*="_frame"]`）设为 `opacity:0; pointer-events:none` 实现；不卸载原生界面，返回时原状态仍在。
- 玻璃海在嵌入模式下自动启航并静音：只作动态壁纸，不接受前景交互。
- 宿主层运行时依赖 DSH 客户端懒加载服务名（`layout / uiWorkspace / pluginNavigation / shortcuts`）；服务缺失时桥接动作返回 `{ ok:false, reason }`，浮窗只 toast 提示不崩。
- `prototype/src/prefabs/sky.js` 与 `prototype/src/prefabs/island/extras.js` 是已移除内容的遗留源码，当前无任何 import（保留待清理）。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

![QQ 交流群二维码，群号 1121362543](./assets/qq-group.png)
