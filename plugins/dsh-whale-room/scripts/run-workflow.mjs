/**
 * 把界面格式工作流转成 API 格式并提交 —— 用来验证工作流真能跑。
 *
 * ## 为什么要这个
 *
 * 界面格式能不能打开，只有人在浏览器里点才知道；但**能不能生成**，
 * 可以直接提交测出来。发现 `value_not_in_list`、缺节点、连线断掉，
 * 都比等用户反馈快得多。
 *
 * ## 转换规则（踩过的坑都在这里）
 *
 * 1. **纯界面节点要剔除**：`MarkdownNote` / `Note` 只存在于编辑器里，
 *    提交会报 `missing_node_type`。
 * 2. **被连线的输入槽，控件值无效**：必须以 links 为准。例如 R2V 的
 *    `prompt` 被 `PrimitiveStringMultiline` 连着，改 R2V 自己的 prompt 控件不起作用。
 * 3. **嵌套槽名**：`ref_images.ref_image_0` 这种带点的，API 格式要求还原成
 *    `ref_images: { ref_image_0: [...] }` 嵌套对象。
 * 4. **links 的 target_slot 是下标**，要按目标节点 `inputs[slot].name` 反查名字。
 *
 * 用法：
 *   node scripts/run-workflow.mjs <工作流.json> [--out 输出.mp4]
 *   node scripts/run-workflow.mjs --dry   只转换 + 校验，不提交
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "http://127.0.0.1:8188";
const AUTH = process.env.COMFYUI_AUTH ?? "admin:VY2FNlrV8eoRDXd5u6";
const headers = {
  authorization: "Basic " + Buffer.from(AUTH).toString("base64"),
  "content-type": "application/json",
};

const UI_ONLY = new Set(["MarkdownNote", "Note", "Reroute", "PrimitiveNode"]);

function toApi(wf) {
  const byId = new Map(wf.nodes.map((n) => [n.id, n]));
  const api = {};

  for (const n of wf.nodes) {
    if (UI_ONLY.has(n.type)) continue;
    if (n.mode === 4) continue;   // 4 = bypass

    const inputs = {};

    // ① 连线优先
    for (const l of wf.links) {
      const [linkId, srcId, srcSlot, dstId, dstSlot] = l;
      if (dstId !== n.id) continue;
      const src = byId.get(srcId);
      if (!src || UI_ONLY.has(src.type)) continue;
      const slotName = n.inputs?.[dstSlot]?.name;
      if (!slotName) continue;
      inputs[slotName] = [String(srcId), srcSlot];
    }

    // ② 控件值（被连线的槽跳过）
    const named = n.widgets_values_named ?? {};
    const vals = n.widgets_values ?? [];
    const keys = Object.keys(named);
    if (keys.length) {
      for (const [k, v] of Object.entries(named)) {
        if (inputs[k] !== undefined) continue;
        inputs[k] = v;
      }
    } else if (Array.isArray(vals)) {
      // 老格式：没有具名对象时只能按 inputs 里带 widget 的项顺序对
      const widgetSlots = (n.inputs ?? []).filter((i) => i.widget);
      widgetSlots.forEach((slot, i) => {
        if (vals[i] !== undefined && inputs[slot.name] === undefined) {
          inputs[slot.name] = vals[i];
        }
      });
    }

    api[String(n.id)] = { class_type: n.type, inputs };
  }

  // ③ 嵌套槽名还原
  //
  // ⚠ 只有**真正的多参考图槽**才需要还原成嵌套对象，判据是节点 schema 里
  // 那个参数的类型是多选组（`ref_images` 这类）。不能见点就拆——
  // `ComfyMathExpression` 的输入叫 `values.a`，它**本来就是带点的扁平键**，
  // 拆成 `values:{a:...}` 会报 `Required input is missing: values.a`（踩过）。
  //
  // 这里用白名单：只有这些头需要嵌套。
  const NESTED_HEADS = new Set([
    "ref_images", "ref_videos", "ref_audios", "ref_video_audios",
    "images", "videos", "audios",
  ]);

  for (const node of Object.values(api)) {
    const groups = {};
    for (const key of Object.keys(node.inputs)) {
      const dot = key.indexOf(".");
      if (dot < 0) continue;
      const head = key.slice(0, dot);
      if (!NESTED_HEADS.has(head)) continue;   // 扁平键，保留原样
      const tail = key.slice(dot + 1);
      groups[head] ??= {};
      groups[head][tail] = node.inputs[key];
      delete node.inputs[key];
    }
    Object.assign(node.inputs, groups);
  }

  return api;
}

async function waitFor(promptId, timeoutMs = 1_800_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const entry = (await (await fetch(`${BASE}/history/${promptId}`, { headers })).json())[promptId];
    if (entry) {
      if (entry.status?.status_str === "error") {
        throw new Error(JSON.stringify(entry.status).slice(0, 1500));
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
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("timeout");
}

const args = process.argv.slice(2);

/** 取 `--key value` 的值。 */
function opt(key) {
  const i = args.indexOf(`--${key}`);
  return i >= 0 ? args[i + 1] : null;
}

