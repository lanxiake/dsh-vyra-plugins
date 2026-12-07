# 技能注册：让 Agent 发现并会用这个插件

插件在 `apply()` 时向宿主的技能注册表注册一个**运行时技能** `vyra-dsh-pilot`，
内容是 `skills/SKILL.md`。

**装好即生效**——不需要手动把技能文件放进 `$DSH_HOME/skills`，插件卸载时它也
随之消失（`owner.effect(...)` 的生命周期就是插件的生命周期）。

```js
ctx.inject(['skills'], (owner) => {
  owner.effect(() => owner.skills.register({
    name: 'vyra-dsh-pilot',
    description: '…when would I want this…',
    source: 'dsh-vyra-dsh-pilot',   // ← 必需，宿主不默认
    content: skillBody(),
  }), 'dsh-vyra-dsh-pilot: pilot skill')
})
```

## 两个字段决定成败

| 字段 | 为什么 |
|---|---|
| `description` | 这是模型**唯一**先看到的东西，正文要等它决定加载才读。所以它必须回答「**什么时候**该用我」而不是「我是什么」。只写机制（"drive DSH from outside"）的话，只有已经知道这个插件存在的 Agent 才找得到它——那就不叫可发现了。 |
| `source` | `skills.register()` **只默认 `invocation` / `provider`，不默认 `source`**；而加载时走 `validateDefinition`，那里要求 `typeof source === 'string'`。 |

`source` 漏掉的失败形态最糟：**技能出现在列表里，点开却报错**——

```
Error: loaded skill "vyra-dsh-pilot" source must be a string
```

列表能看见就等于「能用」的错觉，比彻底不出现更难查。

## 名字与优先级

- 名字必须是 kebab-case（`^[a-z0-9]+(?:-[a-z0-9]+)*$`）。
- 运行时技能 `rank = 250`，**低于**打包技能 `rank = 600`。同名时磁盘技能会盖掉
  运行时那条，所以这个名字不能和 `$DSH_HOME/skills/` 下的目录重名。

## 改动如何生效

注册发生在**插件装载时**，所以改完 `SKILL.md` 或注册字段后要**重启 DSH**。
（技能是热更新的：新会话会立刻拿到新的目录与正文。）

## 契约由测试钉住

`test/skill.test.mjs` 直接按宿主的规则校验注册对象，而不是只看代码读不读得通：

- 名字符合 kebab-case；
- `description` 里出现 `Use when`（强制它回答「何时用」）；
- **`source` 存在且是字符串** ← 就是上面那个 bug 的回归；
- `content` 有被挂上；
- 正文里写到了 `dsh_pilot`、`vyra-pilot`、四个禁止动作、`idempotencyKey`、
  `sessionId`，以及「CLI 短名可能不在 PATH 上」这个坑。

宿主改了技能语法时，这份测试会先失败，而不是等到某个 Agent 加载技能时才发现。