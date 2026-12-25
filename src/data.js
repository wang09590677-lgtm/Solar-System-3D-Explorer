/**
 * 太阳系天体真实数据
 * 数据来源：NASA/JPL Planetary Fact Sheet、IAU、NASA Eyes on the Solar System
 *
 * 单位约定：
 *   - 半径 km（赤道半径）
 *   - a   半长轴 AU
 *   - e   轨道偏心率
 *   - i   轨道倾角（度）
 *   - period 轨道周期（年）
 *   - rotation 自转周期（小时，负值=逆行）
 *   - axialTilt 自转轴倾角（度）
 *   - mass 质量（×10^24 kg）
 */

export const AU_KM = 149597870.7;
export const AU_M = AU_KM * 1000;

// 相对黄道面的轨道倾角：Ecliptic J2000 参考系
//
// ⚠️ 已知局限（2026-12 实测确认）：这些轨道根数只有 a / e / i / period，
//    **没有升交点经度 Ω（node）和近日点幅角 ω（argPeri）**，两者恒为 0。
//    后果：
//      · 「黄经」没有任何真实含义 —— 地球的黄经只会在 0°/180° 附近跳变
//      · 「黄纬」会算出 ±60°~±83° 这种荒谬值（真实地球黄纬恒在 ±0.001° 内）
//    → 所以**绝不能**从 planetPosition() 反算真实天球坐标（RA/Dec/黄经）。
//      本文件后面另有一份 JPL 近似轨道根数（REAL_ELEMENTS）专门用于算真方位。
export const PLANETS = [
  {
    id: 'mercury', name: '水星', en: 'Mercury',
    radius: 2439.7, mass: 0.330, a: 0.38709927, e: 0.20563593, i: 7.00497902,
    period: 0.2408467, node: 48.33076593, argPeri: 29.124279, rotation: 1407.6, axialTilt: 0.034,
    color: '#9c8e82', hasRings: false, hasMoons: true,
    desc: '距离太阳最近，公转最快的行星。表面遍布陨石坑，几乎没有大气。',
    facts: [
      '直径 4,879 km（约为地球的 38%）',
      '距日 0.39 AU（5,790 万 km）',
      '公转一周 88 天，自转一周 176 天（3:2 自转-公转共振）',
      '昼夜温差约 600 ℃，是太阳系中温差最大的行星',
    ],
  },
  {
    id: 'venus', name: '金星', en: 'Venus',
    radius: 6051.8, mass: 4.87, a: 0.72333566, e: 0.00677672, i: 3.39467605,
    period: 0.61519726, node: 76.67984255, argPeri: 54.884692, rotation: -5832.6, axialTilt: 177.36,
    color: '#e6c88a', hasRings: false, hasMoons: true,
    desc: '被厚重二氧化碳大气和硫酸云层覆盖的温室行星，地表温度约 465 ℃。',
    facts: [
      '直径 12,104 km（约为地球的 95%）',
      '自转逆行，且极慢（243 地球日），一天比一年长',
      '表面气压约为地球的 92 倍',
      '被厚云层遮蔽，光亮度仅次于月亮和金星本身',
    ],
  },
  {
    id: 'earth', name: '地球', en: 'Earth',
    radius: 6371.0, mass: 5.97, a: 1.00000011, e: 0.01671022, i: 0.00001531,
    period: 1.0000174, node: 0.0, argPeri: 102.937348, rotation: 23.9345, axialTilt: 23.44,
    color: '#4a7ec7', hasRings: false, hasMoons: true,
    desc: '我们的家园，唯一已知存在生命的天体。71% 表面被液态水覆盖。',
    facts: [
      '直径 12,742 km',
      '距日 1.00 AU（1.496 亿 km），光照约 8 分 20 秒到达地球',
      '自转一周 23 小时 56 分，产生昼夜与四季',
      '唯一拥有液态水海洋与已知生命的行星',
    ],
  },
  {
    id: 'mars', name: '火星', en: 'Mars',
    radius: 3389.5, mass: 0.642, a: 1.52371034, e: 0.09339410, i: 1.84969142,
    period: 1.8808476, node: 49.55953891, argPeri: 286.496831, rotation: 24.6229, axialTilt: 25.19,
    color: '#c1440e', hasRings: false, hasMoons: true,
    desc: '红色行星，拥有太阳系最高的火山奥林帕斯山和最长峡谷水手谷。',
    facts: [
      '直径 6,779 km（约为地球的 53%）',
      '距日 1.52 AU（2.28 亿 km）',
      '奥林帕斯山高约 21.9 km，是太阳系最高的火山',
      '拥有太阳系最大的陨石坑盆地：乌托邦平原直径约 3,300 km',
    ],
  },
  {
    id: 'jupiter', name: '木星', en: 'Jupiter',
    radius: 69911, mass: 1898, a: 5.20288700, e: 0.04838624, i: 1.30439695,
    period: 11.862615, node: 100.47390909, argPeri: 274.254571, rotation: 9.9250, axialTilt: 3.13,
    color: '#c8a887', hasRings: true, hasMoons: true,
    desc: '太阳系最大的行星。大红斑是持续数百年的超级风暴，已绕行太阳数百圈。',
    facts: [
      '直径 139,820 km（约为地球的 11 倍）',
      '质量是其余所有行星总和的 2.5 倍',
      '大红斑宽约 1.6 万 km，已被观测至少 190 年',
      '已确认 95 颗卫星，为太阳系之最',
    ],
  },
  {
    id: 'saturn', name: '土星', en: 'Saturn',
    radius: 58232, mass: 568, a: 9.53667594, e: 0.05386179, i: 2.48599187,
    period: 29.4571, node: 113.66242448, argPeri: 338.936453, rotation: 10.656, axialTilt: 26.73,
    color: '#e3d8a8', hasRings: true, hasMoons: true,
    desc: '以壮丽的行星环闻名。平均密度低于水，是唯一能浮在水面上的行星。',
    facts: [
      '直径 116,460 km',
      '平均密度 0.687 g/cm³（低于水）',
      '环系宽度约 28 万 km，但厚度仅约 10 m',
      '已确认 146 颗卫星',
    ],
  },
  {
    id: 'uranus', name: '天王星', en: 'Uranus',
    radius: 25362, mass: 86.8, a: 19.18916464, e: 0.04725744, i: 0.77263783,
    period: 84.016846, node: 74.01692503, argPeri: 96.998593, rotation: -17.24, axialTilt: 97.77,
    color: '#a8dbe8', hasRings: true, hasMoons: true,
    desc: '侧躺着的冰巨星，自转轴倾斜 98°，像滚动一样绕太阳公转。',
    facts: [
      '直径 50,724 km',
      '自转轴倾角 97.77°，几乎"躺着"公转',
      '最低气温约 -224 ℃，太阳系最冷行星大气',
      '已确认 28 颗卫星',
    ],
  },
  {
    id: 'neptune', name: '海王星', en: 'Neptune',
    radius: 24622, mass: 102, a: 30.06992276, e: 0.00859048, i: 1.77004347,
    period: 164.79132, node: 131.78422574, argPeri: 273.180537, rotation: 16.11, axialTilt: 28.32,
    color: '#3f66c4', hasRings: true, hasMoons: true,
    desc: '最外侧的冰巨星，风速可达 2,100 km/h，是太阳系风速最快的行星。',
    facts: [
      '直径 49,244 km',
      '距日 30.07 AU（约 45 亿 km），光照需 4 小时 10 分到达',
      '最大风速约 2,100 km/h',
      '已确认 16 颗卫星，最大的是海卫一（海王星的"逆行"卫星）',
    ],
  },
];

