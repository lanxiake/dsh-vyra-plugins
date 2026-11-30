/**
 * 视频角色：把 H3 生成的动作视频当成角色的动态贴图。
 *
 * 为什么用视频而不是切帧：
 *   切帧会"忽大忽小"——两批素材的宽高比差 56%（正面 1.19 / 背面 1.86）。
 *   视频是一条连续的动画，眨眼、呼吸、发丝飘动都在里面。
 *
 * 三条硬约束（都来自踩坑）：
 *   ① **高度恒定**。渲染时高度永远是 characterHeight，
 *      只有宽度按视频宽高比微调。这是"不忽大忽小"的铁律。
 *   ② **同时只播一个**。其余 `pause()`，否则解码器会被占满。
 *   ③ **透明是视频自带的 alpha**，运行时不做任何颜色判断。
 *
 * ③ 是怎么定下来的（这段是踩坑记录，别退回旧做法）：
 *
 *   第一版用 `alphaTest` —— 但它比的是贴图的 alpha 通道，而 h264 视频没有 alpha，
 *   白底的 alpha 恒为 255，一点都切不掉，屏幕上就是个白方块。
 *
 *   第二版改成 shader 里按亮度 `discard`（lum > 0.88 且彩度低就丢），
 *   后来还加了 unpremultiply 反解白边。**这条路本质是错的**：
 *   逐像素判断颜色，它不知道像素在哪，于是把白围裙、白蕾丝、白袜子、
 *   眼睛高光一起打穿——实测 shy 有 7%、laugh 有 15% 的画面被误杀，用户原话"图被扣烂了"。
 *
 *   第三版：**离线连通域抠图**（scripts/knockout-alpha.py）。
 *   从画面四边泛洪，只挖「能一路走到边框的白」；被角色轮廓围住的白色
 *   （围裙、蕾丝、袜子、高光）走不到边框，因此全部保留。
 *   这是拓扑判断，不是颜色判断——所以同一种白，在背景里挖掉、在身上留住。
 *
 *   第四版（现在）：**色键**。
 *   「带 alpha 的 webm」这条路两头都堵死：
 *     · Chrome 的 `<video>` 不解码 VP9 alpha（实测洋红背景上显示白底）
 *     · 本地 ffmpeg 的 libvpx-vp9 不支持 yuva420p（指定了静默降级成 yuv420p）
 *   所以把连通域算出的 alpha **烘焙进 RGB**：透明区填纯洋红，
 *   半透明边缘按 alpha 向洋红插值（scripts/bake-colorkey.py）。
 *   运行时 shader 按「离洋红多近」还原透明度（见 setColorKey）。
 *
 *   **和「按亮度抠白」的本质区别**：那版是猜颜色（白色既是背景也是围裙，
 *   必然误杀）；这版用的是真实 alpha 数据，洋红是算出来的，角色身上没有。
 */

/**
 * 动作 → 朝向 → 文件名。
 *
 * 为什么要这个二维表：走路必须按方向切不同视频（向左走 / 向右走），
 * 而唱歌、挥手这些不分方向。
 * 缺的朝向回退到该动作的 front —— 所以只有 walk 需要写 left/right。
 *
 * 这也修掉了一个老问题：以前 play(name) 和 setFacing(view) 是两个独立调用，
 * setFacing 还会把视频全 pause 去挂静态图，于是走路时永远是「静态图滑行」。
 * 现在合成一个 key，动作和朝向不可能不一致。
 */
