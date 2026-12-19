/**
 * 探测器三维模型
 *
 * 依据 NASA/JPL 公开的结构图与实物照片，用基础几何体还原可辨识的外形。
 * 每个构建函数返回一个 THREE.Group，基准尺寸约 2~3 场景单位，
 * 与原先的八面体标记（直径 2）兼容，因此远景缩放逻辑无需改动。
 *
 * 参考图：
 *   textures/probes/reference/voyager-instruments.jpg  PIA22915 旅行者仪器标注图
 *   textures/probes/reference/voyager-model.jpg        PIA14111 旅行者模型
 *   textures/probes/reference/cassini-assembly.jpg     PIA04603 卡西尼装配实拍
 *   textures/probes/reference/perseverance-top.jpg     PIA23924 毅力号实物俯视
 */
import * as THREE from 'three';

/* 共享材质。加微弱自发光，保证远离太阳时仍能看到结构轮廓。 */
//
// ⚠️⚠️ 材质亮度必须压住（2026-12-01 实测）：
//
//   场景的太阳光强度是 3.6（PointLight，distance=0 → 不衰减），
//   配合 ACESFilmic + exposure 1.05，**任何浅色物体都会过曝成纯白**。
//   探测器模型最外层是 #dfe3e8 的天线盘（radius 1.2，最大部件）——
//   在 3.6 倍光下渲染成一团 235px 的白球，把正在飞掠的木星整个盖住，
//   用户看到的正是「临时画出来的黄色简略图」。
//
//   ⇒ 浅色部件整体压暗到 0.55~0.62 区间（金属白仍是白，但不再爆掉），
//     emissive 也调低（自发光会叠加在受光上，是过曝的第二来源）。
const M = {
  dish: new THREE.MeshStandardMaterial({
    color: 0x767c84, metalness: 0.55, roughness: 0.45,
    side: THREE.DoubleSide, emissive: 0x15181c,
  }),
  white: new THREE.MeshStandardMaterial({
    color: 0x6e747c, metalness: 0.34, roughness: 0.58, emissive: 0x131519,
  }),
  silver: new THREE.MeshStandardMaterial({
    color: 0x5b6068, metalness: 0.74, roughness: 0.38, emissive: 0x101215,
  }),
  gold: new THREE.MeshStandardMaterial({
    color: 0x9c6f1c, metalness: 0.8, roughness: 0.4, emissive: 0x181004,
  }),
  goldBright: new THREE.MeshStandardMaterial({
    color: 0xb0822c, metalness: 0.84, roughness: 0.32, emissive: 0x1c1406,
  }),
  dark: new THREE.MeshStandardMaterial({
    color: 0x24272d, metalness: 0.55, roughness: 0.58, emissive: 0x08090b,
  }),
  black: new THREE.MeshStandardMaterial({
    color: 0x16181c, metalness: 0.4, roughness: 0.72, emissive: 0x050607,
  }),
  wheel: new THREE.MeshStandardMaterial({
    color: 0x6e737a, metalness: 0.7, roughness: 0.44, emissive: 0x101215,
  }),
  rust: new THREE.MeshStandardMaterial({
    color: 0x744427, metalness: 0.3, roughness: 0.78, emissive: 0x0d0703,
  }),
  panel: new THREE.MeshStandardMaterial({
    color: 0x141f3a, metalness: 0.44, roughness: 0.44,
    side: THREE.DoubleSide, emissive: 0x080e1c,
  }),
  heat: new THREE.MeshStandardMaterial({
    color: 0x201e1b, metalness: 0.18, roughness: 0.93, emissive: 0x080807,
  }),
};

const UP = new THREE.Vector3(0, 1, 0);

/** 两点之间的细杆（用于桁架、伸杆、摇臂） */
function bar(a, b, r, mat, seg = 8) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), mat);
  m.position.copy(va).add(vb).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UP, vb.sub(va).normalize());
  return m;
}

/** 抛物面天线碟：center 在原点，开口朝 +Y，边缘在 y = depth */
function dish(radius, depth, mat, seg = 48) {
  const pts = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    pts.push(new THREE.Vector2(radius * t, depth * t * t));
  }
  const g = new THREE.LatheGeometry(pts, seg);
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

function addBox(g, w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  g.add(m);
  return m;
}

function addCyl(g, rt, rb, h, mat, x, y, z, seg = 16) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z);
  g.add(m);
  return m;
}

