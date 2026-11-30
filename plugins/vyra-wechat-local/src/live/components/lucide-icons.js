// lucide 图标的 SVG 节点（从 lucide-react 1.23.0 的编译产物里抄出来）。
//
// 为什么不直接依赖 lucide-react：插件前端 bundle 不许引入新的运行时依赖。
// 每个图标原本就是「[标签, 属性] 的数组」，抄进来与装包渲染结果一致，
// 而且与 WeFlow 的 `ChatHeader.tsx` 用的是同一套图形（它 import 的就是这些名字）。
//
// 用法：`h(Icon, { name: "Sparkles", size: 18 })`——见 `components/icon.js`。

export const LUCIDE_NODES = Object.freeze({
  MessageSquarePlus: [["path",{"d":"M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z","key":"18887p"}],["path",{"d":"M12 8v6","key":"1ib9pf"}],["path",{"d":"M9 11h6","key":"1fldmi"}]],
  Sparkles: [["path",{"d":"M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z","key":"1s2grr"}],["path",{"d":"M20 2v4","key":"1rf3ol"}],["path",{"d":"M22 4h-4","key":"gwowj6"}],["circle",{"cx":"4","cy":"20","r":"2","key":"6kqj1y"}]],
  BrainCircuit: [["path",{"d":"M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z","key":"l5xja"}],["path",{"d":"M9 13a4.5 4.5 0 0 0 3-4","key":"10igwf"}],["path",{"d":"M6.003 5.125A3 3 0 0 0 6.401 6.5","key":"105sqy"}],["path",{"d":"M3.477 10.896a4 4 0 0 1 .585-.396","key":"ql3yin"}],["path",{"d":"M6 18a4 4 0 0 1-1.967-.516","key":"2e4loj"}],["path",{"d":"M12 13h4","key":"1ku699"}],["path",{"d":"M12 18h6a2 2 0 0 1 2 2v1","key":"105ag5"}],["path",{"d":"M12 8h8","key":"1lhi5i"}],["path",{"d":"M16 8V5a2 2 0 0 1 2-2","key":"u6izg6"}],["circle",{"cx":"16","cy":"13","r":".5","key":"ry7gng"}],["circle",{"cx":"18","cy":"3","r":".5","key":"1aiba7"}],["circle",{"cx":"20","cy":"21","r":".5","key":"yhc1fs"}],["circle",{"cx":"20","cy":"8","r":".5","key":"1e43v0"}]],
  Newspaper: [["path",{"d":"M15 18h-5","key":"95g1m2"}],["path",{"d":"M18 14h-8","key":"sponae"}],["path",{"d":"M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-4 0v-9a2 2 0 0 1 2-2h2","key":"39pd36"}],["rect",{"width":"8","height":"4","x":"10","y":"6","rx":"1","key":"aywv1n"}]],
  BarChart3: [["path",{"d":"M3 3v16a2 2 0 0 0 2 2h16","key":"c24i48"}],["path",{"d":"M18 17V9","key":"2bz60n"}],["path",{"d":"M13 17V5","key":"1frdt8"}],["path",{"d":"M8 17v-3","key":"17ska0"}]],
  Users: [["path",{"d":"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2","key":"1yyitq"}],["path",{"d":"M16 3.128a4 4 0 0 1 0 7.744","key":"16gr8j"}],["path",{"d":"M22 21v-2a4 4 0 0 0-3-3.87","key":"kshegd"}],["circle",{"cx":"9","cy":"7","r":"4","key":"nufk8"}]],
  Download: [["path",{"d":"M12 15V3","key":"m9g1x1"}],["path",{"d":"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4","key":"ih7n3h"}],["path",{"d":"m7 10 5 5 5-5","key":"brsn70"}]],
  Aperture: [["circle",{"cx":"12","cy":"12","r":"10","key":"1mglay"}],["path",{"d":"m14.31 8 5.74 9.94","key":"1y6ab4"}],["path",{"d":"M9.69 8h11.48","key":"1wxppr"}],["path",{"d":"m7.38 12 5.74-9.94","key":"1grp0k"}],["path",{"d":"M9.69 16 3.95 6.06","key":"libnyf"}],["path",{"d":"M14.31 16H2.83","key":"x5fava"}],["path",{"d":"m16.62 12-5.74 9.94","key":"1vwawt"}]],
  Mic: [["path",{"d":"M12 19v3","key":"npa21l"}],["path",{"d":"M19 10v2a7 7 0 0 1-14 0v-2","key":"1vc78b"}],["rect",{"x":"9","y":"2","width":"6","height":"13","rx":"3","key":"s6n7sd"}]],
  Image: [["rect",{"width":"18","height":"18","x":"3","y":"3","rx":"2","ry":"2","key":"1m3agn"}],["circle",{"cx":"9","cy":"9","r":"2","key":"af1f0g"}],["path",{"d":"m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21","key":"1xmnt7"}]],
  Calendar: [["path",{"d":"M8 2v4","key":"1cmpym"}],["path",{"d":"M16 2v4","key":"4m81vk"}],["rect",{"width":"18","height":"18","x":"3","y":"4","rx":"2","key":"1hopcy"}],["path",{"d":"M3 10h18","key":"8toen8"}]],
  Search: [["path",{"d":"m21 21-4.34-4.34","key":"14j7rj"}],["circle",{"cx":"11","cy":"11","r":"8","key":"4ej97u"}]],
  RefreshCw: [["path",{"d":"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8","key":"v9h5vc"}],["path",{"d":"M21 3v5h-5","key":"1q7to0"}],["path",{"d":"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16","key":"3uifl3"}],["path",{"d":"M8 16H3v5","key":"1cv678"}]],
  Info: [["circle",{"cx":"12","cy":"12","r":"10","key":"1mglay"}],["path",{"d":"M12 16v-4","key":"1dtifu"}],["path",{"d":"M12 8h.01","key":"e9boi3"}]],
  Loader2: [["path",{"d":"M21 12a9 9 0 1 1-6.219-8.56","key":"13zald"}]],
})
