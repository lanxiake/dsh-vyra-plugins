---
name: workbench
description: Use when the user asks to switch, install, edit or inspect a DSH workbench (工作台) — "换成写作模式"、"加上录屏"、"我现在在哪套工作台里"。Call workbench_list first, workbench_preview before any change, and workbench_apply only with confirm.
---

# 工作台（Workbench）

一套工作台是一个业务场景的插件组合。用户拥有它，你可以替他改；模板只是起点。

## 四步，顺序不能反

```
workbench_list                                    # 有哪些模板、本机有哪些工作台、当前是哪套
workbench_preview { template } | { id, changes }  # 变更计划：增/减/启用变化/平台未知/需重启
workbench_apply { id, changes, confirm: true }    # 只有拿到用户的"可以"才带 confirm
workbench_undo { id }                             # 退回上一次（用户说"撤了刚才那个"时用）
```

## 规则

1. **先 list**。不要凭印象说"你有某套工作台"——本机的工作台由服务返回。
2. **改之前先 preview**，并把结果讲成人话：会装哪些、停用哪些、要不要重启、有没有平台未知的成员。`preview` 里 `catalogue: 'unknown'` 表示服务看不到本机已装清单，此时它的结论是保守的，不要把它当成"已装"。
3. **`apply` 必须带 `confirm: true`**，且只在你已经把 preview 的结论告诉用户、用户明确同意之后。没 confirm 时它只回计划、不写盘。
4. **组工作台时优先 `kind == 'workbench'` 的插件**（如 `dsh-vyra-media-desk`、`dsh-vyra-xianyu-delivery`），`tool` 类只作补充。
5. **不确定用哪个插件就先搜市场**（`plugin_market` 或 `vyra-market` 的搜索），不要编包名；`apply` 的 `add` 只接受本机已装或索引里存在的包。
6. **不碰服务自身**：`dsh-vyra-workbench` 不能被加进工作台、也不能被停用。
7. **用户提"这个工作台能干什么"**：读系统提示里注入的"当前工作台"那段，按它回答；超出范围的事先建议切换或加装，再动手。

## 不该做的事

- 不替用户删除工作台定义（UI 里另走确认流程）。
- 不把 `undo` 当成"重做"：它只会往回退一次，再调一次会退到更早的状态。
- 不在没有向用户说明的情况下切换工作台——切换会停用旧工作台独有的成员。