/**
 * 旅行者 1 / 2 号
 *
 * 特征：直径 3.7m 的高增益抛物面天线、十边形电子舱、
 * 一根很长的磁强计伸杆、三台 RTG 核电池、科学仪器吊舱。
 */
function makeVoyager() {
  const g = new THREE.Group();

  // 高增益天线：开口朝 +Z
  const antenna = dish(1.15, 0.32, M.dish);
  antenna.rotation.x = Math.PI / 2;
  g.add(antenna);
  // 碟背支撑锥
  const back = new THREE.Mesh(new THREE.ConeGeometry(1.15, 0.3, 48, 1, true), M.silver);
  back.rotation.x = -Math.PI / 2;
  back.position.z = -0.15;
  g.add(back);
  // 馈源喇叭
  g.add(bar([0, 0, 0.02], [0, 0, 0.6], 0.018, M.dark));
  const feed = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.16, 12), M.goldBright);
  feed.rotation.x = -Math.PI / 2;
  feed.position.z = 0.62;
  g.add(feed);

  // 十边形电子设备舱（旅行者的标志性多边形总线）
  const bus = addCyl(g, 0.44, 0.44, 0.5, M.dark, 0, -0.28, -0.38, 10);
  bus.rotation.x = Math.PI / 2;
  addBox(g, 0.34, 0.26, 0.18, M.gold, 0, -0.02, -0.55);
  // 镀金唱片（贴在舱体侧面）
  const record = addCyl(g, 0.13, 0.13, 0.025, M.goldBright, -0.45, -0.28, -0.38, 24);
  record.rotation.z = Math.PI / 2;

  // 三台 RTG：碟后下方成组
  for (let i = 0; i < 3; i++) {
    const rtg = addCyl(g, 0.105, 0.105, 0.48, M.silver,
      0.52 + i * 0.25, -0.42, -0.45, 12);
    rtg.rotation.x = Math.PI / 2;
  }

  // 磁强计伸杆（真实长度约 11m，此处按比例压缩）
  g.add(bar([-0.4, -0.2, -0.5], [-2.15, 0.62, -1.35], 0.018, M.silver));
  addBox(g, 0.14, 0.1, 0.1, M.dark, -2.16, 0.63, -1.36);

  // 科学仪器吊舱与桁架
  g.add(bar([0.4, -0.12, -0.45], [1.36, 0.16, -0.66], 0.025, M.silver));
  addBox(g, 0.34, 0.28, 0.3, M.dark, 1.4, 0.17, -0.68);
  const cylInst = addCyl(g, 0.15, 0.15, 0.22, M.gold, 1.62, 0.1, -0.72, 12);
  cylInst.rotation.z = Math.PI / 2;
  addBox(g, 0.2, 0.18, 0.2, M.silver, 1.05, 0.42, -0.6);

  // 等离子体波天线（两根极细长杆）
  g.add(bar([0, -0.5, -0.4], [-1.9, -1.05, -1.6], 0.008, M.silver, 6));
  g.add(bar([0, -0.5, -0.4], [-1.25, -1.45, -1.25], 0.008, M.silver, 6));

  return g;
}

/**
 * 卡西尼号
 *
 * 特征：顶部白色高增益天线、贴满金色多层隔热膜的八边形主体、
 * 下方连接的惠更斯着陆器（金色锥形罩）、两侧 RTG 与磁强计杆。
 */
