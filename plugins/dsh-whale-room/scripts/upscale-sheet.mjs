// 把低分辨率素材放大重绘成高清图。
//
// 为什么不用纯 upscale：420×420 的图直接拉大到 1024 会糊，
// 而且动漫线稿放大后边缘会发虚。
//
// 做法：Qwen-Image 的 **Edit** 模式——把原图当参考（image1），
// 用 prompt 描述"保持这个姿势和构图、提高清晰度和细节"，
// 让它**重绘**而不是插值。这样线条是重新画的，会更锐利。
//
// 关键：prompt 里必须明确「保持原来的姿势/朝向/构图」，
// 否则模型会按自己的理解重新构图（文生图那次就是这样把背面画成正面了）。
//
// 用法：
//   node scripts/upscale-sheet.mjs <输入.jpg> <输出.png> [--hint "..."]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const BASE = 'http://127.0.0.1:8188'
const AUTH = process.env.COMFYUI_AUTH
const headers = {
  authorization: 'Basic ' + Buffer.from(AUTH ?? '').toString('base64'),
  'content-type': 'application/json',
}

const UNET = 'qwen_image_2.1_turbo_int8_convrot.safetensors'
const CLIP = 'qwen3vl_8b_w4a8.safetensors'
const VAE = 'qwen_image_2.1_vae_bf16.safetensors'

/** 角色锁定描述——和 gen-character-sheet.mjs 保持一致。 */
const CHARACTER = [
  'Q版蓝色鲸鱼娘，约三头身的圆润比例，大头小身材，整体轮廓柔软饱满。',
  '头发深海蓝，从发根深蓝过渡到发尾明亮海蓝与浅青蓝；斜刘海，头顶一根弧形呆毛。',
  '眼睛大，深蓝外圈包亮蓝虹膜，瞳孔有白色高光；脸颊圆润，双颊淡粉。',
  '白色蕾丝女仆发箍，两侧各一枚亮蓝小蝴蝶结；头侧一对鲸鱼鳍状耳朵，外深海蓝内白褶边。',
  '深蓝与白色相间女仆裙，白色高领衬衫，领口深蓝蝴蝶结配金边椭圆蓝宝石；',
  '腰前白色围裙印小蓝鲸与水花；深蓝短裙外撑，裙摆叠多层白花边。',
  '白色花边短袜，圆头深蓝玛丽珍鞋配浅金蝴蝶结。身后一条厚实深蓝鲸尾，末端两片圆尾鳍。',
].join('')

async function upload(file) {
  const form = new FormData()
  form.append('image', new Blob([readFileSync(file)]), basename(file))
  form.append('overwrite', 'true')
  const res = await fetch(`${BASE}/upload/image`, {
    method: 'POST',
    headers: { authorization: headers.authorization },
    body: form,
  })
  const json = await res.json()
  if (!json.name) throw new Error('上传失败: ' + JSON.stringify(json))
  return json.name
}

/**
 * @param opts.hint  额外说明这张图的姿势（比如"背面"）。必须写清楚，
 *                   否则模型会按自己的理解重画。
 */
export async function upscaleSheet(inputFile, outFile, opts = {}) {
  const {
    hint = '',
    size = 1024,
    steps = 8,
    seed = 20260929,
    denoise = 0.55,
    prefix = 'whale_upscale',
  } = opts

  const imageName = await upload(inputFile)

  const prompt = [
    CHARACTER,
    hint,
    '以参考图为基准重绘：**保持完全相同的姿势、朝向、构图、比例和配色**，',
    '不要改变角色的任何设计。只提高清晰度、线条锐度、头发高光与蕾丝细节。',
    '纯白背景，脚下柔和落影，单人，无其他人物，无文字。',
  ].filter(Boolean).join('')

  const graph = {
    '1': { class_type: 'UNETLoader', inputs: { unet_name: UNET, weight_dtype: 'default' } },
    '2': { class_type: 'CLIPLoader', inputs: { clip_name: CLIP, type: 'qwen_image', device: 'default' } },
    '3': { class_type: 'VAELoader', inputs: { vae_name: VAE } },
    '4': { class_type: 'LoadImage', inputs: { image: imageName, upload: 'image' } },
    '5': {
      class_type: 'TextEncodeQwenImageEditPlus',
      inputs: {
        clip: ['2', 0],
        prompt,
        vae: ['3', 0],
        image1: ['4', 0],
      },
    },
    '6': {
      class_type: 'TextEncodeQwenImageEditPlus',
      inputs: {
        clip: ['2', 0],
        prompt: 'blurry, low quality, extra limbs, changed pose, changed outfit, different character, watermark, text',
        vae: ['3', 0],
        image1: ['4', 0],
      },
    },
    // 参考图先编码进 latent，再以 denoise 控制"改多少"
    '7': { class_type: 'VAEEncode', inputs: { pixels: ['4', 0], vae: ['3', 0] } },
    '8': {
      class_type: 'KSampler',
      inputs: {
        model: ['1', 0],
        seed, steps, cfg: 1.0,
        sampler_name: 'euler', scheduler: 'simple',
        positive: ['5', 0], negative: ['6', 0],
        latent_image: ['7', 0],
        denoise,
      },
    },
    '9': { class_type: 'VAEDecode', inputs: { samples: ['8', 0], vae: ['3', 0] } },
    '10': {
      class_type: 'ImageScale',
      inputs: {
        upscale_method: 'lanczos', width: size, height: size,
        crop: 'disabled', image: ['9', 0],
      },
    },
    '11': { class_type: 'SaveImage', inputs: { filename_prefix: prefix, images: ['10', 0] } },
  }

  const res = await fetch(`${BASE}/prompt`, {
    method: 'POST', headers, body: JSON.stringify({ prompt: graph }),
  })
  const j = await res.json()
  if (j.node_errors && Object.keys(j.node_errors).length) {
    throw new Error('节点错误: ' + JSON.stringify(j.node_errors).slice(0, 2000))
  }
  if (!j.prompt_id) throw new Error('提交失败: ' + JSON.stringify(j).slice(0, 800))

  return waitAndDownload(j.prompt_id, outFile)
}

async function waitAndDownload(promptId, outFile, timeoutMs = 900_000) {
  const started = Date.now()
  let lastLog = 0
  while (Date.now() - started < timeoutMs) {
    const json = await (await fetch(`${BASE}/history/${promptId}`, { headers })).json()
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
        console.error(`[upscale] 等待… running=${(q.queue_running ?? []).length} ${Math.round((now - started) / 1000)}s`)
      } catch { /* ignore */ }
    }
    await new Promise((r) => setTimeout(r, 2000))
  }
  throw new Error('等待超时')
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('/scripts/upscale-sheet.mjs')) {
  const argv = process.argv.slice(2)
  const [input, out] = argv
  if (!input || !out) {
    console.error('用法: node scripts/upscale-sheet.mjs <输入图> <输出.png> [--hint "背面全身，背对镜头"] [--denoise 0.55]')
    process.exit(1)
  }
  const str = (flag, dflt) => {
    const i = argv.indexOf(flag)
    return i === -1 ? dflt : argv[i + 1]
  }
  const num = (flag, dflt) => {
    const i = argv.indexOf(flag)
    return i === -1 ? dflt : Number(argv[i + 1])
  }
  const r = await upscaleSheet(input, out, {
    hint: str('--hint', ''),
    denoise: num('--denoise', 0.55),
    size: num('--size', 1024),
    seed: num('--seed', 20260929),
  })
  console.log(JSON.stringify(r))
}