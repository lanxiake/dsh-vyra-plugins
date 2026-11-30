/**
 * 只生成一条，指定动作 + 输出路径 + seed（实验用）。
 *
 * 用法：
 *   node scripts/gen-one.mjs <动作> <输出.mp4> <seed> [帧数]
 *
 * ⚠ 帧数必须能传：第一次测 8 秒片时漏了这个参数，`length` 落到默认 48，
 * 出来的仍是 2.33 秒，而耗时 50 秒看起来"很正常"，差点误判成
 * "长片不增加耗时"。实测帧数是最容易漏掉的参数。
 */
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import { CATALOG_BY_ID } from "../src/shared/action-catalog.js";
import { generateVideoH3 } from "./gen-video-h3.mjs";

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), "..");
const REF = join(PLUGIN, ".refs", "green");

const [actionId, out, seedArg, framesArg] = process.argv.slice(2);
if (!actionId || !out) {
  console.error("用法: node scripts/gen-one.mjs <动作> <输出.mp4> <seed> [帧数]");
  process.exit(1);
}
const spec = CATALOG_BY_ID.get(actionId);
if (!spec) throw new Error("未知动作: " + actionId);

const refs = [join(REF, `${spec.body}.jpg`)];
if (spec.face) refs.push(join(REF, `${spec.face}.jpg`));

// 帧数：命令行 > 目录里的 > 默认 48
const frames = framesArg ? Number(framesArg) : spec.frames;

mkdirSync(dirname(out), { recursive: true });

console.log(`[one] ${actionId}  ${frames}帧 (${(frames / 24).toFixed(1)}s)`);

const r = await generateVideoH3(refs, out, {
  action: spec.act,
  expression: spec.expr ?? "",
  width: 512, height: 512,
  length: frames, steps: 16,
  seed: Number(seedArg ?? 20260000),
  fps: 24,
  placement: spec.placement ?? "normal",
  prefix: `one/${actionId}_${seedArg}_${frames}`,
});
console.log(JSON.stringify(r));
