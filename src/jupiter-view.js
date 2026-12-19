/**
 * 木星写实 3D 模型（three.js r160）
 *
 * 结构：
 *   内层  主云层   —— MeshStandardMaterial（roughness 0.85）+ NASA 卡西尼全球图 + 微弱法线
 *                     onBeforeCompile 注入「分带差速自转 + 大红斑逆时针自转」
 *   中层  薄雾层   —— 半径 ×1.004，程序化 curl-noise 卷云，低不透明度
 *   外层  辉光层   —— 半径 ×1.018，菲涅尔边缘散射（暖白→蓝白），只在受光侧出现
 *
 * 坐标/纹理约定（已核对）：
 *   SphereGeometry 的 u 向右（从外面看）、uv.y=1 在北极；贴图 flipY=true，
 *   所以贴图「上北下南、左西右东」与观测一致，木星顺行自转 = 表面向右（东）移动。
 *
 * 动态细节为什么这么做（踩过的坑）：
 *   最初用 flow-map（双相位 UV 流场）做差速自转和大红斑旋转。它的两个相位永远相差半个
 *   周期，叠加后是「宽度 ≈ 单周期位移」的永久模糊 —— 想让云团走 20° 就得把云带糊掉 20°。
 *   所以单周期位移只能设到 2~6°，结果是云团走一点点就淡出重置，看起来是原地闪烁而不是流动。
 *   现在改成：
 *     差速自转 = 分带刚体滑动：每条纬度带整体滑动，偏移量无限累加（绕行星一周无缝），
 *               带内没有剪切 → 云涡边缘始终锐利；带间用 1.3° 窄过渡带做丝状交错混合。
 *     大红斑   = 不回绕的刚体旋转：角度按 2π 取模，永远不产生剪切缠卷；核心旋转、
 *               外缘与未旋转的采样做交叉淡入。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';

/* ───────────────────────── 物理参数 ───────────────────────── */
const R = 1;                                  // 场景单位 = 1 个赤道半径
const FLATTENING = 0.0649;                    // 木星扁率（赤道半径 71492 km / 极半径 66854 km）
const TILT = THREE.MathUtils.degToRad(3.13);  // 自转轴倾角

const P_SYS1 = 9.8417;   // 赤道自转周期 9h50m30s（小时）
const P_SYS2 = 9.9278;   // 高纬自转周期 9h55m41s
const P_SYS3 = 9.9249;   // 本体（磁层）自转周期 9h55m30s —— 整球刚体自转用它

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
const bandOff = new Float32Array(NB);         // 每条带的累计经度偏移（度），每帧 wrap 到 [0,360)

// 大红斑所在带（相机跟随要用）
const GRS_BAND = (() => {
  for (let i = 0; i < NB; i++) if (GRS.lat >= BAND_EDGES[i] && GRS.lat < BAND_EDGES[i + 1]) return i;
  return 0;
})();

// 归一化椭圆空间里做旋转时，uv 导数要同步做各向异性旋转
const GRS_K = Math.cos(THREE.MathUtils.degToRad(GRS.lat));           // 经度方向按 cos(lat) 折算成弧长
const GRS_R2 = GRS.semiLon / (2 * GRS_K * GRS.semiLat);              // s2/s1
const GRS_R1 = 1 / GRS_R2;                                           // s1/s2

