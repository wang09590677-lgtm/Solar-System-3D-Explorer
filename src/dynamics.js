/**
 * 天体动态效果模块
 *
 * 目标：让静止的天体"活"起来 —— 地球的云在飘、木星的条带在流动、
 * 土星的环在缓缓转动、小行星在明灭闪烁。
 *
 * 实现原则
 * ────────
 * 1. 不新增纹理文件依赖：云、条带、风暴都用**程序化着色器**生成，
 *    避免几十 MB 的贴图和加载等待。
 * 2. 不改动现有渲染管线：所有材质都走 three.js 标准 ShaderMaterial
 *    或在标准材质上做 onBeforeCompile 注入。
 * 3. 每个效果都能单独关闭（通过 this.dynamics 开关），性能可降级。
 */

// ⚠️ 必须走裸模块名 'three'（由 index.html 的 importmap 解析到 vendor/three.module.js），
//    写成 './three.module.js' 会直接 404 —— src/ 目录下没有这个文件，
//    而且会**绕过 importmap 生成第二份 THREE 实例**，让 instanceof 判断全部失效。
import * as THREE from 'three';

/* ─────────────── 共用噪声 ─────────────── */

const NOISE_GLSL = `
  vec3 hash3(vec3 p) {
    p = vec3(dot(p, vec3(127.1, 311.7, 74.7)),
             dot(p, vec3(269.5, 183.3, 246.1)),
             dot(p, vec3(113.5, 271.9, 124.6)));
    return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
  }
  float vnoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(dot(hash3(i + vec3(0,0,0)), f - vec3(0,0,0)),
                       dot(hash3(i + vec3(1,0,0)), f - vec3(1,0,0)), u.x),
                   mix(dot(hash3(i + vec3(0,1,0)), f - vec3(0,1,0)),
                       dot(hash3(i + vec3(1,1,0)), f - vec3(1,1,0)), u.x), u.y),
               mix(mix(dot(hash3(i + vec3(0,0,1)), f - vec3(0,0,1)),
                       dot(hash3(i + vec3(1,0,1)), f - vec3(1,0,1)), u.x),
                   mix(dot(hash3(i + vec3(0,1,1)), f - vec3(0,1,1)),
                       dot(hash3(i + vec3(1,1,1)), f - vec3(1,1,1)), u.x), u.y), u.z);
  }
  float fbm(vec3 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * vnoise(p);
      p *= 2.02;
      a *= 0.5;
    }
    return v;
  }
`;

/**
 * 地球云层：程序化生成的球面云壳。
 *
 * 用两团不同尺度的 fbm 噪声相乘，阈值化出团块状云；
 * 噪声域沿经度方向缓慢平移，模拟中纬度西风带自西向东的流动，
 * 并叠加赤道辐合带（赤道附近云更密）与副热带干燥带。
 *
 * 之所以用程序化而不是贴图：
 *   · 免掉一张 8K 云图（~10MB）的加载与解码
 *   · 噪声可以连续演化，不会像静态贴图那样一眼看出重复
 */
export function makeEarthClouds(radius) {
  const geo = new THREE.SphereGeometry(radius * 1.012, 64, 64);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.78 },
      uColor: { value: new THREE.Color(0xffffff) },
      // 地球自转矩阵（局部→世界）。云层挂在 group 下不跟着自转，
      // 用转置把表面方向转回地球局部坐标，云才能跟着地球转。
      uEarthRot: { value: new THREE.Matrix3() },
    },
    vertexShader: `
      varying vec3 vSurf;
      varying vec3 vWorldN;
      varying vec3 vWorldPos;
      varying vec3 vWorldDir;
      void main() {
        vSurf = normalize(position);
        // ⚠️ 云层挂在 group 下。group 本身带 **Z 轴旋转**（行星轨道倾角），
        //    所以「mesh 局部方向」≠「世界方向」。
        //    vWorldDir 才是真正的世界方向；贴图/噪声坐标必须基于它，
        //    否则整团云会相对大陆整体偏移（高纬和球体边缘最明显）。
        vWorldDir = normalize(mat3(modelMatrix) * vSurf);
        vWorldN = normalize(mat3(modelMatrix) * vSurf);
        vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uColor;
      uniform mat3 uEarthRot;
      varying vec3 vSurf;
      varying vec3 vWorldN;
      varying vec3 vWorldPos;
      varying vec3 vWorldDir;
      ${NOISE_GLSL}
      void main() {
        // 噪声坐标用「地球局部方向」，云才跟着地球自转。
        // ⚠️ vSurf 是 mesh 局部方向；group 带 Z 轴旋转，
        //    必须先换成世界方向 vWorldDir，再转回地球局部坐标。
        vec3 p = normalize(transpose(uEarthRot) * normalize(vWorldDir));
        float lon = atan(p.z, p.x);
        float lat = asin(clamp(p.y, -1.0, 1.0));
        // 中纬西风：南北纬 25°~60° 向东流动
        float westerly = sin(lat * 2.0) * 0.06;
        // 赤道辐合带：赤道附近向西（逆赤道环流）
        float equatorial = exp(-lat * lat * 26.0) * -0.10;
        float drift = uTime * (0.010 + westerly + equatorial);
        // 把漂移换算成球面上的方位角增量
        float ca = cos(drift), sa = sin(drift);
        vec3 q = vec3(p.x * ca - p.z * sa, p.y, p.x * sa + p.z * ca);

        // ── 噪声采样坐标 ────────────────────────────────────────
        //
        // ⚠️ 为什么不能直接用 q * 高频：
        //    q 是**单位球面方向向量**（模长恒为 1），不是笛卡尔坐标。
        //    在单位球面上乘以 8.5 这样的高频，得到的不是"细密的云"，
        //    而是沿球面切向被极度拉长的**拉丝**（在赤道方向尤其明显，
        //    因为球面在赤道处的切向尺度最大）。
        //    实测：截图里的云是几条细长的白色划痕，不像自然云团。
        //
        //    正确做法：把方向向量转成**球面弧长坐标**再采样 ——
        //    即用 (lon, lat) 这样的二维展开坐标，频率才是可控的。
        //    lon ∈ [-π, π]、lat ∈ [-π/2, π/2]，
        //    乘 3.0 意思就是「经度上大约 19 个周期、纬度上 9 个周期」。
        vec2 uv = vec2(lon / 6.2831853, lat / 3.14159265);   // 归一化到 [0,1]×[-0.5,0.5]
        vec2 nuv = uv * vec2(6.0, 3.0) + vec2(uTime * 0.006, 0.0);

        // 两团不同尺度的云（在弧长坐标里采样 → 云团是圆形的，不是拉丝）
        float c1 = fbm(vec3(nuv, uTime * 0.004));
        float c2 = fbm(vec3(nuv * 2.4 + vec2(uTime * 0.008, 0.0), 3.7));
        // ⚠️ 权重不能太偏 c2：c2 的尺度是 c1 的 2.4 倍，
        //    权重一高就只剩大团絮状物，细节全丢。
        float clouds = c1 * 0.80 + c2 * 0.42;

        // ── 纬度调制 ────────────────────────────────────────────
        // 目标：像真实的地球云图 —— 赤道附近成团的对流云、
        //       30° 附近一圈晴空（副热带高压带）、
        //       50~60° 的极锋风暴带、极区较稀。
        //
        // ⚠️ 旧版是 exp(-lat*lat*30.0) * 0.30：
        //    exp(-30·lat²) 在 |lat| ≈ 0.18 rad（约 10°）就衰减到峰值的一半，
        //    等于在地球赤道上画了一条**宽度不到 10° 的亮带**。
        //    用户看到的就是「赤道上方环绕着一圈很奇怪的云」——
        //    其余地方都好好的，唯独赤道一圈突兀地白。
        //
        //    真实 ITCZ 的云是**散片式的对流团簇**，覆盖 ±10° 但稀疏、
        //    不连续，绝不是一条连续的带。这里改成：
        //      · 用更宽的钟形（系数 4.0，半高宽约 30°）
        //      · 幅度降到 0.16（只做轻微加权，不足以单独越过阈值）
        //      · 再乘一个经度方向的高频噪声做"打散"，让它成团而不成带
        //    这样赤道的云来自 c1/c2 本身的团块，纬度项只负责微调密度。
        float itczW = exp(-lat * lat * 4.0) * 0.16;
        // 打散：沿经度取一层不同尺度的噪声，赤道带被切成一段段对流团
        // ⚠️ 同样必须在弧长坐标里采样，否则又变成拉丝。
        float broken = 0.55 + 0.45 * fbm(vec3(nuv * 1.8, 11.3 + uTime * 0.010));
        float itcz = itczW * broken;

        // 副热带晴空带（约 ±28°）：压低云量，形成清晰的两条"蓝色腰带"
        float _dryD = abs(lat) - 0.49;
        float dry = exp(-_dryD * _dryD * 16.0) * -0.16;
        // 极锋风暴带（约 ±52°）：气旋串密集，云量高
        float _stD = abs(lat) - 0.91;
        float storm = exp(-_stD * _stD * 7.0) * 0.20;
        float v = clouds + itcz + storm + dry;
        // ⚠️ 阈值不能太低：0.02 会让整颗星球都被薄云糊住，
        //    远远看去只剩一层"拉丝" —— 云是**块状**的，必须留出大片晴空。
        // ⚠️ 但也不能太高：阈值 0.16~0.42 在去掉强 ITCZ 之后
        //    会让云几乎全部消失（截图里地球几乎是光球）。
        //    现在赤道项只做轻微加权（0.16），云量主要由 c1/c2 自身决定，
        //    所以阈值可以压低一点，让团块重新显形。
        float a = smoothstep(0.06, 0.30, v) * uOpacity;
        if (a < 0.02) discard;
        // 云的受光：面向光源的一侧更亮（简单 Lambert）
        // ⚠️ 必须用**世界空间**的法线与位置：
        //    云层挂在行星 mesh 下会跟着自转旋转，
        //    用局部坐标算受光会让云影永远朝同一个方向。
        vec3 n = vWorldN;
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float lit = 0.30 + 0.70 * clamp(dot(n, viewDir), 0.0, 1.0);
        gl_FragColor = vec4(uColor, a * lit);
      }`,
  });
  // vNormal 在 ShaderMaterial 里不存在（自己写的），去掉上面的引用
  mat.fragmentShader = mat.fragmentShader.replace(
    'vec3 n = normalize(vNormal);',
    'vec3 n = normalize(vSurf);'
  );
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 3;
  return { mesh, mat };
}

