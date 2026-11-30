// 批量生成角色的四视图与表情，供 2D 立绘渲染用。
//
// 用的是社区投稿的 Qwen-Image 2.1 工作流（`output/petmotion/videos/comfyui-issue-2/`），
// 提示词来自 deepseek-whale-girl 仓库的官方角色描述——这是**唯一能稳定复现同一张脸**的写法。
//
// 为什么不用图生图：i2i 会在原图基础上漂移，每张的脸都会有细微差别，
// 切帧时会"换脸"。文生图 + 固定 seed + 详细的角色锁定描述，一致性反而更好。
//
// 用法：
//   node scripts/gen-character-sheet.mjs                # 生成全部
//   node scripts/gen-character-sheet.mjs front side     # 只生成指定视图
//
// 输出：assets/character/views/<view>.png
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BASE = 'http://127.0.0.1:8188'
const AUTH = process.env.COMFYUI_AUTH
const headers = {
  authorization: 'Basic ' + Buffer.from(AUTH ?? '').toString('base64'),
  'content-type': 'application/json',
}

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = join(PLUGIN_ROOT, 'assets', 'character', 'views')

const UNET = 'qwen_image_2.1_turbo_int8_convrot.safetensors'
const CLIP = 'qwen3vl_8b_w4a8.safetensors'
const VAE = 'qwen_image_2.1_vae_bf16.safetensors'

/**
 * 角色锁定描述。
 *
 * 逐项抄原画的每个部件（呆毛、鲸鳍耳、围裙上的小鲸鱼、鞋面金蝴蝶结……）。
 * 教训：只写 "deep-blue hair" 模型会画成灰蓝色；写全每个部件它才不走样。
 */
const CHARACTER = [
  'Q版蓝色鲸鱼娘，约三头身的圆润比例，大头小身材，整体轮廓柔软饱满。',
  '头发以深海蓝为主色，从发根的深蓝逐渐过渡到发尾明亮的海蓝与浅青蓝；',
  '额前是层叠的斜刘海，几束短发贴着圆脸向内弯，头顶翘起一根弧形呆毛。',
  '脸颊圆润，眼睛占脸部很大比例，深蓝外圈包着亮蓝虹膜，瞳孔中有大小不同的白色与浅蓝色高光；',
  '鼻子小巧，双颊透出淡粉色，嘴巴小而精致。',
  '头上戴着拱起的白色蕾丝女仆发箍，褶边层层叠叠；发箍两侧各系一枚亮蓝色小蝴蝶结。',
  '头侧有一对向两边展开的鲸鱼鳍状耳朵，外侧为深海蓝，内缘带白色波浪形褶边。',
  '身后伸出一条厚实的深蓝色鲸尾，从腰后向侧面弯起，末端分成两片圆润的尾鳍。',
  '身穿深蓝与白色相间的女仆裙：白色高领衬衫，领口系深蓝蝴蝶结，中央一颗金边椭圆蓝宝石；',
  '腰前白色围裙印有小蓝鲸与水花图案。深蓝短裙向外撑开，裙摆下叠多层白色花边。',
  '白色花边短袜，圆头深蓝色玛丽珍鞋，鞋面各有一枚浅金色小蝴蝶结。',
  '整体配色围绕深海蓝、钴蓝、浅海蓝与白色，少量金色装饰。',
].join('')

const NEGATIVE =
  'lowres, blurry, worst quality, low quality, jpeg artifacts, watermark, signature, text, ' +
  'extra limbs, extra fingers, deformed hands, bad anatomy, cropped, multiple characters, ' +
  'different character, color shift, grey hair, desaturated'

/** 背景统一是纯白——后面要用连通域抠图，背景越纯越好抠。 */
const BACKGROUND = '纯白背景，脚下柔和落影，单人，无其他人物，无文字。'

/**
 * 每个视图/表情的姿势描述。
 *
 * `view` 类会被当作朝向图用，必须保持同一比例和站位；
 * `face` 类只在面部有差别，用来做表情切换。
 */
const SHEETS = {
  // ---- 四视图：走位时的朝向 ----
  front: '正面全身站姿，面朝镜头，双臂自然垂放于身侧，全身完整入画（必须包含鞋子和身后的鲸尾）。',
  side: '正侧面全身站姿，侧身站立面朝画面左侧，双臂自然垂放，全身完整入画（必须包含鞋子和身后的鲸尾）。',
  back: '正背面全身站姿，背对镜头，可以看到后脑的长发、背后的蝴蝶结与鲸尾，全身完整入画。',
  'three-quarter': '3/4 侧身全身站姿，身体略微转向画面左侧，脸朝向镜头，全身完整入画。',

  // ---- 表情：配合动作切换 ----
  smile: '正面全身站姿，面朝镜头，温柔地微笑，眼睛半睁，双臂自然垂放，全身完整入画。',
  laugh: '正面全身站姿，面朝镜头，张嘴开心大笑，眼睛弯成月牙，双臂自然垂放，全身完整入画。',
  surprised: '正面全身站姿，面朝镜头，惊讶地睁大眼睛，嘴巴张成小圆，全身完整入画。',
  wink: '正面全身站姿，面朝镜头，俏皮地眨一只眼，嘴角上扬，全身完整入画。',
  sleepy: '正面全身站姿，面朝镜头，困倦地半闭着眼睛，微微歪头，全身完整入画。',
  proud: '正面全身站姿，面朝镜头，得意地扬起下巴，眼睛闪着自信的光，全身完整入画。',
  puzzled: '正面全身站姿，面朝镜头，疑惑地歪着头，眉头微蹙，全身完整入画。',

  // ---- 动作：不是完整动画，是「一个姿势」 ----
  wave: '正面全身站姿，面朝镜头，举起右手开心地挥手打招呼，张嘴笑着，全身完整入画。',
  hands: '正面全身站姿，面朝镜头，双手在胸前合十，微微低头，全身完整入画。',
}

