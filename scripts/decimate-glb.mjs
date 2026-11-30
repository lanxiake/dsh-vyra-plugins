// 用 ComfyUI 的 DecimateMesh 给已有的 GLB 减面，并重新导出。
//
// 为什么要这一步：Hunyuan3D 出的模型是 67 万三角面（20MB）。
// 一个角色 60FPS 没问题，但房间里要站好几个角色、还要留预算给动画和特效时就不够了。
// 目标降到 3~5 万面，视觉损失几乎看不出来（Q 版角色本来就没有高频细节）。
//
// 注意：DecimateMesh 的 placement_mode 是 ComfyUI 的"动态下拉"节点，
// qem 模式带的子参数必须以扁平键出现，试过几次都被 schema 拒。
// 这里用 midpoint —— 静态选项、无隐藏参数、稳定可用。
//
// 用法：
//   node scripts/decimate-glb.mjs <输入.glb> <输出.glb> [--faces 40000]
//   前置：把输入 GLB 放进 ComfyUI 的 input/3d/ 目录（脚本会自动复制）
import { mkdirSync, writeFileSync, readFileSync, copyFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const BASE = "http://127.0.0.1:8188";
const AUTH = process.env.COMFYUI_AUTH;
const headers = {
  authorization: "Basic " + Buffer.from(AUTH ?? "").toString("base64"),
  "content-type": "application/json",
};

const INPUT_3D_DIR = process.env.COMFYUI_INPUT_3D
  ?? "E:/ComfyUI_windows_portable/ComfyUI/input/3d";

async function waitAndDownload(promptId, outFile, timeoutMs = 900_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const res = await fetch(`${BASE}/history/${promptId}`, { headers });
    const json = await res.json();
    const entry = json[promptId];
    if (entry) {
      if (entry.status?.status_str === "error") {
        throw new Error("减面失败: " + JSON.stringify(entry.status).slice(0, 1200));
      }
      for (const node of Object.values(entry.outputs ?? {})) {
        for (const f of [...(node["3d"] ?? []), ...(node.glb ?? [])]) {
          const url = `${BASE}/view?filename=${encodeURIComponent(f.filename)}&subfolder=${encodeURIComponent(f.subfolder ?? "")}&type=${f.type ?? "output"}`;
          const r = await fetch(url, { headers });
          if (!r.ok) continue;
          const buf = Buffer.from(await r.arrayBuffer());
          mkdirSync(dirname(outFile), { recursive: true });
          writeFileSync(outFile, buf);
          return { file: outFile, bytes: buf.length };
        }
      }
    }
    if (Date.now() - started > 5000 && Date.now() - started < 6000) {
      console.error("[decimate] 处理中…");
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("等待超时");
}

/**
 * 减面。
 * @param {string} inputFile 本地 GLB 路径（会被复制进 ComfyUI 的 input/3d）
 * @param {string} outFile 输出路径
 * @param {{faces:number, prefix:string}} opts
 */
export async function decimateGlb(inputFile, outFile, { faces = 40000, prefix = "whale/decimated" } = {}) {
  const name = basename(inputFile);
  mkdirSync(INPUT_3D_DIR, { recursive: true });
  copyFileSync(inputFile, join(INPUT_3D_DIR, name));

  const graph = {
    "1": { class_type: "Load3DAdvanced", inputs: { model_file: `3d/${name}`, viewport_state: "{}", width: 512, height: 512 } },
    // Load3D 输出的是 FILE_3D，DecimateMesh 要 MESH，中间必须过 Get3DComponents
    "2": { class_type: "Get3DComponents", inputs: { model_3d: ["1", 0] } },
    "3": { class_type: "DecimateMesh", inputs: { mesh: ["2", 0], target_face_count: faces, placement_mode: "midpoint" } },
    "4": { class_type: "MeshSmoothNormals", inputs: { mesh: ["3", 0], crease_angle: 60 } },
    "5": { class_type: "SaveGLB", inputs: { mesh: ["4", 0], filename_prefix: prefix } },
  };

  const res = await fetch(`${BASE}/prompt`, { method: "POST", headers, body: JSON.stringify({ prompt: graph }) });
  const j = await res.json();
  if (j.node_errors && Object.keys(j.node_errors).length) {
    throw new Error("节点错误: " + JSON.stringify(j.node_errors).slice(0, 1600));
  }
  return waitAndDownload(j.prompt_id, outFile);
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("/scripts/decimate-glb.mjs")) {
  const argv = process.argv.slice(2);
  const [input, out] = argv;
  if (!input || !out) {
    console.error("用法: node scripts/decimate-glb.mjs <输入.glb> <输出.glb> [--faces N]");
    process.exit(1);
  }
  const fi = argv.indexOf("--faces");
  const faces = fi === -1 ? 40000 : Number(argv[fi + 1]);
  const r = await decimateGlb(input, out, { faces });
  console.log(JSON.stringify(r));
}