function makeCassini() {
  const g = new THREE.Group();

  // 顶部高增益天线
  const antenna = dish(1.12, 0.28, M.dish);
  antenna.rotation.x = Math.PI / 2;
  antenna.position.set(0, 0.6, 0);
  g.add(antenna);
  const back = new THREE.Mesh(new THREE.ConeGeometry(1.12, 0.26, 48, 1, true), M.white);
  back.rotation.x = -Math.PI / 2;
  back.position.set(0, 0.6, -0.13);
  g.add(back);
  // 天线馈源
  g.add(bar([0, 0.6, 0], [0, 0.98, 0], 0.02, M.silver));
  const feed = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.18, 12), M.goldBright);
  feed.position.set(0, 1.06, 0);
  g.add(feed);
  // 支撑天线的三脚架
  for (const [x, z] of [[-0.42, -0.2], [0.42, -0.2], [0, 0.42]]) {
    g.add(bar([x * 0.7, 0.05, z * 0.7], [x, 0.58, z], 0.022, M.silver));
  }

  // 八边形主体（金色 MLI 隔热毯）
  const bus = addCyl(g, 0.6, 0.64, 0.72, M.gold, 0, -0.22, -0.04, 8);
  bus.rotation.y = Math.PI / 8;
  addBox(g, 0.52, 0.34, 0.16, M.goldBright, 0, -0.06, 0.59);
  addBox(g, 0.16, 0.3, 0.16, M.silver, -0.62, -0.2, -0.02);
  addBox(g, 0.16, 0.3, 0.16, M.silver, 0.62, -0.2, -0.02);

  // 惠更斯着陆器：金色锥形防热罩 + 底部环形结构
  const huygens = new THREE.Mesh(new THREE.ConeGeometry(0.52, 0.62, 28), M.gold);
  huygens.rotation.z = Math.PI;
  huygens.position.set(0, -0.88, -0.04);
  g.add(huygens);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.035, 8, 28), M.silver);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(0, -1.18, -0.04);
  g.add(ring);

  // 两侧RTG与仪器臂
  for (const s of [-1, 1]) {
    const rtg = addCyl(g, 0.11, 0.11, 0.44, M.silver, s * 0.82, -0.3, -0.28, 12);
    rtg.rotation.x = Math.PI / 2;
    g.add(bar([s * 0.55, -0.18, -0.1], [s * 0.82, -0.3, -0.28], 0.03, M.silver));
  }
  g.add(bar([0.3, -0.5, 0.2], [1.38, -0.62, 0.5], 0.025, M.silver));
  addBox(g, 0.28, 0.22, 0.24, M.dark, 1.42, -0.63, 0.52);
  // 磁强计杆
  g.add(bar([-0.5, -0.35, -0.2], [-1.9, -0.7, -1.15], 0.016, M.silver));
  addBox(g, 0.12, 0.09, 0.09, M.dark, -1.91, -0.71, -1.16);

  return g;
}

/**
 * 毅力号火星车
 *
 * 特征：六个独立车轮 + 摇臂转向架、扁平车身、双相机桅杆、
 * 前端采样机械臂、后部 RTG，顶部搭载天际号小直升机。
 */
function makePerseverance() {
  return makeRover({
    body: M.white, deck: M.silver, bodyW: 1.35, bodyH: 0.4, bodyD: 0.9,
    wheels: 6, wheelR: 0.24, mastH: 1.08, mastX: 0.4,
    arm: true, rtg: true, helicopter: true, goldBox: true,
  });
}

/**
 * ⭐ 通用火星车（2026-12-09 新增，从毅力号抽出）
 *
 * 「好奇号 / 机遇号 / 祝融号」都是「六轮摇臂转向架 + 桅杆相机 + 机械臂」
 * 这一构型，用配置区分外形与配色：
 *   · 好奇号     —— 与毅力号几乎同构，浅灰车体、无直升机、核电池
 *   · 机遇号     —— 车身更小更扁平、太阳能板甲板、金色隔热膜
 *   · 祝融号     —— 四片蝴蝶形太阳能板、车身方正、桅杆较矮
 *
 * 参数：
 *   body/deck/goldMat  三种主色
 *   bodyW/H/D          车体尺寸
 *   wheels, wheelR     车轮数量与半径
 *   mastX, mastH       桅杆位置与高度（相对车体中心）
 *   arm                是否有采样机械臂
 *   rtg                是否尾部有圆柱形核电池（好奇号/毅力号）
 *   solarWings         是否有四片太阳能翼（祝融号）
 *   helicopter         是否带小直升机（毅力号独有）
 */
