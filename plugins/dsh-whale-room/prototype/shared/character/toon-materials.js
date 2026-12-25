/**
 * 角色卡通材质：把 GLB 自带的 PBR 材质换成 MeshToonMaterial（5 级柔和渐变），
 * 并按几何形态表情模型的约定处理眼皮 / 旧眉补片 / 闭眼睫毛叠加层。
 * 来源：viewer/geo_face.html buildToonSwap（v108 已验收的连续下拉眼皮 + 静态补片）。
 *
 * 同时兼容：
 * - 主原型 / 晴海小岛：Three.js r170（map 片元使用 vMapUv）
 * - 玻璃海单文件页：Three.js r149 UMD（map 片元使用 vUv）
 * 两者均通过 createToonKit(THREE) 注入，不直接 import three。
 */
export function createToonKit(THREE) {
  /** r151 起 UV varying 从 vUv 改为 vMapUv；按版本选择着色器变量名。 */
  const UV_VAR = parseInt(THREE.REVISION, 10) >= 151 ? 'vMapUv' : 'vUv';

  /** 柔和的 5 级卡通渐变（线性过滤）：两色硬分层在 AI 网格的嘈杂法线上会出现大片灰斑。 */
  function createToonGradient() {
    const levels = new Uint8Array([120, 165, 205, 235, 255]);
    const tex = new THREE.DataTexture(levels, levels.length, 1, THREE.RedFormat);
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * 把模型网格换成卡通材质，并统一设置阴影/裁剪/贴图过滤等渲染属性。
   * 特殊网格（按名称）：
   * - hole_fill_R/L：无光照透明前景补片，盖住原模额头/发际线的旧眉弧线（不参与光照/深度）
   * - eyelid_overlay：无光照贴面 + 片元着色器按进度纵向压缩闭眼贴图（v108 连续下拉眼皮）
   * - eyelid_lower_cover / eyelid_half：无光照透明贴面
   * - mouth_overlay：与脸面共用 toon 光照的闭嘴贴面
   * - eye_L/R：透明队列先画、不写深度，让眼皮贴面盖住前凸眼球
   * @param {THREE.Object3D} model GLTF 场景根
   * @param {{ raycast?: boolean }} [opts] raycast=true 时保留网格自身的射线拾取（玻璃海点击船长）
   * @returns {number} 被替换的网格数量
   */
  function applyToonMaterials(model, { raycast = false } = {}) {
    const gradientMap = createToonGradient();
    let count = 0;
    model.traverse((o) => {
      if (!o.isMesh) return;
      if (/icosphere/i.test(o.name)) {
        o.visible = false;
        return;
      }
      const orig = o.material;
      // 旧眉补片：与脸面共用 toon 光照（补片贴图是脸面 albedo 的同源像素，必须吃同一套光才不偏白）。
      // 透明叠回原位但必须受深度与正面朝向约束：depthTest 开着会被头发/后脑正常遮挡，
      // FrontSide 从背后看时直接剔除补片背面，polygonOffset 只把补片稍微拉向相机避免与脸面 z-fighting。
      if (o.name === 'hole_fill_R' || o.name === 'hole_fill_L') {
        o.material = new THREE.MeshToonMaterial({
          map: orig.map || null,
          color: 0xffffff,
          transparent: true,
          depthTest: true,
          depthWrite: false,
          alphaTest: 0.01,
          side: THREE.FrontSide,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
          gradientMap,
        });
        o.renderOrder = 20;
        o.castShadow = false;
        o.receiveShadow = false;
        o.frustumCulled = false;
        if (!raycast) o.raycast = () => {};
        count++;
        return;
      }
      // 闭眼贴面：与脸面共用 toon 光照，避免无光照贴图在场景光下偏白成"面膜"；
      // 片元着色器把闭眼贴图按进度纵向压缩到移动前缘（顶部固定柔化带不变）。
      if (o.name === 'eyelid_overlay') {
        const mat = new THREE.MeshToonMaterial({
          map: orig.map || null,
          color: 0xffffff,
          transparent: true,
          depthWrite: true,
          alphaTest: 0.01,
          side: orig.side,
          gradientMap,
        });
        mat.userData.uWipe = {
          uLead: { value: 0.94 },
          uTop0: { value: 0.30 },
          uTop1: { value: 0.44 },
          uSrcTop: { value: 0.20 },
          uSrcBot: { value: 0.94 },
          uTint: { value: new THREE.Vector3(1.0, 1.0, 1.0) },
        };
        mat.onBeforeCompile = (shader) => {
          Object.assign(shader.uniforms, mat.userData.uWipe);
          shader.fragmentShader = shader.fragmentShader
            .replace(
              '#include <common>',
              '#include <common>\nuniform float uLead; uniform float uTop0; uniform float uTop1; uniform float uSrcTop; uniform float uSrcBot; uniform vec3 uTint;',
            )
            .replace(
              '#include <map_fragment>',
              `
#ifdef USE_MAP
  {
    float vGeo = ${UV_VAR}.y;
    float wTop = smoothstep(uTop0, uTop1, vGeo);
    float lspan = max(uLead - uSrcTop, 0.001);
    float vSrc = uSrcTop + max(vGeo - uSrcTop, 0.0) * (uSrcBot - uSrcTop) / lspan;
    vec4 sampledDiffuseColor = texture2D(map, vec2(${UV_VAR}.x, clamp(vSrc, 0.0, 1.0)));
    sampledDiffuseColor.rgb *= uTint;
    diffuseColor *= sampledDiffuseColor;
    diffuseColor.a *= wTop * (1.0 - smoothstep(uLead - 0.002, uLead + 0.002, vGeo));
  }
#endif
`,
            );
        };
        mat.customProgramCacheKey = () => 'eyelidWipe_v108';
        o.material = mat;
        o.renderOrder = 10;
        o.castShadow = false;
        o.receiveShadow = false;
        o.frustumCulled = false;
        if (!raycast) o.raycast = () => {};
        count++;
        return;
      }
      if (o.name === 'eyelid_half' || o.name === 'eyelid_lower_cover') {
        o.material = new THREE.MeshToonMaterial({
          map: orig.map || null,
          color: 0xffffff,
          transparent: true,
          depthWrite: true,
          alphaTest: 0.01,
          side: orig.side,
          gradientMap,
        });
        if (o.name === 'eyelid_lower_cover') o.renderOrder = 11;
        o.castShadow = false;
        o.receiveShadow = false;
        o.frustumCulled = false;
        if (!raycast) o.raycast = () => {};
        count++;
        return;
      }
      const useToon = o.name === 'mouth_overlay';
      // 裙子网格在两侧腋下有少量反向绕序的面（正面剔除后会透成“破洞”）；裙摆本身是薄壳，
      // 直接双面渲染即可让这些面重新可见，且不影响背面头发/裙撑的遮挡。
      const doubleSidedShell = o.name === 'skirt';
      const toon = new THREE.MeshToonMaterial({
        map: orig.map || null,
        color: orig.color ? orig.color.clone() : new THREE.Color(0xffffff),
        vertexColors: orig.vertexColors === true,
        side: doubleSidedShell ? THREE.DoubleSide : orig.side,
        gradientMap,
        transparent: useToon ? true : orig.transparent,
        depthWrite: useToon ? true : orig.depthWrite,
        alphaTest: useToon ? 0.01 : orig.alphaTest,
      });
      if (toon.map) toon.map.anisotropy = 4;
      o.material = toon;
      if (o.name === 'eye_L' || o.name === 'eye_R') {
        // 眼球改到透明队列且不写深度，排在 eyelid_overlay 之前绘制：
        // 下落的眼皮贴面即可盖住前凸的眼球上半部，同时仍受不透明头发深度遮挡（不挡刘海）。
        toon.transparent = true;
        toon.depthWrite = false;
        toon.alphaTest = Math.max(toon.alphaTest || 0, 0.01);
        o.renderOrder = 2;
      }
      o.castShadow = true;
      o.receiveShadow = false; // 卡通材质自阴影容易发脏，只投影不接收
      o.frustumCulled = false; // 蒙皮/表情网格的包围球随骨骼变形不可靠
      if (!raycast) o.raycast = () => {}; // 主原型点击拾取交给 hitProxy，避免 16 万三角形 raycast
      count++;
    });
    return count;
  }

  /** V2 用更亮的暗部与更宽的亮部过渡：V2 贴图自带手绘明暗，旧渐变的 120 暗部会让蓝发发闷。 */
  function createV2Gradient() {
    const levels = new Uint8Array([150, 190, 222, 244, 255]);
    const tex = new THREE.DataTexture(levels, levels.length, 1, THREE.RedFormat);
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * V2 眼睑着色（复现 Blender eyes.lid_shader）：按顶点眼睑场把上下睑边界随 Blink 向眼裂线收拢，
   * 覆盖区混入眼睑肤色，边界线附近画睫毛墨线。闭眼时眼睛贴图被「画」成闭合的眼睑。
   * 顶点属性（export_glb.expose_lid_fields 导出）：_lidz 到眼裂线的高度差、_lidtop/_lidbottom 睁眼时
   * 上下睑到眼裂线的距离、_lidmask 作用范围、_lash 睫毛线粗细（均为 Blender 模型单位）。
   * uBlink 每帧从本网格 Blink 形态键权重读取，与动作烘焙/表情叠加结果严格一致。
   * @param {THREE.Mesh} mesh head / eye_L / eye_R
   * @param {THREE.MeshToonMaterial} material
   */
  function installV2Eyelid(mesh, material) {
    const blinkIndex = mesh.morphTargetDictionary?.Blink;
    const uniforms = {
      uBlink: { value: 0 },
      // Blender 端为 (.72,.486,.46) 底色 + 0.49 自发光；卡通光照下改用接近脸部贴图的线性肤色
      uLidSkin: { value: new THREE.Color(0.93, 0.64, 0.55) },
      uLidInk: { value: new THREE.Color(0.048, 0.018, 0.028) },
    };
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
attribute float _lidz; attribute float _lidtop; attribute float _lidbottom; attribute float _lidmask; attribute float _lash;
varying float vLidZ; varying float vLidTop; varying float vLidBottom; varying float vLidMask; varying float vLash;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vLidZ = _lidz; vLidTop = _lidtop; vLidBottom = _lidbottom; vLidMask = _lidmask; vLash = _lash;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uBlink; uniform vec3 uLidSkin; uniform vec3 uLidInk;
varying float vLidZ; varying float vLidTop; varying float vLidBottom; varying float vLidMask; varying float vLash;`,
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
{
  float remaining = 1.0 - uBlink;
  float distanceUp = vLidZ - vLidTop * remaining;
  float distanceDown = -vLidZ - vLidBottom * remaining;
  float edge = clamp(max(distanceUp, distanceDown) * 750.0 + 1.0, 0.0, 1.0);
  float lidFactor = edge * vLidMask * clamp(uBlink * 10.0, 0.0, 1.0);
  float ink = clamp((vLash - abs(distanceUp) + 0.0003) * 850.0, 0.0, 1.0);
  vec3 lidColor = mix(uLidSkin, uLidInk, ink);
  diffuseColor.rgb = mix(diffuseColor.rgb, lidColor, lidFactor);
}`,
        );
    };
    material.customProgramCacheKey = () => 'v2Eyelid_p004';
    mesh.onBeforeRender = () => {
      uniforms.uBlink.value = blinkIndex === undefined ? 0 : mesh.morphTargetInfluences[blinkIndex];
    };
  }

  /**
   * V2 模型材质：全部换卡通材质；保留原贴图、透明与 alphaTest。
   * - 裙子（skirt / skirt_1 多材质子网格）与围裙等薄壳双面渲染
   * - V2 眨眼是几何形态键（head 眼睑 + eye 收拢），不需要旧版透明眼球/眼皮贴面排序
   * @param {THREE.Object3D} model GLTF 场景根
   * @param {{ raycast?: boolean }} [opts]
   * @returns {number} 被替换的网格数量
   */
  function applyV2Materials(model, { raycast = false } = {}) {
    const gradientMap = createV2Gradient();
    let count = 0;
    model.traverse((o) => {
      if (!o.isMesh) return;
      if (/icosphere/i.test(o.name)) {
        o.visible = false;
        return;
      }
      const orig = o.material;
      const thinShell = /^(skirt|belt|chest)/.test(o.name) || orig.side === THREE.DoubleSide;
      const toon = new THREE.MeshToonMaterial({
        name: orig.name,
        map: orig.map || null,
        color: orig.color ? orig.color.clone() : new THREE.Color(0xffffff),
        vertexColors: orig.vertexColors === true,
        side: thinShell ? THREE.DoubleSide : orig.side,
        gradientMap,
        transparent: orig.transparent,
        depthWrite: orig.depthWrite,
        alphaTest: orig.alphaTest,
      });
      if (toon.map) toon.map.anisotropy = 4;
      if (o.geometry.attributes._lidz) installV2Eyelid(o, toon);
      o.userData.sourceMaterial = orig; // 预览页可切回 GLB 原 PBR 材质对比
      o.material = toon;
      o.castShadow = true;
      o.receiveShadow = false;
      o.frustumCulled = false;
      if (!raycast) o.raycast = () => {};
      count++;
    });
    return count;
  }

  return { createToonGradient, applyToonMaterials, applyV2Materials };
}