/**
 * 构图 A/B —— 同一动作、同一 seed，只换构图措辞，量出哪种真的有效。
 *
 * 为什么必须受控：构图这件事的措辞很容易"看着有道理"，但实测预期是相反的
 * （"脚贴底边"反而把角色拉满画框）。只有同动作同 seed 的对照才说明问题。
 *
 * 用法：
 *   node scripts/ab-framing.mjs run
 *   node scripts/ab-framing.mjs hop --length 48
 */
import { mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { CATALOG_BY_ID } from "../src/shared/action-catalog.js";
import { generateVideoH3 } from "./gen-video-h3.mjs";

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(PLUGIN, ".bench", "ab");

const VARIANTS = {
  A_base: "",

  B_margin:
    "She occupies the middle of the frame with a wide margin all around her, " +
    "and there is clear empty background space above her head. " +
    "Her whole body stays the same size for the entire shot and never fills the frame.",

  C_explicit_size:
    "Her whole body takes up only about seventy percent of the height of the frame, " +
    "leaving generous empty background above her head and below her feet.",

  D_small_and_room:
    "The character is drawn small in the frame, roughly seventy percent of the frame height, " +
    "standing in the middle with lots of empty white space above her head so that she has room " +
    "to move upward without ever touching the top edge.",

  E_zoom_out:
    "This is a wide full-body shot with the camera pulled well back: the girl is small in the " +
    "middle of a large empty white frame, with wide white margins on every side of her.",
};

const argv = process.argv.slice(2);
const action = argv.find((a) => !a.startsWith("--")) ?? "run";
const spec = CATALOG_BY_ID.get(action);
if (!spec) throw new Error("未知动作: " + action);

mkdirSync(OUT, { recursive: true });
const seed = 20260000 + 7919; // 固定，跨变体一致

const results = [];
for (const [tag, framing] of Object.entries(VARIANTS)) {
  const out = join(OUT, `${action}-${tag}.mp4`);
  console.info(`\n[ab] ── ${tag} ──`);
  const t0 = Date.now();
  try {
    await generateVideoH3([join(PLUGIN, ".refs", "padded", `${spec.body}.jpg`)], out, {
      action: spec.act,
      expression: spec.expr ?? "",
      width: 512, height: 512, length: spec.frames, steps: 16,
      seed, fps: 24, prefix: `ab/${action}-${tag}`,
      framingOverride: framing,
    });
    console.info(`[ab] ${tag} 完成 ${Math.round((Date.now() - t0) / 1000)}s`);
    results.push({ tag, out });
  } catch (e) {
    console.error(`[ab] ${tag} 失败: ${e.message}`);
  }
}

// 量构图
const measure = join(PLUGIN, "scripts", "frame-fill.py");
console.info("\n[ab] === 构图对照 ===");
try {
  execFileSync("python", [measure, ...results.map((r) => r.out)], { stdio: "inherit" });
} catch {
  console.info("[ab] 量测失败，请手动跑 python scripts/frame-fill.py");
}
console.info("\n[ab] 产物在 " + OUT);