function makeRover(cfg) {
  const g = new THREE.Group();
  const { bodyW: W = 1.35, bodyH: H = 0.4, bodyD: D = 0.9 } = cfg;
  const wheelR = cfg.wheelR || 0.24;
  const axleY = -H * 0.5 - wheelR * 0.62;
  const halfW = W * 0.5;
  const halfD = D * 0.5;

  // 车身与甲板
  addBox(g, W, H, D, cfg.body || M.white, 0, 0, 0);
  addBox(g, W * 0.83, 0.1, D * 0.84, cfg.deck || M.silver, 0, H * 0.5 + 0.05, 0);
  // 前端设备箱（金色隔热膜）
  if (cfg.goldBox) addBox(g, W * 0.3, 0.14, D * 0.55, M.gold, -W * 0.31, H * 0.5 + 0.13, 0);

  // ── 车轮：每侧 2 或 3 个 ──
  const perSide = cfg.wheels === 4 ? 2 : 3;
  const xs = perSide === 3
    ? [-W * 0.62, 0, W * 0.62]
    : [-W * 0.42, W * 0.42];
  const zs = [-halfD * 1.51, halfD * 1.51];
  for (const x of xs) {
    for (const z of zs) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(wheelR, wheelR, 0.15, 20), M.wheel);
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(x, axleY, z);
      g.add(wheel);
      const hub = addCyl(g, 0.075, 0.075, 0.17, M.dark, x, axleY, z, 12);
      hub.rotation.x = Math.PI / 2;
      // 轮辐（外侧画四根）
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 4;
        g.add(bar(
          [x - Math.cos(a) * wheelR * 0.83, axleY - Math.sin(a) * wheelR * 0.83, z + Math.sign(z) * 0.08],
          [x + Math.cos(a) * wheelR * 0.83, axleY + Math.sin(a) * wheelR * 0.83, z + Math.sign(z) * 0.08],
          0.012, M.silver, 6
        ));
      }
    }
  }
  // 摇臂转向架
  for (const z of zs.map(v => v * 0.81)) {
    for (const x of xs) {
      g.add(bar([x * 0.75, -H * 0.06, z], [x, axleY, z], 0.038, M.silver));
    }
    g.add(bar([0, -H * 0.06, z], [0, axleY, z], 0.033, M.silver));
  }

  // ── 桅杆 + 双相机头 ──
  const mx = cfg.mastX !== undefined ? cfg.mastX : W * 0.3;
  const mh = cfg.mastH || 1.0;
  g.add(bar([mx, H * 0.5, 0], [mx, mh, 0], 0.05, M.silver));
  addBox(g, 0.44, 0.19, 0.24, M.white, mx, mh + 0.08, 0);
  for (const z of [-0.09, 0.09]) {
    const lens = addCyl(g, 0.055, 0.055, 0.07, M.black, mx, mh + 0.08, z, 12);
    lens.rotation.x = Math.PI / 2;
  }
  // 桅杆顶的小气象杆
  g.add(bar([mx, mh + 0.18, 0], [mx, mh + 0.42, 0], 0.012, M.silver, 6));

  // ── 采样机械臂 ──
  if (cfg.arm) {
    g.add(bar([W * 0.5, H * 0.25, D * 0.24], [W * 0.76, H * 0.12, D * 0.5], 0.045, M.silver));
    g.add(bar([W * 0.76, H * 0.12, D * 0.5], [W * 1.01, -H * 0.3, D * 0.69], 0.035, M.silver));
    addBox(g, 0.18, 0.14, 0.18, M.dark, W * 1.04, -H * 0.35, D * 0.71);
  }

  // ── 尾部 RTG（圆柱 + 散热鳍片）──
  if (cfg.rtg) {
    const rtg = addCyl(g, 0.18, 0.18, 0.42, M.silver, -W * 0.58, H * 0.5, 0, 16);
    rtg.rotation.z = Math.PI / 2;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const fin = addBox(g, 0.02, 0.3, 0.34, M.silver,
        -W * 0.58, H * 0.5 + Math.cos(a) * 0.16, Math.sin(a) * 0.16);
      fin.rotation.x = a;
    }
  }

  // ── 四片「蝴蝶」太阳能翼（祝融号特征）──
  if (cfg.solarWings) {
    const ww = cfg.wingW || 0.62;
    const wh = cfg.wingH || 0.44;
    const places = [
      [-W * 0.34, H * 0.5 + 0.09, -D * 0.42, 0],
      [W * 0.34, H * 0.5 + 0.09, -D * 0.42, 0],
      [-W * 0.34, H * 0.5 + 0.09, D * 0.42, Math.PI],
      [W * 0.34, H * 0.5 + 0.09, D * 0.42, Math.PI],
    ];
    for (const [x, y, z, rot] of places) {
      const p = solarPanel(ww, wh);
      p.position.set(x, y, z + Math.sign(z) * wh * 0.55);
      p.rotation.x = rot;
      g.add(p);
    }
  }

  // ── 小直升机（毅力号独有）──
  if (cfg.helicopter) {
    addBox(g, 0.16, 0.14, 0.16, M.white, 0.15, H * 0.5 + 0.205, -0.18);
    g.add(bar([0.15, H * 0.5 + 0.135, -0.18], [0.15, H * 0.5 + 0.275, -0.18], 0.014, M.silver, 6));
    for (const [y, rot] of [[H * 0.5 + 0.30, 0], [H * 0.5 + 0.34, Math.PI / 2]]) {
      const blade = addBox(g, 0.72, 0.012, 0.035, M.dark, 0.15, y, -0.18);
      blade.rotation.y = rot;
    }
  }

  return g;
}