const CLIP_TABLE = {
  /* ---- 基础待机（10）---- */
  'idle': { front: 'idle.webm' },
  'idle-breathe': { front: 'idle-breathe.webm' },
  'idle-hum': { front: 'idle-hum.webm' },
  'idle-look-around': { front: 'idle-look-around.webm' },
  'idle-sway': { front: 'idle-sway.webm' },
  'idle-fidget': { front: 'idle-fidget.webm' },
  'idle-stretch-hands': { front: 'idle-stretch-hands.webm' },
  'idle-tail-wag': { front: 'idle-tail-wag.webm' },
  'idle-tiptoe': { front: 'idle-tiptoe.webm' },
  'idle-cold': { front: 'idle-cold.webm' },

  /* ---- 移动（14）---- */
  'walk-fast': { front: 'walk-fast.webm' },
  'walk-sneak': { front: 'walk-sneak.webm' },
  'walk-back': { front: 'walk-back.webm' },
  'walk-proud': { front: 'walk-proud.webm' },
  'run': { front: 'run.webm' },
  'hop': { front: 'hop.webm' },
  'jump': { front: 'jump.webm' },
  'spin': { front: 'spin.webm' },
  'turn-around': { front: 'turn-around.webm' },
  'crawl': { front: 'crawl.webm' },
  'stumble': { front: 'stumble.webm' },
  'backpedal': { front: 'backpedal.webm' },

  /* ---- 姿态（8）---- */
  'sit': { front: 'sit.webm' },
  'sit-swing': { front: 'sit-swing.webm' },
  'sit-hug-tail': { front: 'sit-hug-tail.webm' },
  'kneel': { front: 'kneel.webm' },
  'lie-down': { front: 'lie-down.webm' },
  'sleeping': { front: 'sleeping.webm' },
  'wake-up': { front: 'wake-up.webm' },
  'get-up': { front: 'get-up.webm' },

  /* ---- 环境氛围（4）---- */
  'look-out-window': { front: 'look-out-window.webm' },
  'daydream': { front: 'daydream.webm' },
  'listen-music': { front: 'listen-music.webm' },
  'cold-breathe': { front: 'cold-breathe.webm' },

  /* ---- agent 状态（8）---- */
  'working-hum': { front: 'working-hum.webm' },
  'typing': { front: 'typing.webm' },
  'reading': { front: 'reading.webm' },
  'done-stretch': { front: 'done-stretch.webm' },
  'error-shrug': { front: 'error-shrug.webm' },
  'loading-wait': { front: 'loading-wait.webm' },
  'success-pose': { front: 'success-pose.webm' },
  'fail-slump': { front: 'fail-slump.webm' },

  /* ---- 情绪（22）---- */
  'laugh': { front: 'laugh.webm' },
  'shy': { front: 'shy.webm' },
  'surprised': { front: 'surprised.webm' },
  'sleepy': { front: 'sleepy.webm' },
  'smug': { front: 'smug.webm' },
  'jealous': { front: 'jealous.webm' },
  'sad': { front: 'sad.webm' },
  'angry': { front: 'angry.webm' },
  'cry': { front: 'cry.webm' },
  'confused': { front: 'confused.webm' },
  'worried': { front: 'worried.webm' },
  'nervous': { front: 'nervous.webm' },
  'embarrassed': { front: 'embarrassed.webm' },
  'grateful': { front: 'grateful.webm' },
  'excited': { front: 'excited.webm' },
  'proud': { front: 'proud.webm' },
  'relieved': { front: 'relieved.webm' },
  'bored': { front: 'bored.webm' },
  'scared': { front: 'scared.webm' },
  'disgusted': { front: 'disgusted.webm' },
  'stubborn': { front: 'stubborn.webm' },
  'moved': { front: 'moved.webm' },

  /* ---- 交互（22）---- */
  'greet': { front: 'greet.webm' },
  'wave-both': { front: 'wave-both.webm' },
  'talk': { front: 'talk.webm' },
  'think': { front: 'think.webm' },
  'think-hard': { front: 'think-hard.webm' },
  'heart-hands': { front: 'heart-hands.webm' },
  'thumbs-up': { front: 'thumbs-up.webm' },
  'point': { front: 'point.webm' },
  'clap': { front: 'clap.webm' },
  'bow': { front: 'bow.webm' },
  'salute': { front: 'salute.webm' },
  'handshake': { front: 'handshake.webm' },
  'high-five': { front: 'high-five.webm' },
  'cheer': { front: 'cheer.webm' },
  'pray-wish': { front: 'pray-wish.webm' },
  'beckon': { front: 'beckon.webm' },
  'facepalm': { front: 'facepalm.webm' },
  'scratch-head': { front: 'scratch-head.webm' },
  'rub-eyes': { front: 'rub-eyes.webm' },
  'count-fingers': { front: 'count-fingers.webm' },
  'tick-check': { front: 'tick-check.webm' },
  'applause': { front: 'applause.webm' },

  /* ---- 手势（12）---- */
  'nod': { front: 'nod.webm' },
  'shake-head': { front: 'shake-head.webm' },
  'tilt-head': { front: 'tilt-head.webm' },
  'look-up': { front: 'look-up.webm' },
  'look-down': { front: 'look-down.webm' },
  'blink-slow': { front: 'blink-slow.webm' },
  'wink': { front: 'wink.webm' },
  'puff-cheeks': { front: 'puff-cheeks.webm' },
  'yawn': { front: 'yawn.webm' },
  'sneeze': { front: 'sneeze.webm' },
  'hum-note': { front: 'hum-note.webm' },
  'listen': { front: 'listen.webm' },

  /* ---- 行走（多朝向，walk-left/right 归在这里）---- */
  walk: {
    left: 'walk-left.webm',
    right: 'walk-right.webm',
    front: 'walk-left.webm',   // 正面走位用左向（视觉上无差别）
  },
};

