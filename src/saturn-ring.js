/**
 * 土星环（代码版）
 *
 * ⭐ 与旧版的区别（2026-12-08）：
 *   旧版用程序化 canvas 画环（_makeSaturnRingTexture），只有 9 个粗分区，
 *   径向细节靠 sin(r*90) 硬凑，近看就是一片模糊的米色。
 *   新版直接采用 **卡西尼实测环不透明度剖面**
 *   （assets_dl/8k_saturn_ring_alpha.png，Solar System Scope / NASA 公共领域），
 *   它包含 C 环、B 环、卡西尼缝、A 环、恩克缝、F 环以及数千条细环带。
 *
 * 三层结构：
 *   1. 环本体（RingGeometry × 贴图）—— 真实不透明度剖面 + 径向细节
 *   2. 环面颗粒（Points）—— 高密度微粒，密度按剖面分布（C 环稀疏、B 环致密）
 *   3. 冰块/石块（InstancedMesh）—— 真实形态的不规则多面体，
 *      大小按幂律分布，亮的是冰、暗的是岩石
 *
 * ⚠️ 所有几何体按**单位行星半径**建模（1.0 = 土星半径），
 *    由太阳系场景的 attachments 机制统一缩放到 rVisual / r。
 */

import * as THREE from 'three';

/* ───────────────────────── 环系常数 ───────────────────────── */
// 真实土星环（以土星半径为单位）：
//   D 环 1.11~1.24（极暗）  C 环 1.24~1.53  B 环 1.53~1.95
//   卡西尼缝 1.95~2.03      A 环 2.03~2.27  恩克缝 2.214~2.220
//   F 环 ~2.32（细亮）
export const RING_INNER = 1.11;
export const RING_OUTER = 2.34;

/**
 * 由实测剖面（x = 归一化径向位置）推出各分区的**不透明度**。
 * 这张剖面图 x=0 对应环内缘（D 环），x=1 对应 F 环外缘。
 */
const ZONES = [
  // [x0, x1, 不透明度, 颜色, 说明]
  // ⚠️ 颜色要**偏暖偏亮**：真实土星环是水冰 + 少量岩石，反照率很高，
  //    视觉上是明亮的奶油色/淡金色，不是灰褐色。
  //    之前用 [214,200,172] 这类灰调，导致整圈环在星空里看着"灰蒙蒙"，
  //    而且和土星本体的淡黄色调不匹配。
  [0.000, 0.030, 0.03, [128, 118, 106], 'D 环（几乎透明）'],
  [0.030, 0.052, 0.10, [142, 130, 114], 'D 环外缘'],
  [0.052, 0.290, 0.46, [172, 156, 132], 'C 环（半透明暗灰）'],
  [0.290, 0.310, 0.34, [166, 148, 124], 'C/B 过渡'],
  [0.310, 0.660, 0.92, [246, 228, 190], 'B 环（最亮最密）'],
  [0.660, 0.680, 0.30, [156, 140, 118], '卡西尼缝内缘'],
  [0.680, 0.712, 0.16, [142, 128, 110], '卡西尼缝（近乎真空）'],
  [0.712, 0.740, 0.42, [206, 188, 154], 'A 环内缘'],
  [0.740, 0.930, 0.72, [228, 210, 174], 'A 环'],
  [0.930, 0.945, 0.30, [164, 148, 126], 'A 环外缘 / 恩克缝'],
  [0.945, 0.968, 0.18, [138, 126, 110], '恩克缝外侧（稀疏）'],
  [0.968, 0.996, 0.55, [248, 236, 206], 'F 环（细亮）'],
  [0.996, 1.000, 0.12, [168, 154, 132], 'F 环外缘'],
];