/**
 * 机遇号 / 勇气号：车身更小更扁平，六轮，甲板铺满太阳能板，
 * 桅杆较矮（这型没有核电池，靠太阳能）。
 */
function makeOpportunity() {
  return makeRover({
    body: M.silver, deck: M.panel, bodyW: 0.98, bodyH: 0.32, bodyD: 0.72,
    wheels: 6, wheelR: 0.19, mastH: 0.86, mastX: 0.24,
    arm: true, rtg: false, goldBox: true,
  });
}

/**
 * 好奇号：与毅力号同构（六轮 + 核电池 + 桅杆），但没有小直升机，
 * 车身略短、甲板设备更平。
 */
function makeCuriosity() {
  return makeRover({
    body: M.white, deck: M.silver, bodyW: 1.22, bodyH: 0.38, bodyD: 0.86,
    wheels: 6, wheelR: 0.23, mastH: 1.02, mastX: 0.36,
    arm: true, rtg: true, goldBox: false,
  });
}

/**
 * 祝融号：四片蝴蝶形太阳能翼、车身方正、桅杆较矮、六轮。
 */
function makeZhurong() {
  return makeRover({
    body: M.gold, deck: M.silver, bodyW: 0.92, bodyH: 0.34, bodyD: 0.76,
    wheels: 6, wheelR: 0.18, mastH: 0.72, mastX: 0.26,
    arm: false, rtg: false, solarWings: true, wingW: 0.6, wingH: 0.42,
  });
}

/**
 * 洞察号（InSight）火星着陆器
 *
 * 特征（与「好奇号/毅力号」这类火星车完全不同）：
 *   · 一个**固定的三脚平台**，不移动
 *   · 顶部一圈**圆形太阳能板**（这是它最显眼的标识，像一把伞）
 *   · 两根伸到地面的仪器臂：地震仪（SEIS）+ 热流探头（HP3）
 *   · 一根直立的相机桅杆
 */
function makeInsight() {
  const g = new THREE.Group();

  // 平台本体：十边形扁平舱
  addCyl(g, 0.62, 0.58, 0.34, M.white, 0, 0, 0, 10);
  addBox(g, 0.5, 0.06, 0.5, M.silver, 0, 0.2, 0);

  // ⭐ 顶部圆形太阳能板（两片半圆合起来，真实是两片「花瓣」展开）
  const ringR = 1.34;
  for (const side of [-1, 1]) {
    const shape = new THREE.Shape();
    shape.absarc(0, 0, ringR, -Math.PI / 2, Math.PI / 2, side < 0);
    shape.absarc(0, 0, ringR * 0.2, Math.PI / 2, -Math.PI / 2, side > 0);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.026, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    const p = new THREE.Mesh(geo, M.panel);
    p.position.y = 0.26;
    p.rotation.y = side < 0 ? Math.PI : 0;
    g.add(p);
    // 边缘铝框
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(ringR, 0.026, 8, 48, Math.PI), M.silver
    );
    rim.rotation.x = -Math.PI / 2;
    rim.rotation.z = side < 0 ? Math.PI : 0;
    rim.position.y = 0.272;
    g.add(rim);
  }
  // 中央支撑柱
  addCyl(g, 0.11, 0.11, 0.3, M.silver, 0, 0.16, 0, 10);

  // 三根着陆腿
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
    const dx = Math.cos(a), dz = Math.sin(a);
    g.add(bar([dx * 0.5, -0.14, dz * 0.5], [dx * 1.12, -0.86, dz * 1.12], 0.042, M.silver));
    addCyl(g, 0.1, 0.1, 0.05, M.silver, dx * 1.12, -0.88, dz * 1.12, 12);
    // 腿上的一小段隔热包裹
    g.add(bar([dx * 0.66, -0.34, dz * 0.66], [dx * 0.86, -0.6, dz * 0.86], 0.055, M.gold, 8));
  }

  // 相机桅杆（相机朝前）
  g.add(bar([-0.34, 0.2, 0.1], [-0.34, 0.72, 0.1], 0.028, M.silver));
  addBox(g, 0.16, 0.1, 0.12, M.dark, -0.34, 0.78, 0.1);

  // 仪器臂 A：地震仪（SEIS）放到地面 —— 一个圆顶 + 三根短脚
  g.add(bar([0.3, 0.0, 0.3], [0.82, -0.72, 0.86], 0.03, M.silver));
  const seis = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), M.silver);
  seis.position.set(0.86, -0.86, 0.9);
  seis.rotation.x = Math.PI;
  g.add(seis);
  addBox(g, 0.4, 0.05, 0.4, M.dark, 0.86, -0.83, 0.9);

  // 仪器臂 B：热流探头（HP3）打桩机构
  g.add(bar([-0.2, -0.02, 0.42], [-0.66, -0.7, 0.86], 0.028, M.silver));
  addBox(g, 0.14, 0.3, 0.14, M.gold, -0.68, -0.78, 0.9);

  return g;
}

