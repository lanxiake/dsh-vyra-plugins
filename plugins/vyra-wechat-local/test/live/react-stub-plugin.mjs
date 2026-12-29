// 把 `react` 换成最小桩：给只测纯函数的测试用，不要求 profile 里装着 React。
//
// `ai-preamble.test.js` / `chat-avatar.test.js` 会把整个页面模块打成一个 CJS 包，
// 再取出其中导出的纯函数。页面模块顶层 `import React from 'react'`，而 React 只由
// DSH 宿主提供、通常不在插件或 profile 的 `node_modules` 里。这里用 esbuild 插件把它
// 解析成一个最小的对象，既不用临时安装 React，也不依赖别人机器上的 profile 路径。
export const reactStubPlugin = {
  name: 'react-stub',
  setup(build) {
    build.onResolve({ filter: /^react(\/.*)?$/ }, (args) => ({
      path: args.path,
      namespace: 'react-stub',
    }))
    build.onLoad({ filter: /.*/, namespace: 'react-stub' }, () => ({
      loader: 'js',
      contents: [
        'const React = {',
        "  createElement: () => null,",
        "  Fragment: 'Fragment',",
        '  useState: (value) => [typeof value === "function" ? value() : value, () => {}],',
        '  useEffect: () => {},',
        '  useLayoutEffect: () => {},',
        '  useMemo: (fn) => fn(),',
        '  useCallback: (fn) => fn,',
        '  useRef: (value) => ({ current: value }),',
        '  memo: (Component) => Component,',
        '  createContext: () => ({ Provider: () => null }),',
        '  useContext: () => ({}),',
        '}',
        'module.exports = React',
        'module.exports.default = React',
        'module.exports.Fragment = React.Fragment',
      ].join('\n'),
    }))
  },
}
