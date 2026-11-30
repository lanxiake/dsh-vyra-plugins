/**
 * 鲸屋场景：房间背景 + 角色 + 光效 + 射线拾取。
 *
 * 这一版是从原型 `prototypes/whale-world-v2` 重整过来的，**删掉了 3D 模型路径**。
 * 原因：Hunyuan3D 从 Q 版立绘重建的网格是破的（6872 条开口边，占 23%），
 * 把八叉树分辨率提 16 倍结果一模一样，是模型能力问题不是精度问题。
 * 详见 docs/design.md 第 3.2 节。现在角色用视频贴图。
 *
 * 结构：
 *   · CAMERA / STATIONS   —— 常量，对着 room.png 量出来的
 *   · createWorld()       —— 组装场景，返回一个命令式 API
 *   · 内部：背景铺满 / 光圈 / 光尘 / 拾取 / 渲染循环
 */

/* ------------------------------------------------------------ 常量 */

/**
 * 固定机位，斜俯视。
 *
 * 每一帧加极小的呼吸位移（见 tick），让画面不像静止截图。
 * 不要改成可旋转——热区是按这个视角量出来的，转了就全错位。
 */
export const CAMERA = {
  position: [0, 2.4, 9.5],
  target: [0, 1.75, -6],
  fov: 40,
};

/**
 * 五件家具的坐标已经搬到 `layout/anchors.js`。
 *
 * 场景不再自己定义「房间里有什么」——它只管「给我一组锚点，我把光圈画出来」。
 * 这样换背景图只改 anchors.js，换能力只改 capabilities.js，谁都不用动渲染循环。
 *
 * `STATIONS` 这个名字保留下来作为**默认值的别名**，方便旧的调用方和测试过渡。
 */
import { ANCHORS } from './layout/anchors.js';
export { ANCHORS as STATIONS };

/** 房间可行走范围（世界坐标）。超出就不接点击，避免角色跑到地毯外面。 */
const ROOM_BOUNDS = { x: 11, zMin: -6, zMax: 8 };

/**
 * 角色落点离功能面板左边缘至少留多少像素。
 *
 * 120 足够放下半个角色身位（1600px 下角色约 130px 宽）。
 * 调小会让角色被面板边缘切掉一条，实测 40px 时就已经贴脸了。
 */
const APPROACH_MARGIN_PX = 120;

/**
 * 落点往镜头方向前移多少世界单位。
 *
 * 背景图上的家具是画上去的，它们的"地面接触线"在图像里往往比真实
 * 可行走区域更靠里。站太靠后，角色会和画上的柜台/小人叠在一起。
 * 实测：家具底边反解出的 z 约 -3.7，角色投影到屏幕 y≈580，
 * 而背景上那些装饰小人的脚在 y≈700。差 2~3 个世界单位才够前。
 */
const APPROACH_FORWARD = 2.6;

/**
 * 超过这个距离就用淡出淡入，而不是走过去（世界单位）。
 *
 * 地毯半径约 6 米。走 3 米要 1.4 秒——再远观众就会盯着一个
 * 横穿屏幕的角色看两三秒，那不像「她去做事了」，像在跑路。
 *
 * 3 米是实测的临界点：更近走过去更自然，更远淡入淡出更干净。
 */
const FADE_DISTANCE = 3;

/** 淡入淡出总时长（毫秒）。一半淡出、一半淡入。 */
const FADE_MS = 400;

/** 角色落地位置（地毯中央）。 */
const SPAWN = { x: 0, z: 2.04 };

/* ------------------------------------------------------------ 装配 */

/**
 * 创建一个鲸屋场景。
 *
 * @param canvas       WebGL 画布
 * @param THREE        由调用方传入（从 vendor 动态 import）
 * @param opts.roomTexture   房间背景贴图
 * @param opts.character     视频角色控制器（src/client/video-character.js）
 * @param opts.characterHeight 角色高度（米）
 * @param opts.anchors       锚点数组（默认用 layout/anchors.js 里的 ANCHORS）
 * @param opts.layout        可选，resolveLayout() 的结果，用来读 approach 配置
 * @returns 命令式 API + dispose()
 */