/**
 * 阿波罗 11 号登月舱「鹰」（下降级留在月面）
 *
 * 特征：
 *   · **八角柱形下降级**，四面包着金色隔热膜（Kapton）
 *   · **四根带碟形足垫的长着陆腿**（撑得很开，是登月舱最显著的轮廓）
 *   · 顶部**四台姿控发动机组**
 *   · 上升级已经飞走 —— 只画留在月面的下降级，
 *     但保留一圈上升级底座的轮廓，避免看起来像个光秃秃的平台。
 */
function makeApolloLM() {
  const g = new THREE.Group();

  // 下降级：八角柱（上窄下宽，接近真实的锥台）
  addCyl(g, 0.46, 0.52, 0.5, M.gold, 0, 0, 0, 8);
  // 侧面的白色隔热板（真实是金色为主 + 少量银色）
  addBox(g, 0.72, 0.34, 0.06, M.goldBright, 0, 0, 0.5);
  addBox(g, 0.72, 0.34, 0.06, M.goldBright, 0, 0, -0.5);
  // 顶部接口环（上升级飞走后留下的圆形平台）
  addCyl(g, 0.3, 0.3, 0.08, M.silver, 0, 0.28, 0, 16);
  addCyl(g, 0.2, 0.2, 0.05, M.dark, 0, 0.34, 0, 16);

  // ⭐ 四根着陆腿：向外斜撑，末端有圆盘足垫
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const dx = Math.cos(a), dz = Math.sin(a);
    // 主撑杆
    g.add(bar([dx * 0.42, -0.18, dz * 0.42], [dx * 1.24, -1.02, dz * 1.24], 0.052, M.silver));
    // 斜撑（从舱体中部再拉一根，形成三角稳定结构）
    g.add(bar([dx * 0.34, 0.14, dz * 0.34], [dx * 0.92, -0.6, dz * 0.92], 0.032, M.silver));
    // 碟形足垫
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.16, 0.05, 16), M.silver);
    pad.position.set(dx * 1.26, -1.05, dz * 1.26);
    g.add(pad);
    // 腿上的梯子（其中一条腿真实有梯子，这里至少给出识别特征）
    if (i === 0) {
      for (let k = 0; k < 5; k++) {
        const t = 0.25 + k * 0.14;
        g.add(bar(
          [dx * (0.42 + t * 0.82), -0.18 - t * 0.84, dz * (0.42 + t * 0.82)],
          [dx * (0.42 + t * 0.82) + 0.1, -0.18 - t * 0.84, dz * (0.42 + t * 0.82)],
          0.014, M.silver, 6
        ));
      }
    }
  }

  // 四台姿控发动机组（顶部四角的小方块 + 喷口）
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const dx = Math.cos(a) * 0.44, dz = Math.sin(a) * 0.44;
    addBox(g, 0.16, 0.14, 0.16, M.dark, dx, 0.22, dz);
    const noz = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.1, 10), M.silver);
    noz.position.set(dx, 0.3, dz);
    g.add(noz);
  }

  // 舱体侧面的一个小型设备箱（真实下降级外侧挂着 ALSEP 实验包）
  addBox(g, 0.22, 0.18, 0.16, M.silver, 0.52, -0.08, 0.2);

  return g;
}



/* ───────── 通用部件与参数化模型 ───────── */

/** 一片太阳能板：银色框架 + 深蓝电池面 */
function solarPanel(w, h) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.BoxGeometry(w, 0.025, h), M.silver));
  const cells = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.95, h * 0.95), M.panel);
  cells.rotation.x = -Math.PI / 2;
  cells.position.y = 0.016;
  g.add(cells);
  return g;
}

/**
 * 通用太阳能轨道器：绝大多数行星探测器都是「中央舱 + 对称太阳能板 +
 * 高增益天线 + 可选 RTG / 伸杆」这一构型，用配置区分外形。
 */
