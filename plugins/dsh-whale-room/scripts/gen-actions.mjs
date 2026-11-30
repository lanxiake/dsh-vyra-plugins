/**
 * 按目录批量生成动作视频（H3 Ref2VA）—— 素材生产的正式入口。
 *
 * ## 职责边界
 *
 * 本脚本**只负责生成素材**：参考图 + 文案 → 一条 512×512 / 24fps 的 mp4。
 * 抠图、色键、编码这些后期工序不在这里，也不属于本脚本的职责。
 *
 * 交付物：assets/anim/<动作>.mp4（原始生成视频，背景是 H3 画的白底）。
 *
 * ## 用法
 *
 *   node scripts/gen-actions.mjs --export-catalog   # 导出目录给外部工序读
 *   node scripts/gen-actions.mjs --list             # 看清单与进度
 *   node scripts/gen-actions.mjs nod yawn           # 只做指定动作
 *   node scripts/gen-actions.mjs                    # 做所有还没做的
 *   node scripts/gen-actions.mjs --force idle       # 强制重做
 *   node scripts/gen-actions.mjs --steps=16         # 覆盖采样步数
 *
 * ## 断点续跑
 *
 * 目标 mp4 存在且时长合理就跳过。随时可以 Ctrl-C，重跑同一条命令即续。
 * 这是刻意设计的：92 条 × ~100 秒 ≈ 2.5 小时，中途一定会有中断。
 */
import { mkdirSync, existsSync, statSync, writeFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { ALL_ACTIONS as CATALOG, ALL_BY_ID as CATALOG_BY_ID } from "../src/shared/action-catalog.js";
import { generateVideoH3 } from "./gen-video-h3.mjs";

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), "..");
const REF_DIR = join(PLUGIN, ".refs");
const OUT_DIR = join(PLUGIN, "assets", "anim");
const BUILD = join(PLUGIN, ".anim-build");
const CATALOG_JSON = join(BUILD, "catalog.json");

/**
 * 参考图路径。
 *
 * 优先级：`.refs/green/` > `.refs/padded/` > `.refs/`。
 *
 * `green` 版是**加边 + 绿底**：加边统一构图尺度，绿底让 H3 照着画绿幕
 * （白底参考图会出白底视频，提示词压不过参考图那一眼）。
 * 见 scripts/green-reference.py / pad-reference.py。
 */
function refPath(id) {
  for (const dir of ["green", "padded", ""]) {
    const p = dir ? join(REF_DIR, dir, `${id}.jpg`) : join(REF_DIR, `${id}.jpg`);
    if (existsSync(p)) return p;
  }
  throw new Error(
    `参考图缺失: ${id}（先跑 python scripts/pad-reference.py && python scripts/green-reference.py）`,
  );
}

/**
 * 一条 mp4 算不算"已生成"。
 *
 * 判据用**文件大小 + 时长**，不是只看存在：
 * 中断留下的半截文件、0 字节文件、H3 出错写出来的空壳，都必须当"没做"，
 * 否则续跑会跳过它们，最后少素材还不报错。
 */
function clipOk(mp4) {
  if (!existsSync(mp4)) return false;
  if (statSync(mp4).size < 60_000) return false;   // 实测有效片 ≥ 200KB
  try {
    const out = execFileSync("ffprobe", [
      "-v", "error", "-select_streams", "v:0",
      "-show_entries", "stream=width,height,nb_frames",
      "-show_entries", "format=duration",
      "-of", "csv=p=0", mp4,
    ], { encoding: "utf8" });
    const dur = Number((out.match(/([\d.]+)\s*$/) ?? [])[1] ?? 0);
    if (!(dur > 0.8)) return false;
    if (!/512,[0-9]+,[0-9]+|512/.test(out)) return false;
    return true;
  } catch {
    return false;
  }
}

/** 已经生成好的动作 id 集合。 */
function generated() {
  if (!existsSync(OUT_DIR)) return new Set();
  return new Set(
    readdirSync(OUT_DIR)
      .filter((f) => f.endsWith(".mp4"))
      .map((f) => f.slice(0, -4))
      .filter((id) => CATALOG_BY_ID.has(id) && clipOk(join(OUT_DIR, id + ".mp4"))),
  );
}

