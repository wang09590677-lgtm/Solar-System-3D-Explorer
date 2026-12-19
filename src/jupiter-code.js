/**
 * 代码版木星（移植自 src/jupiter-view.js）
 *
 * 三层同心球：
 *   1. 主云层（×1.000）—— MeshStandardMaterial + onBeforeCompile 注入流场
 *   2. 程序化卷云薄雾（×1.004）
 *   3. 菲涅尔瑞利辉光（×1.018）
 *
 * 两套流场（都在主云层与薄雾层共用）：
 *   · 13 条纬度带差速刚体滑动 —— 带内无剪切所以始终锐利，带间窄过渡带做丝状交错
 *   · 大红斑差速涡旋 —— 静态螺旋扭转 + 刚体旋转 + 3 相位有界剪切
 *
 * ⚠️⚠️ jGrs 的坐标约定（2026-12-07 修过一次，别再改错）：
 *   入参 uv 是**屏幕（球面）uv，未扣云带偏移**；返回值是**贴图空间 uv（已扣偏移）**。
 *   大红斑中心在屏幕上 = uGrs.x + off/360，在贴图里 = uGrs.x。
 *   曾经传已扣偏移的 uv 又在内部加一次 off ⇒ 中心 = lon + 2×off，
 *   涡旋比大红斑多漂一倍，几分钟后整个从大红斑上滑走去卷无关的云。
 *
 * ⚠️ 与太阳系场景对接：
 *   · 几何体一律**单位半径**，由调用方缩放（太阳系场景的 attachments 机制
 *     每帧按 rVisual 缩放，单位半径建模才能跟着走）。
 *   · 主云层材质是 MeshStandardMaterial，会被场景的 sunLight 正常照亮。
 */

import * as THREE from 'three';

/* ───────────────────────── 物理常数 ───────────────────────── */
const FLATTENING = 0.0649;                  // 木星扁率
const TILT = THREE.MathUtils.degToRad(3.13);

const P_SYS1 = 9.8417;   // 赤道自转周期 9h50m30s（小时）
const P_SYS2 = 9.9278;   // 高纬自转周期 9h55m41s
const P_SYS3 = 9.9249;   // 本体（磁层）自转周期 9h55m30s

// 大红斑：位置与大小由 PIA07782 实测拟合；自转周期约 6 天
const GRS = { lon: 130.7, lat: -18.8, semiLon: 9.5, semiLat: 4.1, periodH: 144 };
const GRS_DEG_PER_H = 360 / GRS.periodH;

/* ───────────────────────── 差速自转：分带刚体滑动 ───────────────────────── */
// 纬度带边界（度）。大红斑占纬度 -22.9° ~ -14.7°，必须完整落在一条带内，
// 所以这一组边界特意让 [-27°, -12°] 成为一条带。
const BAND_EDGES = [-90, -72, -55, -40, -27, -12, -5, 5, 12, 27, 40, 55, 72, 90];
const NB = BAND_EDGES.length - 1;
const SEAM_DEG = 1.3;                         // 带间过渡带半宽（度）

const smooth01 = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
// 相对 System III 的漂移（度/小时）：赤道 System I → 高纬 System II
function diffRateDegPerH(latDeg) {
  const period = P_SYS1 + (P_SYS2 - P_SYS1) * smooth01(Math.abs(latDeg) / 32);
  return (1 / period - 1 / P_SYS3) * 360;
}
const BAND_RATE = [];
for (let i = 0; i < NB; i++) BAND_RATE.push(diffRateDegPerH((BAND_EDGES[i] + BAND_EDGES[i + 1]) / 2));