function makeOrbiter(cfg) {
  const g = new THREE.Group();
  const R = cfg.busR || 0.36;
  const H = cfg.busH || 0.48;
  addCyl(g, R, R, H, cfg.gold ? M.gold : M.white, 0, 0, 0, cfg.sides || 8);
  addBox(g, R * 1.2, 0.12, R * 1.2, M.silver, 0, H / 2 + 0.06, 0);

  const panels = cfg.panels || 0;
  const arm = cfg.arm || (R + (cfg.panelW || 1.1) * 0.5 + 0.12);
  for (let i = 0; i < panels; i++) {
    const a = (i / panels) * Math.PI * 2 + (cfg.panelPhase || 0);
    const p = solarPanel(cfg.panelW || 1.1, cfg.panelH || 0.62);
    p.position.set(Math.cos(a) * arm, 0, Math.sin(a) * arm);
    p.rotation.y = -a;
    g.add(p);
    g.add(bar([Math.cos(a) * R * 0.7, 0, Math.sin(a) * R * 0.7],
      [Math.cos(a) * arm, 0, Math.sin(a) * arm], 0.028, M.silver));
  }

  if (cfg.dish) {
    const dy = cfg.dishY || 0.55;
    const d = dish(cfg.dish, cfg.dish * 0.26, M.dish);
    d.rotation.x = Math.PI / 2;
    d.position.y = dy;
    g.add(d);
    g.add(bar([0, R * 0.4, 0], [0, dy, 0], 0.025, M.silver));
  }
  if (cfg.rtg) {
    for (let i = 0; i < cfg.rtg; i++) {
      const r = addCyl(g, 0.085, 0.085, 0.34, M.silver,
        R + 0.12 + i * 0.19, -0.3, -0.18, 10);
      r.rotation.x = Math.PI / 2;
    }
  }
  if (cfg.booms) {
    for (let i = 0; i < cfg.booms; i++) {
      const a = (i / cfg.booms) * Math.PI * 2 + 0.6;
      g.add(bar([0, -0.15, 0],
        [Math.cos(a) * 1.5, -0.5 - i * 0.1, Math.sin(a) * 1.5], 0.012, M.silver, 6));
    }
  }
  return g;
}

/** 太阳探测器：正面大隔热盾 + 背面仪器舱与太阳能板 */
function makeSolarProbe(cfg) {
  const g = new THREE.Group();
  const R = cfg.shield || 0.9;
  const shield = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.045, 40), M.heat);
  shield.rotation.x = Math.PI / 2;
  shield.position.z = 0.32;
  g.add(shield);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(R, 0.025, 8, 40), M.silver);
  rim.position.z = 0.32;
  g.add(rim);
  addBox(g, 0.46, 0.38, 0.32, M.silver, 0, 0, -0.05);
  for (const s of [-1, 1]) {
    const p = solarPanel(cfg.panelW || 0.75, cfg.panelH || 0.45);
    p.position.set(s * (R + 0.15), -0.05, -0.12);
    g.add(p);
    g.add(bar([s * 0.2, 0, -0.05], [s * (R + 0.15), -0.05, -0.12], 0.025, M.silver));
  }
  const d = dish(0.32, 0.09, M.dish);
  d.rotation.x = Math.PI / 2;
  d.position.set(0, 0.42, -0.25);
  g.add(d);
  return g;
}

/** 月面/小行星着陆器：四条着陆腿 + 方形舱体 */
function makeLander(cfg) {
  const g = new THREE.Group();
  addBox(g, 0.72, 0.38, 0.72, cfg.gold ? M.gold : M.white, 0, 0, 0);
  addBox(g, 0.5, 0.08, 0.5, M.silver, 0, 0.23, 0);
  for (const x of [-0.36, 0.36]) {
    for (const z of [-0.36, 0.36]) {
      g.add(bar([x * 0.5, 0.1, z * 0.5], [x * 1.45, -0.52, z * 1.45], 0.035, M.silver));
      addCyl(g, 0.1, 0.1, 0.04, M.silver, x * 1.45, -0.54, z * 1.45, 12);
    }
  }
  if (cfg.mast) {
    g.add(bar([0, 0.25, 0], [0, 0.9, 0], 0.035, M.silver));
    addBox(g, 0.22, 0.12, 0.14, M.dark, 0, 0.95, 0);
  }
  if (cfg.capsule) {
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.42, 16), M.white);
    cap.position.y = 0.52;
    g.add(cap);
  }
  if (cfg.rover) {
    addBox(g, 0.3, 0.12, 0.22, M.gold, 0, 0.35, 0);
    for (const z of [-0.12, 0.12]) {
      const w = addCyl(g, 0.07, 0.07, 0.05, M.wheel, 0, 0.27, z, 12);
      w.rotation.x = Math.PI / 2;
    }
  }
  return g;
}

