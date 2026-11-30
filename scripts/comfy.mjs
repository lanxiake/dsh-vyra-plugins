// ComfyUI 客户端：提交工作流 → 轮询 → 下载产物。
// 凭据从环境变量读，不硬编码。
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { buildQwenImageWorkflow } from "../plugins/vyra-free-theme/src/shared/comfy-workflow.js";

const BASE = "http://127.0.0.1:8188";
const AUTH = process.env.COMFYUI_AUTH;
if (!AUTH) {
  console.error("缺少 COMFYUI_AUTH 环境变量");
  process.exit(1);
}
const headers = {
  authorization: "Basic " + Buffer.from(AUTH).toString("base64"),
  "content-type": "application/json",
};

async function submit(prompt, { width, height, seed }) {
  const res = await fetch(`${BASE}/prompt`, {
    method: "POST",
    headers,
    body: JSON.stringify({ prompt: buildQwenImageWorkflow({ prompt, width, height, seed }) }),
  });
  const json = await res.json();
  if (json.node_errors && Object.keys(json.node_errors).length > 0) {
    throw new Error("工作流节点报错: " + JSON.stringify(json.node_errors));
  }
  return json.prompt_id;
}

async function waitFor(promptId, timeoutMs = 600_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const res = await fetch(`${BASE}/history/${promptId}`, { headers });
    const json = await res.json();
    const entry = json[promptId];
    if (entry) {
      if (entry.status?.status_str === "error") {
        throw new Error("生成失败: " + JSON.stringify(entry.status).slice(0, 800));
      }
      if (entry.outputs) return entry.outputs;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("等待超时");
}

async function download(outputs, outPath) {
  for (const node of Object.values(outputs)) {
    for (const img of node.images ?? []) {
      const url = `${BASE}/view?filename=${encodeURIComponent(img.filename)}&subfolder=${encodeURIComponent(img.subfolder ?? "")}&type=${img.type ?? "output"}`;
      const res = await fetch(url, { headers });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, buf);
      return { file: outPath, bytes: buf.length, source: img.filename };
    }
  }
  throw new Error("产物里没有图片");
}

/** 生成一张图。 */
export async function generate(prompt, outPath, { width = 1536, height = 1024, seed = 20261128 } = {}) {
  const id = await submit(prompt, { width, height, seed });
  const outputs = await waitFor(id);
  return download(outputs, outPath);
}

// 直接运行时：node scripts/comfy.mjs <prompt> <out.png> [w] [h] [seed]
if (process.argv[1]?.replace(/\\/g, "/").endsWith("/scripts/comfy.mjs")) {
  const [, , prompt, out, w, h, s] = process.argv;
  if (!prompt || !out) {
    console.error("用法: node scripts/comfy.mjs <prompt> <out.png> [width] [height] [seed]");
    process.exit(1);
  }
  const r = await generate(prompt, out, {
    width: Number(w ?? 1536),
    height: Number(h ?? 1024),
    seed: Number(s ?? 20261128),
  });
  console.log(JSON.stringify(r));
}
