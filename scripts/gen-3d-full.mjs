// 图 → 3D（完整版）：生成形状 → UV 展开 → 把体素颜色烘成贴图 → 减面 → 导出 GLB。
//
// 为什么需要这么多步：ComfyUI 里 Hunyuan3D 的原生图只出**形状**，导出的 GLB
// 是一个没有 UV、没有贴图、没有法线的灰模（约 60~70 万三角面）。直接用会有三个问题：
//   ① 灰的，放进场景里完全不像角色；
//   ② 面数太高，浏览器里掉帧；
//   ③ 没有法线，光照是错的。
//
// 所以补三步：
//   UnwrapMesh      → 生成 UV（否则贴图无处可贴）
//   BakeTextureFromVoxel → 用扩散阶段的体素颜色烘出 baseColor 贴图
//   DecimateMesh    → 减面到浏览器友好的量级
//   MeshSmoothNormals → 补法线
//
// 用法：
//   node scripts/gen-3d-full.mjs <输入图> <输出.glb> [--faces 40000] [--seed N] [--octree 320]
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";

const BASE = "http://127.0.0.1:8188";
const AUTH = process.env.COMFYUI_AUTH;
const headers = {
  authorization: "Basic " + Buffer.from(AUTH ?? "").toString("base64"),
  "content-type": "application/json",
};

const CKPT = "hunyuan_3d_v2.1.safetensors";

async function upload(file) {
  const form = new FormData();
  form.append("image", new Blob([readFileSync(file)]), basename(file));
  form.append("overwrite", "true");
  const res = await fetch(`${BASE}/upload/image`, {
    method: "POST",
    headers: { authorization: headers.authorization },
    body: form,
  });
  const json = await res.json();
  if (!json.name) throw new Error("上传失败: " + JSON.stringify(json));
  return json.name;
}

function buildGraph({ imageName, seed, steps, octree, cutoff, resolution, faces, prefix }) {
  return {
    /* ---- 1. 形状生成（和基础版一致） ---- */
    "1": { class_type: "ImageOnlyCheckpointLoader", inputs: { ckpt_name: CKPT } },
    "2": { class_type: "LoadImage", inputs: { image: imageName, upload: "image" } },
    "3": { class_type: "ModelSamplingAuraFlow", inputs: { model: ["1", 0], shift: 1 } },
    "13": { class_type: "CLIPVisionEncode", inputs: { clip_vision: ["1", 1], image: ["2", 0], crop: "center" } },
    "6": { class_type: "Hunyuan3Dv2Conditioning", inputs: { clip_vision_output: ["13", 0] } },
    "4": { class_type: "EmptyLatentHunyuan3Dv2", inputs: { resolution, batch_size: 1 } },
    "7": {
      class_type: "KSampler",
      inputs: {
        model: ["3", 0], positive: ["6", 0], negative: ["6", 1],
        latent_image: ["4", 0], seed, steps, cfg: 5,
        sampler_name: "euler", scheduler: "normal", denoise: 1,
      },
    },

    /* ---- 2. 体素 → 网格 ---- */
    "8": { class_type: "VAEDecodeHunyuan3D", inputs: { samples: ["7", 0], vae: ["1", 2], num_chunks: 8000, octree_resolution: octree } },
    "9": { class_type: "VoxelToMesh", inputs: { voxel: ["8", 0], algorithm: "surface net", threshold: cutoff } },

    /* ---- 3. UV 展开（贴图的前提） ---- */
    "20": {
      class_type: "UnwrapMesh",
      inputs: {
        mesh: ["9", 0],
        // pec = GPU 并行边坍缩切图，比 adaptive(CPU) 快得多
        segmenter: "pec",
        resolution: 1024,
        padding: 4,
        weld_distance: 0,
      },
    },

    /* ---- 4. 用体素颜色烘出 baseColor 贴图 ---- */
    "21": {
      class_type: "BakeTextureFromVoxel",
      inputs: { mesh: ["20", 0], voxel_colors: ["8", 0], texture_size: 1024 },
    },
    // 烘出来的第一路是 base_color，挂回网格
    "22": {
      class_type: "ApplyTextureToMesh",
      inputs: { mesh: ["20", 0], base_color: ["21", 0] },
    },

    /* ---- 5. 减面 + 法线 ---- */
    "23": {
      class_type: "DecimateMesh",
      inputs: {
        mesh: ["22", 0],
        target_face_count: faces,
        /**
         * 减面用 midpoint 模式。
         *
         * 本来想用 qem（保形更好），但它是 ComfyUI 的「动态下拉」节点——
         * 选中某个选项后，该选项对应的子参数必须以**带前缀的扁平键**出现在
         * inputs 里（`placement_mode.line_quadric_weight` 之类）。试了两种写法都被
         * schema 拒了，而这个节点的子参数全是可选的、不影响主流程。
         * midpoint 是静态选项，没有隐藏参数，稳定可靠，先用它。
         */
        placement_mode: "midpoint",
      },
    },
    "24": { class_type: "MeshSmoothNormals", inputs: { mesh: ["23", 0], crease_angle: 60 } },

    /* ---- 6. 导出 ---- */
    "30": { class_type: "SaveGLB", inputs: { mesh: ["24", 0], filename_prefix: prefix } },
  };
}

async function waitAndDownload(promptId, outFile, timeoutMs = 2_400_000) {
  const started = Date.now();
  let lastLog = 0;
  while (Date.now() - started < timeoutMs) {
    const res = await fetch(`${BASE}/history/${promptId}`, { headers });
    const json = await res.json();
    const entry = json[promptId];
    if (entry) {
      if (entry.status?.status_str === "error") {
        throw new Error("生成失败: " + JSON.stringify(entry.status).slice(0, 1600));
      }
      for (const node of Object.values(entry.outputs ?? {})) {
        // SaveGLB 的产物在 `3d` 键下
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
    const now = Date.now();
    if (now - lastLog > 8000) {
      lastLog = now;
      console.error(`[gen-3d-full] 等待中… ${Math.round((now - started) / 1000)}s`);
    }
    await new Promise((r) => setTimeout(r, 2500));
  }
  throw new Error("等待超时");
}

export async function generate3DFull(imageFile, outFile, opts = {}) {
  const {
    seed = 42, steps = 30, octree = 320, cutoff = 0.6,
    resolution = 4096, faces = 40000, prefix = "whale/full",
  } = opts;
  const imageName = await upload(imageFile);
  const graph = buildGraph({ imageName, seed, steps, octree, cutoff, resolution, faces, prefix });
  const res = await fetch(`${BASE}/prompt`, { method: "POST", headers, body: JSON.stringify({ prompt: graph }) });
  const j = await res.json();
  if (j.node_errors && Object.keys(j.node_errors).length) {
    throw new Error("节点错误: " + JSON.stringify(j.node_errors).slice(0, 2000));
  }
  return waitAndDownload(j.prompt_id, outFile);
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("/scripts/gen-3d-full.mjs")) {
  const argv = process.argv.slice(2);
  const [input, out] = argv;
  if (!input || !out) {
    console.error("用法: node scripts/gen-3d-full.mjs <输入图> <输出.glb> [--faces N] [--seed N] [--octree N]");
    process.exit(1);
  }
  const num = (flag, dflt) => {
    const i = argv.indexOf(flag);
    return i === -1 ? dflt : Number(argv[i + 1]);
  };
  const r = await generate3DFull(input, out, {
    faces: num("--faces", 40000),
    seed: num("--seed", 42),
    octree: num("--octree", 320),
  });
  console.log(JSON.stringify(r));
}