export function createWorld(canvas, THREE, opts) {
  const {
    roomTexture,
    character,
    characterHeight = 1.62,
    anchors = ANCHORS,
  } = opts;

  /**
   * 当前 layout（锚点 × 绑定 × 能力）。
   *
   * 用 `let` 而不是解构参数：用户改绑定时要能换掉它，
   * 而且场景得在下一次拾取时用新的（比如换个交互方式）。
   */
  let layout = opts.layout ?? null;

  /* --- 渲染器 --- */
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050b16);

  const camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, 0.1, 200);
  camera.position.set(...CAMERA.position);
  camera.lookAt(new THREE.Vector3(...CAMERA.target));

  /* --- 背景 --- */
  const backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: roomTexture, depthWrite: false, toneMapped: false }),
  );
  backdrop.position.set(0, 0, -6);
  backdrop.renderOrder = -1;
  scene.add(backdrop);

  /**
   * 从任意贴图拿到真实的像素宽高。
   *
   * 背景可能是静态图（`texture.image` 是 HTMLImageElement，有 width/height），
   * 也可能是视频（`texture.image` 是 HTMLVideoElement，只有 videoWidth/videoHeight）。
   * 视频在 metadata 就绪前这两个都是 0 —— 那时不要布局，等 ready 事件再调一次。
   */
  function textureSize(texture) {
    const el = texture?.image
    if (!el) return null
    const w = el.videoWidth || el.naturalWidth || el.width || 0
    const h = el.videoHeight || el.naturalHeight || el.height || 0
    return w > 0 && h > 0 ? { w, h } : null
  }

  /**
   * 把背景精确铺满视锥。
   *
   * **踩过的坑**：用 `|camera.z - backdrop.z|` 当距离是错的——相机低头看，
   * 视线是斜的。正确的是把视锥中心投影到平面上，再用视线方向的距离。
   * 算错会导致整张图被拉伸放大，看起来"糊"。
   */
  function fitBackdrop() {
    const size = textureSize(roomTexture)
    if (!size) return
    const imgAspect = size.w / size.h

    const forward = new THREE.Vector3();
    camera.getWorldDirection(forward);
    const dz = forward.z === 0 ? -1 : forward.z;
    const along = Math.abs((backdrop.position.z - camera.position.z) / dz);

    const vh = 2 * Math.tan((camera.fov * Math.PI) / 360) * along;
    const vw = vh * camera.aspect;

    let w, h;
    if (imgAspect > camera.aspect) { w = vh * imgAspect; h = vh; }
    else { w = vw; h = vw / imgAspect; }
    backdrop.scale.set(w, h, 1);

    // 让背景的中心落在视锥中心上
    const t = (backdrop.position.z - camera.position.z) / dz;
    backdrop.position.x = camera.position.x + forward.x * t;
    backdrop.position.y = camera.position.y + forward.y * t;
  }

  /* --- 光照 ---
   * 背景是 MeshBasicMaterial，不吃光。这里的光只给"光圈/粒子"这类
   * 少量几何体一点体积感，强度必须低——高了会把光圈烧成一片白。
   *
   * 保留引用是因为 `setLights()` 要按时间改它（深夜偏暖、午后正常）。
   */
  const ambient = new THREE.AmbientLight(0xdfeaf4, 0.85);
  scene.add(ambient);
  /** 灯光的基础强度。setLights 按倍率缩放它，不是直接覆盖。 */
  const AMBIENT_BASE = 0.85;

  /* --- 家具光圈 --- */
  const rings = new Map();
  function makeRing(accent) {
    // 半径 0.62 米：角色约 0.7 米宽，站进去正好。
    const geo = new THREE.RingGeometry(0.52, 0.62, 56);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(accent),
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  }

  /* --- 光尘 --- */
  const moteCount = 140;
  const motePositions = new Float32Array(moteCount * 3);
  const motes = [];
  for (let i = 0; i < moteCount; i++) {
    motes.push({
      x: (Math.random() - 0.5) * 16,
      y: Math.random() * 4.2,
      z: (Math.random() - 0.5) * 12 + 1,
      speed: 0.06 + Math.random() * 0.16,
      phase: Math.random() * Math.PI * 2,
    });
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
  const moteMat = new THREE.PointsMaterial({
    color: new THREE.Color(0x9fd8ff),
    size: 0.045,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  });
  const motePoints = new THREE.Points(moteGeo, moteMat);
  scene.add(motePoints);

  scene.add(character.group);

  /* --- 坐标换算 --- */

  /**
   * 图像归一化坐标 → 屏幕像素。
   *
   * 用"背景四边形"做换算，而不是直接乘视口宽高——背景可能比视口宽
   * （宽高比不匹配时按覆盖缩放），直接乘会偏。
   */
  function imageToScreen(nx, ny) {
    const bw = backdrop.scale.x;
    const bh = backdrop.scale.y;
    // 背景在自己的局部坐标里是 1×1，缩放后是 bw×bh，中心在 position
    const worldX = backdrop.position.x + (nx - 0.5) * bw;
    const worldY = backdrop.position.y + (0.5 - ny) * bh;
    // **z 必须用背景所在的平面**。传 0 会让近距离的家具算到画面外——
    // 实测 bookshelf 会跑到 x=-292（屏幕外），因为投影点落在相机和背景之间。
    return worldToScreen(worldX, worldY, backdrop.position.z).screen;
  }

  const _v = new THREE.Vector3();
  function worldToScreen(x, y, z) {
    _v.set(x, y, z).project(camera);
    const W = canvas.clientWidth || window.innerWidth;
    const H = canvas.clientHeight || window.innerHeight;
    return {
      screen: { x: (_v.x * 0.5 + 0.5) * W, y: (-_v.y * 0.5 + 0.5) * H },
      ndc: { x: _v.x, y: _v.y, z: _v.z },
    };
  }

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  function screenToImage(px, py) {
    const W = canvas.clientWidth || window.innerWidth;
    const H = canvas.clientHeight || window.innerHeight;
    ndc.x = (px / W) * 2 - 1;
    ndc.y = -(py / H) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    const hit = new THREE.Vector3();
    // 打到背景平面上（z = backdrop.position.z）
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -backdrop.position.z);
    if (!raycaster.ray.intersectPlane(plane, hit)) return null;
    const nx = (hit.x - backdrop.position.x) / backdrop.scale.x + 0.5;
    const ny = 0.5 - (hit.y - backdrop.position.y) / backdrop.scale.y;
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
    return { nx, ny };
  }

  function screenToGround(px, py) {
    const W = canvas.clientWidth || window.innerWidth;
    const H = canvas.clientHeight || window.innerHeight;
    ndc.x = (px / W) * 2 - 1;
    ndc.y = -(py / H) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    const out = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(groundPlane, out)) return null;
    return out;
  }

  function inRoom(point) {
    return (
      Math.abs(point.x) < ROOM_BOUNDS.x &&
      point.z > ROOM_BOUNDS.zMin &&
      point.z < ROOM_BOUNDS.zMax
    );
  }

  /**
   * 功能面板占多宽（像素）。
   *
   * CSS 里是 `min(440px, 92vw)`。这里跟着写一份，是为了让落点知道
   * 面板打开后会遮住哪一块——不然角色会停在面板底下，用户看不见人。
   * 窄屏（<900px）时面板改成底部抽屉，不占横向空间，按 0 处理。
   */
  function panelWidth() {
    const W = canvas.clientWidth || window.innerWidth;
    if (W < 900) return 0;
    return Math.min(440, W * 0.92);
  }

  /** 屏幕 x 的安全范围：面板打开后，别让角色站到它底下。 */
  function clampScreenX(px, W) {
    return Math.min(px, W - panelWidth() - APPROACH_MARGIN_PX);
  }

  /**
   * 世界坐标的站位点也要避开面板。
   *
   * 写死的 stand 是「地毯上的理想位置」，但面板滑入后右边 440px 会被盖住。
   * 这里把世界 x 投影到屏幕，超了就按屏幕边界反推回来——
   * **保持 z 不变**，只挪 x，角色的远近关系才不会乱。
   */
  function clampToPanel(point) {
    const W = canvas.clientWidth || window.innerWidth;
    const safeRight = W - panelWidth() - APPROACH_MARGIN_PX;
    if (safeRight >= W) return point;   // 窄屏无面板，不钳制

    const p = worldToScreen(point.x, 0, point.z).screen;
    if (p.x <= safeRight) return point;

    return { x: screenXToWorldX(safeRight, point.z), z: point.z };
  }

  /* --- 光圈布局 --- */
  /**
   * 图像坐标 → 地面世界坐标（**数值反解，不猜常数**）。
   *
   * 为什么不用线性映射：房间图是**透视**画的，越靠上（ny 小）的地方，
   * 同样的屏幕宽度对应的世界宽度越大。线性映射会让远处的家具横向偏得离谱——
   * 实测书架的光圈会跑到画面左下角，而书架本身在左上。
   *
   * 反解思路：相机固定，所以 (x, z) → 屏幕 是确定的单调映射。
   *   ① 二分 z，直到 (0,0,z) 投影到屏幕的 y 等于目标 y
   *   ② 在解出的 z 处，量出"1 个世界单位对应多少屏幕像素"
   *   ③ 用它把目标 x 换算成世界 x
   *
   * 优点：完全由 CAMERA 决定，换房间图/改相机都不用重新调常数。
   */
  function imageToGround(nx, ny) {
    const W = canvas.clientWidth || window.innerWidth
    const H = canvas.clientHeight || window.innerHeight
    // ---- ① 二分 z：单调性，z 越大（越靠近镜头）屏幕 y 越大（越靠下） ----
    const z = solveGroundZ(ny * H)
    // ---- ② 在解出的 z 上把屏幕 x 还原成世界 x ----
    return { x: screenXToWorldX(nx * W, z), z }
  }

  /** 给定屏幕 y，二分求地面上哪一行的 z 投影到那里。 */
  function solveGroundZ(targetY) {
    let zLo = -14
    let zHi = 8
    for (let i = 0; i < 28; i++) {
      const zMid = (zLo + zHi) / 2
      const py = worldToScreen(0, 0, zMid).screen.y
      if (py > targetY) zHi = zMid
      else zLo = zMid
    }
    return (zLo + zHi) / 2
  }

  /**
   * 在指定 z 的横线上，把屏幕 x 还原成世界 x。
   *
   * 量一下该处「1 个世界单位 = 多少屏幕像素」，再线性反解。
   * 同一个 z 上投影是线性的，所以这里线性是对的（非线性只在 z 方向）。
   */
  function screenXToWorldX(px, z) {
    const p0 = worldToScreen(0, 0, z).screen
    const p1 = worldToScreen(1, 0, z).screen
    const pxPerWorld = p1.x - p0.x
    return Math.abs(pxPerWorld) < 1e-6 ? 0 : (px - p0.x) / pxPerWorld
  }

  function layoutStations() {
    for (const station of anchors) {
      // 光圈画在家具**底边**的地面位置，不是墙上家具的中心——
      // 否则光圈会飘在半空或跑到地平线以上，看起来像悬空的。
      // 光圈画在**角色要站的位置**，不是家具底下。
      // 写死了 stand 的锚点，光圈就该在 stand 上——
      // 角色走过去正好踩进光圈里，这是最直观的「到了」反馈。
      const world = station.stand
        ? { x: station.stand.x, z: station.stand.z }
        : imageToGround(
            (station.rect.x0 + station.rect.x1) / 2,
            Math.min(0.95, station.rect.y1 + 0.04),
          )
      let ring = rings.get(station.id);
      if (!ring) {
        ring = makeRing(station.accent);
        scene.add(ring);
        rings.set(station.id, ring);
      }
      ring.position.set(world.x, 0.004, world.z);
      // **光圈在世界里大小恒定**。
      //
      // 之前按 `dist * 0.055` 缩放是错的：透视本来就会让远处的东西变小，
      // 再乘一次距离等于「远小两次」，远处的光圈直接看不见了。
      // 固定 1.0 让透视自己工作——近处的自然大，远处的自然小。
      ring.scale.setScalar(1);
    }
    applyBindingVisuals();
  }

  /**
   * 没接上能力的锚点，光圈画暗一点。
   *
   * 为什么要在 3D 层表达这件事：名牌上写字用户可能扫一眼就过去了，
   * 但**地上的光圈暗着**是一眼能看见的——「这里是空的」应该是视觉信息，
   * 而不只是文字信息。
   */
  function applyBindingVisuals() {
    if (!layout) return;
    for (const [id, ring] of rings) {
      const item = layout.byId?.get(id);
      // 记录在 ring 上，tick 里读它算呼吸强度
      ring.userData.unbound = !item?.capability;
    }
  }

  /* --- 角色位置 --- */
  character.group.position.set(SPAWN.x, 0, SPAWN.z);

  /* --- 后处理 --- */
  let composer = null;
  let bloom = null;
  try {
    // 动态 import 由调用方完成，这里只接受已经构造好的 pass
    if (opts.makeComposer) {
      composer = opts.makeComposer(renderer, scene, camera);
      bloom = opts.bloom ?? null;
    }
  } catch (error) {
    console.warn('[whale-room] 后处理初始化失败，退回直接渲染:', String(error?.message ?? error));
    composer = null;
    bloom = null;
  }

  /* --- 尺寸 --- */
  function resize() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    // **必须调用**：忘了它，canvas 内部缓冲停在 300×150，
    // 被 CSS 拉到全屏，整幅画面就是糊的。
    renderer.setSize(w, h, false);
    if (composer) composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    fitBackdrop();
    layoutStations();
  }

  window.addEventListener('resize', resize);
  resize();

  /**
   * 背景是视频时，浏览器在 `createWorld` 执行时可能还没解析出 `videoWidth`。
   * 那时 `fitBackdrop()` 会直接返回，背景停在未缩放状态（1×1 平面）。
   * 等 metadata 就绪再布局一次。
   *
   * 静态图不需要走这条路——`TextureLoader.loadAsync` 已经等到图片解码完成。
   */
  const backdropEl = roomTexture?.image;
  if (backdropEl && typeof backdropEl.addEventListener === 'function' && backdropEl !== null) {
    const media = backdropEl.closest?.('video') ?? (backdropEl.tagName === 'VIDEO' ? backdropEl : null);
    if (media) {
      const relayout = () => { fitBackdrop(); layoutStations(); };
      if (media.readyState >= 1) relayout();
      else media.addEventListener('loadedmetadata', relayout, { once: true });
    }
  }

  /* --- 拾取 --- */

  /**
   * 一次点击/悬停命中什么。
   *
   * 顺序很重要：先查图像热区（家具/玩偶），再查角色，最后才是地面。
   * 反过来会让"点家具"变成"让角色走过去"。
   */
  /**
   * 一次点击/悬停命中什么。
   *
   * **顺序很重要，而且改过一次**：
   *
   * 最初是「先查图像热区，再查角色」。看起来合理——家具是背景图的一部分，
   * 判定便宜。但角色站在房间中央时，她的屏幕位置**正好落在某个分区的
   * rect 里**（实测：idle 站位 (0,2.04) 投影到 796,647，被 settings 的
   * x 0.28~0.525 / y 0.595~0.855 完全覆盖）。
   * 结果就是「点她没反应，反而开了设置面板」。
   *
   * 现在的顺序：**角色 > 分区 > 地面**。
   *   理由：她是主角，用户点她是最强意图，
   *   不该被一个「背景图上画的家具矩形」抢走。
   *   而且她只在画面中央一小块，不会挡住边缘的分区。
   */
  function pick(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;

    const W = canvas.clientWidth || window.innerWidth;
    const H = canvas.clientHeight || window.innerHeight;

    // ① 角色优先
    ndc.x = (px / W) * 2 - 1;
    ndc.y = -(py / H) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    if (raycaster.intersectObject(character.plane, false).length > 0) {
      return { kind: 'character' };
    }

    // ② 分区热区
    const hit = screenToImage(px, py);
    if (hit) {
      for (const s of anchors) {
        const r = s.rect;
        if (hit.nx >= r.x0 && hit.nx <= r.x1 && hit.ny >= r.y0 && hit.ny <= r.y1) {
          return { kind: 'station', id: s.id };
        }
      }
    }

    // ③ 地面
    const g = screenToGround(px, py);
    if (g) return { kind: 'floor', point: g, inRoom: inRoom(g) };
    return null;
  }

  /* --- 行走 --- */
  let walking = null;

  /**
   * 正在淡出淡入的转场。
   *
   * 三个阶段：
   *   out  透明度 1→0，视线被遮住
   *   (瞬移) 在这一刻把位置换掉——观众看不见
   *   in   透明度 0→1
   *
   * 用「改材质 opacity」而不是「隐藏 group」：隐藏会让脚下的光圈
   * 和影子一起消失，看起来像掉帧。只改贴图透明度更平滑。
   */
  let teleporting = null;
  /** 上一次移动的时长（毫秒）。给交互层决定「等多久再开面板」。 */
  let lastWalkMs = 700;
  let moving = false;
  let hoveredId = null;

  /**
   * 正在过渡的灯光目标。
   *
   * `setLights()` 不直接改环境光，而是设一个目标，由渲染循环每帧插值。
   * 300ms 走完 —— 硬切会让人以为是掉帧。
   */
  let targetLight = null;
  /** 每帧渲染前的回调。玩家系统晚于场景创建，所以用 setter 而不是构造参数。 */
  let frameHook = null;

  /** 灯光过渡时长（秒）。 */
  const LIGHT_FADE_S = 0.3;

  /**
   * 按位移方向选朝向。
   *
   * 朝向现在是 `front | back | left | right` 四值——走路有两个方向的视频，
   * 必须区分左右。以前只有一个 `side` + 镜像，那是静态图时代留下的。
   */
  function facingByDelta(dx, dz) {
    if (Math.abs(dx) > Math.abs(dz) * 1.0) return dx < 0 ? 'left' : 'right';
    if (dz < -1.2) return 'back';
    return 'front';
  }

  /** 当前该播什么动作 + 朝哪。走路时是 walk，站着时是外部指定的动作。 */
  let baseAction = 'idle';

  function applyPose(facing) {
    const action = moving ? 'walk' : baseAction;
    // 走路没有背面视频，向里走时用左向循环顶替（视觉上无违和）
    const f = moving && facing === 'back' ? 'left' : facing;
    character.play?.(action, f);
  }

  /* --- 渲染循环 --- */
  const clock = new THREE.Clock();
  let raf = 0;
  let disposed = false;
  let paused = false;

  function tick() {
    if (disposed) return;
    raf = requestAnimationFrame(tick);
    if (paused) return;

    const dt = Math.min(clock.getDelta(), 0.05);
    const time = clock.elapsedTime;

    // 光尘缓慢上浮
    const pos = moteGeo.attributes.position;
    for (let i = 0; i < moteCount; i++) {
      const m = motes[i];
      m.y += m.speed * dt;
      if (m.y > 4.4) m.y = -0.2;
      const sway = Math.sin(time * 0.6 + m.phase) * 0.14;
      pos.array[i * 3] = m.x + sway;
      pos.array[i * 3 + 1] = m.y;
      pos.array[i * 3 + 2] = m.z;
    }
    pos.needsUpdate = true;
    moteMat.opacity = 0.42 + Math.sin(time * 0.9) * 0.12;

    // 光圈呼吸 + 悬停高亮
    for (const [id, ring] of rings) {
      // 没接功能的锚点暗一半——「这里是空的」要让眼睛看得见，不只是文字
      const dim = ring.userData.unbound ? 0.42 : 1;
      const base = (hoveredId === id ? 0.95 : 0.42) * dim;
      ring.material.opacity = Math.max(0, Math.min(1, base + 0.05 * Math.sin(time * 1.6 + id.length)));
    }

    // 淡出淡入转场
    //
    // 分两段，中间那一帧把位置换掉——观众看不见。
    // 为什么不用「隐藏 group」：影子会跟着消失，像掉帧。
    if (teleporting) {
      const half = FADE_MS / 2000;   // 秒
      teleporting.t += dt;
      const k = Math.min(1, teleporting.t / half);

      if (teleporting.phase === 'out') {
        // 1 → 0
        character.setOpacity?.(1 - k);
        if (k >= 1) {
          // ★ 视线被完全遮住，换位置
          character.group.position.x = teleporting.to.x;
          character.group.position.z = teleporting.to.z;
          teleporting.phase = 'in';
          teleporting.t = 0;
        }
      } else {
        // 0 → 1
        character.setOpacity?.(k);
        if (k >= 1) {
          character.setOpacity?.(1);
          teleporting = null;
        }
      }
    }

    // 行走
    if (walking) {
      walking.t += dt;
      const k = Math.min(1, walking.t / walking.duration);
      // ease-in-out
      const ease = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      const nx = walking.from.x + (walking.to.x - walking.from.x) * ease;
      const nz = walking.from.z + (walking.to.z - walking.from.z) * ease;
      character.group.position.x = nx;
      character.group.position.z = nz;

      if (!moving) {
        moving = true;
        character.setMoving?.(true);
      }
      // 朝向要用「整段行走的总方向」，不能用每帧位移：
      // 走到终点时每帧位移趋近 0，facingByDelta(0,0) 会返回 front，
      // 于是走路最后几帧会突然从 side 翻成正面——实测就是这样。
      applyPose(facingByDelta(walking.to.x - walking.from.x,
                               walking.to.z - walking.from.z));

      if (k >= 1) {
        walking = null;
        moving = false;
        character.setMoving?.(false);
        applyPose('front');
      }
    } else if (!moving) {
      // 站着的时候看向悬停的家具——v1 里最讨喜的细节：
      // 鼠标扫过书架她就把身子转过去，像知道你在看哪儿。
      if (hoveredId) {
        const ring = rings.get(hoveredId);
        if (ring) {
          const dx = ring.position.x - character.group.position.x;
          const dz = ring.position.z - character.group.position.z;
          applyPose(facingByDelta(dx, dz));
        }
      } else {
        applyPose('front');
      }
    }

    // 灯光过渡：从起点插值到目标，300ms 走完。
    // 注意用 `from` 存起点 —— 每帧对当前值再 lerp 会让过渡变成指数衰减，
    // 永远到不了终点。
    if (targetLight) {
      targetLight.t = Math.min(1, targetLight.t + dt / LIGHT_FADE_S);
      const k = targetLight.t;
      const { from } = targetLight;
      ambient.color.copy(from.color).lerp(targetLight.color, k);
      ambient.intensity = from.intensity + (targetLight.intensity - from.intensity) * k;
      if (bloom) bloom.strength = from.bloom + (targetLight.bloom - from.bloom) * k;
      if (k >= 1) targetLight = null;
    }

    character.update?.(dt, time);

    // 相机呼吸
    camera.position.x = CAMERA.position[0] + Math.sin(time * 0.19) * 0.05;
    camera.position.y = CAMERA.position[1] + Math.cos(time * 0.16) * 0.028;
    camera.lookAt(new THREE.Vector3(...CAMERA.target));

    // 外部钩子：陪伴系统在这里把状态推给角色/灯光。
    // 放在渲染之前，保证这一帧画出来的就是最新状态。
    if (frameHook) {
      try { frameHook(dt, time); } catch (e) {
        // 钩子出错不能拖垮渲染循环——画面卡死比功能失灵严重得多
        console.warn('[whale-room] onFrame 出错:', String(e?.message ?? e));
      }
    }

    if (composer) composer.render();
    else renderer.render(scene, camera);
  }

  tick();

  /* --- 页面隐藏时暂停 --- */
  function onVisibility() {
    paused = document.hidden;
    if (!paused) clock.getDelta(); // 丢掉暂停期间累积的时间
  }
  document.addEventListener('visibilitychange', onVisibility);

  /* --- 对外 API --- */
  return {
    pick,
    setHover(id) { hoveredId = id; },

    /**
     * 换一份 layout（用户改了绑定）。
     *
     * 只影响视觉（光圈明暗），不影响坐标——锚点没变，家具还在原地。
     * 交互层有自己的 layout 引用，overlay 会同步换掉。
     */
    setLayout(next) {
      layout = next;
      applyBindingVisuals();
    },

    /**
     * 注册每帧回调（渲染前调用）。
     *
     * 陪伴系统用它把状态推给角色和灯光。用 setter 而不是构造参数，
     * 是因为 companion 依赖 world 本身（要走位、要改灯），不能先于它创建。
     */
    setFrameHook(fn) {
      frameHook = typeof fn === 'function' ? fn : null;
    },

    /**
     * 按时间调灯光。
     *
     * **不改背景视频**——视频是画好的，改不了色。
     * 改的是叠加在它上面的光效层，所以效果是「整个房间偏暖」，
     * 而不是「视频里的墙变黄了」。
     *
     * @param opts.tint      色温（十六进制）
     * @param opts.intensity 强度倍率（0~1）
     * @param opts.immediate 跳过过渡（初始化时用）
     */
    setLights({ tint, intensity = 1, immediate = false } = {}) {
      const targetIntensity = AMBIENT_BASE * intensity;
      const targetColor = new THREE.Color(tint ?? 0xdfeaf4);

      if (immediate) {
        ambient.color.copy(targetColor);
        ambient.intensity = targetIntensity;
        if (bloom) bloom.strength = 0.3 * intensity;
        return;
      }

      // 300ms 过渡。硬切会让人以为是掉帧。
      targetLight = {
        // 起点取「这一刻的实际值」，不是上一次的目标 ——
        // 连续调两次 setLights 时才能从当前位置平滑接上
        from: {
          color: ambient.color.clone(),
          intensity: ambient.intensity,
          bloom: bloom ? bloom.strength : 0,
        },
        color: targetColor,
        intensity: targetIntensity,
        bloom: 0.3 * intensity,
        t: 0,
      };
    },

    walkTo(point) {
      const from = { x: character.group.position.x, z: character.group.position.z };
      const dist = Math.hypot(point.x - from.x, point.z - from.z);
      // 太近就别动了，否则角色会在原地抽搐
      if (dist < 0.2) return false;
      const duration = Math.max(0.4, Math.min(1.6, dist * 0.45));
      walking = {
        from,
        to: { x: point.x, z: point.z },
        t: 0,
        duration,
      };
      // moving 必须在这里就置位。
      // 之前只有 tick 的 walking 分支里才置 true，而那个分支又靠 moving 判断，
      // 形成先有鸡还是先有蛋 —— 结果位移在动、动作永远是 idle。
      moving = true;
      applyPose(facingByDelta(point.x - from.x, point.z - from.z));
      lastWalkMs = duration * 1000;
      return true;
    },

    /**
     * 带转场的移动。
     *
     * 两种方式，按距离自动选：
     *
     *   · 走近（< FADE_DISTANCE）：直接走过去。距离短，走着自然。
     *   · 淡出淡入（≥ FADE_DISTANCE）：原地淡出 → 瞬移到目标 → 淡入。
     *
     * **为什么要有淡入淡出**：走 3 米要 1.4 秒，走 6 米要 2.7 秒。
     * 观众会盯着一个横穿屏幕的角色看两三秒——那不像「她去做事了」，
     * 像「游戏里在跑路」。淡出淡入读起来是「她去了另一个地方」，
     * 更像时间流逝。
     *
     * @param point    目标世界坐标
     * @param opts.fade 强制用淡入淡出（活动表里写 enter: 'fade'）
     * @returns {mode, ms} 用的哪种方式、要多久
     */
    moveTo(point, opts = {}) {
      const from = { x: character.group.position.x, z: character.group.position.z };
      const dist = Math.hypot(point.x - from.x, point.z - from.z);

      // 太近就不动 —— 和 walkTo 保持一致
      if (dist < 0.2) return { mode: 'none', ms: 0 };

      const wantFade = opts.fade === true || dist >= FADE_DISTANCE;

      if (!wantFade) {
        const ok = this.walkTo(point);
        return { mode: ok ? 'walk' : 'none', ms: ok ? lastWalkMs : 0 };
      }

      // 淡出 → 瞬移 → 淡入。
      // 用 setTimeout 而不是渲染循环里推状态：这个动作很短，
      // 而且不跑的时候不该占每帧的开销。
      const half = FADE_MS / 2;
      teleporting = { phase: 'out', t: 0, to: { x: point.x, z: point.z }, target: 1 };

      lastWalkMs = FADE_MS;
      return { mode: 'fade', ms: FADE_MS };
    },

    /** 上一次移动耗时（毫秒）。调用方用来等"真的走到了"。 */
    walkDuration: () => lastWalkMs ?? 700,

    /** 屏幕坐标 → 地面世界坐标。交互层算家具前的落点要用。 */
    screenToGround: (px, py) => screenToGround(px, py),

    /** 世界坐标 → 屏幕坐标。调试和校准用。 */
    worldToScreen: (x, y, z) => worldToScreen(x, y, z).screen,

    /**
     * 站到某件家具前面该站哪。
     *
     * **用家具热区的底边（rect.y1）而不是 anchor**：
     *   anchor 是画在墙上的家具中心，投影到屏幕上往往在地平线以上，
     *   反解不出地面点（实测书架 anchor.y=0.5 → 475px，而地平线在 580px）。
     *   底边才是"家具和地面接触的位置"。
     *
     * **再往画面中心挪**：右侧家具的落点会正好落在功能面板下面，
     * 用户点完只看到面板、看不到人。这里把落点限制在面板左侧的安全区内。
     */
    stationApproachPoint(id) {
      const station = anchors.find((s) => s.id === id)
      if (!station) return null

      // ① 锚点写死的站位点优先。新房间图 8 个分区铺满画面，
      //    上半部分区的 rect 底边在地平线以上，反解不出地面——
      //    所以每个分区都在 anchors.js 里写了一个 stand 世界坐标。
      if (station.stand && Number.isFinite(station.stand.x) && Number.isFinite(station.stand.z)) {
        return clampToPanel({ x: station.stand.x, z: station.stand.z })
      }

      // ② 兼容旧写法：approach 直接写成坐标点
      if (station.approach && typeof station.approach === 'object') {
        return clampToPanel({ x: station.approach.x, z: station.approach.z })
      }

      // ③ 兜底：从 rect 底边反解（只对贴近地平线的家具有效）
      const W = canvas.clientWidth || window.innerWidth
      const H = canvas.clientHeight || window.innerHeight

      const groundNy = Math.min(0.95, station.rect.y1 + 0.08)
      const z = solveGroundZ(groundNy * H)

      const centerPx = ((station.rect.x0 + station.rect.x1) / 2) * W
      const px = clampScreenX(centerPx, W)

      return { x: screenXToWorldX(px, z), z: z + APPROACH_FORWARD }
    },

    greet() {
      if (moving) return false;
      character.play?.('greet', 'front');
      return true;
    },

    /**
     * 按状态切换动作。
     *
     * 只改 `baseAction`，不直接调 play —— 走路期间要一直播 walk，
     * 但用户点「说话」的意图不能被丢掉。等走完由 applyPose 自动接管。
     */
    setAction(name) {
      if (typeof name !== 'string' || !name) return false;
      baseAction = name;
      if (!moving) return character.play?.(name, 'front') ?? false;
      return true;
    },

    labelPositions() {
      const out = {};
      for (const s of anchors) out[s.id] = imageToScreen(s.anchor.x, s.anchor.y);
      return out;
    },

    projectStation(id) {
      const s = anchors.find((x) => x.id === id);
      return s ? imageToScreen(s.anchor.x, s.anchor.y) : null;
    },

    charPos: () => ({ x: character.group.position.x, z: character.group.position.z }),

    /** 角色当前透明度。转场验证用。 */
    charOpacity: () => character.getOpacity?.() ?? 1,
    /** 是否正在淡出淡入。 */
    isTransitioning: () => teleporting !== null,
    facing: () => character.currentView?.() ?? 'front',
    currentAction: () => character.current?.() ?? null,

    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
      character.dispose?.();
      for (const ring of rings.values()) {
        ring.geometry.dispose();
        ring.material.dispose();
      }
      moteGeo.dispose();
      moteMat.dispose();
      backdrop.geometry.dispose();
      backdrop.material.dispose();
      roomTexture?.dispose?.();
      composer?.dispose?.();
      renderer.dispose();
    },
  };
}