/* ───────────────────────── 大红斑：差速涡旋 ───────────────────────── */
// 真实大红斑是差速涡旋：内核转得快、外缘慢，环间剪切把云团拉成螺旋臂。
// 原来整块贴图绕中心刚体旋转 —— 看起来像"转贴纸"，不是涡流。
//
// 拆成三部分（缺一不可）：
//   1. 静态螺旋扭转 TWIST·r      —— 把径向特征拧成拖尾螺旋臂（不随时间变 → 不缠绕）
//   2. 刚体旋转 uGrsBase          —— 整体逆时针转，角度按 2π 取模 → 永远锐利
//   3. 有界剪切 uGrsShearAmp      —— 内快外慢的差速。用 3 相位流场实现：每个相位的
//      位移 = 剪切剖面 × 幅度 × fract(相位)，相位间交叉淡入。
//      为什么不直接让各半径按不同角速度无限累加：剪切会无限增长，把纹理缠成无限细的
//      螺旋（糊掉）。为什么不用同心环：环间接缝是同心椭圆，一眼就假。
//      3 相位流场的重影间距 = 幅度/3，且重影方向**沿流向**（被螺旋臂吸收），
//      比环接缝自然得多。
const SHEAR_AMP = 0.42;                     // 剪切最大幅度（弧度）—— 内核相对外缘领先多少
const TWIST = 1.05;                         // 静态螺旋扭转（弧度 / 单位归一化半径）—— 拖尾螺旋臂
const OMEGA0 = 0.55;                        // 刚体旋转取的平均角速度（相对值）
const OMEGA_NORM = 0.45;                    // 剪切剖面归一化（= max|ω - OMEGA0|）
const SHEAR_PHASES = 3;
let grsBase = 0;                            // 刚体转角（弧度），按 2π 取模
let grsShearPh = 0;                         // 剪切相位 0..1

/** 角速度剖面（相对值）：内核最快，向外单调衰减 */
function omegaProfile(r) {
  return 0.16 + 0.84 * Math.exp(-2.3 * r * r);   // r=0 → 1.00，r=0.5 → 0.63，r=1 → 0.24
}

/* ───────────────────────── 渲染器 / 场景 ───────────────────────── */
const params = new URLSearchParams(location.search);
/* 自包含单文件版（jupiter-standalone.html）会把贴图转成 blob: URL 注入这里；
   普通服务版没有这个对象，走下面的相对路径。 */
const ASSETS = globalThis.__JUP_ASSETS || null;
const container = document.getElementById('viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05060a);

const camera = new THREE.PerspectiveCamera(28, window.innerWidth / window.innerHeight, 0.05, 600);
camera.position.set(0, 0.35, 4.9);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 1.25;
controls.maxDistance = 14;
controls.enablePan = true;

/* ───────────────────────── 星空背景 ───────────────────────── */
{
  const loader = new THREE.TextureLoader();
  loader.load(ASSETS ? ASSETS.stars : './textures/2k_stars_milky_way.jpg', (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.mapping = THREE.EquirectangularReflectionMapping;
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(260, 48, 24),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, depthWrite: false, toneMapped: false })
    );
    sky.material.color.setScalar(0.55);
    sky.renderOrder = -10;
    scene.add(sky);
  });
}

/* ───────────────────────── 层级：倾角 → 扁率 → 自转 ───────────────────────── */
const tiltGroup = new THREE.Group();
tiltGroup.rotation.z = TILT;
scene.add(tiltGroup);

const oblGroup = new THREE.Group();
oblGroup.scale.set(1, 1 - FLATTENING, 1);
tiltGroup.add(oblGroup);

const spinner = new THREE.Group();   // 刚体自转（System III）
oblGroup.add(spinner);

const SEG_W = 256, SEG_H = 128;