const BUILDERS = {
  voyager1: makeVoyager,
  voyager2: makeVoyager,
  cassini: makeCassini,
  mars2020: makePerseverance,
  newhorizons: () => makeOrbiter({ dish: 0.95, dishY: 0.45, rtg: 1, booms: 2, sides: 8 }),
  pioneer10: () => makeOrbiter({ dish: 1.05, dishY: 0.4, rtg: 4, booms: 3, sides: 6 }),
  pioneer11: () => makeOrbiter({ dish: 1.05, dishY: 0.4, rtg: 4, booms: 3, sides: 6 }),
  bepicolombo: () => makeOrbiter({ dish: 0.5, panels: 2, panelW: 1.0, panelH: 0.55, gold: true }),
  juice: () => makeOrbiter({ dish: 0.78, panels: 3, panelW: 1.15, panelH: 0.6, gold: true, arm: 1.15 }),
  europa_clipper: () => makeOrbiter({ dish: 0.72, panels: 2, panelW: 1.5, panelH: 0.75, arm: 1.35 }),
  psyche: () => makeOrbiter({ panels: 4, panelW: 1.3, panelH: 0.9, gold: true, arm: 1.05 }),
  lucy: () => makeOrbiter({ dish: 0.6, panels: 2, panelW: 1.3, panelH: 0.68, arm: 1.25 }),
  parker: () => makeSolarProbe({ shield: 0.92 }),
  solar_orbiter: () => makeSolarProbe({ shield: 0.72, panelW: 0.9, panelH: 0.55 }),
  dawn: () => makeOrbiter({ dish: 0.42, panels: 2, panelW: 1.15, panelH: 0.5, arm: 1.0 }),
  juno: () => makeOrbiter({ dish: 0.8, panels: 3, panelW: 1.5, panelH: 0.42, arm: 1.35, panelPhase: 0.3 }),
  galileo: () => makeOrbiter({ dish: 0.9, dishY: 0.5, rtg: 2, booms: 2, sides: 8 }),
  mariner2: () => makeOrbiter({ dish: 0.38, panels: 4, panelW: 0.68, panelH: 0.38, sides: 6, arm: 0.72 }),
  chandrayaan: () => makeLander({ mast: true, rover: true }),
  change5: () => makeLander({ gold: true, capsule: true }),
  hayabusa2: () => makeOrbiter({ dish: 0.48, panels: 2, panelW: 1.05, panelH: 0.58, booms: 1, arm: 1.0 }),
  osirisrex: () => makeOrbiter({ dish: 0.62, panels: 2, panelW: 1.2, panelH: 0.65, booms: 2, arm: 1.15 }),
  newview2: () => makeOrbiter({ dish: 0.95, dishY: 0.45, rtg: 1, booms: 2, sides: 8 }),

  // ── 着陆 / 巡视类（2026-12-09 补齐：原先只有八面体标记，放大后是个几何体）──
  //   嫦娥四号：着陆器 + 玉兔二号月球车（复用 lander 的 rover 分支）
  change4: () => makeLander({ gold: true, rover: true, mast: true }),
  //   阿波罗11号：登月舱下降级（四腿 + 八角金箔舱 + 足垫）
  apollo11: () => makeApolloLM(),
  //   天问一号 & 祝融号：着陆器 + 祝融号火星车（四片蝴蝶太阳能翼）
  tianwen1: () => {
    const g = new THREE.Group();
    const lander = makeLander({ gold: true, mast: true });
    lander.position.set(-0.62, 0, 0);
    lander.scale.setScalar(0.78);
    g.add(lander);
    const rover = makeZhurong();
    rover.position.set(0.72, -0.24, 0.1);
    rover.scale.setScalar(0.62);
    rover.rotation.y = -0.5;
    g.add(rover);
    return g;
  },
  //   好奇号 / 机遇号 / 洞察号
  curiosity: () => makeCuriosity(),
  opportunity: () => makeOpportunity(),
  insight: () => makeInsight(),
};

/**
 * 按探测器 id 构建三维模型。
 * 未做模型的探测器仍用场景里的通用八面体标记。
 * @param {string} id
 * @returns {THREE.Group|null}
 */
export function makeSpacecraftModel(id) {
  const build = BUILDERS[id];
  return build ? build() : null;
}