function buildGraph({ prompt, width, height, seed, prefix, steps }) {
  return {
    '1': { class_type: 'UNETLoader', inputs: { unet_name: UNET, weight_dtype: 'default' } },
    '2': { class_type: 'CLIPLoader', inputs: { clip_name: CLIP, type: 'qwen_image', device: 'default' } },
    '3': { class_type: 'VAELoader', inputs: { vae_name: VAE } },
    '4': {
      class_type: 'TextEncodeQwenImage21',
      inputs: {
        clip: ['2', 0],
        prompt,
        negative_prompt: NEGATIVE,
        resolution: 1024,
      },
    },
    '5': { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: 1 } },
    '6': {
      class_type: 'KSampler',
      inputs: {
        model: ['1', 0],
        seed, steps, cfg: 1.0,
        sampler_name: 'euler', scheduler: 'simple',
        positive: ['4', 0], negative: ['4', 1],
        latent_image: ['5', 0], denoise: 1.0,
      },
    },
    '7': { class_type: 'VAEDecode', inputs: { samples: ['6', 0], vae: ['3', 0] } },
    '8': {
      class_type: 'ImageScale',
      inputs: {
        upscale_method: 'lanczos', width, height,
        crop: 'center',
        image: ['7', 0],
      },
    },
    '9': { class_type: 'SaveImage', inputs: { filename_prefix: prefix, images: ['8', 0] } },
  }
}

async function waitAndDownload(promptId, outFile, timeoutMs = 900_000) {
  const started = Date.now()
  let lastLog = 0
  while (Date.now() - started < timeoutMs) {
    const res = await fetch(`${BASE}/history/${promptId}`, { headers })
    const json = await res.json()
    const entry = json[promptId]
    if (entry) {
      if (entry.status?.status_str === 'error') {
        throw new Error('生成失败: ' + JSON.stringify(entry.status).slice(0, 2000))
      }
      for (const node of Object.values(entry.outputs ?? {})) {
        for (const f of node.images ?? []) {
          const url = `${BASE}/view?filename=${encodeURIComponent(f.filename)}&subfolder=${encodeURIComponent(f.subfolder ?? '')}&type=${f.type ?? 'output'}`
          const r = await fetch(url, { headers })
          if (!r.ok) continue
          const buf = Buffer.from(await r.arrayBuffer())
          mkdirSync(dirname(outFile), { recursive: true })
          writeFileSync(outFile, buf)
          return { file: outFile, bytes: buf.length }
        }
      }
    }
    const now = Date.now()
    if (now - lastLog > 6000) {
      lastLog = now
      try {
        const q = await (await fetch(`${BASE}/queue`, { headers })).json()
        console.error(
          `[sheet] 等待… running=${(q.queue_running ?? []).length} ` +
          `pending=${(q.queue_pending ?? []).length} ${Math.round((now - started) / 1000)}s`,
        )
      } catch { /* ignore */ }
    }
    await new Promise((r) => setTimeout(r, 2000))
  }
  throw new Error('等待超时')
}

async function generateOne(name, pose, seed) {
  const prompt = CHARACTER + pose + BACKGROUND
  const graph = buildGraph({
    prompt,
    width: 1024,
    height: 1024,
    seed,
    prefix: `whale_sheet/${name}`,
    steps: 8, // turbo 蒸馏模型，8 步足够
  })

  const res = await fetch(`${BASE}/prompt`, {
    method: 'POST', headers, body: JSON.stringify({ prompt: graph }),
  })
  const j = await res.json()
  if (j.node_errors && Object.keys(j.node_errors).length) {
    throw new Error('节点错误: ' + JSON.stringify(j.node_errors).slice(0, 2000))
  }
  if (!j.prompt_id) throw new Error('提交失败: ' + JSON.stringify(j).slice(0, 800))
  return waitAndDownload(j.prompt_id, join(OUT_DIR, `${name}.png`))
}

const want = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const names = want.length ? want : Object.keys(SHEETS)

for (const name of names) {
  const pose = SHEETS[name]
  if (!pose) {
    console.error(`[sheet] 未知视图: ${name}（可选: ${Object.keys(SHEETS).join(', ')}）`)
    continue
  }
  // 固定 seed：同一个角色，换姿势不该换脸
  const seed = 20260929
  console.info(`\n[sheet] ── ${name} ────────────────`)
  try {
    const r = await generateOne(name, pose, seed)
    console.info(`[sheet] ✓ ${name}  ${(r.bytes / 1024).toFixed(0)}KB`)
  } catch (e) {
    console.error(`[sheet] ✗ ${name}: ${e.message}`)
  }
}
console.info('\n[sheet] 完成')