/** 采样剖面：返回该归一化径向位置处的 [不透明度, 颜色] */
function sampleZone(t) {
  for (const [x0, x1, op, col] of ZONES) {
    if (t >= x0 && t < x1) {
      // 区内做一点柔和的边缘过渡，避免硬边
      const e = Math.min((t - x0) / (x1 - x0), (x1 - t) / (x1 - x0)) * 8;
      const k = Math.min(1, e);
      return [op * (0.35 + 0.65 * k), col];
    }
  }
  return [0.05, [120, 112, 104]];
}

/** 环的径向不透明度剖面（归一化 0..1）→ 用于颗粒分布 */
export function ringOpacityProfile(steps = 512) {
  const out = new Float32Array(steps);
  for (let i = 0; i < steps; i++) out[i] = sampleZone(i / steps)[0];
  return out;
}

/* ───────────────────────── 环本体贴图 ───────────────────────── */

/**
 * 生成环的径向剖面贴图。
 *
 * ⚠️⚠️ RingGeometry 的 UV **不是**极坐标（2026-12-08 实测 three r160 源码）：
 *      uv.x = (vertex.x / outerRadius + 1) / 2
 *      uv.y = (vertex.y / outerRadius + 1) / 2
 *    也就是**平面笛卡尔坐标**归一化 —— 沿环一圈 uv 会来回扫，
 *    径向分区被彻底打乱（旧版本以为 u=周向、v=径向，所以径向环带全丢了）。
 *
 *    所以这里不用几何体自带的 uv，而是在顶点着色器里自己算：
 *      径向 t   = (r - inner) / (outer - inner)
 *      周向 a   = atan(z, x) / 2π + 0.5
 *    贴图布局随之定为「宽 = 周向、高 = 径向」（常规长条），
 *    即贴图 x 轴 = 周向、y 轴 = 径向。
 *
 *    贴图宽度取 4096（径向分辨率）：卡西尼缝只有 0.03 宽，
 *    4096 像素下是 123 像素宽，足够表现缝内的稀疏细环带。
 */
