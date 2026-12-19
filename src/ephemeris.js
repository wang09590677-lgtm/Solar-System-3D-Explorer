/**
 * 真实行星星历（JPL 近似根数，1800–2050 精度约 0.1°）
 *
 * 为什么需要单独一份：data.js 里的 PLANETS 是「教学示意」用的，
 * 只有 a/e/i/period，没有 Ω 和 ω，因此算出来的「黄经/黄纬」毫无意义。
 * 这里补齐 JPL "Keplerian Elements for Approximate Positions of the
 * Major Planets"（Standish, E.M.）的完整六根数 + 每世纪变率。
 *
 * 坐标约定与项目其它部分保持一致（黄道直角坐标，y 轴指向黄北极）：
 *   x = r·cos(黄纬)·cos(黄经)
 *   y = r·sin(黄纬)
 *   z = r·cos(黄纬)·sin(黄经)
 *
 * 作者：给小工的注释 —— 不要试图用 planetPosition() 反算天球坐标，
 *       它的坐标系是「场坐标系」，不是真实黄道坐标系。
 */

const DEG = Math.PI / 180;
const J2000 = 2451545.0;
/** 1 天文单位 = 多少公里。与 data.js 的 AU_KM 同值，此处复制避免循环依赖。 */
const AU_KM = 149597870.7;

/** 天体半径（km）：飞掠偏移要用「球面 + alt」，得先知道球有多大。 */
const BODY_RADIUS_KM = {
  sun: 695700, mercury: 2440, venus: 6052, earth: 6371, mars: 3390,
  jupiter: 69911, saturn: 58232, uranus: 25362, neptune: 24622,
  pluto: 1188, moon: 1737,
};