/**
 * ⭐⭐ 差速演示速度（度/现实秒）—— 2026-12-08 实证后新增
 *
 * 为什么要另开一个「度/秒」参数，而不是继续用倍率：
 *   实测 BAND_RATE 的**真实量级极小**：
 *     · 赤道带（System I） = 0.3066 °/模拟小时
 *     · 极区带（System II）= -0.0106 °/模拟小时（≈0）
 *     · 极区与赤道的速率差 = 0.317 °/模拟小时
 *   独立页 jupiter.html 用的是「时间流速 0.6 模拟小时/现实秒」，
 *   换算成现实速度：
 *     · 赤道带 = 0.3066 × 0.6 = **0.184 °/现实秒**
 *     · 极区带 = -0.0106 × 0.6 = -0.006 °/现实秒
 *     · 两带相对漂移 = **0.19 °/现实秒**
 *   球面直径 180°，若行星在屏幕上占 240 px，则 0.19 °/s ≈ **0.25 px/s**
 *   ⇒ 即使用独立页的全部夸张档位，4 秒也只移动 1 px —— **肉眼不可辨**。
 *
 *   A/B 实测印证（2026-12-08）：
 *     · 有差速（×30）：帧间变化像素 43932
 *     · 无差速（×0） ：帧间变化像素 43833
 *     差异 0.2% ⇒ **画面变化几乎全部来自整体自转，差速滑动完全看不见**。
 *
 *   ⇒ 所以差速必须用**独立的演示速度**表达，而不是倍率。
 *     默认 0.9 °/现实秒 ⇒ 4 秒移动 3.6° ≈ 4.8 px，肉眼可辨；
 *     与真实值（0.19 °/s）相差约 5 倍，量级上仍属"夸张演示"。
 */
const BAND_DIFF_DEMO = 0.9;   // 度/现实秒（演示档）
/** 真实差速（度/现实秒）—— 供 UI 对照显示 */
const BAND_DIFF_REAL = 0.317 * 0.6;   // ≈ 0.19 °/s
/** BAND_RATE 的最大绝对值 —— 归一化用（赤道带 = +1） */
const BAND_RATE_MAX = Math.max(...BAND_RATE.map(Math.abs));

const GRS_BAND = (() => {
  for (let i = 0; i < NB; i++) if (GRS.lat >= BAND_EDGES[i] && GRS.lat < BAND_EDGES[i + 1]) return i;
  return 0;
})();

// 归一化椭圆空间里做旋转时，uv 导数要同步做各向异性旋转
const GRS_K = Math.cos(THREE.MathUtils.degToRad(GRS.lat));           // 经度方向按 cos(lat) 折算成弧长
const GRS_R2 = GRS.semiLon / (2 * GRS_K * GRS.semiLat);              // s2/s1
const GRS_R1 = 1 / GRS_R2;                                           // s1/s2

/* ───────────────────────── 大红斑：差速涡旋 ───────────────────────── */
const SHEAR_AMP = 0.42;                     // 剪切最大幅度（弧度）—— 内核相对外缘领先多少
const TWIST = 1.05;                         // 静态螺旋扭转（弧度 / 单位归一化半径）
const OMEGA0 = 0.55;                        // 刚体旋转取的平均角速度（相对值）
const OMEGA_NORM = 0.45;                    // 剪切剖面归一化（= max|ω - OMEGA0|）

const wrapDeg = (d) => ((d % 360) + 360) % 360;
const wrapRad = (a) => ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);

