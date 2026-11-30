/**
 * 一致性实验：三个方向各跑一条，逐一量"下半身细节还原度"。
 *
 * ## 起因
 *
 * 实测 A（800×800，match，三张全身图）与参考图的分段轮廓差：
 *
 *     区域      参考    A      差
 *     脸        0.56   0.80   +0.24
 *     颈肩      0.66   0.86   +0.20
 *     裙下      1.00   0.83   -0.17
 *     膝        0.94   0.60   -0.33
 *     小腿      0.80   0.30   -0.51   ← 最严重
 *     脚        0.51   0.24   -0.27
 *
 * 上半身基本对得上，**下半身（裙摆蕾丝、腿、鞋）被大幅简化**。
 *
 * ## 三个方案
 *
 *   A_base   800×800  match  三张全身图      ← 基线（当前生产配置）
 *   B_max    800×800  max    三张全身图      ← 参考图按 2048 短边进模型，细节最全但慢
 *   C_big    1344×768 match  三张全身图      ← 提高生成分辨率，参考图被压得少
 *   D_crop   800×800  match  正面 + 腿部特写 + 侧面  ← 给下半身专门的参考
 *
 * ## 判据
 *
 * 只看**下半段**（段 6~11）的轮廓差之和。上半身已经够好，不该被稀释。
 * 差值越小越接近参考。同时记录耗时，因为 max 模式可能慢几倍。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORK = join(PLUGIN, ".bench", "ab-consist");
const WF = join(PLUGIN, ".comfy-workflows", "大肥鱼-R2V-官方模板.json");
const BASE = "http://127.0.0.1:8188";
const AUTH = process.env.COMFYUI_AUTH ?? "admin:VY2FNlrV8eoRDXd5u6";
const headers = {
  authorization: "Basic " + Buffer.from(AUTH).toString("base64"),
  "content-type": "application/json",
};

/**
 * 设置随机种子。
 *
 * ⚠ 这一步是 A/B 能不能成立的前提，之前漏了，白白跑了一轮。
 *
 * 实测教训：A_base / B_max / D_crop 三次提交，graph 确实不同
 * （序列化长度 8485 / 8483 / 8497，参考图也真的换了），
 * 但**输出像素完全相同**（差 0.00）。原因是三个方案都用了同一个 seed，
 * ComfyUI 的缓存键命中后直接返回了同一份结果——
 * 于是 `ref_image_size` 和换参考图的差异全被掩盖了。
 *
 * 因此每个方案必须用不同的 seed，否则测的不是"方案差异"，
 * 而是"缓存命中"。
 */
function setSeed(api, seed) {
  const noise = Object.values(api).find((n) => n.class_type === "RandomNoise");
  if (noise) {
    noise.inputs.noise_seed = seed;
    return true;
  }
  // 没有 RandomNoise 就退回 KSampler 的 seed
  const ks = Object.values(api).find((n) => n.class_type === "KSampler");
  if (ks) {
    ks.inputs.seed = seed;
    return true;
  }
  return false;
}

/* ───────────────────── 从工作流构造 API ───────────────────── */

const UI_ONLY = new Set(["MarkdownNote", "Note", "Reroute", "PrimitiveNode"]);
const NESTED_HEADS = new Set([
  "ref_images", "ref_videos", "ref_audios", "ref_video_audios",
  "images", "videos", "audios",
]);

function toApi(wf) {
  const byId = new Map(wf.nodes.map((n) => [n.id, n]));
  const api = {};
  for (const n of wf.nodes) {
    if (UI_ONLY.has(n.type) || n.mode === 4) continue;
    const inputs = {};
    for (const l of wf.links) {
      const [, srcId, srcSlot, dstId, dstSlot] = l;
      if (dstId !== n.id) continue;
      const src = byId.get(srcId);
      if (!src || UI_ONLY.has(src.type)) continue;
      const name = n.inputs?.[dstSlot]?.name;
      if (name) inputs[name] = [String(srcId), srcSlot];
    }
    for (const [k, v] of Object.entries(n.widgets_values_named ?? {})) {
      if (inputs[k] === undefined) inputs[k] = v;
    }
    api[String(n.id)] = { class_type: n.type, inputs };
  }
  // 嵌套槽名还原
  for (const node of Object.values(api)) {
    const groups = {};
    for (const key of Object.keys(node.inputs)) {
      const dot = key.indexOf(".");
      if (dot < 0) continue;
      const head = key.slice(0, dot);
      if (!NESTED_HEADS.has(head)) continue;
      groups[head] ??= {};
      groups[head][key.slice(dot + 1)] = node.inputs[key];
      delete node.inputs[key];
    }
    Object.assign(node.inputs, groups);
  }
  return api;
}