async function buildOne(spec, { steps = 16, force = false } = {}) {
  const out = join(OUT_DIR, `${spec.id}.mp4`);
  if (!force && clipOk(out)) {
    console.info(`[gen] 跳过 ${spec.id}（已生成）`);
    return { skipped: true };
  }

  const refs = [refPath(spec.body)];
  if (spec.face) refs.push(refPath(spec.face));

  console.info(`\n[gen] ── ${spec.id} ──────────────────────────────`);
  console.info(`[gen] 参考 ${spec.body}${spec.face ? ` + ${spec.face}(表情)` : ""}` +
    `   ${spec.frames}帧  ${spec.loop ? "循环" : "一次性"}` +
    `${spec.placement === "low" ? "  构图=low(留顶空)" : ""}`);

  const t0 = Date.now();
  // --force 时 seed 必须变，否则 ComfyUI 会全量缓存命中、秒回旧产物
  // （实测：改提示词后重做 run，3 秒"完成"，指标与上一版一字不差）。
  const seedBase = spec.seed ?? (20260000 + hashStr(spec.id));

  // 绿色闸门：不达标就换 seed 重来。MAX_TRIES 是实测下来的余量——
  // 守得住的概率约 86%~100%，3 次还不过说明这条提示词本身有问题，该人看。
  const MAX_TRIES = 3;
  let lastKey = null;

  // 长片：按段落展开（beats 只用来提示我写 prose 时有几拍，不直接进提示词）
  const isLong = (spec.frames ?? 0) > 90;
  if (isLong && Array.isArray(spec.beats)) {
    console.info(`[gen] 长片 ${(spec.frames / 24).toFixed(1)}s，${spec.beats.length} 拍: ` +
      spec.beats.join(' → '));
  }

  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    const seed = seedBase + (force ? 7919 : 0) + (attempt - 1) * 104729;
    const r = await generateVideoH3(refs, out, {
      action: spec.act,
      expression: spec.expr ?? "",
      width: 512,
      height: 512,
      length: spec.frames,
      steps,
      // 确定性 seed：同一个动作永远出同一条，方便复查与精确重做
      seed,
      fps: 24,
      // 会往上冲的动作把角色摆在画面下部，给上升留出空间（见 gen-video-h3 的 placement）
      placement: spec.placement ?? "normal",
      prefix: `whale/${spec.id}`,
    });

    // 循环长片：尾部交叉淡入开头，让 loop 接缝不跳。
    // 必须放在绿幕体检之前——它改的是内容，改完再判才是最终状态。
    if (spec.loop && spec.fade) {
      const faded = join(OUT_DIR, `_xf_${spec.id}.mp4`);
      execFileSync(process.env.PYTHON ?? "python", [
        join(PLUGIN, "scripts", "crossfade-loop.py"), out, faded,
        "--fade", String(spec.fade),
      ], { stdio: "inherit" });
      const { renameSync, rmSync } = await import("node:fs");
      rmSync(out);
      renameSync(faded, out);
    }

    // walk-right：素材里没有朝右的全身侧视图，水平翻转是最稳的
    if (spec.mirror) {
      const mirrored = join(OUT_DIR, `_m_${spec.id}.mp4`);
      execFileSync("ffmpeg", [
        "-y", "-v", "error", "-i", out,
        "-vf", "hflip", "-c:v", "libx264", "-crf", "16",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", mirrored,
      ]);
      const { renameSync, rmSync } = await import("node:fs");
      rmSync(out);
      renameSync(mirrored, out);
    }

    if (!clipOk(out)) {
      throw new Error(`产出校验未过（${statSync(out).size} 字节）`);
    }

    lastKey = keyOk(out);
    if (lastKey.ok) {
      const tag = lastKey.unknown ? "" : `  绿幕${(lastKey.min * 100).toFixed(0)}%`;
      console.info(`[gen] ✓ ${spec.id}  ${(r.bytes / 1024).toFixed(0)}KB  ` +
        `${r.seconds}s${tag}${attempt > 1 ? `  (第${attempt}次)` : ""}`);
      return { skipped: false, ms: Date.now() - t0, out };
    }
    console.info(`[gen] ! ${spec.id} 绿幕不达标 ` +
      `(${(lastKey.min * 100).toFixed(0)}%~${(lastKey.max * 100).toFixed(0)}%)，` +
      `第 ${attempt}/${MAX_TRIES} 次重来`);
  }

  throw new Error(
    `绿幕连续 ${MAX_TRIES} 次不达标（最近 ${(lastKey.min * 100).toFixed(0)}%），` +
    `需要人工检查提示词`,
  );
}

function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h) % 100000;
}

/**
 * 绿幕体检：生成后立刻判，不合格当场换 seed 重来。
 *
 * ## 为什么必须有这道闸门
 *
 * 绿幕**不能只靠提示词保证**。实测到过一次「上绿下白」：
 * H3 在画面下方画了一片白色反光/地面，那片白和角色本体在像素上无法区分，
 * 后处理只能把它当角色留着，于是绿幕边缘多出一大块白。
 *
 * 加了 "no floor / no ground" 之后，同一动作重复 5 次全部守住（5/5）——
 * 但这仍然是概率，不是保证。所以判据要落在**生成之后、后处理之前**：
 * 判不过就换 seed 重来，绝不让坏素材流到下游。
 *
 * ## 判据：底色是「绿倾向」，不是「饱和绿」（这条被实测修正过一次）
 *
 * 最初用 `(G - max(R,B)) / 200 >= 0.42`，即要求 G 至少高出 84。
 * 结果 idle-cold 被判失败——但它的底色其实是**正常的浅绿** (170,238,175)：
 * G 比 R/B 高约 68，是同一片绿幕被画淡了，不是白底。
 *
 * 白底和淡绿的真正区别在于**有没有绿倾向**，而不在于差值多大：
 *     白底             (251,251,251)   G - max(R,B) = 0
 *     淡绿（真绿幕）   (170,238,175)   G - max(R,B) = 63
 *     标准绿           (110,235,109)   G - max(R,B) = 126
 *     角色（深蓝/白/金）                G - max(R,B) < 20
 *
 * 所以判据改成两级：
 *     ① 弱判据 GREEN_MIN = 30：只要有明确绿倾向就算绿幕
 *     ② 同时要求**四角一致**且**占画面足够大**，排除"角色身上有绿装饰"
 *
 * 归一化那一步用更严的阈值（饱和绿才铺纯绿），不受这里影响。
 */
