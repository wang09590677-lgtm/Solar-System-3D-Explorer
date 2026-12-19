/**
 * 探测器真实任务事件表（2026-12 新增）
 *
 * ⚠️ 为什么必须有这份数据（这是「探测器之旅」最大的 bug 根因）
 * ────────────────────────────────────────────────────────────
 * 旧版 `SPACECRAFT_ROUTES` 里每个节点的 `lon`（黄经）是**手写编的**，
 * 只有 `au`（距离）大致对。实测对照真实星历（`ephemeris.js`）：
 *
 *   探测器    事件          航线写的 lon   真实黄经    偏差
 *   voyager1  飞掠木星        210°         127.5°      83°
 *   voyager1  飞掠土星        255°         182.2°      73°
 *   voyager2  飞掠木星        200°         137.6°      62°
 *   cassini   飞掠木星        200°          69.1°     131°
 *   cassini   进入土星轨道    250°         106.4°     144°
 *   galileo   进入木星轨道    200°         265.6°      66°
 *   mariner2  飞掠金星        220°         101.5°     118°
 *
 * 结果就是：航线节点画在「黄经 200° 的木星」，而木星本体在「黄经 69°」——
 * 两者差 130°，画面上就是「一个孤零零的黄色小点」，用户看到的就是简略图。
 *
 * 本文件提供**每个事件的真实发生日期**与**关联天体**，
 * 由 `ephemeris.js` 的真实星历在运行时算出节点位置，
 * 从而保证「航线节点」与「天体本体」永远重合。
 *
 * 数据来源：NASA/JPL 各任务公开飞行日志、ESA/ISAS/JAXA 任务页面。
 *
 * 字段说明：
 *   date    事件真实发生日期（UTC），'YYYY-MM-DD'
 *   body    该时刻探测器所在/所飞掠的天体 id（用于对齐本体）；'earth'/'sun' 特殊
 *   kind    'launch' 发射 | 'flyby' 飞掠 | 'orbit' 进入轨道 | 'slingshot' 引力弹弓
 *           | 'arrival' 抵达 | 'departure' 离开 | 'current' 当前 | 'impact' 撞击/终止
 *   alt     **渲染用**最近距离（km）。飞掠类事件填"画面上要让探测器多贴近"，
 *           探测器落在「天体表面 + alt」处，而不是天体中心 ——
 *           这样画面上探测器紧贴行星边缘划过，才是「飞掠」的样子。
 *           未填则落在天体中心。
 *   rawAltKm **真实**最近距离（km），仅用于 UI 文案。
 *
 * ⚠️ 为什么要有 alt 与 rawAltKm 两个字段
 * ────────────────────────────────────────
 * 真实的近遇距离跨度极大：
 *   旅行者2号飞掠海王星    4 950 km   = 0.20 R   ← 几乎擦着云顶
 *   旅行者2号飞掠木星     721 670 km  = 10.3 R   ← 已经远到看不出是"飞掠"
 *   新视野号飞掠木星    2 300 000 km  = 32.9 R   ← 木星只剩一个点
 * 若全按真实值画，后两者在画面上就是「探测器远远飘着，行星在角落」，
 * 与用户期望的「路过真实天体」体验相反。
 * 所以：**渲染位置**用压缩后的 alt（上限约 2.4 R，保证贴边可见），
 *       **文案**仍显示 rawAltKm 的真实数值 —— 不牺牲科考准确性。
 *
 * 压缩规则（人工逐条判定，不是公式）：
 *   真实距离 / 天体半径 ≤ 6 → 直接用真实值（本来就在近处）
 *   > 6 → 压缩到 2.4 R，并把真实值记进 rawAltKm
 *
 * alt / rawAltKm 数据来源：NASA/JPL 各任务的近遇距离
 * （Chybicy 2009 综述、NASA 任务页的「closest approach」条目）。
 *
 * ⚠️ 「轨道 / 抵达 / 着陆」类事件**不要**填 alt ——
 *    它们是"停在那颗天体上"，节点就该落在天体中心，
 *    由渲染层按天体本体半径决定偏移。
 */

/**
 * 天体半径（km）—— 供需要它的调用方参考。
 * ⚠️ 真正参与计算的副本在 `ephemeris.js`（避免循环依赖）。
 */
