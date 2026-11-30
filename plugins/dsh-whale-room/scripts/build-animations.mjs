// 批量生成角色动作视频，并统一调色。
//
// 流程：参考图 → H3 生成 mp4 → 抽帧 → 调色对齐原画 → 重新编码 mp4
// 一次跑多个动作；每个动作独立生成，失败不影响其他。
//
// 脚本放在插件的 scripts/ 下，**输出直接写进插件的 assets/anim/**。
// 所有相对路径都基于本文件的位置解析，所以从仓库根目录或插件目录跑都行。
//
// 用法：
//   node plugins/dsh-whale-room/scripts/build-animations.mjs
//   node scripts/build-animations.mjs greet            # 在插件目录里跑
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { generateVideoH3 } from "./gen-video-h3.mjs";

// <插件根>/scripts/build-animations.mjs → <插件根>
const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = join(PLUGIN_ROOT, "assets", "anim");
const REF = join(PLUGIN_ROOT, "assets", "character", "dafeiyu-front-alpha.png");
const TMP = join(PLUGIN_ROOT, ".anim-build");

/**
 * 动作清单。
 *
 * 每个动作三分量：
 *   action —— 给 H3 的动作描述（英文，写具体动词，不要写"自然地"这种空话）
 *   frames —— 帧数（24fps）。短动作 48 帧=2s，循环用；长一点 72 帧=3s
 *   loop   —— 是否首尾相接。待机类必须接得上，否则循环时会有"跳一下"
 */
const ACTIONS = {
  idle: {
    action:
      "breathes gently, blinks slowly once, shifts her weight slightly from side to side, " +
      "her long blue hair sways softly and settles back, her expression calm and content",
    frames: 48,
  },
  greet: {
    action:
      "raises her right hand and waves cheerfully three times with a bright smile, " +
      "her head tilts slightly, the whale tail swings happily, then her hand comes back down",
    frames: 48,
  },
  talk: {
    action:
      "speaks with a lively expression, mouth moving as she talks, tilting her head from side to side, " +
      "occasionally blinking and gesturing slightly with one hand",
    frames: 72,
  },
  think: {
    action:
      "tilts her head and looks upward thoughtfully, one hand raised near her chin, " +
      "blinking slowly, her tail curling slightly",
    frames: 48,
  },
};

function run(cmd, args) {
  execFileSync(cmd, args, { stdio: "pipe" });
}

async function buildOne(name, spec) {
  const tmpDir = join(TMP, name);
  const rawFrames = join(tmpDir, "raw");
  const gradedFrames = join(tmpDir, "graded");
  const rawMp4 = join(tmpDir, `${name}-raw.mp4`);
  const finalMp4 = join(OUT_DIR, `${name}.mp4`);

  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(rawFrames, { recursive: true });
  mkdirSync(OUT_DIR, { recursive: true });

  console.info(`\n[anim] ── ${name} ────────────────────────`);
  console.info(`[anim] 生成中（${spec.frames} 帧）…`);
  const r = await generateVideoH3(REF, rawMp4, {
    action: spec.action,
    width: 512,
    height: 512,
    length: spec.frames,
    steps: 16,
    seed: spec.seed ?? 8888 + name.length,
    fps: 24,
  });
  console.info(`[anim] 生成完成 ${(r.bytes / 1024).toFixed(0)}KB，${r.seconds}s`);

  console.info("[anim] 抽帧…");
  run("ffmpeg", ["-y", "-v", "error", "-i", rawMp4, join(rawFrames, "f%03d.png")]);

  console.info("[anim] 调色…");
  run("node", [join(PLUGIN_ROOT, "scripts", "grade-video-frames.mjs"), REF, rawFrames, gradedFrames]);

  console.info("[anim] 编码…");
  run("ffmpeg", [
    "-y", "-v", "error",
    "-framerate", "24",
    "-i", join(gradedFrames, "f%03d.png"),
    "-c:v", "libx264",
    "-pix_fmt", "yuv420p",
    "-crf", "16",
    "-movflags", "+faststart",
    finalMp4,
  ]);
  console.info(`[anim] ✓ ${finalMp4}`);
  return finalMp4;
}

const want = process.argv.slice(2);
const names = want.length ? want : Object.keys(ACTIONS);

for (const name of names) {
  const spec = ACTIONS[name];
  if (!spec) {
    console.error(`[anim] 未知动作: ${name}（可选: ${Object.keys(ACTIONS).join(", ")}）`);
    continue;
  }
  if (existsSync(join(OUT_DIR, `${name}.mp4`)) && !want.includes("--force")) {
    console.info(`[anim] 跳过 ${name}（已存在，加 --force 重做）`);
    continue;
  }
  try {
    await buildOne(name, spec);
  } catch (e) {
    console.error(`[anim] ✗ ${name} 失败: ${e.message}`);
  }
}
console.info("\n[anim] 全部完成");