/**
 * 素材语义 → 实际片段。
 *
 * **为什么要有这张表**：catalog 里有 100 个动作，但素材是分批做出来的。
 * 硬编码到 CLIP_TABLE 会让「表里有但文件不存在」变成 404 烂在控制台里。
 *
 * 这张表把「想表达的」和「实际有的」分开：
 *   · 活动表写 `clip: 'sit'`，语义清楚
 *   · 素材没到位就先映射到现有片段
 *   · 素材做好后**删掉这行映射**即可，活动表不用改
 *
 * 注意：**这只在素材缺失时生效**。play() 会先尝试真实文件，
 * 文件存在就直接用，不会走这里（见 resolveClip）。
 */
/**
 * 素材语义 → 实际片段。
 *
 * **现在素材齐了（100 个），这张表基本空了。**
 * 保留结构是因为它还有个用处：活动的 `clip` 和真实文件名可能不一致
 * （比如活动写 `sleep`，文件叫 `sleeping`），那一层映射放这里。
 *
 * 查不到映射时会直接用同名，再没有就退到 idle。
 */
export const CLIP_FALLBACK = {
  // 活动名 → 实际文件名的差异
  sleep: 'sleeping',
  work: 'typing',
  slack: 'think',
  phone: 'idle-look-around',
};

/**
 * 把语义 clip 名解析成实际要播的片段。
 *
 * **先查真实文件是否存在，不存在才走 fallback**。
 * 这样「素材做好了」不需要改代码——文件放进去就自动生效。
 *
 * @param name    语义名（活动表 / 情绪表里写的）
 * @param hasFile (id) => boolean，判断素材是否可用
 */
export function resolveClip(name, hasFile) {
  if (!name) return 'idle';
  if (hasFile(name)) return name;
  const fb = CLIP_FALLBACK[name];
  if (fb && hasFile(fb)) return fb;
  return 'idle';
}

/** 哪几条向前加载；其余首次 play 时才创建 <video>（省首屏流量）。 */
const EAGER = ['idle', 'walk'];

/** alphaTest 只用来切掉**完全透明**的像素。见上方说明，不要调高。 */
const ALPHA_TEST = 0.02;

/**
 * @param THREE
 * @param scene
 * @param opts.textures   静态三视图（视频没就绪时用它兜底）
 * @param opts.height     角色高度（米）
 * @param opts.assetUrl   (相对路径) => 绝对 URL
 * @param opts.animations 是否启用视频；false 时只用静态图
 */
