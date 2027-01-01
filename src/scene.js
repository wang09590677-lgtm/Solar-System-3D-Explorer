/**
 * 场景图核心：太阳系 3D 构建
 *
 * 尺度策略（关键设计）
 * ────────────────────
 * 真实太阳系有两组极端尺度：
 *   尺寸：太阳直径 1,391,400 km  vs  海卫八直径 420 km   → 相差 3300 倍
 *   距离：地球 1 AU              vs  旅行者1号 165 AU     → 相差 165 倍
 * 若严格 1:1，屏幕上一个像素装不下地球，海王星轨道要开几千公里视场。
 *
 * 因此采用「双通道缩放」：
 *   1. 距离通道 distScale：把 AU 映射到场景单位。对内行星用幂次压缩，
 *      保证水星与地球的间距可辨；外行星保持近似线性，保留海王星远景感。
 *   2. 尺寸通道 sizeScale：把 km 半径映射到场景单位。保留严格单调比例，
 *      但用幂函数拉伸小端，使水星/卫星仍可辨识。
 *
 * 用户可切换 mode：
 *   'observed'（默认）—— 视觉友好，比例关系仍然成立且可见
 *   'true'          —— 严格真实比例，用于理解尺度之残酷
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/GLTFLoader.js';
// DRACOLoader 不在 three.module.js 里，是独立的 addon。
// 本项目用的是从「ISS_照片写实版.html」里提取并改写成 ES module 的版本
// （vendor/DRACOLoader.js + vendor/draco/draco_decoder.{js,wasm}），
// 只有 ISS 的外部 GLB 用到 Draco 解压。
import { DRACOLoader } from '../vendor/DRACOLoader.js';
import { KTX2Loader } from '../vendor/loaders/KTX2Loader.js';
import { PLANETS, SUN, MOONS, SPACECRAFT, DWARF_PLANETS, SPACECRAFT_ROUTES, AU_KM } from './data.js';
import {
  makeEarthClouds, makeBandedFlowMaterial,
  makeNightLights, makePolarVortex, makeAsteroidTwinkle,
  makeAtmosphereLayer, applySoftTerminator,
  makeEarthCloudShell, makeEarthNightMapLights, makeMarsIceClouds, applyNightSideGate,
  applyEarthCloudShadows,
  makeEnceladusPlumes,
} from './dynamics.js';
import { makeSpacecraftModel } from './spacecraft-models.js';
import { buildCodeSun } from './sun-code.js';
import { generateEarthCloudMap } from './earth-clouds.js';
import { buildCodeJupiter } from './jupiter-code.js';
import { buildSaturnRing } from './saturn-ring.js';
import { LAUNCH_SITES, realPlanetPosition, launchSiteHelio, eventPosition, moonOffset } from './ephemeris.js';
import { SPACECRAFT_EVENTS, BODY_RADIUS_KM } from './spacecraft-events.js';
import { STATION_ORBITS, propagateStation, EARTH_RADIUS_KM } from './leo-orbit.js';
import { lang } from './i18n.js';

export const SCENE_UNITS_PER_AU = 100; // 1 AU = 100 场景单位（海王星轨道 ≈ 3000）

/** 复用的临时向量（避免每帧 new 产生 GC 抖动） */
const _tmpSunDir = new THREE.Vector3();

/**
 * 卫星轨道放大系数。
 * 真实比例下，月球轨道半径是地球半径的 60 倍、火卫一只有 1.35 倍。
 * 若直接 1:1 画，火卫一会埋进火星里，月球则跑到很远。
 * 用统一增益压缩这段极端差异，同时保持卫星之间的相对次序与大致比例。
 */
/**
 * 卫星轨道半径的压缩系数（相对母星半径 × 真实轨道比）。
 *
 * ⚠️⚠️ 这个系数与卫星**渲染半径**的刻度必须配套考虑（2026-12-01 定案）：
 *
 *   卫星轨道 = 母星 rVisual × (a / r_parent) × MOON_ORBIT_GAIN
 *   卫星半径 = 母星 rVisual × (r_moon / r_parent) / MOON_REF_RATIO × MOON_PX_RATIO
 *
 *   两者的"半径比"都是相对母星的，所以只要两者都用**真实比例**，
 *   卫星在轨道上的角位置就和真实完全一致 —— 不会出现
 *   「卫星埋在母星里」或「卫星跑到轨道外」。
 *
 *   ⭐⭐ 2026-12-15 改回 1.0（用户反馈「月亮距离地球这么远」）：
 *     0.5 曾是我按旧口径（月球按 27% 地球半径画）估的「压一半刚好不重叠」，
 *     但真去量：地球 r=3，月球 r=0.818（其实远小于旧估算的 27%），
 *     轨道 30R=90 单位 ⇒ 月球到地球的间隙有 90-3-0.8 ≈ 86 单位，肉眼就是
 *     「月亮离地球老远」，而且这个 30 倍本身也不符合真实 60 倍。
 *     ⇒ 恢复真实比例：月球轨道 = 64.6×3 ≈ 194 单位；与 0.818 的月球仍不重叠
 *       （间隙 190 单位），并且「用距离测量量地球→月球」现在能对上真实 38.4 万 km。
 */
const MOON_ORBIT_GAIN = 1.0;

/**
 * 卫星渲染半径：**月球占母星半径的百分比**（换算到全场景统一刻度）。
 *
 * 公式：target = 母星 rVisual × (r_moon / r_parent) / MOON_REF_RATIO × MOON_PX_RATIO
 *   · MOON_REF_RATIO = 月球/地球 = 0.2727（归一化基准）
 *   · MOON_PX_RATIO  = 0.045（月球的实际占母星比例，因为轨道被压缩过）
 *
 * 效果（母星 rVisual 为 1）：
 *   月球   0.2727/0.2727 × 0.045 = 0.0450  → 占母星 4.5%
 *   木卫三 0.0251/0.2727 × 0.045 = 0.0041  → 是个小点（与真实观感一致）
 *   木卫一 0.0247/0.2727 × 0.045 = 0.0041
 *   火卫一 0.0019/0.2727 × 0.045 = 0.0003  → 几乎是个点
 *   土卫六 0.0362/0.2727 × 0.045 = 0.0060
 * 所有卫星都在同一刻度上，相对大小关系与真实一致。
 */
const MOON_RADIUS_GAIN = 2.2; // 已废弃，保留常量避免旧引用报错
const MOON_PX_RATIO = 0.045;

/** 月球的「相对母星半径比」—— 全场景卫星的归一化基准 */
const MOON_REF_RATIO = 1737 / 6371; // ≈ 0.2727

/** 天体在屏幕上至少占用的像素数（直径），保证远景可辨 */
/**
 * 天体在屏幕上至少要占多少像素直径。
 *
 * ⚠️⚠️ 这个值曾经是 7，**这是「观测模式下体积差异完全看不出来」的根因**（2026-12-09 修）。
 *
 *   旧逻辑：`target = max(b.r * gain, minWorld)`，minWorld = 7px 对应的世界尺寸。
 *   全景视距（≈3176 单位）下，1px ≈ 3.3 世界单位，7px 地板 ≈ **11.5 世界单位**；
 *   而所有行星的视觉半径都在 2~8.5 之间 ——
 *   ⇒ 地球(3.0)、火星(2.3)、金星(2.9)、木星(8.2)、海王星(5.3) **全被钳成 11.5**。
 *   实测探针：11 个天体 `px` 全部等于 7 —— 画面里木星和火星一样大。
 *
 *   真正的「视觉友好」不是「把大家都放大到一样大」，
 *   而是「在保留真实体积关系的前提下，把整体尺度拉到看得见」。
 *   ⇒ 绝对像素地板必须**极小**（1px，只保证「那里有个东西」），
 *     真实比例关系由 `scaleRadius` 的幂函数统一承担。
 */
const MIN_SCREEN_PIXELS = 1;

/**
 * 天体「相对比例地板」：小于它的比例会被压缩到它，
 * 保证小天体不致于相对母星完全消失，同时不破坏大天体之间的真实差异。
 *
 * ⚠️ 这不是像素地板，而是**半径比**。对卫星尤其重要：
 *   火卫一/火星真实半径比 0.19%，若完全不设地板，
 *   聚焦火星时火卫一只有 0.5px，等于不存在。
 *   取 0.30% 相当于「在 300px 的火星上，火卫一约 0.9px」——
 *   仍是点，但不会被相对母星的判据整条丢掉。
 */
const MIN_RELATIVE_RADIUS = 0.003;

/**
 * ⭐⭐⭐ 「体积符号盘」的目标直径表（像素）—— 2026-12-09 新增。
 *
 * 【为什么需要这张表】
 *   用户诉求：「可观测模式下，太阳、木星这种显著巨大的天体也要能有明显的
 *   相对地球、火星这样天体的体积差异」。
 *
 *   纯物理渲染解决不了：观测模式全景视距下实测
 *     太阳 24px / 木星 7.8px / 地球 1.6px / 火星 1.3px
 *   —— 地球只有 1.6px，根本看不出是个球，"体积差异"无从读起。
 *
 * 【数学上的硬约束】
 *   真实半径跨度是 109:0.074（太阳:谷神星）= 1470 倍。
 *   要在 30px 上限内表达 1470 倍跨度，**任何单一幂函数都会把
 *   中间档位全部压平**：
 *     · 真实半径比线性 ⇒ 地球 = 0.27px（不可见）
 *     · 平方根（p=0.5）⇒ 太阳 30 / 木星 9.9 / 地球 3.0 / 火星 2.2
 *       （太阳:木星 被压成 3.0×，真实是 10×）
 *   ⇒ 必须**分段**：让「太阳 vs 木星」和「木星 vs 地球」两段
 *     各自保有可读的倍率，中间的类地行星挤在小区间里。
 *
 * 【本表的做法】
 *   以**真实半径比** q = km / 6371 为横轴，**手标目标像素**为纵轴。
 *   这不是"精确比例"，而是"每一档都能一眼分辨"的**教学取舍**：
 *     太阳:木星 = 30:14 = 2.1×  （真实 9.9×，压缩 4.6 倍）
 *     木星:地球 = 14:6   = 2.3×  （真实 11.0×，压缩 4.7 倍）
 *     太阳:地球 = 30:6   = 5.0×  （真实 109×，压缩 21.8 倍）
 *   ⇒ 三档同时可读，这是单一幂函数做不到的。
 *
 * 【两种尺度模式共用这张表】
 *   · 观测模式：本体 < 14px 时叠加（本体自己够大时不画，避免糊住纹理）
 *   · 真实模式：本体 < 6px 时叠加（远景全是亚像素，符号盘是唯一线索）
 *   ⇒ 两种模式用同一套视觉语言，切模式时认知连贯。
 *
 * 【为什么不能直接用 scaleRadius 归一化】
 *   scaleRadius 是**绝对世界单位**映射（太阳 82 / 木星 16 / 地球 3），
 *   归一化成像素后会挤成「太阳占满 26px、木星 5px、地球 1px」，
 *   等于把地球又变回亚像素 —— 正是要解决的问题本身。
 */
const VOLUME_DISC_PX = {
  sun: 30.0,      // 太阳：实心橙金盘 + 光环，绝对主角
  jupiter: 14.0,  // 木星
  saturn: 12.5,   // 土星
  uranus: 8.5,    // 天王星
  neptune: 8.2,   // 海王星
  earth: 6.0,     // 地球（基准）
  venus: 5.8,     // 金星
  mars: 5.0,      // 火星
  pluto: 4.0,     // 冥王星
  mercury: 4.4,   // 水星
  ceres: 3.4,     // 谷神星
};

/**
 * 体积符号盘目标直径（像素）：查表命中直接用；
 * 未收录的天体按**真实半径比**在相邻两档之间做对数插值兜底。
 */
export function volumeDiscPx(km, id) {
  if (id && VOLUME_DISC_PX[id] !== undefined) return VOLUME_DISC_PX[id];
  const q = Math.max(1e-6, (km || 0) / 6371);
  // 用「锚点表」反查：找 q 落在哪两个已知档之间
  const entries = Object.entries(VOLUME_DISC_PX)
    .map(([k, px]) => {
      const ref = { sun: 695700, jupiter: 69911, saturn: 58232, uranus: 25362,
        neptune: 24622, earth: 6371, venus: 6052, mars: 3389,
        pluto: 1188, mercury: 2440, ceres: 470 }[k];
      return { q: ref / 6371, px };
    })
    .sort((a, b) => a.q - b.q);
  if (q <= entries[0].q) return entries[0].px;
  if (q >= entries[entries.length - 1].q) return entries[entries.length - 1].px;
  for (let i = 0; i < entries.length - 1; i++) {
    const a = entries[i], b = entries[i + 1];
    if (q >= a.q && q <= b.q) {
      const t = (Math.log(q) - Math.log(a.q)) / (Math.log(b.q) - Math.log(a.q));
      return a.px + t * (b.px - a.px);
    }
  }
  return 6.0;
}

/* ───────────────────────── 轨道力学 ───────────────────────── */

/**
 * 开普勒方程求解：由平均近点角 M 求真近点角 E
 */
function solveKepler(M, e) {
  let E = M;
  for (let i = 0; i < 12; i++) {
    const dM = M - (E - e * Math.sin(E));
    const dE = dM / (1 - e * Math.cos(E));
    E += dE;
  }
  return E;
}

/**
 * 由轨道根数 + 儒略日计算日心黄道坐标（AU）
 * J2000.0 历元
 */
const J2000 = 2451545.0;
const DEG = Math.PI / 180;

export function julianDate(date = new Date()) {
  return date.getTime() / 86400000 + 2440587.5;
}

/**
 * 计算行星在指定时刻的位置（AU, 黄道坐标系 X/Y/Z）
 *
 * ⚠️ 2026-12-01：优先走真实星历（见函数体内注释）。
 * @returns {{x:number,y:number,z:number}}
 */
export function planetPosition(planet, date = new Date()) {
  // ⚠️ 2026-12-01 重大改动：改用**真实星历**（ephemeris.js 的 realPlanetPosition）
  //
  // 旧实现用 data.js 的教学示意根数（只有 a/e/i/period，Ω 与 ω 恒为 0），
  // 算出来的「黄经」毫无天球意义、「黄纬」能到 ±87°（土星！）。
  // 实测对照（2000-01-01）：
  //   场坐标（土星）：lon=198.9° lat=87.2°   ← 物理上不可能
  //   真实黄道（土星）：lon=45.6°  lat=-2.3°   ← 符合事实
  //
  // 为什么必须换：探测器的飞掠节点要落在**真实天体本体**旁边。
  // 节点位置若用真实星历算、本体用教学模型算，两者永远对不上 ——
  // 用户看到的就只是航线旁边一个孤立的彩色小点（「黄色简略图」）。
  // 两者用同一个函数求值，才能保证节点与本体**像素级重合**。
  const real = realPlanetPosition(planet.id, date);
  if (real) return { x: real.x, y: real.y, z: real.z };

  // 退化路径（矮行星不在星历表里）：沿用旧的示意模型
  const days = julianDate(date) - J2000;
  const periodsPerDay = 1 / (planet.period * 365.25);
  const M = ((days * periodsPerDay) % 1) * 2 * Math.PI;
  const e = planet.e;
  const E = solveKepler(M, e);

  // 轨道平面内坐标
  const a = planet.a;
  const xv = a * (Math.cos(E) - e);
  const yv = a * Math.sqrt(1 - e * e) * Math.sin(E);

  // 升交点经角与倾角（数据中未含 node/argPeri，这里用数据提供或默认）
  const node = (planet.node ?? 0) * DEG;
  const argPeri = (planet.argPeri ?? 0) * DEG;
  const i = planet.i * DEG;

  // 旋转到黄道坐标系
  const cosO = Math.cos(node), sinO = Math.sin(node);
  const cosW = Math.cos(argPeri), sinW = Math.sin(argPeri);
  const cosI = Math.cos(i), sinI = Math.sin(i);

  const x = (cosO * cosW - sinO * sinW * cosI) * xv +
            (-cosO * sinW - sinO * cosW * cosI) * yv;
  const y = (sinO * cosW + cosO * sinW * cosI) * xv +
            (-sinO * sinW + cosO * cosW * cosI) * yv;
  const z = (sinW * sinI) * xv + (cosW * sinI) * yv;

  return { x, y, z };
}

/**
 * 天体（行星 / 矮行星 / 卫星）在指定时刻的**日心位置**（AU）。
 *
 * 为什么需要它：探测器的位置规则改成了「吸附宿主天体」，
 * 而宿主既可能是行星，也可能是卫星（月球）。卫星的位置又是
 * 相对母星的 —— 所以要有一个统一入口，把三层（卫星 → 母星 → 日心）串起来。
 *
 * ⚠️ 卫星这里用**圆轨道近似**（真实月球 e=0.055，轨道抖动约 3.6 万 km，
 *    在 165 AU 的视野尺度下完全不可见），与 scene.update 里的
 *    卫星定位公式保持一致，避免「探测器跳到月球旁边」的错位。
 *
 * @param {string} id 天体 id
 * @param {Date} date 时刻
 * @returns {{x:number,y:number,z:number}|null} AU 坐标；找不到返回 null
 */
export function bodyHelioPosition(id, date = new Date()) {
  const planet = PLANETS.find(p => p.id === id);
  if (planet) return planetPosition(planet, date);

  const dwarf = DWARF_PLANETS.find(p => p.id === id);
  if (dwarf) return planetPosition(dwarf, date);

  const moon = MOONS.find(m => m.id === id);
  if (moon) {
    const parent = PLANETS.find(p => p.id === moon.parent);
    if (!parent) return null;
    const base = planetPosition(parent, date);
    // 与 scene.update 完全同一个公式（含 MOON_ORBIT_GAIN 之前的真实半径）
    const ang = (date.getTime() / 1000) * (2 * Math.PI) / (moon.period * 86400);
    const ax = (moon.a / AU_KM);          // 轨道半径，AU
    return {
      x: base.x + Math.cos(ang) * ax,
      y: base.y,
      z: base.z + Math.sin(ang) * ax * Math.cos(moon.i * DEG),
    };
  }
  return null;
}

/**
 * 探测器「此刻真实位置」的**物理**日心坐标（AU）。
 *
 * 两态 anchor：
 *   · { host }      → 宿主天体在 date 时刻的日心位置；
 *                     再往外推一点点，免得探测器精确埋在天体球心
 *                     （位移量在视线尺度上不可见，只为几何整洁）。
 *   · { au,lon,lat }→ 球坐标还原成直角坐标。
 *
 * ⚠️ 这是「物理」位置，用于距离测量 / 航线。**渲染位置**另走
 *    scene.update 里的 host 分支 —— 那条路要用视觉半径，因为小天体
 *    会被屏幕尺寸补偿放到几十倍大。（见该处注释。）
 *
 * @returns {{x:number,y:number,z:number,au:number,host?:string}}
 */
export function spacecraftHelioPosition(sc, date = new Date()) {
  const a = sc.anchor || {};
  if (a.host) {
    const base = bodyHelioPosition(a.host, date);
    if (base) {
      // 沿「宿主 → 太阳」方向外推一个宿主真实半径的量级。
      // 真实天体半径最大 0.0047 AU（木星），可见光测距上完全可忽略，
      // 但能让「同一宿主上的多个探测器」不重叠成一个点。
      const hostR = bodyRadiusAU(a.host);
      const r = Math.hypot(base.x, base.y, base.z) || 1;
      const lift = hostR * 1.05;
      const x = base.x * (1 + lift / r), y = base.y * (1 + lift / r), z = base.z * (1 + lift / r);
      return { x, y, z, au: Math.hypot(x, y, z), host: a.host };
    }
    // 宿主还没建出来（如卫星未加载）→ 退回日心原点方向，别抛异常
    return { x: 0, y: 0, z: 0, au: 0, host: a.host };
  }
  const au = a.au || 0;
  const lon = (a.lon || 0) * DEG, lat = (a.lat || 0) * DEG;
  return {
    x: au * Math.cos(lat) * Math.cos(lon),
    y: au * Math.sin(lat),
    z: au * Math.cos(lat) * Math.sin(lon),
    au,
  };
}

/** 天体真实半径（AU）。找不到时按 0 处理（不影响量级）。 */
export function bodyRadiusAU(id) {
  const km = (PLANETS.find(p => p.id === id) || MOONS.find(m => m.id === id)
    || DWARF_PLANETS.find(d => d.id === id) || {}).radius;
  return km ? km / AU_KM : 0;
}

/**
 * 开普勒三定律求指定时刻的天体速度（AU/年），用于轨道上的运动标记
 */
export function orbitalSpeed(planet) {
  // v = sqrt(GM/a)，以 AU/year 为单位；G = 4π² AU³/(year²·M_sun)
  const a = planet.a;
  return (2 * Math.PI * a) / (planet.period * 365.25);
}

/* ───────────────────────── 缩放映射 ───────────────────────── */

/**
 * 距离缩放：AU -> 场景单位
 *
 * 背景：真实太阳系里内行星极挤（水星 0.39 AU，火星 1.52 AU），
 * 若严格按比例，海王星轨道 30 AU 对应场景半径 3000，则地球轨道只有
 * 1/30 = 100 单位 —— 全景视距下内行星全部重叠在几个像素内，
 * 无论怎么调视距都无法同时看清内外两套系统。
 *
 * 方案：分段映射。
 *   · 内行星段（≤ 2.3 AU，4颗岩质行星+谷神星前段）用线性放大系数 G，
 *     把水金地火之间拉开到可辨识的像素间距；
 *   · 外行星段用幂次 k 压缩，保持"外太阳系空旷"的真实特征。
 *
 * 结果（G=800, k=0.5）：水星 310、金星 578、地球 800、火星 1219、
 * 木星 2216、土星 2433、天王 2746、海王 3001。
 * 内行星相邻间距在 dist≈2600 时为 93–175 像素，清晰可辨；
 * 外行星间距仍保持真实比例下的疏密层次。
 *
 * 注意：轨道**距离**做了视觉拉伸，轨道**倾角/偏心率/相位**仍是真实值；
 * 天体**尺寸**的相对比例另由 scaleRadius 单独控制。
 */
const INNER_SPLIT_AU = 2.3;      // 内/外分段点
const INNER_GAIN = 800;          // 内行星段线性放大系数（场景单位/AU）
const OUTER_K = 0.5;             // 外行星段幂次
const SCENE_MAX_RADIUS = 3000;  // 海王星轨道半径（场景单位）

export function scaleDistance(au, mode = 'observed') {
  // ⚠️ 真实比例模式：距离和尺寸必须用**同一把尺子**。
  //
  //   scaleRadius 的 true 分支按「1 AU = 100 场景单位」换算半径；
  //   如果距离还用 observed 的 INNER_GAIN=800（单位/AU），
  //   两者就差了 8 倍 —— 太阳半径 = 696000×100/1.5e8 ≈ 464 单位，
  //   而水星轨道只有 39 单位（0.39×100）。
  //   结果太阳球体把整个内太阳系包在里面，
  //   相机进了球体内 → 画面被内壁冲成一片灰白。
  //
  //   真实比例下 1 AU = 100 单位 → 海王星轨道 3000 单位，
  //   与 observed 的 SCENE_MAX_RADIUS=3000 恰好同量级，
  //   所以现有视角预设的距离数值可以原样复用。
  if (mode === 'true') return au * 100;

  if (au <= INNER_SPLIT_AU) return INNER_GAIN * au;
  const t = (au - INNER_SPLIT_AU) / (30 - INNER_SPLIT_AU);
  const inner = INNER_GAIN * INNER_SPLIT_AU;
  return inner + (SCENE_MAX_RADIUS - inner) * Math.pow(t, OUTER_K);
}

/**
 * 尺寸缩放：km 半径 -> 场景单位
 *
 * observed 模式的目标尺寸（场景单位）：
 *   太阳 r=82.0、水星 r=2.00、金星 r=2.94、地球 r=3.00、火星 r=2.30、
 *   木星 r=15.95、土星 r=14.0、天王星 r=5.36、海王星 r=5.29、
 *   月球 r=1.74、谷神星 r=1.00
 *
 * ⭐⭐ **为什么不能只用一条幂函数**（2026-12-09 修）：
 *
 *   幂函数 r = TARGET · (km/REF)^k 的「相对比」完全由 k 决定：
 *     太阳/地球 = 109^k、木星/地球 = 11^k
 *   ⇒ k=0.42 时是 7.2 与 2.7（差异被压扁）；
 *     k=0.60 时是 16.7 与 4.2，但**太阳被推到 50 单位**，
 *     而行星段也被一起抬高（地球仍是 3.0 不动，其它岩质行星跟着涨）。
 *   单靠调 k 无法让「太阳相对地球」和「木星相对地球」同时变大。
 *
 *   ⇒ 改成**三段幂映射**（在 log-log 空间的分段线性，本质是分段幂函数）：
 *     段1  km ≤ 25362（天王星）：p=0.42，锚定地球 = 3.00
 *           → 岩质/类地行星与小卫星保持温和压缩，形态可辨
 *     段2  25362 < km ≤ 58232（土星）：p=0.95，天王星 5.36 → 土星 14.0
 *           → 巨行星与类地行星之间拉开差距（木星 = 地球的 5.3×）
 *     段3  km > 58232（木星/太阳）：土星 14.0 → 太阳 **82.0**（2026-12-09 从 52 提上来）
 *           → 太阳 = 地球的 **27.3×**、木星的 **5.1×**
 *             （原来是 17.3× / 3.4×），
 *             全景下太阳直径 ~47px，明显大于木星(9.4px)/地球(1.8px)，
 *             体积差异一眼可辨
 *
 *   三段在 log 空间连续 ⇒ 半径函数处处连续，无跳变。
 *
 * ⚠️ 但**本体渲染**在全景视距下仍然太小（地球只有 1.6px，看不出是球），
 *   所以另有一层「体积符号盘」（VOLUME_DISC_PX）专门在屏幕上表达体积差异。
 */
const RADIUS_SEG = {
  REF_KM: 6371,        // 地球半径（归一化基准）
  EARTH: 3.0,          // 地球在场景中的目标半径
  K1: 25362,           // 天王星半径 = 段1/段2 分界
  K2: 58232,           // 土星半径 = 段2/段3 分界
  R_K1: 5.36,          // 天王星目标半径
  R_K2: 14.0,          // 土星目标半径
  R_SUN: 82.0,         // 太阳目标半径（2026-12-09 从 52 提到 82）
                       //   理由：段3 的对数斜率 = (ln82-ln14)/(ln695700-ln58232) = 0.66，
                       //   把「太阳:木星」的渲染比从 3.4× 提到 **5.1×**，
                       //   「太阳:地球」从 17.3× 提到 **27.3×**，
                       //   而「木星:地球」保持 5.3× 不变。
                       //   ⇒ 用户要的「太阳/木星相对地球/火星的体积差异」两端同时变清楚。
                       //   代价：太阳半径 82 单位 > 水星轨道半径 39 单位，
                       //   太阳盘会盖住水星轨道圈 —— 但这在真实太阳系里也是对的
                       //   （太阳直径 139 万 km vs 水星轨道直径 1.158 亿 km，比例 0.12），
                       //   观测模式本就是教学尺度，可接受。
  P1: 0.42,
  P2: 0.95,
  P3: 0.60,
};

export function scaleRadius(km, mode = 'observed') {
  if (mode === 'true') {
    // 严格真实比例：1 AU = 100 场景单位 => 1 km = 100/AU_KM 单位
    return (km * 100) / AU_KM;
  }
  const S = RADIUS_SEG;
  if (km <= S.REF_KM * 0.001) return 0;           // 防御：非正输入
  if (km <= S.K1) {
    // 段1：锚定地球
    const b = Math.log(S.EARTH) - S.P1 * Math.log(S.REF_KM);
    return Math.exp(S.P1 * Math.log(km) + b);
  }
  if (km <= S.K2) {
    // 段2：过 (K1, R_K1) → (K2, R_K2)
    const b = (Math.log(S.R_K2) - Math.log(S.R_K1)) / (Math.log(S.K2) - Math.log(S.K1));
    return S.R_K1 * Math.exp(b * (Math.log(km) - Math.log(S.K1)));
  }
  // 段3：过 (K2, R_K2) → (SUN, R_SUN)
  const b = (Math.log(S.R_SUN) - Math.log(S.R_K2)) / (Math.log(SUN.radius) - Math.log(S.K2));
  return S.R_K2 * Math.exp(b * (Math.log(km) - Math.log(S.K2)));
}

/**
 * 卫星半径的**观测模式**换算：在 scaleRadius 基础上加「相对母星」上限。
 *
 * ⚠️ 为什么需要（2026-12-01 实测）：
 *   scaleRadius 是压缩映射，会把**极小**的天体放得相对过大。
 *   木卫五 Amalthea 真实半径只有 83.5 km —— 映射算出来是 1.77 单位，
 *   **比木卫一（1821 km，1.77 单位）一样大**，甚至比木卫三还大：
 *   近景截图里就是一颗巨大的白球糊在木星边缘，看着像「临时画的简略图」。
 *
 *   压缩函数的固有问题：它保住了「大天体之间」的相对关系，
 *   但牺牲了「小天体 vs 母星」的相对关系。
 *
 *   修法：卫星半径不能超过母星渲染半径的固定上限
 *   （这里取 22% —— 木卫五/木星真实比是 83.5/69911 = 0.12%，
 *   但视觉上要能看见，所以给 22% 的地板，实际是「钳住上限」）。
 *
 * @param {number} km        卫星真实半径（km）
 * @param {number} parentR  母星的**视觉半径**（场景单位）
 * @param {string} mode      尺度模式
 */
export function scaleMoonRadius(km, parentR, mode = 'observed') {
  const r = scaleRadius(km, mode);
  if (mode === 'true') return r;
  const cap = Math.max(0.12, (parentR || 3) * 0.22);
  return Math.min(r, cap);
}

/* ───────────────────────── 天体材质构建 ───────────────────────── */

/**
 * 贴图加载：优先 8K，失败自动降级 2K，再失败用纯色。
 *
 * 两个坑：
 * 1) 早期用 `new Image()` 做存在性探测，等于把 8K JPEG **解码两遍**
 *    （一次给 Image，一次给 TextureLoader）。8K×4096 的图解码后是
 *    128MB 显存，多张同时解码会触发 GPU 侧 `texSubImage2D: bad image data`。
 *    改用 HEAD 请求只探测存在性，不解码。
 * 2) 天王星/海王星只有 2K 版本，若不去掉 8k_ 前缀直接探测会打 404。
 *    这里按候选列表逐个 HEAD 探测，命中即停。
 */
const texAvailability = new Map();

function probe(url) {
  if (texAvailability.has(url)) return Promise.resolve(texAvailability.get(url));
  return fetch(url, { method: 'HEAD' })
    .then((res) => {
      const ok = res.ok;
      texAvailability.set(url, ok);
      return ok;
    })
    .catch(() => {
      texAvailability.set(url, false);
      return false;
    });
}

/**
 * 单张贴图允许的最大宽度（像素）。
 *
 * 8K（8192×4096）原图解码后单张就占约 128MB 显存，
 * 5 张 8K 同时驻留时 GPU 侧会抛 `texSubImage2D: bad image data`，
 * 且在集显/软件渲染的机器上会直接掉帧或黑屏。
 *
 * 4K（4096×2048）已经足够写实 —— 行星在屏幕上最多也就几百像素直径，
 * 8K 的额外分辨率根本看不见，却让显存占用翻 4 倍。
 * 这里统一降采样到 4K 上限，兼顾写实度与稳定性。
 */
const MAX_TEX_WIDTH = 4096;

/**
 * 加载单张图片并按 MAX_TEX_WIDTH 降采样，返回 HTMLImageElement。
 * 走 canvas 缩放而非直接上传原图，避免超大纹理触发 GPU 上传错误。
 */
function loadImageScaled(url, maxWidth) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) { resolve(null); return; }
      if (w <= maxWidth) { resolve(img); return; }
      const scale = maxWidth / w;
      const c = document.createElement('canvas');
      c.width = Math.round(w * scale);
      c.height = Math.round(h * scale);
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, c.width, c.height);
      resolve(c);
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * @param {string} base  不含扩展名的基名，如 '8k_earth_daymap'
 * @returns {Promise<THREE.Texture|null>}
 */
const _directTexCache = new Map();

/**
 * 与 FBX→GLB 行星 / moon.glb 的 UV 约定完全一致的等距圆柱球（单位半径）。
 *
 * 实测（对 models/planets/*.glb 与 moon.glb 顶点采样拟合，误差 < 0.004）：
 *   行星：u = atan2(x, z) / 2π (mod 1)     moon：u = atan2(x, z) / 2π + 0.5
 *   两者：v = 0.5 − asin(y/r) / π          （北极 v=0，南极 v=1）
 * 所以只要按同一公式生成新球，贴图坐标与高模完全一致 —— 用来做月球等
 * 高面数球体的远景 LOD 替身（贴图/材质直接共用）。
 *
 * @param {number} uShift  0 = 行星约定，-0.5 = moon.glb 约定
 * @param {number} W 经向分段
 * @param {number} H 纬向分段
 * @param {number} flattenY 极轴压缩（扁率）
 */
function makeEquirectSphereGeometry(uShift = 0, W = 48, H = 32, flattenY = 1) {
  const pos = [], nrm = [], uv = [], idx = [];
  for (let iv = 0; iv <= H; iv++) {
    const v = iv / H;
    const lat = (0.5 - v) * Math.PI;
    const cl = Math.cos(lat), sy = Math.sin(lat);
    for (let iu = 0; iu <= W; iu++) {
      const u = iu / W;
      const a = 2 * Math.PI * (u + uShift);
      const x = Math.sin(a) * cl, z = Math.cos(a) * cl, y = sy * flattenY;
      pos.push(x, y, z);
      const l = Math.hypot(x, y, z) || 1;
      nrm.push(x / l, y / l, z / l);
      uv.push(u, v);
    }
  }
  for (let iv = 0; iv < H; iv++) {
    for (let iu = 0; iu < W; iu++) {
      const a = iv * (W + 1) + iu, b = a + 1, c = a + (W + 1), d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/**
 * 确定性不规则小卫星岩块几何体（用于没有官方形状模型的极小卫星，如木卫五）。
 * 输出球心在原点、体积等效半径 = 1 的几何体，可直接配合 unitGeo 使用。
 */
function makeLumpyMoonGeometry(seedStr = 'm') {
  let seed = 0;
  for (let i = 0; i < seedStr.length; i++) seed = (seed * 31 + seedStr.charCodeAt(i)) >>> 0;
  const rand3 = (x, y, z) => {
    const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 0.013) * 43758.5453;
    return (n - Math.floor(n)) * 2 - 1;
  };
  const noise3 = (x, y, z) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
    let s = 0;
    for (let dz = 0; dz <= 1; dz++) {
      const wz = dz ? w : 1 - w;
      for (let dy = 0; dy <= 1; dy++) {
        const wy = (dy ? v : 1 - v) * wz;
        for (let dx = 0; dx <= 1; dx++) {
          const wx = (dx ? u : 1 - u) * wy;
          s += wx * rand3(xi + dx, yi + dy, zi + dz);
        }
      }
    }
    return s;
  };
  const geo = new THREE.SphereGeometry(1, 64, 48);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const n1 = noise3(v.x * 1.8, v.y * 1.8, v.z * 1.8) * 0.26;
    const n2 = noise3(v.x * 4.2 + 5, v.y * 4.2, v.z * 4.2) * 0.11;
    const n3 = noise3(v.x * 9.5, v.y * 9.5 + 3, v.z * 9.5) * 0.04;
    const r = 1 + n1 + n2 + n3;
    // 不规则三轴拉长（小行星典型长椭球形）
    pos.setXYZ(i, v.x * r * 1.30, v.y * r * 0.82, v.z * r * 0.94);
  }
  // 归一化体积等效半径 = 1
  geo.computeBoundingBox();
  const c = new THREE.Vector3();
  geo.boundingBox.getCenter(c);
  geo.translate(-c.x, -c.y, -c.z);
  const idxAttr = geo.index;
  const triCount = idxAttr ? idxAttr.count / 3 : pos.count / 3;
  let vol6 = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
  const ab = new THREE.Vector3(), ad = new THREE.Vector3(), cr = new THREE.Vector3();
  for (let t = 0; t < triCount; t++) {
    const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
    const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); d.fromBufferAttribute(pos, i2);
    ab.subVectors(b, a); ad.subVectors(d, a); cr.crossVectors(ab, ad);
    vol6 += a.dot(cr);
  }
  const req = Math.cbrt(3 * (Math.abs(vol6) / 6) / (4 * Math.PI)) || 1;
  geo.scale(1 / req, 1 / req, 1 / req);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}
/**
 * 直接用 TextureLoader 加载原始分辨率贴图（不经过 canvas 缩放）。
 * 优点：保留 8K 细节、不走主线程 drawImage、浏览器并行解码。
 */
function loadDirectTexture(url, opts = {}) {
  const key = url + '|' + (opts.srgb !== false ? 's' : 'l');
  if (_directTexCache.has(key)) return _directTexCache.get(key);
  const p = new Promise((resolve) => {
    new THREE.TextureLoader().load(url, (tex) => {
      tex.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = opts.anisotropy || 8;
      if (opts.repeat || opts.offset) {
        tex.repeat.set(opts.repeat ? opts.repeat[0] : 1, opts.repeat ? opts.repeat[1] : 1);
        tex.offset.set(opts.offset ? opts.offset[0] : 0, opts.offset ? opts.offset[1] : 0);
      }
      tex.needsUpdate = true;
      resolve(tex);
    }, undefined, () => resolve(null));
  });
  _directTexCache.set(key, p);
  return p;
}

async function loadTextureSmart(base) {
  const candidates = [`textures/${base}.jpg`];
  // 8K 缺失时降级到 2K（如 8k_uranus -> 2k_uranus）
  if (base.startsWith('8k_')) candidates.push(`textures/${base.replace('8k_', '2k_')}.jpg`);

  for (const url of candidates) {
    if (!(await probe(url))) continue;
    const src = await loadImageScaled(url, MAX_TEX_WIDTH);
    if (!src) continue;
    const tex = new THREE.CanvasTexture(src);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }
  return null;
}

/**
 * 加载代码版木星的两张贴图（NASA 卡西尼 PIA07782 全球图，见 tools/build_jupiter_textures.py）。
 *
 * ⚠️ 必须用这一套，不能用通用的 `8k_jupiter`：
 *    大红斑涡旋的经纬度（GRS.lon 130.7° / lat −18.8°）是**在这张图的贴图坐标系里**
 *    实测拟合出来的，换一张图涡旋就会落在错误的位置上。
 *
 * @returns {Promise<{albedo: THREE.Texture|null, normal: THREE.Texture|null}>}
 */
async function loadJupiterCodeTextures() {
  const load = async (url, srgb) => {
    if (!(await probe(url))) return null;
    const src = await loadImageScaled(url, MAX_TEX_WIDTH);
    if (!src) return null;
    const tex = new THREE.CanvasTexture(src);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = 8;
    tex.wrapS = THREE.RepeatWrapping;   // 云带滑动要绕一圈无缝
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  };
  const [albedo, normal] = await Promise.all([
    load('textures/jupiter/jupiter_albedo_8k.jpg', true),
    load('textures/jupiter/jupiter_normal_4k.jpg', false),
  ]);
  return { albedo, normal };
}

// 只有 png（没有 jpg 版本）的卫星 —— 数据源分辨率本就只有 512×256。
const NO_JPG_MOONS = new Set(['proteus', 'amalthea']);

/**
 * 加载卫星真实表面纹理。
 *
 * ⚠️ 2026-12-08：优先用 **.jpg**（CelestiaContent hires 的 NASA 实测图，4096×2048），
 *    回退到 **.png**（旧版 1K 级实测图 / 程序化生成图，如土卫二）。
 *    旧版只认 .png，所以新下载的高清图完全用不上。
 *    单通道灰度图（ariel/miranda/phobos/deimos）在安装时已转成 RGB。
 *
 * ⚠️ 2026-12-09：探测顺序必须与**真实存在**的文件一致，否则每次加载都会先打一条 404。
 *    实测 `textures/moons/proteus.jpg` 不存在（只有 proteus.png），
 *    而 probe() 先试 .jpg → 服务端 404 → 控制台红字，看着像缺贴图。
 */
async function loadMoonTexture(id) {
  const exts = NO_JPG_MOONS.has(id) ? ['png', 'jpg'] : ['jpg', 'png'];
  for (const ext of exts) {
    const url = `textures/moons/${id}.${ext}`;
    if (!(await probe(url))) continue;
    const src = await loadImageScaled(url, MAX_TEX_WIDTH);
    if (!src) continue;
    const tex = new THREE.CanvasTexture(src);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }
  return null;
}

/**
 * 探测器航迹材质：沿线路流动的闪动虚线。
 *
 * 设计取舍
 * ────────
 *  · 为什么不用 LineDashedMaterial：它只能静态虚线，且受 WebGL 限制
 *    linewidth 恒为 1px，和行星轨道实线放在一起几乎分不出来。
 *  · 这里按**沿线的世界长度**切虚线（不是顶点索引），段长不等也不会
 *    出现疏密不均；再用时间让相位滚动，形成"信号沿航迹向前跑"的动感。
 *  · 虚线格数随镜头自动调节：远景时绝对长度会密成一团，按相机距离
 *    缩放 dash 长度可保持屏幕上恒定的疏密。
 *
 * @param {THREE.Color|string|number} color 航迹颜色
 */
function makeFlowingDashMaterial(color) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uTime: { value: 0 },
      uDash: { value: 6.0 },      // 一个「实+空」周期对应的世界长度
      uSharp: { value: 26.0 },    // 虚线段边缘的屏幕抗锯齿锐度
    },
    vertexShader: `
      attribute float aDist;
      varying float vDist;
      void main() {
        vDist = aDist;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        // 远距离时把虚线周期一起拉长，屏幕上看疏密基本恒定
        vDist /= max(1.0, -mv.z * 0.0025);
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uDash;
      uniform float uSharp;
      varying float vDist;
      void main() {
        // 前进方向滚动的虚线：fract 的锯齿造成"实/空"交替
        float f = fract(vDist / uDash - uTime * 0.55);
        float line = smoothstep(0.0, 0.06, f) * (1.0 - smoothstep(0.42, 0.5, f));
        // 沿航迹移动的亮脉冲，强化"正在飞行"的方向感
        float pulse = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(vDist * 0.06 - uTime * 3.2), 3.0);
        float a = line * pulse;
        if (a < 0.01) discard;
        gl_FragColor = vec4(uColor * (0.75 + 0.9 * a), a * 0.95);
      }`,
  });
}

/**
 * 把文字画进标签 canvas（可重复调用：切换语言时用新文本重绘同一块 canvas）
 */
function drawLabelCanvas(c, text, color = '#ffffff', fontSize = 44) {
  const ctx = c.getContext('2d');
  ctx.font = `600 ${fontSize}px "Microsoft YaHei", sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + 26;
  c.width = w; c.height = fontSize + 26;
  const g = c.getContext('2d');
  g.font = `600 ${fontSize}px "Microsoft YaHei", sans-serif`;
  g.textBaseline = 'middle';
  g.shadowColor = 'rgba(0,0,0,0.95)';
  g.shadowBlur = 10;
  g.fillStyle = color;
  g.fillText(text, 13, c.height / 2);
  return c.width / c.height;
}

/**
 * 生成文字标签 Sprite
 * @param {string} text 文本
 * @param {string} color CSS 颜色
 * @param {number} fontSize 字号
 */
function makeTextSprite(text, color = '#ffffff', fontSize = 44) {
  const c = document.createElement('canvas');
  const baseScale = drawLabelCanvas(c, text, color, fontSize);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, transparent: true, depthTest: false, depthWrite: false,
    sizeAttenuation: false,   // 标签保持恒定屏幕像素尺寸，远处也能看清
  }));
  spr.renderOrder = 999;
  spr.userData.baseScale = baseScale;
  spr.userData.textColor = color;
  spr.userData.fontSize = fontSize;
  spr.userData.zhText = text;
  return spr;
}

/** 切换语言后重绘标签 Sprite 的文字（返回是否有变化） */
function relabelSprite(spr) {
  const en = lang() === 'en';
  const want = (en ? (spr.userData.enText || spr.userData.zhText) : spr.userData.zhText);
  if (!want || spr.userData._curText === want) return false;
  spr.userData._curText = want;
  const old = spr.material && spr.material.map;
  const c = old && old.image;
  if (!c || !c.getContext) return false;
  spr.userData.baseScale = drawLabelCanvas(c, want, spr.userData.textColor || '#ffffff', spr.userData.fontSize || 44);
  // ⚠️ 实测（2026-12-27）：对已上传过的 CanvasTexture 改画布 + needsUpdate 并不会重新上传
  //   （画面仍显示旧文字）。改为用同一画布新建一张 CanvasTexture 换上去，旧纹理释放。
  const nt = new THREE.CanvasTexture(c);
  nt.colorSpace = THREE.SRGBColorSpace;
  nt.needsUpdate = true;
  spr.material.map = nt;
  spr.material.needsUpdate = true;
  if (old) { try { old.dispose(); } catch (e) { /* 忽略 */ } }
  return true;
}

/* ───────────────────────── 主类 ───────────────────────── */

export class SolarSystemScene {
  constructor(container, options = {}) {
    this.container = container;
    this.mode = options.mode || 'observed';
    /**
     * 天体放大系数：1.0 = observed 映射的原始尺寸。
     * 调大可让行星在全景视角下依然清晰可辨（等比放大，不改变相对大小关系）。
     */
    this.bodyGain = 1.0;
    this.showOrbits = true;
    this.showMoons = true;
    this.showSpacecraft = true;
    this.showLabels = true;
    /**
     * 聚焦的天体 id（如 'jupiter'）。非空时只显示该天体及其卫星的标签。
     * 由 App.applyView() 同步设置。
     */
    this.focusId = null;
    this.timeScale = options.timeScale ?? 1; // 模拟倍速

    /**
     * ⭐⭐ 木星气流演示增益（2026-12-08 新增）。
     *
     * ⭐ 实证对照（2026-12-08，jupiter.html 独立页 vs 太阳系场景）：
     *   独立页能看到气态流动，靠的是**三个独立档位同时生效**：
     *     ① #c-speed   时间流速 0.6 模拟小时/现实秒
     *     ② #c-diffgain  差速夸张 ×30
     *     ③ #c-grsgain   大红斑夸张 ×10
     *   而太阳系场景里 timeScale 单位是**模拟秒/现实秒**（默认 1），
     *   换算成模拟小时只有 1/3600 h/s —— 比独立页慢 **2160 倍**；
     *   而 BAND_RATE（云带相对 System III 的差速漂移）本身只有
     *   **0.2 ~ 3 度/小时**，不放大就根本看不出来。
     *
     *   ⇒ 结论：**必须把「模拟小时推进速率」「差速放大」「大红斑放大」
     *     拆成三个独立量**，否则怎么调都调不出效果。
     *   本处三个默认值对齐独立页（演示档），全部可在 UI 上调，
     *   设 0 即回到纯物理速度。
     */
    /** 木星气流时间倍率（模拟小时 / 现实秒）。0 = 冻结，1 = 真实速度 */
    this.jupiterHoursPerSec = options.jupiterHoursPerSec ?? 0.6;
    /**
     * 木星云带差速演示速度（度 / 现实秒）。0 = 关闭。
     * ⚠️ 不用倍率 —— 真实差速折算到屏幕只有 0.25 px/s，倍率救不回来。
     *   默认 0.9 °/s ⇒ 4 秒滑 3.6°（屏幕上约 5 px），肉眼可辨。
     */
    this.jupiterDiffSpeed = options.jupiterDiffSpeed ?? 0.9;
    /** 木星大红斑涡旋放大倍数（1 = 真实自转周期 6 天） */
    this.jupiterGrsGain = options.jupiterGrsGain ?? 10;
    this.simDate = options.startDate ? new Date(options.startDate) : new Date();

    this.bodies = new Map();      // id -> {group, mesh, data, ...}
    this.orbitLines = new Map();
    this.spacecrafts = [];
    this.spacecraftLabels = [];
    this.labelSprites = [];
    this.pickables = [];

    this._initRenderer();
    this._initScene();
    this._initLights();
    this._initStarfield();
    this._buildAsteroidBelt();
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(this.container.clientWidth, this.container.clientHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = false;
    this.container.appendChild(this.renderer.domElement);
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x02030a);
    this.camera = new THREE.PerspectiveCamera(
      50,
      this.container.clientWidth / this.container.clientHeight,
      0.05, 400000
    );
    // 初始视角：俯视略偏，能容纳海王星轨道（≈3000 单位）
    this.camera.position.set(0, 1750, 2650);
  }

  _initLights() {
    // 太阳作为点光源 —— 唯一的主光源，衰减设为 0（不随距离衰减，
    // 因为场景距离已被压缩，真实平方反比会让外行星完全变黑）
    this.sunLight = new THREE.PointLight(0xfff2d0, 3.6, 0, 0);
    this.scene.add(this.sunLight);

    // 半球光：模拟行星间的微弱反照，保证夜半球不至于纯黑，保留轮廓与质感
    //
    // ⚠️ 强度不能太低，但也不能太高：
    //    three.js r160 默认 useLegacyLights=false，光照走物理单位，
    //    这两盏灯的贡献远小于直觉值。
    //    太低（0.55/0.30）→ 木星夜半球几乎全黑，看不出条纹与大红斑；
    //    太高 → 整个球被洗成灰白，纹理色彩同样丢失。
    //    1.1/0.55 是"能看清暗面地貌、但主光仍占主导"的平衡点。
    //
    // ⚠️ 颜色（2026-12-09 改）：原为冷蓝 0x6b7d9e / 0x44557a，
    //    实测土星暗面是 (128,113,96) —— B 通道 96 偏高，整体偏灰蓝，
    //    像"蒙了层灰纸"。改成中性偏暖 (0x8a8478 / 0x4e4a44) 后，
    //    暗面读起来是"被自己大气散射照亮的夜半球"而非"打了蓝滤镜"。
    this.hemi = new THREE.HemisphereLight(0x8a8478, 0x3b3226, 1.1);
    this.scene.add(this.hemi);

    // 极弱的环境光作为底线（同样去掉冷蓝）
    this.ambient = new THREE.AmbientLight(0x4e4a44, 0.55);
    this.scene.add(this.ambient);

    // ── 跟随相机的补光（fill light）──
    //
    // 为什么需要：太阳是唯一的点光源，而行星位于太阳的**背面**时
    // （从相机方向看过去，cos(太阳方向, 相机方向) < 0），
    // 行星的可见面就是夜面 —— 木星聚焦时 cos = -0.65，
    // 结果木星大半是黑的，条纹和大红斑全看不清，
    // "外形足够写实"这个要求直接落空。
    //
    // 真实天文观测里，从地球看外行星始终有一定相位，
    // 夜面并非纯黑（行星际反照 + 散射光）。
    // 这里用一盏跟随相机的弱补光还原这种效果：
    // 强度只有太阳光的 1/6，保留明暗对比（不破坏晨昏线），
    // 但足以让暗面读出地貌。
    //
    // ⚠️ 颜色必须接近中性白（0xd8dce0）：
    //    早先用了冷蓝 0xbcd0e8，结果木星被染成蓝白色，
    //    棕色的条纹和大红斑全被冲掉了 —— 反而更不写实。
    this.fillLight = new THREE.PointLight(0xe4dfd6, 0.45, 0, 0);
    this.scene.add(this.fillLight);
  }

  async _initStarfield() {
    // 程序化星空：真实恒星 + 银河背景
    const count = 14000;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const siz = new Float32Array(count);
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      // 球面均匀分布
      const u = Math.random() * 2 - 1;
      const th = Math.random() * Math.PI * 2;
      const r = 60000 + Math.random() * 30000;
      const s = Math.sqrt(1 - u * u);
      pos[i * 3] = r * s * Math.cos(th);
      pos[i * 3 + 1] = r * u;
      pos[i * 3 + 2] = r * s * Math.sin(th);

      // 恒星色温分布：多数偏白，少数橙/蓝
      const t = Math.random();
      if (t < 0.06) c.setHSL(0.08, 0.6, 0.72);
      else if (t < 0.16) c.setHSL(0.12, 0.35, 0.82);
      else if (t < 0.72) c.setHSL(0.58, 0.06, 0.88);
      else c.setHSL(0.6, 0.32, 0.85);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;

      // 亮度分布幂律，少量亮星
      siz[i] = Math.pow(Math.random(), 3.2) * 4.6 + 0.5;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uPixelRatio: { value: this.renderer.getPixelRatio() } },
      vertexShader: `
        attribute float aSize;
        varying vec3 vColor;
        uniform float uPixelRatio;
        void main() {
          vColor = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uPixelRatio * (300.0 / -mv.z);
        }`,
      fragmentShader: `
        varying vec3 vColor;
        void main() {
          vec2 d = gl_PointCoord - vec2(0.5);
          float a = smoothstep(0.5, 0.0, length(d));
          gl_FragColor = vec4(vColor, a);
        }`,
      vertexColors: true,
    });
    this.stars = new THREE.Points(geo, mat);
    this.scene.add(this.stars);

    this._initTrueScaleMarkers();
  }

  /**
   * 「可见点」标记层 —— 观测模式与真实比例模式**共用**。
   *
   * ⚠️ 为什么需要（2026-12-09 修）：
   *   观测模式改成真实比例映射后，全景视距下行星本体只有 1~2px
   *   （地球 2.2px、火星 1.9px、水星 1.2px），木星 11px。
   *   体积差异终于真实了，但**小行星在画面上几乎看不见**，
   *   只剩一堆飘着的标签 —— 观感退化成"标签比行星大"。
   *
   *   真实比例模式更极端：所有天体 < 0.1px。
   *
   *   解法：**不改变天体的真实尺寸**，而是额外叠一个恒定屏幕像素的小圆点，
   *   标记它「在哪儿」。圆点的大小与天体真实尺寸无关，
   *   所以不会破坏「大小即真实」这个核心语义。
   *
   *   标记用 Sprite（sizeAttenuation=false），scale.y 直接是屏幕高度比例，
   *   换算公式：scale.y = px * tan(fov/2) * 2 / H
   */
  _initTrueScaleMarkers() {
    this.trueScaleMarkers = new THREE.Group();
    this.trueScaleMarkers.visible = false;
    this.scene.add(this.trueScaleMarkers);
    this._trueScaleMarkerMap = new Map();
    // ⭐ 真实比例模式专用：实心「体积符号盘」
    this._volumeDiscMap = new Map();
  }

  /**
   * 生成「实心圆盘 + 亮边」贴图（真实比例模式的体积符号用）。
   *
   * ⚠️ 为什么不用柔光点（_radialTexture）：
   *   柔光点在深空背景上几乎看不出"大小"——
   *   3px 的柔光点和 9px 的柔光点，实际亮度面积差异只有 9 倍，
   *   但因为边缘衰减，视觉上更像"同一颗星，只是亮一点"。
   *   实心圆盘 + 高对比亮边才能把**直径差异**一眼读出来。
   *
   * @param {string} color  天体色
   * @param {boolean} isSun 太阳用更亮的橙金 + 额外外光环
   */
  _discTexture(color, isSun = false) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    const cx = 128, cy = 128, R = 104;

    let rgb = '255,255,255';
    const hex = String(color || '').trim();
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (m) {
      const n = parseInt(m[1], 16);
      rgb = `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
    } else {
      const rm = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(hex);
      if (rm) rgb = `${rm[1]},${rm[2]},${rm[3]}`;
    }
    if (isSun) rgb = '255,178,72';

    // ⭐ 太阳：外加一圈柔和光环，让它在密集的内太阳系里一眼可辨
    if (isSun) {
      const halo = g.createRadialGradient(cx, cy, R * 0.7, cx, cy, 126);
      halo.addColorStop(0.0, 'rgba(255,178,72,0.55)');
      halo.addColorStop(0.6, 'rgba(255,140,40,0.18)');
      halo.addColorStop(1.0, 'rgba(255,120,20,0)');
      g.fillStyle = halo;
      g.fillRect(0, 0, 256, 256);
    }

    // 外圈亮边（近白色，保证在深空背景和行星本体上都能读出轮廓）
    g.beginPath();
    g.arc(cx, cy, R, 0, Math.PI * 2);
    g.strokeStyle = isSun ? 'rgba(255,244,214,0.98)' : 'rgba(255,255,255,0.88)';
    g.lineWidth = isSun ? 13 : 10;
    g.stroke();

    // ⭐ 太阳：实心盘（主角，必须最醒目）
    //   其它天体：**空心环 + 中心小实心点**
    //   ⇒ 真实比例模式的内太阳系非常拥挤（水/金/地/火全挤在 39 单位内），
    //     实心盘会互相遮挡、也遮住标签引线；空心环只画边，
    //     既保留"直径差异"的读数，又不糊住邻居。
    if (isSun) {
      const grd = g.createRadialGradient(cx, cy - R * 0.25, R * 0.05, cx, cy, R);
      grd.addColorStop(0.0, 'rgba(255,214,140,1.0)');
      grd.addColorStop(0.55, 'rgba(255,178,72,0.95)');
      grd.addColorStop(1.0, 'rgba(255,150,50,0.88)');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(cx, cy, R - 5, 0, Math.PI * 2);
      g.fill();
    } else {
      // 环内极淡的天体色晕（只留一点点，暗示颜色但不遮挡）
      const grd = g.createRadialGradient(cx, cy, R * 0.72, cx, cy, R);
      grd.addColorStop(0.0, `rgba(${rgb},0.0)`);
      grd.addColorStop(0.85, `rgba(${rgb},0.22)`);
      grd.addColorStop(1.0, `rgba(${rgb},0.42)`);
      g.fillStyle = grd;
      g.beginPath();
      g.arc(cx, cy, R - 5, 0, Math.PI * 2);
      g.fill();
      // 中心小实心点：标出天体的确切位置（直径只有大环的 18%）
      g.beginPath();
      g.arc(cx, cy, R * 0.18, 0, Math.PI * 2);
      g.fillStyle = `rgba(${rgb},0.98)`;
      g.fill();
      g.beginPath();
      g.arc(cx, cy, R * 0.18, 0, Math.PI * 2);
      g.strokeStyle = 'rgba(255,255,255,0.9)';
      g.lineWidth = 5;
      g.stroke();
    }

    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  _trueScaleMarkerFor(id, color) {
    let m = this._trueScaleMarkerMap.get(id);
    if (m) return m;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this._radialTexture(color || '#ffffff'),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0.95,
      // ⭐⭐ **必须显式设 false**（2026-12-09 修）——
      //   SpriteMaterial.sizeAttenuation 默认是 **true**（three r160
      //   vendor/three.module.js:31633），此时 Sprite 的世界尺寸固定，
      //   屏幕像素随距离缩小：远景 3400 单位处 1 单位只剩 0.32px ⇒ **完全看不见**。
      //   设 false 后 scale.y 才是纯屏幕比例，屏幕px = scale.y·H/(4·tan(fov/2))。
      //   ⇒ 观测模式的小天体标记点此前**从来没生效过**，
      //     这才是「只看得见标签、看不见行星」的另一半根因。
      sizeAttenuation: false,
    }));
    spr.userData.target = id;
    this.trueScaleMarkers.add(spr);
    m = { sprite: spr };
    this._trueScaleMarkerMap.set(id, m);
    return m;
  }

  /**
   * 真实比例模式专用的「体积符号盘」——
   * 与观测模式的柔光点分开，两种模式用不同的视觉语言。
   */
  _volumeDiscFor(id, color) {
    let m = this._volumeDiscMap.get(id);
    if (m) return m;
    const isSun = id === 'sun';
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this._discTexture(color || '#ffffff', isSun),
      depthWrite: false,
      depthTest: false,
      transparent: true,
      opacity: 1.0,
      // ⭐ 同上：必须 false，否则远景下缩成一个点
      sizeAttenuation: false,
    }));
    spr.userData.target = id;
    spr.renderOrder = 900;
    this.trueScaleMarkers.add(spr);
    m = { sprite: spr };
    this._volumeDiscMap.set(id, m);
    return m;
  }

  /**
   * 更新可见点标记：观测模式与真实比例模式**都启用**。
   *
   * ⭐⭐ 尺寸策略（2026-12-09）—— 两种模式用**不同的规则**：
   *
   * 【观测模式 observed】
   *   本体本身已有真实相对比例（太阳 29px / 木星 10px / 地球 2px），
   *   标记点只用来"补足最小的那些"，所以：
   *     **本体 < 2px 才画，点固定 3px**
   *   旧规则 `clamp(bodyPx×1.15+1.5, 2.5, 7)` 有个隐患：
   *   本体 4.6px 的天王星会拿到 7px 的点 —— 看起来比木星（本体 8.8px）
   *   只差一点点，等于用标记点**篡改了体积感知**，与本功能的目的相反。
   *   ⇒ 现在只有亚像素天体（地球 1.8px / 火星 1.4px / 水星 1.0px）
   *     才补一个 3px 的提示点，本体 ≥2px 的一律不画。
   *
   * 【真实比例模式 true】
   *   全景视距下**所有**天体都是亚像素（实测太阳 0.30px、地球 0.003px，
   *   视距 3400）—— 物理上「太阳在 1 AU 外角直径只有 0.53°」就必然如此，
   *   而真实比例的语义要求本体严格按物理值绘制，不能靠放大本体来"制造"差异。
   *   ⇒ 真实比例模式改用**实心「体积符号盘」**（见下）。
   * ⚠️⚠️ 2026-12-09 再改：真实比例模式改用**实心「体积符号盘」**。
   *   柔光点在深空背景上读不出"直径"——3px 与 9px 的柔光点，
   *   边缘衰减后视觉上更像"同一颗星、亮一点"，而不是"两个不同大小的天体"。
   *   实心圆盘 + 高对比白边才能把直径差异一眼读出来。
   *   ⇒ 观测模式继续用柔光点（本体够大时根本不画）；
   *   ⇒ 真实比例模式用实心盘（本体全是亚像素，符号盘才是唯一可读的体积线索）。
   *
   * ⭐⭐ **符号盘直径的映射规则（关键设计，2026-12-09 二次修订）**：
   *   最初用「真实半径比 ^0.42」映射到 2.2~9px，**失败**：
   *     木星/地球真实半径比 11.2 → 0.42 次幂后只剩 1.6 倍，
   *     画面上木星和火星的盘看着一样大，等于没表达差异。
   *   根因：0.42 次幂的作用就是**压缩**极端比例，
   *   而它压缩掉的恰恰是我们要表达的那部分差异。
   *
   *   ⇒ 改为**直接复用观测模式的 `scaleRadius` 三段幂映射**：
   *       discPx = DISC_MIN + (scaleRadius(km)/scaleRadius(SUN))·(DISC_MAX−DISC_MIN)
   *     一举解决三件事：
   *       ① 符号盘之间的相对大小 = 观测模式下天体的相对大小
   *          ⇒ 两个模式的"体积语义"统一，用户切模式时认知连贯；
   *       ② 三段映射对**巨行星 vs 类地**这一段用 p=0.95（几乎不压缩），
   *          木星/地球 = 5.1×，而 0.42 次幂只能给 1.6×；
   *       ③ 太阳单独一段锚到最大 ⇒ 符号盘 21px，地球只有 4px（5.3 倍差距）。
   *
   *   实测直径（4~21px 区间，探针实测值）：
   *     太阳 21.0 / 木星 9.82 / 土星 9.19 / 天王星 5.37 / 海王星 5.34
   *     地球 4.33 / 金星 4.30 / 火星 4.02 / 水星 3.89 / 谷神星 3.44
   *
   *   ⚠️ 符号盘**只在本体 < 6px 时画**（远景）。
   *      近景聚焦某颗行星时本体已经很大（几十~几百 px），
   *      再盖一个符号盘会糊住纹理，而且那时本体自己就说明了真实大小。
   */
  _updateTrueScaleMarkers() {
    if (!this.trueScaleMarkers) return;
    this.trueScaleMarkers.visible = true;

    const H = this.renderer.domElement.clientHeight || 900;
    const k = (this.camera.fov * DEG) / 2;
    // ⭐⭐ 观测模式：本体小于这个像素才叠体积符号盘。
    //   本体 ≥14px 时本体自己就够清楚（还带着纹理细节），
    //   再叠一个同尺寸的符号盘只会糊住它、喧宾夺主。
    //
    //   ⚠️ **太阳是例外**：它必须画符号盘。
    //     太阳本体全景下 ~30px，木星符号盘只有 14px —— 差 2.1×，
    //     而真实的太阳/木星半径比是 9.9×。太阳的 30px 实心橙金盘
    //     （比木星盘大一倍多、带外光环）是「太阳显著更大」最直观的表达。
    const OBS_DISC_BODY_PX = 14.0;
    // 真实模式：本体超过这个像素就不画符号盘（近景看真实本体）
    const TRUE_BODY_PX = 6.0;

    for (const [id, b] of this.bodies) {
      const col = b.data && b.data.color ? b.data.color : '#ffffff';
      let m = this._trueScaleMarkerMap.get(id);
      if (!m) m = this._trueScaleMarkerFor(id, col);
      const disc = this._volumeDiscFor(id, col);

      const dist = this.camera.position.distanceTo(b.group.position);
      const bodyPx = (b.rVisual || b.r) * 2 / this._worldPerPixel(dist);

      let markPx;
      let show;
      const km = (b.data && b.data.radius) || 0;
      markPx = volumeDiscPx(km, id);
      if (this.mode === 'true') {
        // 真实比例：远景（本体太小）画**体积符号盘**
        show = bodyPx < TRUE_BODY_PX && dist < this.camera.far * 0.5;
      } else {
        // 观测模式：**本体够大就靠本体说话，本体太小才叠符号盘**。
        //
        // ⭐⭐ 2026-12-09 改：观测模式原来只用固定 3px 的柔光点，
        //   只能表达"那里有个东西"，**完全无法表达体积差异**
        //   （实测地球 1.6px / 木星 7.8px —— 地球根本看不出是球）。
        //   ⇒ 观测模式改用与真实模式**同一张**符号盘目标像素表
        //     （VOLUME_DISC_PX）：太阳 30px / 木星 14px / 地球 6px，
        //     体积差异一眼可辨。
        //   阈值 14px：本体已经大于 14px 时本体自己就够清楚，
        //   再叠一个同尺寸的符号盘只会糊住纹理。
        show = bodyPx < OBS_DISC_BODY_PX && dist < this.camera.far * 0.5;
        // ⭐ 太阳例外：它**必须**画符号盘（见 OBS_DISC_BODY_PX 的注释）。
        //   但本体已经明显大于符号盘时（聚焦内太阳系时太阳本体 61px
        //   而符号盘只有 30px）就撤掉，否则套个小盘在大球上很怪。
        if (id === 'sun') show = bodyPx < markPx * 1.6 && dist < this.camera.far * 0.5;
      }

      // 柔光点：**只在观测模式**用（真实模式由符号盘代替，避免两层叠加）
      //
      // ⚠️⚠️ Sprite 像素换算 = `2 × px × tan(fov/2) / H`（见 _labelScaleFor 推导）。
      //
      //   【three.js r160 Sprite 顶点着色器语义（vendor/three.module.js:14110）】
      //   ```glsl
      //   scale.x = length(modelMatrix[0].xyz);   // 世界尺寸
      //   #ifndef USE_SIZEATTENUATION
      //     if (isPerspective) scale *= -mvPosition.z;   // 深度补偿 → 抵消透视
      //   #endif
      //   alignedPosition = (position.xy - (center - 0.5)) * scale;
      //   ```
      //   Sprite quad 的 position.xy ∈ [-0.5, 0.5] ⇒ alignedPosition 半宽 = 0.5*scale。
      //   投影：NDC.y = m[5] * (0.5*scale*(-z)) / (-z) = 0.5*scale / tan(fov/2)
      //   屏幕半高 px = NDC.y * H/2 = scale*H/(4*tan)
      //   ⇒ **直径 px = scale*H/(2*tan)** ⇒ 反解 **scale = 2*px*tan/H**
      //
      //   【2026-12-09 实测复核】符号盘 scale.y=0.04349, H=800, fov=45(tan=1)：
      //     公式 2*px*tan/H → 预测 34.1px；公式 4*px*tan/H → 预测 17.1px
      //     PIL 实测画面橙色斑 **35×32px** ⇒ 公式 2 正确。
      //   ⇒ 之前用 4× **把每个 Sprite 都画成了标称的 2 倍**（标签也偏大一倍）。
      m.sprite.visible = (this.mode === 'true') ? false : show;
      if (m.sprite.visible) {
        const sy0 = (2 * markPx * Math.tan(k)) / H;
        m.sprite.position.copy(b.group.position);
        m.sprite.scale.set(sy0, sy0, 1);
      }

      // 体积符号盘：**两种模式都画**（同一套视觉语言）。
      //   · 观测模式：本体 < 14px 时叠加（本体现身够大时不画）
      //   · 真实模式：本体 < 6px 时叠加（远景全是亚像素，符号盘是唯一线索）
      disc.sprite.visible = show;
      if (disc.sprite.visible) {
        const sy = (2 * markPx * Math.tan(k)) / H;
        disc.sprite.position.copy(b.group.position);
        disc.sprite.scale.set(sy, sy, 1);
      }
    }
  }

  /* ─────────────── 构建太阳 ─────────────── */
  async buildSun() {
    const r = scaleRadius(SUN.radius, this.mode);
    // ⚠️ sunMesh 本身只是一个「不可见的占位球」：拾取、标签锚点、屏幕尺寸补偿
    //    （applyScreenSizeCompensation 每帧改 mesh.scale）都依赖它。
    //    真正渲染的是挂在它下面的代码版太阳（src/sun-code.js）。
    const geo = new THREE.SphereGeometry(r, 96, 96);
    const mat = new THREE.MeshBasicMaterial({ color: 0x000000 });
    mat.visible = false;                       // 占位球不渲染，只用于拾取/标签
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'sun';

    const group = new THREE.Group();
    group.add(mesh);

    // ⭐ 代码版太阳（移植自 行星_动态16K/代码版本太阳.html）：
    //    日面本体 + 1.28 倍火焰绒边日冕壳 + 远场辉光片 + 12 组日珥磁力环。
    //    几何体全部单位半径，setRadius(r) 缩放后挂在 sunMesh 下 ——
    //    这样 applyScreenSizeCompensation 改 mesh.scale 时整套太阳一起跟着走。
    const codeSun = buildCodeSun();
    codeSun.setRadius(r);
    mesh.add(codeSun.group);
    this.sunCode = codeSun;
    // 太阳自转轴倾角 7.25°（原页面设定）
    group.rotation.z = THREE.MathUtils.degToRad(7.25);

    this.sunGlows = [];
    this.sunHalo = null;

    this.scene.add(group);
    this.sunGroup = group;
    this.sunMesh = mesh;
    this.sunRadiusUnits = r;
    this.bodies.set('sun', { group, mesh, data: SUN, r, isSun: true, id: 'sun' });
    this.pickables.push(mesh);
    this.sunLight.position.set(0, 0, 0);

    // 程序化日珥已由代码版太阳自带（12 组贝塞尔磁环），旧的条带日珥与长射线不再生成
    this.prominences = [];
    this.solarRays = null;
    this.sunModel = null;
  }

  /**
   * 日珥（prominence）：沿磁力线拱起的等离子体环。
   *
   * 做法：每条日珥是一条从日面 A 点拱起到日面 B 点的弧线，
   * 沿弧线铺一条**带宽度**的条带（不是 1px 的 Line），
   * 宽度沿弧线从根部到顶端收窄，颜色由橙红渐隐到透明。
   *
   * ⚠️ 为什么不用 THREE.Line：WebGL 下 Line 的 linewidth 恒为 1px，
   *    20 条 1px 细线既看不见也显得很"线框"，完全没有等离子体的体积感。
   *    条带用两个顶点排成三角形带，才能做出粗细渐变。
   *
   * 顶点动画：拱起高度随时间呼吸（sin），根部固定在日面、顶端起伏。
   * 加色混合让密集处更亮，视觉上像喷发的火舌。
   */
  _buildProminences(parent, r) {
    this.prominences = [];
    const COUNT = 18;
    for (let i = 0; i < COUNT; i++) {
      // 斐波那契球面分布 + 抖动，避免聚成一团
      const k = i + 0.5;
      const phi = Math.acos(1 - 2 * k / COUNT);
      const theta = Math.PI * (1 + Math.sqrt(5)) * k;
      const base = new THREE.Vector3(
        Math.sin(phi) * Math.cos(theta),
        Math.cos(phi),
        Math.sin(phi) * Math.sin(theta)
      );
      const tangent = new THREE.Vector3(-base.z, 0, base.x).normalize();
      if (tangent.lengthSq() < 1e-6) tangent.set(1, 0, 0);
      const spread = 0.09 + Math.random() * 0.15;
      const a = base.clone().addScaledVector(tangent, spread).normalize();
      const b = base.clone().addScaledVector(tangent, -spread * (0.7 + Math.random() * 0.6)).normalize();

      const SEG = 24;
      // 每个截面 2 个顶点（上缘、下缘）→ 三角形带
      const verts = new Float32Array((SEG + 1) * 2 * 3);
      const alphas = new Float32Array((SEG + 1) * 2);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
      const idx = [];
      for (let s = 0; s < SEG; s++) {
        const a0 = s * 2, a1 = s * 2 + 1, b0 = (s + 1) * 2, b1 = (s + 1) * 2 + 1;
        idx.push(a0, a1, b0, a1, b1, b0);
      }
      geo.setIndex(idx);

      // 氢α谱线的橙红色
      const color = new THREE.Color().setHSL(0.035 + Math.random() * 0.03, 1.0, 0.6);
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        uniforms: { uColor: { value: color }, uOpacity: { value: 0 } },
        vertexShader: `
          attribute float aAlpha;
          varying float vA;
          void main() {
            vA = aAlpha;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          uniform vec3 uColor;
          uniform float uOpacity;
          varying float vA;
          void main() {
            float a = vA * uOpacity;
            if (a < 0.004) discard;
            gl_FragColor = vec4(uColor * (0.7 + 0.8 * a), a);
          }`,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 5;
      parent.add(mesh);

      this.prominences.push({
        mesh, mat, a, b, SEG,
        height: 0.14 + Math.random() * 0.30,   // 拱起高度（相对半径）
        // 条带半宽（相对半径）。真实日珥的横向尺度约为太阳半径的 2%~5%，
        // 旧值 0.006~0.022（0.6%~2.2%）偏细 —— 在半径 21 单位的场景里
        // 只有 0.13~0.47 单位宽，近看就是一根"歪丝"，不像火舌。
        width: 0.018 + Math.random() * 0.038,
        phase: Math.random() * Math.PI * 2,
        speed: 0.22 + Math.random() * 0.45,
      });
    }
  }

  /**
   * 太阳辐射：从日面向外射出的**光线束**（不是粒子）。
   *
   * 为什么换掉粒子
   * ──────────────
   * 旧实现是 900 个 1.6px 的点，从 1.02R 匀速吹到 2.9R 再回收。
   * 在屏幕上看到的是「一堆小颗粒不停往外冒」——用户的原话是
   * 「不停地向外辐射出微小的颗粒，应该改成向外辐射光线的效果」。
   *
   * 光线的建模方式
   * ──────────────
   * 每条光线 = 一根**从日面射向远方、带渐隐的锥形条带**：
   *   · 根部紧贴日面（1.0R），尖端伸到 3.6R 外；
   *   · 沿轴向用顶点色做衰减（根部亮 → 尖端透明），
   *     这样看起来像一束射出去就消散的光，而不是一根棍子；
   *   · 横向也做中心亮边缘淡（用 Sprite 式的朝向成对顶点 + 顶点色，
   *     边缘顶点 alpha 0，中心 alpha 1）—— 得到"光束"而不是"薄片"。
   *
   * 为什么用三角带而不是 Line
   * ──────────────────────────
   * WebGL 的 linewidth 恒为 1px，画出来是发丝，完全没有"光芒"的体积感。
   * 三角带可以在顶点着色器里按像素宽度撑开，近远都稳定。
   *
   * 呼吸与摇曳：整体随日面活动做低频明暗脉动（uPulse），
   * 每束光有独立的相位，避免像一圈静态的刺猬。
   */
  _buildSolarRays(parent, r) {
    const N = 200;               // 光线数量
    const SEG = 10;              // 每条光线的纵向分段（做渐隐插值）
    const positions = [];
    const alphas = [];
    const sides = [];
    const seeds = [];            // 每条光线的方向/相位/长度

    // 在球面上均匀撒方向（Fibonacci 球分布比纯随机更均匀，
    // 纯随机会在极点附近扎堆，形成两条明显的"极冠光束"）
    const GA = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2;
      const rad = Math.sqrt(Math.max(0, 1 - y * y));
      const th = GA * i;
      const dir = new THREE.Vector3(Math.cos(th) * rad, y, Math.sin(th) * rad);
      seeds.push({
        dir,
        phase: Math.random() * Math.PI * 2,
        // 长度：大多数是中等长度，少量特别长（形成"光芒四射"的层次）
        len: 1.5 + Math.pow(Math.random(), 2.2) * 3.2,
        width: 0.020 + Math.random() * 0.030,
      });
    }

    // 构建几何：每条光线 SEG 个截面，每个截面 2 个顶点（左右边缘）
    const ortho = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    const idx = [];
    for (let i = 0; i < N; i++) {
      const s = seeds[i];
      // 与 dir 垂直的两个基向量（只要一个，另侧镜像即可）
      ortho.set(0, 1, 0);
      if (Math.abs(s.dir.y) > 0.95) ortho.set(1, 0, 0);
      tmp.crossVectors(s.dir, ortho).normalize();

      const base = positions.length / 3;
      for (let k = 0; k <= SEG; k++) {
        const u = k / SEG;                        // 0=根部 1=尖端
        // 半径剖面：根部**离开**日面一点点（1.06R），再向外延伸。
        //
        // ⚠️ 为什么根部要抬到 1.06R 而不是贴着 1.0R：
        //    太阳本体是个有噪声起伏的球（米粒组织），真实半径在
        //    1.0R 上下抖动。光线根部正好画在 1.0R 上时，
        //    一半埋进球面、一半露出来 —— 视觉上就是一圈「方块台阶」，
        //    尤其在日面正对镜头时非常明显。
        //    抬到 1.06R 让根部完全浮在球外，再靠 alpha 渐隐衔接。
        const rr = 1.06 + s.len * u;
        // 宽度剖面：根部略宽，尖端收细（光束的自然收束）
        const w = s.width * (1.0 - u * 0.72);
        // 沿轴向衰减：根部先从 0 渐入（衔接日面），中段最亮，尖端完全透明
        const fadeIn = Math.min(1, u / 0.14);      // 前 14% 渐入，避免硬边
        const fadeOut = Math.pow(1 - u, 1.5);
        const aBase = fadeIn * fadeOut;
        // 每个截面排 **3 个顶点**（左边缘 / 中线 / 右边缘）。
        //
        // ⚠️ 为什么不是 2 个（只有左右边缘）：
        //    2 顶点条带的横向亮度是**线性插值**出来的，
        //    中线亮度 = 两端 alpha 的平均值，边缘也是同一 alpha ——
        //    边缘不淡出，从侧面看就是一根硬边细棍，不像光束。
        //    3 顶点可以显式指定：边缘 alpha≈0、中线 alpha=1，
        //    片元里再按 |vSide| 做一次平方柔化，得到真正的光束截面。
        const aEdge = aBase * 0.06;                // 边缘几乎全透
        const aMid = aBase;
        const offs = [-w, 0, w];
        const avs = [aEdge, aMid, aEdge];
        const sds = [-1, 0, 1];
        for (let q = 0; q < 3; q++) {
          positions.push(
            s.dir.x * rr + tmp.x * offs[q],
            s.dir.y * rr + tmp.y * offs[q],
            s.dir.z * rr + tmp.z * offs[q]
          );
          alphas.push(avs[q]);
          sides.push(sds[q]);
        }
      }
      // 每个截面 3 顶点 → 每段 2 个四边形（4 个三角形）
      for (let k = 0; k < SEG; k++) {
        const r0 = base + k * 3, r1 = r0 + 3;
        // 左半：[r0+0, r0+1, r1+0, r1+1]
        idx.push(r0, r1, r0 + 1, r0 + 1, r1, r1 + 1);
        // 右半：[r0+1, r0+2, r1+1, r1+2]
        idx.push(r0 + 1, r1 + 1, r0 + 2, r0 + 2, r1 + 1, r1 + 2);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alphas, 1));
    geo.setAttribute('aSide', new THREE.Float32BufferAttribute(sides, 1));
    geo.setIndex(idx);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xffd08a) },
        uPulse: { value: 1.0 },
        uRadius: { value: r },
      },
      vertexShader: /* glsl */`
        attribute float aAlpha;
        attribute float aSide;
        varying float vAlpha;
        varying float vSide;
        void main() {
          vAlpha = aAlpha;
          vSide = aSide;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        uniform vec3 uColor;
        uniform float uPulse;
        varying float vAlpha;
        varying float vSide;
        void main() {
          // 横向柔化：条带只有左右两个顶点，中间靠插值得到亮度剖面。
          // |vSide| = 0 是中线（最亮），= 1 是边缘（淡出）。
          // 不做柔化的话，从侧面看就是一根硬边的细棍子，不像"光束"。
          float soft = 1.0 - abs(vSide);
          soft = soft * soft;                 // 向边缘压得更快，中心更集中
          float a = vAlpha * uPulse * soft;
          if (a <= 0.002) discard;
          gl_FragColor = vec4(uColor, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 4;
    parent.add(mesh);
    // 单位半径建模，由 _syncSunExtras 按视觉半径统一缩放
    mesh.scale.setScalar(r);
    mesh.frustumCulled = false;   // 包围球会被早期管线剔掉，导致光芒随机消失
    this.solarRays = { mesh, mat, seeds, baseRadius: r };
  }

  /**
   * 日珥与太阳风的逐帧动画。
   * @param {number} t 秒
   * @param {number} visualScale 太阳当前的视觉缩放（补偿后）
   */
  _updateSunActivity(t, visualScale, dtIn) {
    // 代码版太阳：推进日面湍流时间 + 自转
    //   ⚠️ uTime 必须**累加**而不是直接赋 t —— 着色器里 t = uTime * 0.06，
    //      用绝对时间（performance.now）会让噪声相位跳变。
    if (this.sunCode) {
      // ⭐⭐ 必须用**场景传进来的 dt**（2026-12-09 修）。
      //
      //   旧代码用 `t - this._sunLastT` 自己算 dt（t 是 performance.now），
      //   并钳到 0.2。而场景主循环的 dt 钳在 **0.1**。
      //   ⇒ 低帧率时两边钳制不同 → 太阳比其它天体快 2 倍。
      //   实测（1fps 无头）：木星/地球/火星 的 rotation 增量与理论值
      //   比值精确为 1.0000，而太阳是 1.76~1.94。
      //   统一用 dtIn 后，四者比值全部为 1。
      const dt = dtIn != null
        ? dtIn
        : (this._sunLastT == null ? 0 : Math.min(Math.max(t - this._sunLastT, 0), 0.2));
      this._sunLastT = t;
      this.sunCode.uniforms.uTime.value += dt * 1.15;      // 原页面 flowSpeed 默认 1.15

      // ⭐⭐ 自转必须与其它行星用**同一个时间基准**（2026-12-09 修）。
      //
      //   旧代码：`this._sunSpin += dt * 0.12`（rad / 现实秒），
      //   和 `timeScale` 完全无关 —— 于是：
      //     · 实时档   → 52 秒转一圈（真实是 25.4 天，快了 4.2 万倍）
      //     · 1天/秒   → 还是 52 秒转一圈（**切档位毫无变化**）
      //   这就是用户反馈的「太阳/木星自转不随档位变化，且比实时转速高得多」。
      //
      //   现在与 `_updateBodies` 里行星的公式完全一致：
      //     rad = (dt · timeScale / 3600) · (2π / rotationHours)
      //   太阳 rotation = 609.12 小时 = 25.38 天 ⇒ 实时档下几乎纹丝不动，
      //   切到「1天/秒」则每 25.4 秒转一圈 —— 与物理一致。
      const dtSim = dt * this.timeScale;
      this._sunSpin = (this._sunSpin || 0)
        + (dtSim / 3600) * (2 * Math.PI / (SUN.rotation || 609.12));
      this.sunCode.setSpin(this._sunSpin);
    }

    const R = this.sunRadiusUnits * visualScale;
    if (this.prominences) {
      const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpD = new THREE.Vector3();
      const tmpT = new THREE.Vector3(), tmpNext = new THREE.Vector3();
      for (const p of this.prominences) {
        // 呼吸：高度在 0.35~1.0 之间脉动，每个周期末淡出再随机换位置感
        const breathe = 0.55 + 0.45 * Math.sin(t * p.speed + p.phase);
        const h = 1 + p.height * breathe;
        const posAttr = p.mesh.geometry.getAttribute('position');
        const alphaAttr = p.mesh.geometry.getAttribute('aAlpha');
        const dot = THREE.MathUtils.clamp(p.a.dot(p.b), -1, 1);
        const omega = Math.acos(dot);
        const sn = Math.sin(omega);
        for (let k = 0; k <= p.SEG; k++) {
          const u = k / p.SEG;
          // 球面线性插值两个落脚点
          let dir;
          if (omega < 1e-5) dir = tmpA.copy(p.a);
          else {
            dir = tmpA.copy(p.a).multiplyScalar(Math.sin((1 - u) * omega) / sn)
              .add(tmpB.copy(p.b).multiplyScalar(Math.sin(u * omega) / sn));
          }
          // 拱起量：sin(πu) 使中段最高、两端回到日面
          //
          // ⚠️ 纯 sin(πu) 是**对称拱桥**，看起来像圆弧而不是火舌。
          //    真实日珥是一侧"根部"喷起、另一侧"顶部"飘散 ——
          //    所以用 pow(sin(πu), 0.65) 把峰往前半段挪，
          //    后半段拖出一条长长的、越来越淡的尾巴。
          const rise = Math.pow(Math.sin(Math.PI * u), 0.65);
          const rr = (1 + (h - 1) * rise) * R;
          const px = dir.x * rr, py = dir.y * rr, pz = dir.z * rr;

          // 条带宽度方向：必须**垂直于弧线走向**。
          //
          // ⚠️ 旧写法 tmpD.set(-dir.z, 0, dir.x) 是「极轴Y × 径向」，
          //    得到的切向跟弧线走向**不垂直**（弧线走向是 a→b 的切向），
          //    条带被拉歪，近看就是一根歪斜的细丝而不是一撮火舌。
          //
          // 简洁可靠的做法：
          //   1) 弧线走向 T = 当前点与下一插值点的差分（方向足够精确）
          //   2) 宽度方向 D = normalize(cross(T, 径向))
          //      —— D 既垂直于弧线，又垂直于径向，正好落在切平面内。
          //
          // 另外加一个「径向厚度」分量：纯切向的条带是「刀片」，
          // 从正面看是火舌、从侧面看是一条线。混入一点径向厚度后，
          // 无论从哪个方向看都有体积感。
          const uN = Math.min(1, u + 1 / p.SEG);
          const sN = omega < 1e-5 ? 1 : Math.sin((1 - uN) * omega) / sn;
          const tN = omega < 1e-5 ? 0 : Math.sin(uN * omega) / sn;
          tmpNext.copy(p.a).multiplyScalar(sN).addScaledVector(p.b, tN);
          if (tmpNext.lengthSq() < 1e-12) tmpNext.copy(dir);
          else tmpNext.normalize();
          tmpT.copy(tmpNext).sub(dir);
          if (tmpT.lengthSq() < 1e-12) {
            // 弧线末端：用 a→b 的球面切向兜底
            tmpT.copy(p.b).addScaledVector(p.a, -p.a.dot(p.b));
          }
          tmpT.normalize();
          // D = T × 径向（纯切向）
          tmpD.copy(tmpT).cross(dir);
          if (tmpD.lengthSq() < 1e-10) {
            tmpD.set(-dir.z, 0, dir.x);
            if (tmpD.lengthSq() < 1e-10) tmpD.set(1, 0, 0);
          }
          tmpD.normalize();
          // 根部宽、顶部窄，并随拱起高度收细
          const w = p.width * R * (1 - 0.35 * rise) * (0.7 + 0.5 * breathe);
          // 径向厚度：只加在根部（根部还埋在日面里），顶部几乎没有
          const th = w * 0.55 * (1 - u * 0.85);
          // 合成方向：切向为主 + 少量径向
          const dx = tmpD.x + dir.x * th / Math.max(1e-6, w);
          const dy = tmpD.y + dir.y * th / Math.max(1e-6, w);
          const dz = tmpD.z + dir.z * th / Math.max(1e-6, w);

          posAttr.setXYZ(k * 2, px - dx * w, py - dy * w, pz - dz * w);
          posAttr.setXYZ(k * 2 + 1, px + dx * w, py + dy * w, pz + dz * w);
          // 透明度：根部最实（u=0 是"根部喷口"），沿弧线逐渐消散。
          // ⚠️ 不能用 sin(πu) 做主项 —— 那会让两端都暗、中间亮，
          //    变成一个"发光的环"，而不是一道喷起后消散的火舌。
          const av = Math.pow(1 - u, 0.85) * 0.85 + 0.15 * (1 - Math.abs(u - 0.15) * 2);
          alphaAttr.setX(k * 2, Math.max(0, Math.min(1, av)));
          alphaAttr.setX(k * 2 + 1, Math.max(0, Math.min(1, av)));
        }
        posAttr.needsUpdate = true;
        alphaAttr.needsUpdate = true;
        // 透明度：随呼吸同步，太扁时几乎隐形，拱起时最亮
        p.mat.uniforms.uOpacity.value = 0.25 + 0.95 * Math.pow(Math.max(0, breathe), 1.4);
      }
    }

    if (this.solarRays) {
      const sr = this.solarRays;
      // 整体明暗呼吸：两层不同频率的正弦叠加，避免机械式规律脉动。
      // 0.82~1.18 之间摆动 —— 再大就会闪得像故障灯。
      const pulse = 1.0
        + 0.10 * Math.sin(t * 0.9)
        + 0.06 * Math.sin(t * 2.3 + 1.7);
      sr.mat.uniforms.uPulse.value = pulse;
      // 按视觉半径统一缩放（内部用单位半径建模）
      sr.mesh.scale.setScalar(R);
    }
  }

  /**
   * 生成径向渐变贴图（加色混合用）。
   * 早期版本在 0.25 处的颜色表达式写错（条件恒为真），
   * 导致 0→0.25 段完全不透明、边缘硬切，看起来像实心圆盘而不是光晕。
   */
  _radialTexture(color) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');

    // '#rrggbb' → 'rgba(r,g,b,a)'
    let rgba = 'rgba(255,255,255,1)';
    const hex = String(color).trim();
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (m) {
      const n = parseInt(m[1], 16);
      rgba = `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},1)`;
    } else if (/^rgba?\(/.test(hex)) {
      rgba = hex.startsWith('rgb(') ? hex.replace('rgb(', 'rgba(').replace(')', ',1)') : hex;
    }
    const rgbaAt = (a) => rgba.replace(/,\s*[\d.]+\)$/, `,${a})`);

    const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grd.addColorStop(0.0, rgbaAt(1.0));
    grd.addColorStop(0.18, rgbaAt(0.62));
    grd.addColorStop(0.42, rgbaAt(0.20));
    grd.addColorStop(0.70, rgbaAt(0.05));
    grd.addColorStop(1.0, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /* ─────────────── 构建行星 ─────────────── */
  async buildPlanets() {
    // ⭐ 2026-12-08 贴图升级：改用 CelestiaContent hires 的 NASA 实测图
    //   （4096×2048 等距圆柱投影，2:1 正好匹配球面 uv）。
    //   · hi_* 系列是直接从 hires 装来的完整图，不再有 truncated 问题；
    //   · 旧的 8k_mercury / 8k_venus_surface 是残缺文件（浏览器解码失败 → 全黑球），
    //     旧 8k_saturn 极区是绿灰横纹（不是真实土星极涡）；
    //   · hi_saturn 极区是正确的青蓝色极涡，hi_mercury 是真实的深棕色。
    //   海王星：CelestiaContent 的 hires 里没有，用原 2k（贴图本身干净）。
    const texNames = {
      mercury: 'hi_mercury',
      venus: 'venus_clouds_4k',
      earth: '8k_earth_daymap',
      mars: 'hi_mars',
      jupiter: '8k_jupiter',
      // ⭐ 土星用**云带对比度增强版**（2026-12-09）：
      //   hi_saturn 原始贴图的中纬度行亮度极差只有 44/255，
      //   在漫反射光照下云带几乎看不见（截图里本体是一片白）。
      //   saturn_bands_4k.jpg 把行亮度极差拉到 76（+73%），
      //   同时保持暖奶油色（采样 240/223/193），极区青蓝极涡不变。
      saturn: 'saturn_bands_4k',
      uranus: 'hi_uranus', neptune: '2k_neptune',
    };

    // ⭐ 代码版木星（src/jupiter-code.js）用的贴图必须单独加载：
    //    大红斑涡旋的经纬度是在这张 NASA 卡西尼图的贴图坐标系里拟合的。
    const jupTex = await loadJupiterCodeTextures();

    // ⭐⭐ 2026-12-09：7 颗行星的**本体**改用「行星_动态16K」里的 FBX 模型。
    //   由 tools/fbx_planets_to_glb.py 离线转成 models/planets/<id>.glb：
    //     · 几何体已归一化到**赤道半径 1.0**、北极朝 +Y，
    //       所以运行时只要 mesh.scale = 视觉半径即可（见 b.unitGeo）；
    //     · 土星/天王星/海王星的**扁率**（0.902 / 0.971 / 0.980）保留在几何体里；
    //     · 原始网格密度原样保留（用户明确要求"别改模型精度"）。
    //   木星仍用代码版三层结构（大红斑涡旋是逐帧算的，换网格就没了）。
    //   云层/大气/环不取 FBX 里的那些层：本项目已有的动态云、分层大气、
    //   卡西尼剖面环效果更好，且与既有光照/晨昏线调校配套。
    const glbPlanets = ['mercury', 'venus', 'earth', 'mars', 'saturn', 'uranus', 'neptune'];
    // ⚠️ 金星是个例外：FBX 里的「本体」贴图是**麦哲林雷达地表图**（暗棕岩石），
    //   真实金星从外面看只有硫酸云顶，根本看不到地表 —— 直接用它会让金星
    //   变回"一块棕色石头"（这个坑 2026-12-09 踩过一次）。
    //   FBX 自带的 `金星_atmo.png` 是**纯灰的云纹浮雕**（不是彩色云图），
    //   当底色只会得到一颗灰球。所以金星保留 FBX 的**几何体**，
    //   贴图换回项目里已经调好的 Y 型云纹图。
    //   uv 需要换算：FBX 的 u 比标准等距圆柱少 0.25、v 上下颠倒
    //   （见 tools/fbx_planets_to_glb.py），用 texture.repeat/offset 补偿。
    // ⭐ 2026-12-23 真实照片感升级：
    //   · 地球：换用 NASA Blue Marble 8K 深蓝海面全球图（原生 8K 直传，不降采样），
    //     配 4K 地形法线 + 海面粗糙度遮罩（海面反光、陆地哑光）。
    //   · 土星：去掉人工青色极涡，换卡西尼色带锐化校色版。
    //   · 金星：换 SSS 4K 真实硫酸云云顶图（旋涡云带细节丰富，替代偏平涂的旧图）。
    const fbxUv = { du: 0.25, flipV: true };
    const glbTexOverride = {
      venus: { name: 'venus_natural_4k', ...fbxUv, nativeRes: true },
      saturn: { name: 'saturn_cassini_4k', ...fbxUv, nativeRes: true },
      neptune: { name: 'neptune_voyager_4k', ...fbxUv, nativeRes: true },
      earth: { name: '8k_earth_daymap', ...fbxUv, nativeRes: true },
    };
    // 地球的法线/粗糙度/云/夜灯并行预取（首屏一次加载，后续切换地球零解码卡顿）
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy
      ? Math.min(16, this.renderer.capabilities.getMaxAnisotropy()) : 8;
    const fbxRepeat = [1, -1], fbxOffset = [0.25, 1];
    // ⭐ 地球云层（2027-01-01）：每次启动都用 4k_8k_地球.html 的云图生成算法（3D 球面 FBM +
    //    域扭曲 + 科氏力旋涡）现场烘一张全新的 2K 云图（随机气象种子），替换原来的静态
    //    textures/earth_clouds_4k.jpg —— 每次打开都是不同的天气系统（气旋位置/云带形态全变）。
    //    分块异步渲染不冻结启动；URL `?cloudseed=123` 可固定种子复现；失败时回退静态图。
    const earthCloudTexPromise = (async () => {
      try {
        const g = await generateEarthCloudMap();
        const tex = new THREE.CanvasTexture(g.canvas);
        tex.colorSpace = THREE.NoColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = maxAniso;
        tex.needsUpdate = true;
        this._earthCloudGen = {
          seed: g.seed, width: g.width, height: g.height, ms: g.ms, params: g.params, runtime: true,
        };
        return tex;
      } catch (e) {
        console.warn('[earth-clouds] 运行时生成失败，回退静态云图:', e);
        this._earthCloudGen = { runtime: false, error: String(e && e.message || e) };
        return loadDirectTexture('textures/earth_clouds_4k.jpg', { srgb: false, anisotropy: maxAniso });
      }
    })();
    const earthPackPromise = Promise.all([
      loadDirectTexture('textures/earth_normal_4k.png', { srgb: false, anisotropy: maxAniso, repeat: fbxRepeat, offset: fbxOffset }),
      loadDirectTexture('textures/earth_roughness_2k.jpg', { srgb: false, anisotropy: maxAniso, repeat: fbxRepeat, offset: fbxOffset }),
      earthCloudTexPromise,
      loadDirectTexture('textures/earth_night_4k.jpg', { srgb: false, anisotropy: maxAniso }),
    ]).then(([normalMap, roughnessMap, cloudMap, nightMap]) => ({
      normalMap, roughnessMap, cloudMap, nightMap,
    }));
    // 4k_8k.html 火星云生成器导出的 8K 云图（8192×4096，标准火星等距圆柱图，黑底 RGB）。
    // 生成命令见 tools/marsgen_export.js；云壳 shader 内做 地图UV = (0.75 − shellU, shellV) 换算。
    const marsCloudTexPromise = loadDirectTexture('textures/mars_clouds_8k.png', { srgb: false, anisotropy: maxAniso });
    this._marsCloudTexPromise = marsCloudTexPromise;
    // 并行预取，避免 7 个 GLB 串行 await 把首屏拖到十几秒
    const glbLoading = new Map();
    for (const id of glbPlanets) glbLoading.set(id, this._loadPlanetGLB(id));

    for (const p of PLANETS) {
      const useGLB = glbLoading.has(p.id);
      const r = scaleRadius(p.radius, this.mode);
      let tex = null;
      let geo = null;
      let mat = null;
      if (useGLB) {
        const src = await glbLoading.get(p.id);
        geo = src.geometry;
        mat = src.material;
        tex = mat.map;
        mat.metalness = 0.0;
        mat.roughness = 0.92;
        mat.side = THREE.FrontSide;
        const ov = glbTexOverride[p.id];
        if (ov) {
          const t2 = ov.nativeRes
            ? await loadDirectTexture(`textures/${ov.name}.jpg`, { srgb: true, anisotropy: maxAniso, repeat: [1, ov.flipV ? -1 : 1], offset: [ov.du || 0, ov.flipV ? 1 : 0] })
            : await loadTextureSmart(ov.name);
          if (t2) {
            // 把「标准等距圆柱 uv」换算成「FBX 的 uv」：
            //   u_fbx = u_std − du  ⇒  u_std = u_fbx + du
            //   v_fbx = 1 − v_std   ⇒  v_std = 1 − v_fbx
            t2.wrapS = t2.wrapT = THREE.RepeatWrapping;
            t2.repeat.set(1, ov.flipV ? -1 : 1);
            t2.offset.set(ov.du || 0, ov.flipV ? 1 : 0);
            t2.anisotropy = maxAniso;
            t2.needsUpdate = true;
            mat.map = t2;
            tex = t2;
          }
        }
        if (p.id === 'venus') {
          // 参考模型云顶 relief 细节：淡奶白贴图 + 极轻的云顶微法线起伏，近看不塑料
          // 金星云顶为高速层流硫酸云（柔滑人字纹），不做粗糙浮雕法线，保持照片级丝滑质感
          mat.normalMap = null;
          mat.roughness = 0.96;
          mat.metalness = 0.0;
          mat.envMapIntensity = 0.2;
          mat.needsUpdate = true;
        }
        if (p.id === 'earth') {
          const ep = await earthPackPromise;
          this._earthTexPack = ep;
          if (ep.normalMap) {
            mat.normalMap = ep.normalMap;
            mat.normalScale = new THREE.Vector2(0.52, 0.52);
          }
          if (ep.roughnessMap) {
            mat.roughnessMap = ep.roughnessMap;
            mat.roughness = 1.0;   // roughnessMap：海面 ~0.36 柔和日耀反光，陆地 ~0.95 哑光
          }
          // 夜半球非太阳直射光压到月光量级（否则环境光/补光淹没城市夜灯）
          const sunDirU = { value: new THREE.Vector3(1, 0, 0) };
          this._earthGate = applyNightSideGate(mat, 0.004, sunDirU, 0.28);
          this._earthGateSunU = sunDirU;
          mat.envMapIntensity = 0.35;
          mat.needsUpdate = true;
        }
      } else {
        tex = await loadTextureSmart(texNames[p.id]);
        const seg = p.radius > 20000 ? 96 : 64;
        geo = new THREE.SphereGeometry(r, seg, seg);
        mat = new THREE.MeshStandardMaterial({
          map: tex, roughness: 0.92, metalness: 0.0,
        });
      }
      // ⭐ 柔和晨昏线（2026-12-09）：three.js 的 saturate(dot(N,L)) 会把背光侧
      //    硬钳到 0，球体上出现一条笔直、对比极强的明暗分界线（像贴纸被切开）。
      //    注入半影后晨昏线变成柔和的弧线，暗面仍然是暗的。
      //    实测（RT 逐像素，土星本体中行）：受光面 diff≈0，
      //    暗面 R+29 G+22 B+14（暖色 R>G>B），过渡带是连续斜坡。
      //    第四个参数 = 太阳世界坐标（太阳系几何中心即原点），
      //    散射项用它算 L 方向，与 pointLights[] 数组顺序解耦。
      applySoftTerminator(mat, 0.26, p.id === 'earth' ? 0.06 : 0.12, this.sunLight.position);
      // ⭐ 地球：地表移动云影（与云壳共用同一风场函数，云飘到哪地面暗影跟到哪）
      if (p.id === 'earth' && this._earthTexPack && this._earthTexPack.cloudMap) {
        this._earthCloudShadow = applyEarthCloudShadows(
          mat, this._earthTexPack.cloudMap, { value: this.sunLight.position }
        );
      }
      // ⭐ 木星：换成代码版三层结构（主云层 + 1.004 薄雾 + 1.018 菲涅尔辉光），
      //    13 条纬度带差速刚体滑动 + 大红斑差速涡旋。
      //    直接改材质、不换网格 —— 换网格会漏掉 pickables 里的引用。
      if (p.id === 'jupiter' && jupTex.albedo) {
        const jup = buildCodeJupiter({ albedo: jupTex.albedo, normal: jupTex.normal });
        mat = jup.cloudMat;
        applySoftTerminator(mat, 0.26, 0.22, this.sunLight.position);
        this.jupiterCode = jup;
        this.dynamics = this.dynamics || { layers: [] };
      }
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = p.id;
      mesh.userData = { id: p.id, kind: 'planet', data: p };
      // FBX 转来的几何体是**单位赤道半径**：尺寸全靠 mesh.scale。
      // 先设一次正确值，免得 applyScreenSizeCompensation 之前的首帧画成单位球。
      if (useGLB) mesh.scale.setScalar(r);

      const group = new THREE.Group();
      group.add(mesh);
      this.scene.add(group);

      // 附属几何（环、大气辉光）需要跟随行星的「视觉缩放」，
      // 否则行星被屏幕尺寸补偿放大后，环却保持原大小 —— 比例立刻失真。
      const attachments = [];

      // 土星环（代码版，src/saturn-ring.js）：真实卡西尼环剖面 + 高密度颗粒 + 冰块
      if (p.id === 'saturn') attachments.push(...this._buildSaturnRings(group));
      if (p.id === 'uranus') attachments.push(...this._buildUranusRings(group));
      if (p.id === 'jupiter') attachments.push(...this._buildFaintRings(group, 0x8a7a66, 1.5, 3.1, 0.10));
      if (p.id === 'neptune') attachments.push(...this._buildNeptuneRings(group));

      // ⭐⭐ 分层大气层（2026-12-08 替换旧的纯色辉光）
      //
      //   旧版是一个 MeshBasicMaterial 的均匀色球（opacity 0.14），
      //   完全没有日照、临边增亮、散射色 —— 于是：
      //     · 金星「稠密酸性大气层」根本看不出来；
      //     · 背光面和大气一样亮，看着像贴了张半透明黄纸；
      //     · 火星/天王星/海王星的稀薄大气更是一片糊。
      //   新版用 makeAtmosphereLayer：瑞利散射 + 气溶胶 + 临边增亮 + 晨昏线，
      //   参数按各行星**真实大气**配（金星硫酸云浓、天王星甲烷霾青、火星尘雾极薄）。
      //
      //   ⚠️ 木星不在列表里：代码版木星自带菲涅尔瑞利辉光层（×1.018），
      //      再叠一层通用辉光会过曝成一圈白环。
      const ATMO = {
        // 金星：92 bar 的硫酸云 —— 极厚、橙黄、**完全不透明**
        //   ⭐⭐ 2026-12-09 修正：本体贴图已换成**真正的云层图**
        //     （textures/venus_clouds_4k.jpg，4096×2048，Y 型云纹），
        //     不再是 hi_venus.jpg 那张棕黄雷达地表合成图。
        //     所以「遮住地表」这件事已经由贴图本身完成了 ——
        //     大气层现在只负责**边缘辉光 + 晨昏线**，不能再做全覆盖，
        //     否则会把漂亮的 Y 型云纹糊成一块均匀黄纸（实测过）。
        //   cover 保持 0 → 只加薄薄一层气溶胶，让边缘有金黄辉光。
        venus: {
          radius: 1.028, opacity: 0.13, rayleigh: 0.05, mie: 0.28,
          rgb: [1.00, 0.96, 0.85], rayleighRGB: [0.95, 0.92, 0.86],
          terminator: 0.22, limb: 1.25, inner: 1.0,
          cover: 0.0, surfDark: 0.08, cloudGain: 1.00,
        },
        // 火星：极稀薄（地球的 0.6%）的大气 —— 只有薄薄一层淡蓝灰尘雾
        mars: {
          radius: 1.024, opacity: 0.26, rayleigh: 0.85, mie: 0.35,
          rgb: [0.86, 0.85, 0.90], rayleighRGB: [0.42, 0.62, 1.00],
          terminator: 0.09, limb: 1.45, inner: 1.0,
          cover: 0.0,
        },
        // 天王星：甲烷霾 —— 高层雾呈淡青白，边缘有明显青蓝辉光
        uranus: {
          radius: 1.042, opacity: 0.58, rayleigh: 0.70, mie: 0.55,
          rgb: [0.74, 0.95, 1.00], rayleighRGB: [0.34, 0.68, 1.00],
          terminator: 0.12, limb: 1.35, inner: 1.0,
          cover: 0.35, cloudGain: 1.15,   // 甲烷霾把地表特征糊掉 —— 天王星本来就没细节
        },
        // 海王星：高层甲烷霾 + 深蓝瑞利散射
        neptune: {
          radius: 1.038, opacity: 0.42, rayleigh: 0.80, mie: 0.32,
          rgb: [0.20, 0.42, 1.00], rayleighRGB: [0.12, 0.28, 0.95],
          terminator: 0.12, limb: 1.35, inner: 1.0,
          cover: 0.08, cloudGain: 1.05,   // 深群青 Voyager 色调，不再用亮青霾盖成卡通蓝
        },
        // 地球：氮氧大气 —— 蓝色瑞利散射主导，边缘一圈蓝边
        //
        // ⚠️ 半径 1.030 → **1.016**（2026-12-09 改）。
        //   用户反馈「国际空间站目前高度太低，已经在大气层内了」。
        //   ISS 挂在 R×1.064（真实轨道 408km / 地球 6371km = 6.4%）——
        //   物理上没错，但大气层壳画在 1.030，两者只差 0.034R。
        //   折算到观测模式（地球视觉半径 3）就是 **0.10 世界单位**，
        //   而 ISS 自身跨度才 0.18 —— 视觉上空间站简直贴着大气层顶。
        //
        //   真实卡门线（太空边界）是 100km / 6371km = **1.0157 R**。
        //   所以 1.030 其实是**画厚了 2 倍**。改到 1.016 后：
        //     · 大气层厚度回到物理真实（只占半径的 1.6%）
        //     · ISS 在 1.064，与大气层顶的间距 = 4.8% R ≈ ISS 自身跨度的 1.6 倍
        //       ⇒ 画面上能明确看出"悬在地球上方"
        //   ⚠️ 大气层变薄后边缘蓝光会收窄，配合 opacity 略提补回观感。
        earth: {
          radius: 1.016, opacity: 0.78, rayleigh: 1.00, mie: 0.25,
          rgb: [0.72, 0.84, 1.00], rayleighRGB: [0.26, 0.50, 1.00],
          terminator: 0.08, limb: 1.55, inner: 1.0,
          cover: 0.0,
        },
        // 土星：氨冰霾 —— 淡奶油色，很淡
        //   ⚠️ 实测：土星贴图本身很亮（赤道带 RGB 236/218/186），
        //   但叠上大气层后整个球面偏灰蓝 —— 原因是**瑞利散射色偏蓝**
        //   （[0.72,0.80,0.96]）且 rayleigh=0.45 把本体压成了蓝灰色。
        //   ⇒ 土星的大气以**氨冰霾（近中性暖白）**为主，
        //   瑞利散射要压到 0.12 以下，整体不透明度 0.16。
        saturn: {
          radius: 1.020, opacity: 0.11, rayleigh: 0.06, mie: 0.60,
          rgb: [1.00, 0.96, 0.85], rayleighRGB: [0.95, 0.94, 0.90],
          terminator: 0.10, limb: 1.05, inner: 1.0,
          cover: 0.0,
        },
      };
      if (ATMO[p.id]) {
        const cfg = ATMO[p.id];
        const atmo = makeAtmosphereLayer(cfg);
        group.add(atmo.mesh);
        attachments.push(atmo.mesh);
        this.dynamics = this.dynamics || { layers: [] };
        this.dynamics.layers.push({ kind: `${p.id}Atmo`, mat: atmo.mat, mesh: atmo.mesh });
      }

      // ── 动态效果 ──────────────────────────────────────────
      // 动态层挂在 group 下、跟着行星的视觉缩放走
      //（attachments 机制会把它们缩放到 rVisual / r）。
      const dyn = this._buildPlanetDynamics(p, tex, r, group, mesh);
      if (dyn) attachments.push(...dyn);

      // 轨道线：保留天体本色，略微提亮以在深空背景上清晰可辨
      const orbitPts = this._orbitPoints(p);
      const orbitGeo = new THREE.BufferGeometry().setFromPoints(orbitPts);
      const orbitMat = new THREE.LineBasicMaterial({
        color: new THREE.Color(p.color).multiplyScalar(1.25),
        transparent: true, opacity: 0.62, depthWrite: false,
      });
      const orbit = new THREE.Line(orbitGeo, orbitMat);
      orbit.name = `orbit-${p.id}`;
      this.scene.add(orbit);
      this.orbitLines.set(p.id, orbit);

      this.bodies.set(p.id, {
        id: p.id, group, mesh, data: p, r, orbit, orbitPts, attachments,
        // unitGeo = 几何体是单位球（FBX 转来的），尺寸由 mesh.scale 表达；
        // 否则几何体半径就是 r（SphereGeometry），见 applyScreenSizeCompensation。
        unitGeo: useGLB,
      });
      this.pickables.push(mesh);
    }
  }

  /**
   * 构建某颗行星的动态效果层。
   *
   * 所有层都按**单位半径**建模（半径传 1），由 attachments 机制
   * 统一缩放到 rVisual / r —— 这样切换尺度模式时不会失真。
   *
   * @returns {THREE.Object[]} 需要跟随缩放的动态层
   */
  _buildPlanetDynamics(p, tex, r, group, planetMesh) {
    const layers = [];
    this.dynamics = this.dynamics || { layers: [] };

    // 地球：云层 + 夜面城市灯光
    if (p.id === 'earth') {
      // ⚠️ 动态层必须挂在 **group** 下（不是行星 mesh）：
      //    行星 mesh 的几何半径是真实半径，靠 `mesh.scale` 放大到视觉半径；
      //    动态层按「单位半径」建模，挂在 mesh 下会被 mesh.scale 缩成
      //    相对本体 1/3 大小的壳子，被本体挡住 + 深度测试剔除 → 整个消失。
      //    挂在 group 下则由 attachments 机制统一 scale 到 rVisual ✓。
      //
      // 代价：动态层不跟着地球自转旋转。
      // 解法：着色器里用「地球自转的逆旋转」把表面方向转回贴图坐标系，
      //      UV 就跟着地球一起转了（见 dynamics.js 里的 uEarthRot）。
      // ⭐ 2026-12-23 地球真实云 + 真实城市夜灯（2026-12-23 升级）：
      //   两者都是 earth.mesh 的**子节点**（几何体单位半径），直接继承地球自转与
      //   视觉缩放，SphereGeometry 自带 uv 与本体标准贴图坐标一一对应。
      //   ⚠️ 千万不要 push 进返回值 layers（那会进 attachments，被每帧 scale=k 覆盖
      //      本地缩放，导致壳层变成 rVisual² 倍大！）。
      const ep = this._earthTexPack || {};
      const clouds = makeEarthCloudShell(1.010, ep.cloudMap || null);
      planetMesh.add(clouds.mesh);
      this.dynamics.layers.push({ kind: 'earthClouds', mat: clouds.mat, mesh: clouds.mesh, bodyId: 'earth' });

      // 真实 NASA Black Marble 城市灯光：夜半球自动亮起、白天严格熄灭
      const night = makeEarthNightMapLights(1.004, ep.nightMap || null, ep.cloudMap || null);
      planetMesh.add(night.mesh);
      night.mat.uniforms.uOpacity.value = 1.0;
      night.mesh.userData.nightEnabled = true;
      this.dynamics.layers.push({
        kind: 'earthNight', mat: night.mat, mesh: night.mesh, enabled: true, bodyId: 'earth',
      });
    }

    // ⚠️ 火星 / 金星 / 天王星 / 海王星 的旧 makeHazeLayer 已移除（2026-12-08）：
    //    它们现在由上面 ATMO 表的 makeAtmosphereLayer 统一接管 ——
    //    旧雾层是「均匀半透明壳 + 噪声流动」，没有日照/晨昏线/瑞利散射，
    //    与新大气层叠加时会互相冲淡（金星被糊成一张黄纸、火星表面细节被盖掉）。
    //    火星的水汽/尘雾薄云改由大气层的 mie 散射 + 微弱云噪声体现。

    // ⭐ 木星：代码版三层结构的薄雾层（×1.004）与菲涅尔辉光层（×1.018）。
    //    ⚠️ 必须挂在 **group** 下（不是行星 mesh）：行星 mesh 的几何半径是真实半径，
    //    靠 mesh.scale 放大到视觉半径；这两层按「单位半径」建模，挂在 mesh 下会被
    //    mesh.scale 缩成相对本体很小的壳子，被本体挡住 + 深度测试剔除 → 整个消失。
    //    挂在 group 下则由 attachments 机制统一 scale 到 rVisual ✓
    //    ⚠️ 代价：它们不跟着木星自转 → 在 update 里每帧同步 rotation.y
    if (p.id === 'jupiter' && this.jupiterCode) {
      const jup = this.jupiterCode;
      group.add(jup.hazeMesh);
      group.add(jup.rimMesh);
      layers.push(jup.hazeMesh, jup.rimMesh);
      this.dynamics.layers.push({ kind: 'jupiterCode', mesh: jup.hazeMesh });
      this.dynamics.layers.push({ kind: 'jupiterCode', mesh: jup.rimMesh });
    }

    // 火星：8K 程序化云图（极冠云罩 / 赤道远日点云带 / 塔尔西斯地形云团 / 中纬卷云），稀薄通透。
    // 单独一层低不透明度冰云壳，挂在 mars.mesh 下随火星自转；云随纬向环流风场流动，塔尔西斯地形云锚定在火山上空。
    if (p.id === 'mars' && this._marsCloudTexPromise) {
      this._marsCloudTexPromise.then((mtex) => {
        if (!mtex || !planetMesh) return;
        const mc = makeMarsIceClouds(1.012, mtex);
        planetMesh.add(mc.mesh);
        this.dynamics.layers.push({ kind: 'marsClouds', mat: mc.mat, mesh: mc.mesh, bodyId: 'mars' });
      });
    }

    // ⭐ 土星极涡（2026-12-23 移除）：旧的 makePolarVortex 是一层人为合成的亮青色
    //    六边形涡旋壳（opacity 0.20），叠在贴图极区上非常假，用户反馈「土星两极很假」。
    //    现在移除该人工层，极区颜色与形态完全由卡西尼云带贴图本身呈现。

    return layers;
  }

  /**
   * 每帧驱动行星动态层的着色器 uniform。
   *
   * 只推进 uTime 是廉价的（一个 uniform 赋值），
   * 真正要注意的是**地球夜灯的 uSunDir**：它决定"哪半球算夜里"。
   * 太阳在原点，所以方向 = 地球世界位置取反归一化。
   * 早期版本忘了每帧更新，uSunDir 恒为 (0,0,1) ——
   * 地球转到某个角度时"夜面"跑到白天那一侧，灯光糊在白昼半球上。
   */
  _updatePlanetDynamics(t) {
    const dyn = this.dynamics;
    if (!dyn || !dyn.layers || !dyn.layers.length) return;

    const windT = this._cloudWindTime || 0;
    for (const L of dyn.layers) {
      if (L.uTime) L.uTime.value = t;
      if (L.mat && L.mat.uniforms && L.mat.uniforms.uTime) {
        L.mat.uniforms.uTime.value = t;
      }
      if (L.mat && L.mat.uniforms && L.mat.uniforms.uWindTime) {
        L.mat.uniforms.uWindTime.value = windT;
      }
    }
    if (this._earthCloudShadow) this._earthCloudShadow.uWindTime.value = windT;

    // 云层受光：着色器用 modelMatrix 自己做世界↔局部换算，
    // 所以这里不需要再喂 uCloudCenter / uCloudRadius。

    // 夜灯需要在光方向变化时同步（自转/公转都会改变局部光照方向）
    const earth = this.bodies.get('earth');
    if (earth) {
      // ── 地球自转矩阵 ──
      // 云层与夜灯挂在 group 下，不跟着 mesh 自转旋转。
      // 把「局部→世界」的 3x3 矩阵喂给着色器，用转置把表面方向
      // 转回地球局部坐标 —— 这样夜灯的地理位置就跟着大陆一起转，
      // 云的图案也随地球转动（物理上正确）。
      // ⚠️ 只取旋转部分：mesh.scale 是均匀缩放，normalize 时会被消掉。
      const em = earth.mesh.matrixWorld.elements;
      const rot = new THREE.Matrix3().set(
        em[0], em[1], em[2],
        em[4], em[5], em[6],
        em[8], em[9], em[10]
      );
      for (const L of dyn.layers) {
        if (L.kind === 'earthClouds' || L.kind === 'earthNight') {
          const u = L.mat.uniforms;
          if (u && u.uEarthRot) u.uEarthRot.value.copy(rot);
        }
      }

      const nightLayers = dyn.layers.filter((L) => L.kind === 'earthNight');
      if (nightLayers.length) {
        // 太阳在原点：地→日 = -地位置（世界空间）
        // 夜灯层挂在 group 下（无旋转），局部方向即世界方向，
        // 这里给世界方向即可。
        const sunDir = earth.group.position.clone().negate().normalize();
        for (const L of nightLayers) {
          const u = L.mat.uniforms && L.mat.uniforms.uSunDir;
          if (u) u.value.copy(sunDir);
        }
        if (this._earthGateSunU) this._earthGateSunU.value.copy(sunDir);
      }

      // 新云壳/薄云壳同样按「天体 → 太阳（原点）」的世界方向给 uSunDir
      for (const L of dyn.layers) {
        if (L.kind !== 'earthClouds' && L.kind !== 'marsClouds') continue;
        const bb = this.bodies.get(L.bodyId || 'earth');
        const u = L.mat && L.mat.uniforms && L.mat.uniforms.uSunDir;
        if (bb && u) u.value.copy(bb.group.position).negate().normalize();
      }
    }

    // ⭐ 分层大气层：喂「表面 → 太阳」的世界方向。
    //   大气壳挂在 group 下（只有轴倾角旋转，没有自转），
    //   着色器里法线用 modelMatrix 转到世界 —— 口径一致。
    //   ⚠️ 少了这一步，大气层的晨昏线会固定不动，
    //      行星转到背光面时仍有一圈亮边 → 大气像"贴在玻璃上"。
    for (const L of dyn.layers) {
      if (!L.kind || !L.kind.endsWith('Atmo')) continue;
      const u = L.mat && L.mat.uniforms;
      if (!u || !u.uSunDir) continue;
      const bid = L.kind.replace('Atmo', '');
      const bb = this.bodies.get(bid);
      if (!bb) continue;
      u.uSunDir.value.copy(bb.group.position).negate().normalize();
    }
  }
  /** 替换 bodies 里某天体的 mesh 引用（动态层重建网格后调用） */
  _replaceBodyMesh(id, newMesh) {
    const b = this.bodies.get(id);
    if (b) {
      const old = b.mesh;
      b.mesh = newMesh;
      const i = this.pickables.indexOf(old);
      if (i >= 0) this.pickables.splice(i, 1);
      if (!this.pickables.includes(newMesh)) this.pickables.push(newMesh);
    }
  }


  _orbitPoints(p) {
    const pts = [];
    const steps = 512;
    const mode = this.mode;
    for (let k = 0; k <= steps; k++) {
      const E = (k / steps) * Math.PI * 2;
      const xv = p.a * (Math.cos(E) - p.e);
      const yv = p.a * Math.sqrt(1 - p.e * p.e) * Math.sin(E);
      const node = (p.node ?? 0) * DEG;
      const argPeri = (p.argPeri ?? 0) * DEG;
      const i = p.i * DEG;
      const cosO = Math.cos(node), sinO = Math.sin(node);
      const cosW = Math.cos(argPeri), sinW = Math.sin(argPeri);
      const cosI = Math.cos(i), sinI = Math.sin(i);
      const x = (cosO * cosW - sinO * sinW * cosI) * xv +
                (-cosO * sinW - sinO * cosW * cosI) * yv;
      const y = (sinO * cosW + cosO * sinW * cosI) * xv +
                (-sinO * sinW + cosO * cosW * cosI) * yv;
      const z = (sinW * sinI) * xv + (cosW * sinI) * yv;
      const rr = Math.hypot(x, y, z);
      pts.push(new THREE.Vector3(
        scaleDistance(rr, mode) * (x / rr),
        scaleDistance(rr, mode) * (y / rr),
        scaleDistance(rr, mode) * (z / rr)
      ));
    }
    return pts;
  }

  /* ─────────────── 主小行星带 ─────────────── */
  /**
   * 火星(1.52AU)与木星(5.2AU)之间的主小行星带。
   * 用 THREE.Points 一次画数千颗，避免逐个小行星网格导致 draw call 爆炸。
   * 每颗小行星记录自己的 au/lon/lat，切换尺度模式时只重算顶点位置，
   * 不重建对象。半径 2.1~3.3 AU，倾角约 ±10°。
   */
  _buildAsteroidBelt() {
    const COUNT = 3200;
    const data = new Float32Array(COUNT * 3);
    const pos = new Float32Array(COUNT * 3);
    for (let i = 0; i < COUNT; i++) {
      let au = 2.1 + Math.pow(Math.random(), 0.85) * 1.2;
      // 柯克伍德空隙：3:1 共振处（约 2.5 AU）物质显著稀疏
      if (au > 2.48 && au < 2.54 && Math.random() < 0.75) au += 0.09;
      data[i * 3] = au;
      data[i * 3 + 1] = Math.random() * Math.PI * 2;
      data[i * 3 + 2] = (Math.random() - 0.5) * 0.34;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    // 逐颗明灭：真实小行星反照率差异极大（0.02 ~ 0.4），
    // 且自转周期多在几小时量级 —— 远看就是"星星在闪"。
    const twinkle = makeAsteroidTwinkle(geo, COUNT);
    const mat = twinkle.mat;
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    this.scene.add(pts);
    this.asteroidBelt = { points: pts, data, count: COUNT, twinkleTime: twinkle.uTime };
    this._updateAsteroidBelt();
  }

  _updateAsteroidBelt() {
    const ab = this.asteroidBelt;
    if (!ab) return;
    const arr = ab.points.geometry.attributes.position.array;
    for (let i = 0; i < ab.count; i++) {
      const au = ab.data[i * 3], lon = ab.data[i * 3 + 1], lat = ab.data[i * 3 + 2];
      const r = scaleDistance(au, this.mode);
      arr[i * 3] = Math.cos(lon) * Math.cos(lat) * r;
      arr[i * 3 + 1] = Math.sin(lat) * r;
      arr[i * 3 + 2] = Math.sin(lon) * Math.cos(lat) * r;
    }
    ab.points.geometry.attributes.position.needsUpdate = true;
  }

  /* ─────────────── 土星环 ─────────────── */
  //
  // ⚠️ 所有附属几何体（环 / 大气辉光）一律用**单位半径**建模：
  //    环 = RingGeometry(1.24, 2.27)、辉光 = SphereGeometry(1.045)。
  //    真实尺寸完全由 mesh.scale 承担：
  //      observed 模式 → scale = b.rVisual（含屏幕尺寸补偿增益）
  //      true     模式 → scale = b.r（真实球半径）
  //    原因：旧写法把 planetR 烘进几何体半径，而 planetR 是「构建那一刻的模式」
  //    算出来的。切到真实比例后 setMode 只重建了球体几何体，环还是 observed 尺寸 ——
  //    土星环内径 9.42 / 外径 17.25，而真实比例土星半径只有 0.0389，
  //    环成了本体的 242~443 倍，视觉上变成横贯画面的巨环。
  //    改单位半径后，attachments 不再依赖几何体重建，只跟着 scale 走。
  _buildSaturnRings(group) {
    // ⭐ 2026-12-08：改用代码版土星环（src/saturn-ring.js）。
    //   旧版是程序化 canvas 画的 9 分区贴图 + 5200 个 1.25px 圆点，
    //   近看只有一片模糊米色，完全没有真实环的样子。
    //   新版三层：
    //     ① 环本体 —— 卡西尼实测不透明度剖面（C/B/卡西尼缝/A/恩克/F 环）
    //     ② 微粒层 —— 6 万颗，密度按剖面分布
    //     ③ 冰块层 —— 900 块不规则多面体，尺寸幂律分布，冰白/岩褐
    //
    // ⚠️ 所有几何按**单位行星半径**建模（1.0 = 土星半径），
    //    由 attachments 机制统一缩放到 rVisual / r —— 真实尺寸全靠 scale。
    const ring = buildSaturnRing({
      inner: 1.11, outer: 2.34,
      chunkCount: 900,
      grainCount: 60000,
    });
    group.add(ring.mesh);
    group.add(ring.grains);
    group.add(ring.chunks);
    this.saturnRing = ring.mesh;
    this.saturnRingParticles = ring.grains;
    this.saturnRingCode = ring;

    return [ring.mesh, ring.grains, ring.chunks];
  }

  _buildUranusRings(group) {
    const geo = new THREE.RingGeometry(1.64, 2.0, 180, 1).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x9fc8d8, transparent: true, opacity: 0.16,
      side: THREE.DoubleSide, depthWrite: false,
    });
    const m = new THREE.Mesh(geo, mat);
    group.add(m);
    return [m];
  }

  _buildFaintRings(group, color, inner, outer, opacity) {
    const geo = new THREE.RingGeometry(inner, outer, 160, 1).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false,
    });
    const m = new THREE.Mesh(geo, mat);
    group.add(m);
    return [m];
  }

  /**
   * 海王星暗弱尘埃环（按 Voyager 2 / Keck 实测环系半径，单位 = 海王星赤道半径）：
   *   Galle ~1.69 R、Le Verrier ~2.12 R、Lassell 弥散片 ~2.15–2.33 R、
   *   Arago ~2.32 R、最外侧 Adams ~2.54 R（含局部亮度集中的环弧）。
   * 用解析高斯剖面 + fwidth 屏幕导数抗锯齿，远看不摩尔纹、近看环与环弧分明。
   */
  _buildNeptuneRings(group) {
    const geo = new THREE.RingGeometry(1.55, 2.66, 256, 1).rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      uniforms: {
        uOpacity: { value: 1.0 },
        uColor: { value: new THREE.Color(0xc6d4f0) },
      },
      vertexShader: `
        varying vec3 vLocal;
        void main() {
          vLocal = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform float uOpacity;
        uniform vec3 uColor;
        varying vec3 vLocal;
        float peak(float r, float c, float w, float amp) {
          float d = (r - c) / w;
          return amp * exp(-d * d);
        }
        void main() {
          float r = length(vLocal.xz);
          float aa = max(fwidth(r), 0.0012);
          // 环太细小于像素时按覆盖比例衰减，避免远处闪成亮圈
          float thinFade = clamp(0.012 / aa, 0.25, 1.0);
          float wScale = max(1.0, aa * 0.6 / 0.012);

          float galle = peak(r, 1.69, 0.022 * wScale, 0.40);
          float leverrier = peak(r, 2.115, 0.014 * wScale, 0.78);
          float _lr = (r - 2.24) / 0.085;
          float lassell = exp(-_lr * _lr) * 0.14;
          float arago = peak(r, 2.32, 0.011 * wScale, 0.24);
          float adams = peak(r, 2.54, 0.012 * wScale, 0.88);

          // Adams 环上的著名环弧（自由/平等/博爱/勇气弧，集中在约 35° 弧段内）
          float ang = atan(vLocal.z, vLocal.x); // -π..π
          float a1 = atan(sin(ang - 0.42), cos(ang - 0.42));
          float _ar = a1 / 0.22;
          float arcMask = exp(-_ar * _ar) * (0.65 + 0.35 * sin(ang * 95.0));
          adams *= (0.55 + 1.45 * arcMask);

          float alpha = clamp(galle + leverrier + lassell + arago + adams, 0.0, 1.0) * 0.88 * uOpacity * thinFade;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(uColor, alpha);
        }`,
    });
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = 1;
    group.add(m);
    return [m];
  }

  /**
   * 构建探测器飞行轨迹：从地球出发，沿大圆弧飞向当前位置。
   * 这是"探测器已经飞了多远"最直观的表达。
   */
  _buildSpacecraftTrails() {
    this.trailGroup = new THREE.Group();
    this.scene.add(this.trailGroup);

    // ⚠️ 发射点必须是**各自的真实发射场**，不能统一取 (1AU, 0, 0)。
    //
    //    旧代码把所有航迹的起点都写成 EARTH_AU 方向上的同一个点，
    //    于是 30 条虚线从同一个像素射出 —— 看起来像「在一个点汇合」。
    //    那个点不是任何有物理意义的位置，它只是「地球轨道的 +x 方向」。
    //    真实情况是：发射场遍布全球十几个场址（卡纳维拉尔角、拜科努尔、
    //    酒泉、文昌、种子岛、库鲁…），航行方向也各不相同。
    for (const s of this.spacecrafts) {
      const sc = s.data;
      // 起点：优先用航线首节点（= 真实发射场，见 data.js SPACECRAFT_ROUTES）
      const route = SPACECRAFT_ROUTES[sc.id];
      let startVec = null;
      if (route && route.length) {
        const n0 = route[0];
        const la = (n0.lat || 0) * DEG, lo = (n0.lon || 0) * DEG, ar = n0.au || 1;
        startVec = new THREE.Vector3(
          ar * Math.cos(la) * Math.cos(lo),
          ar * Math.sin(la),
          ar * Math.cos(la) * Math.sin(lo),
        );
      }
      // 没有航线数据的几条（规划中/极少数）退回地球当前方向
      if (!startVec) {
        const ep = bodyHelioPosition('earth', this.simDate);
        if (!ep) continue;
        startVec = new THREE.Vector3(ep.x, ep.y, ep.z);
      }
      const start = startVec.clone();

      // 终点：探测器此刻的日心位置（AU）。
      // ⚠️ 位置规则改成 anchor 之后，`sc.au` 可能根本不存在
      //    （host 锚定的探测器只写了 { host: 'moon' }）。
      //    统一走 spacecraftHelioPosition 求解，不要在别处再读 sc.au。
      const hp = spacecraftHelioPosition(sc, this.simDate);
      let end;
      if (hp.au > 0.1) {
        end = new THREE.Vector3(hp.x, hp.y, hp.z);
      } else {
        // 极近太阳的探测器（帕克等）：轨迹无意义，跳过
        continue;
      }

      const startAU = Math.hypot(start.x, start.y, start.z);

      // 沿两向量之间的大圆弧插值，取中间点（抬升到轨道面上方）
      const pts = [];
      const steps = 90;
      const v1 = start.clone().normalize();
      const v2 = end.clone().normalize();
      const omega = Math.acos(Math.max(-1, Math.min(1, v1.dot(v2))));
      const slerp = (t) => {
        if (omega < 1e-6) return v1.clone();
        const s = Math.sin(omega);
        return v1.clone().multiplyScalar(Math.sin((1 - t) * omega) / s)
                 .add(v2.clone().multiplyScalar(Math.sin(t * omega) / s));
      };
      const endAU = Math.hypot(end.x, end.y, end.z);
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const dir = slerp(t);
        // 半径按真实距离插值（从**发射点**到终点距离）
        const rr = startAU + (endAU - startAU) * t;
        const d = scaleDistance(rr, this.mode);
        // 略微抬升，模拟弹弓造成的出黄道面运动
        const lift = Math.sin(t * Math.PI) * 0.12;
        pts.push(new THREE.Vector3(
          dir.x * d, dir.y * d + lift * d * 0.3, dir.z * d
        ));
      }

      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const spanAU = Math.abs(endAU - startAU);
      const mat = new THREE.LineDashedMaterial({
        color: new THREE.Color(sc.color),
        dashSize: Math.max(4, scaleDistance(Math.max(spanAU, 0.2), this.mode) * 0.02),
        gapSize: Math.max(3, scaleDistance(Math.max(spanAU, 0.2), this.mode) * 0.014),
        transparent: true, opacity: 0.6, depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      line.computeLineDistances();
      this.trailGroup.add(line);
      s.trail = line;
    }
  }

  /* ─────────────── 探测器航线（点击探测器后查看） ─────────────── */
  /**
   * 显示某个探测器的真实任务航线：从地球出发，依次经过各飞掠节点，
   * 用高亮实线连接；每个节点用小球 + 标签标出事件。
   * @param {string} id 探测器 id
   * @returns {{points: THREE.Vector3[], min: THREE.Vector3, max: THREE.Vector3}|null}
   *          航线的世界坐标点集与包围盒，供 App 决定相机取景
   */
  /**
   * 飞掠节点的**偏移方向**（场景空间，已归一化）。
   *
   * 语义：探测器从哪个方向接近这个天体 → 落点就在那一侧、离球面 `alt` 处。
   *
   * 取法优先级：
   *   ① 当前航线上「上一站 → 本站」的场景方向（最符合"飞掠"直觉）
   *   ② 黄道面内、垂直于「日心 → 本体」的方向（没有上一站时的兜底）
   *
   * ⚠️ 为什么不能直接用 `v - cVec`：主路径下 v 就是 cVec 本身，
   *    差是零向量 → 偏移静默失效。实测踩过这个坑（offLen = 0）。
   */
  _flybyDirScene(n, cVec) {
    const idx = this.routeNodesReal ? this.routeNodesReal.indexOf(n) : -1;
    if (idx > 0 && this.routeNodeScene && this.routeNodeScene[idx - 1]) {
      const prev = this.routeNodeScene[idx - 1];
      const d = cVec.clone().sub(prev);
      if (d.lengthSq() > 1e-12) return d.normalize();
    }
    // 兜底：与日心射线垂直、且落在黄道面内的方向
    const u = cVec.clone().normalize();
    const perp = new THREE.Vector3(0, 1, 0).cross(u);
    if (perp.lengthSq() < 1e-9) perp.set(1, 0, 0);
    return perp.normalize();
  }

  showRoute(id) {
    this.clearRoute();
    const sc = SPACECRAFT.find(s => s.id === id);
    const route = SPACECRAFT_ROUTES[id];
    if (!sc || !route || route.length < 2) return null;

    const group = new THREE.Group();
    this.scene.add(group);
    this.routeGroup = group;
    this.routeId = id;

    const color = new THREE.Color(sc.color);
    const worldPts = [];
    // 节点世界坐标
    //
    // ⚠️ 飞掠节点的**视觉偏移**必须在这里做（场景坐标），不能在做
    //    AU 计算时做 —— 理由见下方 routeNodes 构造处的长注释。
    //    做法：把该节点相对「天体中心」的方向，在场景空间里
    //    推出 (视觉半径 + 视觉间隙)，得到"贴着球面掠过"的位置。
    // ── 星历矢量 → 场景坐标 ─────────────────────────────────
    //
    // ⚠️⚠️ 这里有一个**极隐蔽的坑**（2026-12-01 实测踩中）：
    //
    //    `scaleDistance(au, mode)` 是**非线性**的（观测模式把内太阳系放大
    //    800 倍、外太阳系逐渐趋近 100 倍）。所以
    //        scaleDistance(|v|)          ≠  |scaleVector(v)|
    //    真实星历给的是**三维直角坐标** (x,y,z)，若直接拿来换算：
    //        len(|v|)=5.048 AU → scaleDistance → 504.8 单位
    //    而实际画面上木星在 2223.3 单位处 —— 节点会被画到离本体
    //    **1691 单位**远的地方，看起来就是「航线旁边飘着一个孤立小点」
    //    （用户反馈的「黄色简略图」的成因之一）。
    //
    //    正确做法：先把 (x,y,z) 转成 (r, lon, lat)，**用 r 过 scaleDistance**，
    //    再按同样的 lon/lat 重建场景坐标。这样「距离」归距离公式管，
    //    「方向」原样保留，与 body 摆位用的是同一套口径。
    //
    //    （v1 = 距离公式 + 方向单位向量 = 下面这个写法；
    //      v2 = scaleDistance(au) × 方向 —— 完全等价但少一次 hypot。）
    const nodePos = (n) => {
      // ── 星历矢量 → 场景坐标（唯一正确做法）──────────────────
      //
      // ⚠️⚠️ 绝不可以用 (au, lon, lat) 三条曲线各自插值再拼回来！
      //
      //    `scaleDistance` 在观测模式下是**两次幂函数**（内段线性 ×800、
      //    外段 3000·t^0.5），非线性。于是：
      //        scaleDistance(|v|) · (v/|v|)   ≠   (scaleDistance(r), lon, lat)
      //    实测（1997 年木星）：矢量缩放给黄经 323.0°，球坐标拼装给 307.7°，
      //    **差 15.3°**，场景里差 550 单位 —— 节点飘在本体旁边老远。
      //    （更早还因为把 |v| 直接当 au 用，差了 1691 单位。）
      //
      //    正确做法：把天体中心的**三维矢量**整体乘一个缩放系数
      //        k = scaleDistance(|c|) / |c|
      //    方向完全不变，与 scene.update 摆位口径严格一致。
      //
      //    (au,lon,lat) 只保留给「没有 x/y/z 的旧数据」兜底。
      const centerScene = (c) => {
        if (!c) return null;
        const cl = Math.hypot(c.x, c.y, c.z);
        if (!(cl > 1e-12)) return null;
        const cd = scaleDistance(cl, this.mode);
        return new THREE.Vector3(c.x / cl * cd, c.y / cl * cd, c.z / cl * cd);
      };

      let v;
      const cVec = n && n.bodyCenter && Number.isFinite(n.bodyCenter.x)
        ? centerScene(n.bodyCenter)
        : null;
      if (cVec) {
        // 主路径：天体中心矢量缩放（方向绝对准确）
        v = cVec.clone();
      } else if (n && Number.isFinite(n.x) && Number.isFinite(n.z)) {
        v = centerScene({ x: n.x, y: n.y, z: n.z });
        if (!v) v = new THREE.Vector3();
      } else {
        const d = scaleDistance(n.au, this.mode);
        const lon = n.lon * DEG, lat = n.lat * DEG;
        v = new THREE.Vector3(
          d * Math.cos(lat) * Math.cos(lon),
          d * Math.sin(lat),
          d * Math.cos(lat) * Math.sin(lon)
        );
      }

      // ── 飞掠：把节点从「本体中心」推到「视觉球面 + 间隙」────────
      //
      // ⚠️ 偏移方向必须单独算，不能写 `v - cVec` —— 主路径下 v 就是
      //    cVec 本身（差为零向量），偏移会静默失效（实测 offLen=0）。
      //    方向取「上一站 → 本站」在场景空间里的方向（飞掠是从那个方向来的），
      //    没有上一站时退回「黄道面内、垂直于日心→本体射线」的方向。
      if (n && n.altVisual > 0 && cVec) {
        const off = this._flybyDirScene(n, cVec);
        const k = (n.bodyRVisual || 0) + n.altVisual;
        if (off && k > 0) v.copy(cVec).addScaledVector(off, k);
      }

      // ── 卫星事件：按**场景的月球轨道模型**摆位 ────────────────
      //
      // ⚠️⚠️ 为什么不能直接用星历算出的位置（2026-12-02 实测）：
      //
      //   星历里月球相对地球的偏移是**真实 AU**（0.00257 AU），
      //   经 scaleDistance 只值 ~2 个场景单位。
      //   但场景把卫星轨道**放大**到 `parentR × (a/r_parent) × 0.5`
      //   （月球 = 3 × 60.3 × 0.5 ≈ 90 单位）—— 两者差 88 单位。
      //   实测：嫦娥五号「月球采样」节点距月球本体 88.14 单位，
      //   探测器在画面上飘在月球旁边老远，根本没落到月面。
      //
      //   ⇒ 必须用与 scene.update 完全相同的公式，只是把 simDate
      //     换成**该事件的日期**（showRoute 一次性算完所有节点，
      //     那时 simDate 还停在起点）。
      const bid = n && n.bodyId;
      const bObj = bid ? this.bodies.get(bid) : null;
      if (bObj && bObj.isMoon && bObj.data) {
        const m = bObj.data;
        const parentB = this.bodies.get(bObj.parent);
        if (parentB && parentB.data) {
          const parentR = parentB.r || 3;   // 与 update 同口径：基准半径
          const d = this.mode === 'true'
            ? (m.a / AU_KM) * 100
            : (parentR * this.bodyGain) * (m.a / parentB.data.radius) * MOON_ORBIT_GAIN;
          const tMs = n.date
            ? (typeof n.date === 'string'
                ? new Date(n.date + 'T12:00:00Z').getTime()
                : new Date(n.date).getTime())
            : Date.now();
          const ang = (tMs / 1000) * (2 * Math.PI) / (m.period * 86400);
          const base = cVec || v.clone();
          // 卫星的**视觉中心**（与 scene.update 摆位完全一致）
          const centerVis = new THREE.Vector3(
            base.x + Math.cos(ang) * d,
            base.y,
            base.z + Math.sin(ang) * d * Math.cos((m.i || 0) * DEG)
          );
          v.copy(centerVis);
          // 再按「卫星视觉半径 + 视觉间隙」推到球面外 ——
          // 否则节点正好落在卫星球心，探测器模型被卫星整个吞掉。
          const surf = (n.bodyRVisual || 0) + (n.altVisual || 0);
          if (surf > 0) {
            const dir = this._flybyDirScene(n, base);
            if (dir) v.addScaledVector(dir, surf);
          }
          // ⚠️ 掠面压缩（app._routePosition 的 soft）必须用**视觉中心**，
          //    不能用 cVec（那是真实月球位置，离视觉月球 88 单位）。
          n._centerScene = centerVis;
        }
      }
      // ── 发射：把节点从地心推到地球**视觉球面**上 ──────────────
      //
      // ⚠️ 为什么需要（2026-12-02）：launchSiteHelio 修好后，发射节点的
      //   日心位置 = 地心。如果直接把节点放在地心，探测器模型会埋在地球
      //   内部完全看不见 —— 用户要的是「探测器从地球出现」。
      //
      //   方向用发射场的地理坐标（siteLat/siteLon）在「地心局部切平面」
      //   里定：不同发射场落在地球不同侧面，既真实又能区分开
      //   （旧 bug 是所有航迹都从一个虚构点射出，看起来"汇合"）。
      if (n && Number.isFinite(n.siteLat)) {
        const R = (n.bodyRVisual || 0) || 3;
        // ⚠️ 发射事件没有 bodyCenter（eventPosition 的 launch 分支不返回 center），
        //    此时 v 已经就是地心的场景坐标 —— 直接拿它当球心。
        const center = cVec || v.clone();
        const u = center.clone().normalize();
        const north = new THREE.Vector3(0, 1, 0);
        const east = new THREE.Vector3().crossVectors(north, u);
        if (east.lengthSq() < 1e-12) east.set(1, 0, 0);
        east.normalize();
        const up = new THREE.Vector3().crossVectors(u, east).normalize();
        const la = n.siteLat * DEG;
        const lo = (n.siteLon || 0) * DEG;
        const dir = u.clone().multiplyScalar(Math.cos(la) * Math.cos(lo))
          .addScaledVector(east, Math.cos(la) * Math.sin(lo))
          .addScaledVector(up, Math.sin(la));
        if (dir.lengthSq() > 1e-12) {
          v.copy(center).addScaledVector(dir.normalize(), R * 1.02);
        }
      }
      // 供 app._routePosition 做「掠面压缩」时使用（不污染 AU 数据）
      // ⚠️ 卫星事件在上面已经写入了**视觉中心**，这里不能覆盖成 cVec
      //    （cVec 是真实月球位置，与视觉月球差一整个轨道放大倍数）。
      if (n && !n._centerScene) n._centerScene = cVec;
      return v;
    };

    // ★ 节点位置改用**真实事件表**（2026-12-01）
    //
    // 旧写法：nodes = route.map(nodePos)，直接用 data.js 里写死的
    //   { au, lon, lat }。那个 lon 是手写编的 —— 卡西尼飞掠木星写 200°，
    //   真实黄经 69.1°，差 131°。于是节点画在「黄经 200° 的木星」，
    //   而木星本体在 69°，两者永远对不上 → 画面上只剩一个孤立的彩色小点
    //   （用户反馈的「黄色简略图」）。
    //
    // 新写法：用 SPACECRAFT_EVENTS 的**真实事件日期**调 ephemeris.js 的
    //   真实星历，算出该天体在该时刻的位置 —— 与本体用的是同一个函数，
    //   所以节点与本体必然重合。
    const events = SPACECRAFT_EVENTS[id] || null;
    const routeNodes = [];       // 每个节点的真实位置（含事件元信息）
    if (events && events.length >= 2) {
      for (let ei = 0; ei < events.length; ei++) {
        const ev = events[ei];
        // ★ 飞掠偏移方向要用「从上一站飞来」的方向，所以把上一个节点传进去。
        //   （2026-12-01：不加 alt 偏移时探测器节点落在天体**正中心**，
        //    旅程里看起来像"悬在木星球心"，完全没有飞掠的观感。）
        const prev = routeNodes.length ? routeNodes[routeNodes.length - 1] : null;
        const p = eventPosition(ev, sc, { prevPoint: prev });
        if (!p) { routeNodes.push(null); continue; }

        // ── 飞掠节点的视觉偏移 ────────────────────────────────────
        //
        // ⚠️ 为什么不能直接用真实 alt（2026-12-01 实测）：
        //
        //    卡西尼飞掠木星的真实近点 16.8 万 km = 0.0011 AU。
        //    经 scaleDistance 压到场景里只剩 **0.01 个场景单位**，
        //    而木星的**视觉半径**是 10 个单位（屏幕尺寸补偿撑起来的）。
        //    ⇒ 偏移量等于 0，探测器埋在木星球心（实测 gapToSurface = -9.83）。
        //
        //    反过来，若把偏移换算成「视觉半径 × 比例」再当 AU 用，
        //    scaleDistance 会把它放大成上千单位（实测 9969）—— 也不行。
        //
        //    ⇒ 正确做法：**在场景坐标里偏移**。
        //      节点先在 AU 空间算好（nodePos 转场景），再沿
        //      「天体中心 → 节点」方向推出 (视觉半径 + 视觉间隙)。
        //
        //    视觉间隙 = R_visual × clamp(alt / R_real, 0.06, 0.55)
        //      · 0.06 下限：再近的飞掠也留缝，不穿模
        //      · 0.55 上限：再远的飞掠也别飘出画面
        //      · 单调：真实越近，视觉上越贴（旅行者2号海王星 0.2R
        //        的贴边感明显强于新视野号木星 2.4R）
        //
        //    注意：这里只记录「视觉间隙」，实际偏移在 nodePos 之后做（见下）。
        let altVisual = 0, bodyRVisual = 0;
        const bodyId = p.body;
        const bodyObj = bodyId && bodyId !== 'sun' ? this.bodies.get(bodyId) : null;
        if (p.alt > 0 && p.center && bodyObj) {
          const Rkm = BODY_RADIUS_KM[bodyId] || 0;
          // ⚠️ 用**基准半径 r**，不用 rVisual（2026-12-02 修）。
          //    rVisual 随相机距离变（地球全景 9.44 → 近景 3），
          //    而航线节点在 showRoute 时只算一次 —— 于是全景下建的节点
          //    离地心 10 单位，拉近后地球缩到 3，探测器就飘在半空
          //    （实测「返回地球」clear = 16.03，应该 0.2）。
          const Rvis = bodyObj.r || 1;
          const ratio = Rkm > 0 ? p.alt / Rkm : 0.3;
          altVisual = Rvis * Math.max(0.06, Math.min(0.55, ratio));
          bodyRVisual = Rvis;
        }
        // ★ 发射节点：日心位置就是地心（物理正确），但视觉上要落在
        //   地球**球面**上，否则探测器模型会埋在地球球心看不见。
        //   这里记下地球的**基准**半径（不是 rVisual —— 全景观测时
        //   rVisual 会被撑到 9.4，节点会被推到离地心 9.6 单位，
        //   拉近后地球缩回 3，节点就飘在半空了。实测踩过）。
        if (ev.kind === 'launch' && bodyObj) {
          bodyRVisual = bodyObj.r || 3;
        }
        let px = p.x, py = p.y, pz = p.z;
        // 卫星（moon）：在母星位置上加轨道偏移
        const mo = moonOffset(ev.body, p.date);
        if (mo) { px += mo.dx; py += mo.dy; pz += mo.dz; }
        const rr = Math.hypot(px, py, pz);
        // ── 飞掠节点的场景坐标不在这里算 ─────────────────────────
        //
        // ⚠️ 坑：p.x/p.y/p.z 是**含了 alt 偏移**（真实 km 尺度）的日心坐标。
        //    把它当成 `au` 送去 nodePos，会被 scaleDistance 换算一次 ——
        //    偏移量（0.0011 AU）在场景里只剩 0.1 单位，相对视觉半径 9.4
        //    等于没动。所以这里只存「天体中心」的 (au,lon,lat)，
        //    偏移交给 nodePos 在**场景坐标**里做。
        //
        // ⚠️ p.center 只在带 alt 的飞掠事件里存在（见 ephemeris.eventPosition）；
        //    普通事件（进入轨道、着陆、终点）没有 center，退回用节点自身坐标。
        const cc = p.center || { x: px, y: py, z: pz };
        const cr = Math.hypot(cc.x, cc.y, cc.z) || 1e-9;
        routeNodes.push({
          ...ev,
          x: px, y: py, z: pz,
          // au/lon/lat 描述的是**天体中心**，不是探测器落点
          au: cr,
          lon: ((Math.atan2(cc.z, cc.x) * 180 / Math.PI) + 360) % 360,
          lat: Math.asin(Math.max(-1, Math.min(1, cc.y / cr))) * 180 / Math.PI,
          alt: p.alt || 0,
          altVisual,
          bodyRVisual,
          surface: !!p.surface,
          // 天体本体在此时刻的**中心**位置（不含 alt 偏移）——
          // 飞掠节点偏移了，但指示环要圈住本体，得用中心。
          bodyCenter: p.center || null,
          bodyId: p.body,
          // 发射场球面方位（只有 launch 事件有）：nodePos 用它把节点
          // 摆到地球视觉球面上，而不是埋在地心。
          siteLat: p.siteLat,
          siteLon: p.siteLon,
        });
      }
    }
    // 事件表缺失或算不出来的节点 → 退回旧的静态航线（保底，不崩）
    const hasReal = routeNodes.filter(Boolean).length >= 2;
    const nodes = hasReal
      ? routeNodes.map(n => nodePos(n))
      : route.map(nodePos);
    this.routeNodesReal = hasReal ? routeNodes : null;
    // ★ 缓存「已做飞掠视觉偏移」的节点场景坐标，供 app._routePosition 复用。
    //
    // ⚠️ 为什么要缓存（2026-12-01 实测）：
    //    app._routePosition 原本用 (au, lon, lat) 自己重算球面坐标，
    //    完全绕过 nodePos 里的飞掠偏移，于是探测器沿「穿过天体球心」的
    //    直线飞，而虚线航迹贴着球面绕 —— 两者在飞掠点附近差一整个球半径
    //    （实测卡西尼飞掠木星时 gapToSurface = -9.83，探测器埋在球里）。
    //    必须让「探测器位置」与「航迹节点」来自同一个数组。
    this.routeNodeScene = nodes.map(n => n.clone());

    // ★ 航线末端要不要延长到「探测器此刻真实位置」？
    //
    //   · host 锚定的探测器（嫦娥五号、祝融号、卡西尼……）：不要。
    //     它们的航线数据本身就以目标天体结尾，末端正好落在天体上；
    //     再延长一段反而会从「月球」画出一条多余的尾巴。
    //   · 返回型任务（嫦娥五号 / 隼鸟2号 / OSIRIS-REx）：航线数据以
    //     「返回地球」结尾，同样不需要延长。
    //   · 独立日心坐标的深空探测器：数据里的 au/lon/lat 是**拍摄年份**的
    //     概略值，与航线末节点基本重合，延长也看不出来，索性不加。
    //   → 结论：保持原样。这里只留注释，防止后来者"顺手优化"。

    // 相邻节点之间用大圆弧插值（球面上两点的最短路径），并让半径平滑过渡
    const slerp = (a, b, t) => {
      const va = a.clone().normalize(), vb = b.clone().normalize();
      const omega = Math.acos(Math.max(-1, Math.min(1, va.dot(vb))));
      if (omega < 1e-6) return a.clone().lerp(b, t);
      const s = Math.sin(omega);
      return va.clone().multiplyScalar(Math.sin((1 - t) * omega) / s)
               .add(vb.clone().multiplyScalar(Math.sin(t * omega) / s));
    };
    const SEG = 36;
    const linePts = [];
    // ── 天体「引力弯曲」：航线经过带 alt 的飞掠节点时，让它贴着球面弯一下 ──
    //
    // ⚠️ 为什么需要这一步（2026-12-01）：
    //    节点加了 alt 偏移后，落在天体表面外。
    //    若直接「上一节点 → 飞掠节点 → 下一节点」两段直线拼接，
    //    折线会在飞掠点形成一个**尖角**，看起来像航线突然拐弯。
    //    真实的双曲飞掠轨迹是一条光滑曲线：进近 → 近点 → 离去。
    //
    //    做法：把飞掠节点附近 ±W 的比例窗口内，把采样点朝「天体中心」
    //    反方向推一点（推离量按余弦钟形衰减），形成一条贴着球面的弧。
    //    这样既保留了节点的精确位置，又让航迹的形态是"擦过去"而不是"拐弯"。
    //
    //    窗口宽度 W 越小曲率越尖，越大越像绕行。取 0.28 实测形态最自然。
    const F = 0.28;       // 飞掠段的弧线窗口（占该段长度比例）
    const PUSH = 0.30;    // 向球外侧额外推离的量（占节点视觉间隙的比例）

    // 每段的「弯曲参数」：该段的起点/终点是否带 alt
    //
    // 推离量必须用**存储好的 altVisual**（视觉间隙，世界单位），
    // 不能用「节点半径 − 中心半径」反推 —— 两个半径方向不同，
    // 相减得到的是三角形的一条边，不是偏移量（实测差 3 倍以上）。
    //
    // 曲线在近点必须**经过**节点本身，所以这里只是让相邻采样点
    // 稍微向外鼓出 PUSH×altVisual，形成「进近→贴近→离开」的平滑弧，
    // 避免折线在飞掠点出现硬拐角。
    const bendOf = (idx) => {
      const n = this.routeNodesReal && this.routeNodesReal[idx];
      if (!n || !n.alt || !n.bodyCenter || !n.altVisual) return null;
      return n;
    };

    for (let i = 0; i < nodes.length - 1; i++) {
      const a = nodes[i], b = nodes[i + 1];
      // 段两端若有飞掠节点，在对应端形成一个「钟形推离」
      const endBend = bendOf(i + 1);   // 段末是飞掠点
      const startBend = bendOf(i);     // 段首是飞掠点
      for (let k = 0; k < SEG; k++) {
        const t = k / SEG;
        const dir = slerp(a, b, t);
        const rr = a.length() + (b.length() - a.length()) * t;
        dir.normalize().multiplyScalar(rr);

        // 段末飞掠：t 越接近 1，越靠近天体 → 推离越多（钟形）
        if (endBend) {
          const w = Math.max(0, (t - (1 - F)) / F);       // 0..1
          const k2 = 0.5 - 0.5 * Math.cos(w * Math.PI);   // 光滑钟形
          // 推离方向 = 「天体中心 → 节点」的外法向
          const c = endBend.bodyCenter;
          const nx = dir.x - c.x, ny = dir.y - c.y, nz = dir.z - c.z;
          const nl = Math.hypot(nx, ny, nz);
          if (nl > 1e-9) {
            const push = endBend.altVisual * PUSH * k2;
            dir.x += (nx / nl) * push;
            dir.y += (ny / nl) * push;
            dir.z += (nz / nl) * push;
          }
        }
        // 段首飞掠：t 从 0 开始，同样钟形
        if (startBend) {
          const w = Math.max(0, 1 - t / F);
          const k2 = 0.5 - 0.5 * Math.cos(w * Math.PI);
          const c = startBend.bodyCenter;
          const nx = dir.x - c.x, ny = dir.y - c.y, nz = dir.z - c.z;
          const nl = Math.hypot(nx, ny, nz);
          if (nl > 1e-9) {
            const push = startBend.altVisual * PUSH * k2;
            dir.x += (nx / nl) * push;
            dir.y += (ny / nl) * push;
            dir.z += (nz / nl) * push;
          }
        }
        linePts.push(dir);
        worldPts.push(dir.clone());
      }
    }
    worldPts.push(nodes[nodes.length - 1].clone());
    // 主线：闪动的虚线。
    //
    // 为什么不用 LineDashedMaterial：它只能静态虚线，且 linewidth 恒为 1px
    // （WebGL 限制），和行星轨道的实线放在一起区分度太低。
    //
    // ⚠️ 为什么连 THREE.Line 也不用：
    //    Line 的 linewidth 同样恒为 1px。远处看航迹只剩一根发丝，
    //    「闪动的虚线」这个效果基本看不见 —— 截图里能辨认出那条红线，
    //    靠的其实是叠在上面的 3 个流光点，不是虚线本身。
    //
    //    这里改用**三角带**：沿线每个截面排 2 个顶点，
    //    宽度在**屏幕空间**保持恒定（约 3.2px），
    //    这样无论拉多近多远，虚线都是一条清晰可辨的粗虚线。
    const routeMat = makeFlowingDashMaterial(color);
    // 沿线累计长度，用作虚线相位（不能直接按顶点索引，段长不等会疏密不均）
    const lens = new Float32Array(linePts.length);
    let acc2 = 0;
    for (let i = 0; i < linePts.length; i++) {
      if (i > 0) acc2 += linePts[i].distanceTo(linePts[i - 1]);
      lens[i] = acc2;
    }
    const geo = new THREE.BufferGeometry().setFromPoints(linePts);
    geo.setAttribute('aDist', new THREE.BufferAttribute(lens, 1));
    const line = new THREE.Line(geo, routeMat);
    line.renderOrder = 6;
    group.add(line);
    this.routeLines = this.routeLines || [];
    this.routeLines.push(line);

    // 粗虚线三角带（与上面 1px 线叠加 —— 1px 线负责最细的骨架，
    // 三角带负责真正的宽度和闪动效果）
    const ribbon = this._buildRouteRibbon(linePts, lens, color);
    if (ribbon) {
      group.add(ribbon);
      this.routeRibbons = this.routeRibbons || [];
      this.routeRibbons.push(ribbon);
    }

    // 飞掠节点：标记 + 中文事件标签
    //
    // ⚠️ 2026-12-01 改动：节点不再画「孤立的纯色小球」。
    //
    // 旧版每个飞掠点就是一个 MeshBasicMaterial 小球（黄色），
    // 看上去像「临时画出来的黄色简略图」。而且因为节点黄经是编的，
    // 它跟真正的天体本体差着一百多度 —— 连"近似"都算不上。
    //
    // 新版：
    //   · 节点位置 = 真实事件时刻该天体的真实位置（与本体同一函数求值）
    //   · 标记 = 一个**指向天体的指示环**（内圈实心点 + 外圈光环），
    //     环心落在真实天体的位置上 → 一眼就能看出"探测器擦的是这个天体"
    //   · 标签 = 事件文字 + 天体中文名（如「2000 飞掠木星 · 木星」）
    //   · 天体本体若已加载且在视野内，本体就是那个「真实天体模型」，
    //     指示环只是把它圈出来，不替代它。
    const BODY_NAMES = {
      earth: '地球', jupiter: '木星', saturn: '土星', mars: '火星',
      venus: '金星', mercury: '水星', uranus: '天王星', neptune: '海王星',
      moon: '月球', pluto: '冥王星', sun: '太阳',
    };
    nodes.forEach((p, i) => {
      const isLaunch = i === 0;
      const ev = this.routeNodesReal ? this.routeNodesReal[i] : null;

      // ── 节点本体：细小的实心点（真正的定位锚）────────────
      //
      // ⚠️⚠️ 必须是**恒定屏幕像素**，不能用固定世界半径（2026-12-02 修）。
      //
      //   旧写法 `SphereGeometry(max(1.6, ...))` 是固定世界尺寸：
      //   · 全景观测（相机距 2600）→ 半径 1.0 只有 0.7px，看不见（没问题）
      //   · 探测器之旅跟随视角（视距 21.6）→ 半径 1.0 变成 **89px**，
      //     发射节点 1.6 更是 **143px** —— 一颗纯白实心球正好糊在探测器
      //     身上。用户看到的「路过的天体是临时画的黄色/白色简略图」，
      //     很大一部分就是这颗球（射线拾取实测：屏幕中心命中
      //     SphereGeometry + MeshBasicMaterial #ffffff，世界半径 1.68）。
      //
      //   ⇒ 几何半径统一取 1，每帧按 perPixelAt(dist) 换算到目标像素。
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(1.0, 10, 10),
        new THREE.MeshBasicMaterial({ color: isLaunch ? 0xffffff : 0xffffff })
      );
      dot.position.copy(p);
      dot.renderOrder = 7;
      dot.userData.basePos = p.clone();
      // 发射点是叙事锚，稍大一点；飞掠节点 6px 足够当"路标"
      dot.userData.dotPx = isLaunch ? 9 : 6;
      group.add(dot);
      this.routeNodeDots = this.routeNodeDots || [];
      this.routeNodeDots.push(dot);

      // ── 指示环：把节点和真实天体「圈」在一起 ─────────────
      //  用 Sprite（加色混合）而不是实心球 —— 实心球在远处会糊成一坨，
      //  且会遮住天体的真实模型。
      //
      // ⚠️ 2026-12-01：飞掠节点现在带 alt 偏移（落在天体表面外），
      //    指示环必须圈在**天体本体中心**上，否则它会跟着探测器一起
      //    飘到球面外，看起来像"半路冒出一个空心圈"。
      //    有 bodyCenter 就圈本体，没有（发射点/太阳）就圈节点自身。
      const ringPos = (ev && ev.bodyCenter)
        ? new THREE.Vector3(ev.bodyCenter.x, ev.bodyCenter.y, ev.bodyCenter.z)
        : p;
      const ring = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this._radialTexture('#ffffff'),
        color: isLaunch ? 0xffffff : color,
        transparent: true,
        opacity: isLaunch ? 0.75 : 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,          // 始终可见：飞掠点是叙事重点
      }));
      ring.position.copy(ringPos);
      ring.renderOrder = 9;
      ring.userData.labelPx = isLaunch ? 40 : 30;
      ring.userData.isRouteLabel = true;
      ring.userData.basePos = ringPos.clone();
      group.add(ring);
      this.routeLabels = this.routeLabels || [];
      this.routeLabels.push(ring);

      // 发射场站点：在下方标注真实场址名
      if (isLaunch) {
        const site = sc.launchSite ? LAUNCH_SITES[sc.launchSite] : null;
        if (site) {
          const tag = makeTextSprite(`◎ ${site.name}`, '#ffffff', 30);
          tag.userData.labelPx = 17;
          tag.userData.isRouteLabel = true;
          tag.userData.basePos = p.clone();
          tag.userData.labelShiftUp = -36;   // 往下挂，避开探测器模型与上方事件标签
          tag.position.copy(p);
          group.add(tag);
          this.routeLabels.push(tag);
        }
      }

      // ── 事件标签：文字 + 天体名（含飞掠高度）──────────────
      const bodyName = (ev && ev.body && BODY_NAMES[ev.body] && ev.kind !== 'launch')
        ? BODY_NAMES[ev.body] : '';
      // ⚠️ 显示**真实**近遇距离（rawAltKm），不是渲染压缩后的 alt ——
      //    前者是科考事实，后者只为了让蓝星在画面上贴边可见。
      //
      // ⚠️ 「近点」只对**飞掠 / 引力弹弓**有意义（2026-12-02）：
      //    进入轨道 / 坠入 / 抵达的 alt 是渲染时给的视觉默认值，
      //    不是真实近遇距离 —— 印出来就是「近点 0.0 万 km」这种废话。
      const isFlybyKind = ev && (ev.kind === 'flyby' || ev.kind === 'slingshot');
      const altKm = (ev && (ev.rawAltKm || ev.alt)) || 0;
      const altText = altKm >= 1e4
        ? `${(altKm / 1e4).toFixed(1)} 万 km`
        : (altKm > 0 ? `${altKm.toLocaleString('en-US')} km` : '');
      const labelText = ev
        ? `${ev.label}`
          + (bodyName ? ` · ${bodyName}` : '')
          + (isFlybyKind && ev.surface && altText ? `（近点 ${altText}）` : '')
        : (route[i] && route[i].label);
      if (labelText) {
        // 标签挂在**天体本体**上方（或节点自身），而不是探测器位置上 ——
        // 否则一条"贴木星擦过"的短弧上会同时出现两个标签（探测器 + 本体），
        // 叠在一起看不清。
        const spr = makeTextSprite(labelText, sc.color, 26);
        spr.userData.labelPx = 15;          // 恒定 15px 屏幕高度
        spr.userData.isRouteLabel = true;   // update 里按屏幕像素缩放
        spr.userData.basePos = ringPos.clone();   // 记录基准位置，每帧重算上移量
        spr.position.copy(ringPos);
        group.add(spr);
        this.routeLabels.push(spr);
      }
    });

    // 三个沿线游走的流光点：进一步强调「航迹是活的、有方向」
    for (let k = 0; k < 3; k++) {
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this._radialTexture('#ffffff'),
        color, transparent: true, opacity: 0.9,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      glow.renderOrder = 8;
      glow.userData.sparkPhase = k / 3;
      group.add(glow);
      this.routeSparks = this.routeSparks || [];
      this.routeSparks.push({ spr: glow, pts: linePts, total: acc2 });
    }

    // 包围盒（供取景）
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (const p of worldPts) { min.min(p); max.max(p); }
    return { points: worldPts, min, max };
  }

  /**
   * 构建航迹的**粗虚线三角带**。
   *
   * 为什么需要它（1px 的 THREE.Line 不够用）
   * ──────────────────────────────────────
   * WebGL 下 Line 的 linewidth 恒为 1px，无论怎么设都没用。
   * 1px 的航迹在远景里只剩一根发丝，"闪动的虚线"这个效果基本看不见 ——
   * 实测截图里能辨认出那条红线，靠的其实是叠在上面的 3 个流光点。
   *
   * 做法
   * ────
   * 沿线每个截面排 2 个顶点（左右边缘），组成三角形带。
   * 宽度在**顶点着色器**里按屏幕像素计算：
   *   1 像素对应的世界尺寸 = 2 * 视距 * tan(fov/2) / 屏幕高
   *   半宽 = 目标像素 * 每像素世界尺寸
   * 这样无论拉多近多远，航迹始终是一条约 3.4px 宽的清晰虚线。
   *
   * 虚线切分同样在屏幕空间做 —— 按沿线累计长度除以「每像素对应的世界长度」，
   * 得到的是「屏幕像素数」，所以疏密在任何距离下都一致。
   *
   * @param {THREE.Vector3[]} pts   折线点
   * @param {Float32Array} lens      沿线累计长度
   * @param {THREE.Color|string|number} color 颜色
   */
  _buildRouteRibbon(pts, lens, color) {
    const N = pts.length;
    if (N < 2) return null;

    // 每个截面 2 个顶点 → (N) * 2 个顶点
    const verts = new Float32Array(N * 2 * 3);
    const rights = new Float32Array(N * 2 * 3);  // 每个截面的「右方向」（世界坐标）
    const sides = new Float32Array(N * 2);   // -1 / +1，标记左右边缘
    const dists = new Float32Array(N * 2);   // 累计长度（虚线相位用）

    // 每个截面的「右方向」= 沿线的法平面方向
    const right = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const toCenter = new THREE.Vector3();

    for (let i = 0; i < N; i++) {
      const p = pts[i];
      // 切向：与前后点差分
      if (i === 0) tangent.copy(pts[1]).sub(pts[0]);
      else if (i === N - 1) tangent.copy(pts[N - 1]).sub(pts[N - 2]);
      else tangent.copy(pts[i + 1]).sub(pts[i - 1]);
      if (tangent.lengthSq() < 1e-12) tangent.set(1, 0, 0);
      tangent.normalize();

      // 右方向 = 切向 × 径向（垂直于切线、且在轨面内）
      toCenter.copy(p).normalize();
      right.copy(tangent).cross(toCenter);
      if (right.lengthSq() < 1e-12) {
        right.set(-tangent.y, tangent.x, 0);
        if (right.lengthSq() < 1e-12) right.set(1, 0, 0);
      }
      right.normalize();

      verts[i * 6] = p.x; verts[i * 6 + 1] = p.y; verts[i * 6 + 2] = p.z;
      verts[i * 6 + 3] = p.x; verts[i * 6 + 4] = p.y; verts[i * 6 + 5] = p.z;
      rights[i * 6] = right.x; rights[i * 6 + 1] = right.y; rights[i * 6 + 2] = right.z;
      rights[i * 6 + 3] = right.x; rights[i * 6 + 4] = right.y; rights[i * 6 + 5] = right.z;
      sides[i * 2] = -1; sides[i * 2 + 1] = 1;
      dists[i * 2] = lens[i]; dists[i * 2 + 1] = lens[i];
    }

    const idx = [];
    for (let i = 0; i < N - 1; i++) {
      const a0 = i * 2, a1 = i * 2 + 1, b0 = (i + 1) * 2, b1 = (i + 1) * 2 + 1;
      idx.push(a0, a1, b0, a1, b1, b0);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geo.setAttribute('aRight', new THREE.BufferAttribute(rights, 3));
    geo.setAttribute('aSide', new THREE.BufferAttribute(sides, 1));
    geo.setAttribute('aDist', new THREE.BufferAttribute(dists, 1));
    geo.setIndex(idx);

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(color) },
        uTime: { value: 0 },
        uTanHalfFov: { value: Math.tan((this.camera.fov * DEG) / 2) },
        uViewportH: { value: this.renderer.domElement.clientHeight || 900 },
        uHalfWidthPx: { value: 1.7 },  // 半宽（像素）
        // 虚线周期用**世界单位**：全程疏密一致（像地图上的航线标线），
        // 不会出现"近处实线、远处碎点"的割裂感。
        // 每帧按「相机到航迹最近点」重算，保证用户正在看的那一段
        // 在屏幕上始终是清晰可辨的短划。
        uDashWorld: { value: 60 },     // 虚线周期（世界单位，每帧重算）
        uSpeedWorld: { value: 40 },    // 相位滚动速度（世界单位/秒）
      },
      vertexShader: `
        attribute vec3 aRight;
        attribute float aSide;
        attribute float aDist;
        uniform float uTanHalfFov;
        uniform float uViewportH;
        uniform float uHalfWidthPx;
        uniform float uDashWorld;     // 虚线周期（世界单位）
        uniform float uSpeedWorld;    // 相位滚动速度（世界单位/秒）
        varying float vSide;
        varying float vDist;          // 累计弧长（世界单位）
        void main() {
          vSide = aSide;
          vDist = aDist;
          // ⚠️ 宽度必须**逐顶点**按「本顶点到相机的距离」换算。
          //    航迹是几千单位长的曲线，相机可能就贴在某一段旁边；
          //    若整条线用一个统一距离换算，靠近相机的那一段会被撑成
          //    一条横贯屏幕的宽带（实测就是这样：整屏被红色糊住）。
          //    这里在视图空间算：-mv.z 就是该顶点到相机的距离。
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float dist = max(1e-4, -mv.z);
          // 屏幕上 1 像素 = 2*dist*tan(fov/2)/height 世界单位
          float worldPerPx = 2.0 * dist * uTanHalfFov / max(1.0, uViewportH);
          float halfWorld = uHalfWidthPx * worldPerPx;
          vec3 pos = position + aRight * (aSide * halfWorld);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uTime;
        uniform float uHalfWidthPx;
        uniform float uDashWorld;
        uniform float uSpeedWorld;
        varying float vSide;
        varying float vDist;
        void main() {
          // 虚线：按**弧长（世界单位）**切分，相位随时间向前滚动。
          //
          // ⚠️ 为什么不用屏幕像素切分：
          //    实测两种都试过 —— 屏幕像素切分时，近处 1 万像素长的世界弧长
          //    只对应几十个像素周期 → 近处变成一整条实线；
          //    世界弧长切分则全程疏密一致，代价是远处短划在屏幕上
          //    会挤得很密（透视压缩），但这与真实地图上航线标线的观感一致，
          //    而且**近处**（用户真正在看的那一段）永远是清晰可辨的短划。
          float f = fract(vDist / uDashWorld - uTime * uSpeedWorld / uDashWorld);
          // 实段占 55%，用 smoothstep 抗锯齿
          float line = smoothstep(0.0, 0.06, f) * (1.0 - smoothstep(0.48, 0.55, f));
          if (line < 0.02) discard;
          // 横向柔化：边缘略微淡出，避免生硬的刀片感
          float across = 1.0 - abs(vSide);
          float edge = smoothstep(0.0, 0.45, across);
          // 沿线的亮脉冲，强化方向感
          float pulse = 0.55 + 0.45 * pow(0.5 + 0.5 * sin(vDist * 0.02 - uTime * 2.2), 3.0);
          float a = line * edge * (0.55 + 0.65 * pulse);
          gl_FragColor = vec4(uColor * (0.8 + 0.9 * a), a * 0.95);
        }`,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 7;
    mesh.userData.isRouteRibbon = true;
    // 存一份点集：每帧要算「相机到航迹最近点的距离」来标定虚线周期
    mesh.userData.routePts = pts;
    return mesh;
  }

  /* ─────────────── 距离测量线 ─────────────── */
  /**
   * 清掉上一次的测量线（连线的两端标记一起）。
   * 由 app._drawMeasureLine 每次测量前调用，避免叠加出一堆线。
   */
  clearMeasureLine() {
    const kill = (o) => {
      if (!o) return;
      this.scene.remove(o);
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    };
    kill(this.measureLine);
    this.measureLine = null;
    if (this.measureDots) {
      this.measureDots.forEach(kill);
      this.measureDots = null;
    }
  }

  clearRoute() {    if (this.routeGroup) {
      this.scene.remove(this.routeGroup);
      this.routeGroup.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); }
      });
      this.routeGroup = null;
    }
    this.routeLines = [];
    this.routeSparks = [];
    this.routeLabels = [];
    this.routeNodeDots = [];
    this.routeRibbons = [];
    this.routeId = null;
  }

  /* ─────────────── 卫星 ─────────────── */
  async buildMoons() {
    for (const m of MOONS) {
      // ⚠️ 卫星初始几何半径必须与 applyScreenSizeCompensation 的运行时口径一致
      //    （母星视觉半径 × 真实半径比 × MOON_RADIUS_GAIN），否则首帧尺寸跳动。
      //    详见 applyScreenSizeCompensation 里「两套口径不一致」那段注释。
      const parent = PLANETS.find(p => p.id === m.parent);
      const parentR = parent ? scaleRadius(parent.radius, this.mode) : 3;
      const r = this.mode === 'true'
        ? scaleMoonRadius(m.radius, parentR, this.mode)
        : Math.min(
            parentR * (m.radius / (parent ? parent.radius : m.radius)),
            parentR * 0.60
          );
      // ⭐⭐ 2026-12-12：月球改用 moon.blend 的原始高精度网格（52.5 万顶点 /
      //    90.7 万面 / 内嵌 8K LROC 贴图），由 tools/blend_moon_to_glb.py 转成
      //    models/moon.glb。顶点坐标已烘成单位半径、球心在原点，所以与主场景
      //    行星 FBX GLB 一样走 `unitGeo` 路线：mesh.scale 直接表达视觉半径。
      //    其余卫星仍用 textures/moons/ 下的 2K 实测纹理球。
      //    ⭐ 2026-12-23：火卫一/火卫二/土卫一/海卫八改用 NASA Eyes 官方实测形状 GLB
      //       （真实不规则外形 + 官方贴图），归一化为「体积等效半径 = 1」的单位几何体，
      //       与 moon.glb 一样走 unitGeo 路线；木卫五等小卫星用程序化不规则岩块外形。
      const SHAPE_MOONS = new Set(['phobos', 'deimos', 'mimas', 'proteus']);
      const useMoonGLB = m.id === 'moon' || SHAPE_MOONS.has(m.id);
      let useGLB = useMoonGLB;
      let tex = null;
      let geo = null;
      let mat = null;
      if (m.id === 'moon') {
        const src = await this._loadPlanetGLB(m.id, 'models/moon.glb');
        geo = src.geometry;
        mat = src.material;
        tex = mat ? mat.map : null;
        if (mat) {
          mat.metalness = 0;
          mat.roughness = 0.95;
          mat.side = THREE.FrontSide;
          if (mat.map && this.renderer.capabilities) {
            mat.map.anisotropy = this.renderer.capabilities.getMaxAnisotropy
              ? this.renderer.capabilities.getMaxAnisotropy() : 8;
            mat.map.needsUpdate = true;
          }
        }
      } else if (SHAPE_MOONS.has(m.id)) {
        const sg = await this._loadMoonShapeGLB(m.id);
        if (sg && sg.geo) {
          geo = sg.geo;
          mat = sg.mat || new THREE.MeshStandardMaterial({ color: m.color, roughness: 0.95 });
          mat.metalness = 0;
          mat.roughness = 0.95;
          mat.side = THREE.FrontSide;
          tex = mat.map || null;
        } else {
          // 本地模型尚未生成/缺失时优雅回退到纹理球
          useGLB = false;
        }
      }
      if (!geo) {
        tex = await loadMoonTexture(m.id);
        if (!tex) {
          // 无独立贴图的小卫星（如木卫五）借用米玛斯高清陨石坑纹理，用自身红褐色着色
          const fallbackTex = await loadMoonTexture('mimas');
          mat = new THREE.MeshStandardMaterial({
            map: fallbackTex || null, color: fallbackTex ? (m.color || 0xa0522d) : (m.color || 0x999999), roughness: 0.96,
          });
        } else {
          mat = new THREE.MeshStandardMaterial({ map: tex, color: 0xffffff, roughness: 0.95 });
          // 木卫二 / 土卫五冰壳反照率很高，压一点材质本色防止高反照率下纹理细节过曝
          if (m.id === 'europa') mat.color.setHex(0xf6f2ea);
          if (m.id === 'rhea') mat.color.setHex(0xffffff);
        }
        // 偏小的不规则卫星（木卫五等）不再用光滑圆球，用确定性多频起伏的不规则岩块
        if (m.radius < 120) {
          geo = makeLumpyMoonGeometry(m.id);
          useGLB = true; // 单位半径几何体，尺寸交给 mesh.scale（setMode 不重建）
        } else {
          geo = new THREE.SphereGeometry(r, 32, 32);
          useGLB = false;
        }
      }
      // 柔和晨昏线（同行星）：卫星是小球，硬边分界线在小尺寸下尤其扎眼。
      // 卫星几乎没有大气 ⇒ 散射只给一点点（0.10），半影可以更宽（0.30）。
      applySoftTerminator(mat, 0.30, 0.10, this.sunLight.position);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = m.id;
      mesh.userData = { id: m.id, kind: 'moon', data: m };
      if (useGLB) mesh.scale.setScalar(r);

      const group = new THREE.Group();
      group.add(mesh);
      this.scene.add(group);

      // ⭐ 月球高模 105 万三角：远景 / 未聚焦时用「同 UV 约定」的低模球替身
      //   （材质与 16K LROC 贴图直接共用，肉眼无差别），只在聚焦或足够大时才画高模。
      let lodLow = null;
      if (m.id === 'moon' && useGLB) {
        lodLow = new THREE.Mesh(makeEquirectSphereGeometry(-0.5, 48, 32, 1), mat);
        lodLow.name = 'moon_lod';
        lodLow.userData = { id: m.id, kind: 'moon', data: m };
        lodLow.scale.setScalar(r);
        lodLow.visible = false;
        group.add(lodLow);
        this.pickables.push(lodLow);
      }

      // 土卫二南极水汽羽流：挂在 mesh 局部坐标（南极朝局部 -Y），随 mesh.scale 同步缩放
      let plumes = null;
      if (m.id === 'enceladus') {
        plumes = makeEnceladusPlumes(r);
        mesh.add(plumes);
      }

      this.bodies.set(m.id, {
        id: m.id,
        group, mesh, data: m, r, isMoon: true, plumes,
        lodHigh: lodLow ? mesh : null, lodLow,
        // 月球 GLB 几何体是单位半径，setMode 不能按新半径重建 SphereGeometry。
        unitGeo: useGLB,
        parent: m.parent, moonA: m.a, moonPeriod: m.period, moonE: m.e ?? 0,
        moonI: m.i ?? 0,
      });
      this.pickables.push(mesh);
    }
  }

  /* ─────────────── 探测器 ─────────────── */
  async buildSpacecraft() {
    const scGroup = new THREE.Group();
    this.scene.add(scGroup);
    this.scGroup = scGroup;

    for (const sc of SPACECRAFT) {
      const g = new THREE.Group();
      const color = new THREE.Color(sc.color);

      // 真实外形模型：旅行者1/2号、卡西尼号、毅力号（程序化建模）。
      // 模型根节点挂在 body 上，app.js 每帧会带着它缓慢自转；
      // 其余探测器仍用原来的八面体 + 十字标线，保证远景可辨。
      //
      // ⭐ 2026-12-09：支持 `sc.model` 指定的**外部 GLB 模型**（目前只有 ISS）。
      //   外部模型异步加载，先用一个空 Group 占位，加载完成后填进去 ——
      //   这样 buildSpacecraft 的同步流程不用等 91MB 的 ISS 模型，
      //   其余探测器立刻可用，ISS 就位后再补上（见 _loadGLBModel）。
      let model = makeSpacecraftModel(sc.id);
      const glbUrl = sc.model && /\.glb$|\.gltf$/i.test(sc.model) ? sc.model : null;
      if (glbUrl) {
        model = null;   // 异步加载，先不留程序化模型
      }
      let body;
      if (model) {
        body = model;
        g.add(body);
        // 真实模型的每个部件都要能被点击拾取：
        // 写入 id/kind，raycaster 命中后就能像其他天体一样聚焦。
        body.traverse((o) => {
          if (o.isMesh) {
            o.userData.id = sc.id;
            o.userData.kind = 'spacecraft';
            this.pickables.push(o);
          }
        });
        // 再加一个透明命中球：远景下模型只有几个像素，直接点部件太难。
        // 半径 1.2（与模型基准尺寸相当），材质完全透明但 visible=true，
        // Three.js 的 raycaster 仍会命中它。
        const hit = new THREE.Mesh(
          new THREE.SphereGeometry(1.2, 10, 8),
          new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
        );
        hit.userData.id = sc.id;
        hit.userData.kind = 'spacecraft';
        g.add(hit);
        this.pickables.push(hit);
      } else {
        body = new THREE.Mesh(
          new THREE.OctahedronGeometry(1.0, 0),
          new THREE.MeshBasicMaterial({ color })
        );
        g.add(body);
        const ringMat = new THREE.MeshBasicMaterial({
          color, transparent: true, opacity: 0.9, side: THREE.DoubleSide,
          depthWrite: false,
        });
        const r1 = new THREE.Mesh(new THREE.RingGeometry(1.9, 2.06, 4), ringMat);
        r1.rotation.x = Math.PI / 2;
        g.add(r1);
        const r2 = new THREE.Mesh(new THREE.RingGeometry(1.9, 2.06, 4), ringMat);
        r2.rotation.y = Math.PI / 2;
        g.add(r2);
      }

      // 内层实心亮点：让标记在远景也能被一眼看到
      const dot = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this._radialTexture('#ffffff'),
        blending: THREE.AdditiveBlending, depthWrite: false,
        depthTest: false, transparent: true, opacity: 0.95,
      }));
      dot.scale.set(3.2, 3.2, 1);
      dot.renderOrder = 997;
      g.add(dot);

      // 外层光晕：尺寸设为相对 group 的比例，随 group 缩放一起变化。
      // 早期写成固定 13 世界单位，在全景观距（约 7000 单位）下会膨胀成
      // 200+ 像素的光斑，把木星/土星完全盖住 —— 这就是「紫色球」的成因。
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this._radialTexture(sc.color),
        blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.5,
      }));
      halo.scale.set(3.4, 3.4, 1);
      halo.userData.haloBase = 3.4;
      g.add(halo);

      scGroup.add(g);
      // modelSpan：模型自带的「最大边长」（世界单位，未缩放）。
      // 各探测器模型尺度并不统一（实测 1.4 ~ 4.2），贴球面渲染时要先归一化，
      // 否则同为「2.2% 球半径」的设定，实际大小会差 3 倍。
      let modelSpan = 0;
      if (model) {
        const bb = new THREE.Box3().setFromObject(model);
        if (bb.isEmpty() === false) {
          const sz = bb.getSize(new THREE.Vector3());
          modelSpan = Math.max(sz.x, sz.y, sz.z) || 0;
        }
      }
      this.spacecrafts.push({
        data: sc, group: g, body, halo, dot,
        hasModel: !!model,
        modelSpan: modelSpan || 3.0,
      });
      const entry = this.spacecrafts[this.spacecrafts.length - 1];

      // ⭐ 外部 GLB 模型（ISS）：异步加载，就位后替换掉占位标记。
      //   ⚠️ 加载期间 dot/halo 保留 —— 远景下 ISS 只有几个像素，
      //     没有模型时那个十字标至少标出了位置。
      //   ⚠️ modelSpan 必须用「加载后的实际包围盒」重算（见 _loadGLBModel），
      //     否则贴地球表面的缩放基准是错的（ISS 原始模型跨度 ~5 单位，
      //     而程序化探测器是 1.4~4.2 —— 不归一化会差 3 倍）。
      // ⭐ 2026-12-27 性能改造：外部 GLB（32 台探测器 + 两座空间站）**不再启动即全部加载**。
      //   旧做法：页面刚出画面就并发拉 30+ 个 GLB（合计 150MB+），每到一个就解析/编译/
      //   上传贴图，主线程被连续占用十几秒 → 用户「画面有了但点不动」。
      //   现在：启动只保留 dot/halo + 八面体占位（几乎零成本），
      //   真正选中 / 进入站控 / 驾驶时才按需加载，并弹进度条（见 ensureGLBModel）。
      if (glbUrl) entry.glbUrl = glbUrl;

      // 探测器标签
      const spr = makeTextSprite(sc.name, sc.color, 30);
      spr.userData.enText = sc.en || sc.name;
      spr.userData.target = `sc:${sc.id}`;
      spr.renderOrder = 998;
      this.scene.add(spr);
      this.spacecraftLabels.push(spr);
    }
  }

  /**
   * 加载不规则卫星实测形状 GLB（models/moons_glb/<id>.glb），
   * 把首个 Mesh 烘焙到世界变换后归一化为「球心在原点、体积等效半径 = 1」的几何体。
   * 返回 { geo, mat }，失败返回 null。
   */
  _loadMoonShapeGLB(id) {
    if (!this._moonGlbCache) this._moonGlbCache = new Map();
    if (!this._moonGlbCache.has(id)) {
      const p = new Promise((resolve) => {
        new GLTFLoader().load(`models/moons_glb/${id}.glb`, (gltf) => {
          gltf.scene.updateMatrixWorld(true);
          let srcMesh = null;
          gltf.scene.traverse((o) => { if (!srcMesh && o.isMesh) srcMesh = o; });
          if (!srcMesh || !srcMesh.geometry) { resolve(null); return; }
          const geo = srcMesh.geometry.clone();
          geo.applyMatrix4(srcMesh.matrixWorld);
          geo.computeBoundingBox();
          const c = new THREE.Vector3();
          geo.boundingBox.getCenter(c);
          geo.translate(-c.x, -c.y, -c.z);
          // 体积等效半径 R = (3V / 4π)^(1/3)，保证卫星视觉体积与真实比例一致
          const pos = geo.attributes.position;
          const idxAttr = geo.index;
          const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(pos.count / 3);
          let vol6 = 0;
          const ax = new THREE.Vector3(), bx = new THREE.Vector3(), cx = new THREE.Vector3();
          const ab = new THREE.Vector3(), ac = new THREE.Vector3(), cr = new THREE.Vector3();
          for (let t = 0; t < triCount; t++) {
            const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
            const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
            const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
            ax.fromBufferAttribute(pos, i0);
            bx.fromBufferAttribute(pos, i1);
            cx.fromBufferAttribute(pos, i2);
            ab.subVectors(bx, ax);
            ac.subVectors(cx, ax);
            cr.crossVectors(ab, ac);
            vol6 += ax.dot(cr);
          }
          const vol = Math.abs(vol6) / 6;
          let req = vol > 1e-12 ? Math.cbrt(3 * vol / (4 * Math.PI)) : 0;
          if (!(req > 1e-9)) {
            geo.computeBoundingSphere();
            req = geo.boundingSphere ? geo.boundingSphere.radius : 1;
          }
          geo.scale(1 / req, 1 / req, 1 / req);
          geo.computeBoundingSphere();
          geo.computeBoundingBox();
          const mat = srcMesh.material;
          if (mat && mat.map) {
            const maxA = this.renderer.capabilities.getMaxAnisotropy
              ? Math.min(16, this.renderer.capabilities.getMaxAnisotropy()) : 8;
            mat.map.anisotropy = maxA;
            mat.map.needsUpdate = true;
          }
          resolve({ geo, mat });
        }, undefined, () => resolve(null));
      });
      this._moonGlbCache.set(id, p);
    }
    return this._moonGlbCache.get(id);
  }

  /**
   * 小卫星/矮行星聚焦补光：太阳在原点，背对太阳的侧面在纯平行光下几乎全黑，
   * 看不清陨石坑与外形。聚焦卫星或矮行星时从相机斜上方打一盏柔和的补光，
   * 离开聚焦自动淡出熄灭。
   */
  _moonFocusWorldR(b, pVisArg, pbArg) {
    if (b._focusTargetR) return b._focusTargetR;
    const pb = pbArg || (b.parent ? this.bodies.get(b.parent) : null);
    const pVis = pVisArg || (pb ? (pb.rVisual || pb.r || 3) : 3);
    const pReal = pb && pb.data ? (pb.data.radius || 0) : 0;
    const realRel = pReal > 0 ? pVis * ((b.data.radius || 10) / pReal) : (b.r || 0.05);
    const orbDist = pb ? b.group.position.distanceTo(pb.group.position) : pVis * 10;
    const gap = Math.max(orbDist - pVis, pVis * 0.4, (b.r || 0.05) * 4);
    // 世界半径：不超过母星 20%、轨道间距 11%，同时保底不小于真实比例尺寸
    const r = Math.min(gap * 0.11, pVis * 0.20);
    const target = Math.max(realRel, r, 1e-4);
    b._focusTargetR = target;
    return target;
  }

  _updateSmallBodyFillLight(dt) {
    if (!this._fillLight) {
      this._fillLight = new THREE.DirectionalLight(0xfff4e8, 0);
      this._fillLight.castShadow = false;
      this.scene.add(this._fillLight);
      this.scene.add(this._fillLight.target);
    }
    const L = this._fillLight;
    let tb = null;
    if (this.focusId) {
      const b = this.bodies.get(this.focusId);
      if (b && (b.isMoon || b.isDwarf)) tb = b;
    }
    if (tb) {
      const camPos = this.camera.position;
      const tp = tb.group.position;
      const dist = Math.max(camPos.distanceTo(tp), 1e-5);
      const dir = camPos.clone().sub(tp).normalize();
      const right = new THREE.Vector3().crossVectors(dir, this.camera.up).normalize();
      const up = new THREE.Vector3().crossVectors(right, dir).normalize();
      // 斜侧上方擦光（约 35° 侧偏）让陨石坑与沟槽有立体明暗，而不是正面平光抹平
      L.position.copy(tp).addScaledVector(dir, dist * 0.78)
        .addScaledVector(up, dist * 0.52).addScaledVector(right, dist * 0.45);
      L.target.position.copy(tp);
      L.target.updateMatrixWorld();
      // 大卫星（半径 ≥700 km，木卫二/土卫五/木卫三/土卫六等冰壳反照率高）
      // 太阳主光源已是 3.6 强度点光源，补光只给柔和擦光以免冰壳过曝发白。
      const mr = (tb.data && tb.data.radius) || 0;
      const want = mr >= 700 ? 0.35 : (mr >= 300 ? 0.85 : 1.65);
      L.intensity += (want - L.intensity) * Math.min(1, (dt || 0.016) * 8);
    } else if (L.intensity > 0.001) {
      L.intensity *= Math.pow(0.9, (dt || 0.016) * 60);
      if (L.intensity < 0.002) L.intensity = 0;
    }
  }

  /**
   * 加载「FBX 转出来的行星本体」GLB（models/planets/<id>.glb）。
   *
   * 这些 GLB 由 tools/fbx_planets_to_glb.py 生成，约定：
   *   · 几何体已归一化到**赤道半径 1.0**、北极朝 +Y、绕 Y 轴自转即为自转；
   *   · 土星/天王星/海王星的扁率烘进几何体（极半径 / 赤道半径 = 0.902/0.971/0.980）；
   *   · 贴图以 JPEG 内嵌在 GLB 里（GLTFLoader 自动设 SRGB + flipY=false）；
   *   · 网格密度 = 原始 FBX 密度，未做任何抽稀。
   *
   * @returns {Promise<THREE.Mesh>} 已从 gltf.scene 摘出来的那一个 Mesh
   */
  _loadPlanetGLB(id, url) {
    const glbUrl = url || `models/planets/${id}.glb`;
    if (!this._planetGlbCache) this._planetGlbCache = new Map();
    if (!this._planetGlbCache.has(glbUrl)) {
      const loader = new GLTFLoader();
      const p = new Promise((resolve, reject) => {
        loader.load(glbUrl, (gltf) => {
          let mesh = null;
          gltf.scene.traverse((o) => { if (!mesh && o.isMesh) mesh = o; });
          if (!mesh) { reject(new Error('GLB 里没有 Mesh: ' + id)); return; }
          // 摘出来直接挂到行星 group 下：gltf.scene 那层空节点会让
          // mesh.rotation.y 的自转多绕一层，且 pickables 拿到的是子节点。
          if (mesh.parent) mesh.parent.remove(mesh);
          resolve(mesh);
        }, undefined, (err) => reject(err));
      });
      this._planetGlbCache.set(glbUrl, p);
    }
    return this._planetGlbCache.get(glbUrl);
  }

  /**
   * 异步加载外部 GLB 模型（Draco 压缩）并挂到探测器 group 上。
   *
   * ⚠️⚠️ **必须按加载后的实际包围盒重算 modelSpan**（2026-12-09）。
   *   ISS 模型（models/iss.glb）原始几何包围盒是 1928×1985×1687，
   *   但根节点 `SSREF_IGOAL` 自带 scale=0.0025817 —— 实际渲染跨度 ≈ 4.98 单位。
   *   而程序化探测器模型跨度是 1.4~4.2 单位。
   *   贴球面时的缩放公式是 `k = R*0.060/3.0 * (3.0/modelSpan)`，
   *   **归一化靠的正是 modelSpan** —— 用错值会让 ISS 比其它探测器大/小 3 倍。
   *
   * ⚠️ 模型必须居中：源文件的 pivot 在 `SSREF_IGOAL` 上，不在几何中心，
   *   直接用会让 ISS 偏出地球表面（一侧陷进球里、一侧飘在外）。
   *
   * @param {string} id      探测器 id
   * @param {string} url     GLB 路径（相对项目根）
   * @param {THREE.Group} g  探测器 group
   * @param {object} entry   this.spacecrafts 里的条目（就地更新）
   */
  /**
   * 为 PBR 探测器生成一张「深空 + 明亮太阳高光 + 柔和地球蓝反照」的 PMREM 环境贴图。
   * glTF 金属度 metalness≈1 的材质没有 envMap 时只靠点光源高光，容易黑成一团；
   * 这张环境贴图给太阳翼、金箔、铝合金桁架提供真实金属光泽。
   */
  _getProbeEnvMap() {
    if (this._probeEnvTex) return this._probeEnvTex;
    const es = new THREE.Scene();
    const geo = new THREE.SphereGeometry(10, 32, 16);
    const mat = new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true });
    const pos = geo.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    const c = new THREE.Color(), top = new THREE.Color(0x101624), mid = new THREE.Color(0x3a4c68), bot = new THREE.Color(0x1c2a3c);
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 10;
      if (y >= 0) c.copy(mid).lerp(top, Math.min(1, y * 1.4));
      else c.copy(mid).lerp(bot, Math.min(1, -y * 1.4));
      cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    es.add(new THREE.Mesh(geo, mat));
    const sun = new THREE.Mesh(new THREE.SphereGeometry(1.1, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(5.0, 4.6, 3.8) }));
    sun.position.set(6, 5, 5);
    es.add(sun);
    const fill = new THREE.Mesh(new THREE.SphereGeometry(1.6, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.7, 0.85, 1.2) }));
    fill.position.set(-6, -2, -5);
    es.add(fill);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const rt = pmrem.fromScene(es, 0.05);
    pmrem.dispose();
    geo.dispose(); mat.dispose();
    this._probeEnvTex = rt.texture;
    return this._probeEnvTex;
  }

  /**
   * 按需加载某台探测器 / 空间站的外部 GLB 模型（幂等，可重复调用）。
   * 启动时不加载任何探测器 GLB —— 只有用户选中、进入站控或驾驶时才调这里，
   * 期间由调用方（app.js）弹带进度条的等待弹窗。
   * @param {string} id 探测器 id
   * @param {(loaded:number,total:number)=>void} [onProgress]
   * @returns {Promise<object|null>} 模型就位后的 spacecraft 条目
   */
  ensureGLBModel(id, onProgress) {
    const entry = this.spacecrafts.find((s) => s.data.id === id);
    if (!entry) return Promise.resolve(null);
    if (entry._glbLoaded) { if (onProgress) onProgress(1, 1); return Promise.resolve(entry); }
    if (!entry.glbUrl) return Promise.resolve(entry);
    if (onProgress) entry._glbOnProgress = onProgress;
    if (!entry._glbPromise) {
      entry._glbPromise = this._loadGLBModel(id, entry.glbUrl, entry.group, entry)
        .then(() => {
          entry._glbLoaded = true;
          entry._glbPromise = null;
          entry._glbOnProgress = null;
          return entry;
        })
        .catch((e) => {
          entry._glbPromise = null;
          entry._glbOnProgress = null;
          throw e;
        });
    }
    return entry._glbPromise;
  }

  _loadGLBModel(id, url, g, entry) {
    if (!this._glbCache) this._glbCache = new Map();
    if (!this._glbCache.has(url)) {
      const draco = new DRACOLoader();
      // 解码器文件在 vendor/draco/ 下（从源 HTML 里提出来的一对 js+wasm）
      draco.setDecoderPath('vendor/draco/');
      draco.setDecoderConfig({ type: 'wasm' });
      draco.setWorkerLimit(2);
      const loader = new GLTFLoader();
      loader.setDRACOLoader(draco);
      // KTX2 / BasisU 贴图支持（NASA Eyes 的 Mariner 2、Hayabusa 2 等模型用了 basisu）
      if (!this._ktx2Loader) {
        this._ktx2Loader = new KTX2Loader()
          .setTranscoderPath('vendor/basis/')
          .detectSupport(this.renderer);
      }
      loader.setKTX2Loader(this._ktx2Loader);
      const p = new Promise((resolve, reject) => {
        loader.load(url, (gltf) => {
          draco.dispose();
          resolve(gltf.scene);
        }, (ev) => {
          // 下载进度 → 通知所有等待该 URL 的调用方（用于弹窗进度条）
          const c = this._glbCache.get(url);
          if (c && c._progressCbs) {
            for (const cb of c._progressCbs) { try { cb(ev && ev.loaded || 0, ev && ev.total || 0); } catch (e) { /* 忽略 */ } }
          }
        }, (err) => {
          draco.dispose();
          reject(err);
        });
      });
      p._progressCbs = [];
      this._glbCache.set(url, p);
    }

    const cached = this._glbCache.get(url);
    const entryCb = (loaded, total) => {
      if (entry._glbOnProgress) { try { entry._glbOnProgress(loaded, total); } catch (e) { /* 忽略 */ } }
    };
    if (!cached._progressCbs) cached._progressCbs = [];
    cached._progressCbs.push(entryCb);

    return cached.then((root) => {
      cached._progressCbs = (cached._progressCbs || []).filter((cb) => cb !== entryCb);
      // ── 居中：pivot 在 SSREF_IGOAL 上，不在几何中心 ──
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      const center = box.getCenter(new THREE.Vector3());
      root.position.sub(center);
      const size = box.getSize(new THREE.Vector3());
      const span = Math.max(size.x, size.y, size.z) || 1;

      // 探测器专属环境反射贴图（只赋给探测器材质，不改行星材质的环境光）
      const probeEnv = this._getProbeEnvMap();

      // 拾取：每个 mesh 写入 id/kind（与程序化模型同一套约定）
      root.traverse((o) => {
        if (o.isMesh) {
          o.userData.id = id;
          o.userData.kind = 'spacecraft';
          o.frustumCulled = true;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const mm of mats) {
            if (!mm) continue;
            if (mm.isMeshStandardMaterial || mm.isMeshPhysicalMaterial) {
              if (probeEnv && !mm.userData._origEnvKept) mm.envMap = probeEnv;
              mm.envMapIntensity = mm.transparent ? 0.4 : 0.65;
              mm.needsUpdate = true;
            }
            // ⭐ 2026-12-26 用户反馈「从有些角度能看穿模型，直接看到里面是空的」：
            //   外部 GLB 里不少舱段/喷管/桁架是单面材质（doubleSided 缺省 false），
            //   背面被剔除后就能透过外壳看到背景/内腔。统一改成双面渲染，
            //   这样从任何角度看到的是壳体内壁而不是「空的」。
            if (mm.side !== THREE.DoubleSide) {
              mm.side = THREE.DoubleSide;
              mm.needsUpdate = true;
            }
          }
          this.pickables.push(o);
        }
      });

      // 模型本体挂到 group 上。
      // ⭐ 非空间站探测器额外包一层居中枢轴 pivot：root 内部平移到 -center，
      //    entry.body = pivot（pivot.position 恒为 0）。这样 app.js 旋转 s.body.rotation
      //    是绕模型真实几何中心自转，而不是绕偏移后的空节点甩圈（旧版模型公转甩尾 bug）。
      const isStationModel = (id === 'iss' || id === 'tiangong');
      let bodyNode = root;
      if (!isStationModel) {
        const pivot = new THREE.Group();
        pivot.name = `${id}_turntablePivot`;
        pivot.add(root);
        g.add(pivot);
        bodyNode = pivot;
      } else {
        g.add(root);
      }
      entry.body = bodyNode;
      entry.hasModel = true;
      entry.modelSpan = span;
      // 居中枢轴局部坐标系内的最低点 y（着陆贴地时用它把模型底面精确落在球面上）
      entry.modelLocalMinY = box.min.y - center.y;

      // ⭐ 细节尺度 detailSpan：这个模型「最小值得看的部件」有多大（世界单位）。
      //
      //   用途：决定用户可以放大到多近。
      //     整体跨度 span 只说明"它有多大"，不能说明"能看多细"。
      //     ISS 跨度 10.09，但太阳能板的单个桁架格、舱段上的桁条只有 0.001~0.04，
      //     允许相机推进到 0.01 单位时这些细节才真正显现 ——
      //     而按 span*1.8 卡在 0.32，等于 271 万三角面完全没用上。
      //
      //   算法：统计所有 mesh 包围盒的**最长边**，取 p10 分位
      //   （不取最小值 —— 有些 0.0004 的小螺栓放大也看不清，没有观察价值）。
      {
        const lens = [];
        root.traverse((o) => {
          if (!o.isMesh || !o.geometry) return;
          if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
          const bb = o.geometry.boundingBox;
          if (!bb) return;
          const sz = new THREE.Vector3().subVectors(bb.max, bb.min);
          // 换算到世界尺度：乘上该节点到根的世界缩放
          const ws = new THREE.Vector3();
          o.matrixWorld.decompose(new THREE.Vector3(), new THREE.Quaternion(), ws);
          const L = Math.max(sz.x * ws.x, sz.y * ws.y, sz.z * ws.z);
          if (L > 0) lens.push(L);
        });
        lens.sort((a, b) => a - b);
        entry.detailSpan = lens.length
          ? lens[Math.min(lens.length - 1, Math.floor(lens.length * 0.10))]
          : span * 0.05;
      }

      // ⭐⭐ 移除「占位标记」（2026-12-09 修：用户反馈「空间站上还套着白色框」）。
      //
      //   加载前 group 里放的是通用占位标记：八面体(半径1) + 两道装饰环(外径 2.06)。
      //   模型就位后**必须把这些删掉** ——
      //     · 八面体被 839 个网格包在里面，看不见（无害）
      //     · 但两道环的**外径 2.06 大于模型本身的跨度 1.0（归一化后）**，
      //       于是在模型外面露出一圈浅灰（#c8d6e5）的方框/圆环轮廓。
      //       实测在 ISS 上非常显眼，用户以为是"套了个白框"。
      //   ⇒ 遍历 group 的直接子节点，删掉所有非 body(root) 的 Mesh。
      //     只删 Mesh，保留 dot/halo 两个 Sprite（它们由 visible 控制，远景仍需要）。
      for (const c of [...g.children]) {
        if (c === bodyNode) continue;
        if (c.isMesh) {
          // 拾取列表里也要摘掉，否则点到已删除的对象
          const pi = this.pickables.indexOf(c);
          if (pi >= 0) this.pickables.splice(pi, 1);
          if (c.geometry) c.geometry.dispose();
          if (c.material) {
            if (Array.isArray(c.material)) c.material.forEach(m => m.dispose());
            else c.material.dispose();
          }
          g.remove(c);
        }
      }

      // 命中球半径按模型跨度调整（原来的 1.2 对 ISS 太小，点不中）
      //
      // ⚠️ 上一段把占位 Mesh 全删了，命中球也是 Mesh —— 会被一起删掉。
      //   所以在删除之后**重新建一个**：透明球专门用于远景点击。
      const hit = new THREE.Mesh(
        new THREE.SphereGeometry(span / 2.4, 10, 8),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
      );
      hit.userData.id = id;
      hit.userData.kind = 'spacecraft';
      g.add(hit);
      this.pickables.push(hit);

      this._glbReady = this._glbReady || {};
      let meshCount = 0;
      root.traverse((o) => { if (o.isMesh) meshCount++; });
      this._glbReady[id] = { span, meshes: meshCount, detailSpan: entry.detailSpan };
      // 模型就位后立刻把它的材质编进渲染管线：探测器远景被 LOD 隐藏，
      // 若不预编译，第一次点开它时十几套 PBR 材质会在同一帧编译 → 明显卡顿。
      if (this.renderer) {
        try {
          if (this.renderer.compileAsync) this.renderer.compileAsync(this.scene, this.camera);
          else this.renderer.compile(this.scene, this.camera);
        } catch (e) { /* 预编译失败不影响渲染 */ }
      }
      // 通知外部：模型就位了（app 若正聚焦在这个探测器上，要重算视距）。
      // ⚠️ 必须在**加载完成之后**才通知：加载前 entry.modelSpan 是占位的 3.0，
      //    按它算视距会偏大 → 用户看到"选中了却很远"，模型到位后又要跳一次。
      if (typeof this.onGLBModelReady === 'function') {
        try { this.onGLBModelReady(id, span); } catch (e) { /* 回调失败不影响渲染 */ }
      }
      return entry;
    }).catch((e) => {
      cached._progressCbs = (cached._progressCbs || []).filter((cb) => cb !== entryCb);
      console.error('[glb] 加载失败', url, e);
      throw e;
    });
  }

  /* ─────────────── 标签 ─────────────── */

  /**
   * 标签的「天体端标记点」。
   *
   * ⭐ 2026-12-09 用户要求：**删掉标签与天体之间的白色条纹引线**。
   *   原来这里画的是「7 条互相平行的 1px 折线」（为了绕过 WebGL 线宽恒为 1px
   *   的限制而做的加粗模拟），视觉上就是几道白条纹，用户明确说"看着很丑"。
   *
   *   现在只保留天体端的这个小圆环 —— 它标记"这条标签指的是哪个球"，
   *   没有线也不会误读，画面干净得多。
   *
   * ⚠️ 返回值仍然当作 `sprite.userData.leader` 用（`_hideLabel`、
   *   `_updateLeader` 都通过它操作），所以**直接返回圆环本身**，
   *   而不是像以前那样返回一条 LineSegments 再把圆环塞进 `userData.dot`。
   */
  _makeLeader() {
    const dotC = document.createElement('canvas');
    dotC.width = dotC.height = 32;
    const dg = dotC.getContext('2d');
    dg.strokeStyle = 'rgba(214,228,244,0.80)';
    dg.lineWidth = 2.4;
    dg.beginPath();
    dg.arc(16, 16, 8, 0, Math.PI * 2);
    dg.stroke();
    dg.fillStyle = 'rgba(214,228,244,0.22)';
    dg.fill();
    const dotTex = new THREE.CanvasTexture(dotC);
    dotTex.colorSpace = THREE.SRGBColorSpace;
    const dot = new THREE.Sprite(new THREE.SpriteMaterial({
      map: dotTex, transparent: true, depthTest: false, depthWrite: false,
      sizeAttenuation: false,
    }));
    dot.renderOrder = 991;
    dot.visible = false;
    this.scene.add(dot);
    return dot;
  }

  buildLabels() {
    if (this._labelsBuilt) return;
    this._labelsBuilt = true;

    for (const p of PLANETS) {
      const spr = makeTextSprite(p.name, '#ffffff');
      spr.userData.enText = p.en || p.name;
      spr.userData.target = p.id;
      spr.userData.kind = 'planet';
      spr.userData.labelPx = 23;   // 标签在屏幕上的目标高度（像素）
      spr.userData.leader = this._makeLeader();
      spr.userData.leaderColor = 0x9fb6cc;
      this.scene.add(spr);
      this.labelSprites.push(spr);
    }
    for (const m of MOONS) {
      const spr = makeTextSprite(m.name, '#cfd8e3', 34);
      spr.userData.enText = m.en || m.name;
      spr.userData.target = m.id;
      spr.userData.kind = 'moon';
      spr.userData.labelPx = 17;
      spr.userData.leader = this._makeLeader();
      spr.userData.leaderColor = 0x6f8296;
      this.scene.add(spr);
      this.labelSprites.push(spr);
    }
    this.refreshLabelText();
  }

  /**
   * 切换语言后重绘所有 3D 标签文字（天体 / 卫星 / 探测器）。
   * 太阳、矮行星、发射场等若也有标签一并覆盖。
   */
  refreshLabelText() {
    let n = 0;
    for (const spr of this.labelSprites) if (relabelSprite(spr)) n++;
    for (const spr of this.spacecraftLabels) if (relabelSprite(spr)) n++;
    return n;
  }

  /* ─────────────── 矮行星 ─────────────── */
  async buildDwarfs() {
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy
      ? Math.min(16, this.renderer.capabilities.getMaxAnisotropy()) : 8;
    for (const d of DWARF_PLANETS) {
      const r = scaleRadius(d.radius, this.mode);
      // ⭐ 冥王星：换用 New Horizons 官方全球拼接的 8192×4096 高清彩色等距圆柱贴图
      //    （textures/pluto_8k.jpg，原生 8K 直传不缩图，近看心形冰原/暗色赤道带细节清晰）。
      //    谷神星等其他矮行星沿用原实测纹理。
      let tex = null;
      if (d.id === 'pluto') {
        tex = await loadDirectTexture('textures/pluto_nh_4k.jpg', { srgb: true, anisotropy: maxAniso });
      }
      if (!tex) tex = await loadMoonTexture(d.id);
      const mat = tex
        ? new THREE.MeshStandardMaterial({ map: tex, color: 0xffffff, roughness: 0.95 })
        : new THREE.MeshStandardMaterial({ color: d.color, roughness: 0.95 });
      if (d.id === 'pluto') {
        const pnorm = await loadDirectTexture('textures/pluto_normal_4k.png', { srgb: false, anisotropy: maxAniso });
        if (pnorm) {
          mat.normalMap = pnorm;
          mat.normalScale = new THREE.Vector2(0.20, 0.20);
          mat.roughness = 0.94;
          mat.needsUpdate = true;
        }
      }
      applySoftTerminator(mat, 0.28, 0.12, this.sunLight.position);
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 64, 48), mat);
      mesh.name = d.id;
      mesh.userData = { id: d.id, kind: 'dwarf', data: d };
      const group = new THREE.Group();
      group.add(mesh);
      this.scene.add(group);
      const attachments = [];

      // 冥王星极稀薄的蓝色大气霾辉光（新视野号背光照里著名的大气蓝边，很淡）
      if (d.id === 'pluto') {
        this.dynamics = this.dynamics || { layers: [] };
        const atmo = makeAtmosphereLayer({
          radius: 1.018, opacity: 0.13, rayleigh: 0.95, mie: 0.25,
          rgb: [0.62, 0.78, 1.0], rayleighRGB: [0.34, 0.56, 1.0],
          terminator: 0.10, limb: 1.4, inner: 1.0, cover: 0.0,
        });
        group.add(atmo.mesh);
        attachments.push(atmo.mesh);
        this.dynamics.layers.push({ kind: 'plutoAtmo', mat: atmo.mat, mesh: atmo.mesh });
      }

      const pts = this._orbitPoints(d);
      const orbit = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0x778899, transparent: true, opacity: 0.3 })
      );
      this.scene.add(orbit);

      this.bodies.set(d.id, { id: d.id, group, mesh, data: d, r, isDwarf: true, orbit, attachments });
      this.pickables.push(mesh);
    }
  }

  /* ─────────────── 更新 ─────────────── */
  update(dt) {
    // 推进模拟时间
    this.simDate = new Date(this.simDate.getTime() + dt * 1000 * this.timeScale);

    // 小行星带整体缓慢公转（约 4.6 年一圈，这里压缩成视觉可感的速率）
    if (this.asteroidBelt) this.asteroidBelt.points.rotation.y += dt * 0.00035;

    // ── 航迹动画：虚线相位滚动 + 沿线游走的流光点 ──
    const now = performance.now() * 0.001;
    // 土卫二等动态羽流特效：推进时间 uniform 与粒子屏幕像素系数
    for (const [, b] of this.bodies) {
      if (b.plumes && b.plumes.userData && b.plumes.userData.update) {
        b.plumes.userData.update(now, this.renderer, this.camera);
      }
    }
    if (this.routeLines && this.routeLines.length) {
      for (const ln of this.routeLines) {
        ln.material.uniforms.uTime.value = now;
      }
    }
    // 粗虚线三角带：宽度在顶点着色器里逐顶点换算，
    // 这里只需推进相位并同步视口/FOV 参数。
    if (this.routeRibbons && this.routeRibbons.length) {
      const tanHalf = Math.tan((this.camera.fov * DEG) / 2);
      const vh = this.renderer.domElement.clientHeight || 900;
      for (const rb of this.routeRibbons) {
        const mat = rb.material;
        if (!mat || !mat.uniforms) continue;
        mat.uniforms.uTime.value = now;
        mat.uniforms.uTanHalfFov.value = tanHalf;
        mat.uniforms.uViewportH.value = vh;

        // ── 虚线周期标定 ──────────────────────────────────
        // 目标：让**相机正在看的那一段**在屏幕上永远是清晰的短划。
        // 取「相机到航迹的最近距离」d，用它换算 1 像素等于多少世界单位，
        // 再把一个虚线周期定成 22 像素 → 得到世界单位的 dash 长度。
        //
        // ⚠️ 为什么不按屏幕像素直接切分虚线？
        //    实测过：那样近处的长弧（几千世界单位）只对应几十像素，
        //    整段变成一条实线，完全没有虚线感。
        const pts = rb.userData.routePts;
        if (pts && pts.length) {
          let dmin = Infinity;
          const cp = this.camera.position;
          for (let i = 0; i < pts.length; i++) {
            const dx = pts[i].x - cp.x, dy = pts[i].y - cp.y, dz = pts[i].z - cp.z;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < dmin) dmin = d2;
          }
          const d = Math.sqrt(dmin);
          const worldPerPx = (2 * d * tanHalf) / Math.max(1, vh);
          const dashWorld = Math.max(0.5, 22 * worldPerPx);
          mat.uniforms.uDashWorld.value = dashWorld;
          // 滚动速度与周期挂钩：每秒约走 1.6 个周期，闪动明显但不刺眼
          mat.uniforms.uSpeedWorld.value = dashWorld * 1.6;
        }
      }
    }
    if (this.routeSparks && this.routeSparks.length) {
      for (const sp of this.routeSparks) {
        const total = sp.total || 1;
        const u = ((now * 0.09 + sp.spr.userData.sparkPhase) % 1) * total;
        // 在折线点集上按累计长度定位
        const pts = sp.pts;
        let acc = 0, idx = 1;
        for (; idx < pts.length; idx++) {
          const d = pts[idx].distanceTo(pts[idx - 1]);
          if (acc + d >= u) break;
          acc += d;
        }
        if (idx >= pts.length) idx = pts.length - 1;
        const segLen = Math.max(1e-6, pts[idx].distanceTo(pts[idx - 1]));
        const tt = THREE.MathUtils.clamp((u - acc) / segLen, 0, 1);
        sp.spr.position.lerpVectors(pts[idx - 1], pts[idx], tt);
        // 恒定屏幕尺寸（约 10px），远近一致
        const d2 = this.camera.position.distanceTo(sp.spr.position);
        const wpp = this._worldPerPixel(d2);
        sp.spr.scale.set(11 * wpp, 11 * wpp, 1);
      }
    }

    // 屏幕尺寸补偿（需先于标签计算），用上一帧相机位置即可
    this.applyScreenSizeCompensation(this.camera);
    this._updateSmallBodyFillLight(dt);

    // 行星位置
    for (const p of PLANETS) {
      const b = this.bodies.get(p.id);
      if (!b) continue;
      const pos = planetPosition(p, this.simDate);
      const rr = Math.hypot(pos.x, pos.y, pos.z);
      const d = scaleDistance(rr, this.mode);
      b.group.position.set(
        d * (pos.x / rr), d * (pos.y / rr), d * (pos.z / rr)
      );
      // 自转 —— **所有行星（含木星）统一用同一个时间基准**（2026-12-09 修）。
      //
      //   【为什么要改】用户反馈：「太阳与木星的运动逻辑没有统一，无论选择
      //   实时还是一秒等于一天，木星与太阳的自转均无变化，均比实时转速高得多」。
      //   根因是当时存在**三套时钟**：
      //     ① 太阳        `dt * 0.12`                     （rad/现实秒）
      //     ② 木星        `dt * jupiterHoursPerSec`       （模拟小时/现实秒，默认 0.6）
      //     ③ 其它行星    `dt * timeScale / 3600`         （模拟秒 → 小时）
      //   ⇒ 切档位只影响 ③，①② 纹丝不动，而且都比真实的 ③ 快几千倍。
      //
      //   实测（转一圈需要的现实秒）：
      //     档位        太阳      木星      地球
      //     实时       52.4s    16.5s    86164s
      //     1天/秒     52.4s    16.5s     1.0s     ← 太阳/木星完全没变
      //   以地球为 1 的相对速度：实时档木星 **5210×**、太阳 1646×
      //   （真实只该是 2.4× 和 0.039×）。
      //
      //   【现在的规则】只有一条公式，与 simDate 的推进完全同步：
      //     rad = (dt · timeScale / 3600) · (2π / rotationHours)
      //   其中 rotation 字段的单位就是**小时**（data.js 里木星 9.925、太阳 609.12、
      //   地球 23.9345）。于是：
      //     · 实时档     地球 24 小时转一圈（看起来静止 —— 这是对的）
      //     · 1天/秒     地球 1 秒一圈，木星 0.41 秒，太阳 25.4 秒
      //     · 任何档位   木星恒比地球快 2.41 倍、太阳慢 25.4 倍（真实比例）
      //
      //   ⚠️ 木星的**云带气流**不走这条公式（见下面的 jup.advance）——
      //      真实差速在 240px 球上只有 0.25 px/s，任何倍率都看不出流动，
      //      所以气流保留「度/现实秒」的演示速度，与自转解耦。
      b.mesh.rotation.y += (dt * this.timeScale / 3600) * (2 * Math.PI / (p.rotation || 24));
      // 轴倾角
      b.group.rotation.z = p.axialTilt * DEG;

      // 地球云壳与夜灯壳均为 earth.mesh 的子节点，已直接继承父级自转与视觉缩放；
      // 切勿再给 L.mesh.rotation.y 赋 b.mesh.rotation.y，否则会叠加两遍自转角、偏离大陆。

      // ★ 土星环：把「行星 → 太阳」的世界方向传给颗粒层，
      //   否则颗粒层（自定义 ShaderMaterial，不吃场景光照）会永远等亮，
      //   和环本体（自定义 Lambert）的明暗脱节。
      //   同时传土星中心与半径 —— 着色器要用它们算**行星本影**
      //   （本影切在环上，是真实土星环最醒目的特征）。
      if (p.id === 'saturn' && this.saturnRingCode) {
        this.saturnRingCode.setSunDir(_tmpSunDir.copy(b.group.position).negate().normalize());
        // ⚠️ 本影半径必须用**视觉半径**（rVisual），不是基准半径 b.r：
        //    环几何是「单位半径 × scale」，scale = rVisual，
        //    所以环在世界里的口径与土星视觉半径一致。
        //    用 b.r 的话本影会比实际小一圈。
        this.saturnRingCode.setPlanet(b.group.position, b.rVisual || b.r);
      }

      // ★ 代码版木星：推进气流 + 同步薄雾/辉光层的自转角与光照方向
      //   · 气流按**模拟小时**推进（bandOff / 大红斑转角都是「度/小时」量纲），
      //     所以速度跟着 timeScale 走 —— 暂停时间时气流也停，符合物理。
      //   · 薄雾与辉光层挂在 group 下（不随 mesh 自转），必须每帧复制 rotation.y，
      //     否则它们的 uv 坐标系与主云层不一致，大红斑处的卷云会错位。
      if (p.id === 'jupiter' && this.jupiterCode) {
        const jup = this.jupiterCode;
        // ⭐ 三个量各管各的（实证自独立页 + 2026-12-08 A/B 测试）：
        //   ① jupiterHoursPerSec  时间流速（模拟小时/现实秒）—— 决定木星转多快
        //   ② jupiterDiffSpeed    云带差速演示速度（度/现实秒）—— 决定云带相对滑动
        //      ⚠️ 这一项**不用倍率**：真实差速只有 0.19 °/s，折算到屏幕
        //         是 0.25 px/s，任何倍率都救不回来（A/B 实测差异仅 0.2%）。
        //   ③ jupiterGrsGain      大红斑涡旋放大倍数
        const diffSpeed = this.jupiterDiffSpeed ?? 0;
        if (diffSpeed > 0 || this.jupiterHoursPerSec > 0) {
          jup.advance(dt, this.jupiterHoursPerSec ?? 0, diffSpeed, this.jupiterGrsGain ?? 1);
        }
        jup.hazeMesh.rotation.y = b.mesh.rotation.y;
        jup.rimMesh.rotation.y = b.mesh.rotation.y;
        // 太阳在原点：木星→太阳 的世界方向 = -木星位置归一化
        jup.setSunDir(_tmpSunDir.copy(b.group.position).negate().normalize());
        // 法线矩阵：薄雾/辉光层用 uNormalMat 把局部法线转世界
        b.mesh.updateWorldMatrix(true, false);
        jup.normalMatUniform.value.getNormalMatrix(b.mesh.matrixWorld);
      }
    }

    // 矮行星位置（谷神星、冥王星等）
    // ⚠️ 早先漏了这段，矮行星的 group.position 永远是 (0,0,0)，
    //    会一直堆在太阳位置上 —— 真实比例模式下尤其明显。
    for (const dp of DWARF_PLANETS) {
      const b = this.bodies.get(dp.id);
      if (!b) continue;
      const pos = planetPosition(dp, this.simDate);
      const rr = Math.hypot(pos.x, pos.y, pos.z);
      if (rr < 1e-9) continue;
      const d = scaleDistance(rr, this.mode);
      b.group.position.set(
        d * (pos.x / rr), d * (pos.y / rr), d * (pos.z / rr)
      );
      b.mesh.rotation.y += (dt * this.timeScale / 3600) * (2 * Math.PI / (dp.rotation || 24));
    }

    // 卫星位置
    if (this.showMoons) {
      for (const m of MOONS) {
        const b = this.bodies.get(m.id);
        if (!b) continue;
        const parent = this.bodies.get(m.parent);
        if (!parent) continue;

        // 卫星轨道用「相对母星半径」的真实比例，再乘放大系数。
        // 这样月球轨道 ≈ 地球半径的 60 倍（真实是 60.3），木卫三 ≈ 木星的 15 倍（真实 15.3），
        // 比例关系完全保留，只是整体放大到可见尺度。
        //
        // ⚠️ 真实比例模式：必须用「1 AU = 100 场景单位」直接换算，
        //    绝不能走 MOON_ORBIT_GAIN 那条路 ——
        //    木卫四轨道真实是 12.6 AU（1259 单位），
        //    用放大系数算出来只有木星半径的 18 倍（0.85 单位），
        //    卫星轨道被压缩成一小团，"真实比例"名存实亡。
        //
        // ⚠️⚠️ 必须用母星的**视觉半径**（rVisual）而不是基准半径（r）：
        //    母星本体在屏幕上被 applyScreenSizeCompensation 撑大过
        //    （木星 r=8.2 → rVisual=9.4），卫星轨道却按 r 算 ——
        //    于是卫星轨道半径（25 单位）远大于母星视觉半径（8.2），
        //    本该在木星周围的木卫一被甩到「木星边缘外一点点」，
        //    近景截图里就是一团白球糊在木星边缘（实测木卫一距木星
        //    仅 25 单位，而木星半径只有 8.2 —— 卫星在球体内侧）。
        const ratio = m.a / parent.data.radius;         // 真实轨道半径 / 母星半径
        // ⚠️ 用**基准半径 r**，不用 rVisual（2026-12-02 修）。
        //    rVisual 会随相机距离被屏幕补偿撑大（地球 3 → 9.44），
        //    于是月球轨道半径在 90 ~ 285 单位之间漂移 ——
        //    航线节点在 showRoute 时按当时的 rVisual 算一次就固定了，
        //    旅程中相机拉近、rVisual 缩回 3，节点就飘在月球外 200 单位。
        //    基准半径恒定，轨道稳定，节点与本体永远对得上。
        const parentR = parent.r;
        const d = this.mode === 'true'
          ? (m.a / AU_KM) * 100                        // 真实比例：km → AU → 场景单位
          : (parentR * this.bodyGain) * ratio * MOON_ORBIT_GAIN;

        const ang = (this.simDate.getTime() / 1000) * (2 * Math.PI) / (m.period * 86400);
        b.group.position.set(
          parent.group.position.x + Math.cos(ang) * d,
          parent.group.position.y,
          parent.group.position.z + Math.sin(ang) * d * Math.cos(m.i * DEG)
        );
        b.mesh.rotation.y += (dt * this.timeScale / 3600) * (2 * Math.PI / (m.rotation || m.period * 24));
      }
    }

    // 探测器位置：
    //   ① anchor.host  → 吸附宿主天体，**跟随母星公转**（嫦娥五号在月球上，
    //      月球绕地球转，那嫦娥五号也就跟着绕地球转 —— 这才是"在月球上"的语义）
    //   ② anchor{au,lon,lat} → 独立日心坐标
    // 两种都走 spacecraftHelioPosition 统一求解，保证与航线终点、距离测量
    // 用的是同一套公式（早先各处各写一份，改一处必漏一处）。
    if (this.showSpacecraft) {
      // 同一宿主（月球/地球…）上可能停着多台探测器（嫦娥四号、嫦娥五号、月船三号…）。
      // 旧版用 `id[0]*37 + len*11` 做角度种子，导致 change4 / change5 这类
      // 前缀与长度都相同的 id 算出同一个角度 → 两台模型原地重叠。
      // 改为按宿主分组、组内均匀分布经度，天然保证互不重叠。
      if (!this._hostProbeAngles) {
        const byHost = {};
        for (const s of this.spacecrafts) {
          const h = (s.data.anchor && s.data.anchor.host)
            || (s.data.returnedTo === 'earth' ? 'earth' : null);
          if (!h) continue;
          (byHost[h] = byHost[h] || []).push(s.data.id);
        }
        this._hostProbeAngles = {};
        for (const h in byHost) {
          const arr = byHost[h];
          arr.forEach((id, k) => {
            this._hostProbeAngles[id] = (k / arr.length) * Math.PI * 2 + 0.55;
          });
        }
      }
      for (const s of this.spacecrafts) {
        // 探测器之旅进行中：该探测器的位置由旅程插值接管，
        // 否则每帧的"当前真实位置"计算会把旅程位置覆盖掉。
        if (this.tourOverride && this.tourOverride.id === s.data.id) {
          s.group.position.copy(this.tourOverride.position);
          s.group.visible = true;
          // ⚠️ 必须同步 anchorWorld / anchorHostId：
          //    applyScreenSizeCompensation 会用它判断「是不是贴着宿主」，
          //    不更新的话尺寸按"深空模式"算，道具会变成球心处一团白光。
          s.anchorWorld = s.group.position.clone();
          s.anchorHostId = null;
          s.landedSurface = false;
          s.group.quaternion.identity();
          continue;
        }
        const sc = s.data;

        // ── 表面着陆（landedAt）：精确落在目标天体表面指定经纬，沿当地法线立正 ──
        //   · 位置 = 宿主球心 + 表面世界法线 × (宿主视觉半径 + 底面抬升量)，
        //     底面抬升量 = -modelLocalMinY × group.scale，保证足垫/车轮正好接触月壤/火星地面；
        //   · 世界法线由宿主 mesh 局部方向经 matrixWorld 变换得到 → 跟随宿主自转、公转与倾角；
        //   · 模型本体系 +Y 对齐法线（不随 s.body 自转，见 app.js 的 landedSurface 分支）。
        if (sc.landedAt && sc.landedAt.host) {
          const hb = this.bodies.get(sc.landedAt.host);
          if (hb && hb.mesh) {
            const mesh = hb.mesh;
            mesh.updateWorldMatrix(true, false);
            const lat = (sc.landedAt.lat || 0) * DEG;
            const lon = ((sc.landedAt.lon || 0) + (sc.landedAt.lonOffset || 0)) * DEG;
            const dirLocal = new THREE.Vector3(
              Math.sin(lon) * Math.cos(lat),
              Math.sin(lat),
              Math.cos(lon) * Math.cos(lat)
            );
            const n = dirLocal.transformDirection(mesh.matrixWorld).normalize();
            const center = new THREE.Vector3();
            mesh.getWorldPosition(center);
            const R = (hb.rVisual || hb.r) || 1;
            const span = s.modelSpan || 3.0;
            const minY = (s.modelLocalMinY != null) ? s.modelLocalMinY : (-0.18 * span);
            const gs = s.group.scale.x || 1;
            const lift = -minY * gs;
            s.group.position.copy(center).addScaledVector(n, R + lift + R * 0.0008);
            s.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
            s.landedSurface = true;
            s.surfaceNormalWorld = n.clone();
            s.surfaceHostId = hb.id;
            s.group.visible = true;
            s.anchorWorld = s.group.position.clone();
            s.anchorHostId = hb.id;
            continue;
          }
        }
        s.landedSurface = false;

        const hostId = sc.anchor && sc.anchor.host;

        // ── 「已返回地球」的探测器：停在地球表面 ──────────────────────
        //
        // 隼鸟2号、欧西里斯-REx 这类探测器把样品舱送回了地球，
        // 之后本体或继续飞往小行星、或留在原轨道。
        // 但从「人类探测器在太阳系里都干了什么」的叙述角度，
        // 它们最该被看到的位置就是**地球**（样品已在此完成交接）。
        //
        // 所以给它们 anchor: { host: 'earth' }，与月球/火星锚定同一条路径，
        // 于是尺寸比例、贴地姿态都自动一致（见 applyScreenSizeCompensation）。
        // ⚠️ 注意「返回地球」不等于「本体也停在地球」——
        //    真实轨迹仍由 SPACECRAFT_ROUTES 展示，这里只管「当前状态」。
        const effectiveHostId = hostId || (sc.returnedTo === 'earth' ? 'earth' : null);

        // ── host 锚定：直接贴在宿主的**视觉球面**上 ──────────────
        //
        // ⚠️ 这里绝不能用 spacecraftHelioPosition 把宿主换算成 AU 再缩放。
        //    原因：宿主天体的**屏幕上尺寸**被 applyScreenSizeCompensation
        //    放大了（小于 7px 的球会被撑到 7px），球半径是 rVisual 而不是 r。
        //    实测：场景里月球被撑到半径 16.6 单位、地球 16.3 单位，
        //    而「月球轨道 = 地球半径 × 60 × 0.55」只有 99 单位 ——
        //    宿主位置差 100 单位对一个半径 16 的球来说就是「远在球外」。
        //    结果就是「嫦娥五号明明锚在月球上，画面上却飘在几颗月球远处」。
        //
        //    正确做法：拿宿主的**渲染后**世界坐标 + 视觉半径，直接把探测器
        //    摆在球面外一点点。这样无论视觉尺寸怎么补偿，探测器永远贴着球。
        const host = effectiveHostId ? this.bodies.get(effectiveHostId) : null;
        if (host) {
          const R = (host.rVisual || host.r) || 1;
          // 偏移方向用宿主的公转方位角，避免所有探测器都堆在同一个点上。
          // 用探测器出生日期做种子，保证位置稳定不抖。
          const seed = (sc.id.charCodeAt(0) * 37 + sc.id.length * 11) % 360;
          const ang = (this._hostProbeAngles && this._hostProbeAngles[sc.id] !== undefined)
            ? this._hostProbeAngles[sc.id] : seed * DEG;
          const tilt = 0.32;                      // 稍微偏出黄道面，避免和环/轨道线重合
          // ⭐ 「贴在球面上」还是「在轨悬浮」——由 anchor.altR 决定（2026-12-09）。
          //
          //   默认 1.06：贴地表。月球车、火星车这类"在表面上的"用它，物理上
          //   ≈6% 半径的余量足够把模型摆在球面外侧、不会陷进去。
          //
          //   ★ ISS 这类**在轨**物体要更大：真实轨道 408km/6371km = 1.064，
          //     但观测模式下 R_visual 只有 3 单位，1.064R - R = 0.19 单位，
          //     与 ISS 自身跨度 0.18 相同 ⇒ 视觉上就是蹭着大气层飞。
          //     `anchor.altR: 1.10` 让它明显悬空（详见 data.js 里的说明）。
          // ⭐⭐ 真实轨道空间站（ISS / 天宫）：用 TLE 根数按 simDate 传播（2026-12-10）。
          //   旧版两站都用 seed 假角度 + 固定 tilt=0.32（18.3°），静止不动，
          //   既不符合真实的 51.6° / 41.5° 倾角，也不绕地球转 —— 用户指出后修正。
          //   轨道半径按比例换算到当前地球的视觉半径：
          //     observed 模式地球被放大 → 轨道同比放大，相对位置始终真实；
          //     true 模式 R=b.r（真实半径）→ 轨道严格按 km 换算。
          const orbKey = sc.anchor && sc.anchor.orbitStation;
          if (orbKey && STATION_ORBITS[orbKey]) {
            const pr = propagateStation(STATION_ORBITS[orbKey], this.simDate);
            const dist = R * (pr.radiusKm / EARTH_RADIUS_KM);
            // ⭐ ECI（Y=地轴）→ 场景坐标：绕 Z 轴转 23.44°，
            //   与本文件 `b.group.rotation.z = p.axialTilt * DEG` 完全一致。
            //   TLE 的倾角是相对**赤道面**的，不做这个变换就会相对黄道面倾斜，
            //   视觉上倾角偏掉 23.44°（51.6° 会被看成约 28° 或 75°）。
            const eps = 23.44 * DEG;
            const ce = Math.cos(eps), se = Math.sin(eps);
            const ex = pr.x * ce - pr.y * se;
            const ey = pr.x * se + pr.y * ce;
            s.group.position.set(
              host.group.position.x + ex * dist,
              host.group.position.y + ey * dist,
              host.group.position.z + pr.z * dist,
            );
            // 暴露给探针/详情面板：真实倾角、高度、周期、升交点
            s.orbitInfo = pr;
          } else {
            const altR = (sc.anchor && sc.anchor.altR) || 1.06;
            const dist = R * altR;
            s.group.position.set(
              host.group.position.x + Math.cos(ang) * dist * Math.cos(tilt),
              host.group.position.y + Math.sin(tilt) * dist,
              host.group.position.z + Math.sin(ang) * dist * Math.cos(tilt)
            );
          }
          s.group.visible = true;
          s.anchorWorld = s.group.position.clone();
          s.anchorHostId = effectiveHostId;
          continue;
        }

        // ── 独立日心坐标 ──
        const hp = spacecraftHelioPosition(sc, this.simDate);
        const rr = hp.au;
        if (rr < 1e-9) { s.group.visible = false; continue; }
        const d = scaleDistance(rr, this.mode);
        s.group.position.set(
          d * (hp.x / rr), d * (hp.y / rr), d * (hp.z / rr)
        );
        s.group.visible = true;
        s.anchorHostId = null;
        // 记为「场景中的当前位置」，供旅程/测量/航线末段复用，
        // 免得它们各自再推一遍并把 scaleDistance 漏掉。
        s.anchorWorld = s.group.position.clone();
      }
    }

    // ── 聚焦模式：隐藏探测器轨迹线 ──
    //
    // 轨迹线是从日心向外辐射的曲线段，在聚焦某个天体时，
    // 它们会像一把刀一样横贯整个画面（左上角那一束平行斜线
    // 就是旅行者/先驱者的轨迹），完全盖过主体。
    // 聚焦的语义是"看清这一个天体"，轨迹线属于全局参照。
    if (this.trailGroup) {
      this.trailGroup.visible = this.showSpacecraft && !this.focusId;
    }

    // ── 聚焦模式：焦点行星自己的轨道线也要调淡 ──
    //
    // 真实比例下相机离行星只有几个真实半径（土星 0.32 单位），
    // 而土星轨道半径是 950 单位 —— 轨道线从极近处掠过，
    // 投影成一条横贯画面的巨带（截图里那条斜黄带），
    // 完全压过土星本体。
    //
    // 处理：聚焦时把焦点行星的轨道线透明度降到 12%，
    // 其他行星的轨道线保持原样（它们是远处的细弧，无害）。
    //
    // ⚠️ 必须记住并恢复**原始**透明度：
    //    行星轨道线是 0.62，矮行星（谷神星/冥王星）轨道线是 0.3，
    //    统一写死 0.62 会把矮行星轨道线调亮。
    if (this.focusId) {
      const fb = this.bodies.get(this.focusId);
      // 聚焦卫星时，母星轨道线同样会横贯画面（卫星本身没有 orbit 字段），
      // 所以调淡对象要改成母星，否则木卫一聚焦时木星轨道线拉成一条亮带。
      const orbitOwner = (fb && fb.isMoon && fb.parent)
        ? this.bodies.get(fb.parent) || fb
        : fb;
      if (orbitOwner && orbitOwner.orbit) {
        if (orbitOwner.orbit.userData.baseOpacity === undefined) {
          orbitOwner.orbit.userData.baseOpacity = orbitOwner.orbit.material.opacity;
        }
        orbitOwner.orbit.material.opacity = orbitOwner.orbit.userData.baseOpacity * 0.08;
      }
      // ⭐⭐ 其余行星的轨道线也要调淡（2026-12-09 新增）
      //   实测：聚焦天王星时，海王星的深蓝轨道线（#3f66c4×1.25）
      //   从极近处掠过 —— 因为轨道线与视线**接近平行**，
      //   1px 的线被投影成一条横贯画面几十像素的**宽带**，
      //   颜色 (31,36,43) 压在行星旁边像一圈脏盘。
      //   ⇒ 聚焦时所有非焦点轨道线降到 0.25×，保留"这里有轨道"的暗示，
      //     但不至于盖住天体本体。
      for (const [, ob] of this.bodies) {
        if (!ob.orbit || ob === orbitOwner) continue;
        if (ob.orbit.userData.baseOpacity === undefined) {
          ob.orbit.userData.baseOpacity = ob.orbit.material.opacity;
        }
        ob.orbit.material.opacity = ob.orbit.userData.baseOpacity * 0.25;
      }
    } else {
      for (const [, b] of this.bodies) {
        if (b.orbit && b.orbit.userData.baseOpacity !== undefined) {
          b.orbit.material.opacity = b.orbit.userData.baseOpacity;
        }
      }
    }

    // 标签跟随
    if (this.showLabels) {
      // sizeAttenuation=false 时，Sprite 的 scale 以「屏幕高度的比例」为单位：
      // 1.0 = 铺满整个屏幕高度。我们要标签约 20px 高，
      // 屏幕高约 900px => 0.022
      for (const spr of this.labelSprites) {
        const b = this.bodies.get(spr.userData.target);
        // ⚠️ 必须用 _hideLabel 而不是 spr.visible = false：
        //    标签Sprite和它的引线(leader)是两个独立对象。
        //    只关 Sprite 会留下上一帧画的引线残留在场景里 ——
        //    聚焦土星时，全景阶段画的水星/金星/地球引线没被清掉，
        //    变成 3 条横贯画面的白色斜带（实测 spanPx 高达 765px）。
        if (!b) { this._hideLabel({ sprite: spr }); continue; }

        // ── 聚焦模式：只显示焦点天体、它的卫星，以及太阳 ──
        //
        // 为什么需要：聚焦木星时，地球/金星/火星这些行星在画面里
        // 只有几个像素，但它们的标签照样画出来 —— 结果画面里挤进
        // 5 个不相关的行星标签和一堆穿越全屏的引线，完全喧宾夺主。
        // 聚焦的语义是"看清这一个天体及其卫星系统"。
        //
        // ⚠️ 必须用 spr.userData.target 判断焦点，不能用 b.id：
        //    bodies 里行星条目的字段是 { group, mesh, data, r, ... }，
        //    **没有 id 字段**（只有太阳条目有 id:'sun'）。
        //    用 b.id === this.focusId 的话，
        //    焦点天体自己的标签永远被判为"不相关"而被隐藏 ——
        //    表现就是聚焦木星时看不到"木星"两个字。
        if (this.focusId) {
          const tid = spr.userData.target;
          const isFocus = tid === this.focusId;
          const isChild = b.isMoon && b.parent === this.focusId;
          const isSun = tid === 'sun';
          // ⚠️ 同样必须连同引线一起隐藏（见上方 if (!b) 的注释）
          if (!isFocus && !isChild && !isSun) { this._hideLabel({ sprite: spr }); continue; }
        }

        // ⚠️ anchorPos 必须**无条件**每帧更新，放在可见性判断之前。
        //
        //   之前它在 `if (!spr.visible) continue;` 之后才更新，
        //   于是形成了一个自我强化的死锁：
        //     ① 切换视角/比例的那一帧，相机还在远处，天体屏幕坐标在画面外
        //     ② 标签被「天体在画面外 → 隐藏」逻辑关掉
        //     ③ anchorPos 从此不再更新，冻结在 ② 那一刻的旧坐标
        //     ④ 之后每一帧都用这个冻结值判断「在画面外」→ 永远隐藏
        //   表现就是：木星明明在画面正中，它的标签却永远不出现。
        spr.userData.anchorPos = spr.userData.anchorPos || new THREE.Vector3();
        spr.userData.anchorPos.copy(b.group.position);

        const show = b.isMoon ? this.showMoons : true;
        // 卫星标签：仅在标记足够大时显示，避免远景中与母星标签挤在一起
        if (b.isMoon) {
          const distM = this.camera.position.distanceTo(b.group.position);
          const markPx = (b.rVisual || b.r) * 2 / this._worldPerPixel(distM);
          // ⚠️ 真实比例下卫星本体只有几像素（木卫三半径 0.0036 单位），
          //    用本体像素判定会把所有卫星标签全部过滤掉 ——
          //    但用户聚焦木星就是想看这 5 颗卫星。
          //    改用「卫星轨道在屏幕上的跨度」判定：
          //    只要卫星轨道本身可见（>60px），就值得标注它。
          if (this.mode === 'true') {
            const parentB = this.bodies.get(b.parent);
            const orbitPx = parentB
              ? (b.group.position.distanceTo(parentB.group.position) * 2)
                / this._worldPerPixel(distM)
              : 0;
            spr.visible = show && (markPx > 3 || orbitPx > 60);
          } else {
            // 聚焦母星时放宽到 3px：火卫一/火卫二这类极小卫星只被撑到 4px，
            // 沿用 9px 阈值会让「看得见球、看不见名字」。
            const labelMinPx = (this.focusId && b.parent === this.focusId) ? 3 : 9;
            spr.visible = show && markPx > labelMinPx;
          }
        } else {
          spr.visible = show;
        }
        // ⭐ 被别的天体整体挡住 ⇒ 不显示名字（否则"太阳背后"的水星标签
        //    会画在太阳脸上，让人以为水星在那儿）。必须放在下面那句
        //    `if (!spr.visible)` 之前，才能顺带把标记圆环一起关掉。
        if (spr.visible && this._isOccluded(b.group.position, b.rVisual || b.r)) {
          spr.visible = false;
        }
        // ⚠️ 隐藏时同样要清掉引线（show=false 或像素太小的卫星都会走到这里）
        if (!spr.visible) { this._hideLabel({ sprite: spr }); continue; }
        spr.position.copy(b.group.position);
        const dist = this.camera.position.distanceTo(spr.position);
        // 标签放在天体的「屏幕正上方」：沿相机 up 方向偏移，
        // 而非世界 +Y —— 世界 +Y 在俯视视角下会偏到侧上方。
        //
        // ⚠️ 抬升量必须明显大于天体在屏幕上的半径，否则：
        //    卫星（如土卫三，半径 20px）时标签会直接压在球体上，
        //    引线长度被压缩到几像素 → 视觉上完全看不见。
        //    这里用「半径 + 固定间距」，固定间距保证引线始终有可读的长度。
        const bodyPx = (b.rVisual || b.r) * 2 / this._worldPerPixel(dist);
        const offsetPx = bodyPx * 0.5 + 26;
        const up = this._cameraUp();
        spr.position.addScaledVector(up, this._pixelsToWorld(offsetPx, dist));
        // sizeAttenuation=false：scale 为纯屏幕比例，按 _labelScaleFor() 反解
        const aspect = this.renderer.domElement.clientWidth /
                       (this.renderer.domElement.clientHeight || 1);
        const px = spr.userData.labelPx || 23;   // 目标屏幕高度(px)
        const sc = this._labelScaleFor(px, dist, aspect, spr.userData.baseScale);
        spr.scale.set(sc.x, sc.y, 1);
        // 引线：先连好「天体 → 标签」，稍后避让阶段会同步更新终点
        this._updateLeader(spr, spr.userData.anchorPos);
      }
    }

    // 探测器标签跟随
    if (this.showLabels) {
      // 细节层级：距离太远时隐藏探测器标签，避免远景中文字糊成一团。
      // 阈值：探测器标记在屏幕上小于约 16 像素时不显示名字。
      for (let i = 0; i < this.spacecrafts.length; i++) {
        const s = this.spacecrafts[i];
        const spr = this.spacecraftLabels[i];
        if (!spr) continue;
        const camDist = this.camera.position.distanceTo(s.group.position);
        const markWorld = s.group.scale.x * 2.0;      // 标记直径
        const markPx = markWorld / this._worldPerPixel(camDist);
        spr.visible = this.showSpacecraft && markPx > 16;
        // ⭐ 被天体整体挡住（例如转到地球背面）⇒ 不显示名字
        if (spr.visible) {
          const halfSpan = Math.max(0.02, (s.modelSpan || 4.1) * s.group.scale.x * 0.5);
          if (this._isOccluded(s.group.position, halfSpan)) spr.visible = false;
        }
        if (!spr.visible) continue;
        spr.position.copy(s.group.position);
        const aspect = this.renderer.domElement.clientWidth /
                       (this.renderer.domElement.clientHeight || 1);
        const sc = this._labelScaleFor(15, camDist, aspect, spr.userData.baseScale);
        spr.scale.set(sc.x, sc.y, 1);
        // 标记标签只上移 13px；真实模型放大后会占几百像素，
        // 必须按模型屏幕高度抬升，否则文字压在天线碟/车体上。
        let liftPx = 13;
        if (s.hasModel) {
          const modelPx = (s.group.scale.x * 2.6) / this._worldPerPixel(camDist);
          liftPx = Math.min(300, 13 + modelPx * 0.62);
        }
        spr.position.addScaledVector(this._cameraUp(), this._pixelsToWorld(liftPx, camDist));
      }
    }

    // 航线节点标签：恒定屏幕像素缩放（航线取景距离可达上万单位，
    // 用世界单位缩放会让文字铺满整个屏幕）
    if (this.routeLabels && this.routeLabels.length) {
      const aspect = this.renderer.domElement.clientWidth /
                     (this.renderer.domElement.clientHeight || 1);
      // ⚠️ 旅程中必须**隐藏远处的节点标签**（2026-12-02 实测）。
      //
      //   标签精灵开了 depthTest:false（否则会被行星挡住看不见），
      //   于是"进入土星轨道"那一刻，地球上的「1997 发射」「卡纳维拉尔角」
      //   和土星的标签全都画在屏幕上 —— 相机贴着土星时它们投影到
      //   几乎同一个位置，叠成一团乱码（实测截图上 "12000 飞掠…
      //   2004 进入土星轨道 土星（…万 km）1997" 糊在一起）。
      //
      //   ⇒ 只保留「与当前注视点同一量级」的标签：距离超过注视距离
      //     6 倍（且至少 60 单位）的节点标签直接隐藏。
      const refPos = this.tourOverride ? this.tourOverride.position : null;
      const refDist = refPos ? this.camera.position.distanceTo(refPos) : 0;
      const hideBeyond = refPos ? Math.max(60, refDist * 6) : Infinity;
      for (const spr of this.routeLabels) {
        const d = this.camera.position.distanceTo(spr.userData.basePos);
        spr.visible = d <= hideBeyond;
        if (!spr.visible) continue;
        const sc = this._labelScaleFor(spr.userData.labelPx, d, aspect, spr.userData.baseScale);
        spr.scale.set(sc.x, sc.y, 1);
        spr.position.copy(spr.userData.basePos);
        // labelShiftUp 用来把「发射场名」挂到节点下方，避开上方的事件标签
        const shift = spr.userData.labelShiftUp ?? 14;
        spr.position.addScaledVector(this._cameraUp(), this._pixelsToWorld(shift, d));
      }
    }

    // 航线节点实心点：同样恒定屏幕像素（几何半径 1 → 直径 2）。
    // 不这么做的话，旅程近景下它会膨胀成上百像素的白球盖住探测器。
    if (this.routeNodeDots && this.routeNodeDots.length) {
      // perPixelAt 是 applyScreenSizeCompensation 里的局部函数，这里独立算一份
      const hPx = this.renderer.domElement.clientHeight || 900;
      const perPx = (d) => (2 * d * Math.tan((this.camera.fov * DEG) / 2)) / hPx;
      for (const dot of this.routeNodeDots) {
        const d = this.camera.position.distanceTo(dot.userData.basePos);
        const px = dot.userData.dotPx || 6;
        // 世界直径 = px × 每像素世界单位；几何直径是 2 ⇒ scale = 世界直径 / 2
        const k = (px * perPx(d)) / 2;
        dot.scale.setScalar(Math.max(1e-4, k));
      }
    }

    // 补光：放在相机与焦点天体之间，模拟行星际反照光，
    // 让行星的夜面保留地貌细节（否则木星这类"背光"天体几乎全黑）。
    // 位置取「相机 → 目标」方向上、靠近相机的一段，避免与太阳光同向。
    if (this.fillLight) {
      const cam = this.camera;
      let aim = null;
      let focusIsCraft = false;
      if (this.focusId && this.bodies.has(this.focusId)) {
        aim = this.bodies.get(this.focusId).group.position;
      } else if (this.focusId && this.spacecrafts) {
        // ⭐⭐ 聚焦**探测器**时补光必须瞄准探测器本体（2026-12-09 修）。
        //
        //   旧代码只在 focusId 是「天体」时取 aim，否则一律用场景原点。
        //   于是聚焦探测器时补光打向太阳系中心，探测器完全照不到 ——
        //   实测阿波罗11号/天问一号/好奇号在行星夜面聚焦时是一团黑影，
        //   连「有腿有轮」都看不出来。
        //   把 aim 指向探测器 + 提高强度，近景就能看清结构。
        const s = this.spacecrafts.find(x => x.data.id === this.focusId);
        if (s) { aim = s.group.position; focusIsCraft = true; }
        else aim = new THREE.Vector3(0, 0, 0);
      } else {
        // 无焦点时，用场景中心
        aim = new THREE.Vector3(0, 0, 0);
      }
      const dir = aim.clone().sub(cam.position);
      const dist = dir.length() || 1;
      dir.divideScalar(dist);
      // 补光放在相机前方一点（朝目标方向）。
      // ⚠️ 原来放在「距相机 60% 处」：远景观测时没问题，但聚焦后相机离目标
      //    只有几个半径，60% 处几乎贴到目标表面，光从内部/侧面照，
      //    MeshStandardMaterial 的背面法线收不到光 → 天体变成纯黑球。
      //    改为固定放在相机侧（距相机 min(8, dist*0.25)），
      //    确保光从观察方向打亮正面，且不会钻进目标内部。
      //
      // ⭐ 聚焦探测器时，探测器本身只有 0.1~0.5 世界单位大，
      //    相机距离也就 0.1~0.8 单位 —— `min(8, dist*0.25)` 会取到 dist*0.25
      //    （比如 0.13），正好在相机和探测器之间，没问题。
      //
      // ⚠️⚠️ 但放大到极限时（ISS 可推进到 0.005），`dist*0.25` 只有 0.0013，
      //   光源几乎贴在镜头上，模型每个面片都被"正面直射" ⇒ 整片糊成纯白。
      //   ⇒ 聚焦探测器时给 lead 一个**绝对下限**：模型跨度的一半。
      //     这样光源始终在模型外侧，照射角度正常，明暗过渡保留。
      let craftMinLead = 0;
      if (focusIsCraft) {
        const craft = this.spacecrafts.find(x => x.data.id === this.focusId);
        if (craft) {
          const cgs = craft.group ? craft.group.scale.x : 1;
          craftMinLead = Math.max(0.02, (craft.modelSpan || 4.1) * cgs) * 0.5;
        }
      }
      // ⚠️ lead 还必须**小于相机到模型的距离**，否则光源会越过模型跑到它背后，
      //    模型正面反而没光了。放大到极限时 dist（0.005）可能远小于
      //    craftMinLead（0.09），这时按 dist 的比例取 —— 光源仍在相机与模型之间。
      //
      //   规则：lead ∈ [0.05·dist, 0.5·dist]，且尽量取 craftMinLead。
      //     · 远景（dist 大）：0.25·dist 通常就够，直接用
      //     · 近景（dist 小）：被 0.5·dist 夹住，保证不越过模型
      const lo = dist * 0.05;
      const hi = craftMinLead > 0 ? dist * 0.5 : Math.min(8, dist);
      const hiSafe = Math.max(hi, lo * 1.01);   // clamp 的 min>max 行为不可靠，先夹住
      const lead = THREE.MathUtils.clamp(
        Math.max(dist * 0.25, craftMinLead), lo, Math.min(hiSafe, 8)
      );
      this.fillLight.position.copy(cam.position).addScaledVector(dir, lead);
      // 太阳光按 1/r² 衰减：谷神星(2.8AU)、冥王星(39AU)处几乎全黑。
      // 只给矮行星增强补光 —— 行星/卫星本身有足够光照，
      // 若一起增强会把土卫二这类高反照率冰 satellite 照到过曝。
      const fb = this.focusId ? this.bodies.get(this.focusId) : null;
      if (focusIsCraft) {
        // 探测器近景：给足补光，否则夜面/背光侧就是一团黑影。
        //
        // ⚠️ fillLight 的 decay = 0（不随距离衰减），所以**近距离不会自动过曝**。
        //   实测 ISS 放大极限时过曝的真正原因是：光源位置 `lead = dist*0.25`
        //   在 dist=0.002 时只有 0.0005 —— 光源几乎贴在相机镜头上，
        //   而模型表面正对着它 ⇒ 所有面片都是"正面直射"，糊成纯白。
        //   ⇒ 光源位置改用绝对下限（见上方的 craftMinLead），强度保持 2.2。
        this.fillLight.intensity = 2.2;
      } else if (fb && fb.isDwarf) {
        const au = fb.group.position.length() / 100;  // 1 AU ≈ 100 场景单位
        this.fillLight.intensity = 0.45 + Math.min(2.2, Math.max(0, au - 1.5) * 0.07);
      } else {
        this.fillLight.intensity = 0.45;
      }
    }

    // 太阳脉动（光晕尺寸需跟随太阳的视觉缩放，否则补偿放大后比例失调）
    const nowS = performance.now() * 0.001;
    const pulse = 1 + Math.sin(nowS * 1.2) * 0.012;
    if (this.sunHalo && this.sunMesh) {
      const hs = this.sunRadiusUnits * 4.2 * pulse * this.sunMesh.scale.x;
      this.sunHalo.scale.set(hs, hs, 1);
    }
    // 日面沸腾 / 日珥 / 太阳风
    if (this.sunMesh) this._updateSunActivity(nowS, this.sunMesh.scale.x, dt);

    // ── 大气风时钟推进（驱动地球/火星云层相对地表的环流、云影与夜灯云遮挡）──
    //    默认「实时」(timeScale=1) 给一档可清晰感知的演示风速（相当于延时摄影），
    //    时间倍速加大时风速同步加快，时间暂停（timeScale=0）时风时钟停走、云也静止。
    const tsCloud = this.timeScale || 0;
    const windFactor = tsCloud <= 0 ? 0 : (1 + Math.min(80, (tsCloud - 1) / 2400));
    this._cloudWindTime = (this._cloudWindTime || 0) + dt * windFactor;

    // 金星大气超级自转：真实金星云顶硫酸云约 4 个地球日绕行星一圈（地表自转要 243 天）。
    // 直接偏移金星云层贴图 offset.x（正值使图案向 -u 移动，与金星逆向自转方向一致），
    // 地表被厚云完全遮蔽，无需改动本体网格自转。
    const venusB = this.bodies.get('venus');
    if (venusB && venusB.mesh && venusB.mesh.material && venusB.mesh.material.map && windFactor > 0) {
      const vmap = venusB.mesh.material.map;
      vmap.offset.x = (vmap.offset.x + dt * windFactor * 0.0036) % 1;
    }

    // 行星动态层（云层 / 雾带 / 夜灯 / 极涡 / 云带流动）
    this._updatePlanetDynamics(nowS);

    // 土星环：整环缓慢自转 —— 环本来就是成千上万颗冰粒各走各的轨道，
    // 但用贴图+颗粒的近似模型里，「整体同速自转」反而会露出破绽。
    // 这里让颗粒层比贴图转得稍快一点，两层错动就产生了「颗粒在流动」的错觉。
    // 冰块层在着色器里按半径差速自转（开普勒第三定律），CPU 每帧只改一个 uniform。
    if (this.saturnRingCode) {
      this.saturnRingCode.update(dt, this.camera);
    } else if (this.saturnRingParticles && this.saturnRing) {
      this.saturnRingParticles.rotation.y += dt * 0.0045;
      this.saturnRing.rotation.y += dt * 0.0012;
    }

    // 小行星带：逐颗明灭（自转 + 闪烁都在着色器里做，不用碰 CPU）
    if (this.asteroidBelt && this.asteroidBelt.twinkleTime) {
      this.asteroidBelt.twinkleTime.value = nowS;
    }

    // 标签避让（放在所有标签位置计算之后）
    if (this.showLabels) {
      const entries = [];
      for (const spr of this.labelSprites) if (spr.visible) entries.push({ sprite: spr });
      for (const spr of this.spacecraftLabels) if (spr.visible) entries.push({ sprite: spr });
      this._avoidLabelOverlap(entries);
    }

    // 真实比例模式的可见点标记（必须在标签计算之后，保证深度顺序）
    this._updateTrueScaleMarkers();
  }

  _spacecraftHost(sc) {
    const map = {
      juno: 'jupiter', dawn: 'ceres', cassini: 'saturn', galileo: 'jupiter',
      mariner2: 'venus', mars2020: 'mars', chandrayaan: 'moon', change5: 'moon',
      hayabusa2: 'ceres', osirisrex: 'earth', solar_orbiter: 'sun', parker: 'sun',
    };
    return map[sc.id] ? this.bodies.get(map[sc.id]) : null;
  }

  /**
   * 像素 <-> 世界单位换算（需给出相机到物体的距离）
   * 距离 d 处，屏幕上 1 像素 = 2*d*tan(fov/2)/h 世界单位
   */
  _pixelsToWorld(px, dist) {
    const h = this.renderer.domElement.clientHeight || 900;
    return px * (2 * dist * Math.tan((this.camera.fov * DEG) / 2)) / h;
  }

  _worldPerPixel(dist) {
    const h = this.renderer.domElement.clientHeight || 900;
    return (2 * dist * Math.tan((this.camera.fov * DEG) / 2)) / h;
  }

  /**
   * 相机在「屏幕上方」方向对应的世界空间单位向量。
   * 用它把标签抬到天体正上方，视觉上恒定位于屏幕正上方，
   * 不受相机俯仰角影响（直接沿世界 +Y 偏移在俯视时���歪到侧上方）。
   */
  _cameraUp() {
    const cam = this.camera;
    // 相机在世界空间的「上」轴：矩阵的第 1 行
    const e = cam.matrixWorld.elements;
    this._upVec = this._upVec || new THREE.Vector3();
    this._upVec.set(e[4], e[5], e[6]).normalize();
    return this._upVec;
  }

  /**
   * 相机在「屏幕右方」方向对应的世界空间单位向量。
   * 用于把标签水平错开时保证屏幕上真的是朝右移动。
   */
  _cameraRight() {
    const cam = this.camera;
    const e = cam.matrixWorld.elements;
    this._rightVec = this._rightVec || new THREE.Vector3();
    this._rightVec.set(e[0], e[1], e[2]).normalize();
    return this._rightVec;
  }

  /**
   * 计算让 Sprite 在屏幕上恰好占 `pxHeight` 像素所需的 scale。
   *
   * three.js 的 Sprite 顶点着色器（sizeAttenuation = false 时）：
   *     scale.x = length(modelMatrix[0].xyz)     // 世界尺寸
   *     scale *= -mvPosition.z                   // 深度补偿
   *     alignedPosition = (position.xy - (center - 0.5)) * scale
   *     mvPosition.xy += alignedPosition
   *     gl_Position = projectionMatrix * mvPosition
   *
   * 关键：**Sprite quad 的 position.xy ∈ [-0.5, 0.5]**，
   * 所以 alignedPosition 的半宽 = 0.5 * scale（不是 scale）。
   * 深度因子与 clip.w 抵消后：
   *     NDC.y    = 0.5 * scale / tan(fov/2)
   *     屏幕半高px = NDC.y * H/2 = scale*H/(4*tan)
   *     ⇒ 屏幕**直径**px = scale*H/(2*tan)
   * 反解：
   *     scale.y = 2 × px × tan(fov/2) / H
   *
   * ⚠️ 三个关键点（都是踩过的坑）：
   * 1. **不含深度因子**。早期版本误以为要除以 depth，结果聚焦行星时
   *    （depth ≈ 26）标签被压成 0.7px 高，几乎不可见。
   * 2. **不能除以 aspect**。Sprite 的 x/y 投影比天然抵消了宽高比，
   *    横向只需乘贴图自身的宽高比 baseScale。
   * 3. **sizeAttenuation 必须为 false**。实测 true 时本场景下标签完全不渲染
   *    （深度反解无论给多大都是 0 个白像素）。
   * 4. **系数是 2× 不是 4×**（2026-12-09 修正）：旧文档把「半高」当成了「直径」，
   *    导致所有 Sprite 都渲染成标称的 2 倍。已用 PIL 实测复核
   *    （scale.y=0.04349, H=800, fov=45 → 预测 34.1px，实测橙色斑 35×32px）。
   */
  _labelScaleFor(pxHeight, dist, aspect, baseScale = 1) {
    const h = this.renderer.domElement.clientHeight || 900;
    const tan = Math.tan((this.camera.fov * DEG) / 2);
    // ⭐⭐ 系数是 **2×** 不是 4×（2026-12-09 按 three.js r160 源码推导 + PIL 实测复核）。
    //   Sprite 顶点着色器（vendor/three.module.js:14110）在 sizeAttenuation=false 时
    //   `scale *= -mvPosition.z` 抵消透视，quad 的 position.xy ∈ [-0.5, 0.5]，
    //   ⇒ 屏幕**直径** px = scale*H/(2*tan) ⇒ 反解 scale = 2*px*tan/H。
    //   旧值 4× ⇒ 所有标签/标记点/符号盘都渲染成标称的 2 倍。
    const sy = (2 * pxHeight * tan) / h;
    return { x: sy * baseScale, y: sy };
  }

  /**
   * 屏幕尺寸补偿：让每个天体在屏幕上至少占据若干像素。
   *
   * 原理：给定相机到天体的距离 d 和垂直视场角 fov，
   *   屏幕上 1 像素对应的世界尺寸 ≈ 2*d*tan(fov/2)/screenHeight
   * 若天体直径小于该值（小于一个像素），就把它放大到刚好一个像素。
   *
   * ⚠️⚠️ **绝对像素地板必须极小**（现在是 1px，不是原来的 7px）。
   *   原因（2026-12-09 实测）：全景视距下 7px 地板 ≈ 11.5 世界单位，
   *   而所有行星的视觉半径只有 2~8.5 ⇒ **全被钳成一样大**，
   *   木星和火星在画面上尺寸完全相同，体积差异彻底消失。
   *   绝对地板只能保证「那里有个东西」，**比例必须由 scaleRadius 负责**。
   *
   * ⚠️ 真实比例模式关闭补偿——那里"看不见"正是要展示的事实。
   */
  applyScreenSizeCompensation(camera) {
    const h = this.renderer.domElement.clientHeight || 900;
    // 相机在距离 d 处时，屏幕上 1 像素对应的世界尺寸 = 2*d*tan(fov/2)/h
    // 注意必须乘以距离 d，否则算出的像素数会大得离谱。
    const perPixelAt = (d) => (2 * d * Math.tan((camera.fov * DEG) / 2)) / h;

    for (const [, b] of this.bodies) {
      if (!b.mesh) continue;
      const dist = camera.position.distanceTo(b.group.position);
      // ⚠️ 绝对像素地板只有 1px（见 MIN_SCREEN_PIXELS 的注释）。
      //   太阳额外多给一点，让它在全景下仍是视觉中心 ——
      //   但注意这是**加法**（1 + 额外），不是**地板**，
      //   不会把太阳压成和行星一样大。
      const minPx = MIN_SCREEN_PIXELS + (b.isSun ? 1.2 : 0);
      const minWorld = perPixelAt(dist) * minPx * 0.5; // 半径对应的最小世界尺寸

      // ⚠️ 几何体自身的半径。
      //   SphereGeometry 的行星/卫星：几何体半径 = b.r，scale 从 1 起算。
      //   FBX 转来的行星（b.unitGeo）：几何体是**单位球**，scale 直接等于视觉半径。
      //   把两者统一成 `b.mesh.scale = 目标半径 / 几何体半径`，
      //   下面所有分支就不用再区分了。
      const geoR = b.unitGeo ? 1 : b.r;

      if (this.mode === 'true') {
        // ── 真实比例：严格按真实半径渲染，不做任何放大 ──
        // "看不见"正是真实比例要展示的事实。
        //
        // ⚠️ 这里的 rVisual 必须等于真实半径，不能是 minWorld：
        //    rVisual 会被用于标签抬升量、屏幕像素数、卫星可见性判定。
        //    若填 minWorld（≈11 单位），地球会被当成一个 11 单位的大球，
        //    大气辉光等附属几何也会被同步放大几千倍（见下）。
        b.mesh.scale.setScalar(b.r / geoR);
        b.rVisual = b.r;
        b.px = (b.r * 2) / perPixelAt(dist);
      } else {
        // ⚠️⚠️ 卫星半径必须与**卫星轨道**用同一口径：相对母星（2026-12-01 第三次修）。
        //
        //   前三轮都在这条链上打转，因为根子是**两套口径不一致**：
        //     · 卫星轨道：`parentR × (a / parentRadius) × 0.55` —— 相对母星
        //     · 卫星半径：`scaleRadius(km)` —— 绝对幂函数（k=0.42）
        //   于是同一颗卫星「离母星多近」是相对的，「自己多大」却是绝对的，
        //   两者永远对不上，任何单点钳制都会在另一个视角下崩掉。
        //
        //   实测过的四种坏结果（全部由这套不自洽产生）：
        //     ① scaleRadius(83.5km) = 1.77 > 木卫一（1821km）= 1.77 → 同尺寸白球
        //     ② minWorld（相机到卫星距离）撑到 10.9 → 火卫一比火星还大
        //     ③ 只加 cap → 同行星所有卫星拉平成同一尺寸（天王星全 4.418）
        //     ④ cap = 近景时缩水的母星 rVisual × 0.30 → 月球只剩 4px，
        //        而地球占 125px（真实月球应是地球的 27%，此处 3%）
        //
        //   正确做法：卫星半径 = 母星视觉半径 × 真实半径比，再乘一个
        //   **统一的**渲染增益。这样
        //     · 卫星 : 母星 的比例在任何视角下都恒定（= 真实比例）
        //     · 卫星 : 卫星 的比例也恒定（都相对同一个母星）
        //     · 轨道 : 半径 的比值同样恒定 → 卫星永远"贴在母星旁边"，
        //       不会出现「卫星跑到轨道外」或「埋在球体里」
        //   MOON_RADIUS_GAIN = 2.2 是经验值：真实半径比下月球/地球 = 0.273，
        //   渲染后 0.60 —— 比真实夸张但能看清，且不会盖住母星。
        if (b.isMoon && b.parent) {
          const pb = this.bodies.get(b.parent);
          const pVis = pb ? (pb.rVisual || pb.r || 3) : 3;
          const pReal = pb ? (pb.data && pb.data.radius) || 0 : 0;
          let target;
          if (pReal > 0) {
            // ★ 卫星半径 = 母星视觉半径 × **真实半径比**，不做任何额外刻度。
            //
            //   这样「卫星 : 母星 : 轨道」三者全部是真实比例，
            //   卫星在轨道上的角位置与真实一致 ——
            //   探测器/卫星贴着母星飞过时，看到的相对大小也是对的。
            //
            //   ⚠️ MOON_PX_RATIO（0.165 刻度）已废弃：
            //     它虽然保住了卫星之间的相对次序，但把月球压到地球的 4.5%
            //     （真实 27%），近景根本看不见月球。
            //     现在轨道放大到真实的 0.5（月球轨道 30 倍地球半径），
            //     间隙足够容纳真实比例的月球 → 可以直接用真实比例。
            target = pVis * (b.data.radius / pReal);
          } else {
            target = b.r;
          }

          // ⭐⭐ 极小卫星的屏幕像素下限（2026-12-04 修：火卫一/火卫二完全看不见）。
          //   纯真实比例下：火卫一半径 = 火星 × 0.33%、火卫二 = × 0.18%，
          //   聚焦火星后火星直径 298px，两颗卫星却只有 0.84px / 0.55px —— 等于不存在。
          //   木卫五、土卫一、天卫五这类小卫星同样受影响。
          //
          //   给一个「至少 4px 直径」的地板，但受两个约束：
          //     ① 不超过母星视觉半径的 10% —— 防止小卫星被撑得和月球一样大；
          //     ② 不超过轨道与母星表面间隙的 45% —— 防止卫星嵌进球体里。
          //   大卫星（月球 27%、木卫一 2.6%）本来就超过地板，数值完全不受影响。
          //
          // ⚠️⚠️ 卫星的 4px 地板同样要**按母星缩放**（2026-12-09 修）：
          //   旧写法 `minSatWorld = perPixelAt(dist) * 4 * 0.5` 是绝对值，
          //   聚焦火星（母星 300px）时 4px 地板完全不起作用（相对真实比例更小），
          //   但全景下母星只有几像素时 4px 地板反而**盖过**母星的比例关系，
          //   于是所有大卫星都变成同一颗"4px 白球"。
          //   ⇒ 地板改为「母星视觉半径的 10%」与「4px」的**较小者**，
          //      这样近景保留真实比例、远景才给保底可见性。
          if (this.focusId === b.id && this.mode !== 'true') {
            // ⭐ 卫星被选中聚焦时：用「固定的世界视觉半径」，绝不随相机距离缩放！
            //    旧版 4px 地板按相机到卫星距离算，用户滚轮往前推近，卫星也跟着缩小，
            //    永远锁死在几个像素上（用户反馈「只能有限放大看不清外貌」的根因）。
            target = this._moonFocusWorldR(b, pVis, pb);
          } else {
            b._focusTargetR = null;
            const minSatWorld = Math.min(
              perPixelAt(dist) * 4 * 0.5,
              pVis * 0.10
            );
            target = Math.max(target, minSatWorld);
            if (pb) {
              const gap = b.group.position.distanceTo(pb.group.position) - (pb.rVisual || pb.r || 0);
              if (gap > 0) target = Math.min(target, gap * 0.45);
            }
            // 硬上限：再夸张也不能超过母星 60%（否则就是两颗球并排）
            target = Math.min(target, pVis * 0.60);
          }
          b.mesh.scale.setScalar(target / geoR);
          b.rVisual = target;
          if (!b.mesh.geometry.boundingSphere) b.mesh.geometry.computeBoundingSphere();
          b._worldBoundR = (b.mesh.geometry.boundingSphere ? b.mesh.geometry.boundingSphere.radius : geoR) * (target / geoR);
          b.px = (target * 2) / perPixelAt(dist);
        } else {
          const target = Math.max(b.r * this.bodyGain, minWorld);
          b.mesh.scale.setScalar(target / geoR);
          b.rVisual = target;
          b.px = (target * 2) / perPixelAt(dist);
        }
      }

      // 附属几何（环、大气辉光）跟随行星的视觉半径。
      //
      // ⚠️ 附件几何体一律按「单位半径」建模（环 1.24~2.62、辉光 1.045），
      //    所以 scale 直接就是球半径：
      //      observed → b.rVisual（含屏幕尺寸补偿增益）
      //      true     → b.r（真实球半径）
      //    这样 setMode 完全不用重建附件几何体 —— 旧写法把 planetR 烘进
      //    几何体半径，切到真实比例后环还是 observed 尺寸（9.42/17.25），
      //    而真实比例土星半径 0.0389，环成了本体的 242 倍。
      if (b.attachments && b.attachments.length) {
        const k = this.mode === 'true' ? b.r : b.rVisual;
        for (const a of b.attachments) {
          a.scale.setScalar(k);
          // 聚焦某颗卫星时，母星的环会从近处横贯整个画面（巨行星环外径
          // 是本体的 2~3 倍，相机贴近卫星后环面投影极大），盖过主体。
          // 环是 RingGeometry，大气辉光是 SphereGeometry —— 只隐藏环。
          if (this.focusId) {
            const fb = this.bodies.get(this.focusId);
            const focusedMoon = fb && fb.isMoon;
            const isParent = focusedMoon && fb.parent === b.id;
            if (isParent && ((a.geometry && a.geometry.type === 'RingGeometry') || a.isPoints)) {
              a.visible = false;
              continue;
            }
          }
          a.visible = true;
        }
      }

      // ⭐ 月球高模 LOD：聚焦或屏幕上足够大（>110px）才画 105 万三角的 LROC 高模，
      //   其余时候画同 UV 约定的低模球（1.5k 三角）—— 全景/远景直接省掉 100 万三角。
      if (b.lodHigh && b.lodLow) {
        const high = this.focusId === b.id || (b.px || 0) > 110;
        b.lodHigh.visible = high;
        b.lodLow.visible = !high;
      }
    }
    // 太阳光晕与日冕层是 group 的子节点，不随 mesh.scale 变化，
    // 这里手动同步到「视觉半径」，否则补偿放大后光晕会相对变小、失去日冕感。
    if (this.sunHalo && this.sunMesh) {
      const s = this.sunMesh.scale.x;
      const hs = this.sunRadiusUnits * 4.2 * s;
      this.sunHalo.scale.set(hs, hs, 1);
      if (this.sunGlows) {
        for (const gm of this.sunGlows) gm.scale.setScalar(s);
      }
    }
    // 探测器标记：本体保证最小可见像素，光晕用「恒定屏幕像素」控制上限。
    // 关键：光晕若跟随世界尺寸，在全景观距下会膨胀成 200+ 像素光斑盖住行星。
    if (this.scGroup) {
      for (const s of this.spacecrafts) {
        const dist = camera.position.distanceTo(s.group.position);
        s._hideBody = false;

        // ⭐⭐ 聚焦锁定：正在被「选中聚焦」的探测器，**冻结缩放**（2026-12-09）。
        //
        //   问题：以前聚焦探测器后相机贴到 0.5 单位，但这里的宿主归一化
        //     `k = R_visual * 0.06 / 3 * norm`
        //   里 R_visual 是宿主的**视觉半径**，而宿主的视觉半径又被屏幕补偿
        //   按「相机到宿主的距离」算 —— 相机贴得越近，宿主视觉半径越小，
        //   探测器跟着缩小。于是形成**死循环：越靠近，模型越小，还是看不清**。
        //
        //   实测（黎明号锚定谷神星）：聚焦前 groupScale 0.0514，
        //   相机贴到 0.53 单位后掉到 0.0191（缩小 2.7 倍），
        //   屏幕上只剩 30px 而不是预期的 259px。
        //
        //   ⇒ 聚焦某个探测器时，把它的缩放钉在「进入聚焦那一刻的值」，
        //     不再被屏幕补偿改写。用户的注意力在这一个物体上，
        //     它不需要再跟背景里的星球比大小。
        if (this.focusId && this.focusId === s.data.id) {
          // 有模型时收起光晕/亮点（近景会糊住模型）
          if (s.dot) s.dot.visible = false;
          if (s.halo) s.halo.visible = false;
          // 首次进入聚焦时记录基准缩放（用户自己 dolly 时不重记）
          if (!s._focusLockScale) s._focusLockScale = s.group.scale.x;
          s.group.scale.setScalar(s._focusLockScale);
          continue;
        } else if (s._focusLockScale) {
          // 离开聚焦 → 解除锁定，交回屏幕补偿接管
          s._focusLockScale = 0;
        }

        // 有真实模型的探测器：近景必须按几何尺寸展示。
        // 旧的「最小 7px 标记」逻辑会把模型压成 0.6 倍，聚焦后只有几十像素，
        // 结构完全看不清。k=24/dist 在 dist=40 时恰好等于 0.6，与远景无缝衔接。
        //
        // ⚠️ 旅程跟随模式要跳过这套自适应：
        //    旅程里用户靠滚轮控制「视距」，语义是"离多远看"，
        //    而这里的 k=24/dist 会在视距缩小时把模型反向放大
        //    （dist=1.6 时 k=3.2，模型撑满画面，正好是用户抱怨的
        //    "探测器占满视野"）。旅程模式下改为固定基准尺度，
        //    让"拉远 = 视野变大"这件事成立。
        if (this.tourOverride && this.tourOverride.id === s.data.id) {
          // 旅程模式：模型尺度固定（不随视距反向放大），
          // 但仍保证至少 6px 可见
          let k = Math.max(0.6, Math.min(1.6, 12 / Math.max(1e-6, dist)));
          //
          // ⚠️⚠️ 必须按**屏幕像素**给模型封顶（2026-12-01 实测修复）。
          //
          //   旧逻辑只看「相机距离」，而旅程的默认视距是 21.6 单位，
          //   探测器模型最大部件半径 1.2 → 有效半径 0.72 世界单位，
          //   在 21.6 单位处是 64px —— 看着还行。
          //   但实际截图里那团白色占了 **235px**（实测白色像素 bbox
          //   y 333~568），把整颗木星都遮住了！
          //
          //   原因：模型里有大尺寸的浅色部件（#dfe3e8 / #c9d0d8，
          //   radius 1.13~1.2）在 3.6 倍强光 + ACES 下**过曝成纯白**，
          //   视觉上糊成一个白球，用户看到的正是「临时画的黄色简略图」。
          //
          //   ⇒ 尺寸按屏幕像素封顶：让模型直径不超过视高的 9%
          //     （900px 视口 → 81px），保证「能看清探测器形状」
          //     且「不遮挡它正在飞掠的行星」。
          const perPx = perPixelAt(dist);
          const span = s.modelSpan || 3.53;
          // 目标：探测器在屏幕上占视高约 5%（900px → 46px 直径）。
          //
          // ⚠️ 为什么不能再大（实测数据）：
          //   · 旧值（无上限）→ 白球 235px，把正在飞掠的木星整个盖住
          //   · 81px → 仍有 110px（模型的 LatheGeometry 天线盘是
          //     半径 1.13 的凹面碟，正对镜头时投影面积远超几何半径），
          //     视觉上仍是一个"白球"，看不出是探测器
          //   ⇒ 46px：既能看出有形状（多面体轮廓），又不遮挡天体。
          //     想细看结构的用户可以自己滚轮拉近。
          const maxPx = 46;
          let kByPx = (maxPx * perPx) / Math.max(1e-6, span);
          // ── 再受「邻近天体」约束 ──────────────────────────────
          //
          // ⚠️ 46px 是"深空巡航"的目标尺寸。但当探测器贴着某颗天体时，
          //    这个尺寸可能比天体本身还大 —— 实测嫦娥五号月球采样：
          //    月球在屏幕上只有 40px，探测器 46px，看着像"探测器比月球大"，
          //    正是用户反复抱怨的"比例离谱"。
          //
          //    ⇒ 若 30 个世界单位内存在天体，探测器直径不超过它的 35%。
          let nearBodyPx = Infinity;
          for (const [, bb] of this.bodies) {
            if (!bb.group) continue;
            const bd = s.group.position.distanceTo(bb.group.position);
            const bR = bb.rVisual || bb.r || 0;
            if (!(bR > 0) || bd > bR * 12 + 6) continue;
            const px = (bR * 2) / Math.max(1e-9, perPixelAt(bd));
            if (px < nearBodyPx) nearBodyPx = px;
          }
          if (Number.isFinite(nearBodyPx)) {
            kByPx = Math.min(kByPx, (nearBodyPx * 0.18 * perPx) / Math.max(1e-6, span));
          }
          if (k > kByPx) k = Math.max(0.02, kByPx);
          s.group.scale.setScalar(k);
          // ⚠️ 收起点亮/光晕的判据必须是「探测器在**屏幕上**有多大」，
          //    而不是「相机离它多少世界单位」。
          //
          //    旧判据 `dist < 6`：卡西尼飞掠木星时相机距离约 34 单位，
          //    于是 dot+halo 一直显示 —— 两个 Sprite 叠加出
          //    一团 6~7 单位的白光，正好糊在探测器模型上，
          //    画面里看起来像「一个发光的黄色简略图」（用户反馈的原话）。
          //
          //    正确判据：算出探测器本体在屏幕上的直径（px），
          //    超过 ~34px 就收起光晕（模型已经够清楚，不需要额外标记）。
          const modelPx = span * k / Math.max(1e-6, perPx);
          const near = modelPx > 34;
          if (s.dot) s.dot.visible = !near;
          if (s.halo) s.halo.visible = !near;
          continue;
        }

        // ── 锚定在宿主天体上的探测器：模型尺寸必须由**宿主**决定 ──────
        //
        // ⚠️ 这是「探测器与星球比例离谱」的根因（2026-12-01 修）。
        //
        //    旧逻辑统一用 k = 24/dist，只看相机到探测器的距离，完全不管
        //    脚下那颗球有多大。于是：
        //      · 拉近看月球（视觉半径 ≈16 单位，直径 32），相机距离十几单位
        //        → k 顶到上限 3.2 → 模型变成 6 单位高 ≈ 月球直径的 19%
        //      · 拉近看地球同理，一个「半个省大」的探测器趴在球面上
        //    真实情况是：探测器相对行星小到不可见（阿波罗登月舱 9 米 vs
        //    月球直径 3474 公里 ≈ 1 : 386000）。所以不可能「真实」，
        //    但要按同一个夸张比例渲染，才能让「它贴在球面上」这件事成立。
        //
        //    做法：模型高度锁定为宿主**视觉半径**的固定百分比，
        //    于是「探测器 / 星球」的比例恒为常数，缩放到哪一档都一样。
        const hostIdSc = (s.data.anchor && s.data.anchor.host) || (s.data.landedAt && s.data.landedAt.host);
        const hostBody = (hostIdSc ? this.bodies.get(hostIdSc) : null)
          || (s.data.returnedTo === 'earth' ? this.bodies.get('earth') : null);
        if (hostBody) {
          const R = (hostBody.rVisual || hostBody.r) || 1;
          if (s.hasModel) {
            // 模型基准尺寸并不统一（实测最大边长 1.4 ~ 4.2 世界单位），
            // 所以先除以各自的 modelSpan 归一化，再乘目标尺寸，
            // 否则「同一个比例」对不同探测器会差 3 倍。
            const norm = 3.0 / (s.modelSpan || 3.0);
            // 目标尺寸 = 宿主视觉半径的 6%：
            //   月球 R≈10.6 → 模型最大边约 0.64 单位（球直径 21 的 3%）
            // 站近能看清是个人造物（仍有十几个像素），但绝不会「占掉半个球面」。
            const k = (R * 0.060) / 3.0 * norm;
            s.group.scale.setScalar(k);
          } else {
            // 没有真实模型的探测器（阿波罗11、好奇号、天问一号、嫦娥四号…）
            // 用的是「八面体(半径1) + 两道装饰环(外径 2.06)」的标记体，
            // 天然尺寸约 4.1 世界单位 —— 套上旧的 k=24/dist 会放大到 10 倍，
            // 变成「比整个月球还大 1.5 倍」的巨型标记（实测 149% 球直径）。
            // 这里同样按宿主半径归一化，并略大于真实模型（标记要更醒目一点）。
            //   markerSpan ≈ 4.12（八面体 + 环）。
            //   目标 = 宿主半径的 8.5% → 模型最大边 ≈ R*0.34，
            //   火星 R≈9.7 → 约 0.82 单位，球直径的 4.2% —— 小但看得见。
            const k = (R * 0.085) / 4.12;
            s.group.scale.setScalar(k);
          }
          // 贴球面时始终收起中心亮点/光晕 —— 它们是为远景可辨设计的，
          // 近景会变成一团糊在星球上的白光。
          if (s.dot) s.dot.visible = false;
          if (s.halo) s.halo.visible = false;
          // ⭐ 远景下锚定探测器的模型只有几个像素（全景下 0.5px 级），
          //   但此前 dot 被强制收起 → LOD 判定 body.visible=true → 全景下
          //   15 台着陆/环绕探测器（含 20 万面的火星车等）照画不误，
          //   每帧多出 700+ draw call、86 万三角。按屏幕像素判定：
          //   模型最大边 < 10px 时隐藏 body（用户看不见，也不影响聚焦）。
          if (s.hasModel && s.body) {
            const modelPxH = (s.modelSpan || 3.0) * s.group.scale.x / Math.max(1e-9, perPixelAt(dist));
            if (modelPxH < 10) s._hideBody = true;
          }
          continue;
        }

        if (s.hasModel && dist < 40) {
          const k = THREE.MathUtils.clamp(24 / Math.max(1e-6, dist), 0.6, 3.2);
          s.group.scale.setScalar(k);
          // 贴近时收起中心亮点和光晕，否则一团白光会盖住模型细节。
          // ⚠️ 判据用「模型在屏幕上的像素直径」，不用世界距离 ——
          //    不同探测器 modelSpan 差 3 倍，固定距离阈值不可靠。
          const perPx2 = perPixelAt(dist);
          const modelPx2 = (s.modelSpan || 4.1) * k / Math.max(1e-6, perPx2);
          const near = modelPx2 > 34;
          if (s.dot) s.dot.visible = !near;
          if (s.halo) s.halo.visible = !near;
          continue;
        }
        if (s.dot) s.dot.visible = true;
        if (s.halo) s.halo.visible = true;

        const perPx = perPixelAt(dist);
        // 本体（十字标 + 亮点）：至少 ~7px 直径
        const minWorld = perPx * 7 * 0.5;
        const target = Math.max(0.6, minWorld);
        s.group.scale.setScalar(target / 1.0);
        // 光晕：恒定屏幕像素（远景 14px，近景可放大到 26px），与本体解耦。
        // halo 是 group 的子节点，会被 group.scale 再乘一次，故要除回来。
        if (s.halo) {
          const haloPx = Math.min(26, Math.max(14, (target * 2) / perPx * 1.6));
          const haloWorld = haloPx * perPx;
          const k = haloWorld / Math.max(1e-6, target);
          s.halo.scale.set(k, k, 1);
        }
      }

      // ⭐⭐ 探测器远景网格 LOD（2026-12-23 切换卡顿优化）：
      //    全景下探测器只有几个像素，屏幕标记已由 dot + halo 两个 Sprite 清晰承担；
      //    但此前即便缩成 3 个像素，仍把探测器内部几百个圆柱/方盒/螺栓网格
      //    （高精度 GLB 模型甚至有几百个子 Mesh）逐个提交 draw call 画一遍 ——
      //    全景/飞行切换时每帧平白多出上千次 draw call 和上百万个像素级三角形，
      //    核显在切换镜头时直接掉帧卡顿。
      //    规则：非聚焦 且 当前已处于「dot 标记可见」状态时，隐藏精细模型 body；
      //    一旦 modelPx 变大（dot 收起）或用户聚焦它，立刻恢复 body.visible = true。
      //    判据直接复用上面已经算好的 dot.visible，保证模型绝不会和标记一起消失。
      for (const s of this.spacecrafts) {
        if (!s.hasModel || !s.body) continue;
        const focused = this.focusId && this.focusId === s.data.id;
        s.body.visible = focused || (!s._hideBody && !(s.dot && s.dot.visible));
      }
    }
  }

  /**
 * 标签避让：把标签投影到屏幕空间，重叠的向上错开。
 * 三个.js 的 Sprite 使用 sizeAttenuation=false，位置仍在世界空间，
 * 所以这里在屏幕空间做一次简单的垂直排布，避免文字糊成一团。
 */
  _avoidLabelOverlap(entries) {
    const cam = this.camera;
    const W = this.renderer.domElement.clientWidth || 1;
    const H = this.renderer.domElement.clientHeight || 1;
    const ndc = new THREE.Vector3();

    // ═══════════════════════════════════════════════════════════════════
    // 标签避让：屏幕空间布局
    //
    // 背景：真实太阳系的行星在投影上极度聚集。全景视角下水星/金星/地球
    // 的屏幕间距只有 20~50px，而一个 2 字标签就有 37px 宽 + 描边。
    // **物理上不可能**把它们塞进那个小圈里还互不重叠。
    //
    // 解法（三步）：
    //   1) 分簇：真正互相重叠的标签归为一簇（连通分量）
    //   2) 簇内绝对定位：簇成员排成一条水平弧，槽位间距 = 标签宽 + 余量
    //   3) 簇外推挤：解决簇内 vs 簇外的偶发冲突
    //
    // ⚠️ 行星标签永不隐藏 —— 用户要求"立体展示这些天体的位置"，
    //    少一个名字就等于少一个天体。位置信息由引线承载。
    // ═══════════════════════════════════════════════════════════════════

    // ── 0. 计算每个标签的屏幕位置与像素尺寸 ──
    const items = [];
    for (const e of entries) {
      ndc.copy(e.sprite.position).project(cam);
      if (ndc.z > 1 || ndc.z < -1) { this._hideLabel(e); continue; }
      const sx = (ndc.x + 1) * 0.5 * W;
      const sy = (1 - ndc.y) * 0.5 * H;

      // ── 天体本体在画面外 → 隐藏它的标签 ──
      //
      // ⚠️ 这是必须做的一步，否则会出��：
      //   木卫四(callisto) 在木星聚焦时位于视锥边缘（本体屏幕坐标
      //   (-2975, 6003)，完全在画面外），但它的**标签**仍在场景里。
      //   避让算法会把这个"离群"的标签当成簇成员，试图把它拉到簇槽位 ——
      //   于是产生 3675 像素的位移（= 345 世界单位！），
      //   标签被甩到比本体更远的地方，还拖一条几百单位长的引线。
      //
      //   标签存在的意义是标注一个可见的天体。
      //   天体本体不在画面里时，标签就是纯噪音，直接隐藏。
      const anchor = e.sprite.userData.anchorPos;
      if (anchor) {
        ndc.copy(anchor).project(cam);
        const bSx = (ndc.x + 1) * 0.5 * W;
        const bSy = (1 - ndc.y) * 0.5 * H;
        // 本体也必须在画面内（留一点余量，边缘天体也归为不可见）
        const OFFSCREEN_PAD = 40;
        if (bSx < -OFFSCREEN_PAD || bSx > W + OFFSCREEN_PAD ||
            bSy < -OFFSCREEN_PAD || bSy > H + OFFSCREEN_PAD) {
          this._hideLabel(e);
          continue;
        }
      }

      // ── 屏幕像素尺寸：scale.y 与 pxPerUnit 是「除」的关系 ──
      //
      // _labelScaleFor(px, ...) 反解出"要占 px 像素高所需的 scale.y"，
      // 即 scale.y = px × pxPerUnit（pxPerUnit = 4×tan(fov/2)/H）。
      // 反过来：**屏幕像素高 = scale.y / pxPerUnit**。
      //
      // ⚠️ 早期版本写成 `scale.y * pxPerUnit`，量级差了几万倍
      //    （0.0477 × 0.00207 ≈ 0.00005），
      //    导致所有标签的半宽半高都算成 ~0 → 永远判定"不重叠" →
      //    永远不分簇 → 扇形排布与避让全部形同虚设。
      const dist = cam.position.distanceTo(e.sprite.position);
      const pxPerUnit = this._labelScaleFor(1, dist, 1, 1).y;
      const pxHeight = e.sprite.scale.y / pxPerUnit;      // 屏幕像素高
      const hh = pxHeight * 0.5;                          // 半高（像素）
      const baseScale = e.sprite.userData.baseScale || 1;
      const hw = pxHeight * baseScale * 0.5;               // 半宽（像素）
      items.push({
        e, sx, sy, hh, hw, dx: 0, dy: 0,
        inCluster: false, fixed: false, cx: 0, cy: 0,
      });
    }

    const vis = items.filter((it) => it.e.sprite.visible);
    if (vis.length < 2) { this._applyLabelOffsets(items, cam); return; }

    // ── 1. 分簇（连通分量） ──
    //
    // 判据：两个标签的矩形「接近到会互相压字」的程度。
    // ⚠️ 用连通分量而不是固定半径分桶：
    //    固定半径会把本来离得很远的"火星""土星"也算进内行星簇，
    //    结果土星标签被拉到地球旁边，位置信息全乱。
    //
    // ⚠️ 判定阈值要算上**描边余量**：文字贴图有 shadowBlur 10 的描边，
    //    视觉宽度比贴图宽 10~14px。不留余量的话，
    //    屏幕上只差 25px 的两个标签（高度 23px）会被判为"不重叠"，
    //    结果就是"金星""地球"贴在一起。
    const PAD_X = 14;   // 水平描边余量（像素）
    const PAD_Y = 6;    // 垂直描边余量（像素）

    const parent = new Map();
    const find = (x) => {
      while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); }
      return x;
    };
    const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
    vis.forEach((it) => parent.set(it, it));
    for (let i = 0; i < vis.length; i++) {
      for (let j = i + 1; j < vis.length; j++) {
        const a = vis[i], b = vis[j];
        const needX = a.hw + b.hw + PAD_X;
        const needY = a.hh + b.hh + PAD_Y;
        if (needX - Math.abs(a.sx - b.sx) > 0 && needY - Math.abs(a.sy - b.sy) > 0) union(a, b);
      }
    }
    const groupMap = new Map();
    for (const it of vis) {
      const root = find(it);
      if (!groupMap.has(root)) groupMap.set(root, []);
      groupMap.get(root).push(it);
    }
    const clusters = [...groupMap.values()];

    // ── 2. 簇内定位：X 方向贪心排开，Y 方向保持靠近各自本体 ──
    //
    // ⚠️ 为什么不用「绝对弧槽位」（把整簇排到簇心附近的一条弧上）：
    //   那样只对"本体高度聚集"的情况正确 —— 比如内太阳系里
    //   水星/金星/地球的投影只差 20~50px，必须重排。
    //   但对"本体分散、只是标签偶然压字"的情况就是灾难：
    //   木星聚焦时木卫二(europa) 本体在 x=1400，木卫一(io)在 x=917，
    //   两者标签恰好压到一起 → union-find 判为同簇 →
    //   绝对弧把 europa 拉到 x≈1000，一条 400px 的引线横穿画面。
    //
    // 正确做法：**横向贪心排开，纵向不动**。
    //   规则：每个标签的 X 至少要能让开左边那个标签，但**不小于自己本体的 X**。
    //   于是：本体挤在一起 → 被迫排开（内行星 ✓）；
    //         本体本来就分得开 → 保持原位（木卫系统 ✓）。
    for (const c of clusters) {
      if (c.length < 2) continue;
      let cx = 0, cy = 0;
      for (const m of c) { cx += m.sx; cy += m.sy; }
      cx /= c.length; cy /= c.length;

      // 弧的朝向：从画面中心指向簇心（径向向外）。
      // 内行星簇的簇心几乎就在画面中心 → 改为"向上"。
      let radial = new THREE.Vector2(cx - W / 2, cy - H / 2);
      if (radial.lengthSq() < 400) radial.set(0, -1);
      radial.normalize();

      const n = c.length;
      // 标签贴图宽 37px，但描边（shadowBlur 10）让视觉宽约 50px，
      // 间距给到 60+ 才会读起来是"分开"而不是"贴在一起"。
      const labelW = Math.max(...c.map((m) => m.hw)) * 2;
      const gap = Math.max(labelW + 24, 62);
      const MARGIN = 16;                       // 屏幕左右安全边距

      // ── X 贪心：按本体 X 升序，从左往右排 ──
      // ⚠️ 排序键必须是**本体**的 X，不是标签的 sx。
      //    标签初始位置 = 本体位置 + 上方抬升，X 相同，
      //    但用 sx 排序在数值上也一致；用本体 X 更明确表达意图。
      const sorted = c.slice().sort((a, b) => a.sx - b.sx);

      // 记录每个标签最终占用的 X 区间，供后续成员避让
      let prevRight = -Infinity;
      let prevItem = null;

      sorted.forEach((it) => {
        // 本体自身的中心 X（标签不该跑到自己本体左边太远）
        const ownX = it.sx;
        // 最小允许 X：让开左邻 + 自身半宽
        let targetX = ownX;
        if (prevItem) {
          const need = prevRight + gap + it.hw;
          if (targetX < need) targetX = need;
        }
        // 右边界钳制
        const limL = MARGIN + it.hw;
        const limR = W - MARGIN - it.hw;
        if (limR > limL) targetX = Math.min(Math.max(targetX, limL), limR);

        // Y：基本保持各自的高度，只做「径向外推」让引线可见。
        // 垂直方向不需要重排 —— 本体 Y 不同则标签 Y 自然不同；
        // 本体 Y 相同（内行星）时靠 X 排开已经够用。
        const out = 30;                                 // 径向外推（让引线可见）
        let targetY = it.sy + radial.y * out;

        const limT = MARGIN + it.hh;
        const limB = H - MARGIN - it.hh;
        if (limB > limT) targetY = Math.min(Math.max(targetY, limT), limB);

        it.dx = targetX - it.sx;          // 增量：水平（右为正）
        it.dy = targetY - it.sy;          // 增量：垂直（下为正）
        it.inCluster = true;
        it.fixed = true;          // 簇内成员不再参与推挤
        it.cx = cx; it.cy = cy;

        prevRight = targetX + it.hw;
        prevItem = it;
      });
    }

    // ── 3. 簇外标签之间的推挤 ──
    const MIN_SEP_X = 10, MIN_SEP_Y = 5, ITER = 40, RADIAL_PUSH = 0.4;
    const loose = vis.filter((it) => !it.fixed);
    for (let iter = 0; iter < ITER; iter++) {
      let moved = 0;
      for (let i = 0; i < loose.length; i++) {
        const a = loose[i];
        for (let j = i + 1; j < loose.length; j++) {
          const b = loose[j];
          const ax = a.sx + a.dx, ay = a.sy + a.dy;
          const bx = b.sx + b.dx, by = b.sy + b.dy;
          const needX = a.hw + b.hw + MIN_SEP_X;
          const needY = a.hh + b.hh + MIN_SEP_Y;
          const ovX = needX - Math.abs(ax - bx);
          const ovY = needY - Math.abs(ay - by);
          if (ovX <= 0 || ovY <= 0) continue;
          let ux = 0, uy = 0;
          if (ovX / needX < ovY / needY) ux = ax <= bx ? 1 : -1;
          else uy = ay <= by ? 1 : -1;
          const midX = (ax + bx) * 0.5, midY = (ay + by) * 0.5;
          const rx = midX - W / 2, ry = midY - H / 2;
          const rl = Math.hypot(rx, ry) || 1;
          ux += (rx / rl) * RADIAL_PUSH;
          uy += (ry / rl) * RADIAL_PUSH;
          const ul = Math.hypot(ux, uy) || 1;
          ux /= ul; uy /= ul;
          const push = Math.min(ovX, ovY) * 0.5 + 0.6;
          a.dx += ux * push; a.dy += uy * push;
          b.dx -= ux * push; b.dy -= uy * push;
          moved++;
        }
      }
      if (moved === 0) break;
    }

    // ── 4. 簇内 vs 簇外的最终避让（簇内固定，推簇外） ──
    for (const c of clusters) {
      if (c.length < 2) continue;
      for (const it of c) {
        for (const other of loose) {
          const ax = it.sx + it.dx, ay = it.sy + it.dy;
          const bx = other.sx + other.dx, by = other.sy + other.dy;
          const needX = it.hw + other.hw + MIN_SEP_X;
          const needY = it.hh + other.hh + MIN_SEP_Y;
          const ovX = needX - Math.abs(ax - bx);
          const ovY = needY - Math.abs(ay - by);
          if (ovX <= 0 || ovY <= 0) continue;
          const rx = bx - it.cx, ry = by - it.cy;
          const rl = Math.hypot(rx, ry) || 1;
          const push = Math.min(ovX, ovY) + 2;
          other.dx += (rx / rl) * push;
          other.dy += (ry / rl) * push;
        }
      }
    }

    this._applyLabelOffsets(items, cam);
  }

  /**
   * 把屏幕像素位移写回世界坐标，并同步引线。
   *
   * 约定：it.dx = 屏幕水平偏移（右为正）
   *       it.dy = 屏幕垂直偏移（**下为正**，与 sy 同向）
   * 相机 up 指向屏幕上方，所以垂直偏移用 -up。
   */
  _applyLabelOffsets(items, cam) {
    const W = this.renderer.domElement.clientWidth || 1;
    const H = this.renderer.domElement.clientHeight || 1;
    const MARGIN = 12;
    const ndc = new THREE.Vector3();

    for (const it of items) {
      if (!it.e.sprite.visible) continue;
      const dist = cam.position.distanceTo(it.e.sprite.position);
      const worldPerPixel = this._worldPerPixel(dist);
      const up = this._cameraUp();
      const right = this._cameraRight();
      it.e.sprite.position.addScaledVector(up, -it.dy * worldPerPixel);
      it.e.sprite.position.addScaledVector(right, it.dx * worldPerPixel);

      // ⚠️ 最终边界钳制。
      //   簇内定位时已经做过一次，但簇外推挤（阶段 3/4）仍可能把标签
      //   推到画面外 —— 木卫四就是这样消失的。
      //   这里按**最终屏幕坐标**再钳一次并反算增量。
      ndc.copy(it.e.sprite.position).project(cam);
      const sx = (ndc.x + 1) * 0.5 * W;
      const sy = (1 - ndc.y) * 0.5 * H;
      const limL = MARGIN + it.hw, limR = W - MARGIN - it.hw;
      const limT = MARGIN + it.hh, limB = H - MARGIN - it.hh;
      let fixDx = 0, fixDy = 0;
      if (limR > limL) {
        if (sx < limL) fixDx = limL - sx;
        else if (sx > limR) fixDx = limR - sx;
      }
      if (limB > limT) {
        if (sy < limT) fixDy = limT - sy;
        else if (sy > limB) fixDy = limB - sy;
      }
      if (fixDx || fixDy) {
        it.e.sprite.position.addScaledVector(up, -fixDy * worldPerPixel);
        it.e.sprite.position.addScaledVector(right, fixDx * worldPerPixel);
      }

      // 引线终点跟随标签的新位置
      const anchor = it.e.sprite.userData.anchorPos;
      if (anchor) this._updateLeader(it.e.sprite, anchor);
      else if (it.e.sprite.userData.leader) {
        // 探测器标签没有引线（无天体锚点）—— 确保引线与圆点不残留
        it.e.sprite.userData.leader.visible = false;
        if (it.e.sprite.userData.leader.userData.dot) {
          it.e.sprite.userData.leader.userData.dot.visible = false;
        }
      }
    }
  }

  /** 隐藏一个标签（连同它的引线与端点圆点） */
  _hideLabel(entry) {
    if (!entry) return;
    entry.sprite.visible = false;
    const L = entry.sprite.userData.leader;
    if (L) {
      L.visible = false;
      if (L.userData.dot) L.userData.dot.visible = false;
    }
  }

  /**
   * 判断一个天体/探测器是否被**别的天体整体挡住**。
   *
   * 用户反馈（2026-12-09）："被整体挡住的天体或探测器就不要再显示名称了，
   * 否则容易误解" —— 标签 Sprite 是 depthTest:false（必须这样，否则会被
   * 自己的球体切掉），于是太阳背后的水星照样把名字画在太阳脸上。
   *
   * 做法：球-球解析遮挡，不做 mesh raycast。
   *   把相机 → 目标中心看成一条射线，任何球心到射线垂距 < 半径的天体
   *   都可能在射线方向上挡一下；再用**视角半径**判定是否"整体"挡住：
   *     α = asin(R_遮挡物 / 相机到遮挡物距离)   遮挡物的视角半径
   *     δ = atan2(垂距, 沿射线距离)             两者中心的角距离
   *     β = asin(R_目标 / 相机到目标距离)        目标自身的视角半径
   *     δ + β <= α  ⇒ 目标整个圆面都落在遮挡物轮廓内 ⇒ 完全看不见
   *
   * 为什么不用 Raycaster：30 个标签 × 33 个天体，每帧近千次 mesh 求交，
   * 而天体本身就是球，解析解更准（不会漏掉被低模棱角切掉的边缘）也更快。
   *
   * @param {THREE.Vector3} pos    目标位置（世界坐标）
   * @param {number} radius        目标半径（世界单位）
   * @returns {boolean} true = 被整体挡住，不该显示名字
   */
  _isOccluded(pos, radius) {
    const cam = this.camera.position;
    const vx = pos.x - cam.x, vy = pos.y - cam.y, vz = pos.z - cam.z;
    const dist = Math.sqrt(vx * vx + vy * vy + vz * vz);
    if (dist < 1e-9) return false;
    const inv = 1 / dist;
    const dx = vx * inv, dy = vy * inv, dz = vz * inv;
    const beta = Math.asin(Math.min(1, Math.max(0, radius) / dist));

    for (const [, b] of this.bodies) {
      const g = b.group;
      if (!g || g.visible === false) continue;
      const R = b.rVisual || b.r;
      if (!(R > 0)) continue;
      const px = g.position.x, py = g.position.y, pz = g.position.z;
      // 目标自己（同一位置）跳过
      const sx = px - pos.x, sy = py - pos.y, sz = pz - pos.z;
      if (sx * sx + sy * sy + sz * sz < 1e-10) continue;
      // 遮挡物必须落在「相机 → 目标」之间
      const ox = px - cam.x, oy = py - cam.y, oz = pz - cam.z;
      const t = ox * dx + oy * dy + oz * dz;
      if (t <= 0 || t >= dist) continue;
      const perp2 = ox * ox + oy * oy + oz * oz - t * t;
      if (perp2 >= R * R) continue;                 // 射线没打中这个球
      const ocDist = Math.sqrt(t * t + Math.max(0, perp2));
      const alpha = Math.asin(Math.min(1, R / ocDist));
      const delta = Math.atan2(Math.sqrt(Math.max(0, perp2)), t);
      if (delta + beta <= alpha) return true;       // 整体被挡住
    }
    return false;
  }

  /**
   * 更新标签的「天体端标记点」。
   *
   * ⭐ 2026-12-09：白色条纹引线已按用户要求删除，这里只剩圆环定位。
   *   位置仍然取「天体表面沿"天体→标签"方向推出一点」，
   *   这样圆环贴在球体朝标签的那一侧，读起来就是"这个球"。
   *
   * ⚠️ 判断"标签是否被甩离天体"必须用**屏幕距离**，不能用世界距离：
   * 世界距离受深度影响（同样的世界位移，近处的天体屏幕上差得少），
   * 会导致近景不画、远景乱画。
   *
   * @param {THREE.Sprite} spr 标签精灵
   * @param {THREE.Vector3} anchor 天体真实世界坐标
   */
  _updateLeader(spr, anchor) {
    const dot = spr.userData.leader;
    if (!dot || !anchor) return;

    const cam = this.camera;
    const W = this.renderer.domElement.clientWidth || 1;
    const H = this.renderer.domElement.clientHeight || 1;
    const ndcA = anchor.clone().project(cam);
    const ndcB = spr.position.clone().project(cam);

    // 天体本体不在画面里就不标记（聚焦土星时土卫五的 ndcA 会远在相机背后）
    const ANCHOR_PAD = 1.06;
    if (ndcA.z < -1 || ndcA.z > 1 ||
        ndcA.x < -ANCHOR_PAD || ndcA.x > ANCHOR_PAD ||
        ndcA.y < -ANCHOR_PAD || ndcA.y > ANCHOR_PAD) {
      dot.visible = false;
      return;
    }

    const gapPx = Math.hypot(
      (ndcA.x - ndcB.x) * 0.5 * W,
      (ndcA.y - ndcB.y) * 0.5 * H,
    );
    // 标签几乎贴在天体上时不需要额外标记（会和文字叠在一起）
    if (gapPx < 16) {
      dot.visible = false;
      return;
    }

    const dist = cam.position.distanceTo(spr.position);
    const up = this._cameraUp();
    const end = spr.position.clone();
    end.addScaledVector(up, -this._pixelsToWorld((spr.userData.labelPx || 20) * 0.5, dist));

    // 天体 → 标签的方向（世界坐标）
    const dir = end.clone().sub(anchor);
    const len = dir.length() || 1;
    dir.divideScalar(len);

    // 起点贴在天体表面外一点。推进量按线长比例钳制：
    // 卫星场景下 rWorld 可能接近标签距离，硬推会把圆环顶到文字上。
    const body = this.bodies.get(spr.userData.target);
    const rWorld = body ? (body.rVisual || body.r) : 0;
    const push = Math.min(rWorld * 1.15 + len * 0.02, len * 0.45);
    const start = anchor.clone().addScaledVector(dir, push);

    dot.visible = true;
    dot.position.copy(start);
    const sc = this._labelScaleFor(10, dist, 1, 1);
    dot.scale.set(sc.x, sc.y, 1);
  }

  /* ─────────────── 工具 ─────────────── */
  setMode(mode) {
    const prev = this.mode;
    this.mode = mode;
    if (prev === mode) return;
    this._updateAsteroidBelt();

    // ⭐ 尺度模式变了 → 通知外部（侧栏的"真实直径对比条"要立刻换口径）。
    //   不能只靠渲染循环里按帧号轮询：无头 SwiftShader 下只有 ~1fps，
    //   按帧轮询会慢好几秒才更新，看起来像"点了没反应"。
    if (typeof this.onModeChange === 'function') {
      try { this.onModeChange(mode); } catch (e) { /* 回调失败不应影响切换 */ }
    }

    // 重建所有天体尺寸
    const rSun = scaleRadius(SUN.radius, mode);
    this.sunMesh.geometry.dispose();
    this.sunMesh.geometry = new THREE.SphereGeometry(rSun, 96, 96);
    this.sunRadiusUnits = rSun;
    // 代码版太阳跟随新旧尺度模式（几何体是单位半径，缩放到 rSun）
    if (this.sunCode) this.sunCode.setRadius(rSun);

    // ⚠️⚠️ 太阳的 b.r 必须同步更新（2026-12-01 修 —— 这是「真实比例下太阳很小、
    //      各天体比例不真实」的根因之一）。
    //
    //      旧代码只改了 this.sunRadiusUnits 和 mesh.geometry，
    //      **从没更新 bodies.get('sun').r**，于是太阳的 b.r 永远停在
    //      observed 模式的初始值 21.54（= scaleRadius(695700,'observed')）。
    //      而 applyScreenSizeCompensation 在 true 模式下用 b.r 做缩放基准
    //      → 太阳被放大 46 倍（21.54 / 0.465），把内太阳系全包在里面。
    //      实测：太阳 r=21.54，水星轨道仅 0.39AU×100=39 单位，
    //      太阳直径 43 单位 ≈ 水星轨道半径 —— 视觉上「太阳很小、
    //      但行星更小」的错乱正源于此。
    const sunBody = this.bodies.get('sun');
    if (sunBody) sunBody.r = rSun;

    for (const p of PLANETS) {
      const b = this.bodies.get(p.id);
      const r = scaleRadius(p.radius, mode);
      b.r = r;
      // FBX 转来的行星几何体是单位球（尺寸由 mesh.scale 表达），
      // 不能按新半径重建 —— 重建会丢掉原始网格和扁率。
      if (b.unitGeo) continue;
      b.mesh.geometry.dispose();
      b.mesh.geometry = new THREE.SphereGeometry(r, 64, 64);
    }
    for (const m of MOONS) {
      const b = this.bodies.get(m.id);
      const r = scaleRadius(m.radius, mode);
      b.r = r;
      // 月球已换成高精度单位球 GLB：几何体不能重建，尺寸由 mesh.scale 表达。
      if (b.unitGeo) continue;
      b.mesh.geometry.dispose();
      b.mesh.geometry = new THREE.SphereGeometry(r, 32, 32);
    }
    // ⚠️⚠️ 矮行星也必须重建（2026-12-09 修）——
    //   setMode 之前只处理 PLANETS 和 MOONS，漏了 DWARF_PLANETS。
    //   ⇒ 切到真实比例后，谷神星/冥王星仍保留观测模式的半径
    //     （1.0035 / 1.4819 单位），而真实值应是 0.0031 / 0.0079 ——
    //     **大了 300 倍**，成了内太阳系里两个巨大的假球。
    for (const dp of DWARF_PLANETS) {
      const b = this.bodies.get(dp.id);
      if (!b || !b.mesh) continue;
      const r = scaleRadius(dp.radius, mode);
      b.r = r;
      b.mesh.geometry.dispose();
      b.mesh.geometry = new THREE.SphereGeometry(r, 32, 32);
    }

    // ⚠️ 日冕辉光层必须按新半径重建几何体。
    //   glows 的 SphereGeometry 半径在 buildSun 时就写死了（= r * scale），
    //   setMode 只换 mesh.geometry，辉光层还是旧尺寸。
    //   真实比例下太阳半径只有 0.465 单位，而旧辉光半径是 22.83 ——
    //   辉光比太阳本体大 49 倍，一颗"假太阳"罩住整个内太阳系。
    //   日珥与太阳风按单位半径建模，只需更新基准半径。
    this.sunRadiusUnits = rSun;
    if (this.prominences) { /* 日珥按单位半径建模，动画里按视觉半径重算 */ }
    if (this.solarRays) this.solarRays.baseRadius = rSun;
    if (this.sunGlows && this.sunGlows.length) {
      const glowSpecs = [
        { scale: 1.06, opacity: 0.34, color: 0xffd27a },
        { scale: 1.14, opacity: 0.18, color: 0xff9a3c },
        { scale: 1.28, opacity: 0.09, color: 0xff6a1f },
      ];
      this.sunGlows.forEach((gm, i) => {
        const spec = glowSpecs[i];
        gm.geometry.dispose();
        gm.geometry = new THREE.SphereGeometry(rSun * spec.scale, 48, 48);
        gm.material.color.setHex(spec.color);
        gm.material.opacity = spec.opacity;
        gm.scale.setScalar(1);
      });
    }

    // ⚠️ 轨道线与探测器轨迹线必须重建几何。
    //   它们的顶点坐标在构建时就把 AU 换算成了场景单位，
    //   并且缓存在 b.orbitPts 里 —— 只改 this.mode 而不重建，
    //   切换模式后尺寸变了、轨道线却停在旧坐标，
    //   于是木星会掉到土星轨道外面去。
    for (const p of PLANETS) {
      const b = this.bodies.get(p.id);
      if (!b || !b.orbit) continue;
      b.orbitPts = this._orbitPoints(p);
      b.orbit.geometry.dispose();
      b.orbit.geometry = new THREE.BufferGeometry().setFromPoints(b.orbitPts);
    }

    // 矮行星轨道线同样要重建
    for (const dp of DWARF_PLANETS) {
      const b = this.bodies.get(dp.id);
      if (!b || !b.orbit) continue;
      b.orbit.geometry.dispose();
      b.orbit.geometry = new THREE.BufferGeometry().setFromPoints(this._orbitPoints(dp));
    }

    if (this.trailGroup) {
      for (const ch of this.trailGroup.children) ch.geometry.dispose();
      this.scene.remove(this.trailGroup);
      this.trailGroup = null;
    }
    this._buildSpacecraftTrails();
    if (this.trailGroup) this.trailGroup.visible = this.showSpacecraft && !this.focusId;

    // 轨迹线是 LineDashedMaterial，需要重算距离属性
    for (const ch of (this.trailGroup ? this.trailGroup.children : [])) {
      if (ch.computeLineDistances) ch.computeLineDistances();
    }

    // 正在查看的探测器航线也要按新尺度重建
    if (this.routeId) {
      const id = this.routeId;
      this.clearRoute();
      this.showRoute(id);
    }
  }

  setOrbits(v) {
    this.showOrbits = v;
    for (const l of this.orbitLines.values()) l.visible = v;
  }
  setMoons(v) {
    this.showMoons = v;
    for (const [, b] of this.bodies) if (b.isMoon) b.group.visible = v;
  }
  setSpacecraft(v) {
    this.showSpacecraft = v;
    if (this.scGroup) this.scGroup.visible = v;
    if (this.trailGroup) this.trailGroup.visible = v;
    for (const s of this.spacecraftLabels) s.visible = v && this.showLabels;
  }
  setLabels(v) {
    this.showLabels = v;
    for (const s of this.labelSprites) s.visible = v;
    for (const s of this.spacecraftLabels) s.visible = v && this.showSpacecraft;
  }
  setTimeScale(v) { this.timeScale = v; }

  /**
   * 打开/关闭地球夜面城市灯光。
   *
   * ⚠️ 不能只改 mesh.visible：
   *    applyScreenSizeCompensation 每帧会把所有 attachments 的
   *    `visible` 强制置回 true（那是为了跟上天体缩放，不是给外部开关用的）。
   *    所以真正有效的是把材质的 opacity 归零 —— transparent 材质
   *    opacity=0 时片元全部 discard，一个像素也不会画。
   *
   * 默认关闭：用户要求「默认地球都是白天的观测效果，地面不要有灯光」。
   *
   * @param {boolean} on
   */
  setEarthNightLights(on) {
    const layers = this.dynamics && this.dynamics.layers;
    if (!layers) return;
    for (const L of layers) {
      if (L.kind !== 'earthNight') continue;
      L.enabled = !!on;
      // ⚠️ 走 uniform，不走 material.opacity。
      //    makeNightLights 返回的是 ShaderMaterial，它的 fragmentShader
      //    自己算 alpha，`material.opacity` 根本不参与运算 ——
      //    设成 0 也不会有任何效果。
      const u = L.mat && L.mat.uniforms && L.mat.uniforms.uOpacity;
      if (u) u.value = on ? 1 : 0;
      if (L.mesh) {
        L.mesh.visible = !!on;
        L.mesh.userData.nightEnabled = !!on;
      }
    }
  }
  setBodyGain(v) { this.bodyGain = v; }

  focus(id) {
    const b = this.bodies.get(id);
    if (!b) return null;
    this.camera.userData.focus = b;
    return b;
  }
  clearFocus() { this.camera.userData.focus = null; }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }
}