/* ───────────────────────── 共享 GLSL ───────────────────────── */
const FLOW_GLSL = /* glsl */`
uniform float uBandEdge[${NB + 1}];
uniform float uBandOff[${NB}];
uniform float uSeam;
uniform float uGrsBase;
uniform float uGrsShearPh;
uniform float uGrsShearAmp;
uniform float uGrsOn;
uniform vec4  uGrs;

const float GRS_K  = ${GRS_K.toFixed(5)};
const float GRS_R1 = ${GRS_R1.toFixed(5)};
const float GRS_R2 = ${GRS_R2.toFixed(5)};
const float TWIST  = ${TWIST.toFixed(4)};
const float OMEGA0 = ${OMEGA0.toFixed(4)};
const float OMEGA_NORM = ${OMEGA_NORM.toFixed(4)};

// 角速度剖面（相对值）：内核最快，向外单调衰减
float jOmega(float r) { return 0.16 + 0.84 * exp(-2.3 * r * r); }

float jHash2(vec2 p, float per) {
  p.x = mod(p.x, per);
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
// 经向周期噪声：保证 u=0/1 接缝处连续
float jNoise2(vec2 p, float per) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(jHash2(i, per), jHash2(i + vec2(1.0, 0.0), per), f.x),
             mix(jHash2(i + vec2(0.0, 1.0), per), jHash2(i + vec2(1.0, 1.0), per), f.x), f.y);
}

// 当前纬度所在带与相邻带的经度偏移（度）+ 过渡权重
void jBand(float latDeg, out float offA, out float offB, out float w) {
  float k = 0.0;
  for (int i = 1; i < ${NB}; i++) { if (latDeg >= uBandEdge[i]) k = float(i); }
  float lo = uBandEdge[int(k)];
  float hi = uBandEdge[int(k) + 1];
  float wUp = 1.0 - smoothstep(0.0, uSeam, hi - latDeg);
  float wDn = 1.0 - smoothstep(0.0, uSeam, latDeg - lo);
  float k2 = wUp > wDn ? k + 1.0 : k - 1.0;
  w = max(wUp, wDn);
  offA = uBandOff[int(k)];
  offB = uBandOff[int(clamp(k2, 0.0, float(${NB - 1})))];
}

// 过渡带：把平滑的纬度过渡改成沿流向拉长的丝状交错（湍流剪切带）
float jSeamWeight(float w, float u, float latDeg, float offA, float offB) {
  if (w <= 0.0) return 0.0;
  float n = jNoise2(vec2((u - 0.5 * (offA + offB) / 360.0) * 96.0, latDeg * 1.7), 96.0);
  return smoothstep(0.30, 0.70, w + (n - 0.5) * 0.8);
}

// 大红斑涡旋：静态螺旋扭转 + 刚体旋转 + 3 相位有界剪切。
// ⚠️ 入参 uv 是屏幕 uv（未扣云带偏移），返回值是贴图空间 uv（已扣偏移）。
void jGrs(vec2 uv, float off, out vec2 uv0, out vec2 uv1, out vec2 uv2, out vec3 w3, out float m) {
  float cuS = uGrs.x + off / 360.0;          // 屏幕空间中心
  float cuT = uGrs.x;                        // 贴图空间中心
  vec2 d = vec2((uv.x - cuS) * 360.0 * GRS_K, (uv.y - uGrs.y) * 180.0) / uGrs.zw;
  float r = length(d);
  m = (1.0 - smoothstep(0.96, 1.22, r)) * uGrsOn;
  float shear = (jOmega(r) - OMEGA0) / OMEGA_NORM;
  float tw = TWIST * r;
  float p0 = fract(uGrsShearPh);
  float p1 = fract(uGrsShearPh + 0.3333333);
  float p2 = fract(uGrsShearPh + 0.6666667);
  float w0 = 1.0 - abs(2.0 * p0 - 1.0);
  float w1 = 1.0 - abs(2.0 * p1 - 1.0);
  float w2 = 1.0 - abs(2.0 * p2 - 1.0);
  w3 = vec3(w0, w1, w2) / (w0 + w1 + w2);
  float a0 = uGrsBase + shear * uGrsShearAmp * p0 - tw;
  float a1 = uGrsBase + shear * uGrsShearAmp * p1 - tw;
  float a2 = uGrsBase + shear * uGrsShearAmp * p2 - tw;
  // 采样点反向旋转 → 图案看起来逆时针旋转（南半球反气旋）
  vec2 q0 = vec2(cos(a0) * d.x + sin(a0) * d.y, -sin(a0) * d.x + cos(a0) * d.y) * uGrs.zw;
  vec2 q1 = vec2(cos(a1) * d.x + sin(a1) * d.y, -sin(a1) * d.x + cos(a1) * d.y) * uGrs.zw;
  vec2 q2 = vec2(cos(a2) * d.x + sin(a2) * d.y, -sin(a2) * d.x + cos(a2) * d.y) * uGrs.zw;
  uv0 = vec2(cuT + q0.x / (360.0 * GRS_K), uGrs.y + q0.y / 180.0);
  uv1 = vec2(cuT + q1.x / (360.0 * GRS_K), uGrs.y + q1.y / 180.0);
  uv2 = vec2(cuT + q2.x / (360.0 * GRS_K), uGrs.y + q2.y / 180.0);
}
// 旋转后采样点的 uv 导数（各向异性：归一化空间里 x/y 缩放不同）
vec2 jGrsD(vec2 v, float ang) {
  float c = cos(ang), s = sin(ang);
  return vec2(c * v.x + s * GRS_R2 * v.y, -s * GRS_R1 * v.x + c * v.y);
}
// 该像素的三个相位转角 —— 给导数换算用（mip 选错会糊）
vec3 jGrsAng(vec2 uv, float off) {
  float cu = uGrs.x + off / 360.0;
  vec2 d = vec2((uv.x - cu) * 360.0 * GRS_K, (uv.y - uGrs.y) * 180.0) / uGrs.zw;
  float r = length(d);
  float shear = (jOmega(r) - OMEGA0) / OMEGA_NORM;
  float tw = TWIST * r;
  return vec3(
    uGrsBase + shear * uGrsShearAmp * fract(uGrsShearPh) - tw,
    uGrsBase + shear * uGrsShearAmp * fract(uGrsShearPh + 0.3333333) - tw,
    uGrsBase + shear * uGrsShearAmp * fract(uGrsShearPh + 0.6666667) - tw);
}
`;