const dry = args.includes("--dry");
const outFile = opt("out");

/**
 * 位置参数 = 工作流路径。
 *
 * ⚠ 不能简单地 `args.find(a => !a.startsWith('--'))`——那样会把
 * `--out xxx.mp4` 或 `--seed 11111` 的值当成工作流路径。
 * 踩过两次：第一次 `--out`，第二次 `--seed 11111` 被当成文件名，
 * 报错是"工作流文件不存在: 11111"，看着莫名，其实是解析错了。
 *
 * 所以凡是"带值的长参数"都要登记在这里。
 */
const VALUE_FLAGS = new Set(["--out", "--seed", "--ref0", "--ref1", "--ref2", "--prompt", "--name"]);
const positional = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (VALUE_FLAGS.has(a)) { i++; continue; }
  if (a.startsWith("--")) continue;
  positional.push(a);
}

const wfPath = positional[0] ??
  join(PLUGIN, ".comfy-workflows", "大肥鱼-R2V-官方模板.json");

if (!existsSync(wfPath)) {
  console.error("工作流文件不存在: " + wfPath);
  process.exit(1);
}

const wf = JSON.parse(readFileSync(wfPath, "utf8"));

/**
 * `--seed N`：只改随机种子，其余原样。
 *
 * 用来测「同一工作流、同一参考图，只换 seed，角色会不会变样」——
 * 这是判断"不一致"到底是模型抖动还是参考图/提示词问题的关键实验：
 * 如果只换 seed 角色就明显不同，那问题在模型随机性，调提示词没用。
 */
const seedOverride = opt("seed");
if (seedOverride !== null) {
  const seed = Number(seedOverride);
  let patched = 0;
  for (const n of wf.nodes) {
    const named = n.widgets_values_named;
    if (!named) continue;
    for (const key of ["noise_seed", "seed"]) {
      if (Object.prototype.hasOwnProperty.call(named, key)) {
        named[key] = seed;
        const idx = Object.keys(named).indexOf(key);
        if (Array.isArray(n.widgets_values) && idx >= 0) n.widgets_values[idx] = seed;
        patched++;
      }
    }
  }
  console.log(`seed 覆盖 → ${seed}（改了 ${patched} 处）`);
}

const api = toApi(wf);
const kept = Object.keys(api).length;
const dropped = wf.nodes.length - kept;

console.log(`工作流: ${basename(wfPath)}`);
console.log(`界面节点 ${wf.nodes.length} → API 节点 ${kept}（剔除 ${dropped} 个纯界面节点）`);

// 找到输出节点
const outNode = Object.entries(api).find(([, v]) =>
  v.class_type === "SaveVideo" || v.class_type === "VHS_VideoCombine" ||
  v.class_type === "SaveAnimatedWEBP");
console.log(`输出节点: ${outNode ? `${outNode[1].class_type}#${outNode[0]}` : "未找到"}`);

const apiPath = wfPath.replace(/\.json$/, ".api.json");
writeFileSync(apiPath, JSON.stringify(api, null, 2), "utf8");
console.log(`API 格式已写出: ${apiPath}`);

if (dry) {
  console.log("\n(dry-run，不提交)");
  process.exit(0);
}

const res = await fetch(`${BASE}/prompt`, {
  method: "POST", headers,
  body: JSON.stringify({ prompt: api, client_id: "dsh-run-workflow" }),
});
const j = await res.json();

if (!j.prompt_id) {
  console.error("\n✗ 提交失败:");
  console.error(JSON.stringify(j, null, 2).slice(0, 2500));
  process.exit(1);
}

console.log(`\n✓ 已提交 prompt_id=${j.prompt_id}`);
console.log("等待生成…");
const done = await waitFor(j.prompt_id);
console.log(`✓ 完成 ${done.secs}s，产出 ${done.files.length} 个文件`);

mkdirSync(join(PLUGIN, ".bench"), { recursive: true });
for (const f of done.files) {
  const name = f.filename ?? f;
  if (!outFile && !/\.(mp4|webm|gif)$/i.test(name)) continue;
  const url = `${BASE}/view?filename=${encodeURIComponent(name)}` +
    `&subfolder=${encodeURIComponent(f.subfolder ?? "")}&type=${f.type ?? "output"}`;
  const r = await fetch(url, { headers });
  if (!r.ok) continue;
  const dst = outFile ?? join(PLUGIN, ".bench", "wf-" + name);
  writeFileSync(dst, Buffer.from(await r.arrayBuffer()));
  console.log("  下载 → " + dst);
  break;
}
