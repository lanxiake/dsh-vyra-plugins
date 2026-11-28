// Live 面板共用的 React 出口。
//
// 只在一个地方 `require('react')`：构建把 `react` 标成 external，由 DSH 宿主的模块表提供。
// 各页面/组件从这里拿 `h` 与 hooks，免得每个文件都写一遍 `React.createElement`。
import React from 'react'

export const { Fragment, useCallback, useEffect, useMemo, useRef, useState } = React

/** 简写：`h('div', { className }, children)`。 */
export const h = React.createElement

export default React
