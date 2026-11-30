// Live 面板共用的 React 出口。
//
// 只在一个地方 `require('react')`：构建把 `react` 标成 external，由 DSH 宿主的模块表提供。
// 各页面/组件从这里拿 `h` 与 hooks，免得每个文件都写一遍 `React.createElement`。
import React from 'react'

export const { Fragment, useCallback, useEffect, useMemo, useRef, useState } = React

/**
 * `React.memo`，**缺了就退回原组件**。
 *
 * 为什么要兜底：渲染冒烟（`test/live/*.mjs`）用的是手写的 React 桩，里面只有
 * `createElement` 与几个 hook，没有 `memo`。真机（宿主的 React 19）当然有；
 * 桩里没有时直接结构出来就是 `undefined`，一调就是
 * `TypeError: memo is not a function`——整包加载失败，几十条测试一起红。
 *
 * 退回原组件是**安全的**：`memo` 只影响「什么时候跳过重渲染」，不影响渲染结果。
 * 桩里每次都重渲染，正好是最保守的行为（断言看到的仍是完整输出）。
 */
export const memo = typeof React.memo === 'function'
  ? React.memo
  : (Component) => Component

/** 简写：`h('div', { className }, children)`。 */
export const h = React.createElement

export default React