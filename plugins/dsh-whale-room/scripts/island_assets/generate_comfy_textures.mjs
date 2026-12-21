/**
 * 晴海小岛资产贴图生成：复用 vyra-free-theme 的 ComfyUI 客户端与 Qwen-Image 2.1 Turbo 工作流。
 *
 * 约定：
 *   - 地址与认证只来自环境变量 COMFYUI_URL / COMFYUI_AUTH（createComfyClient 负责解析），本脚本不读取/打印/落盘任何凭据。
 *   - 工作流必须由 buildQwenImageWorkflow 生成（qwen3vl_8b + TextEncodeQwenImage21 + ManualSigmas + QwenImage21Cache）。
 *   - 提交 POST /prompt → 每 2s 轮询 GET /history/{id} → GET /view 下载原图到 prototype/assets/island/textures/raw/。
 *
 * 用法：node scripts/island_assets/generate_comfy_textures.mjs [jobId ...]
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createComfyClient } from "../../../vyra-free-theme/src/host/comfy.js";
import { buildQwenImageWorkflow, validateWorkflow } from "../../../vyra-free-theme/src/shared/comfy-workflow.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, "../..");
const JOBS_FILE = path.join(__dirname, "comfy_jobs.json");
const OUT_DIR = path.join(PLUGIN_ROOT, "prototype/assets/island/textures/raw");

async function main() {
  const filter = new Set(process.argv.slice(2));
  const { jobs } = JSON.parse(await readFile(JOBS_FILE, "utf8"));
  const selected = jobs.filter((job) => filter.size === 0 || filter.has(job.id));
  if (selected.length === 0) throw new Error(`未找到任务：${[...filter].join(", ")}`);

  const client = createComfyClient();
  const probe = await client.probe();
  if (!probe.ok) {
    throw new Error(`ComfyUI 不可用（${client.baseUrl}）：${probe.status || probe.error || "unknown"}`);
  }
  await mkdir(OUT_DIR, { recursive: true });

  for (const job of selected) {
    const workflow = buildQwenImageWorkflow({
      prompt: job.prompt,
      negative: job.negative ?? "",
      width: job.width,
      height: job.height,
      seed: job.seed,
      filenamePrefix: job.filenamePrefix,
    });
    const issues = validateWorkflow(workflow);
    if (issues.length) throw new Error(`工作流校验失败（${job.id}）：${issues.join("; ")}`);

    const started = Date.now();
    const promptId = await client.submit(workflow, { clientId: "dsh-whale-room-island-assets" });
    console.log(`[${job.id}] queued ${promptId}`);
    const { images } = await client.wait(promptId, {
      timeoutMs: 10 * 60_000,
      intervalMs: 2_000,
      onTick: ({ waitedMs }) => {
        if (waitedMs > 0 && Math.round(waitedMs / 1000) % 30 === 0) {
          console.log(`[${job.id}] waiting ${Math.round(waitedMs / 1000)}s`);
        }
      },
    });
    if (images.length === 0) throw new Error(`[${job.id}] 任务完成但没有图片输出`);
    for (let i = 0; i < images.length; i++) {
      const buffer = await client.download(images[i]);
      const suffix = images.length > 1 ? `_${i + 1}` : "";
      const outFile = path.join(OUT_DIR, `${job.id}${suffix}.png`);
      await writeFile(outFile, buffer);
      console.log(`[${job.id}] saved ${path.relative(PLUGIN_ROOT, outFile)} (${buffer.length} bytes, ${Math.round((Date.now() - started) / 1000)}s)`);
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});