export const SUN = {
  id: 'sun', name: '太阳', en: 'Sun',
  radius: 695700, mass: 1988500,
  rotation: 609.12, axialTilt: 7.25,
  color: '#fff4d6',
  desc: '太阳系唯一的恒星。核心每秒把约 6 亿吨氢聚变成氦，释放出光和热。',
  facts: [
    '直径 1,391,400 km（约地球的 109 倍）',
    '表面温度约 5,500 ℃，核心约 1,500 万 ℃',
    '质量占太阳系总质量的 99.86%',
    '光到达地球需要约 8 分 20 秒',
  ],
};

/**
 * 卫星数据（主要卫星）
 * a: 距母星距离（km）；period: 公转周期（天）；radius: 半径 km
 */
export const MOONS = [
  // 地球
  { id: 'moon', name: '月球', en: 'Moon', parent: 'earth', radius: 1737.4, a: 384399, e: 0.0549, i: 5.145, period: 27.3217, color: '#b8b8b8', texture: 'moon', desc: '地球唯一的天然卫星，以 1:1 自转-公转锁定，永远同一面朝向地球。' },
  // 火星
  { id: 'phobos', name: '火卫一', en: 'Phobos', parent: 'mars', radius: 11.267, a: 9376, e: 0.0151, i: 1.093, period: 0.31891, color: '#8c7b6b', desc: '不规则形状，轨道正在缓慢衰减，约 3,000 万年后会被火星潮汐力撕碎。' },
  { id: 'deimos', name: '火卫二', en: 'Deimos', parent: 'mars', radius: 6.2, a: 23463, e: 0.00033, i: 0.93, period: 1.26244, color: '#9c8b78', desc: '火星最外侧的小卫星，形状不规则。' },
  // 木星
  { id: 'io', name: '木卫一', en: 'Io', parent: 'jupiter', radius: 1821.6, a: 421700, e: 0.0041, i: 0.05, period: 1.769, color: '#e8d15a', desc: '太阳系火山活动最剧烈的天体，有 400 多座活火山，喷发高度可达 500 km。' },
  { id: 'europa', name: '木卫二', en: 'Europa', parent: 'jupiter', radius: 1560.8, a: 671034, e: 0.009, i: 0.47, period: 3.551, color: '#d9c8a8', desc: '冰壳下可能存在深达上百公里的液态水海洋，是搜寻地外生命的首要目标。' },
  { id: 'ganymede', name: '木卫三', en: 'Ganymede', parent: 'jupiter', radius: 2634.1, a: 1070412, e: 0.0013, i: 0.20, period: 7.155, color: '#9d9184', desc: '太阳系最大的卫星，比水星还大，表面有古老撞击坑和沟槽地形。' },
  { id: 'callisto', name: '木卫四', en: 'Callisto', parent: 'jupiter', radius: 2410.3, a: 1882709, e: 0.0074, i: 0.192, period: 16.689, color: '#6b6156', desc: '太阳系撞击坑最密集的天体，表面几乎未变，可能保留着 40 亿年前的样貌。' },
  { id: 'amalthea', name: '木卫五', en: 'Amalthea', parent: 'jupiter', radius: 83.5, a: 181365, e: 0.0032, i: 0.374, period: 0.49818, color: '#a0522d', desc: '红色不规则小卫星，位于木星环内侧。' },
  // 土星
  { id: 'titan', name: '土卫六', en: 'Titan', parent: 'saturn', radius: 2574.7, a: 1221870, e: 0.0288, i: 0.348, period: 15.945, color: '#d4a24c', desc: '唯一拥有稠密大气的卫星，地表有液态甲烷构成的湖泊与河流。' },
  { id: 'rhea', name: '土卫五', en: 'Rhea', parent: 'saturn', radius: 763.8, a: 527108, e: 0.0013, i: 0.345, period: 4.518, color: '#c8c4bc', desc: '土星第二大卫星，表面覆盖着明亮的冰层和断裂的地形峡谷。' },
  { id: 'enceladus', name: '土卫二', en: 'Enceladus', parent: 'saturn', radius: 252.1, a: 237948, e: 0.0047, i: 0.009, period: 1.370, color: '#f0f4f8', desc: '从南极裂缝喷出的水汽羽流中含有有机分子和硅酸盐颗粒，直接喷入太空。' },
  { id: 'iapetus', name: '土卫八', en: 'Iapetus', parent: 'saturn', radius: 734.5, a: 3560820, e: 0.0283, i: 15.47, period: 79.32, color: '#8a7f70', desc: '一半极暗、一半极亮的两面性卫星，还带有高达 13 km 的赤道山脊。' },
  { id: 'dione', name: '土卫四', en: 'Dione', parent: 'saturn', radius: 561.4, a: 377396, e: 0.0022, i: 0.019, period: 2.737, color: '#b8b4ac', desc: '表面有明亮的冰崖和网状的冰裂谷（泰坦峡谷）。' },
  { id: 'tethys', name: '土卫三', en: 'Tethys', parent: 'saturn', radius: 531.1, a: 294619, e: 0.0001, i: 1.12, period: 1.888, color: '#c4c0b8', desc: '几乎完全由水冰构成，巨大的伊萨卡峡谷横跨整个卫星表面。' },
  { id: 'mimas', name: '土卫一', en: 'Mimas', parent: 'saturn', radius: 198.2, a: 185539, e: 0.0196, i: 1.574, period: 0.942, color: '#b0aca4', desc: ' Herschel 陨石坑直径达 130 km，占其直径的三分之一，非常像死星。' },
  // 天王星
  { id: 'titania', name: '天卫三', en: 'Titania', parent: 'uranus', radius: 788.4, a: 435910, e: 0.0011, i: 0.34, period: 8.706, color: '#9a8f86', desc: '天王星最大的卫星，表面有巨大的峡谷系统和撞击坑。' },
  { id: 'oberon', name: '天卫四', en: 'Oberon', parent: 'uranus', radius: 761.4, a: 583520, e: 0.0014, i: 0.058, period: 13.463, color: '#8b8079', desc: '天王星最外层的大卫星，表面古老且坑洼。' },
  { id: 'ariel', name: '天卫一', en: 'Ariel', parent: 'uranus', radius: 578.9, a: 190900, e: 0.0012, i: 0.26, period: 2.520, color: '#a8a29b', desc: '天王星卫星中最明亮的一颗，表面有深谷和宽阔的平原。' },
  { id: 'umbriel', name: '天卫二', en: 'Umbriel', parent: 'uranus', radius: 584.7, a: 266000, e: 0.0039, i: 0.128, period: 4.144, color: '#6e6862', desc: '天王星最暗的卫星，表面布满陨石坑，中央有著名的"荧光环"结构。' },
  { id: 'miranda', name: '天卫五', en: 'Miranda', parent: 'uranus', radius: 235.8, a: 129390, e: 0.0013, i: 4.232, period: 1.413, color: '#a09a92', desc: '地形极其诡异，拥有高达 20 km 的断崖，阿罗科科峡谷是太阳系已知最高的悬崖。' },
  // 海王星
  { id: 'triton', name: '海卫一', en: 'Triton', parent: 'neptune', radius: 1353.4, a: 354759, e: 0.000016, i: 156.885, period: -5.877, color: '#d3d0c8', desc: '逆行公转的卫星，被认为是被海王星捕获的柯伊伯带天体，有氮气间歇泉。' },
  { id: 'proteus', name: '海卫八', en: 'Proteus', parent: 'neptune', radius: 210, a: 117647, e: 0.00053, i: 0.075, period: 1.122, color: '#77736e', desc: '海王星最大的内层卫星，形状接近方块，表面布满坑洼。' },
];