// [a(AU), e, I(°), L(°), ϖ(°), Ω(°)] + 每儒略世纪变率
// 数据来源：JPL SSD "Approximate Positions of the Planets"（Standish 2006）
const EL = {
  mercury: [
    [0.38709927, 0.20563593, 7.00497902, 252.25032350, 77.45779628, 48.33076593],
    [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
  ],
  venus: [
    [0.72333566, 0.00677672, 3.39467605, 181.97909950, 131.60246718, 76.67984255],
    [0.00000390, -0.00004107, -0.00078890, 58517.81538729, 0.00268329, -0.27769418],
  ],
  earth: [
    [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0.0],
    [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0.0],
  ],
  mars: [
    [1.52371034, 0.09339410, 1.84969142, -4.55343205, -23.94362959, 49.55953891],
    [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
  ],
  jupiter: [
    [5.20288700, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909],
    [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
  ],
  saturn: [
    [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448],
    [-0.00125060, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
  ],
  uranus: [
    [19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.95427630, 74.01692503],
    [-0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589],
  ],
  neptune: [
    [30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574],
    [0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664],
  ],
  // 冥王星：JPL 表里是「1800–2050 扩展行星」的最后一档。
  // ⚠️ 为什么必须补：新视野号 2015-07-14 飞掠冥王星是它整段旅程的高光时刻，
  //    缺了冥王星，那个节点就直接返回 null（实测 NEWHORIZONS idx=2 → err:null），
  //    航线上出现一个空洞，探测器从木星直接跳到柯伊伯带。
  //    冥王星离心率 0.25、倾角 17°，用开普勒近似误差约 0.5° ——
  //    对这个场景（节点只需落在球体附近）完全够用。
  pluto: [
    [39.48211675, 0.24882730, 17.14001206, 238.92903833, 224.06891629, 110.30393684],
    [-0.00031596, 0.00005170, 0.00004818, 145.20780515, -0.04062942, -0.01183482],
  ],
};

const TWO_PI = Math.PI * 2;
const norm360 = d => ((d % 360) + 360) % 360;

function julianDate(date) {
  let y = date.getUTCFullYear();
  let m = date.getUTCMonth() + 1;
  // ⚠️ 日的小数部分不能先 Math.floor —— 校验点 jd(2000-01-01 12:00) === 2451545.0
  const D = date.getUTCDate()
    + (date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600) / 24;
  if (m <= 2) { y -= 1; m += 12; }
  const A = Math.floor(y / 100);
  const B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1))
       + D + B - 1524.5;
}

/**
 * 真实日心黄道直角坐标（AU）。
 * @returns {{x:number,y:number,z:number,r:number,lon:number,lat:number,lonRad:number,latRad:number}}
 */
export function realPlanetPosition(id, date = new Date()) {
  const e = EL[id];
  if (!e) return null;
  const T = (julianDate(date) - J2000) / 36525;
  const [a0, e0, I0, L0, w0, O0] = e[0];
  const [ad, ed, Id, Ld, wd, Od] = e[1];

  const a = a0 + ad * T;
  const ec = e0 + ed * T;
  const I = (I0 + Id * T) * DEG;
  const L = (L0 + Ld * T) * DEG;
  const wbar = (w0 + wd * T) * DEG;      // 近日点黄经 ϖ
  const O = (O0 + Od * T) * DEG;         // 升交点经度 Ω

  const w = wbar - O;                    // 近日点幅角 ω
  const M = L - wbar;                    // ⚠️ **不要归一化到 [0,2π)**：
                                         //    cos/sin 天然周期，归一化后 30 次牛顿迭代
                                         //    在 e 大时可能收敛到「另一个等价 E」，
                                         //    造成 180° 翻转（实测：2026 春分算出 179.6°）。
  // 解开普勒方程
  //
  // ⚠️ 坑：M 必须先用 fmod 归到「离 0 最近」的等价角（约 [-π, π]），
  //    不能归到 [0, 2π)，也不能不归（M 会到 10^5 弧度）。
  //      · 不归一化 → 60 次牛顿迭代在 1e-13 容差下磨不完，E 停在错的根上
  //        （实测：2026 春分算出 179.6°，节气差了整整半年）
  //      · 归到 [0,2π) → e 大时 M≈6.28 的初值会让牛顿法跳到 E+2π 的分支，
  //        结果仍差 180°
  //    E 与 M 相差 2πk 对 cos/sin 完全等价，所以取最小等价角最稳。
  let Mv = M - TWO_PI * Math.round(M / TWO_PI);
  let E = ec > 0.8 ? Math.PI : Mv;
  for (let k = 0; k < 100; k++) {
    const f = E - ec * Math.sin(E) - Mv;
    const dE = f / (1 - ec * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-13) break;
  }
  // 真近点角（E → ν，位置必须用 ν 而不是 E）
  const nu = 2 * Math.atan2(
    Math.sqrt(1 + ec) * Math.sin(E / 2),
    Math.sqrt(1 - ec) * Math.cos(E / 2)
  );

  // 轨道平面内坐标：r·(cosν, sinν)
  const rorb = a * (1 - ec * Math.cos(E));
  const xv = rorb * Math.cos(nu);
  const yv = rorb * Math.sin(nu);

  // 轨道平面 → 黄道面（**标准**黄道坐标系，y 轴指向黄北极）
  //
  // ⚠️ 与 scene.js 的 planetPosition() 写法故意不同：那边是「场坐标系」
  //    （y 指向黄道面内 lon=90° 方向、z 才是极轴），算出的黄纬能到 ±80°。
  const cw = Math.cos(w), sw = Math.sin(w);
  const cO = Math.cos(O), sO = Math.sin(O);
  const cI = Math.cos(I), sI = Math.sin(I);

  const xs = (cO * cw - sO * sw * cI) * xv + (-cO * sw - sO * cw * cI) * yv;
  const ys = sI * (sw * xv + cw * yv);                        // 极轴分量（黄纬）
  const zs = (sO * cw + cO * sw * cI) * xv + (-sO * sw + cO * cw * cI) * yv;

  // 转成与 scene.js 一致的「场坐标」：x-z 是黄道面、y 是极轴
  const r = Math.hypot(xs, ys, zs);
  const lonRad = Math.atan2(zs, xs);
  const latRad = Math.asin(ys / r);
  return {
    x: xs, y: ys, z: zs, r, lonRad, latRad,
    lon: norm360(lonRad / DEG),
    lat: latRad / DEG,
  };
}

/**
 * 把「地球表面的发射场」换算成日心黄道坐标（AU）。
 *
 * 模型（够用，误差 < 0.3°）：
 *   1. 忽略地球自转相位 —— 对黄经影响 ≤ 0.25°，1 AU 尺度上是零像素。
 *   2. 地理经纬度 → 地心方向，再经**黄赤交角** ε=23.4393° 投影进黄道面：
 *        tan(黄纬) = tan(地理纬度) · sin(ε)
 *      例：卡纳维拉尔角 28.5°N → 黄纬 ≈ +11.6°；拜科努尔 45.9°N → +17.4°。
 *   3. 黄经 = 地球日心黄经 + 经度偏移（高纬处按 cos φ 压缩）。
 *
 * @param {{lat:number, lon:number}} site 发射场（度；lon 东正西负）
 * @param {Date} date 发射时刻
 * @returns {{x,y,z,au,lon,lat}}
 */
export function launchSiteHelio(site, date) {
  const eps = 23.4393 * DEG;
  const e = realPlanetPosition('earth', date);
  if (!e) return null;

  const phi = site.lat * DEG;
  // 地理纬度 → 黄纬（地轴倾斜投影）。仅用于「在球面上往哪个方向偏」，
  // 不影响日心位置本身。
  const lat = Math.atan(Math.tan(phi) * Math.sin(eps)) / DEG;

  // ⚠️⚠️ 日心位置必须 = 地心（2026-12-02 修，严重 bug）。
  //
  //   旧写法把地理经度当成「沿轨道的黄经偏移」：
  //       lon = e.lon + site.lon / cos(φ)
  //   卡纳维拉尔角 lon = -80.6°、φ = 28.5° → dlon = -91.7°。
  //   于是发射点落在地球轨道上、与地球相距 91.7°（场景里 1144 单位）——
  //   旅程一开始探测器就出现在离地球一千多单位的深空里，
  //   「从地球出现」完全没实现（实测 distToEarth = 1144.39）。
  //
  //   物理事实：发射场在**地球表面**，它相对地心的日心经度差
  //   最多等于地球的角半径 —— 1 AU 处约 0.0024°，可以忽略。
  //   ⇒ 日心位置直接取地心，球面偏移交给场景坐标（按 rVisual 做，
  //     这样在视觉尺度上才看得见，见 scene.js 的 launch 分支）。
  const la = e.lat * DEG, lo = e.lon * DEG;
  return {
    x: e.r * Math.cos(la) * Math.cos(lo),
    y: e.r * Math.sin(la),
    z: e.r * Math.cos(la) * Math.sin(lo),
    au: e.r,
    lon: e.lon,
    lat: e.lat,
    // ↓ 发射场的球面方位（供 scene.js 在视觉球面上摆位置用）
    siteLat: lat,
    siteLon: site.lon,
    siteName: site.name,
  };
}

/* ───────────────────── 发射场 ───────────────────── */

/**
 * 发射场清单（真实地理坐标）。
 *
 * 为什么需要它：改之前 30 条航线全部硬编码成 `lon: 100, lat: 0`
 * —— 那是「中国中部、赤道上」的一个虚构点，于是所有航迹都从同一处射出，
 * 视觉上像「在一个点汇合」。实际发射场分布在全球十几个场地。
 */
export const LAUNCH_SITES = {
  cape: { name: '卡纳维拉尔角', en: 'Cape Canaveral', country: '美国', lat: 28.5, lon: -80.6 },
  vandenberg: { name: '范登堡', en: 'Vandenberg', country: '美国', lat: 34.6, lon: -120.6 },
  wallops: { name: '沃洛普斯', en: 'Wallops', country: '美国', lat: 37.9, lon: -75.5 },
  baikonur: { name: '拜科努尔', en: 'Baikonur', country: '哈萨克斯坦', lat: 45.9, lon: 63.3 },
  plesetsk: { name: '普列谢茨克', en: 'Plesetsk', country: '俄罗斯', lat: 62.9, lon: 40.6 },
  jiuquan: { name: '酒泉', en: 'Jiuquan', country: '中国', lat: 40.9, lon: 100.2 },
  xichang: { name: '西昌', en: 'Xichang', country: '中国', lat: 28.2, lon: 102.0 },
  taiyuan: { name: '太原', en: 'Taiyuan', country: '中国', lat: 38.8, lon: 111.6 },
  wenchang: { name: '文昌', en: 'Wenchang', country: '中国', lat: 19.6, lon: 110.9 },
  tanegashima: { name: '种子岛', en: 'Tanegashima', country: '日本', lat: 30.4, lon: 131.0 },
  uchinoura: { name: '内之浦', en: 'Uchinoura', country: '日本', lat: 31.25, lon: 131.08 },
  sriharikota: { name: '萨迪什·达万', en: 'Satish Dhawan', country: '印度', lat: 13.7, lon: 80.2 },
  kourou: { name: '库鲁', en: 'Kourou', country: '法属圭亚那', lat: 5.2, lon: -52.8 },
};

/* ───────────────── 探测器航线节点 ───────────────── */

/**
 * 算出「探测器航线节点」的真实日心位置。
 *
 * ⚠️ 这是修掉「黄色简略图」的核心函数（2026-12-01）
 *
 * 旧做法：航线节点在 data.js 里写死 `{ au, lon, lat }`，
 *   其中 lon 是**手写编的**。实测对照真实星历：
 *     卡西尼飞掠木星  写 200°，真实 69.1°  → 差 131°
 *     伽利略进木星轨道 写 200°，真实 265.6° → 差  66°
 *   而场景里的天体本体又用另一套教学坐标（黄纬能到 ±87°），
 *   于是「节点」和「本体」永远对不上 —— 画面上只剩一个孤立的小圆点。
 *
 * 新做法：
 *   1. 从 SPACECRAFT_EVENTS 取每个事件的**真实日期**与**关联天体**；
 *   2. 用本文件的真实星历算出该天体在该时刻的日心位置；
 *   3. 飞掠类事件再沿「天体 → 来向」推出 `alt` 距离，
 *      让探测器**贴着天体表面掠过**，而不是埋在天体正中心。
 *
 * 这样节点与本体**用的是同一个函数求值**，必然重合。
 *
 * ── 关于 dirIn（来向）────────────────────────────────────
 * 飞掠的偏移方向应当是「探测器从哪个方向来」。三种取法：
 *   · 'prev' —— 用上一个事件天体位置 → 本天体位置的方向（默认）
 *               物理上最说得通：探测器是从上一站飞过来的。
 *   · 'next' —— 用本天体 → 下一站的方向（适合"离开时擦过"的叙述）
 *   · 具体向量 —— 手工指定
 * 不传时由 `eventPosition` 自身无法得知上/下一站，退回「黄道面内垂直方向」，
 * 由调用方（scene.showRoute）传 prevPoint 才是精确的。
 *
 * @param {object} ev        事件 { date, body, kind, label, alt }
 * @param {object} scd       探测器定义（取 launchSite）
 * @param {object} [opts]
 * @param {{x,y,z}} [opts.prevPoint] 上一个节点位置（AU），用于定飞掠偏移方向
 * @returns {{x,y,z,au,lon,lat,date,body,kind,label,alt,surface}}|null
 */
export function eventPosition(ev, scd, opts = {}) {
  if (!ev || !ev.date) return null;
  const date = new Date(ev.date + 'T12:00:00Z');
  const body = ev.body || 'earth';

  // ── 发射：从真实的发射场起飞 ────────────────────────────
  if (ev.kind === 'launch' && scd && scd.launchSite && LAUNCH_SITES[scd.launchSite]) {
    const site = launchSiteHelio(LAUNCH_SITES[scd.launchSite], date);
    if (site) {
      return {
        x: site.x, y: site.y, z: site.z,
        au: site.au, lon: site.lon, lat: site.lat,
        date, body: 'earth', kind: ev.kind, label: ev.label,
        alt: 0, surface: true,
        // 发射场球面方位：scene.js 用它把节点摆到地球**视觉球面**上
        siteLat: site.siteLat, siteLon: site.siteLon,
        launchSite: scd.launchSite,
      };
    }
  }

  // ── 太阳本身（帕克 / 日球层顶等）──────────────────────
  //
  // ⚠️⚠️ 不能用固定 au（2026-12-02 修）。
  //
  //   旧写法 `const au = 0.02` 是给帕克太阳探测器（近日点 0.04 AU）用的，
  //   但同一分支也兜住了旅行者号「越过日球层顶（94 AU）」「进入星际空间
  //   （121 AU）」、新视野号「柯伊伯带（43 AU）」等 —— 全都挤到日面附近，
  //   画面上探测器凭空出现在太阳里（实测 dist 16 vs 太阳视觉半径 21.5）。
  //
  //   ⇒ 事件必须自带真实日心距离 `ev.au`（见 spacecraft-events.js）。
  //     方位（lon/lat）沿用「上一站 → 本站」的方向：深空巡航基本是
  //     径向向外，这样航线是平滑的射线，不会出现莫名其妙的折角。
  if (body === 'sun') {
    const au = Number.isFinite(ev.au) ? ev.au : 0.02;
    let lon = 0, lat = 0;
    const prev = opts.prevPoint;
    if (prev) {
      const pl = Math.hypot(prev.x, prev.y, prev.z);
      if (pl > 1e-9) {
        lon = Math.atan2(prev.z, prev.x) / DEG;
        lat = Math.asin(Math.max(-1, Math.min(1, prev.y / pl))) / DEG;
      }
    }
    const la = lat * DEG, lo = lon * DEG;
    return {
      x: au * Math.cos(la) * Math.cos(lo),
      y: au * Math.sin(la),
      z: au * Math.cos(la) * Math.sin(lo),
      au, lon: norm360(lon), lat, date, body: 'sun', kind: ev.kind, label: ev.label,
      alt: 0, surface: false,
    };
  }

  // ── 卫星：以母星为基准，再加轨道偏移 ──────────────────
  //
  // ⚠️ 为什么必须单独处理月球（2026-12-01）：
  //    阿波罗11 / 嫦娥四号 / 嫦娥五号 / 月船3号 的着陆节点 body 都是 'moon'，
  //    而 realPlanetPosition('moon') 返回 null（它是卫星不是行星），
  //    于是这些节点全部算不出来 → 航线上出现空洞，探测器从地球直接
  //    跳到"返回地球"，月球段整个消失。
  //    （全量验证实测 7 个节点 err:null，全是 moon。）
  if (body === 'moon') {
    const earth = realPlanetPosition('earth', date);
    if (!earth) return null;
    const mo = moonOffset('moon', date);
    const x = earth.x + (mo ? mo.dx : 0);
    const y = earth.y + (mo ? mo.dy : 0);
    const z = earth.z + (mo ? mo.dz : 0);
    const au = Math.hypot(x, y, z);
    return {
      x, y, z, au,
      lon: (Math.atan2(z, x) * 180 / Math.PI + 360) % 360,
      lat: Math.asin(Math.max(-1, Math.min(1, y / au))) * 180 / Math.PI,
      date, body: 'moon', kind: ev.kind, label: ev.label,
      alt: 0, surface: true,
      center: { x, y, z },
    };
  }

  // ── 行星：真实星历 ─────────────────────────────────────
  const p = realPlanetPosition(body, date);
  if (!p) return null;

  let { x, y, z } = p;
  let au = p.r, lon = p.lon, lat = p.lat;
  let surface = false;
  // 天体本体中心（不含 alt 偏移）—— 指示环要圈住它
  const center = { x: p.x, y: p.y, z: p.z };

  // ── 飞掠：沿来向推出 alt ────────────────────────────────
  //
  // ⚠️ 为什么必须做这一步（2026-12-01）：
  //    不做偏移时，探测器节点就落在**天体正中心**。
  //    旅程里相机始终对着探测器、视距被夹在 3~640 单位，
  //    于是"飞掠木星"那一刻的观感是「探测器悬在木星球心，
  //    只有等它飞走才看得见木星」—— 完全不是飞掠。
  //
  //    加了偏移后：探测器节点落在天体表面外 alt 处，
  //    航线在节点附近是**擦过球体边缘**的一段短弧（见 scene.showRoute 的
  //    _arcNearBody），于是画面上就是「贴着木星云顶划过去」。
  const R = BODY_RADIUS_KM[body] || 0;
  // ── 没有 alt 的「进入轨道 / 撞击 / 抵达」也要离球心 ──────────────
  //
  // ⚠️ 旧写法只处理 `ev.alt`，于是 cassini「2004 进入土星轨道」、
  //    「2017 坠入土星」两个节点直接落在**土星球心**（实测 dist = 0，
  //    clear = -7.6）—— 旅程最后两幕探测器埋在土星里，什么都看不见。
  //
  //   给这两类事件一个符合物理的默认高度：
  //     · orbit  进入轨道 → 0.35 R（轨道器在云顶上方绕行）
  //     · impact 撞击/坠入 → 0.02 R（贴着云顶，几乎接触）
  let altKm = Number.isFinite(ev.alt) ? ev.alt : 0;
  if (!altKm && R > 0) {
    if (ev.kind === 'orbit') altKm = R * 0.35;
    else if (ev.kind === 'impact') altKm = R * 0.02;
    else if (ev.kind === 'arrival' || ev.kind === 'landing') altKm = R * 0.02;
  }
  if (altKm > 0 && R > 0) {
    const rAu = R / AU_KM;
    // 天体→探测器的方向（单位向量）：优先用「从上一站飞来」的反向
    let dx = 0, dy = 0, dz = 1;
    const prev = opts.prevPoint;
    if (prev && Number.isFinite(prev.x)) {
      // 来向 = prev → body，即探测器沿这个方向接近，故偏移应朝"来向"的延长线
      const vx = x - prev.x, vy = y - prev.y, vz = z - prev.z;
      const vl = Math.hypot(vx, vy, vz);
      if (vl > 1e-12) { dx = -vx / vl; dy = -vy / vl; dz = -vz / vl; }
    } else {
      // 无来向信息：取黄道面内垂直于「日心→天体」的方向，
      // 保证偏移是侧向的（视觉上最容易看出"擦边而过"）
      const rl = Math.hypot(x, y, z) || 1;
      const ux = x / rl, uy = y / rl, uz = z / rl;
      // 与黄北极 (0,1,0) 叉乘 → 侧向；若天体正在黄北极方向（不会发生）则兜底
      const cx = uy * 1 - uz * 0, cy = uz * 0 - ux * 1, cz = ux * 0 - uy * 0;
      const cl = Math.hypot(cx, cy, cz);
      if (cl > 1e-9) { dx = cx / cl; dy = cy / cl; dz = cz / cl; }
    }
    // 节点落在「球面 + alt」处。注意这是**真实 km** 单位下的偏移，
    // 对巨行星（半径 7 万 km）来说 9.7 万 km 的 offset 也只到 2.4 R，
    // 画面上仍在球体近旁 —— 正是飞掠该有的样子。
    const off = rAu + altKm / AU_KM;
    x = p.x + dx * off;
    y = p.y + dy * off;
    z = p.z + dz * off;
    au = Math.hypot(x, y, z);
    lon = (Math.atan2(z, x) * 180 / Math.PI + 360) % 360;
    lat = Math.asin(Math.max(-1, Math.min(1, y / au))) * 180 / Math.PI;
    surface = true;
  }

  return {
    x, y, z, au, lon, lat, date, body, kind: ev.kind, label: ev.label,
    alt: altKm || 0, surface, center,
  };
}

/**
 * 卫星（月球等）在指定时刻相对母星的偏移（AU）。
 * 与 scene.js 的卫星渲染公式保持一致。
 */
export function moonOffset(body, date) {
  // body 形如 'moon'；这里只处理地球的卫星
  if (body !== 'moon') return null;
  const MOON_A = 384399 / 149597870.7;   // AU
  const PERIOD_S = 27.321661 * 86400;
  const ang = (date.getTime() / 1000) * (2 * Math.PI) / PERIOD_S;
  return {
    dx: Math.cos(ang) * MOON_A,
    dy: 0,
    dz: Math.sin(ang) * MOON_A,
  };
}
