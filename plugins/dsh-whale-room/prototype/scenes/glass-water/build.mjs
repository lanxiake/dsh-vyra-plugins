/**
 * 构建玻璃海场景：把 src/ 与共享角色套件内联成一个自包含的单文件 index.html。
 *
 * 与上游 src/build.mjs 同构，区别有三点：
 *   1. 多内联一份 bridge.js（宿主桥接），模板末尾有 __BRIDGE__ 挂点；
 *   2. 多内联两份角色依赖（船长已换成与主原型同一份鲸鱼女仆 Chibi 模型）：
 *        __GLTF_LOADER__     src/gltf-loader.r149.js（three r149 经典脚本版 GLTFLoader）
 *        __SHARED_CHARACTER__ prototype/shared/character/ 的去模块化内联包（单一来源）
 *   3. 产物写到本目录的 index.html（被鲸屋适配器用 iframe 加载）。
 *
 * 用法：node prototype/scenes/glass-water/build.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const read = (file) => fs.readFileSync(path.join(dir, 'src', file), 'utf8');
const sharedDir = path.resolve(dir, '../../shared/character');

/** 共享角色套件的文件顺序（依赖在前）：manifest → 表情 → 弹簧骨 → 材质 → 装配 → 入口 */
const SHARED_CHARACTER_FILES = [
  'manifest.js',
  'face-expression.js',
  'face-v2.js',
  'spring-bones.js',
  'toon-materials.js',
  'chibi-rig.js',
  'index.js',
];

/**
 * 把 ESM 格式的 shared/character/*.js 去模块化拼成一个经典脚本包：
 *   - 删掉 import 语句与 `export { ... }` 列表；
 *   - 去掉顶层 `export ` 关键字（这些文件不 import three，全部经 createWhaleCharacterKit(THREE) 注入）；
 *   - 包进 IIFE，挂钩 window.WhaleCharacter 供 game.js 使用。
 */
function buildSharedCharacterBundle() {
  let code = '';
  for (const file of SHARED_CHARACTER_FILES) {
    let src = fs.readFileSync(path.join(sharedDir, file), 'utf8');
    src = src.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '');
    src = src.replace(/^export\s*\{[\s\S]*?\};?\s*$/gm, '');
    src = src.replace(/^export\s+/gm, '');
    code += `\n/* ---- shared/character/${file} ---- */\n${src.trim()}\n`;
  }
  return `(function () {\n'use strict';\n${code}
window.WhaleCharacter = {
  CHARACTER_MANIFEST, resolveCharacterModelUrl, createWhaleCharacterKit,
  EXPRESSION_KEYS, expressionWeights, CLIP_EXPRESSIONS, MANUAL_PRESETS, createFaceController, clipExpressionAt,
};
})();`;
}

const html = read('template.html')
  .replace('/*__CSS__*/', () => read('style.css'))
  .replace('/*__THREE__*/', () => read('three.min.js'))
  .replace('/*__GLTF_LOADER__*/', () => read('gltf-loader.r149.js'))
  .replace('/*__SHARED_CHARACTER__*/', () => buildSharedCharacterBundle())
  .replace('/*__GAME__*/', () => read('game.js'))
  .replace('/*__BRIDGE__*/', () => read('bridge.js'));

const dest = path.join(dir, 'index.html');
fs.writeFileSync(dest, html);
console.log(`[glass-water] built ${dest}  ${(Buffer.byteLength(html) / 1024).toFixed(1)} KB`);