/**
 * 人类已发射探测器
 *
 * ─── 位置规则（2026-11 重新制定）────────────────────────────────
 * 旧做法：每个探测器写死一组 `au / lon / lat`（日心距 + 黄经黄纬），
 * 与天体完全无关。结果出现明显的常识错误 ——
 * 「嫦娥五号早已带回样品，却还漂在地球轨道附近的天上」。
 *
 * 新规则 · 位置锚点 `anchor`：
 *   · `{ host: '<天体 id>' }` → 位置**吸附在该天体上**
 *       着陆器 / 巡视器 / 环绕器 / 已坠毁的探测器都走这条：
 *       嫦娥五号着陆器 → 月球；祝融号 / 毅力号 → 火星；
 *       卡西尼 → 土星（坠入大气）；伽利略 → 木星；月船三号 → 月球。
 *       **自动跟随母星公转** —— 「在月球上」意味着永远跟着月球走。
 *   · `{ au, lon, lat }` → 独立日心坐标（深空巡航中的探测器）
 *
 * `returned: '2020-12-16'` 表示样品已返回地球。
 * 展示旅行路线时航线画到「返回地球」节点为止；
 * 但**当前位置**遵循上面的 anchor 规则（嫦娥五号着陆器留在月球）。
 */
export const SPACECRAFT = [
  // ── 星际空间 ──────────────────────────────────────────────
  {
    id: 'voyager1', model: 'models/probes/voyager1.glb', name: '旅行者1号', en: 'Voyager 1', status: 'interstellar',
    anchor: { au: 165.0, lon: 35.0, lat: 35.0 }, color: '#ff6b6b',
    launched: '1977-09-05',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '人类的最远造物。已进入星际空间，与太阳距离超过 165 AU（约 247 亿公里），仍在持续发回数据。',
    milestone: '2012年8月25日穿越日球层顶，进入星际空间',
    link: 'https://voyager.jpl.nasa.gov/mission/status/',
  },
  {
    id: 'voyager2', model: 'models/probes/voyager2.glb', name: '旅行者2号', en: 'Voyager 2', status: 'interstellar',
    anchor: { au: 138.0, lon: 290.0, lat: -35.0 }, color: '#ffa94d',
    launched: '1977-08-20',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '唯一飞掠过全部四颗巨行星的探测器（1979–1989），2018 年进入星际空间。',
    milestone: '2018年11月5日 穿越日球层顶',
    link: 'https://voyager.jpl.nasa.gov/mission/status/',
  },
  // ── 柯伊伯带 / 日球层边缘 ──────────────────────────────────
  {
    id: 'newhorizons', model: 'models/probes/newhorizons.glb', name: '新视野号', en: 'New Horizons', status: 'kuiper',
    anchor: { au: 57.0, lon: 215.0, lat: 5.0 }, color: '#ff4d6d',
    launched: '2006-01-19',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '人类飞得最快的探测器。2015 年飞掠冥王星，2019 年飞掠阿罗科斯（486958 Arrokoth）——人类抵达过的最遥远天体。',
    milestone: '2019年1月1日 飞掠阿罗柯斯',
    link: 'https://pluto.jhuapl.edu/',
  },
  {
    id: 'pioneer10', model: 'models/probes/pioneer10.glb', name: '先驱者10号', en: 'Pioneer 10', status: 'distant',
    anchor: { au: 132.0, lon: 287.0, lat: 12.0 }, color: '#9775fa',
    launched: '1972-03-02',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '第一个穿越小行星带并飞掠木星的探测器，2003 年停止联系，2010 年被确认与星际空间同向。',
    milestone: '2003年1月23日 最后一次通讯（82 AU）',
    link: 'https://nssdc.gsfc.nasa.gov/nmc/spacecraft/display.action?id=1972-012A',
  },
  {
    id: 'pioneer11', model: 'models/probes/pioneer11.glb', name: '先驱者11号', en: 'Pioneer 11', status: 'distant',
    anchor: { au: 95.0, lon: 310.0, lat: 8.0 }, color: '#b197fc',
    launched: '1973-04-06',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '第一个飞掠土星的探测器，1979 年发现了土星最外侧的 F 环。',
    milestone: '1979年9月1日 飞掠土星，发现F环',
    link: 'https://nssdc.gsfc.nasa.gov/nmc/spacecraft/display.action?id=1973-012A',
  },
  // ── 外太阳系（仍在黄道面附近运行） ──────────────────────────
  {
    id: 'bepicolombo', model: 'models/probes/bepicolombo.glb', name: '贝皮科伦坡', en: 'BepiColombo', status: 'enroute',
    anchor: { au: 0.42, lon: 195.0, lat: 6.0 }, color: '#96e6f7',
    launched: '2018-10-20',
    launchSite: 'kourou',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '欧空局与 JAXA 联合任务，含两个轨道器，多次借力后正飞向水星，计划 2026 年前后抵达水星轨道。',
    milestone: '2020年4月 地球引力弹弓 · 2021年10月 太阳引力弹弓',
    link: 'https://www.esa.int/Science_Exploration/Space_Science/BepiColombo',
  },
  {
    id: 'juice', model: 'models/probes/juice.glb', name: '木卫冰月探测器', en: 'JUICE', status: 'enroute',
    anchor: { au: 1.45, lon: 55.0, lat: -4.0 }, color: '#b2f2bb',
    launched: '2023-04-14',
    launchSite: 'kourou',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '欧空局任务，正飞往木星系统，将依次考察木卫三、木卫四和木卫二。',
    milestone: '2023年8月 地球引力弹弓 · 2024年9月 金星引力弹弓',
    link: 'https://www.esa.int/Science_Exploration/Space_Science/Juice',
  },
  {
    id: 'europa_clipper', model: 'models/probes/europa_clipper.glb', name: '欧罗巴快船', en: 'Europa Clipper', status: 'enroute',
    anchor: { au: 1.28, lon: 320.0, lat: 3.0 }, color: '#d0bfff',
    launched: '2024-10-14',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: 'NASA 任务，经火星与地球引力弹弓后于 2030 年抵达木星，对木卫二进行 49 次近距离飞掠。',
    milestone: '2025年3月 火星引力弹弓',
    link: 'https://europa.nasa.gov/',
  },
  {
    id: 'psyche', model: 'models/probes/psyche.glb', name: '灵神星号', en: 'Psyche', status: 'enroute',
    anchor: { au: 2.05, lon: 145.0, lat: -5.0 }, color: '#c9a0dc',
    launched: '2023-10-13',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '前往金属小行星灵神星（16 Psyche），将首次详细探测一颗金属天体。',
    milestone: '2029年8月 抵达灵神星',
    link: 'https://science.nasa.gov/mission/psyche/',
  },
  {
    id: 'lucy', model: 'models/probes/lucy.glb', name: '露西号', en: 'Lucy', status: 'enroute',
    anchor: { au: 2.60, lon: 25.0, lat: 12.0 }, color: '#fcc419',
    launched: '2021-10-16',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '将依次探测木星特洛伊小行星群中的 11 颗天体，整个任务跨度超过 12 年。',
    milestone: '2025年4月 飞掠主带小行星 Donaldjohanson',
    link: 'https://science.nasa.gov/mission/lucy/',
  },
  // ── 内太阳系 ──────────────────────────────────────────────
  {
    id: 'parker', model: 'models/probes/parker.glb', name: '帕克太阳探测器', en: 'Parker Solar Probe', status: 'active',
    anchor: { au: 0.05, lon: 150.0, lat: 3.0 }, color: '#ffe066',
    launched: '2018-08-12',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '人类制造过最快的物体，多次掠过近日点，2024 年 12 月进入距太阳 610 万公里的最内轨道。',
    milestone: '2024年12月24日 距太阳 610 万公里',
    link: 'https://science.nasa.gov/mission/parker-solar-probe/',
  },
  {
    id: 'solar_orbiter', model: 'models/probes/solar_orbiter.glb', name: '太阳轨道观测器', en: 'Solar Orbiter', status: 'active',
    anchor: { au: 0.72, lon: 25.0, lat: 7.0 }, color: '#ff922b',
    launched: '2020-02-10',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '欧空局与 NASA 联合任务，反复掠过太阳，首次实现对日冕的高清拍摄。',
    milestone: '2022年3月 首次近距离掠过太阳',
    link: 'https://www.esa.int/Science_Exploration/Space_Science/Solar_Orbiter',
  },
  {
    id: 'dawn', model: 'models/probes/dawn.glb', name: '黎明号', en: 'Dawn', status: 'complete',
    // 2018 年燃料耗尽后被留在谷神星轨道上 —— 它现在「在谷神星」。
    anchor: { host: 'ceres', altR: 1.45 }, color: '#63e6be',
    launched: '2007-09-27',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '唯一环绕过矮行星（灶神星和谷神星）并使用离子推进的探测器，2018 年任务结束。',
    milestone: '2015年3月6日 进入谷神星轨道',
    link: 'https://science.nasa.gov/mission/dawn/',
  },
  {
    id: 'juno', model: 'models/probes/juno.glb', name: '朱诺号', en: 'Juno', status: 'active',
    // 环绕木星的高椭圆轨道 —— 位置跟着木星走。
    anchor: { host: 'jupiter' }, color: '#4dabf7',
    launched: '2011-08-05',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '正环绕木星运行的高椭圆轨道探测器，2021 年进入 53 天周期轨道，持续研究其深层结构与磁场。',
    milestone: '2016年7月5日 进入木星轨道',
    link: 'https://science.nasa.gov/mission/juno/',
  },
  {
    id: 'cassini', model: 'models/probes/cassini.glb', name: '卡西尼号', en: 'Cassini', status: 'complete',
    // 2017 年受控坠入土星大气 —— 它现在「在土星」。
    anchor: { host: 'saturn' }, color: '#ffd43b',
    launched: '1997-10-15',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '土星系统的传奇探测器，2017 年执行"壮丽之环"任务后受控坠入土星大气，以保护恩克拉多斯免受污染。',
    milestone: '2017年9月15日 受控坠入土星大气',
    link: 'https://science.nasa.gov/mission/cassini/',
  },
  {
    id: 'galileo', model: 'models/probes/galileo.glb', name: '伽利略号', en: 'Galileo', status: 'complete',
    // 2003 年受控坠入木星大气 —— 它现在「在木星」。
    anchor: { host: 'jupiter' }, color: '#20c997',
    launched: '1989-10-18',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '环绕木星系统飞行 8 年，发现木卫二冰壳下液态水海洋的证据，2003 年受控坠入木星。',
    milestone: '1995年12月7日 进入木星轨道',
    link: 'https://science.nasa.gov/mission/galileo/',
  },
  {
    id: 'mariner2', model: 'models/probes/mariner2.glb', name: '水手2号', en: 'Mariner 2', status: 'complete',
    anchor: { au: 0.72, lon: 130.0, lat: 1.0 }, color: '#a5d8ff',
    launched: '1962-08-27',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '第一个成功飞掠另一颗行星的探测器，首次测量了金星的大气温度与辐射特性。',
    milestone: '1962年12月14日 飞掠金星',
    link: 'https://science.nasa.gov/mission/mariner-2/',
  },
  {
    id: 'mars2020', model: 'models/probes/mars2020.glb', name: '毅力号 & 天际号', en: 'Perseverance & Ingenuity', status: 'active',
    // 2021 年着陆火星耶泽罗陨石坑，一直在火星表面工作。
    anchor: { host: 'mars' }, color: '#ff8787',
    landedAt: { host: 'mars', lat: 18.38, lon: 77.58, name: '耶泽罗陨石坑' },
    launched: '2020-07-30',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '2021 年着陆火星耶泽罗陨石坑。携带的"天际号"Ingenuity 完成了人类首次火星动力飞行。',
    milestone: '2021年2月18日 着陆火星',
    link: 'https://science.nasa.gov/mission/mars-2020-perseverance/',
  },
  {
    id: 'chandrayaan', model: 'models/probes/chandrayaan.glb', name: '月船3号', en: 'Chandrayaan-3', status: 'complete',
    // 2023 年 8 月月球南极着陆，着陆器与月球车均在月面。
    anchor: { host: 'moon' }, color: '#f8f0fc',
    landedAt: { host: 'moon', lat: -69.37, lon: 32.35, name: '月球南极 Shiv Shakti 点' },
    launched: '2023-07-14',
    launchSite: 'sriharikota',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '2023 年 8 月 23 日在月球南极附近成功着陆，印度成为第四个实现月面软着陆的国家。',
    milestone: '2023年8月23日 月球南极着陆',
    link: 'https://www.isro.gov.in/Chandrayaan3.html',
  },
  {
    id: 'change5', model: 'models/probes/change5.glb', name: '嫦娥五号', en: "Chang'e 5", status: 'complete',
    // ⚠️ 这里刻意区分「着陆器」与「返回器」：
    //    返回器 2020-12-16 带着样品回到地球；
    //    但轨道器/着陆器留在月球（轨道器还做过一次拓展试验）。
    //    → 当前位置按 anchor 规则「在月球」；
    //    → 旅程演示按 returned 规则「一路演到返回地球为止」。
    anchor: { host: 'moon' }, returned: '2020-12-16', color: '#e599f7',
    landedAt: { host: 'moon', lat: 43.06, lon: -51.92, name: '风暴洋吕姆克山（着陆器）' },
    launched: '2020-11-23',
    launchSite: 'wenchang',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '2020 年 12 月从月球带回约 1.7 kg 样品，是 44 年来人类首次月球采样返回。',
    milestone: '2020年12月16日 返回地球',
    link: 'https://www.cnsa.gov.cn/english/',
  },
  {
    id: 'hayabusa2', model: 'models/probes/hayabusa2.glb', name: '隼鸟2号', en: 'Hayabusa2', status: 'complete',
    // 2020 年把样品舱送回地球后，探测器本体继续飞往小行星 1998 KY26（2031 年抵达）。
    // returnedTo: 'earth' → 当前状态展示时**停在地球表面**（样品已在此交接），
    // 真实飞行轨迹仍由 SPACECRAFT_ROUTES 展示。
    // 本体已离开地球轨道，正巡航飞往下一个小行星 1998 KY26（不再悬浮在地球轨道）
    anchor: { au: 1.42, lon: 335.0, lat: -3.0 }, returned: '2020-12-05',
    color: '#ffa8a8',
    launched: '2014-12-03',
    launchSite: 'tanegashima',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '在小行星"龙宫"上取样并投下小型探测器，2020 年携样本返回地球。',
    milestone: '2020年12月5日 返回地球',
    link: 'https://global.jaxa.jp/projects/sas/',
  },
  {
    id: 'osirisrex', model: 'models/probes/osirisrex.glb', name: '欧西里斯-REx', en: 'OSIRIS-REx', status: 'complete',
    // 样品舱 2023 年落回地球；本体改名为 OSIRIS-APEX，正在飞往小行星阿波菲斯（2029 年抵达）。
    // 本体更名 OSIRIS-APEX 正飞往小行星阿波菲斯（不再悬浮在地球轨道）
    anchor: { au: 1.75, lon: 70.0, lat: -2.0 }, returned: '2023-09-24',
    color: '#ffe066',
    launched: '2016-09-08',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '在小行星贝努埃采样并于 2023 年送回 121.6 克样品，是迄今带回地外样本最多的任务。',
    milestone: '2023年9月24日 样品舱落在犹他州',
    link: 'https://science.nasa.gov/mission/osiris-rex/',
  },
  // ── 载人空间站：锚定地球近地轨道 ──────────────────────────
  // ⭐ 两座空间站都是**外部真实三维模型**（models/iss.glb / models/tiangong.glb），
  //   其余探测器都是程序化建模。见 scene.js 的 _loadGLBModel()。
  //
  // ⭐⭐ 轨道位置必须真实（2026-12-10 修）：
  //   旧代码用 `(id.charCodeAt(0)*37 + id.length*11)%360` 这种假角度摆位，
  //   完全静止、倾角固定 18.3°（真实 ISS 51.6°）、高度 1.10R=637km（真实 408km）。
  //   现在改用 `orbitStation: 'iss'|'tiangong'` 指向 src/leo-orbit.js 的真实 TLE 根数，
  //   每帧按 simDate 做轨道传播 —— 倾角、高度、周期、升交点进动全部来自真实 TLE。
  {
    id: 'iss', name: '国际空间站', en: 'International Space Station', status: 'active',
    anchor: { host: 'earth', altR: 1.064, orbitStation: 'iss' }, color: '#c8d6e5',
    model: 'models/iss.glb',
    launched: '1998-11-20',
    launchSite: 'baikonur',
    desc: '人类在近地轨道上建造的最大人造物体，长 109 米、重约 420 吨。自 2000 年 11 月起持续有人驻留，是多国合作的在轨实验室。轨道倾角 51.6°，高度约 400 公里，约 93 分钟绕地球一圈。',
    milestone: '2000年11月2日 首批长期考察组进驻',
    link: 'https://www.nasa.gov/international-space-station/',
  },
  {
    id: 'tiangong', name: '中国空间站', en: 'Tiangong Space Station', status: 'active',
    // 天宫（天和核心舱 + 问天/梦天实验舱）真实轨道：
    //   倾角 41.5°、高度约 390 km、周期约 92.2 min。
    //   与 ISS 轨道面相差约 10°，两站不会重叠。
    anchor: { host: 'earth', altR: 1.061, orbitStation: 'tiangong' }, color: '#ffb84d',
    model: 'models/tiangong.glb',
    launched: '2021-04-29',
    launchSite: 'wenchang',
    desc: '中国自主建造的近地空间站，由天和核心舱、问天与梦天实验舱组成 T 字构型，长期驻留 3 名航天员。轨道倾角 41.5°、高度约 390 公里，约 92 分钟绕地球一圈。',
    milestone: '2022年11月 三舱基本构型建成',
    link: 'https://www.cmse.gov.cn/',
  },
  // ── 着陆 / 巡视类：全部「在」某颗天体上 ────────────────────
  // 旧数据集完全没有这些名字，而它们恰恰是最能体现「探测器现在在哪」
  // 的一类 —— 用户看到「嫦娥五号还在天上飞」时的直觉落差就来自这里。
  {
    id: 'change4', model: 'models/probes/change4.glb', name: '嫦娥四号 & 玉兔二号', en: "Chang'e 4 & Yutu-2", status: 'active',
    anchor: { host: 'moon' }, color: '#d0bfff',
    landedAt: { host: 'moon', lat: -45.45, lon: 177.6, name: '冯·卡门撞击坑（月球背面）' },
    launched: '2018-12-08',
    launchSite: 'xichang',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '人类首次在月球背面软着陆（冯·卡门撞击坑）。玉兔二号是月球上工作时间最长的月球车，累计行驶超过 1600 米。',
    milestone: '2019年1月3日 月球背面着陆',
    link: 'https://www.cnsa.gov.cn/english/',
  },
  {
    id: 'apollo11', model: 'models/probes/apollo11.glb', name: '阿波罗11号着陆器', en: 'Apollo 11 LM Eagle', status: 'complete',
    anchor: { host: 'moon' }, color: '#ffec99',
    landedAt: { host: 'moon', lat: 0.674, lon: 23.473, name: '静海（Mare Tranquillitatis）' },
    launched: '1969-07-16',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '1969 年 7 月 20 日静海着陆，人类第一次踏上另一个天体。上升级返回轨道，下降级至今仍在月面。',
    milestone: '1969年7月20日 人类首次登月',
    link: 'https://www.nasa.gov/mission/apollo-11/',
  },
  {
    id: 'tianwen1', model: 'models/probes/tianwen1.glb', name: '天问一号 & 祝融号', en: 'Tianwen-1 & Zhurong', status: 'active',
    anchor: { host: 'mars' }, color: '#ff922b',
    landedAt: { host: 'mars', lat: 25.06, lon: 109.92, name: '乌托邦平原' },
    launched: '2020-07-23',
    launchSite: 'wenchang',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '中国首次火星探测任务，一次实现「环绕、着陆、巡视」。祝融号 2021 年 5 月在乌托邦平原着陆，使中国成为第二个在火星表面成功运行巡视器的国家。',
    milestone: '2021年5月15日 火星乌托邦平原着陆',
    link: 'https://www.cnsa.gov.cn/english/',
  },
  {
    id: 'curiosity', model: 'models/probes/curiosity.glb', name: '好奇号', en: 'Curiosity', status: 'active',
    anchor: { host: 'mars' }, color: '#74c0fc',
    landedAt: { host: 'mars', lat: -4.59, lon: 137.44, name: '盖尔撞击坑' },
    launched: '2011-11-26',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '2012 年在盖尔撞击坑着陆，用「空中吊车」方式放下。已确认火星曾经存在适合微生物生存的湖泊环境。',
    milestone: '2012年8月6日 盖尔撞击坑着陆',
    link: 'https://science.nasa.gov/mission/msl-curiosity/',
  },
  {
    id: 'opportunity', model: 'models/probes/opportunity.glb', name: '机遇号', en: 'Opportunity', status: 'complete',
    anchor: { host: 'mars' }, color: '#a9e34b',
    landedAt: { host: 'mars', lat: -1.95, lon: -5.50, name: '子午线高原' },
    launched: '2003-07-07',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '设计寿命 90 天，实际工作了 14 年多、行驶 45.16 km，是地外天体上行驶距离最长的车辆。2018 年沙尘暴后失联。',
    milestone: '2018年6月10日 最后一次通讯',
    link: 'https://science.nasa.gov/mission/mars-exploration-rovers-spirit-and-opportunity/',
  },
  {
    id: 'insight', model: 'models/probes/insight.glb', name: '洞察号', en: 'InSight', status: 'complete',
    anchor: { host: 'mars' }, color: '#ffa94d',
    landedAt: { host: 'mars', lat: 4.50, lon: 135.62, name: '极乐平原（Elysium Planitia）' },
    launched: '2018-05-05',
    launchSite: 'vandenberg',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '首个专门探测火星内部结构的着陆器，用地震仪记录了 1300 多次火星震。2022 年因太阳能板积尘而任务结束。',
    milestone: '2018年11月26日 火星着陆',
    link: 'https://science.nasa.gov/mission/insight/',
  },
  {
    id: 'vega1', model: 'models/probes/vega1.glb', name: '织女星1号', en: 'Vega 1', status: 'complete',
    anchor: { au: 2.10, lon: 300.0, lat: 4.0 }, color: '#e6b8af',
    launched: '1984-12-15',
    launchSite: 'baikonur',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '苏联与欧洲合作的哈雷彗星探测器，1986 年飞掠哈雷彗核，释放的气球与着陆器探测了金星大气。',
    milestone: '1986年3月6日 飞掠哈雷彗星',
    link: 'https://nssdc.gsfc.nasa.gov/nmc/spacecraft/display.action?id=1984-125A',
  },
  {
    id: 'newview2', model: 'models/probes/newview2.glb', name: '新视野2号', en: 'New Horizons 2', status: 'complete',
    anchor: { au: 3.40, lon: 265.0, lat: -8.0 }, color: '#f783ac',
    launched: 'planned',
    launchSite: 'cape',  // 发射场 key，见 ephemeris.js LAUNCH_SITES
    desc: '下一代外太阳系探测器，计划进一步探索柯伊伯带，目前处于任务规划阶段。',
    milestone: '任务规划中',
    link: 'https://www.nasa.gov/mission/new-horizons/',
  },
];