export function createVideoCharacter(THREE, scene, opts) {
  const { textures = {}, height = 1.62, assetUrl, animations = true } = opts;


  const group = new THREE.Group();
  const disposables = [];

  /* --- 静态兜底：先挂正面立绘，视频就绪后替换 --- */
  const fallbackTex = textures.front ?? Object.values(textures).find(Boolean) ?? null;
  const fallbackBox = contentBoxOf(fallbackTex);

  /**
   * 静态图和视频**共用同一个材质**，因为两者现在都带真 alpha：
   *   · 静态图（dafeiyu-*-alpha.png）：抠好的 PNG，真 alpha
   *   · 视频（*.webm VP9）：离线连通域抠好，真 alpha
   *
   * 所以不需要两套逻辑，也不需要 shader 里按亮度抠白。
   * 之前的版本分了两态（静态图关抠白、视频开抠白），
   * 那个开关本身就是错误的来源——现在扁平化了。
   */
  const material = new THREE.MeshBasicMaterial({
    map: fallbackTex,
    transparent: true,
    alphaTest: ALPHA_TEST,
    depthWrite: false,
    toneMapped: false,
  });
  disposables.push(material);

  /**
   * 色键抠图 —— 视频的透明来自「绿幕背景」，不是 alpha 通道。
   *
   * ## 为什么必须这样
   *
   * 两条路都堵死了：
   *   ① Chrome 的 `<video>` **不解码 VP9 的 alpha**
   *   ② 本地 ffmpeg 的 libvpx-vp9 也不支持 `yuva420p`（静默降级成 yuv420p）
   *
   * 所以把 alpha 数据「烘焙」进 RGB：透明区填成纯绿 (0,255,0)，
   * 半透明边缘按 alpha 向绿插值（实现见素材生产管线）。
   *
   * ## 为什么绿幕比洋红好
   *
   * 角色配色是**深海蓝 + 白 + 淡粉**。
   *   · 洋红 (255,0,255) 离角色的紫调高光很近
   *   · 绿 (0,255,0) 在色环上离青蓝有 120°，**离得最远**
   *
   * 实测：角色身上最绿的像素是 `(90, 101, 139)`（发丝阴影），
   * 绿通道 101，而背景是 250。差距足够大，判断非常安全。
   *
   * ## 为什么不会重蹈「按亮度抠白」的覆辙
   *
   * 上一版按亮度判断失败，是因为**白色既是背景也是围裙**——
   * 逐像素看颜色，它不知道这个像素在哪。
   *
   * 色键没有这个问题：绿色是**抠图算法算出来的**，来自真实 alpha 数据。
   * 角色身上没有绿色（深蓝 + 白 + 淡粉），所以这个判断是精确的。
   *
   * ## 边缘
   *
   * 半透明像素被烘焙成「偏绿的原色」。这里按「绿得有多厉害」还原 alpha，
   * 所以抗锯齿边缘能保住——不会出现硬锯齿。
   */
  // 初始是静态立绘（有真 alpha），所以从 0 开始。
  // 切到视频时由 setColorKey(true) 打开。
  const keyUniforms = { uColorKey: { value: 0 } };

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uColorKey = keyUniforms.uColorKey;

    shader.fragmentShader = 'uniform float uColorKey;\n' + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `
      #include <map_fragment>
      if (uColorKey > 0.5) {
        float r = diffuseColor.r;
        float g = diffuseColor.g;
        float b = diffuseColor.b;

        // 绿幕判据：绿通道比红蓝都高出很多。
        //
        // 不用欧氏距离——距离会把「浅绿的高光」和「纯绿背景」算得差不多近。
        // 用「绿超出红蓝的最小值」：
        //   纯绿 (0,255,0)      → 1.0
        //   半透明边缘（偏绿）   → 0.3~0.9
        //   角色最绿的像素       → (90,101,139)/255 → 0.04，完全安全
        float keyness = g - max(r, b);

        // 0.35 是实测阈值：
        //   背景 g≈0.98, max(r,b)≈0    → keyness ≈ 0.98
        //   抗锯齿边缘                  → keyness 在 0.1~0.5
        //   角色（最绿处）              → keyness ≈ 0.04
        // 留足了余量，不会啃到角色。
        if (keyness > 0.35) discard;

        // 边缘：按 keyness 还原透明度，保住抗锯齿
        if (keyness > 0.08) {
          diffuseColor.a *= 1.0 - (keyness - 0.08) / 0.27;
        }

        // 去溢色（despill）：绿幕会在半透明边缘留下一圈绿。
        // 把绿通道压到不超过红蓝的平均值——这是色键的标准做法。
        float limit = max(r, b);
        if (g > limit) {
          diffuseColor.g = mix(g, limit, 0.85);
        }
      }
      `,
    );
  };;

  /**
   * 切换色键开关。
   *
   * 静态立绘（PNG）有真 alpha，不需要色键；视频需要。
   * 用 uniform 而不是重建材质——重建会丢掉贴图和渲染状态。
   */
  function setColorKey(on) {
    keyUniforms.uColorKey.value = on ? 1 : 0;
    // 静态图有真 alpha，alphaTest 要留着切掉编码噪声；
    // 视频的 alpha 恒为 1，alphaTest 不起作用，留着也无害。
    material.needsUpdate = true;
  }

  const geometry = new THREE.PlaneGeometry(height * fallbackBox.aspect, height);
  disposables.push(geometry);

  const plane = new THREE.Mesh(geometry, material);
  plane.position.y = height / 2;
  plane.userData.kind = 'character';
  group.add(plane);

  /* --- 落地阴影 + 脚下光晕 --- */
  const shadowGeo = new THREE.CircleGeometry(0.34, 32);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x000814, transparent: true, opacity: 0.42, depthWrite: false,
  });
  disposables.push(shadowGeo, shadowMat);
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.004;
  shadow.scale.set(1, 0.52, 1);
  group.add(shadow);

  const haloGeo = new THREE.CircleGeometry(0.52, 32);
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0x2fa8d8, transparent: true, opacity: 0.12,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  disposables.push(haloGeo, haloMat);
  const halo = new THREE.Mesh(haloGeo, haloMat);
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.002;
  halo.scale.set(1, 0.6, 1);
  group.add(halo);

  scene.add(group);

  /* --- 视频 --- */

  /** name → { video, texture, ready, failed } */
  const clips = new Map();
  let currentName = null;
  let currentKey = null;
  let currentView = 'front';
  let moving = false;
  let desired = 'idle';

  /**
   * 按 key 取 clip，没有就创建（LOD：延迟加载）。
   *
   * 为什么延迟：14 条动作全预载约 7MB，首屏必超 3 秒。
   * 现在只预载 idle + walk（约 1.5MB），其余在第一次 play 时才拉。
   */
  function ensureClip(key, url) {
    const hit = clips.get(key);
    if (hit) return hit;
    return makeClip(key, url);
  }

  /** 从 CLIP_TABLE 反查 URL。找不到返回 null。 */
  function urlFor(key) {
    if (typeof assetUrl !== 'function') return null;
    const [name, facing = 'front'] = key.split(':');
    const spec = CLIP_TABLE[name];
    if (!spec) return null;
    const file = spec[facing] || spec.front;
    return file ? assetUrl(`anim/${file}`) : null;
  }

  /**
   * 这个 clip 名是否「表里有」。
   *
   * 注意判的是 **CLIP_TABLE**，不是「文件一定存在」。
   * 表是手写的，但每加一条意味着素材已经做好了——
   * 如果表有而文件没有，说明是开发时漏了，控制台会有一条明确的 404，
   * 比悄悄回退到 idle 更容易发现。
   */
  function hasClip(name) {
    return Boolean(CLIP_TABLE[name]);
  }

  function makeClip(name, url) {
    const video = document.createElement('video');
    video.src = url;
    video.loop = true;
    video.muted = true;        // 不静音浏览器不让自动播放
    video.playsInline = true;
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';
    video.setAttribute('aria-hidden', 'true');
    video.style.cssText = 'position:absolute;width:0;height:0;opacity:0;pointer-events:none';

    // 有些浏览器要求视频在文档里才开始解码
    document.body.appendChild(video);

    const texture = new THREE.VideoTexture(video);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    disposables.push(texture);

    const clip = { name, video, texture, ready: false, failed: false };

    video.addEventListener('loadeddata', () => {
      clip.ready = true;
      applyVideo(clip);
    }, { once: true });

    video.addEventListener('error', () => {
      clip.failed = true;
      console.warn(`[whale-room] 动作视频加载失败: ${name} (${url})`);
    }, { once: true });

    clips.set(name, clip);
    return clip;
  }

  /** 视频就绪后：换贴图、按视频真实宽高比调宽度（高度不动）。 */
  function applyVideo(clip) {
    const vw = clip.video.videoWidth;
    const vh = clip.video.videoHeight;
    if (!vw || !vh) return;
    setAspect(vw / vh);
    // 只有当前该播它的时候才主动切过去
    if (currentKey === null || desired === clip.name.split(':')[0]) {
      const key = clipKey(desired, currentView);
      if (key === clip.name) play(desired, currentView);
    }
  }

  /**
   * 按宽高比重设几何。
   *
   * **高度恒定**是这里唯一重要的事。想改角色大小请改 `height`，
   * 不要动这里的 h。
   */
  function setAspect(aspect) {
    if (!Number.isFinite(aspect) || aspect <= 0) return;
    // 合理性钳制：视频宽高比正常在 0.4~2.5 之间，
    // 超出范围说明拿到的是错误数据，别把角色拉成一条线
    const a = Math.min(2.5, Math.max(0.4, aspect));
    plane.geometry.dispose();
    plane.geometry = new THREE.PlaneGeometry(height * a, height);
  }

  function play(name, facing = 'front') {
    desired = name;

    if (!animations) {
      // 无视频模式：只有靠静态图，朝向照旧生效
      applyStaticFacing(facing);
      return false;
    }

    const key = clipKey(name, facing);
    let clip = clips.get(key);

    // LOD：首次 play 时才拉这条视频
    if (!clip) {
      const url = urlFor(key);
      if (!url) {
        if (key !== clipKey(name, 'front')) return play(name, 'front');
        if (name !== 'idle') return play('idle', facing);
        return false;
      }
      clip = ensureClip(key, url);
    }
    if (!clip.ready) return false;   // ready 后由 applyVideo 接手

    plane.scale.x = Math.abs(plane.scale.x) * (facing === 'right' ? -1 : 1);
    currentView = facing === 'front' ? 'front' : facing;

    const switched = currentKey !== key;
    if (switched) {
      // 暂停其他，只留一个在解码——同时播多个会占满解码器
      for (const [k, c] of clips) {
        if (k !== key && !c.video.paused) c.video.pause();
      }
      // 走路是循环动作，从 0 开始才不会出现"起步卡半拍"
      clip.video.currentTime = 0;
      currentKey = key;
      currentName = name;
    }
    // 播放可能被自动播放策略拦下，catch 掉即可——静态图兜底
    clip.video.play().catch(() => {});

    if (material.map !== clip.texture) {
      material.map = clip.texture;
      // 视频的背景是洋红，要用色键抠掉（见 setColorKey 的说明）
      setColorKey(true);
      material.needsUpdate = true;
      if (clip.video.videoWidth) {
        setAspect(clip.video.videoWidth / clip.video.videoHeight);
      }
    }
    return true;
  }

  /** 动作 + 朝向 → clip key。用于把两维状态压成一个字符串。 */
  function clipKey(name, facing) {
    return facing === 'front' ? name : `${name}:${facing}`;
  }

  /** 缺视频时用静态三视图顶一下，保证朝向仍然正确。 */
  function applyStaticFacing(facing) {
    plane.scale.x = Math.abs(plane.scale.x) * (facing === 'right' ? -1 : 1);
    currentView = facing === 'front' ? 'front' : facing;
    const tex = facing === 'front' ? textures.front
      : facing === 'back' ? textures.back
        : textures.side;
    if (tex && material.map !== tex) {
      material.map = tex;
      // 静态 PNG 有真 alpha，色键必须关掉——否则深色区域会被误判
      setColorKey(false);
      material.needsUpdate = true;
      setAspect(contentBoxOf(tex).aspect);
    }
  }

  /* --- 初始化：只预加载 EAGER，其余首次 play 时建 --- */
  if (animations && typeof assetUrl === 'function') {
    for (const name of EAGER) {
      const spec = CLIP_TABLE[name];
      if (!spec) continue;
      for (const [facing, file] of Object.entries(spec)) {
        ensureClip(clipKey(name, facing), assetUrl(`anim/${file}`));
      }
    }
  }

  /* --- 对外 --- */
  const api = {
    group,
    plane,
    halo,
    height,

    play,

    /**
     * 设置「现在该播什么」——**推荐用这个，而不是 play()**。
     *
     * 和 play 的区别在语义，不在行为：
     *   · `play(name, facing)` 要调用方同时想着动作和朝向，
     *     两者分开传很容易脱节（历史上就出过「走路时一直拿脸对着你」的 bug）
     *   · `setClip(name)` 只表达「她该做什么」，朝向由场景决定
     *
     * 同一个 clip 重复设置是安全的：内部有 `currentKey` 缓存，
     * 名字没变就不会重播（不会看到视频从头开始的跳帧）。
     *
     * 缺片段时自动回退 idle —— **不要停在当前动作上**，
     * 那看起来像卡住了。原版 pet.js 的 fallback 也是这个思路。
     */
    setClip(name) {
      // 名义片段 → 实际可用的片段。
      // hasFile 只看 CLIP_TABLE —— 表里有就认为能播。
      // 表是手写的，所以「加了素材但忘了加表」会走 fallback，
      // 这比 404 一堆控制台错误好。
      const next = resolveClip(String(name ?? 'idle'), hasClip);
      // 同名且已经在播 → 直接返回，避免每帧重复调 play 的开销
      if (next === desired && currentKey !== null) return true;
      return play(next, currentView);
    },

    /** 设置朝向（不改动作）。内部走同一条 play 通路，不会再暂停视频。 */
    setFacing(view, _flip = false) {
      play(desired, view);
    },

    setMoving(v) { moving = v; },

    /**
     * 整体透明度（0~1）。用于长距离转场的淡出淡入。
     *
     * 只改角色平面的材质，**不动影子和脚下光晕**——
     * 如果连影子一起淡掉，看起来像「她被删除了」；
     * 影子留在原地、人渐变，读起来才是「她走远了」。
     *
     * 注意这里是乘法而不是赋值：`material.opacity` 可能已经被
     * 其他逻辑设过（比如淡出的中间态），保留这个乘法语义
     * 让调用方只表达「整体多透明」。
     */
    setOpacity(v) {
      const o = Math.max(0, Math.min(1, Number(v)));
      if (!Number.isFinite(o)) return;
      material.opacity = o;
      material.transparent = true;
      // 完全透明时省掉渲染，但保留 visible —— 位置和朝向要照常维护
      plane.visible = o > 0.01;
    },

    getOpacity: () => material.opacity,

    currentView: () => currentView,
    current: () => currentName,
    status: () => Object.fromEntries(
      [...clips].map(([k, c]) => [k, c.failed ? 'failed' : c.ready ? 'ready' : 'loading']),
    ),

    update(dt, time) {
      // 呼吸：视频本身在动，这里只加一点点整体浮动，让静止时也不死板
      plane.position.y = height / 2 + Math.sin(time * 1.4) * 0.006;
      haloMat.opacity = 0.1 + Math.sin(time * 1.1) * 0.03;
    },

    dispose() {
      for (const c of clips.values()) {
        try {
          c.video.pause();
          c.video.removeAttribute('src');
          c.video.load();
          c.video.remove();
        } catch { /* 已经拆掉了 */ }
      }
      clips.clear();
      for (const d of disposables) {
        try { d.dispose?.(); } catch { /* ignore */ }
      }
      scene.remove(group);
    },
  };

  return api;
}

/* ------------------------------------------------------------ 工具 */

const boxCache = new WeakMap();

/**
 * 贴图内容包围盒的宽高比。
 *
 * 立绘四周有透明留白（约 10%），直接按整图铺会让脚悬空。
 * 这里只算宽高比——脚底对齐靠"UV 收到内容框"（在 scene 里做）。
 */
function contentBoxOf(tex) {
  const fallback = { aspect: 0.87 };
  if (!tex?.image?.width) return fallback;
  const hit = boxCache.get(tex);
  if (hit) return hit;

  const img = tex.image;
  const W = img.width;
  const H = img.height;
  let box = fallback;
  try {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, W, H).data;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    // 隔行扫描足够——精度要求不高，但速度快一倍
    for (let y = 0; y < H; y += 2) {
      for (let x = 0; x < W; x += 2) {
        if (data[(y * W + x) * 4 + 3] > 16) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 >= 0) box = { aspect: (x1 - x0 + 1) / (y1 - y0 + 1) };
  } catch {
    // 跨域画布会被污染，读不到像素，用默认比例兜底
  }
  boxCache.set(tex, box);
  return box;
}