/* ───────────────────────── 共享 uniform ───────────────────────── */
const flow = {
  uBandEdge: { value: new Float32Array(BAND_EDGES) },   // 纬度带边界（度）
  uBandOff: { value: bandOff },                          // 每条带的累计经度偏移（度）
  uSeam: { value: SEAM_DEG },
  uGrsBase: { value: 0 },                               // 刚体转角（弧度，按 2π 取模）
  uGrsShearPh: { value: 0 },                            // 剪切相位 0..1
  uGrsShearAmp: { value: SHEAR_AMP },                   // 剪切幅度（弧度）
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

const sunDir = new THREE.Vector3(0, 0, 1);
const sunUniform = { value: sunDir };
const normalMatUniform = { value: new THREE.Matrix3() };

/* 分带滑动 + 大红斑旋转（内层与薄雾层共用） */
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

// 过渡带：把平滑的纬度过渡改成沿流向拉长的丝状交错 —— 相当于一条湍流剪切带，
// 而不是一条笔直的模糊线。噪声以两条带偏移量的平均速度平移。
float jSeamWeight(float w, float u, float latDeg, float offA, float offB) {
  if (w <= 0.0) return 0.0;
  float n = jNoise2(vec2((u - 0.5 * (offA + offB) / 360.0) * 96.0, latDeg * 1.7), 96.0);
  return smoothstep(0.30, 0.70, w + (n - 0.5) * 0.8);
}

// 大红斑涡旋：静态螺旋扭转 + 刚体旋转 + 3 相位有界剪切。
//   uv0/uv1/uv2  三个剪切相位的采样点；w3 三个相位的权重（和为 1）；m 涡旋整体权重（外缘淡出）
// 位移 = 剪切剖面 × 幅度 × fract(相位)，相位间交叉淡入 → 平均位移恒为半个幅度（连续单向漂移）。
//
// ⚠️ 坐标约定（改错过一次，务必保持）：
//   入参 uv 是**屏幕（球面）uv，未扣云带偏移**；返回值是**贴图空间 uv（已扣偏移）**。
//   大红斑中心在屏幕上 = uGrs.x + off/360，在贴图里 = uGrs.x（贴图上它永远不动，是云带在滑）。
//   早先版本入参传的是已扣偏移的 uv，中心又加了一次 off → 涡旋中心 = lon + 2×off，
//   比大红斑多漂一倍，几分钟后整个涡旋就从大红斑上滑走、去卷旁边无关的云。
void jGrs(vec2 uv, float off, out vec2 uv0, out vec2 uv1, out vec2 uv2, out vec3 w3, out float m) {
  float cuS = uGrs.x + off / 360.0;          // 屏幕空间中心
  float cuT = uGrs.x;                        // 贴图空间中心
  vec2 d = vec2((uv.x - cuS) * 360.0 * GRS_K, (uv.y - uGrs.y) * 180.0) / uGrs.zw;
  float r = length(d);
  m = (1.0 - smoothstep(0.96, 1.22, r)) * uGrsOn;
  // 剪切剖面：内核角速度高于平均值 → 正（领先），外缘低于平均 → 负（滞后）
  float shear = (jOmega(r) - OMEGA0) / OMEGA_NORM;
  // 静态螺旋扭转：采样角随半径线性增加 → 径向特征被拧成拖尾螺旋臂
  float tw = TWIST * r;
  // 3 相位：相位两两相差 1/3，三角权重交叉淡入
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

/* ───────────────────────── 内层：主云层 ───────────────────────── */
const cloudGeo = new THREE.SphereGeometry(R, SEG_W, SEG_H);
const cloudMat = new THREE.MeshStandardMaterial({
  color: 0xffffff,
  roughness: 0.85,
  metalness: 0.0
});
cloudMat.customProgramCacheKey = () => 'jupiter-cloud-bands';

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
      // 大红斑涡旋：两次调用（每条纬度带各一次），每次给出 3 个剪切相位的采样点
      vec2 jG0, jG1, jG2, jH0, jH1, jH2;
      vec3 jGW, jGW2;
      float jM, jM2;
      // 注意：jGrs 必须传**未偏移的屏幕 uv**（与 jGrsAng 一致）—— 它内部会加一次云带偏移
      // 得到大红斑中心；传已偏移的 uv 会让偏移被算两遍，涡旋会从大红斑上"滑走"。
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
        // 临边昏暗：气态行星在满相位时盘面边缘明显变暗（Minnaert 型）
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

const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
spinner.add(cloudMesh);

/* ───────────────────────── 中层：程序化卷云薄雾 ───────────────────────── */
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

const hazeMat = new THREE.ShaderMaterial({
  uniforms: {
    ...flow,
    uNormalMat: normalMatUniform,
    uSunDir: sunUniform,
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
      float lit = smoothstep(-0.08, 0.40, dot(N, uSunDir));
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
const hazeMesh = new THREE.Mesh(new THREE.SphereGeometry(R * 1.004, SEG_W, SEG_H), hazeMat);
hazeMesh.renderOrder = 2;
spinner.add(hazeMesh);

/* ───────────────────────── 外层：菲涅尔大气辉光 ───────────────────────── */
const rimMat = new THREE.ShaderMaterial({
  uniforms: {
    uNormalMat: normalMatUniform,
    uSunDir: sunUniform,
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
      // 外层球半径是 1.018：mu < 0.187 的视线已经掠过行星本体，只剩高层大气，
      // 这里让它向外逐渐淡出，否则会在轮廓外留下一圈生硬的灰环
      rim *= smoothstep(0.0, 0.26, mu);
      // 只在受光一侧出现，晨昏线处快速衰减（高层大气的散射不会出现在夜侧）
      float lit = smoothstep(-0.10, 0.38, dot(N, uSunDir));
      vec3 col = mix(uWarm, uCool, smoothstep(0.25, 0.95, 1.0 - mu));
      gl_FragColor = vec4(col * rim * lit * uIntensity, 1.0);
      #include <colorspace_fragment>
    }
  `,
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending
});
const rimMesh = new THREE.Mesh(new THREE.SphereGeometry(R * 1.018, SEG_W, SEG_H), rimMat);
rimMesh.renderOrder = 3;
spinner.add(rimMesh);

/* ───────────────────────── 光照 ───────────────────────── */
const sun = new THREE.DirectionalLight(0xffffff, Math.PI);   // 强度 π → 正入射处亮度 = 反照率
scene.add(sun);
scene.add(sun.target);
const ambient = new THREE.AmbientLight(0xffffff, 0.012);     // 夜侧接近全黑
scene.add(ambient);

const _sunEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _sunOff = new THREE.Vector3();
/**
 * 太阳方向。
 *  · 关闭「太阳跟随镜头」：方位角/高度角是固定的宇宙坐标（真实相位，可看晨昏线）。
 *  · 打开「太阳跟随镜头」：太阳方位 = 镜头方位 + 方位角滑块（滑块变成「相对镜头的偏角」），
 *    这样无论镜头怎么转、行星转到哪，可见半球永远受光 —— 否则镜头跟着大红斑转到背光面就全黑。
 */
function updateSun() {
  const az = THREE.MathUtils.degToRad(+ui.sun.value);
  const el = THREE.MathUtils.degToRad(+ui.sunEl.value);
  if (ui.sunFollow.checked) {
    const camAz = Math.atan2(camera.position.x, camera.position.z);
    const a = camAz + az;
    sunDir.set(Math.sin(a) * Math.cos(el), Math.sin(el), Math.cos(a) * Math.cos(el)).normalize();
  } else {
    sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
  }
  sun.position.copy(sunDir).multiplyScalar(20);
  sun.intensity = Math.PI * ui.exp.value;
}

/* ───────────────────────── 贴图加载 ───────────────────────── */
const ui = {
  speed: document.getElementById('c-speed'),
  autoSpin: document.getElementById('c-autospin'),
  lon: document.getElementById('c-lon'),
  diff: document.getElementById('c-diff'),
  diffGain: document.getElementById('c-diffgain'),
  grs: document.getElementById('c-grs'),
  grsGain: document.getElementById('c-grsgain'),
  follow: document.getElementById('c-follow'),
  cloud: document.getElementById('c-cloud'),
  haze: document.getElementById('c-haze'),
  hazeOp: document.getElementById('c-hazeop'),
  rim: document.getElementById('c-rim'),
  rimOp: document.getElementById('c-rimop'),
  normal: document.getElementById('c-normal'),
  sun: document.getElementById('c-sun'),
  sunEl: document.getElementById('c-sunel'),
  sunFollow: document.getElementById('c-sunfollow'),
  exp: document.getElementById('c-exp')
};

const maxTex = renderer.capabilities.maxTextureSize;
const want8k = params.get('tex') !== '4k' && maxTex >= 8192;
const albedoURL = ASSETS
  ? (want8k ? ASSETS.albedo8k : ASSETS.albedo4k)
  : `./textures/jupiter/jupiter_albedo_${want8k ? '8k' : '4k'}.jpg`;
document.getElementById('i-tex').textContent = want8k ? '8192×4096（8K）' : `4096×2048（4K，GPU 上限 ${maxTex}）`;

const statusEl = document.getElementById('loading-status');
const fillEl = document.getElementById('load-fill');
const texLoader = new THREE.TextureLoader();
const aniso = renderer.capabilities.getMaxAnisotropy();

function loadTex(url, onDone) {
  return new Promise((resolve) => {
    texLoader.load(url, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.anisotropy = aniso;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      onDone(tex);
      resolve(true);
    }, (e) => {
      if (e.total) fillEl.style.width = (100 * e.loaded / e.total).toFixed(0) + '%';
    }, () => resolve(false));
  });
}

let ready = false;
Promise.all([
  loadTex(albedoURL, (t) => { cloudMat.map = t; cloudMat.needsUpdate = true; }),
  loadTex(ASSETS ? ASSETS.normal : './textures/jupiter/jupiter_normal_4k.jpg', (t) => {
    t.colorSpace = THREE.NoColorSpace;
    cloudMat.normalMap = t;
    cloudMat.needsUpdate = true;
  })
]).then(() => {
  cloudMat.normalScale.set(0.32, 0.32);
  fillEl.style.width = '100%';
  statusEl.textContent = '就绪';
  ready = true;
  setTimeout(() => document.getElementById('loading').classList.add('hide'), 120);
  // ?view=grs|full|north|south|limb 直接进对应视角（跳过补间，方便直接观测）
  const v = params.get('view');
  if (v) {
    setView(v);
    if (tween) {
      const target = typeof tween.to === 'function' ? tween.to() : tween.to;
      camera.position.copy(target);
      tween = null;
    }
  }
});

/* ───────────────────────── 交互 ───────────────────────── */
const setVal = (id, v) => { document.getElementById(id).textContent = v; };

function syncUI() {
  setVal('v-speed', (+ui.speed.value).toFixed(1) + ' h/s');
  setVal('v-lon', (+ui.lon.value).toFixed(1) + '°');
  setVal('v-diffgain', '×' + ui.diffGain.value);
  setVal('v-grsgain', '×' + ui.grsGain.value);
  setVal('v-hazeop', (+ui.hazeOp.value).toFixed(2));
  setVal('v-rimop', (+ui.rimOp.value).toFixed(2));
  setVal('v-normal', (+ui.normal.value).toFixed(2));
  setVal('v-sun', ui.sun.value + '°');
  setVal('v-sunel', ui.sunEl.value + '°');
  setVal('v-exp', (+ui.exp.value).toFixed(2));
  document.getElementById('l-sun').textContent = ui.sunFollow.checked ? '太阳偏角（相对镜头）' : '太阳方位角';

  flow.uGrsOn.value = ui.grs.checked ? 1 : 0;
  cloudMesh.visible = ui.cloud.checked;
  hazeMesh.visible = ui.haze.checked;
  rimMesh.visible = ui.rim.checked;
  hazeMat.uniforms.uOpacity.value = +ui.hazeOp.value;
  rimMat.uniforms.uIntensity.value = +ui.rimOp.value;
  cloudMat.normalScale.set(+ui.normal.value, +ui.normal.value);
  updateSun();
}
Object.values(ui).forEach((el) => el.addEventListener('input', syncUI));

let paused = false;
document.getElementById('b-pause').addEventListener('click', (e) => {
  paused = !paused;
  e.currentTarget.textContent = paused ? '继续' : '暂停';
  e.currentTarget.classList.toggle('on', paused);
});

let simHours = 0;
let spinAuto = 0;          // 自动自转累计角（弧度）—— 默认不推进，只有勾选「自动自转」才走
let manualLon = 0;         // 用户手动转角（度）
let seed = 0;
let rigidOn = true;        // 调试：关掉后只剩 UV 流场，便于单独验证差速自转
let SPIN0 = 0;             // 初始相位（下面会算成「大红斑在可见面中央偏左」）
let holdDir = 0;           // 按住「向西/向东」时的持续转向（-1 / 0 / +1）
let followLonRef = 0;      // 开启镜头锁定那一刻的手动转角（之后不跟手动转角走）
document.getElementById('b-reset').addEventListener('click', () => {
  simHours = 0; spinAuto = 0; grsBase = 0; grsShearPh = 0; bandOff.fill(0);
});

const wrapDeg = (d) => ((d % 360) + 360) % 360;
const wrapRad = (a) => ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
const bodyAngle = () => SPIN0 + spinAuto + THREE.MathUtils.degToRad(manualLon);

/* 视角 */
const tmpV = new THREE.Vector3();
/** 指定刚体转角 angleY（弧度）与带偏移 offDeg 时，大红斑中心的世界方向 */
function grsDirAngle(out, angleY, offDeg) {
  const phi = (GRS.lon / 360 + offDeg / 360) * Math.PI * 2;
  const theta = THREE.MathUtils.degToRad(90 - GRS.lat);
  out.set(-Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta));
  const keep = spinner.rotation.y;
  spinner.rotation.y = angleY;
  spinner.updateWorldMatrix(true, false);
  out.applyMatrix4(spinner.matrixWorld).normalize();
  spinner.rotation.y = keep;
  return out;
}
/** 大红斑当前真实世界方向（含手动转角与云带漂移） */
function grsWorldDir(out) {
  return grsDirAngle(out, bodyAngle(), bandOff[GRS_BAND]);
}

let tween = null;

/* 初始相位：让大红斑一打开就落在可见面中央偏左约 25°。
   不这样做的话，t=0 时它可能在背面，用户打开页面根本看不到。 */
{
  const want = new THREE.Vector3(0, 0.35, 4.9).normalize()
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(-25));
  const v = new THREE.Vector3();
  let best = -2;
  for (let d = 0; d < 360; d += 0.25) {
    const a = THREE.MathUtils.degToRad(d);
    const dot = grsDirAngle(v, a, 0).dot(want);
    if (dot > best) { best = dot; SPIN0 = a; }
  }
  spinner.rotation.y = bodyAngle();
}

function setView(name) {
  const dist = camera.position.length();
  let to;
  if (name === 'grs') {
    // 目标随云带漂移实时重算，否则算完再漂过去就偏了
    to = () => grsWorldDir(new THREE.Vector3()).multiplyScalar(2.6);
  } else if (name === 'north') {
    to = new THREE.Vector3(0.0, 2.9, 1.1);
  } else if (name === 'south') {
    to = new THREE.Vector3(0.0, -2.9, 1.1);
  } else if (name === 'limb') {
    ui.sunFollow.checked = false;      // 晨昏线必须用固定太阳
    syncUI();
    updateSun();
    to = sunDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(118)).multiplyScalar(3.5);
  } else {
    to = new THREE.Vector3(0, 0.35, 4.9);
  }
  tween = { from: camera.position.clone(), to, t: 0, dist };
  ui.follow.checked = name === 'grs';
  if (name === 'grs') { ui.follow.dataset.view = 'grs'; followLonRef = manualLon; }
}

/* ───────────────────────── 手动转动 ───────────────────────── */
function setManualLon(deg) {
  manualLon = wrapDeg(deg);
  ui.lon.value = manualLon;
  setVal('v-lon', manualLon.toFixed(1) + '°');
}
ui.lon.addEventListener('input', () => setManualLon(+ui.lon.value));
ui.follow.addEventListener('change', () => { followLonRef = manualLon; });

// 按住「向西 / 向东」持续转（松手停）
const bindHold = (id, dir) => {
  const el = document.getElementById(id);
  const stop = () => { if (holdDir === dir) holdDir = 0; };
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); holdDir = dir; });
  el.addEventListener('pointerup', stop);
  el.addEventListener('pointerleave', stop);
  el.addEventListener('pointercancel', stop);
};
bindHold('b-west', -1);
bindHold('b-east', +1);

// 键盘 ← →（焦点在滑块上时不拦截，让滑块自己处理）
window.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  e.preventDefault();
  setManualLon(manualLon + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1 : 5));
});

// 「转到大红斑」：只转行星（不动镜头），把大红斑转到正对镜头
document.getElementById('b-facegrs').addEventListener('click', () => {
  const camDir = camera.position.clone().normalize();
  const v = new THREE.Vector3();
  let best = -2, bestLon = manualLon;
  for (let d = 0; d < 360; d += 0.25) {
    const dot = grsDirAngle(v, SPIN0 + spinAuto + THREE.MathUtils.degToRad(d), bandOff[GRS_BAND]).dot(camDir);
    if (dot > best) { best = dot; bestLon = d; }
  }
  setManualLon(bestLon);
  followLonRef = manualLon;
});

document.querySelectorAll('[data-view]').forEach((b) => {
  b.addEventListener('click', () => setView(b.dataset.view));
});

/* ───────────────────────── 主循环 ───────────────────────── */
const clock = new THREE.Clock();
const timeEl = document.getElementById('i-time');

function advance(dh) {
  simHours += dh;
  if (ui.autoSpin.checked) spinAuto += (dh / P_SYS3) * Math.PI * 2;   // 顺行自转：表面向东（右）移动
  if (ui.diff.checked) {
    const g = +ui.diffGain.value;
    for (let i = 0; i < NB; i++) bandOff[i] = wrapDeg(bandOff[i] + BAND_RATE[i] * dh * g);
  }
  if (ui.grs.checked) {
    // 差速涡旋 = 刚体旋转（平均角速度）+ 有界剪切（内快外慢，3 相位流场）
    const g = +ui.grsGain.value;
    const dDeg = GRS_DEG_PER_H * dh * g;                       // 中心角速度对应的角度增量
    grsBase = wrapRad(grsBase + THREE.MathUtils.degToRad(dDeg * OMEGA0));
    // 剪切相位：一个周期内中心比平均多转 SHEAR_AMP 弧度
    const shearRate = THREE.MathUtils.degToRad(dDeg * OMEGA_NORM);   // 弧度/帧（最大剪切速率）
    if (shearRate > 1e-9) grsShearPh = (grsShearPh + shearRate / SHEAR_AMP) % 1;
  }
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.2);

  if (ready && !paused) {
    advance(dt * (+ui.speed.value));         // 模拟小时
    seed += dt;
  }
  if (holdDir !== 0) setManualLon(manualLon + holdDir * 40 * dt);   // 按住时 40°/s
  spinner.rotation.y = rigidOn ? bodyAngle() : 0;
  flow.uGrsBase.value = grsBase;
  flow.uGrsShearPh.value = grsShearPh;

  hazeMat.uniforms.uSeed.value = seed;

  if (tween) {
    tween.t = Math.min(1, tween.t + dt / 0.9);
    const k = tween.t * tween.t * (3 - 2 * tween.t);
    const target = typeof tween.to === 'function' ? tween.to() : tween.to;
    camera.position.lerpVectors(tween.from, target, k);
    if (tween.t >= 1) tween = null;
  } else if (ui.follow.checked) {
    // 镜头锁定大红斑：只抵消云带漂移（和自动自转），**不跟手动转角**——
    // 否则你一转行星镜头就跟着转，看起来像没转。
    // 保持镜头到球心的距离不变；系数按 dt 换算成与帧率无关。
    const d = camera.position.length();
    grsDirAngle(tmpV, SPIN0 + spinAuto + THREE.MathUtils.degToRad(followLonRef), bandOff[GRS_BAND]);
    const k = 1 - Math.exp(-dt * 10);
    camera.position.lerp(tmpV, k).setLength(d);
  }
  controls.target.set(0, 0, 0);
  controls.update();
  if (ui.sunFollow.checked) updateSun();   // 镜头在动 → 太阳跟着走

  spinner.updateWorldMatrix(true, false);
  normalMatUniform.value.getNormalMatrix(cloudMesh.matrixWorld);

  timeEl.textContent = simHours.toFixed(1) + ' h（' + (simHours / P_SYS3).toFixed(2) + ' 圈）';
  renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

syncUI();
animate();

/* 调试钩子（截图验证用） */
window.__jupiter = {
  THREE, scene, camera, renderer, controls,
  cloudMesh, hazeMesh, rimMesh, cloudMat, hazeMat, rimMat, flow,
  bandOff, BAND_EDGES, BAND_RATE, GRS_BAND,
  get simHours() { return simHours; },
  get grsAngleDeg() { return THREE.MathUtils.radToDeg(grsBase); },
  get grsShearPh() { return grsShearPh; },
  get manualLon() { return manualLon; },
  get spinAutoDeg() { return THREE.MathUtils.radToDeg(spinAuto); },
  setManualLon,
  /** 气流时间跳到 h 小时（只推进云带滑动与大红斑转角，不动行星本体转角） */
  setTime(h) {
    const keep = spinAuto;
    simHours = 0; grsBase = 0; grsShearPh = 0; bandOff.fill(0);
    advance(h);
    spinAuto = keep;
    spinner.rotation.y = rigidOn ? bodyAngle() : 0;
  },
  setRigid(on) { rigidOn = !!on; spinner.rotation.y = rigidOn ? bodyAngle() : 0; },
  grsWorldDir, grsDirAngle,
  setView
};
