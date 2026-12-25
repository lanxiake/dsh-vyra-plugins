# 项目技能目录

本目录存放本仓库可复用的 Agent Skills。后续同类技能继续放在这里，每个技能一个子目录。

## 目录约定

```
.agents/skills/
  README.md
  <skill-name>/
    SKILL.md
    reference.md
```

- `SKILL.md`：必填。含 YAML 头、触发说明、执行步骤、禁区和验收门槛。
- `reference.md`：参数、命令、失败案例和已验证数据。超过 100 行时加目录。
- 技能名使用小写字母、数字和连字符。
- 参考文件只从 `SKILL.md` 直接链接，不再向下嵌套。

## 当前技能族：Q 版角色重构

处理「已有 Q 版 / 二次元角色模型外形差、补丁修不好、需要独立重建」的问题。先读总控，再按阶段读取对应技能。

| 技能 | 用途 |
|------|------|
| [chibi-character-rebuild](chibi-character-rebuild/SKILL.md) | 总控：边界、授权、阶段顺序、禁区 |
| [chibi-character-audit](chibi-character-audit/SKILL.md) | 素材盘点、裸模诊断、源模型选择 |
| [chibi-mesh-repair](chibi-mesh-repair/SKILL.md) | 网格、接缝、开口、手脚轮廓 |
| [chibi-face-expression](chibi-face-expression/SKILL.md) | 微笑、眨眼、视线、情绪预设 |
| [chibi-rig-motion](chibi-rig-motion/SKILL.md) | 步态、待机、跟随、观察、衔接与表演分层 |
| [chibi-hand-digits](chibi-hand-digits/SKILL.md) | 连指网格加十指骨、袖口抗扭、掌心校验与指缝加深 |
| [chibi-blender-qa](chibi-blender-qa/SKILL.md) | 回读验收、中性光渲染、Blender 预览 |
| [chibi-plugin-handoff](chibi-plugin-handoff/SKILL.md) | 运行时交接边界与未完成项 |

## 后续新增技能时

1. 先判断是新阶段，还是已有技能的补充。已有技能能覆盖时，改对应 `reference.md`，不要再拆一个近义技能。
2. 新技能必须写清：何时使用、输入、输出、禁区、验收。
3. 已验证的本机路径可以写进参考文件，但正文要同时给出可替换的变量写法。
4. 不要把未验证的运行时接入、商业授权或电影场景效果写成既成事实。
