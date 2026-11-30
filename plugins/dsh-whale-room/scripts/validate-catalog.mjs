/**
 * 校验动作目录的完整性 —— 生成的最后一道静态检查。
 *
 * ## 为什么需要

 * 目录里有几处**一旦写错就会静默出错**的地方：
 *
 *   · 文件名的时长后缀与 frames 不符
 *     → 素材演 7 秒但叫 `-8s`，下游按名字排时序就会错位
 *   · loop: true 但没给 fade
 *     → 循环片不做交叉淡化，每圈接缝都跳
 *   · 参考图用了不存在的编号
 *     → 生成时报错，但那时已经排进批次了，白等一轮
 *   · id 重复
 *     → 后一个覆盖前一个，少素材且不报错
 *
 * 这些都是纯静态可查的，生成前一次跑完最省事。
 *
 * 用法：node scripts/validate-catalog.mjs
 */
import { ALL_ACTIONS, LONG_CATALOG, CATALOG } from "../src/shared/action-catalog.js";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), "..");
const REF_DIR = join(PLUGIN, ".refs");

const problems = [];

// ① id 唯一
const seen = new Map();
for (const a of ALL_ACTIONS) {
  if (seen.has(a.id)) problems.push(`id 重复: ${a.id}`);
  seen.set(a.id, a);
}

// ② 长动作的文件名时长后缀必须与 frames 一致
for (const a of LONG_CATALOG) {
  const m = a.id.match(/-([0-9.]+)s$/);
  if (!m) {
    problems.push(`${a.id}: 长动作的文件名缺少时长后缀（应为 -<秒>s）`);
    continue;
  }
  const want = Number(m[1]);
  const got = a.frames / 24;
  if (Math.abs(want - got) > 0.01) {
    problems.push(`${a.id}: 文件名写 ${want}s，但 frames=${a.frames}（${got.toFixed(2)}s）`);
  }
  if (!Array.isArray(a.beats) || a.beats.length < 2) {
    problems.push(`${a.id}: 长动作应有 beats 分段（至少 2 拍）`);
  }
}

// ③ 循环片必须有 fade
//
// ⚠ 短片（CATALOG）的 loop 是**客户端语义**（循环播放），当初没做交叉淡化，
// 因为 2 秒片的接缝不明显。实测 idle 接缝比 3.17（判 MINOR），确实能接受。
// 长片（LONG_CATALOG）每圈都接，必须淡化——所以这里只对长片强制。
for (const a of LONG_CATALOG) {
  if (a.loop && !a.fade) {
    problems.push(`${a.id}: 长循环片 loop=true 但没设 fade，接缝会跳`);
  }
  if (!a.loop && a.fade) {
    problems.push(`${a.id}: 设了 fade 但 loop=false，淡化了却只播一次`);
  }
}

// 短片的循环不加 fade 是既有事实，只做提示，不算错误
const shortLoopsNoFade = CATALOG.filter((a) => a.loop && !a.fade);

// ④ 参考图存在（用绿底版，生成实际读这个）
for (const a of ALL_ACTIONS) {
  for (const key of ["body", "face"]) {
    const id = a[key];
    if (!id) continue;
    const p = join(REF_DIR, "green", `${id}.jpg`);
    if (!existsSync(p)) problems.push(`${a.id}: 参考图缺少 ${key}=${id}（${p}）`);
  }
}

// ⑤ 时长与动作类型匹配
for (const a of LONG_CATALOG) {
  const s = a.frames / 24;
  if (s < 4.5) problems.push(`${a.id}: ${s.toFixed(1)}s 太短，不像长动作`);
  if (s > 10) problems.push(`${a.id}: ${s.toFixed(1)}s 超过 10 秒，模型容易跑偏`);
}

// 汇总
console.log(`短片 ${CATALOG.length} 个 / 长动作 ${LONG_CATALOG.length} 个 / 合计 ${ALL_ACTIONS.length} 个`);
const loops = ALL_ACTIONS.filter((a) => a.loop);
console.log(`循环片 ${loops.length} 个（其中长循环 ${loops.filter((a) => a.fade).length} 个做了交叉淡化）`);

const byGroup = {};
for (const a of ALL_ACTIONS) byGroup[a.group] = (byGroup[a.group] || 0) + 1;
console.log("分组:", JSON.stringify(byGroup));

const durs = LONG_CATALOG.map((a) => a.frames / 24).sort((x, y) => x - y);
console.log(`长动作时长 ${durs[0]}s ~ ${durs[durs.length - 1]}s，总帧数 ${ALL_ACTIONS.reduce((s, a) => s + a.frames, 0)}`);

if (shortLoopsNoFade.length) {
  console.log(`\n提示: ${shortLoopsNoFade.length} 个短片循环未做交叉淡化（2 秒片接缝可接受，实测 idle 比 3.17）`);
}

if (problems.length) {
  console.log(`\n✗ ${problems.length} 个问题:`);
  for (const p of problems) console.log("  " + p);
  process.exitCode = 1;
} else {
  console.log("\n✓ 目录检查全部通过");
}
