/**
 * 批量生产编排：先补旧素材，再出新动作，最后统一后处理。
 *
 * ## 为什么分两批
 *
 * 13 条旧素材是绿幕改造前生成的（白底），必须 `--force` 重做；
 * 81 条新动作是"还没有"。两者在 gen-actions 里的跳过逻辑不同，
 * 混在一起跑会被"已存在就跳过"拦掉。
 *
 * ## 断点续跑
 *
 * 每一批自己都幂等（存在且绿幕达标就跳过），所以中途断了直接重跑本脚本即可。
 * 后处理（归一→构图→体检）也幂等。
 *
 * 用法：
 *   node scripts/run-batch.mjs                 # 全量
 *   node scripts/run-batch.mjs --skip-redo     # 只出新动作
 *   node scripts/run-batch.mjs --no-finalize   # 只生成不后期
 */
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), "..");
const PY = process.env.PYTHON ?? "python";

const argv = process.argv.slice(2);
const skipRedo = argv.includes("--skip-redo");
const noFinalize = argv.includes("--no-finalize");

/** 绿幕改造前生成、需要重做的白底素材。 */
const LEGACY_WHITE = [
  "idle", "laugh", "greet", "talk", "think", "walk-left",
  "shy", "yawn", "hop", "cheer", "run", "sit-hug-tail",
];

function run(cmd, args, label) {
  const t0 = Date.now();
  console.info(`\n${"=".repeat(64)}\n${label}\n${"=".repeat(64)}`);
  try {
    execFileSync(cmd, args, { cwd: PLUGIN, stdio: "inherit" });
    console.info(`\n[✓] ${label}  用时 ${Math.round((Date.now() - t0) / 1000)}s`);
    return true;
  } catch (e) {
    console.error(`\n[✗] ${label} 失败: ${e.message}`);
    return false;
  }
}

const started = Date.now();

// ① 重做白底旧素材
if (!skipRedo) {
  console.info(`\n【阶段 1】重做 ${LEGACY_WHITE.length} 条白底旧素材`);
  run("node", ["scripts/gen-actions.mjs", "--force", ...LEGACY_WHITE],
      "重做旧素材");
}

// ② 生成所有还缺的
console.info(`\n【阶段 2】生成剩余动作`);
run("node", ["scripts/gen-actions.mjs"], "生成新动作");

// ③ 后处理：归一绿底 → 统一构图 → 体检
if (!noFinalize) {
  console.info(`\n【阶段 3】后处理`);
  // 只处理绿幕达标的片子（finalize 自己会跳过白底）
  const out = execFileSync(PY, ["scripts/key-reliability.py"], {
    cwd: PLUGIN, encoding: "utf8",
  });
  const green = out.split("\n")
    .filter((l) => /\sOK\s/.test(l))
    .map((l) => l.trim().split(/\s+/)[0])
    .filter(Boolean);
  console.info(`绿幕达标 ${green.length} 条，开始后处理…`);
  if (green.length) {
    run(PY, ["scripts/finalize-assets.py", ...green], "归一 + 构图 + 体检");
  }
}

console.info(`\n全部结束，总用时 ${Math.round((Date.now() - started) / 60000)} 分钟`);