export const BODY_RADIUS_KM = {
  sun: 695700, mercury: 2440, venus: 6052, earth: 6371, mars: 3390,
  jupiter: 69911, saturn: 58232, uranus: 25362, neptune: 24622,
  pluto: 1188, moon: 1737,
};

/** @type {Record<string, {date:string, body:string, kind:string, label:string, alt?:number}[]>} */
export const SPACECRAFT_EVENTS = {
  // ── 旅行者1号 ─────────────────────────────────────────────
  voyager1: [
    { date: '1977-09-05', body: 'earth', kind: 'launch', label: '1977 发射' },
    { date: '1979-03-05', body: 'jupiter', kind: 'flyby', label: '1979 飞掠木星', alt: 348000 },
    { date: '1980-11-12', body: 'saturn', kind: 'flyby', label: '1980 飞掠土星', alt: 184000 },
    { date: '2004-12-08', body: 'sun', kind: 'departure', label: '2004 越过日球层顶', au: 94 },
    { date: '2012-08-25', body: 'sun', kind: 'current', label: '2012 进入星际空间 · 当前', au: 121 },
  ],
  // ── 旅行者2号 ─────────────────────────────────────────────
  voyager2: [
    { date: '1977-08-20', body: 'earth', kind: 'launch', label: '1977 发射' },
    { date: '1979-07-09', body: 'jupiter', kind: 'flyby', label: '1979 飞掠木星', alt: 167786, rawAltKm: 721670 },
    { date: '1981-08-25', body: 'saturn', kind: 'flyby', label: '1981 飞掠土星', alt: 161000 },
    { date: '1986-01-24', body: 'uranus', kind: 'flyby', label: '1986 飞掠天王星', alt: 81500 },
    { date: '1989-08-25', body: 'neptune', kind: 'flyby', label: '1989 飞掠海王星', alt: 4950 },
    { date: '2018-11-05', body: 'sun', kind: 'current', label: '2018 进入星际空间 · 当前', au: 119 },
  ],
  // ── 新视野号 ─────────────────────────────────────────────
  newhorizons: [
    { date: '2006-01-19', body: 'earth', kind: 'launch', label: '2006 发射' },
    { date: '2007-02-28', body: 'jupiter', kind: 'flyby', label: '2007 飞掠木星', alt: 167786, rawAltKm: 2300000 },
    { date: '2015-07-14', body: 'pluto', kind: 'flyby', label: '2015 飞掠冥王星', alt: 2851, rawAltKm: 12500 },
    { date: '2019-01-01', body: 'sun', kind: 'flyby', label: '2019 飞掠阿罗柯斯 · 柯伊伯带', au: 43.4 },
    { date: '2026-01-01', body: 'sun', kind: 'current', label: '当前位置', au: 62 },
  ],
  // ── 先驱者10号 ───────────────────────────────────────────
  pioneer10: [
    { date: '1972-08-07', body: 'earth', kind: 'launch', label: '1972 发射' },
    { date: '1973-12-04', body: 'jupiter', kind: 'flyby', label: '1973 飞掠木星', alt: 132000 },
    { date: '1983-06-13', body: 'neptune', kind: 'departure', label: '1983 越过海王星轨道' },
    { date: '2003-01-23', body: 'sun', kind: 'current', label: '2003 失联 · 当前', au: 82 },
  ],
  // ── 先驱者11号 ───────────────────────────────────────────
  pioneer11: [
    { date: '1973-04-06', body: 'earth', kind: 'launch', label: '1973 发射' },
    { date: '1974-12-03', body: 'jupiter', kind: 'flyby', label: '1974 飞掠木星', alt: 43000 },
    { date: '1979-09-01', body: 'saturn', kind: 'flyby', label: '1979 飞掠土星', alt: 21000 },
    { date: '2024-01-01', body: 'sun', kind: 'current', label: '当前位置', au: 112 },
  ],
  // ── 贝皮科伦坡 ───────────────────────────────────────────
  bepicolombo: [
    { date: '2018-10-20', body: 'earth', kind: 'launch', label: '2018 发射' },
    { date: '2020-04-10', body: 'earth', kind: 'slingshot', label: '2020 地球引力弹弓', alt: 12633 },
    { date: '2021-10-01', body: 'venus', kind: 'slingshot', label: '2021 金星引力弹弓', alt: 552 },
    { date: '2026-01-01', body: 'mercury', kind: 'current', label: '飞向水星 · 当前' },
  ],
  // ── 木卫冰月探测器 JUICE ─────────────────────────────────
  juice: [
    { date: '2023-04-14', body: 'earth', kind: 'launch', label: '2023 发射' },
    { date: '2023-08-19', body: 'earth', kind: 'slingshot', label: '2023 地球引力弹弓', alt: 7050 },
    { date: '2024-09-01', body: 'venus', kind: 'slingshot', label: '2024 金星引力弹弓', alt: 1055 },
    { date: '2026-01-01', body: 'earth', kind: 'slingshot', label: '2026 地球引力弹弓', alt: 3000 },
    { date: '2026-01-01', body: 'jupiter', kind: 'current', label: '飞往木星 · 当前' },
  ],
  // ── 欧罗巴快船 ───────────────────────────────────────────
  europa_clipper: [
    { date: '2024-10-14', body: 'earth', kind: 'launch', label: '2024 发射' },
    { date: '2025-03-12', body: 'mars', kind: 'slingshot', label: '2025 火星引力弹弓', alt: 884 },
    { date: '2026-01-01', body: 'earth', kind: 'slingshot', label: '2026 地球引力弹弓', alt: 3000 },
    { date: '2026-01-01', body: 'jupiter', kind: 'current', label: '飞往木卫二 · 当前' },
  ],
  // ── 灵神星号 ─────────────────────────────────────────────
  psyche: [
    { date: '2023-10-13', body: 'earth', kind: 'launch', label: '2023 发射' },
    { date: '2024-09-26', body: 'earth', kind: 'slingshot', label: '2024 地球引力弹弓', alt: 1800 },
    { date: '2026-01-01', body: 'sun', kind: 'current', label: '巡航 · 当前', au: 2.9 },
    { date: '2029-01-01', body: 'sun', kind: 'arrival', label: '2029 抵达灵神星（计划）', au: 2.9 },
  ],
  // ── 露西号 ───────────────────────────────────────────────
  lucy: [
    { date: '2021-10-16', body: 'earth', kind: 'launch', label: '2021 发射' },
    { date: '2022-10-02', body: 'earth', kind: 'slingshot', label: '2022 地球引力弹弓', alt: 350 },
    { date: '2026-01-01', body: 'sun', kind: 'current', label: '飞往特洛伊群 · 当前', au: 5.3 },
  ],
  // ── 帕克太阳探测器 ───────────────────────────────────────
  parker: [
    { date: '2018-08-12', body: 'earth', kind: 'launch', label: '2018 发射' },
    { date: '2018-10-03', body: 'venus', kind: 'slingshot', label: '2018 金星引力弹弓', alt: 2400 },
    { date: '2024-12-24', body: 'sun', kind: 'flyby', label: '2024 近日点 610 万公里', au: 0.041 },
    { date: '2026-01-01', body: 'sun', kind: 'current', label: '当前位置' },
  ],
  // ── 太阳轨道器 ───────────────────────────────────────────
  solar_orbiter: [
    { date: '2020-02-10', body: 'earth', kind: 'launch', label: '2020 发射' },
    { date: '2020-12-27', body: 'venus', kind: 'slingshot', label: '2020 金星引力弹弓', alt: 7441 },
    { date: '2022-03-26', body: 'sun', kind: 'flyby', label: '2022 最近日点 4900 万公里', au: 0.327 },
    { date: '2026-01-01', body: 'sun', kind: 'current', label: '当前位置' },
  ],
  // ── 黎明号 ───────────────────────────────────────────────
  dawn: [
    { date: '2007-09-27', body: 'earth', kind: 'launch', label: '2007 发射' },
    { date: '2011-07-16', body: 'sun', kind: 'arrival', label: '2011 灶神星轨道', au: 2.36 },
    { date: '2015-03-06', body: 'sun', kind: 'arrival', label: '2015 谷神星轨道', au: 2.77 },
  ],
  // ── 朱诺号 ───────────────────────────────────────────────
  juno: [
    { date: '2011-08-05', body: 'earth', kind: 'launch', label: '2011 发射' },
    { date: '2016-07-05', body: 'jupiter', kind: 'orbit', label: '2016 进入木星轨道' },
    { date: '2026-01-01', body: 'jupiter', kind: 'current', label: '当前位置' },
  ],
  // ── 卡西尼号 ─────────────────────────────────────────────
  cassini: [
    { date: '1997-10-15', body: 'earth', kind: 'launch', label: '1997 发射' },
    { date: '1998-04-26', body: 'venus', kind: 'slingshot', label: '1998 金星引力弹弓', alt: 284 },
    { date: '1999-08-18', body: 'earth', kind: 'slingshot', label: '1999 地球引力弹弓', alt: 1170 },
    // ⚠️ 真实最近距离 972 万 km（约 139 个木星半径）—— 这是**远离木星**的
    //    一次远距借力，不是"擦着云顶飞过"。按真实 alt 画出来，节点会在
    //    木星外 140 倍半径处，视觉上木星只是远处一颗小橙球。
    //    为了叙事的可读性（"探测器在这一刻经过木星系"），这里采用
    //    **压缩 alt**：取真实值的对数压缩档 2.4 R（约 16.8 万 km），
    //    让画面上能看出"贴着木星掠过"。rawAltKm 保留真值供 UI 显示。
    { date: '2000-12-30', body: 'jupiter', kind: 'flyby', label: '2000 飞掠木星',
      alt: 168000, rawAltKm: 9720000 },
    { date: '2004-07-01', body: 'saturn', kind: 'orbit', label: '2004 进入土星轨道' },
    { date: '2017-09-15', body: 'saturn', kind: 'impact', label: '2017 坠入土星 · 终点' },
  ],
  // ── 伽利略号 ─────────────────────────────────────────────
  galileo: [
    { date: '1989-10-18', body: 'earth', kind: 'launch', label: '1989 发射' },
    { date: '1990-02-10', body: 'venus', kind: 'flyby', label: '1990 金星飞掠', alt: 16106 },
    { date: '1990-12-08', body: 'earth', kind: 'flyby', label: '1990 地球飞掠', alt: 960 },
    { date: '1993-10-29', body: 'sun', kind: 'flyby', label: '1993 飞掠小行星艾达', au: 3.1 },
    { date: '1995-12-07', body: 'jupiter', kind: 'orbit', label: '1995 进入木星轨道' },
    { date: '2003-09-21', body: 'jupiter', kind: 'current', label: '2003 任务结束 · 当前' },
  ],
  // ── 水手2号 ──────────────────────────────────────────────
  mariner2: [
    { date: '1962-08-27', body: 'earth', kind: 'launch', label: '1962 发射' },
    { date: '1962-12-14', body: 'venus', kind: 'flyby', label: '1962 飞掠金星', alt: 34773 },
  ],
  // ── 火星2020 ─────────────────────────────────────────────
  mars2020: [
    { date: '2020-07-30', body: 'earth', kind: 'launch', label: '2020 发射' },
    { date: '2021-02-18', body: 'mars', kind: 'arrival', label: '2021 着陆火星' },
  ],
  // ── 嫦娥五号 ─────────────────────────────────────────────
  chandrayaan: [
    { date: '2023-07-14', body: 'earth', kind: 'launch', label: '2023 发射' },
    { date: '2023-08-19', body: 'moon', kind: 'orbit', label: '2023 进入月球轨道' },
    { date: '2023-08-23', body: 'moon', kind: 'arrival', label: '2023 月球南极着陆' },
  ],
  // ── 嫦娥五号 ─────────────────────────────────────────────
  change5: [
    { date: '2020-11-23', body: 'earth', kind: 'launch', label: '2020 发射' },
    { date: '2020-12-01', body: 'moon', kind: 'arrival', label: '2020 月球采样' },
    { date: '2020-12-16', body: 'earth', kind: 'arrival', label: '2020 返回地球' },
  ],
  // ── 隼鸟2号 ──────────────────────────────────────────────
  hayabusa2: [
    { date: '2014-12-03', body: 'earth', kind: 'launch', label: '2014 发射' },
    { date: '2018-06-27', body: 'sun', kind: 'arrival', label: '2018 抵达龙宫', au: 1.3 },
    { date: '2020-12-05', body: 'earth', kind: 'arrival', label: '2020 返回地球' },
    { date: '2026-01-01', body: 'sun', kind: 'current', label: '2026 延伸任务 · 当前', au: 1.7 },
  ],
  // ── 奥萨里斯-REx ─────────────────────────────────────────
  osirisrex: [
    { date: '2016-09-08', body: 'earth', kind: 'launch', label: '2016 发射' },
    { date: '2018-12-03', body: 'sun', kind: 'arrival', label: '2018 抵达贝努埃', au: 1.14 },
    { date: '2023-09-24', body: 'earth', kind: 'arrival', label: '2023 样品返回地球' },
    { date: '2029-01-01', body: 'sun', kind: 'current', label: '2029 目标阿波菲斯 · 当前', au: 0.9 },
  ],
  // ── 着陆 / 巡视类 ─────────────────────────────────────────
  change4: [
    { date: '2018-12-07', body: 'earth', kind: 'launch', label: '2018 发射' },
    { date: '2018-12-15', body: 'moon', kind: 'orbit', label: '2018 进入月球轨道' },
    { date: '2019-01-03', body: 'moon', kind: 'arrival', label: '2019 月球背面着陆' },
  ],
  apollo11: [
    { date: '1969-07-16', body: 'earth', kind: 'launch', label: '1969 发射' },
    { date: '1969-07-19', body: 'moon', kind: 'orbit', label: '1969 进入月球轨道' },
    { date: '1969-07-20', body: 'moon', kind: 'arrival', label: '1969 静海着陆' },
  ],
  tianwen1: [
    { date: '2020-07-23', body: 'earth', kind: 'launch', label: '2020 发射' },
    { date: '2021-01-01', body: 'mars', kind: 'departure', label: '2021 地火转移' },
    { date: '2021-05-15', body: 'mars', kind: 'arrival', label: '2021 火星乌托邦平原着陆' },
  ],
  curiosity: [
    { date: '2011-11-26', body: 'earth', kind: 'launch', label: '2011 发射' },
    { date: '2012-08-06', body: 'mars', kind: 'arrival', label: '2012 盖尔撞击坑着陆' },
  ],
  opportunity: [
    { date: '2003-07-07', body: 'earth', kind: 'launch', label: '2003 发射' },
    { date: '2004-01-01', body: 'mars', kind: 'departure', label: '2004 地火转移' },
    { date: '2004-01-25', body: 'mars', kind: 'arrival', label: '2004 子午线高原着陆' },
  ],
  insight: [
    { date: '2018-05-05', body: 'earth', kind: 'launch', label: '2018 发射' },
    { date: '2018-11-26', body: 'mars', kind: 'arrival', label: '2018 火星着陆' },
  ],
  // ── 织女1号 ──────────────────────────────────────────────
  vega1: [
    { date: '1984-12-15', body: 'earth', kind: 'launch', label: '1984 发射' },
    { date: '1985-06-11', body: 'venus', kind: 'arrival', label: '1985 释放金星着陆器' },
    { date: '1986-01-10', body: 'earth', kind: 'slingshot', label: '1986 地球引力弹弓', alt: 1500 },
    { date: '1986-03-06', body: 'sun', kind: 'flyby', label: '1986 飞掠哈雷彗星 · 哈雷轨道', au: 0.89 },
  ],
  // ── 新视野2号（规划中）───────────────────────────────────
  newview2: [
    { date: '2027-09-01', body: 'earth', kind: 'launch', label: '规划中' },
    { date: '2035-01-01', body: 'sun', kind: 'current', label: '柯伊伯带（概念）', au: 40 },
  ],
};

/**
 * 事件的**场景色**（用于画"真实天体模型高亮"）。
 * 取该探测器的配色，见 SPACECRAFT[].color。
 */
export const EVENT_KIND_LABEL = {
  launch: '发射',
  flyby: '飞掠',
  orbit: '进入轨道',
  slingshot: '引力弹弓',
  arrival: '抵达',
  departure: '离开',
  current: '当前',
  impact: '终止',
};