const GREEN_MIN = 30;      // G 比 max(R,B) 至少高这么多
const OK_RATIO = 0.25;     // 绿倾向像素占画布 ≥ 25%
const MAX_SPREAD = 0.15;   // 帧间差过大（半绿半白）也判失败

function keyStats(mp4, frames = 5) {
  const probe = execFileSync("ffprobe", [
    "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp4,
  ], { encoding: "utf8" });
  const dur = Number(probe.trim()) || 1;
  const ratios = [];
  for (let i = 0; i < frames; i++) {
    const t = (dur * (i + 0.5)) / frames;
    const raw = execFileSync("ffmpeg", [
      "-v", "error", "-ss", String(t), "-i", mp4,
      "-frames:v", "1", "-vf", "scale=128:128",
      "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
    ], { maxBuffer: 1 << 24 });
    const n = raw.length / 3;
    let green = 0;
    for (let k = 0; k < n; k++) {
      const r = raw[k * 3], g = raw[k * 3 + 1], b = raw[k * 3 + 2];
      if (g - Math.max(r, b) >= GREEN_MIN) green++;
    }
    ratios.push(green / n);
  }
  return { min: Math.min(...ratios), max: Math.max(...ratios) };
}

function keyOk(mp4) {
  try {
    const s = keyStats(mp4);
    return { ok: s.min >= OK_RATIO && s.max - s.min < MAX_SPREAD, min: s.min, max: s.max };
  } catch {
    // 量不出来时不拦（宁放过也不误杀），后处理还有一道体检
    return { ok: true, unknown: true };
  }
}


/* ------------------------------------------------------------ CLI */

const argv = process.argv.slice(2);

if (argv.includes("--export-catalog")) {
  mkdirSync(BUILD, { recursive: true });
  writeFileSync(CATALOG_JSON, JSON.stringify(CATALOG, null, 2), "utf8");
  console.info(`已导出 ${CATALOG.length} 个动作 → ${CATALOG_JSON}`);
  process.exit(0);
}

if (argv.includes("--list")) {
  const gen = generated();
  const total = CATALOG.length;
  console.info(`动作总数 ${total}   已生成 ${gen.size}   待生成 ${total - gen.size}`);
  for (const g of ["base", "move", "emotion", "gesture", "interact", "agent", "pose", "ambient"]) {
    const all = CATALOG.filter((a) => a.group === g);
    const got = all.filter((a) => gen.has(a.id));
    const bar = "█".repeat(Math.round((got.length / all.length) * 12)).padEnd(12, "·");
    console.info(`  ${g.padEnd(10)} ${String(got.length).padStart(3)}/${String(all.length).padStart(3)}  ${bar}`);
  }
  const miss = CATALOG.filter((a) => !gen.has(a.id));
  if (miss.length) {
    console.info(`\n待生成 ${miss.length} 个:`);
    console.info("  " + miss.map((a) => a.id).join(" "));
  } else {
    console.info("\n全部生成完毕。");
  }
  process.exit(0);
}

const want = argv.filter((a) => !a.startsWith("--"));
const force = argv.includes("--force");
const stepsArg = argv.find((a) => a.startsWith("--steps="));
const steps = stepsArg ? Number(stepsArg.split("=")[1]) : 16;

mkdirSync(OUT_DIR, { recursive: true });

// 默认：所有还没生成过的
let names = want;
if (!names.length) {
  const gen = generated();
  names = CATALOG.filter((a) => !gen.has(a.id)).map((a) => a.id);
}

if (!names.length) {
  console.info("[gen] 全部已生成。");
  process.exit(0);
}

console.info(`[gen] 待生成 ${names.length} 个动作，steps=${steps}`);

const fails = [];
let i = 0;
for (const name of names) {
  i++;
  const spec = CATALOG_BY_ID.get(name);
  if (!spec) {
    console.error(`[gen] 未知动作: ${name}`);
    fails.push(name);
    continue;
  }
  console.info(`[gen] (${i}/${names.length})`);
  try {
    await buildOne(spec, { steps, force });
  } catch (e) {
    console.error(`[gen] ✗ ${name} 失败: ${String(e.message).slice(0, 400)}`);
    fails.push(name);
  }
}

console.info(`\n[gen] 生成结束。成功 ${names.length - fails.length}/${names.length}`);
if (fails.length) {
  console.info(`[gen] 失败: ${fails.join(" ")}`);
  console.info("[gen] 重跑同一条命令即可续跑");
  process.exitCode = 1;
}