/** 矮行星（可选显示） */
export const DWARF_PLANETS = [
  { id: 'ceres', name: '谷神星', en: 'Ceres', radius: 469.7, a: 2.7658, e: 0.0785, i: 10.59, period: 4.60, color: '#9d9184', desc: '太阳系最大的矮行星，位于主带，含有大量水冰。' },
  { id: 'pluto', name: '冥王星', en: 'Pluto', radius: 1188.3, a: 39.482, e: 0.2488, i: 17.16, period: 247.94, color: '#c9b8a8', desc: '2015 年新视野号飞掠后揭开了神秘面纱，拥有壮观的冰原与山脉。' },
];

/**
 * 探测器真实任务航线（用于「查看航线」功能）。
 * 每个节点 = { au: 距日距离(AU), lon: 黄经(°), lat: 黄纬(°), label: 事件 }
 * 节点按时间顺序排列，从发射（地球 1AU）到当前位置。
 * 方向角按各次飞掠目标所在的大致天区设定，轨迹用大圆弧+引力弹弓转折连接。
 * 数据来源：各任务公开轨道资料（NASA/JPL/ESA）。
 */
/**
 * 探测器真实任务航线（用于「查看航线」与「探测器之旅」）。
 *
 * 每个节点 = { au: 距日距离(AU), lon: 黄经(°), lat: 黄纬(°), label: 事件 }
 *
 * ⚠️ 重要约定（2026-12 修订）：
 *   · 节点**从发射场开始**。真实发射场分散在全球十几个场地，
 *     所以首节点的 lon/lat 各不相同 —— 这是「发射场」而不是某个汇集点。
 *     早期版本把 30 条航线全写成 lon:100, lat:0（虚构的"中国中部赤道点"），
 *     导致所有航迹从同一个像素点射出，看起来像"汇合"。
 *   · 本文件的 lon/lat 是**场景坐标**（与 planetPosition 同一套「场坐标系」），
 *     只用于画线；真实的天球方位请走 ephemeris.js。
 *   · 末节点 label 以「· 当前」或「· 终点」结尾，表示据此判定"现在在哪"。
 */
