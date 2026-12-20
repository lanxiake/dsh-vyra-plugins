/**
 * 构建玻璃海场景：把 src/ 内联成一个自包含的单文件 index.html。
 *
 * 与上游 src/build.mjs 同构，区别只有两点：
 *   1. 多内联一份 bridge.js（宿主桥接），模板末尾有 __BRIDGE__ 挂点；
 *   2. 产物写到本目录的 index.html（被鲸屋适配器用 iframe 加载）。
 *
 * 用法：node prototype/scenes/glass-water/build.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const read = (file) => fs.readFileSync(path.join(dir, 'src', file), 'utf8');

const html = read('template.html')
  .replace('/*__CSS__*/', () => read('style.css'))
  .replace('/*__THREE__*/', () => read('three.min.js'))
  .replace('/*__GAME__*/', () => read('game.js'))
  .replace('/*__BRIDGE__*/', () => read('bridge.js'));

const dest = path.join(dir, 'index.html');
fs.writeFileSync(dest, html);
console.log(`[glass-water] built ${dest}  ${(Buffer.byteLength(html) / 1024).toFixed(1)} KB`);