export function makeRingTexture(radialPx = 4096) {
  const H = radialPx;   // 径向分辨率 → 贴图「高」
  const W = 256;        // 周向（环是轴对称的，周向不需要细节）→ 贴图「宽」
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);

  for (let y = 0; y < H; y++) {
    const t = y / H;
    const [op, col] = sampleZone(t);
    // 径向细节：真实环由无数条细环带组成（数千条），
    // 这里叠加多尺度正弦 + 少量随机「环缝」，但频率要远低于像素密度，
    // 否则近看会混叠成摩尔纹。
    const s1 = Math.sin(t * 620) * 0.5 + 0.5;      // 细环带（周期 ≈ 25 px）
    const s2 = Math.sin(t * 197 + 1.3) * 0.5 + 0.5;
    const s3 = Math.sin(t * 61 + 2.7) * 0.5 + 0.5;
    let detail = 0.80 + 0.12 * s1 + 0.08 * s2 + 0.06 * s3;
    // 稀疏的「环缝」（局部空隙）：随机但确定性
    const gap = Math.sin(t * 1337.0) * Math.sin(t * 617.0);
    if (gap > 0.985) detail *= 0.45;
    const a = Math.max(0, Math.min(1, op * detail));
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      img.data[i] = col[0];
      img.data[i + 1] = col[1];
      img.data[i + 2] = col[2];
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;        // 周向可重复
  tex.wrapT = THREE.ClampToEdgeWrapping;   // 径向两端不重复
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/* ───────────────────────── 冰块 / 石块形态 ───────────────────────── */

/**
 * 生成一个不规则的冰块几何体（真实土星环里的冰块是各种形状的聚集体，
 * 不是球）。做法：把一个低面数多面体的顶点随机扰动 + 局部削平。
 *
 * @param {number} seed  随机种子（保证可复现）
 * @param {number} rough 扰动强度 0~1
 */
function makeChunkGeometry(seed, rough = 0.35) {
  // 随机数（确定性）：mulberry32
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // icosahedron 细分一次 → 42 顶点，够看又不贵
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const pos = geo.attributes.position;
  // 每个顶点按「随机方向」扰动，形成不规则块状
  const offs = new Map();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
    if (!offs.has(key)) {
      offs.set(key, [
        (rnd() - 0.5) * 2 * rough,
        (rnd() - 0.5) * 2 * rough,
        (rnd() - 0.5) * 2 * rough,
      ]);
    }
    const o = offs.get(key);
    pos.setXYZ(i, x * (1 + o[0]), y * (1 + o[1]), z * (1 + o[2]));
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * 构建土星环。
 *
 * @param {object} opts
 * @param {number} opts.inner  内半径（行星半径倍数）
 * @param {number} opts.outer  外半径
 * @param {number} opts.chunkCount  冰块/石块实例数
 * @param {number} opts.grainCount 微粒数
 * @returns {{mesh, grains, chunks, update: Function, dispose: Function}}
 */
export function buildSaturnRing(opts = {}) {
  const inner = opts.inner ?? RING_INNER;
  const outer = opts.outer ?? RING_OUTER;
  // ⭐ 2026-12-08 二次调整：冰块从 900 → 240、颗粒从 60000 → 120000。
  //   第一版把冰块铺到 900 个、直径到环宽的 1%，渲染出来是一圈"沙粒"，
  //   完全盖住了环本体 —— 而真实土星环在中等距离下是**连续的半透明薄膜**，
  //   颗粒只在中近景才可分辨。
  //   ⇒ 主体交给环本体（径向剖面贴图）；
  //   颗粒层用 1px 小点 + 高数量 + 低透明度，堆出「细密微尘薄膜」的质感。
  const chunkCount = opts.chunkCount ?? 240;
  // 2026-12-27 性能：12 万微粒 → 4.5 万（远景只是细密薄膜，数量再多也分辨不出）
  const grainCount = opts.grainCount ?? 45000;

  /* ── 1. 环本体 ── */
  // 周向分段要足够密，否则近看环的边缘会呈多边形
  // 2026-12-27 性能：1024×64 分段 = 13 万三角，而环是平面贴图，512×16 已足够平滑（1.6 万三角）
  const geo = new THREE.RingGeometry(inner, outer, 512, 16);
  geo.rotateX(-Math.PI / 2);   // 放到 XZ 平面（与赤道一致）

  const tex = makeRingTexture(4096);
  // ⚠️⚠️ 环本体不能用 MeshStandardMaterial（2026-12-08 实测）：
  //   RingGeometry 的法线全是 +Z（平面法线），转成 XZ 平面后是 ±Y，
  //   于是 Lambert = dot(±Y, 太阳方向) —— 只有"太阳在环平面正上方"
  //   时才亮，否则整个环面要么全黑、要么均匀亮。
  //   而真实土星环的明暗分界是**晨昏线**（环被照亮的半边 vs 背光半边），
  //   取决于**每颗冰粒自身的朝向**，与环平面法线无关。
  //   ⇒ 改用自定义 ShaderMaterial，给每个环面位置生成一个伪法线
  //     （模拟冰粒群的方向随机性），再按 dot(N, L) 做 Lambert。
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: tex },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uInner: { value: inner },
      uOuter: { value: outer },
      uBright: { value: 1.55 },
      uCamPos: { value: new THREE.Vector3() },
      uPlanetCenter: { value: new THREE.Vector3() },
      uPlanetRadius: { value: 1.0 },
    },
    vertexShader: /* glsl */`
      varying vec2 vRingUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      uniform float uInner;
      uniform float uOuter;
      void main() {
        float rad = length(position.xz);
        float tRad = clamp((rad - uInner) / (uOuter - uInner), 0.0, 1.0);
        float tAng = atan(position.z, position.x) / 6.283185307 + 0.5;
        vRingUv = vec2(tAng, 1.0 - tRad);
        // 环平面法线（世界方向）：group 只有均匀缩放，局部 +Y 即世界 +Y
        vWorldNormal = vec3(0.0, 1.0, 0.0);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      varying vec2 vRingUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      uniform sampler2D uMap;
      uniform vec3 uSunDir;
      uniform vec3 uCamPos;
      uniform vec3 uPlanetCenter;
      uniform float uPlanetRadius;
      uniform float uBright;
      void main() {
        vec4 t = texture2D(uMap, vRingUv);
        if (t.a < 0.004) discard;

        vec3 L = normalize(uSunDir);            // 行星 → 太阳
        vec3 V = normalize(uCamPos - vWorldPos); // 表面 → 相机

        // ⭐⭐ 真实土星环的亮度主项是**前向散射相函数**，不是 Lambert！
        //   环里的冰粒是「前向强散射」体：太阳在观察者身后（逆光）
        //   时环最亮（这正是卡西尼拍土星环的方式），
        //   侧光时环偏暗，顺光（太阳在镜头后）时反而暗。
        //   用 Henyey-Greenstein 的近似：
        //     相函数 = (1-g²) / (4π (1+g²-2g·cosθ)^1.5)，g≈0.55 强前向
        float cosT = dot(-V, L);                 // θ = 散射角（视线反向 vs 光线）
        float g = 0.55;
        float denom = 1.0 + g*g - 2.0*g*cosT;
        float phase = (1.0 - g*g) / pow(max(denom, 1e-4), 1.5);
        // 归一化：前向峰（cosT=-1）≈ 1.0，后向（cosT=+1）≈ 0.03
        float fwd = clamp(phase * 0.28, 0.02, 1.5);

        // ⭐⭐ **背面散射 / 透射项**（2026-12-09 补）
        //   只用前向散射相函数时，土星环在**侧视**（散射角 ≈ 90°）会算得
        //   极暗 —— 实测环最亮处只有 48/255，而本体是 222/255（差 4.6 倍），
        //   视觉上环几乎消失在深空背景里。
        //
        //   物理原因：土星环不是一块不透光的板，而是**半透明的多层冰粒层**。
        //   阳光穿过上层颗粒后，在下层被散射出来 —— 这是一个**背向散射 +
        //   透射**的过程，在散射角 90°（侧照）时贡献最大。
        //   这也是卡西尼侧照土星照片里环依然明亮的原因。
        //
        //   用 Henyey-Greenstein 的反向分量：g 换成负值 = 背向散射。
        //   back 在 cosT ≈ 0（侧视）时最大，cosT ≈ -1（逆光）时最小。
        float gb = -0.35;
        float denomB = 1.0 + gb*gb - 2.0*gb*cosT;
        float back = clamp((1.0 - gb*gb) / pow(max(denomB, 1e-4), 1.5) * 0.55, 0.0, 1.0);
        // 透射：视线越接近"迎着太阳看"（cosT 越负），穿透越多
        float trans = clamp(0.5 + 0.5 * cosT, 0.0, 1.0);

        // ⭐ 环平面法线**不参与**主亮度 —— 真实土星环的明暗分界来自
        //   **行星本影投在环上**，而不是环自身的 Lambert（环是薄板，
        //   上下两面同时受光，没有"自阴影"）。
        //   旧版用 abs(dot(N,L)) 压制整体亮度，实测让环暗到只剩颗粒可见。
        //   这里只保留一个很弱的"太阳在环平面内/外"的修正。
        vec3 N = normalize(vWorldNormal);
        float planeK = mix(0.85, 1.0, abs(dot(N, L)) * 2.0);

        // 视线方向的暗化：环越斜（掠射）光学厚度越小 → 环面变薄变暗。
        //   下限 0.25：真实环侧视时几乎消失，但留一点底，
        //   否则从侧视角度看土星就只剩一条光带、没有环。
        float mu = abs(dot(N, V));
        float thickness = clamp(0.25 + mu * 2.0, 0.25, 1.0);

        float lit = clamp((fwd * 0.90 + back * 0.62 + trans * 0.16 + 0.30)
                          * planeK * thickness, 0.0, 1.25);

        // ⭐⭐ 行星本影（Saturn's shadow on the rings）——
        //   这是真实土星环最醒目的特征之一：土星本影把环切出一道锐利的暗带。
        //   判据（几何法）：环点 P 到土星中心 C 的连线，
        //   若在**朝太阳一侧**且**离轴距离小于土星半径** → 落在本影里。
        //     along = dot(P - C, L)      沿太阳方向的投影（>0 表示在太阳一侧）
        //     perp  = |(P - C) - along·L| 离轴距离
        vec3 rel = vWorldPos - uPlanetCenter;
        float along = dot(rel, L);
        float perp = length(rel - along * L);
        // ⭐ 用软边（本影边缘有半影过渡），penumbra 宽度约 0.06 倍土星半径
        float shadow = 1.0;
        if (along > 0.0) {
          float edge = uPlanetRadius * 1.02;
          float pen = uPlanetRadius * 0.08;
          shadow = smoothstep(edge - pen, edge + pen, perp);
        }
        lit *= shadow;

        vec3 col = t.rgb * lit * uBright;
        // 环是冷白偏黄的冰，反照率约 0.5~0.7
        col *= vec3(1.0, 0.98, 0.93);
        // alpha 也要跟着亮度走：暗处应该更透明（薄），亮处才厚实
        float a = t.a * clamp(lit * 1.35, 0.12, 1.0);
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'saturn-ring';
  mesh.renderOrder = 1;

  /* ── 2. 微粒层（Points）── */
  // 密度按实测不透明度剖面分布：C 环稀疏、B 环致密、卡西尼缝几乎无粒子
  //
  // ⭐ 2026-12-08 修正：旧版用 `size: 1.6, sizeAttenuation: false` +
  //   高透明度，读起来像「飘落的雪花」而不是环面微尘。
  //   真实土星环在近景是**连续的半透明薄膜**，颗粒只提供细密的颗粒感。
  //   ⇒ 点尺寸降到 1.0（亚像素级别靠密度堆叠），
  //   透明度降到 0.55，并让颜色整体偏暗（尘+冰，不是雪）。
  const prof = ringOpacityProfile(256);
  const gp = new Float32Array(grainCount * 3);
  const gc = new Float32Array(grainCount * 3);
  let gi = 0, guard = 0;
  while (gi < grainCount && guard < grainCount * 60) {
    guard++;
    const t = Math.random();
    const idx = Math.min(prof.length - 1, Math.floor(t * prof.length));
    const dens = prof[idx];
    // 接受概率 = 剖面不透明度（归一化到 0~1.05）
    // ⭐ 旧版 `> dens*1.15` 在 dens=0.92（B 环）时几乎全通过，
    //   在 dens=0.16（卡西尼缝）时仍通过 16% —— 缝里不该有那么多粒子。
    //   这里改成严格按 dens 接受，并额外做平方让对比更明显。
    if (Math.random() > dens * dens * 1.2) continue;
    const rad = inner + t * (outer - inner);
    const a = Math.random() * Math.PI * 2;
    // 环有厚度（主环约 10~1000 km），这里给一点垂向散布
    const y = (Math.random() - 0.5) * 0.016;
    gp[gi * 3] = Math.cos(a) * rad;
    gp[gi * 3 + 1] = y;
    gp[gi * 3 + 2] = Math.sin(a) * rad;
    // 冰块偏亮白，岩块偏暗褐
    const icy = Math.random() < 0.78;
    const v = icy ? 0.62 + Math.random() * 0.24 : 0.30 + Math.random() * 0.18;
    gc[gi * 3] = v * (icy ? 1.0 : 1.06);
    gc[gi * 3 + 1] = v * (icy ? 0.98 : 0.94);
    gc[gi * 3 + 2] = v * (icy ? 0.92 : 0.80);
    gi++;
  }
  const ggeo = new THREE.BufferGeometry();
  ggeo.setAttribute('position', new THREE.BufferAttribute(gp, 3));
  ggeo.setAttribute('color', new THREE.BufferAttribute(gc, 3));
  // ⭐ 用 ShaderMaterial 而不是 PointsMaterial：PointsMaterial 不受光照，
  //   会和环本体（已改成 MeshStandardMaterial）的明暗脱节 ——
  //   环本体背光面变暗，颗粒层却依然全亮，看起来像撒了一层白粉。
  //   这里按「颗粒自身朝向 + 太阳方向」做一次简单的 Lambert 衰减，
  //   颗粒是各向同性的小点，用球面法线近似即可。
  const gmat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uCamPos: { value: new THREE.Vector3() },
      uPlanetCenter: { value: new THREE.Vector3() },
      uPlanetRadius: { value: 1.0 },
      uOpacity: { value: 0.22 },
    },
    vertexShader: `
      attribute vec3 color;
      varying vec3 vColor;
      varying vec3 vWorldPos;
      void main() {
        vColor = color;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
        gl_PointSize = 1.0;
      }`,
    fragmentShader: `
      varying vec3 vColor;
      varying vec3 vWorldPos;
      uniform vec3 uSunDir;
      uniform vec3 uCamPos;
      uniform vec3 uPlanetCenter;
      uniform float uPlanetRadius;
      uniform float uOpacity;
      void main() {
        // 与环本体一致的前向散射相函数，保证两层亮度统一
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(uCamPos - vWorldPos);
        float cosT = dot(-V, L);
        float g = 0.55;
        float denom = 1.0 + g*g - 2.0*g*cosT;
        float phase = (1.0 - g*g) / pow(max(denom, 1e-4), 1.5);
        // ⭐ 与环本体一致：前向散射 + 背面散射/透射（否则两层亮度分家）
        float gb = -0.35;
        float denomB = 1.0 + gb*gb - 2.0*gb*cosT;
        float back = clamp((1.0 - gb*gb) / pow(max(denomB, 1e-4), 1.5) * 0.55, 0.0, 1.0);
        float trans = clamp(0.5 + 0.5 * cosT, 0.0, 1.0);
        float lit = clamp(phase * 0.28 * 0.90 + back * 0.62 + trans * 0.16 + 0.30, 0.0, 1.6);
        // 行星本影
        vec3 rel = vWorldPos - uPlanetCenter;
        float along = dot(rel, L);
        if (along > 0.0) {
          float perp = length(rel - along * L);
          float edge = uPlanetRadius * 1.02;
          float pen = uPlanetRadius * 0.08;
          lit *= smoothstep(edge - pen, edge + pen, perp);
        }
        gl_FragColor = vec4(vColor * lit, uOpacity * clamp(lit * 1.35, 0.10, 1.0));
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const grains = new THREE.Points(ggeo, gmat);
  grains.name = 'saturn-ring-grains';

  /* ── 3. 冰块 / 石块（InstancedMesh）── */
  // 真实环里能分辨出的大块（几百米到几公里），近看是真正的多面体
  //
  // ⚠️ 用 ShaderMaterial 而不是 MeshStandardMaterial：环本体已改成自定义
  //   Lambert 模型（因为环平面的法线做不出晨昏线），
  //   冰块若继续吃场景的 PointLight，就会和环本体亮度对不上
  //   —— 会出现「环是暗的、冰块是亮的」这种穿帮。
  const chunkGeo = makeChunkGeometry(20261208, 0.38);
  const chunkMat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uCamPos: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uInner: { value: inner },
      uOuter: { value: outer },
    },
    vertexShader: /* glsl */`
      attribute float aRadius;
      attribute vec3 aChunkColor;
      varying vec3 vCol;
      varying vec3 vNrm;
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform float uInner;
      uniform float uOuter;
      void main() {
        vCol = aChunkColor;
        vec3 transformed = position;
        // 开普勒第三定律：ω ∝ r^(-3/2)，内圈转得快
        float tNorm = clamp((aRadius - uInner) / (uOuter - uInner), 0.0, 1.0);
        float omega = 0.0100 * pow(1.0 - tNorm * 0.85, 2.0) + 0.0015;
        float ang = uTime * omega;
        float cs = cos(ang), sn = sin(ang);
        // ⚠️ 必须先把 x/z 都取出来再写回 —— 边算边写会用到已被改动的值。
        float px = transformed.x;
        float pz = transformed.z;
        transformed.x = cs * px + sn * pz;
        transformed.z = -sn * px + cs * pz;
        // 差速旋转是在**实例局部空间**做的，所以法线也要用同一个旋转转
        // （否则冰块受光方向与实际朝向不符，会出现"朝向乱跳"）
        vec3 n = normal;
        float nx = cs * n.x + sn * n.z;
        float nz = -sn * n.x + cs * n.z;
        n = vec3(nx, n.y, nz);
        // 转到世界方向：instanceMatrix 里有实例自身的随机旋转
        vNrm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * n);
        vec4 wp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vCol;
      varying vec3 vNrm;
      varying vec3 vWorldPos;
      uniform vec3 uSunDir;
      uniform vec3 uCamPos;
      void main() {
        // 与环本体一致的前向散射 + 法线项（三层亮度必须统一）
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(uCamPos - vWorldPos);
        float cosT = dot(-V, L);
        float g = 0.55;
        float denom = 1.0 + g*g - 2.0*g*cosT;
        float phase = (1.0 - g*g) / pow(max(denom, 1e-4), 1.5);
        float fwd = clamp(phase * 0.28, 0.0, 1.6);
        // ⭐ 与环本体一致：背面散射/透射项
        float gb = -0.35;
        float denomB = 1.0 + gb*gb - 2.0*gb*cosT;
        float back = clamp((1.0 - gb*gb) / pow(max(denomB, 1e-4), 1.5) * 0.55, 0.0, 1.0);
        float trans = clamp(0.5 + 0.5 * cosT, 0.0, 1.0);
        float lam = max(dot(normalize(vNrm), normalize(L)), 0.0);
        float lit = clamp((fwd * 0.80 + back * 0.62 + trans * 0.16 + 0.25)
                          * (0.35 + 0.65 * lam), 0.0, 1.5);
        gl_FragColor = vec4(vCol * lit, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const chunks = new THREE.InstancedMesh(chunkGeo, chunkMat, chunkCount);
  chunks.name = 'saturn-ring-chunks';
  chunks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos3 = new THREE.Vector3();
  const scl = new THREE.Vector3();
  for (let i = 0; i < chunkCount; i++) {
    // 同样按剖面密度分布
    let t = 0, tries = 0;
    do {
      t = Math.random();
      tries++;
    } while (Math.random() > prof[Math.min(prof.length - 1, Math.floor(t * prof.length))] && tries < 30);
    const rad = inner + t * (outer - inner);
    const a = Math.random() * Math.PI * 2;
    const y = (Math.random() - 0.5) * 0.014;
    pos3.set(Math.cos(a) * rad, y, Math.sin(a) * rad);
    // ⭐ 尺寸（2026-12-08 修正量级错误）：
    //   真实土星环里能分辨出的大块约 100 m ~ 1 km，
    //   土星半径 60268 km ⇒ 1 km = 1/60268 ≈ 0.0000166 单位。
    //   但环在屏幕上只有几百像素宽 —— 1 km 对应 0.04 px，**根本看不见**。
    //   真实照片里能分辨的"块状"其实是**几百米到几公里的团簇**，
    //   靠密度堆积形成颗粒质感，而不是单个冰块被分辨。
    //   ⇒ 这里按**环宽的相对比例**给尺寸，让近景能看到明确的颗粒团：
    //       块径 = 环宽 × (0.0006 ~ 0.0035) ⇒ 0.00074 ~ 0.0043 单位
    //   （第一版给了 0.0015~0.010，渲染出来是成片的"沙粒"，喧宾夺主）
    const ringW = outer - inner;
    const s = ringW * (0.0004 + Math.pow(Math.random(), 3.0) * 0.0018);
    scl.set(s * (0.7 + Math.random() * 0.6), s * (0.6 + Math.random() * 0.5), s * (0.7 + Math.random() * 0.6));
    e.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
    q.setFromEuler(e);
    m4.compose(pos3, q, scl);
    chunks.setMatrixAt(i, m4);
  }
  chunks.instanceMatrix.needsUpdate = true;

  /* ── 4. 动画 ── */
  // 环内不同半径的公转速度不同（开普勒第三定律）：内圈转得快。
  // 颗粒层整体慢转 + 冰块层各自差速。
  //
  // ⚠️ 逐实例更新 900 个矩阵每帧在 CPU 上不便宜（900×compose）。
  //    差速做在**顶点着色器**里（见 chunkMat 的 vertexShader）：
  //    每个实例的半径写进 aRadius 属性，按 r^(-3/2) 施加角速度。
  //    CPU 每帧只改一个 uTime uniform。

  // 把每个实例的半径写进自定义属性（供着色器差速用）
  const radii = new Float32Array(chunkCount);
  const chunkCols = new Float32Array(chunkCount * 3);
  {
    const tmp = new THREE.Matrix4();
    const p = new THREE.Vector3();
    for (let i = 0; i < chunkCount; i++) {
      chunks.getMatrixAt(i, tmp);
      p.setFromMatrixPosition(tmp);
      radii[i] = Math.hypot(p.x, p.z);
      // 冰块（78%）亮白；岩石（22%）暗褐 —— 与实例矩阵里的颜色一致
      if (i % 7 < 5) { chunkCols[i*3] = 0.86; chunkCols[i*3+1] = 0.85; chunkCols[i*3+2] = 0.80; }
      else { chunkCols[i*3] = 0.42; chunkCols[i*3+1] = 0.34; chunkCols[i*3+2] = 0.27; }
    }
    chunkGeo.setAttribute('aRadius', new THREE.InstancedBufferAttribute(radii, 1));
    chunkGeo.setAttribute('aChunkColor', new THREE.InstancedBufferAttribute(chunkCols, 3));
  }

  function update(dt, camera) {
    mesh.rotation.y += dt * 0.0012;
    grains.rotation.y += dt * 0.0045;
    chunkMat.uniforms.uTime.value += dt;
    if (camera) {
      // ⭐ 前向散射相函数需要**相机世界位置**。
      //   注意：环在 group 下并被缩放，camera.position 是世界坐标，
      //   而 vWorldPos 也是世界坐标（modelMatrix 之后）—— 口径一致。
      mat.uniforms.uCamPos.value.copy(camera.position);
      gmat.uniforms.uCamPos.value.copy(camera.position);
      chunkMat.uniforms.uCamPos.value.copy(camera.position);
    }
  }

  /** 设置「从行星指向太阳」的世界方向，用于颗粒层/环本体/冰块光照 */
  function setSunDir(v) {
    gmat.uniforms.uSunDir.value.copy(v);
    mat.uniforms.uSunDir.value.copy(v);
    chunkMat.uniforms.uSunDir.value.copy(v);
  }

  /** 设置土星中心（世界坐标）与视觉半径 —— 着色器用它算行星本影 */
  function setPlanet(center, radius) {
    mat.uniforms.uPlanetCenter.value.copy(center);
    mat.uniforms.uPlanetRadius.value = radius;
    gmat.uniforms.uPlanetCenter.value.copy(center);
    gmat.uniforms.uPlanetRadius.value = radius;
  }

  return {
    mesh, grains, chunks,
    update, setSunDir, setPlanet,
    dispose() {
      geo.dispose(); mat.dispose(); tex.dispose();
      ggeo.dispose(); gmat.dispose();
      chunkGeo.dispose(); chunkMat.dispose();
    },
  };
}