/**
 * 木星条带流动材质：在自带贴图之上做纬向差速错位。
 *
 * 真实木星的云带是被急流撕扯的：赤道两侧的喷流以不同速度推进，
 * 交界处形成湍流涡卷（大红斑就是其中一个巨型反气旋）。
 * 做法：取贴图的纬度坐标，按纬度给一个随时间变化的经向位移量，
 * 让各条带以不同速度西移/东移 —— 视觉上就是云带在缓慢流动。
 *
 * @param {THREE.Texture} baseMap 基础色图
 * @returns {{mat: THREE.Material, uTime: {value: number}}}
 */
export function makeBandedFlowMaterial(baseMap) {
  const mat = new THREE.MeshStandardMaterial({
    map: baseMap, roughness: 0.9, metalness: 0.0,
  });
  const uTime = { value: 0 };
  const uOffset = { value: new THREE.Vector2(0, 0) };
  mat.userData.uTime = uTime;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.uniforms.uOffset = uOffset;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec2 vFlowUv;
        varying vec3 vFlowSurf;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        vFlowUv = uv;
        vFlowSurf = normalize(position);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        uniform vec2 uOffset;
        varying vec2 vFlowUv;
        varying vec3 vFlowSurf;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        // 按纬度做差速位移：各云带速度不同，交界处撕出涡卷
        float lat = asin(clamp(vFlowSurf.y, -1.0, 1.0));
        // 纬向风速：赤道急流最强，向两极递减并反向
        float jet = sin(lat * 6.0) * 0.5 + exp(-lat*lat*40.0) * 1.0;
        float shift = uTime * (0.006 * jet + 0.0015);
        vec2 uv2 = vFlowUv + vec2(shift + uOffset.x, uOffset.y);
        diffuseColor *= texture2D(map, uv2);
        // 沿纬线的轻微明暗起伏，强化带状结构
        diffuseColor.rgb *= 1.0 + 0.06 * sin(lat * 26.0);`);
  };
  return { mat, uTime, uOffset };
}

/**
 * 地球夜面灯光：夜半球上浮现橙黄色的城市光。
 *
 * ⚠️ **必须采样真实地球贴图判定陆地**。
 *    旧实现用 `fbm(p * 2.6)` 随机噪声伪造「陆地聚集区」，
 *    阈值一放宽（smoothstep(0.02, 0.30)）几乎所有噪声都通过，
 *    结果整个夜半球被染成橙红色 —— 用户看到的就是
 *    「非洲/南美洲大陆红红的」，其实那是夜灯糊成一片，
 *    而不是城市点灯。
 *
 * 现在改为：采样日面贴图的绿通道（海洋偏暗、陆地偏亮）判断是否陆地，
 * 陆地再乘高频噪声当「城市密集度」，最后按太阳方向遮罩出夜面。
 *
 * @param {number} radius 单位半径倍数
 * @param {THREE.Texture} dayMap 地球日面贴图（用于判定陆地区域）
 * @param {{du?:number, flipV?:boolean}} [uvFix] 把「本层 SphereGeometry 的 uv」
 *        换算到「本体贴图的 uv」。地球本体换成 FBX 模型后两套 uv 不再一致：
 *        FBX 的 u = SphereGeometry 的 u − 0.25、v 上下颠倒（glTF flipY=false），
 *        不修正的话陆地掩码会整体错位 90° 并南北颠倒（城市灯长在海中央）。
 */
export function makeNightLights(radius, dayMap, uvFix) {
  const geo = new THREE.SphereGeometry(radius, 64, 64);
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0, 0, 1) },
    uColor: { value: new THREE.Color(0xffc98a) },
    uDayMap: { value: dayMap || null },
    uHasMap: { value: dayMap ? 1 : 0 },
    uUvDu: { value: (uvFix && uvFix.du) || 0 },
    uUvFlipV: { value: (uvFix && uvFix.flipV) ? 1 : 0 },
    // 夜灯总开关（0 = 完全不画）。
    // ⚠️ ShaderMaterial 的 `material.opacity` **不参与**最终输出 ——
    //    它不是 transparent 的 alpha 乘子（只有内置材质才会在
    //    fragmentShader 里乘 diffuseColor.a）。所以开关必须走 uniform。
    uOpacity: { value: 1.0 },
    // 地球自转矩阵（局部→世界，含均匀缩放）。
    // 夜灯层挂在 group 下不跟着自转旋转，用它的转置把表面方向
    // 转回「地球贴图坐标系」，这样夜灯才会跟着大陆一起转。
    uEarthRot: { value: new THREE.Matrix3() },
  };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms,
    vertexShader: `
      varying vec3 vSurf;
      varying vec3 vWorldDir;
      varying vec2 vUvGeo;
      uniform float uUvDu;
      uniform float uUvFlipV;
      void main() {
        vSurf = normalize(position);
        // ⚠️ 夜灯层挂在 group 下，group 带 **Z 轴旋转**（轨道倾角）。
        //    vSurf 是 mesh 局部方向 ≠ 世界方向，必须经 modelMatrix 转换。
        vWorldDir = normalize(mat3(modelMatrix) * vSurf);
        // ★ 直接用**几何体自带 uv**（Three.js SphereGeometry 的 uv 属性）。
        //   这是与地球本体贴图**像素级一致**的坐标来源：
        //   本体 mesh 也是用它采样同一张贴图的。
        //   夜灯 mesh 的自转与 earth.mesh 同步（见 scene.js），
        //   同一条视线射线上的「本体顶点」与「夜灯顶点」一一对应，
        //   采样点完全相同 → 陆地掩码严格贴合大陆轮廓。
        //   ⚠️ 早前版本是从「表面方向」反算 UV（atan2/asin），
        //      片元里对方向插值 + 反算会引入数度误差，
        //      在球体边缘（掠射角）被放大到几十度 —— 表现为
        //      「某些大陆莫名其妙发红、城市灯长在海上」。
        //
        //   ⭐ 2026-12-09：地球本体换成 FBX 转来的 GLB 后，本体的 uv
        //      与本层 SphereGeometry 的 uv 不再相同（FBX 的 u 偏 −0.25、
        //      v 上下颠倒）。这里按 uvFix 做一次换算，保证两者采样同一点。
        vUvGeo = vec2(uv.x + uUvDu, uUvFlipV > 0.5 ? 1.0 - uv.y : uv.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uColor;
      uniform sampler2D uDayMap;
      uniform float uHasMap;
      uniform mat3 uEarthRot;
      uniform float uOpacity;
      varying vec3 vSurf;
      varying vec3 vWorldDir;
      varying vec2 vUvGeo;
      ${NOISE_GLSL}
      void main() {
        // ── 球面方向 → 地球本体局部方向 ──
        // 链条：mesh 局部 --modelMatrix--> 世界 --transpose(uEarthRot)--> 地球局部
        //   uEarthRot = earth.mesh.matrixWorld 的 3x3
        //             = R_group · R_mesh · S（均匀缩放被 normalize 消掉）
        //   transpose  → S·R_meshᵀ·R_groupᵀ  ≈ R_meshᵀ·R_groupᵀ
        //   世界方向 w = R_group·R_mesh·q  ⇒  q = R_meshᵀ·R_groupᵀ·w  ✓
        // ⚠️ 缺了 modelMatrix 这一步（直接用局部 vSurf），
        //    整个夜灯层会相对大陆偏一个 group 的 Z 轴旋转。
        // ── 贴图坐标：直接用几何体 uv（与地球本体完全一致）──
        float u = vUvGeo.x;
        float v = vUvGeo.y;

        // 噪声坐标：从 uv 反解回球面方向（Three.js SphereGeometry 公式）
        //   x = -cos(φ)·sin(θ),  y = cos(θ),  z = sin(φ)·sin(θ)
        //   φ = u·2π,  θ = (1 - v)·π      ← 注意 uv.y = 1 - θ/π
        // 这样「城市点噪声」与「陆地掩码」在同一坐标系里。
        float phi = u * 6.2831853;
        float theta = (1.0 - v) * 3.14159265;
        float st = sin(theta);
        vec3 p = normalize(vec3(-cos(phi) * st, cos(theta), sin(phi) * st));

        // ── 陆地判定（来自真实贴图）──
        // ⚠️ 判据用 **绿通道相对蓝通道的优势 (g - b)**，
        //    不用亮度也不用 notBlue：
        //    · 海洋（含贴图里画上去的云）→ g-b ≈ -0.13 ~ 0.00
        //    · 陆地（密林 0.03 / 草原 0.08 / 沙漠 0.18）→ g-b > 0
        //    · 冰盖（近白）→ g-b ≈ -0.02，正确排除（没有城市）
        //    用亮度判定会把云当成陆地（云是白的）→ 海洋上冒出城市点。
        // 实测：g-b > 0.02 约占 16~20%，落在真实陆地 29% 之内
        //（其中一部分是深色海洋/冰盖，本来也没城市）。
        float land = 0.0;
        if (uHasMap > 0.5) {
          vec3 day = texture2D(uDayMap, vec2(u, v)).rgb;
          land = smoothstep(0.005, 0.06, day.g - day.b);
        } else {
          land = smoothstep(0.02, 0.22, fbm(p * 2.6));
        }

        // ── 城市密集度：两层噪声 ──
        // ⚠️ vnoise/fbm 是**梯度噪声**，输出范围 -1~1（不是 0~1）。
        //    实测分位：q50≈0.00 q90≈0.13 q99≈0.24 max≈0.42。
        //    阈值必须落在正半区（取 q90~q99 之间），
        //    否则整张图一个点都没有（旧阈值 0.52~0.74 高于噪声峰值）。
        //
        //    两层分工：
        //      低频（p*5）  → 「哪些地方是城市群」（东岸、西欧等）
        //      高频（p*46） → 「群里的具体亮点」
        //    只用一层的话，低频层主导 → 亮点变成几十像素的粗斑块；
        //    只用高频层的话，亮点是均匀噪点，看不出城市群。
        float region = fbm(p * 5.0);
        float dots = fbm(p * 46.0 + vec3(0.0, 0.0, uTime * 0.01));
        // 城市群只在低频噪声高的地方出现（沙漠/高山没有城市）
        float regionMask = smoothstep(0.02, 0.20, region);
        // 亮点取高频噪声的峰值区
        float speck = smoothstep(0.10, 0.26, dots) * regionMask;
        // 弱项提亮：pow 压低指数，让亮度集中在少数亮点上，
        // 整体强度仍低（保证是「点」不是「片」）。
        speck = pow(speck, 0.6);

        // ── 夜半球判定 ──
        // 过渡带要窄（0.05 ~ -0.10），否则晨昏线附近一大片都亮着，
        // 看起来像地球在「半透明发光」。
        // ⚠️ uSunDir 是**世界方向**，所以这里也必须用世界方向 vWorldDir，
        //    不能用贴图坐标 p（那是地球局部坐标）。
        float night = smoothstep(0.05, -0.10, dot(normalize(vWorldDir), normalize(uSunDir)));

        float a = speck * land * night * 1.35 * uOpacity;
        if (a < 0.01) discard;
        gl_FragColor = vec4(uColor, a);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 4;
  return { mesh, mat };
}

/**
 * 极区涡旋：土星北极的六边形风暴、天王星的极亮云带。
 *
 * 用极坐标角度做六边形调制，再叠加旋转涡旋，形成缓慢自转的
 * 多边形涡旋图案。
 */
export function makePolarVortex(radius, colorHex, opacity, speed) {
  const geo = new THREE.SphereGeometry(radius, 64, 64);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
      uSpeed: { value: speed },
    },
    vertexShader: `
      varying vec3 vSurf;
      void main() {
        vSurf = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uSpeed;
      varying vec3 vSurf;
      ${NOISE_GLSL}
      void main() {
        vec3 p = normalize(vSurf);
        float lat = asin(clamp(p.y, -1.0, 1.0));
        // 只在极区出现
        float polar = smoothstep(0.72, 0.94, abs(p.y));
        if (polar < 0.02) discard;
        float ang = atan(p.z, p.x);
        // 六边形调制：把角度折叠成 6 份
        float hex = cos(ang * 6.0 + uTime * uSpeed * 6.0);
        float swirl = fbm(vec3(cos(ang) * 3.0, p.y * 8.0, sin(ang) * 3.0)
                          + vec3(0.0, 0.0, uTime * uSpeed));
        float v = 0.5 + 0.5 * hex * 0.6 + swirl * 0.7;
        float a = smoothstep(0.55, 0.95, v) * polar * uOpacity;
        if (a < 0.008) discard;
        gl_FragColor = vec4(uColor, a);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 3;
  return { mesh, mat };
}

/**
 * 金星/火星/海王星等的气体云雾外壳：低频噪声 + 缓慢旋转的半透明层。
 * 比纯色的 atmosphere 辉光更有"有大气"的感觉。
 *
 * @param thresh 噪声阈值区间 [lo, hi]，值越小云越厚。
 *   不同天体差异很大：金星是浓密硫酸云（云很厚），
 *   火星只有稀薄尘雾（云很薄、几乎透明）。
 */
export function makeHazeLayer(radius, colorHex, opacity, speed = 0.03, scale = 2.2,
  thresh = [-0.22, 0.02]) {
  const geo = new THREE.SphereGeometry(radius, 48, 48);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.FrontSide,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
      uScale: { value: scale },
      uSpeed: { value: speed },
      // 噪声阈值区间：低于 lo 全透明，高于 hi 全不透明，中间平滑过渡。
      // ⚠️ fbm 的实际值域远小于理论 [-1,1]（5 层 Perlin 加权后典型 |v| < 0.5），
      //    阈值设成 [0, 1] 会让整层几乎全透明 —— 必须用实测的窄区间。
      uThresh: { value: new THREE.Vector2(thresh[0], thresh[1]) },
    },
    vertexShader: `
      varying vec3 vSurf;
      void main() {
        vSurf = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uScale;
      uniform float uSpeed;
      uniform vec2 uThresh;
      varying vec3 vSurf;
      ${NOISE_GLSL}
      void main() {
        // 采样坐标用「球面弧长」而不是单位球面方向向量。
        // ⚠️ 直接 fbm(dir * 高频) 会在球面上把噪声极度拉长，
        //    出来是「拉丝划痕」而不是云团 —— 必须走经纬度再缩放。
        vec3 p = normalize(vSurf);
        float lon = atan(p.z, p.x);
        float lat = asin(clamp(p.y, -1.0, 1.0));
        vec2 uv = vec2(lon / 6.2831853, lat / 3.14159265);
        // 沿经度缓慢平移 → 云雾自西向东流动
        vec2 nuv = uv * vec2(uScale, uScale * 0.5) + vec2(uTime * uSpeed, 0.0);
        float n = fbm(vec3(nuv, 3.7)) * 0.82 + fbm(vec3(nuv * 2.3, 9.1)) * 0.38;
        float a = smoothstep(uThresh.x, uThresh.y, n) * uOpacity;
        if (a < 0.006) discard;
        gl_FragColor = vec4(uColor, a);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  return { mesh, mat };
}

/* ──────────────────────────────────────────────────────────────
 * 分层大气层渲染（2026-12-08 新增）
 *
 * 为什么不能用旧的 makeHazeLayer 代替：
 *   旧版是**纯噪声壳** —— 没有日照、没有临边增亮、没有散射色。
 *   结果是：
 *     · 金星的「稠密酸性大气层」= 一层均匀的米色噪声雾，
 *       背光面同样亮 → 看着像贴了张半透明黄纸，而不是大气；
 *     · 火星/天王星/海王星的稀薄大气完全看不出是"气"，
 *       更像表面蒙了层脏；
 *     · 球体边缘没有一圈亮边 → 缺了「这是有大气」的体积感。
 *
 * 真实的大气层外观由四件事决定，这里都做了：
 *   ① 瑞利散射（分子散射）—— 短波长强 → 蓝端更亮
 *   ② 气溶胶/云反照 —— 金星橙黄、天王星青白、火星淡蓝灰
 *   ③ 临边增亮（limb brightening）—— 边缘视线穿过更厚气层
 *   ④ 晨昏线 —— 受光/背光半球的锐利分界 + 半影过渡
 * ────────────────────────────────────────────────────────────── */

/**
 * 构建一层真实感的大气层外壳。
 *
 * @param {object} o
 * @param {number} o.radius      外壳半径（单位行星半径）
 * @param {number} o.opacity     整体不透明度（大气"有多厚"）
 * @param {number} o.rayleigh    瑞利散射强度（0 = 只有气溶胶）
 * @param {number} o.mie         气溶胶散射强度
 * @param {number[]} o.rgb       气溶胶/地面的散射色（会被瑞利项调蓝）
 * @param {number[]} o.rayleighRGB 瑞利散射的散射色
 * @param {number} o.terminator  晨昏线柔和度（越大过渡越宽）
 * @param {number} o.limb        临边增亮强度
 * @param {number} o.inner       内壳半径（用于厚度渐变的参考）
 * @param {THREE.Texture|null} o.cloudMap  可选的云/雾纹理（球面 uv）
 * @param {number} o.cloudAmount 云纹理混合强度
 * @param {number} o.cloudSpeed  云层滚动速度
 */
export function makeAtmosphereLayer(o = {}) {
  const radius = o.radius ?? 1.045;
  const inner = o.inner ?? 1.0;
  const opacity = o.opacity ?? 0.5;
  const rayleigh = o.rayleigh ?? 0.6;
  const mie = o.mie ?? 0.4;
  const baseRgb = o.rgb ?? [1.0, 0.92, 0.72];
  const rayRgb = o.rayleighRGB ?? [0.35, 0.55, 1.0];
  const terminator = o.terminator ?? 0.10;
  const limbK = o.limb ?? 1.0;
  const cloudMap = o.cloudMap ?? null;
  const cloudAmount = o.cloudAmount ?? 0.0;
  const cloudSpeed = o.cloudSpeed ?? 0.004;

  const geo = new THREE.SphereGeometry(radius, 96, 64);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,      // ⭐ 画在壳的**内侧** —— 外侧会挡住行星本体
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: opacity },
      uRayleigh: { value: rayleigh },
      uMie: { value: mie },
      uBase: { value: new THREE.Vector3(...baseRgb) },
      uRay: { value: new THREE.Vector3(...rayRgb) },
      uTerminator: { value: terminator },
      uLimb: { value: limbK },
      uInner: { value: inner },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uCloud: { value: cloudMap },
      uCloudAmount: { value: cloudAmount },
      uCloudSpeed: { value: cloudSpeed },
      uHasCloud: { value: cloudMap ? 1 : 0 },
      uCover: { value: o.cover ?? 0.0 },
      uSurfDark: { value: o.surfDark ?? 0.15 },
      uCloudGain: { value: o.cloudGain ?? 1.0 },
    },
    vertexShader: /* glsl */`
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      uniform float uTime;
      uniform float uOpacity;
      uniform float uRayleigh;
      uniform float uMie;
      uniform vec3  uBase;
      uniform vec3  uRay;
      uniform float uTerminator;
      uniform float uLimb;
      uniform float uInner;
      uniform vec3  uSunDir;
      uniform sampler2D uCloud;
      uniform float uCloudAmount;
      uniform float uCloudSpeed;
      uniform int   uHasCloud;
      uniform float uCover;      // ⭐ 云层覆盖度：1 = 完全遮住地表（金星）
      uniform float uSurfDark;   // 地表压暗系数（金星地表被云顶反照盖住 → 很暗）
      uniform float uCloudGain;  // ⭐ 云顶亮度系数（金星反照率 0.7，很亮）

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        // ── ① 晨昏线 ──
        //    N·L 是「该点被照亮的程度」。大气是**薄壳**，所以这一步
        //    直接决定哪一半有大气、哪一半是黑夜。
        float ndl = dot(N, L);
        // 柔和过渡：uTerminator 越大，晨昏线越宽（大气越厚越模糊）
        float lit = smoothstep(-uTerminator, uTerminator, ndl);

        // ── ② 临边增亮（limb brightening）──
        //    视线在边缘掠过大气层 → 穿过更长的散射路径 → 更亮。
        //    mu = |N·V|，mu→0 是边缘。
        float mu = abs(dot(N, V));
        float rim = pow(1.0 - mu, 3.0);

        // ── ③ 瑞利散射 ──
        //    分子对短波长散射更强 → 蓝端。太阳低角度时路径变长 → 更蓝。
        //    这里用「太阳高度」加权：ndl 越低（近晨昏线）越蓝。
        float lowSun = 1.0 - smoothstep(0.0, 0.55, max(ndl, 0.0));
        vec3 rayleighCol = uRay * (1.0 + 1.6 * lowSun);

        // ── ④ 气溶胶 / 云 ──
        vec3 aerosol = uBase;
        float cloudMix = 0.0;
        if (uHasCloud == 1) {
          // 云层沿经度缓慢滚动（与行星自转同向）
          vec2 cuv = vec2(vUv.x + uTime * uCloudSpeed, vUv.y);
          vec4 c = texture2D(uCloud, cuv);
          cloudMix = uCloudAmount * c.a * c.r;
          aerosol = mix(aerosol, vec3(0.95, 0.93, 0.88), cloudMix);
        }

        // ── ④b 视线光程（先算，后面 ⑤⑥ 都要用）──
        //   ⚠️ 上面用的是「表面点是否被照亮」来判夜面。但薄壳大气在
        //   **晨昏线附近**的背光侧仍然可见（散射光来自前方的大气层），
        //   用 ndl 直接判会留下一圈灰蓝色的"脏边"——
        //   看着像行星贴了张半透明灰纸，而不是有大气。
        //
        //   正确做法：算**视线穿过大气壳的路径长度**。
        //   视线与光线方向夹角越大，穿过受光大气层的路径越长 → 越亮。
        //   cosT = dot(V, L)：
        //     · V·L ≈ +1 → 视线背离太阳 → 几乎穿过 0 受光大气 → 应暗
        //     · V·L ≈ -1 → 视线迎向太阳 → 穿过最厚的受光大气 → 应亮
        //   这就是「行星环日出时从背后看是满环」的同一原理。
        float cosT = dot(V, L);
        // 光程因子：迎光视线（cosT<0）路径长，背光视线路径短
        float pathLen = clamp(0.5 - 0.5 * cosT, 0.0, 1.0);

        // ── 合成 ──
        //   散射色 = 瑞利项 + 气溶胶项
        vec3 scatter = uRayleigh * rayleighCol + uMie * aerosol;
        //   亮度：这里**先不带 lit**（受光由下面的 finalBright 统一处理，
        //   否则会乘两次 lit 变成 lit²）。
        float brightness = 0.55 + 0.85 * rim * uLimb;
        vec3 col = scatter * brightness;
        //   不透明度：随散射亮度与临边厚度增加
        float a = uOpacity * (0.75 + 0.25 * cloudMix);
        //   边缘最厚的方向再补一点不透明，做出「气壳」的体积感
        a *= 0.55 + 0.45 * rim;

        // ── ⑤ 云顶覆盖（金星的关键）──
        //   金星 92 bar 的硫酸云在可见光下是**完全不透明**的：
        //   真实照片里根本看不到任何地表特征，只有橙黄一片 + 明暗纬度带。
        //   所以这里让「受光面的气溶胶」几乎 100% 挡住背后的地表，
        //   并把透过去的那一点点地表压暗（云顶反照率高，但地表看不见）。
        //   uCover = 0（地球/火星）时本段完全不起作用。
        //
        // ⚠️⚠️ 覆盖度**不能用 lit（= smoothstep(N·L)）**！
        //    N·L 是「表面点是否被照亮」，在球面上只有正对太阳的那一小块
        //    才接近 1，边缘立刻掉到 0 —— 于是金星只会在正中心糊一块白斑，
        //    其余半个受光球面照样露出地表（实测：整颗星是棕黄地表 + 中心白斑）。
        //    云层覆盖是**整层气体**的事，应该用视线光程 pathLen 判定：
        //    视线穿过受光大气的路径越长 → 看到的云越多。
        float coverA = uCover * smoothstep(0.02, 0.45, pathLen);
        if (coverA > 0.001) {
          // 云层的「明暗纬度带」：用表面法线的 y 分量做纬度，
          //   配合一点缓慢的相位噪声，避免整颗星球是一块死板的纯色。
          float lat = N.y;
          float band = 0.86 + 0.14 * cos(lat * 5.2 + uTime * 0.05);
          // 云顶本身也有明暗（Y 型云影）—— 用纬度+经度的低频变化近似
          float swirl = 0.94 + 0.06 * sin(vUv.x * 6.2831853 * 3.0 + uTime * 0.03 + lat * 6.0);
          // ⭐ 云顶很亮：真实的金星在可见光下的反照率高达 0.7，
          //   几乎和太阳一样亮。这里给一个独立的亮度系数，
          //   而不是复用 brightness（那个会被 rim 拉暗边缘）。
          //   ⚠️ 但要限幅：uCloudGain=2.3 时 uBase*gain ≈ 2.3，
          //   直接写进 col 会在 sRGB 转换后整片过曝成纯白（金星会变成白纸）。
          //   限到 1.0 附近，靠 *brightness 保留临边/中心的明暗层次。
          vec3 cloudTop = min(uBase * (uCloudGain * band * swirl), vec3(1.0));
          // 与原散射色混合（气溶胶越强，云顶越主导）
          col = mix(col, cloudTop * brightness, coverA * uMie);
          // 不透明度提到接近 1 —— 遮住地表
          a = max(a, coverA * (0.90 + 0.10 * rim));
        }

        // ── ⑥ 剔除「灰脏带」──
        //   用 ④b 算出的视线光程 pathLen 做「有没有可见大气」的门。
        //   夜面（ndl<0）完全靠这条光程决定亮度，而不是靠 ndl
        //   —— 背光侧只保留一点点余晖（真实行星夜侧大气在地球上看来
        //      是一条极窄的弧，不会是一整片灰）
        // 乘上晨昏线门控：避免夜面回望时整圈边缘都亮成蓝环（只剩朝太阳一侧细弧光）
        float airVis = smoothstep(0.02, 0.35, pathLen) * mix(0.02, 1.0, smoothstep(-0.28, 0.06, ndl));
        // 夜面（ndl<0）完全靠这条光程决定亮度，而不是靠 ndl
        //   —— 背光侧只保留一点点余晖（真实行星夜侧大气在地球上看来
        //      是一条极窄的弧，不会是一整片灰）
        float nightGlow = smoothstep(0.0, 0.5, pathLen) * 0.16;
        // 受光面：lit 直接控制；夜面：只有一点余晖
        float finalBright = mix(nightGlow, 1.0, lit);
        col *= finalBright * mix(0.18, 1.0, airVis);
        a *= mix(0.10, 1.0, airVis);

        if (a < 0.004) discard;
        gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  return { mesh, mat };
}

/**
 * 小行星带闪烁：给粒子加一个"自转明暗"属性。
 * 每颗小行星按自身的相位周期性明灭，像石头翻滚时的反光。
 */export function makeAsteroidTwinkle(geometry) {
  const count = geometry.getAttribute('position').count;
  const phase = new Float32Array(count);
  const bright = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    phase[i] = Math.random() * Math.PI * 2;
    bright[i] = 0.55 + Math.random() * 0.75;
  }
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  geometry.setAttribute('aBright', new THREE.BufferAttribute(bright, 1));
  const uTime = { value: 0 };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime, uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) } },
    vertexShader: `
      attribute float aPhase;
      attribute float aBright;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vB;
      void main() {
        // ⚠️ 这里不能照搬 aBright * 0.55~1.0：
        //    3200 颗点全叠加起来，均值 0.9 时整条带会亮成一片白雾。
        //    改成以「略暗的基线 + 稀疏的闪亮」为主，平均亮度压到 0.55 附近，
        //    这样既保留了逐颗闪烁感，整体密度又不会盖住背景星空。
        float tw = 0.55 + 0.45 * sin(uTime * 1.7 + aPhase);
        vB = aBright * mix(0.55, 1.0, tw * tw);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        // 与旧 PointsMaterial(size:1.7, sizeAttenuation:false) 视觉尺寸对齐，
        // 但要乘像素比，否则高分屏上点会小一半
        gl_PointSize = 2.2 * uPixelRatio;
      }`,
    fragmentShader: `
      varying float vB;
      void main() {
        vec2 d = gl_PointCoord - vec2(0.5);
        float a = smoothstep(0.5, 0.1, length(d));
        if (a < 0.02) discard;
        gl_FragColor = vec4(vec3(0.78, 0.72, 0.62) * vB, a * 0.62);
      }`,
  });
  return { mat, uTime };
}

/* ──────────────────────────────────────────────────────────────
 * 行星晨昏线柔化 + 大气散射（2026-12-09 新增）
 * ──────────────────────────────────────────────────────────────
 *
 * 问题现象
 * ────────
 * 土星聚焦时球体上出现一条**笔直、对比极强**的明暗分界线，
 * 看着像"贴纸被切成两半"；夜面是均匀的**冷蓝灰**（蒙了层脏纸），
 * 没有真实行星照片里那种暖色的晨昏线散射辉光。
 *
 * ⚠️ 诊断过程中的关键教训（先读这段，能省两小时）
 * ──────────────────────────────────────────────
 * ① **先验证采样位置再下结论**。最初几次"实测"把背景星空
 *    （RGB 12,17,29）和底部 UI 面板当成了球体像素，
 *    得出"6 像素内亮度跳 +64%"的假结论。
 *    ⇒ 用 WebGLRenderTarget + readRenderTargetPixels 精确读回才靠谱，
 *      但要注意 **WebGL 原点在左下**，采样行要翻转 y。
 * ② **手工设 camera.position 会被 OrbitControls 每帧覆盖**。
 *    `controls.update()` 会用自己内部的 spherical 状态重算相机位置，
 *    所以手工设的取景在下一帧就失效了。
 *    ⇒ 要么走 `focusOn()` 再等 flyTo 完成，要么同步调用 controls.update()。
 * ③ **RT 逐像素验证证明光照几何是���全正确的**：
 *    土星本体沿屏幕中行的 dot(N,L) 从 234 单调降到 0，
 *    没有"亮带-暗带-再亮带"的三段式。
 *    那条"笔直竖线"就是晨昏线大圆在屏幕上的**正确投影**
 *    （太阳在相机正侧方时，大圆平面垂直视线 → 投影为直线）。
 *
 * 真正需要改的是「观感」，不是「物理」：
 * ──────────
 * ① **半影**：three.js 的
 *       float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
 *    把背光侧硬钳到 0，晨昏线过渡只有 1~2 像素。
 *    真实行星晨昏线过渡带约占球直径 3~8%（大气散射主导）。
 * ② **大气散射**：夜面不是纯黑。大气把阳光散射到 terminator 附近，
 *    形成一圈**暖色**散射辉光；没有它时夜面只剩半球光的冷蓝底噪。
 *
 * 修法
 * ────
 * 在 `onBeforeCompile` 里做两处注入：
 *   ① `dotNL` → `smoothstep(-w, w, dotNLraw) * max(dotNLraw, 0)`
 *      smoothstep 给半影宽度，×原始余弦保留物理衰减、不抬高暗面。
 *   ② `totalDiffuse` 处补一份按背光程度加权的**暖色**散射：
 *      `vec3(1.0,0.82,0.62) * (1-smoothstep(-0.10,0.55,dotNLraw)) * uScatter`
 *
 * ⚠️ 注入点必须精确匹配 three.js r160 的源码文本：
 *     'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );'
 *     'vec3 totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;'
 *     —— 见 vendor/three.module.js 的 RE_Direct_Physical / lights_fragment_end。
 *    匹配不到就**静默失效**（不报错、效果没有），所以用 includes() 先判再换。
 *
 * ⚠️⚠️ **作用域陷阱（2026-12-09 踩过，导致整个着色器编译失败）**
 *    `float dotNL = ...` 这句在 `RE_Direct_Physical` 里，而该函数被
 *    `lights_fragment_begin` 用 **`{ ... }` 包成一个块作用域**：
 *        #if defined( RE_Direct )
 *          PointLight pointLight; ... for ( ... ) { ... { float dotNL = ... } }
 *        #endif
 *    而 `totalDiffuse` 在 `lights_fragment_end`，**在块外面**。
 *    把 `dotNLraw` 声明在块内、却在块外引用 → 片元着色器直接
 *      ERROR: 'dotNLraw' : undeclared identifier → 整个材质不渲染。
 *
 *    两条走不通的路（都实测编译失败）：
 *      · 用 uniform 在块内写、块外读 → GLSL 里 **uniform 是只读的**，
 *        报 `'assign' : l-value required (can't modify a uniform)`；
 *      · 用 varying 传递 → 语义不对（varying 是逐顶点插值的，
 *        这里需要的是逐片元的法线相关量），而且要多占一个插值器。
 *    ⇒ **最终方案：② 处独立重算一遍**，不跨块传值。
 *      重算用 **世界坐标**：uniform 传太阳世界坐标 + 片元的世界位置，
 *      世界法线用 `normalize(mat3(modelMatrix) * normal)` 得到。
 *      这样也与 `pointLights[]` 数组顺序解耦（场景里还有一盏跟随相机的补光，
 *      按数组下标取"第 0 盏"太脆弱）。
 */

/**
 * 给 MeshStandardMaterial 注入柔和的晨昏线（半影）+ 晨昏线大气散射。
 *
 * @param {THREE.Material} material 目标材质（必须是 MeshStandardMaterial）
 * @param {number} penumbra 半影宽度（dotNL 的软化区间半宽）。0.05~0.30 较自然。
 * @param {number} scatter   晨昏线暖色散射强度。0 = 关闭。
 * @param {THREE.Vector3|null} sunWorldPos 太阳的世界坐标。散射项需要它来
 *        判断"哪个方向是太阳"。传 null 则散射项自动关闭（只剩半影）。
 * @returns {THREE.Material} 同一个材质对象（链式调用方便）
 */
export function applySoftTerminator(material, penumbra = 0.22, scatter = 0.10, sunWorldPos = null) {
  if (!material || !material.isMeshStandardMaterial) return material;
  const uSunPos = { value: sunWorldPos ? sunWorldPos.clone() : new THREE.Vector3(0, 0, 0) };
  const uHasSun = { value: sunWorldPos ? 1 : 0 };
  // 已经被注入过 → 只更新参数
  if (material.userData._softTerminator) {
    const st = material.userData._softTerminator;
    st.uPenumbra.value = penumbra;
    st.uScatter.value = scatter;
    if (sunWorldPos) { st.uSunPos.value.copy(sunWorldPos); st.uHasSun.value = 1; }
    return material;
  }
  const uPenumbra = { value: penumbra };
  const uScatter = { value: scatter };
  material.userData._softTerminator = { uPenumbra, uScatter, uSunPos, uHasSun };
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.uPenumbra = uPenumbra;
    shader.uniforms.uScatter = uScatter;
    shader.uniforms.uSunPos = uSunPos;
    shader.uniforms.uHasSun = uHasSun;
    // ── ① 晨昏线半影 ──
    //    原句：float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
    //    saturate 把背光侧硬钳到 0 —— 亮暗过渡只有 1~2 像素，看着像贴纸切开。
    //    改成 smoothstep 软化 × 原始余弦：有过渡带，又不抬高暗面。
    const OLD = 'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );';
    const NEW = `
      float dotNLraw = dot( geometryNormal, directLight.direction );
      float dotNL = smoothstep( -uPenumbra, uPenumbra, dotNLraw ) * max( dotNLraw, 0.0 );`;
    if (shader.fragmentShader.includes(OLD)) {
      shader.fragmentShader = shader.fragmentShader.replace(OLD, NEW);
    }
    // ── ② 大气散射的夜面提亮 ──
    //    真实行星的夜面不是纯黑：大气把阳光散射到晨昏线附近，
    //    在 terminator 两侧形成一圈**暖色**的散射辉光（曙暮光）。
    //    没有它时，夜面只剩半球光的冷蓝底噪 → 看着像"蒙了层灰纸"。
    //
    //    这里**独立重算** dot(N, L)。
    //    ⚠️ `modelMatrix` 在**片元着色器里不存在**（只有顶点着色器有），
    //    用它会报 `'modelMatrix' : undeclared identifier`。
    //    解法：全部在**视图空间**算 ——
    //      · uniform 传太阳的**世界坐标**，片元里用 `viewMatrix` 变换到视图空间
    //        （`viewMatrix` 在 common chunk 里声明，片元可用）；
    //      · `geometryPosition` / `geometryNormal` 由 `lights_fragment_begin`
    //        在**顶层作用域**声明（不在内层 {} 块里），到 `lights_fragment_end`
    //        依然可访问 —— 它们正是 three.js 光照用的位置与法线。
    //    视图空间下三者相容，且自转/倾角都已包含在 geometryNormal 里。
    const OLD2 = 'vec3 totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;';
    const NEW2 = `
      // 晨昏线附近的暖色散射（大气瑞利/米氏散射的等效近似）
      float _scat = 0.0;
      if ( uHasSun > 0.5 ) {
        vec3 _sunView = ( viewMatrix * vec4( uSunPos, 1.0 ) ).xyz;
        vec3 _Lw = normalize( _sunView - geometryPosition );
        float _nl = dot( geometryNormal, _Lw );
        // 曙暮光只出现在晨昏线附近（_nl≈0），深夜晚半球必须衰减到 0
        float _td = (_nl - 0.04) * 5.5;
        _scat = exp( -_td * _td ) * uScatter * 0.55;
      }
      vec3 totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse
                        + vec3( 1.0, 0.82, 0.62 ) * _scat * diffuseColor.rgb;`;
    if (shader.fragmentShader.includes(OLD2)) {
      shader.fragmentShader = shader.fragmentShader.replace(OLD2, NEW2);
    }
    // uniform 声明
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      '#include <common>\nuniform float uPenumbra;\nuniform float uScatter;\nuniform vec3 uSunPos;\nuniform float uHasSun;'
    );
  };
  // onBeforeCompile 变了必须让材质重新编译
  //
  // ⚠️ customProgramCacheKey 要**组合**而不是覆盖：
  //    木星代码版（src/jupiter-code.js）的 cloudMat 自己设了
  //    'code-jupiter-cloud'，若这里硬写成 'softTerminator' 会覆盖掉它。
  //    three.js 用 [cacheKey + 材质参数哈希] 做 program 缓存，
  //    两者只要有一致就可能串味。保留原有的 key 并追加自己的标记。
  const prevKey = material.customProgramCacheKey;
  material.customProgramCacheKey = () => {
    const base = prevKey ? String(prevKey.call(material)) : '';
    return base + '|softTerminator';
  };
  material.needsUpdate = true;
  return material;
}

/**
 * 地球真实云壳（8K 实测云图，替代程序化 fbm 噪声云）。
 *
 * 用法：作为 earth.mesh 的**子节点**（几何体单位半径 ~1.011），
 * 这样云壳自动跟着地球自转与视觉缩放，且 SphereGeometry 的 uv
 * 与地球本体采样的标准等距圆柱贴图坐标完全一致（uv 直接采样即可）。
 *
 * 光照：用世界空间法线与 uSunDir（指向太阳的世界方向）计算受光，
 * 背光半球的云自然变暗，晨昏线附近有暖色霞光，不会在黑夜面发白光。
 */
/**
 * 大气环流风场（云壳 / 地表云影 / 夜灯遮挡共用同一组 GLSL 函数，保证云走到哪影子跟到哪）。
 *
 * 坐标约定：传入 `uv` 一律为「球面云图 UV」——北极 v=1、赤道 v=0.5，与 uCloudMap（flipY=true）一致。
 * 地球 GLB 本体顶点属性 uv 是北极 v=0，且经度零点相差 0.25，本体采样前必须先做
 *   `sUv = vec2(glbUv.x + 0.25, 1.0 - glbUv.y)` 换算（已由顶点数据实测核对）。
 *
 * 位移方向约定：`u' = u - eastShift`。纹理特征固定 U_tex 出现在 u = U_tex + eastShift，
 * 而地球自转（绕 +Y 正转）把表面带往 atan2(x,z) 增大 = u 增大的方向（东向），
 * 所以 **eastShift > 0 代表相对地表向东移动**，eastShift < 0 代表向西移动。
 *
 * `t` 为 CPU 侧累积的风时钟（秒），时间暂停（timeScale=0）时 t 停走，云也随之静止。
 */
const CLOUD_FLOW_GLSL = /* glsl */`
uniform float uWindTime;

vec2 earthCloudUV(vec2 uv, float t) {
  float latDeg = (uv.y - 0.5) * 180.0;
  float alat = abs(latDeg);
  float latR = latDeg * 0.01745329252;

  // ① 三圈环流纬向风廓线（eastRate > 0 为东向风速，UV/s）：
  //    中纬西风急流（峰在 ±46°）最强东向；赤道信风带偏西向；极地东风带弱偏西。
  float jet = exp(-pow((alat - 46.0) / 14.0, 2.0));
  float trade = exp(-pow(alat / 20.0, 2.0));
  float polar = exp(-pow((alat - 80.0) / 12.0, 2.0));
  float eastRate = 0.0028 * jet - 0.0012 * trade - 0.00045 * polar;
  // 整体平均净东移底速（叠加在风廓线上，避免整幅图长期单向单调平移）
  float uBase = -(eastRate + 0.00055) * t;

  // ② 罗斯贝波蛇形波动（急流南北摆动，有界正弦位移不发散）
  float jetAmp = 0.30 + 0.70 * jet;
  float ph1 = 6.2831853 * (uv.x * 3.0 + t * 0.0023);
  float ph2 = 6.2831853 * (uv.x * 5.0 - t * 0.0031) + sin(latR * 4.0);
  float duWave = (0.0036 * sin(ph1) + 0.0022 * sin(ph2)) * jetAmp;
  float dvWave = (0.0042 * cos(ph1 + 0.9) + 0.0026 * cos(ph2 + 1.4)) * jetAmp * cos(latR);

  vec2 p = vec2(uv.x + uBase + duWave, uv.y + dvWave);

  // ③ 沿急流东移的移动气旋/反气旋涡旋（北半球逆时针、南半球顺时针，角向相反）
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float dir = (i == 1) ? -1.0 : 1.0;           // 北-南-北 交替南北半球
    float cLat = (42.0 + 6.0 * sin(t * 0.011 + fi * 2.1)) * dir;
    float cLon = fract(fi * 0.333 + t * 0.0021 * (1.0 + 0.18 * fi));
    vec2 c = vec2(cLon, 0.5 + cLat / 180.0);
    float strength = (0.95 - 0.18 * fi) * dir * (0.85 + 0.3 * sin(t * 0.02 + fi));
    vec2 d = p - c;
    d.x = fract(d.x + 0.5) - 0.5;
    float cosLat = max(cos(cLat * 0.01745329), 0.25);
    float rr = length(vec2(d.x * cosLat, d.y));
    float rad = 0.042 + 0.006 * fi;
    float a = strength * exp(-rr * rr / (rad * rad));
    float s = sin(a), co = cos(a);
    vec2 rxy = vec2(d.x * co - d.y * s, d.x * s + d.y * co);
    p += (rxy - d);
  }
  return p;
}

float sampleEarthCloud(sampler2D tex, vec2 uv, float t) {
  vec2 cuv = earthCloudUV(uv, t);
  float base = texture2D(tex, cuv).r;
  // 对流生消：随云缓慢移动的大尺度厚薄起伏（±14%），让云团有轻微生消演化
  float latR = uv.y * 3.14159265;
  float evo = 1.0 + 0.14 * sin(6.2831853 * (uv.x * 6.0 - t * 0.0043) + sin(latR * 9.0)) * sin(latR * 3.0);
  return clamp(base * evo, 0.0, 1.0);
}

// ─────────────────────────────────────────────────────────────────────────────
// 火星云图坐标约定（2027-01-01 换用 4k_8k.html 生成的 8K 云图）：
//   textures/mars_clouds_8k.png 是「标准火星等距圆柱图」——行 0 为北极、u=0.5 为 0° 经线、
//   +u 向东（与 4k_8k.html 生成器的 lon=(u-0.5)*2π 一致，其塔尔西斯云团落在 u≈0.20, v≈0.47）。
//   球面云壳 SphereGeometry 的 UV 是 u_sph = 0.25 − lon/360（u_glb + 0.25，已由火山地标校准），
//   所以 shader 里先换算：mapUv = vec2(0.75 − shellUv.x, shellUv.y)，再在「地图 UV 空间」里做风场。
//   ⚠️ 不要对 mapUv.x 做 fract 再采样：fract 在接缝处导数跳变会让 GPU 选到最低 mip 产生一条糊线；
//      直接用未取模的 0.75 − u 采样，RepeatWrapping 负责首尾相接，导数连续。
//   风场方向：采样坐标 = 地图坐标 + disp，特征出现在 m = m0 − disp；
//      故 disp.x 为负 = 特征向 +u（东）移动。与 earthCloudUV 的约定一致（eastShift>0 为东移）。
// ─────────────────────────────────────────────────────────────────────────────
vec2 marsCloudUV(vec2 uv, float t) {
  float latDeg = (uv.y - 0.5) * 180.0;
  float latR = latDeg * 0.01745329252;
  float alat = abs(latDeg);

  // ① 整体环流：云层相对地表缓慢东移（0.00105 UV/s ≈ 0.38°/s，约 16 分钟绕火星一周，
  //    对应火星高层大气超级环流的可视化）。这是「刚性」纬向平移，不产生随时间累积的剪切，
  //    所以长时间运行（或时间加速）云图也不会被拉成横贯半球的细丝。
  float uBase = -0.00105 * t;

  // ② 纬向风带差异（位移有界，不超过 ±0.02 UV ≈ ±7°，不随时间累积）：
  //    中纬西风急流（±44°）时快时慢地摆动；赤道信风带与极地东风带反向摆动；
  //    云带之间相互追赶、错位，但不会越拉越长。
  float jet   = exp(-pow((alat - 44.0) / 15.0, 2.0));
  float trade = exp(-pow(alat / 16.0, 2.0));
  float belt  = exp(-pow((alat - 9.0) / 9.0, 2.0));
  float polar = exp(-pow((alat - 78.0) / 11.0, 2.0));
  float bandOsc = (0.0078 * jet * sin(t * 0.085 + latR * 2.0)
                 - 0.0042 * trade * sin(t * 0.070 + 1.1)
                 + 0.0030 * belt * sin(t * 0.062 - 0.6)
                 - 0.0034 * polar * sin(t * 0.055 + 2.3)) * cos(latR * 0.6);

  // ③ 行星波（罗斯贝波）：急流南北蛇形摆动 + 云带被波峰波谷拉出大尺度涡卷
  float jetAmp = 0.22 + 0.78 * jet + 0.30 * belt;
  float ph1 = 6.2831853 * (uv.x * 2.0 + t * 0.0017);
  float ph2 = 6.2831853 * (uv.x * 3.0 - t * 0.0024) + sin(latR * 5.0);
  float duWave = (0.0042 * sin(ph1) + 0.0024 * sin(ph2)) * jetAmp;
  float dvWave = (0.0058 * cos(ph1 + 0.8) + 0.0034 * cos(ph2 + 1.3)) * jetAmp * cos(latR);
  vec2 p = vec2(uv.x + uBase + bandOsc + duWave, uv.y + dvWave);

  // ④ 沿急流东移的气旋/反气旋涡旋（北半球逆时针、南半球顺时针，角向相反）
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float dir = (i == 1) ? -1.0 : 1.0;
    float cLat = (44.0 + 5.0 * sin(t * 0.012 + fi * 2.1)) * dir;
    float cLon = fract(fi * 0.31 + 0.13 + t * 0.0022 * (1.0 + 0.15 * fi));
    vec2 c = vec2(cLon, 0.5 + cLat / 180.0);
    float strength = (0.90 - 0.16 * fi) * dir * (0.85 + 0.30 * sin(t * 0.021 + fi));
    vec2 d = p - c;
    d.x = fract(d.x + 0.5) - 0.5;
    float cosLat = max(cos(cLat * 0.01745329), 0.25);
    float rr = length(vec2(d.x * cosLat, d.y));
    float rad = 0.040 + 0.006 * fi;
    float a = strength * exp(-rr * rr / (rad * rad));
    float s = sin(a), co = cos(a);
    vec2 rxy = vec2(d.x * co - d.y * s, d.x * s + d.y * co);
    p += (rxy - d);
  }
  return p;
}

// 采样火星云图（返回带冰晶色调的 RGB；uv 为球面云壳 UV）。
// · 全球云系随纬向风/行星波/涡旋环流；
// · 塔尔西斯—奥林帕斯区域额外叠一层「锚定地形云」：在该区域权重内用就地往复 + 生消呼吸的采样替换，
//   让火山峰顶云盖持久盘踞在火山上空（真实火星每日下午在塔尔西斯生成的地形云），不会被环流整体吹走；
// · 大尺度生消：云团缓慢增厚/变薄。
vec3 sampleMarsCloudRGB(sampler2D tex, vec2 uv, float t) {
  vec2 muv = vec2(0.75 - uv.x, uv.y);          // 云壳 UV → 标准火星地图 UV（+u 向东）
  vec3 a = texture2D(tex, marsCloudUV(muv, t)).rgb;

  vec2 td = muv - vec2(0.200, 0.466);          // 塔尔西斯云团中心（按 8K 云图亮区实测）
  td.x = fract(td.x + 0.5) - 0.5;
  float tw = exp(-(pow(td.x / 0.085, 2.0) + pow(td.y / 0.048, 2.0)));
  vec3 c = a;
  if (tw > 0.004) {
    float br = 0.82 + 0.18 * sin(t * 0.29 + muv.y * 34.0) + 0.08 * sin(t * 0.47 - muv.x * 90.0);
    vec2 luv = muv + vec2(
      sin(t * 0.11 + muv.y * 38.0) * 0.0026 + sin(6.2831853 * muv.x * 6.0 - t * 0.17) * 0.0016,
      0.0018 * sin(6.2831853 * muv.x * 4.0 + t * 0.13)
    );
    vec3 b = texture2D(tex, luv).rgb * br;
    c = mix(a, b, tw);
  }

  float evo = 0.90 + 0.10 * sin(6.2831853 * (muv.x * 5.0 - t * 0.0040) + sin(muv.y * 17.0))
                   + 0.05 * sin(6.2831853 * muv.x * 11.0 - t * 0.0075);
  return c * evo;
}
`;

export function makeEarthCloudShell(radius, cloudMap) {
  const geo = new THREE.SphereGeometry(radius, 96, 64);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uCloudMap: { value: cloudMap || null },
      uOpacity: { value: 0.96 },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uColor: { value: new THREE.Color(0xffffff) },
      uWindTime: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldN;
      void main() {
        vUv = uv;
        vWorldN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D uCloudMap;
      uniform float uOpacity;
      uniform vec3 uSunDir;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vWorldN;
      ${CLOUD_FLOW_GLSL}
      void main() {
        float c = sampleEarthCloud(uCloudMap, vUv, uWindTime);
        float a = smoothstep(0.04, 0.80, c) * uOpacity;
        if (a < 0.004) discard;
        vec3 N = normalize(vWorldN);
        vec3 L = normalize(uSunDir);
        float ndl = dot(N, L);
        float day = smoothstep(-0.14, 0.24, ndl);
        float diff = 0.22 + 0.78 * clamp((ndl + 0.10) / 1.10, 0.0, 1.0);
        vec3 col = uColor * diff * mix(0.004, 1.0, day);
        // 晨昏线附近的云染上淡淡暖金色（真实日落霞光）
        float _sd = (ndl - 0.05) * 6.5;
        float sunset = exp(-_sd * _sd);
        col = mix(col, vec3(1.0, 0.68, 0.45), sunset * 0.30);
        gl_FragColor = vec4(col, a);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 3;
  return { mesh, mat };
}

/**
 * 地球表面材质注入「移动云影」：采样与云壳完全相同的 sampleEarthCloud 风场，
 * 白云下方及略微背光偏移处投下柔和暗影（太阳侧偏移模拟云在约 6 km 高度的投影）。
 * 必须在 applySoftTerminator 之后调用（链式包裹 onBeforeCompile 与缓存 key）。
 */
export function applyEarthCloudShadows(material, cloudMap, sunPosUniform) {
  if (!material || !material.isMeshStandardMaterial || !cloudMap) return null;
  if (material.userData._earthCloudShadow) return material.userData._earthCloudShadow;
  const uWindTime = { value: 0 };
  const uCloudMap = { value: cloudMap };
  const uSunW = sunPosUniform || { value: new THREE.Vector3(0, 0, 0) };
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.uWindTime = uWindTime;
    shader.uniforms.uCloudMapShadow = uCloudMap;
    shader.uniforms.uCloudSunW = uSunW;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vCloudGlbUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vCloudGlbUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec2 vCloudGlbUv;
         uniform sampler2D uCloudMapShadow;
         uniform vec3 uCloudSunW;
         ${CLOUD_FLOW_GLSL}`
      )
      .replace(
        'vec3 totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;',
        `{
          // GLB uv 转球面云图 UV：u_sph = u_glb + 0.25，v_sph = 1 - v_glb
          vec2 _sUv = vec2(vCloudGlbUv.x + 0.25, 1.0 - vCloudGlbUv.y);
          vec3 _sunViewC = (viewMatrix * vec4(uCloudSunW, 1.0)).xyz;
          vec3 _LwC = normalize(_sunViewC - geometryPosition);
          float _ndlC = dot(geometryNormal, _LwC);
          if (_ndlC > 0.0) {
            float _cm = sampleEarthCloud(uCloudMapShadow, _sUv, uWindTime);
            float _shadow = smoothstep(0.08, 0.85, _cm) * 0.42 * smoothstep(0.0, 0.22, _ndlC);
            reflectedLight.directDiffuse *= (1.0 - _shadow);
            reflectedLight.directSpecular *= (1.0 - _shadow * 0.85);
          }
        }
        vec3 totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;`
      );
  };
  const prevKey = material.customProgramCacheKey;
  material.customProgramCacheKey = () => {
    const base = prevKey ? String(prevKey.call(material)) : '';
    return base + '|earthCloudShadow';
  };
  material.needsUpdate = true;
  const out = { uWindTime, uCloudMap };
  material.userData._earthCloudShadow = out;
  return out;
}

/**
 * 地球真实城市夜灯（NASA Black Marble / SSS 8K 夜灯图）。
 *
 * 作为 earth.mesh 的子节点挂在 unitGeo 球面上。
 * 夜半球由 uSunDir 实时计算：只有 dot(N, L) < 0 的夜面才亮灯，
 * 白天区域强度严格为 0（随地球自转进入夜半球自动亮起、转到白天自动熄灭）。
 * 云层厚的位置灯光会被轻微遮挡，更接近实拍夜景。
 */
export function makeEarthNightMapLights(radius, nightMap, cloudMap) {
  const geo = new THREE.SphereGeometry(radius, 96, 64);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uNightMap: { value: nightMap || null },
      uCloudMap: { value: cloudMap || null },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uOpacity: { value: 1.0 },
      uGain: { value: 4.2 },
      uWindTime: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldDir;
      void main() {
        vUv = uv;
        vWorldDir = normalize(mat3(modelMatrix) * position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D uNightMap;
      uniform sampler2D uCloudMap;
      uniform vec3 uSunDir;
      uniform float uOpacity;
      uniform float uGain;
      varying vec2 vUv;
      varying vec3 vWorldDir;
      ${CLOUD_FLOW_GLSL}
      void main() {
        // 注意 GLSL smoothstep(edge0, edge1) 规范要求 edge0 < edge1，反向传参属未定义行为
        float ndl = dot(normalize(vWorldDir), normalize(uSunDir));
        float night = 1.0 - smoothstep(-0.16, 0.04, ndl);
        if (night <= 0.002 || uOpacity <= 0.001) discard;
        vec3 tex = texture2D(uNightMap, vUv).rgb;
        // NASA Black Marble 原图海洋本底为深蓝（B≈0.082、R≈0.016），城市灯为暖黄白（R、G高）。
        // 用「暖通道 − 蓝通道×0.65」提取真实灯光信号，海洋/夜空背景严格归零、不泛灰雾。
        float warm = max(tex.r, tex.g) - tex.b * 0.65;
        float city = max(0.0, warm - 0.035);
        float s = pow(clamp(city * 2.4, 0.0, 2.0), 0.80) * (uGain * 0.42);
        if (s < 0.006) discard;
        float peak = max(max(tex.r, tex.g), 1e-4);
        vec3 col = mix(vec3(1.0, 0.72, 0.40), tex / peak, 0.18) * s;
        // 云遮挡与云壳共用同一风场：云飘到哪，灯光遮挡跟到哪
        float cloudOcc = 1.0 - sampleEarthCloud(uCloudMap, vUv, uWindTime) * 0.48;
        col *= night * cloudOcc * uOpacity;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2; // 先于云壳(renderOrder 3)绘制，让半透明云自然遮盖底下灯光
  return { mesh, mat };
}

/**
 * 火星冰云壳：贴图由 4k_8k.html 火星云生成器导出的 8K 云图（textures/mars_clouds_8k.png），
 * 包含极冠云罩、赤道远日点云带、塔尔西斯地形云团与中纬卷云丝缕，整体稀薄通透。
 *
 * 动态：sampleMarsCloudRGB 的纬向环流风场（急流/信风/极地东风 + 罗斯贝波 + 移动涡旋）、
 * 塔尔西斯锚定地形云与生消呼吸，统一由风时钟 uWindTime 驱动（时间暂停即静止）。
 * 光照：临边增亮（视线斜穿云壳路径更长，limb 处冰云更明显）+ 昼夜门控 + 柔和乳白冰晶色。
 */
export function makeMarsIceClouds(radius, cloudMap) {
  const geo = new THREE.SphereGeometry(radius, 128, 80);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uCloudMap: { value: cloudMap || null },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uOpacity: { value: 0.82 },
      uGain: { value: 4.20 },
      uWindTime: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldN;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vWorldN = normalize(mat3(modelMatrix) * normal);
        vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D uCloudMap;
      uniform vec3 uSunDir;
      uniform float uOpacity;
      uniform float uGain;
      varying vec2 vUv;
      varying vec3 vWorldN;
      varying vec3 vWorldPos;
      ${CLOUD_FLOW_GLSL}
      void main() {
        vec3 tex = sampleMarsCloudRGB(uCloudMap, vUv, uWindTime);
        vec3 N = normalize(vWorldN);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndv = abs(dot(N, V));
        // 临边增亮：球边缘视线斜穿云层的光程更长，稀薄冰云在 limb 处更显眼
        float limb = pow(1.0 - clamp(ndv, 0.0, 1.0), 2.2);
        // 黑底云图：b 通道 = 云强 × 冰晶色调蓝分量（色调满值 255），可当纯云量使用
        float dens = tex.b;
        // 裁掉极薄底噪，保留「薄卷云 → 较厚云团」的透明度层次
        float a = clamp((dens - 0.018) * 3.10, 0.0, 1.0) * (0.86 + 0.55 * limb) * uOpacity;
        if (a < 0.004) discard;
        float ndl = dot(N, normalize(uSunDir));
        float day = smoothstep(-0.14, 0.24, ndl);
        // 稀薄冰晶云在自然阳光下的柔和冷白，避免过曝成发光白斑
        float shade = 0.46 + 0.58 * max(ndl, 0.0);
        vec3 ice = tex / max(dens, 1e-4);                 // 归一化出冰晶色调（冷白）
        vec3 col = ice * clamp(dens * uGain, 0.0, 1.0) * shade * mix(0.006, 1.0, day);
        gl_FragColor = vec4(col, a);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  return { mesh, mat };
}


/**
 * 夜半球光照门控（用于地球等有大气天体）。
 *
 * 场景里除了太阳 PointLight，还有 HemisphereLight / AmbientLight / 多盏补光
 * 给无大气小天体做保底可见性——但它们会把地球夜半球照成「暗绿白天」，
 * 既淹没城市夜灯又显得假。这里在最终 outgoingLight 上按「表面世界法线 · 太阳方向」
 * 做平滑昼夜权重：白天 1.0，深夜面降到 nightMin（地球 0.045 ≈ 月光量级），
 * 不改变太阳直射方向和晨昏线半影。
 */
export function applyNightSideGate(material, nightMin = 0.05, sunDirUniform = null, specGain = 1.0) {
  if (!material || !material.isMeshStandardMaterial) return null;
  const uGateSunDir = sunDirUniform || { value: new THREE.Vector3(1, 0, 0) };
  const uNightMin = { value: nightMin };
  const uSpecGain = { value: specGain };
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.uGateSunDir = uGateSunDir;
    shader.uniforms.uNightMin = uNightMin;
    shader.uniforms.uSpecGain = uSpecGain;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      '#include <common>\nvarying vec3 vGateWN;'
    ).replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n vGateWN = normalize(mat3(modelMatrix) * normal);'
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      '#include <common>\nvarying vec3 vGateWN;\nuniform vec3 uGateSunDir;\nuniform float uNightMin;\nuniform float uSpecGain;'
    ).replace(
      '#include <aomap_fragment>',
      'reflectedLight.directSpecular *= uSpecGain;\n#include <aomap_fragment>'
    ).replace(
      '#include <opaque_fragment>',
      `{
        float _ndlG = dot(normalize(vGateWN), normalize(uGateSunDir));
        float _dayG = smoothstep(-0.07, 0.14, _ndlG);
        outgoingLight *= mix(uNightMin, 1.0, _dayG);
      }
      #include <opaque_fragment>`
    );
  };
  const prevKey = material.customProgramCacheKey;
  material.customProgramCacheKey = () => {
    const base = prevKey ? String(prevKey.call(material)) : '';
    return base + '|nightGate';
  };
  material.needsUpdate = true;
  return { uGateSunDir, uNightMin };
}

/**
 * 土卫二（Enceladus）南极裂缝羽流
 * ─────────────────────────────────────────────────────────────
 * 物理依据（卡西尼号 2005–2015 年实测）：
 *  · 羽流源自南极“虎斑”裂缝（Sulci，位于南纬 ~80° 附近的 4 条平行断裂带）；
 *  · 喷出物 90% 以上是水蒸气与冰晶（在太空中极快膨胀减速，呈冷雾状扩散羽）；
 *  · 同时携带硅酸盐纳米颗粒（深海热液喷口证据）与富含有机物的冰粒——
 *    本特效用冷蓝白冰晶颗粒 + 少量暖金/米白硅酸盐颗粒共同表现。
 *
 * 局部坐标约定：南极位于局部 -Y 方向；以子节点挂到 Enceladus 的 mesh 下
 * （geometry 半径 = r），mesh.scale 改变时整套羽流等比例跟随，且随卫星自转。
 */
export function makeEnceladusPlumes(radius) {
  const r = radius || 1;
  const group = new THREE.Group();
  group.name = 'enceladus_plumes';
  const uTime = { value: 0 };
  const uPixScale = { value: 800 };

  let seed = 1337;
  const rnd = () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // 南极“虎斑”4 条主裂缝附近的喷射源（局部南极球面方向，略偏离极点）
  const vents = [
    { az: 0.2, latOff: 0.14, tilt: 0.20, len: 5.6 },
    { az: 1.65, latOff: 0.11, tilt: 0.24, len: 6.4 },
    { az: 3.05, latOff: 0.13, tilt: 0.22, len: 5.2 },
    { az: 4.55, latOff: 0.10, tilt: 0.26, len: 6.8 },
    { az: 0.95, latOff: 0.05, tilt: 0.10, len: 7.4 },
    { az: 2.45, latOff: 0.06, tilt: 0.12, len: 6.2 },
    { az: 3.85, latOff: 0.05, tilt: 0.11, len: 6.6 },
    { az: 5.35, latOff: 0.04, tilt: 0.09, len: 7.8 },
  ];

  const upY = new THREE.Vector3(0, 1, 0);

  // ── A. 体积感水汽锥体（视角法线衰减模拟光程积分，边缘无硬轮廓） ──
  const coneVert = `
    varying vec2 vUv;
    varying vec3 vNv;
    varying vec3 vVp;
    void main() {
      vUv = uv;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vVp = mv.xyz;
      vNv = normalize(normalMatrix * normal);
      gl_Position = projectionMatrix * mv;
    }`;
  const coneFrag = `
    uniform float uTime;
    uniform float uSeed;
    uniform float uOpacity;
    varying vec2 vUv;
    varying vec3 vNv;
    varying vec3 vVp;
    ${NOISE_GLSL}
    void main() {
      vec3 V = normalize(-vVp);
      float facing = abs(dot(normalize(vNv), V));
      // 视线穿过的锥体中心厚度最大，边缘趋近 0 —— 产生柔和体积感
      float thick = pow(facing, 1.9);
      float h = vUv.y;
      // 根部最浓，向外指数膨胀变淡；根部留极小开口过渡
      float axial = pow(max(0.0, 1.0 - h), 1.35) * smoothstep(0.0, 0.035, h + 0.01);
      // 沿轴向快速向外流动的丝缕结构
      float n1 = vnoise(vec3(vUv.x * 26.0 + uSeed * 7.0, h * 9.0 - uTime * 1.35, uSeed + uTime * 0.05));
      float n2 = fbm(vec3(vUv.x * 14.0 - uTime * 0.12, h * 5.5 - uTime * 1.9, uSeed * 3.1));
      float streak = 0.55 + 0.35 * n1 + 0.45 * n2;
      float a = clamp(uOpacity * thick * axial * streak, 0.0, 1.0);
      // 冰晶散射微带青蓝；靠近源头更亮白
      vec3 col = mix(vec3(0.68, 0.86, 1.0), vec3(0.94, 0.98, 1.0), pow(1.0 - h, 2.0));
      gl_FragColor = vec4(col * a, a);
    }`;

  vents.forEach((v, idx) => {
    // 南极点方向为 (0, -1, 0)，latOff 为离极点的纬度偏移
    const sr = Math.sin(v.latOff), cr = Math.cos(v.latOff);
    const dirBase = new THREE.Vector3(Math.sin(v.az) * sr, -cr, Math.cos(v.az) * sr).normalize();
    const origin = dirBase.clone().multiplyScalar(r * 0.97);
    // 喷射方向：以 -Y 南极轴为主，按各裂缝张角 v.tilt 呈扇形发散（约 11°~31°）
    const radial = new THREE.Vector3(Math.sin(v.az), 0, Math.cos(v.az));
    const spread = v.tilt * 2.1;
    const jetDir = upY.clone().negate().multiplyScalar(Math.cos(spread))
      .addScaledVector(radial, Math.sin(spread)).normalize();

    // 窄亮主射流锥 + 宽弥散水汽幕锥
    for (let layer = 0; layer < 2; layer++) {
      const len = v.len * r * (layer === 0 ? 1.0 : 0.78);
      const rTip = len * (layer === 0 ? 0.26 : 0.42);
      const rBase = len * (layer === 0 ? 0.022 : 0.032);
      // 2026-12-27 性能：36×28 分段 = 2 千三角/层，羽流是半透明体积光锥，20×10 足够
      const geo = new THREE.CylinderGeometry(rTip, rBase, len, 20, 10, true);
      geo.translate(0, len / 2, 0);
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime,
          uSeed: { value: idx * 1.37 + layer * 5.1 },
          uOpacity: { value: layer === 0 ? 0.42 : 0.18 },
        },
        vertexShader: coneVert,
        fragmentShader: coneFrag,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(origin);
      mesh.quaternion.setFromUnitVectors(upY, jetDir);
      mesh.renderOrder = 12 + layer;
      group.add(mesh);
    }
  });

  // ── B. GPU 驱动喷射粒子（冰晶细粒 + 硅酸盐/有机质暖色颗粒） ──
  const N = 2800;
  const pos = new Float32Array(N * 3);      // 静止占位，真正位置在着色器内算
  const aOrigin = new Float32Array(N * 3);
  const aDir = new Float32Array(N * 3);
  const aParam = new Float32Array(N * 4);   // phase, speed, kind(0冰晶/1硅酸盐), spread
  const south = new THREE.Vector3(0, -1, 0);
  for (let i = 0; i < N; i++) {
    const v = vents[i % vents.length];
    const sr = Math.sin(v.latOff * 0.55), cr = Math.cos(v.latOff * 0.55);
    const vo = new THREE.Vector3(Math.sin(v.az) * sr, -cr, Math.cos(v.az) * sr).normalize().multiplyScalar(r * 0.985);
    aOrigin[i * 3] = vo.x; aOrigin[i * 3 + 1] = vo.y; aOrigin[i * 3 + 2] = vo.z;
    // 扇形散射：以与锥体一致的喷口方向为轴，叠加半球方向偏角（4°~28°）
    const sRad = Math.sin(v.az), cRad = Math.cos(v.az);
    const sp = v.tilt * 2.1;
    const base = new THREE.Vector3(sRad * Math.sin(sp), -Math.cos(sp), cRad * Math.sin(sp)).normalize();
    const theta = rnd() * Math.PI * 2;
    const phi = Math.pow(rnd(), 1.5) * 0.48; // 角半径 rad
    const dir = new THREE.Vector3(
      Math.cos(theta) * Math.sin(phi), -Math.cos(phi), Math.sin(theta) * Math.sin(phi)
    );
    // 把 dir 旋到以 base 为 -Y 的坐标系（简单构造正交基）
    const t1 = new THREE.Vector3().crossVectors(base, Math.abs(base.y) < 0.9 ? upY : new THREE.Vector3(1, 0, 0)).normalize();
    const t2 = new THREE.Vector3().crossVectors(base, t1).normalize();
    const jet = new THREE.Vector3().addScaledVector(base, Math.cos(phi))
      .addScaledVector(t1, Math.cos(theta) * Math.sin(phi))
      .addScaledVector(t2, Math.sin(theta) * Math.sin(phi)).normalize();
    aDir[i * 3] = jet.x; aDir[i * 3 + 1] = jet.y; aDir[i * 3 + 2] = jet.z;
    const kind = (i % 5 === 0) ? 1 : 0;     // 20% 颗粒带暖色，提示硅酸盐/有机物富集
    aParam[i * 4] = rnd();
    aParam[i * 4 + 1] = 0.10 + rnd() * 0.13; // 生命周期速率
    aParam[i * 4 + 2] = kind;
    aParam[i * 4 + 3] = 0.75 + rnd() * 0.5;
  }
  const pgeo = new THREE.BufferGeometry();
  pgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  pgeo.setAttribute('aOrigin', new THREE.BufferAttribute(aOrigin, 3));
  pgeo.setAttribute('aDir', new THREE.BufferAttribute(aDir, 3));
  pgeo.setAttribute('aParam', new THREE.BufferAttribute(aParam, 4));
  pgeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -3 * r, 0), 10 * r);

  const pmat = new THREE.ShaderMaterial({
    uniforms: {
      uTime,
      uR: { value: r },
      uPixScale,
      uMaxDist: { value: 7.4 * r },
    },
    vertexShader: `
      attribute vec3 aOrigin;
      attribute vec3 aDir;
      attribute vec4 aParam;
      uniform float uTime;
      uniform float uR;
      uniform float uPixScale;
      uniform float uMaxDist;
      varying float vAlpha;
      varying float vKind;
      void main() {
        float life = fract(uTime * aParam.y + aParam.x);
        // 真空膨胀羽：初速高、向外渐减速并扩散（羽流在稀薄太空碰撞动量交换近似）
        float travel = uMaxDist * aParam.w * (1.0 - exp(-2.4 * life)) / (1.0 - exp(-2.4));
        vec3 p = aOrigin + aDir * travel;
        // 横向热弥散（越大越远越散）
        float spread = travel * travel / max(uR, 1e-5) * 0.018;
        p.x += sin(aParam.x * 93.1) * spread;
        p.z += cos(aParam.x * 57.7) * spread;
        p.y += sin(aParam.x * 31.3) * spread * 0.5;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        vKind = aParam.z;
        // 世界空间粒子大小：冰晶尘团较大较虚，硅酸盐颗粒小而亮
        float wSize = uR * (vKind > 0.5 ? 0.011 : 0.022) * (1.25 - 0.65 * life);
        gl_PointSize = clamp(wSize * uPixScale / max(-mv.z, 1e-5), 1.0, 26.0);
        vAlpha = smoothstep(0.0, 0.06, life) * pow(1.0 - life, 1.4) * (vKind > 0.5 ? 0.95 : 0.48);
      }`,
    fragmentShader: `
      varying float vAlpha;
      varying float vKind;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        float soft = smoothstep(0.5, 0.04, d);
        vec3 col = vKind > 0.5 ? vec3(1.0, 0.84, 0.62) : vec3(0.85, 0.95, 1.0);
        gl_FragColor = vec4(col, soft * vAlpha);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(pgeo, pmat);
  pts.frustumCulled = false;
  pts.renderOrder = 15;
  group.add(pts);

  // 更新屏幕投影系数（决定粒子像素大小），由 scene 每帧调用
  group.userData.uTime = uTime;
  group.userData.update = (t, renderer, camera) => {
    uTime.value = t;
    if (renderer && camera) {
      const h = renderer.domElement.clientHeight || 900;
      uPixScale.value = h / (2 * Math.tan((camera.fov * Math.PI / 180) / 2));
    }
  };
  return group;
}
