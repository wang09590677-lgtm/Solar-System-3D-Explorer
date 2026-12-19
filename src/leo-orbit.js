/**
 * 近地轨道（LEO）计算：基于真实 TLE 根数的简化轨道传播。
 *
 * 为什么不用完整 SGP4：
 *   SGP4 需要处理 J2 长期项、大气阻力、岁差章动等几十个系数，
 *   引入 200+ 行移植代码只为两座空间站并不划算。
 *   空间站轨道近似圆轨道（e < 0.001），用开普勒方程 + J2 升交点进动
 *   就足以在**任意时刻**给出误差 < 几十公里的位置 —— 远小于本项目
 *   「把空间站放大到地球直径 6%」的演示尺度。
 *
 * TLE 数据来源：CelesTrak GP（真实、带历元）
 *   ISS  (NORAD 25544)：2026-12-09，i=51.6298°, Ω=150.4438°
 *   CSS  (NORAD 48274)：2026-12-09，i=41.4712°, Ω=333.2564°
 *
 * 坐标系：返回地心惯性系（ECI）方向，Y 为地轴北极，X-Z 为赤道面。
 *   与 project 里月球轨道的写法一致（见 scene.js update()）。
 */

const DEG = Math.PI / 180;
export const EARTH_RADIUS_KM = 6371.0;

/** WGS84 地球引力常数 (km³/s²) */
const MU = 398600.4418;
/** J2 二阶带谐系数 */
const J2 = 1.08262668e-3;

/**
 * 空间站轨道根数（真实 TLE）。
 * @property {string} id
 * @property {number} incDeg 轨道倾角
 * @property {number} raanDeg 升交点赤经
 * @property {number} ecc 偏心率
 * @property {number} argpDeg 近地点幅角
 * @property {number} mDeg 历元平近点角
 * @property {number} revPerDay 每天圈数（TLE mean motion）
 * @property {Date} epoch TLE 历元
 */
export const STATION_ORBITS = {
  iss: {
    incDeg: 51.6298,
    raanDeg: 150.4438,
    ecc: 0.0007256,
    argpDeg: 113.1141,
    mDeg: 247.0613,
    revPerDay: 15.49811391,
    epoch: new Date(Date.UTC(2026, 11, 9, 21, 43, 21)), // 26343.90563013
  },
  tiangong: {
    incDeg: 41.4712,
    raanDeg: 333.2564,
    ecc: 0.0007180,
    argpDeg: 36.7385,
    mDeg: 323.3945,
    revPerDay: 15.60229226,
    epoch: new Date(Date.UTC(2026, 11, 10, 0, 59, 58)), // 26344.04163467
  },
};

/** 儒略日（UT1 近似，够用） */
function julianDay(date) {
  return date.getTime() / 86400000 + 2440587.5;
}

/**
 * 牛顿迭代解开普勒方程 M = E - e·sinE
 * @param {number} M 平近点角（弧度）
 * @param {number} e 偏心率
 * @returns {number} 偏近点角 E（弧度）
 */
function solveEccentricAnomaly(M, e) {
  // 规范化到 [-π, π] 收敛更快
  let m = M % (2 * Math.PI);
  if (m > Math.PI) m -= 2 * Math.PI;
  if (m < -Math.PI) m += 2 * Math.PI;
  let E = m + e * Math.sin(m);
  for (let k = 0; k < 8; k++) {
    const f = E - e * Math.sin(E) - m;
    const fp = 1 - e * Math.cos(E);
    const dE = f / fp;
    E -= dE;
    if (Math.abs(dE) < 1e-12) break;
  }
  return E;
}

/**
 * 在指定时刻传播轨道，返回**地心距离（km）** 与 **ECI 方向单位向量**。
 *
 * J2 项只取长期进动（对两座 LEO 站，升交点 ~−5°/天、近地点 ~+3°/天），
 * 短期周期项幅度 < 2km，本项目视觉尺度下不可见，省略。
 *
 * @param {object} orb STATION_ORBITS 中的条目
 * @param {Date} date 仿真时刻
 * @returns {{radiusKm:number, x:number, y:number, z:number, incDeg:number, raanDeg:number, hKm:number, periodMin:number}}
 */
export function propagateStation(orb, date) {
  const n0 = orb.revPerDay * 2 * Math.PI / 86400; // rad/s（平运动）
  const a = Math.cbrt(MU / (n0 * n0));            // 半长轴 km
  const e = orb.ecc;
  const inc = orb.incDeg * DEG;
  const p = a * (1 - e * e);
  const Re = EARTH_RADIUS_KM;

  // 历元 -> 当前的秒数
  const dt = (date.getTime() - orb.epoch.getTime()) / 1000;

  // J2 长期进动速率（rad/s）
  const factor = 1.5 * J2 * n0 * (Re / p) * (Re / p);
  const raanRate = -factor * Math.cos(inc);
  const argpRate = 0.75 * J2 * n0 * (Re / p) * (Re / p) * (5 * Math.cos(inc) * Math.cos(inc) - 1);

  // 平近点角随平均运动推进（J2 对 M 的长期修正远小于 1°，省略）
  const M = orb.mDeg * DEG + n0 * dt;
  const raan = orb.raanDeg * DEG + raanRate * dt;
  const argp = orb.argpDeg * DEG + argpRate * dt;

  const E = solveEccentricAnomaly(M, e);
  const r = a * (1 - e * Math.cos(E));
  // 真近点角 ν（用 atan2 保证象限正确）
  const nu = Math.atan2(
    Math.sqrt(1 - e * e) * Math.sin(E),
    Math.cos(E) - e,
  );

  const u = argp + nu;             // 纬度参数
  const cu = Math.cos(u), su = Math.sin(u);
  const ci = Math.cos(inc), si = Math.sin(inc);
  const cO = Math.cos(raan), sO = Math.sin(raan);

  // ECI：Y 为地轴北极，赤道面 X-Z（与 scene.js 月球轨道同约定）
  const x = r * (cO * cu - sO * su * ci);
  const y = r * (su * si);
  const z = r * (sO * cu + cO * su * ci);
  const len = Math.hypot(x, y, z) || 1;

  return {
    radiusKm: r,
    x: x / len, y: y / len, z: z / len,
    incDeg: orb.incDeg,
    raanDeg: ((raan / DEG) % 360 + 360) % 360,
    hKm: r - Re,
    periodMin: (2 * Math.PI / Math.sqrt(MU / (a * a * a))) / 60,
  };
}