const LAYER_VERT = /* glsl */`
uniform mat3 uNormalMat;
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(uNormalMat * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/**
 * 构建代码版木星的三层结构。
 *
 * @param {object} opts
 * @param {THREE.Texture} opts.albedo   反照率贴图（需 wrapS = RepeatWrapping）
 * @param {THREE.Texture} [opts.normal] 法线贴图（NoColorSpace）
 * @returns {{
 *   cloudMat: THREE.MeshStandardMaterial,  // 主云层材质（直接赋给行星 mesh）
 *   hazeMesh: THREE.Mesh,                 // 薄雾层（单位半径 1.004）
 *   rimMesh: THREE.Mesh,                  // 辉光层（单位半径 1.018）
 *   flow: object,                         // 共享 uniform
 *   normalMatUniform: {value: THREE.Matrix3},
 *   advance: (dh:number, gain?:number)=>void,  // 推进气流（模拟小时）
 *   setSeed: (s:number)=>void,
 *   dispose: ()=>void
 * }}
 */
export function buildCodeJupiter(opts) {
  const { albedo, normal } = opts;

  const bandOff = new Float32Array(NB);
  let grsBase = 0;
  let grsShearPh = 0;

  const flow = {
    uBandEdge: { value: new Float32Array(BAND_EDGES) },
    uBandOff: { value: bandOff },
    uSeam: { value: SEAM_DEG },
    uGrsBase: { value: 0 },
    uGrsShearPh: { value: 0 },
    uGrsShearAmp: { value: SHEAR_AMP },
    uGrsOn: { value: 1 },
    uGrs: {
      value: new THREE.Vector4(
        GRS.lon / 360,            // 中心 u（贴图坐标，未滑动）
        0.5 + GRS.lat / 180,      // 中心 v
        GRS.semiLon,              // 半轴（经度，度）
        GRS.semiLat               // 半轴（纬度，度）
      )
    }
  };

  const normalMatUniform = { value: new THREE.Matrix3() };

  /* ── 1. 主云层材质 ── */
  const cloudMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: albedo,
    normalMap: normal || null,
    roughness: 0.85,
    metalness: 0.0
  });
  cloudMat.customProgramCacheKey = () => 'code-jupiter-cloud';

  cloudMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, flow);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vJupUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvJupUv = uv;');

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vJupUv;\n' + FLOW_GLSL)
      .replace('#include <map_fragment>', /* glsl */`
        vec2 jDx = dFdx(vJupUv);
        vec2 jDy = dFdy(vJupUv);
        float jLat = (vJupUv.y - 0.5) * 180.0;
        float jOffA, jOffB, jW;
        jBand(jLat, jOffA, jOffB, jW);
        jW = jSeamWeight(jW, vJupUv.x, jLat, jOffA, jOffB);
        vec2 jUvA = vec2(vJupUv.x - jOffA / 360.0, vJupUv.y);
        vec2 jUvB = vec2(vJupUv.x - jOffB / 360.0, vJupUv.y);
        // ⚠️ jGrs 必须传**未偏移的屏幕 uv**（与 jGrsAng 一致）——
        //    它内部会加一次云带偏移得到大红斑中心；传已偏移的 uv 会让偏移被算两遍，
        //    涡旋会从大红斑上"滑走"（2026-12-07 的 bug）。
        vec2 jG0, jG1, jG2, jH0, jH1, jH2;
        vec3 jGW, jGW2;
        float jM, jM2;
        jGrs(vJupUv, jOffA, jG0, jG1, jG2, jGW, jM);
        jGrs(vJupUv, jOffB, jH0, jH1, jH2, jGW2, jM2);
        #ifdef USE_MAP
          vec4 jCol = mix(textureGrad(map, jUvA, jDx, jDy), textureGrad(map, jUvB, jDx, jDy), jW);
          if (jM > 0.001) {
            vec3 jAngA = jGrsAng(vJupUv, jOffA), jAngB = jGrsAng(vJupUv, jOffB);
            vec4 jRot = textureGrad(map, jG0, jGrsD(jDx, jAngA.x), jGrsD(jDy, jAngA.x)) * jGW.x
                      + textureGrad(map, jG1, jGrsD(jDx, jAngA.y), jGrsD(jDy, jAngA.y)) * jGW.y
                      + textureGrad(map, jG2, jGrsD(jDx, jAngA.z), jGrsD(jDy, jAngA.z)) * jGW.z;
            vec4 jRotB = textureGrad(map, jH0, jGrsD(jDx, jAngB.x), jGrsD(jDy, jAngB.x)) * jGW2.x
                       + textureGrad(map, jH1, jGrsD(jDx, jAngB.y), jGrsD(jDy, jAngB.y)) * jGW2.y
                       + textureGrad(map, jH2, jGrsD(jDx, jAngB.z), jGrsD(jDy, jAngB.z)) * jGW2.z;
            jCol = mix(jCol, mix(jRot, jRotB, jW), jM);
          }
          // 临边昏暗（Minnaert 型）：满相位时盘面边缘明显变暗
          float jMu = clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0);
          jCol.rgb *= mix(1.0, pow(jMu, 0.5), 0.38);
          diffuseColor *= jCol;
        #endif
      `)
      .replace('#include <normal_fragment_maps>', /* glsl */`
        #ifdef USE_NORMALMAP_TANGENTSPACE
          vec3 mapN = mix(textureGrad(normalMap, jUvA, jDx, jDy).xyz, textureGrad(normalMap, jUvB, jDx, jDy).xyz, jW);
          if (jM > 0.001) {
            vec3 jAngA = jGrsAng(vJupUv, jOffA), jAngB = jGrsAng(vJupUv, jOffB);
            vec3 mapNG = textureGrad(normalMap, jG0, jGrsD(jDx, jAngA.x), jGrsD(jDy, jAngA.x)).xyz * jGW.x
                       + textureGrad(normalMap, jG1, jGrsD(jDx, jAngA.y), jGrsD(jDy, jAngA.y)).xyz * jGW.y
                       + textureGrad(normalMap, jG2, jGrsD(jDx, jAngA.z), jGrsD(jDy, jAngA.z)).xyz * jGW.z;
            vec3 mapNB = textureGrad(normalMap, jH0, jGrsD(jDx, jAngB.x), jGrsD(jDy, jAngB.x)).xyz * jGW2.x
                       + textureGrad(normalMap, jH1, jGrsD(jDx, jAngB.y), jGrsD(jDy, jAngB.y)).xyz * jGW2.y
                       + textureGrad(normalMap, jH2, jGrsD(jDx, jAngB.z), jGrsD(jDy, jAngB.z)).xyz * jGW2.z;
            mapN = mix(mapN, mix(mapNG, mapNB, jW), jM);
          }
          mapN = mapN * 2.0 - 1.0;
          mapN.xy *= normalScale;
          normal = normalize(tbn * mapN);
        #endif
      `);
  };
  if (normal) cloudMat.normalScale.set(0.32, 0.32);

  /* ── 2. 程序化卷云薄雾层（×1.004） ── */
  const hazeMat = new THREE.ShaderMaterial({
    uniforms: {
      ...flow,
      uNormalMat: normalMatUniform,
      uSunDir: { value: new THREE.Vector3(0, 0, 1) },
      uOpacity: { value: 0.10 },
      uColor: { value: new THREE.Color(1.0, 0.95, 0.86) },
      uSeed: { value: 0 }
    },
    vertexShader: LAYER_VERT,
    fragmentShader: /* glsl */`
      uniform vec3 uSunDir;
      uniform float uOpacity;
      uniform vec3 uColor;
      uniform float uSeed;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      ${FLOW_GLSL}

      float jHash(vec2 p, float per) {
        p.x = mod(p.x, per);
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float jNoise(vec2 p, float per) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = jHash(i, per);
        float b = jHash(i + vec2(1.0, 0.0), per);
        float c = jHash(i + vec2(0.0, 1.0), per);
        float d = jHash(i + vec2(1.0, 1.0), per);
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      float jFbm(vec2 p, float per) {
        float s = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) { s += a * jNoise(p, per); p *= 2.0; p.y *= 1.0; per *= 2.0; a *= 0.5; }
        return s;
      }
      vec2 jCurl(vec2 p, float per) {
        float e = 0.07;
        float n1 = jFbm(p + vec2(0.0, e), per);
        float n2 = jFbm(p - vec2(0.0, e), per);
        float n3 = jFbm(p + vec2(e, 0.0), per);
        float n4 = jFbm(p - vec2(e, 0.0), per);
        return vec2(n1 - n2, -(n3 - n4)) / (2.0 * e);
      }
      // q：已经按所在纬度带滑动过的 uv
      float jCirrus(vec2 q) {
        // 球面弧长坐标（经度 16 段、纬度按弧长），纬向拉长 → 卷云丝
        vec2 c = vec2(q.x * 16.0, (q.y - 0.5) * 22.0);
        vec2 w = jCurl(c * 0.55 + vec2(uSeed * 0.03, 0.0), 16.0);
        float body = jFbm(c + w * 0.85, 16.0);
        float streak = jFbm(vec2(c.x * 0.5, c.y * 2.6) + w * 0.45, 16.0);
        float v = smoothstep(0.50, 0.78, body * 0.62 + streak * 0.46);
        float lat = abs(q.y - 0.5) * 180.0;
        v *= 1.0 - smoothstep(52.0, 76.0, lat);   // 两极是雾霾，不是卷云
        return v;
      }

      void main() {
        float lat = (vUv.y - 0.5) * 180.0;
        float offA, offB, w;
        jBand(lat, offA, offB, w);
        w = jSeamWeight(w, vUv.x, lat, offA, offB);
        vec2 qA = vec2(vUv.x - offA / 360.0, vUv.y);
        vec2 qB = vec2(vUv.x - offB / 360.0, vUv.y);
        float d = jCirrus(qA);
        if (w > 0.001) d = mix(d, jCirrus(qB), w);
        vec2 g0, g1, g2; vec3 gw; float m;
        jGrs(vUv, offA, g0, g1, g2, gw, m);   // 传屏幕 uv（见 jGrs 的坐标约定）
        if (m > 0.001) {
          float dg = jCirrus(g0) * gw.x + jCirrus(g1) * gw.y + jCirrus(g2) * gw.z;
          d = mix(d, dg, m);
        }

        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        // ⚠️ 收窄受光区间（见辉光层同样的说明）：太阳系场景太阳固定在原点，
        //    木星转到背光侧时，薄雾若仍按宽区间发光会让暗面蒙一层灰。
        float lit = smoothstep(0.0, 0.42, dot(N, uSunDir));
        float mu = clamp(dot(N, V), 0.0, 1.0);
        float limb = mix(1.0, 1.7, pow(1.0 - mu, 2.5));   // 视线越长穿过的薄雾越多
        float a = clamp(d * uOpacity * lit * limb, 0.0, 1.0);
        gl_FragColor = vec4(uColor * lit, a);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false
  });
  const hazeMesh = new THREE.Mesh(new THREE.SphereGeometry(1.004, 128, 96), hazeMat);
  hazeMesh.name = 'code-jupiter-haze';
  hazeMesh.renderOrder = 2;

  /* ── 3. 菲涅尔瑞利辉光层（×1.018） ── */
  const rimMat = new THREE.ShaderMaterial({
    uniforms: {
      uNormalMat: normalMatUniform,
      uSunDir: hazeMat.uniforms.uSunDir,
      uIntensity: { value: 0.45 },
      uWarm: { value: new THREE.Color(1.0, 0.86, 0.66) },
      uCool: { value: new THREE.Color(0.72, 0.84, 1.0) }
    },
    vertexShader: LAYER_VERT,
    fragmentShader: /* glsl */`
      uniform vec3 uSunDir;
      uniform float uIntensity;
      uniform vec3 uWarm;
      uniform vec3 uCool;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float mu = clamp(dot(N, V), 0.0, 1.0);
        float rim = pow(1.0 - mu, 4.0);
        // 外层球半径是 1.018：mu < 0.187 的视线已掠过行星本体，只剩高层大气
        rim *= smoothstep(0.0, 0.26, mu);
        // 只在受光一侧出现，晨昏线处快速衰减
        //
        // ⚠️ 太阳系场景里太阳固定在原点，木星有一半时间处于背光侧。
        //    原来的 lit = smoothstep(-0.10, 0.38, N·L) 衰减区间太宽，
        //    暗面轮廓外仍会留下一圈灰蓝色的"雾环"（看着像蒙了层脏灰）。
        //    这里把区间收窄到 [0.02, 0.45]：只有真正受光的半球才有瑞利辉光。
        float lit = smoothstep(0.02, 0.45, dot(N, uSunDir));
        vec3 col = mix(uWarm, uCool, smoothstep(0.25, 0.95, 1.0 - mu));
        gl_FragColor = vec4(col * rim * lit * uIntensity, 1.0);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const rimMesh = new THREE.Mesh(new THREE.SphereGeometry(1.018, 128, 96), rimMat);
  rimMesh.name = 'code-jupiter-rim';
  rimMesh.renderOrder = 3;

  return {
    cloudMat,
    hazeMesh,
    rimMesh,
    flow,
    normalMatUniform,
    hazeMat,
    rimMat,
    BAND_EDGES,
    BAND_RATE,
    BAND_RATE_MAX,
    BAND_DIFF_DEMO,
    BAND_DIFF_REAL,
    GRS_BAND,
    get bandOff() { return bandOff; },
    /**
     * 推进气流。
     *
     * @param {number} dtSec        现实秒（用于「度/现实秒」量纲的演示速度）
     * @param {number} hoursPerSec  时间流速（模拟小时/现实秒），用于大红斑
     * @param {number} diffDegPerSec 云带差速演示速度（度/现实秒）；<=0 关闭
     * @param {number} grsGain      大红斑涡旋放大倍数
     *
     * ⚠️ 云带差速**不再用倍率**，而是直接给「度/现实秒」——
     *    因为真实差速（0.19 °/s）折算到屏幕只有 0.25 px/s，
     *    任何倍率都救不回来（见 BAND_DIFF_DEMO 注释里的 A/B 实测）。
     */
    advance(dtSec, hoursPerSec = 0.6, diffDegPerSec = BAND_DIFF_DEMO, grsGain = 10) {
      // ── 云带差速：直接按「度/现实秒」推进 ──
      //   每条带的速率 = 真实相对速率归一化后 × 演示速度。
      //   归一化：把 BAND_RATE 除以最大绝对值 → [-1, 1]，
      //   再乘 diffDegPerSec ⇒ 演示速度就是「最快的那条带」的移动速度。
      if (diffDegPerSec > 0) {
        const maxRate = BAND_RATE_MAX;
        for (let i = 0; i < NB; i++) {
          const rate = BAND_RATE[i] / maxRate;      // [-1, 1]，赤道 = +1
          bandOff[i] = wrapDeg(bandOff[i] + rate * diffDegPerSec * dtSec);
        }
      }
      // ── 大红斑涡旋：角速度是「度/模拟小时」，按时间流速推进 ──
      const dh = dtSec * hoursPerSec;                // 模拟小时
      const dDeg = GRS_DEG_PER_H * dh * grsGain;
      grsBase = wrapRad(grsBase + THREE.MathUtils.degToRad(dDeg * OMEGA0));
      const shearRate = THREE.MathUtils.degToRad(dDeg * OMEGA_NORM);
      if (shearRate > 1e-9) grsShearPh = (grsShearPh + shearRate / SHEAR_AMP) % 1;
      flow.uGrsBase.value = grsBase;
      flow.uGrsShearPh.value = grsShearPh;
    },
    setSeed(s) { hazeMat.uniforms.uSeed.value = s; },
    /** 太阳方向（世界空间单位向量）—— 薄雾与辉光层受光用 */
    setSunDir(v) { hazeMat.uniforms.uSunDir.value.copy(v); },
    reset() {
      grsBase = 0; grsShearPh = 0; bandOff.fill(0);
      flow.uGrsBase.value = 0; flow.uGrsShearPh.value = 0;
    },
    dispose() {
      cloudMat.dispose(); hazeMat.dispose(); rimMat.dispose();
      hazeMesh.geometry.dispose(); rimMesh.geometry.dispose();
    },
  };
}

export { GRS, BAND_EDGES, NB, FLATTENING, TILT, BAND_DIFF_DEMO, BAND_DIFF_REAL };