export const SPACECRAFT_ROUTES = {
  voyager1: [
    { au: 1.0081, lon: 251.4, lat: 12.2, label: '1977 发射' },
    { au: 5.2, lon: 210, lat: -5, label: '1979 飞掠木星' },
    { au: 9.5, lon: 255, lat: 8, label: '1980 飞掠土星' },
    { au: 40, lon: 300, lat: 25, label: '2004 越过日球层顶' },
    { au: 165, lon: 35, lat: 35, label: '2012 进入星际空间 · 当前' },
  ],
  voyager2: [
    { au: 1.0117, lon: 235.9, lat: 12.2, label: '1977 发射' },
    { au: 5.2, lon: 200, lat: 0, label: '1979 飞掠木星' },
    { au: 9.5, lon: 250, lat: 5, label: '1981 飞掠土星' },
    { au: 19.2, lon: 285, lat: -10, label: '1986 飞掠天王星' },
    { au: 30.1, lon: 310, lat: -20, label: '1989 飞掠海王星' },
    { au: 138, lon: 290, lat: -35, label: '2018 进入星际空间 · 当前' },
  ],
  newhorizons: [
    { au: 0.9839, lon: 27.5, lat: 12.2, label: '2006 发射' },
    { au: 5.2, lon: 230, lat: 0, label: '2007 飞掠木星' },
    { au: 32.9, lon: 235, lat: -5, label: '2015 飞掠冥王星' },
    { au: 43.4, lon: 250, lat: 5, label: '2019 飞掠阿罗柯斯' },
    { au: 57, lon: 215, lat: 5, label: '当前位置' },
  ],
  pioneer10: [
    { au: 1.014, lon: 223.7, lat: 12.2, label: '1972 发射' },
    { au: 5.2, lon: 205, lat: 0, label: '1973 飞掠木星' },
    { au: 40, lon: 260, lat: 10, label: '1983 越过海王星轨道' },
    { au: 132, lon: 287, lat: 12, label: '2003 失联 · 当前' },
  ],
  pioneer11: [
    { au: 1.0009, lon: 105.2, lat: 12.2, label: '1973 发射' },
    { au: 5.2, lon: 210, lat: 0, label: '1974 飞掠木星' },
    { au: 9.5, lon: 255, lat: 5, label: '1979 飞掠土星' },
    { au: 95, lon: 310, lat: 8, label: '当前位置' },
  ],
  bepicolombo: [
    { au: 0.9958, lon: 333.8, lat: 2.1, label: '2018 发射' },
    { au: 1.0, lon: 150, lat: 5, label: '2020 地球引力弹弓' },
    { au: 0.7, lon: 220, lat: 0, label: '2021 金星引力弹弓' },
    { au: 0.4, lon: 195, lat: 6, label: '飞向水星 · 当前' },
  ],
  juice: [
    { au: 1.0029, lon: 150.9, lat: 2.1, label: '2023 发射' },
    { au: 1.0, lon: 160, lat: 5, label: '2023 地球引力弹弓' },
    { au: 0.7, lon: 220, lat: 0, label: '2024 金星引力弹弓' },
    { au: 1.0, lon: 280, lat: 0, label: '2026 地球引力弹弓' },
    { au: 1.45, lon: 55, lat: -4, label: '飞往木星 · 当前' },
  ],
  europa_clipper: [
    { au: 0.9973, lon: 289.6, lat: 12.2, label: '2024 发射' },
    { au: 1.5, lon: 200, lat: 0, label: '2025 火星引力弹弓' },
    { au: 1.0, lon: 300, lat: 0, label: '2026 地球引力弹弓' },
    { au: 1.28, lon: 320, lat: 3, label: '飞往木卫二 · 当前' },
  ],
  psyche: [
    { au: 0.9978, lon: 287.9, lat: 12.2, label: '2023 发射' },
    { au: 1.0, lon: 180, lat: 0, label: '2024 地球引力弹弓' },
    { au: 2.0, lon: 145, lat: -5, label: '巡航 · 当前' },
    { au: 2.9, lon: 145, lat: -5, label: '2029 抵达灵神星（计划）' },
  ],
  lucy: [
    { au: 0.9968, lon: 291.3, lat: 12.2, label: '2021 发射' },
    { au: 1.0, lon: 170, lat: 5, label: '2022 地球引力弹弓' },
    { au: 2.6, lon: 25, lat: 12, label: '飞往特洛伊群 · 当前' },
  ],
  parker: [
    { au: 1.0133, lon: 227.8, lat: 12.2, label: '2018 发射' },
    { au: 0.7, lon: 220, lat: 0, label: '2018 金星引力弹弓' },
    { au: 0.046, lon: 180, lat: 3, label: '2024 近日点 610 万公里' },
    { au: 0.05, lon: 200, lat: 3, label: '当前位置' },
  ],
  solar_orbiter: [
    { au: 0.9867, lon: 49.2, lat: 12.2, label: '2020 发射' },
    { au: 0.7, lon: 210, lat: 0, label: '2020 金星引力弹弓' },
    { au: 0.28, lon: 190, lat: 5, label: '2022 最近日点' },
    { au: 0.72, lon: 300, lat: 5, label: '当前位置' },
  ],
  dawn: [
    { au: 1.0024, lon: 272.2, lat: 12.2, label: '2007 发射' },
    { au: 2.3, lon: 150, lat: 5, label: '2011 灶神星轨道' },
    { au: 2.77, lon: 200, lat: 8, label: '2015 谷神星轨道' },
  ],
  juno: [
    { au: 1.0145, lon: 220.9, lat: 12.2, label: '2011 发射' },
    { au: 5.2, lon: 210, lat: 0, label: '2016 进入木星轨道' },
    { au: 5.2, lon: 200, lat: 5, label: '当前位置' },
  ],
  cassini: [
    { au: 0.997, lon: 290.5, lat: 12.2, label: '1997 发射' },
    { au: 0.7, lon: 220, lat: 0, label: '1998 金星引力弹弓' },
    { au: 1.0, lon: 300, lat: 0, label: '1999 地球引力弹弓' },
    { au: 5.2, lon: 200, lat: 0, label: '2000 飞掠木星' },
    { au: 9.5, lon: 250, lat: 5, label: '2004 进入土星轨道' },
    { au: 9.55, lon: 250, lat: 5, label: '2017 坠入土星 · 终点' },
  ],
  galileo: [
    { au: 0.9962, lon: 293.5, lat: 12.2, label: '1989 发射' },
    { au: 0.7, lon: 220, lat: 0, label: '1990 金星飞掠' },
    { au: 1.0, lon: 300, lat: 0, label: '1990 地球飞掠' },
    { au: 1.6, lon: 30, lat: 5, label: '1993 飞掠小行星艾达' },
    { au: 5.2, lon: 200, lat: 0, label: '1995 进入木星轨道' },
    { au: 5.05, lon: 205, lat: 5, label: '2003 任务结束 · 当前' },
  ],
  mariner2: [
    { au: 1.0103, lon: 242.5, lat: 12.2, label: '1962 发射' },
    { au: 0.72, lon: 220, lat: 0, label: '1962 飞掠金星' },
  ],
  mars2020: [
    { au: 1.0152, lon: 215.8, lat: 12.2, label: '2020 发射' },
    { au: 1.52, lon: 200, lat: 5, label: '2021 着陆火星' },
  ],
  chandrayaan: [
    { au: 1.0165, lon: 14, lat: 5.5, label: '2023 发射' },
    { au: 1.0, lon: 180, lat: 10, label: '2023 进入月球轨道' },
    { au: 1.0, lon: 270, lat: -30, label: '2023 月球南极着陆' },
  ],
  change5: [
    { au: 0.9874, lon: 179.1, lat: 8.1, label: '2020 发射' },
    { au: 1.0, lon: 300, lat: 5, label: '2020 月球采样' },
    { au: 1.0, lon: 120, lat: 0, label: '2020 返回地球' },
  ],
  hayabusa2: [
    { au: 0.9858, lon: 222.9, lat: 13.1, label: '2014 发射' },
    { au: 1.4, lon: 250, lat: 5, label: '2018 抵达龙宫' },
    { au: 1.0, lon: 290, lat: 0, label: '2020 返回地球' },
    { au: 1.42, lon: 335, lat: -3, label: '2026 延伸任务 · 当前' },
  ],
  osirisrex: [
    { au: 1.0074, lon: 254.3, lat: 12.2, label: '2016 发射' },
    { au: 1.2, lon: 280, lat: 5, label: '2018 抵达贝努埃' },
    { au: 1.0, lon: 85, lat: 0, label: '2023 样品返回地球' },
    { au: 1.75, lon: 70, lat: -2, label: '2029 目标阿波菲斯 · 当前' },
  ],
  // ── 着陆 / 巡视类：航线以「抵达目标天体」为终点 ────────────
  change4: [
    { au: 0.9851, lon: 191.8, lat: 12, label: '2018 发射' },
    { au: 1.0, lon: 180, lat: 10, label: '2018 进入月球轨道' },
    { au: 1.0, lon: 270, lat: -20, label: '2019 月球背面着陆' },
  ],
  apollo11: [
    { au: 1.0164, lon: 202.5, lat: 12.2, label: '1969 发射' },
    { au: 1.0, lon: 160, lat: 5, label: '1969 进入月球轨道' },
    { au: 1.0, lon: 250, lat: 0, label: '1969 静海着陆' },
  ],
  tianwen1: [
    { au: 1.0159, lon: 58.5, lat: 8.1, label: '2020 发射' },
    { au: 1.4, lon: 160, lat: 2, label: '2021 地火转移' },
    { au: 1.52, lon: 200, lat: 5, label: '2021 火星乌托邦平原着陆' },
  ],
  curiosity: [
    { au: 0.987, lon: 332, lat: 12.2, label: '2011 发射' },
    { au: 1.52, lon: 220, lat: 5, label: '2012 盖尔撞击坑着陆' },
  ],
  opportunity: [
    { au: 1.0167, lon: 193.2, lat: 12.2, label: '2003 发射' },
    { au: 1.2, lon: 200, lat: -5, label: '2004 地火转移' },
    { au: 1.52, lon: 230, lat: -2, label: '2004 子午线高原着陆' },
  ],
  insight: [
    { au: 1.0086, lon: 78.2, lat: 15.3, label: '2018 发射' },
    { au: 1.52, lon: 190, lat: 3, label: '2018 火星着陆' },
  ],
  vega1: [
    { au: 0.9842, lon: 174.9, lat: 22.3, label: '1984 发射' },
    { au: 0.72, lon: 130, lat: 2, label: '1985 释放金星着陆器' },
    { au: 1.0, lon: 180, lat: 5, label: '1986 地球引力弹弓' },
    { au: 2.1, lon: 300, lat: 4, label: '1986 飞掠哈雷彗星' },
  ],
  newview2: [
    { au: 1.0, lon: 100, lat: 0, label: '规划中' },
    { au: 3.4, lon: 265, lat: -8, label: '柯伊伯带（概念）' },
  ],
};