/* ───────────────────── 提交与等待 ───────────────────── */

async function uploadImage(file, name) {
  const { readFileSync: rf } = await import("node:fs");
  const form = new FormData();
  form.append("image", new Blob([rf(file)]), name);
  form.append("overwrite", "true");
  const res = await fetch(`${BASE}/upload/image`, {
    method: "POST", headers: { authorization: headers.authorization }, body: form,
  });
  const j = await res.json();
  return j.name;
}

async function run(api, tag, timeoutMs = 2_400_000) {
  const res = await fetch(`${BASE}/prompt`, {
    method: "POST", headers,
    body: JSON.stringify({ prompt: api, client_id: `dsh-ab-${tag}` }),
  });
  const j = await res.json();
  if (!j.prompt_id) {
    throw new Error(JSON.stringify(j).slice(0, 1200));
  }
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const entry = (await (await fetch(`${BASE}/history/${j.prompt_id}`, { headers })).json())[j.prompt_id];
    if (entry) {
      if (entry.status?.status_str === "error") {
        throw new Error(JSON.stringify(entry.status).slice(0, 1200));
      }
      const files = [];
      for (const node of Object.values(entry.outputs ?? {})) {
        for (const f of [...(node.gifs ?? []), ...(node.videos ?? []),
                         ...(node.images ?? []), ...(node.saved ?? [])]) {
          if (typeof f === "string") files.push({ filename: f, subfolder: "", type: "output" });
          else files.push(f);
        }
      }
      if (files.length) return { files, secs: Math.round((Date.now() - t0) / 1000) };
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error("timeout");
}

async function download(files, dst) {
  for (const f of files) {
    const name = f.filename ?? f;
    if (!/\.(mp4|webm)$/i.test(name)) continue;
    const url = `${BASE}/view?filename=${encodeURIComponent(name)}` +
      `&subfolder=${encodeURIComponent(f.subfolder ?? "")}&type=${f.type ?? "output"}`;
    const r = await fetch(url, { headers });
    if (!r.ok) continue;
    writeFileSync(dst, Buffer.from(await r.arrayBuffer()));
    return true;
  }
  return false;
}

/* ───────────────────── 改图辅助 ───────────────────── */

/** 改 R2V 的 ref_image_size。 */
function setRefSize(api, mode) {
  const r2v = Object.values(api).find((n) => n.class_type === "MiniMaxH3ReferenceToVideo");
  r2v.inputs.ref_image_size = mode;
}

/** 改生成尺寸（ResolutionSelector 的输出被连线，所以要改它的 megapixels/aspect）。 */
function setResolution(api, w, h) {
  const rs = Object.values(api).find((n) => n.class_type === "ResolutionSelector");
  if (!rs) return false;
  rs.inputs.aspect_ratio = w === h ? "1:1 (Square)" : "16:9 (Widescreen)";
  rs.inputs.megapixels = Number(((w * h) / 1e6).toFixed(3));
  rs.inputs.multiple = 32;
  return true;
}

/** 换第 i 张参考图（改对应 LoadImage 的 image）。 */
function setRefImage(api, index, filename) {
  const r2v = Object.values(api).find((n) => n.class_type === "MiniMaxH3ReferenceToVideo");
  const refs = r2v.inputs.ref_images ?? {};
  const key = `ref_image_${index}`;
  const link = refs[key];
  if (!link) return false;
  const [srcId] = link;
  const node = api[srcId];
  if (!node) return false;
  node.inputs.image = filename;
  return true;
}

/** 把一张参考图槽断开（想只用 1~2 张时）。 */
function dropRef(api, index) {
  const r2v = Object.values(api).find((n) => n.class_type === "MiniMaxH3ReferenceToVideo");
  if (r2v.inputs.ref_images) delete r2v.inputs.ref_images[`ref_image_${index}`];
}

/* ───────────────────── 下半身轮廓测量 ───────────────────── */

function lowerBodyDiff(mp4, refJpg = join(PLUGIN, ".refs", "green", "C04.jpg")) {
  const script = join(PLUGIN, "scripts", "measure-lower.py");
  try {
    const out = execFileSync("python", [script, refJpg, mp4], { encoding: "utf8" });
    const m = out.match(/DIFF=([\d.]+)\s+LOWER=([\d.]+)/);
    if (m) return { total: Number(m[1]), lower: Number(m[2]) };
  } catch (e) {
    console.error("    量测失败:", String(e.message).slice(0, 200));
  }
  return null;
}

/* ───────────────────── 主流程 ───────────────────── */

const main = async () => {
  mkdirSync(WORK, { recursive: true });
  const base = JSON.parse(readFileSync(WF, "utf8"));

  // 准备"腿部特写"参考图（从 C04 裁下半身）
  const legCrop = join(WORK, "C04-lower.jpg");
  if (!existsSync(legCrop)) {
    execFileSync("ffmpeg", [
      "-y", "-v", "error", "-i", join(PLUGIN, ".refs", "green", "C04.jpg"),
      "-vf", "crop=iw*0.85:ih*0.45:iw*0.075:ih*0.55", "-q:v", "2", legCrop,
    ]);
  }
  const legUploaded = await uploadImage(legCrop, "dshab_C04_lower.jpg");
  console.log("腿部特写参考图已上传:", legUploaded);

  const plans = [
    { tag: "A_base", refSize: "match", size: [800, 800], refs: [0, 1, 2], seed: 90001 },
    { tag: "B_max", refSize: "max", size: [800, 800], refs: [0, 1, 2], seed: 90001 },
    { tag: "C_big", refSize: "match", size: [1344, 768], refs: [0, 1, 2], seed: 90001 },
    { tag: "D_crop", refSize: "match", size: [800, 800], refs: [0, 1, 2], legRef: legUploaded, seed: 90001 },
  ];

  const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const results = [];

  for (const plan of plans) {
    if (only.length && !only.includes(plan.tag)) continue;
    console.log(`\n${"═".repeat(58)}\n【${plan.tag}】ref_image_size=${plan.refSize} ` +
      `${plan.size[0]}×${plan.size[1]}${plan.legRef ? " +腿部特写" : ""}\n${"═".repeat(58)}`);

    const api = toApi(base);
    setRefSize(api, plan.refSize);
    setSeed(api, plan.seed);
    if (!setResolution(api, ...plan.size)) {
      const r2v = Object.values(api).find((n) => n.class_type === "MiniMaxH3ReferenceToVideo");
      r2v.inputs.width = plan.size[0];
      r2v.inputs.height = plan.size[1];
    }
    if (plan.legRef) {
      // 用腿部特写替换第二张（原本是侧面）——保留正面与背面，补下半身细节
      setRefImage(api, 1, plan.legRef);
    }

    const out = join(WORK, `${plan.tag}.mp4`);
    try {
      const t0 = Date.now();
      const r = await run(api, plan.tag);
      if (!(await download(r.files, out))) throw new Error("下载失败");
      const kb = Math.round(execFileSync("node", ["-e", `process.stdout.write(String(require('fs').statSync(${JSON.stringify(out)}).size))`], { encoding: "utf8" }) / 1024);
      const d = lowerBodyDiff(out);
      console.log(`  ✓ ${r.secs}s  ${kb}KB` + (d ? `  下半身差 ${d.lower.toFixed(2)}（总差 ${d.total.toFixed(2)}）` : ""));
      results.push({ tag: plan.tag, secs: r.secs, kb, ...d, out });
    } catch (e) {
      console.log("  ✗ 失败:", String(e.message).slice(0, 300));
      results.push({ tag: plan.tag, error: String(e.message).slice(0, 200) });
    }
  }

  console.log(`\n${"═".repeat(58)}\n汇总（下半身差越小越好，参考值为 0）\n${"═".repeat(58)}`);
  console.log("方案      耗时    体积    下半身差   总差");
  for (const r of results) {
    if (r.error) { console.log(`${r.tag.padEnd(9)} 失败`); continue; }
    console.log(`${r.tag.padEnd(9)} ${String(r.secs).padStart(4)}s  ${String(r.kb).padStart(5)}KB  ` +
      `${(r.lower ?? 0).toFixed(3).padStart(8)}  ${(r.total ?? 0).toFixed(3).padStart(6)}`);
  }
  writeFileSync(join(WORK, "results.json"), JSON.stringify(results, null, 2), "utf8");
  console.log("\n→ " + join(WORK, "results.json"));
};

await main();
