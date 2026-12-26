/**
 * 神龙X 驾驶模式（主场景入口）
 *
 * 飞控 / 导航 / 相机 / HUD 在这里；模型本身的 PBR 质量、喷流特效、机械臂收放、
 * 能源舱分离对接、太阳翼收放全部由 src/shenlongx-detail.js 从原调试版继承。
 *
 * 驾驶方式：运载火箭送入近地轨道 → WASD 姿控平移、QE/RF/ZC 姿态、空格主发动机；
 * 目标下拉可飞往任意行星/卫星。自动航行：巡航转向时姿控联动、接近目标掉头反推制动，
 * 到达后切入临近圆轨道环绕（发动机维持 + 姿控微调），不撞向天体。
 * 机械臂沿用主场景 4 滑杆（用户认可），收放时序继承原调试版。
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/GLTFLoader.js';
import { PLANETS, MOONS } from './data.js';
import { ShenlongXDetail } from './shenlongx-detail.js';
import { lang } from './i18n.js';
import { showProgress, nextPaint } from './progress.js';

const SHIP_MODEL = 'models/shenlongx.glb';
// 观测模式地球半径 3.0（直径 6），月球 r≈1.74。
// 神龙X（X-37B 级 ≈ 9m）远小于任何天体；取跨度 0.06：
//   地球直径的 1%、月球直径的 1.7%、ISS 跨度的 1/3 —— 相对天体永远「巨大」。
// 相机随 SHIP_SPAN 等比缩放，屏幕上仍能看清全身。
const SHIP_SPAN = 0.06;
// ⭐ 飞行动力学（2026-12-16 用户要求「推力恒定 → 加速度恒定 → 速度线性增大」）：
//   · 姿控平移推进器（WASD）：恒定加速度，速度随时间线性增大；松开后惯性保持
//     （太空中没有阻力，不再乘任何阻尼衰减）。
//   · 主发动机（空格）：同样恒定加速度，速度线性增大；熄火后速度保持。
//   · 姿控转向（Q/E/R/F/Z/C）：恒定角加速度，角速度线性增大；松开后姿控
//     反向点火、以同样的恒定角加速度线性制动到 0（不是瞬时停）。
//   · 引力：进入天体引力范围后叠加牛顿引力加速度 a = -μ·r̂ / r²。
// ⭐ 2026-12-19 用户要求「加速过猛」：主发动机降到原来的 1/4，
//    姿控推进器（平移 + 转向同属 RCS）降到原来的 1/3。
const RCS_ACC = 0.55 / 3;   // 姿控平移推进器加速度（u/s²）≈ 0.1833
const MAIN_ACC = 2.4 / 4;   // 主发动机加速度（u/s²）= 0.6
const ROT_ACC = 1.15 / 3;   // 姿控转向角加速度（rad/s²）≈ 0.3833
// 引力范围 = K × 天体观测半径（超出范围不再施加该天体引力）
const GRAV_RANGE_K = 12;
// 太阳表面引力（u/s²）：观测模式把行星轨道压进太阳渲染半径内（水星轨道 65 < 太阳 r=82），
// 若按真实 g 比缩放，地球轨道处就会被太阳直接拽走 ⇒ 太阳引力只在贴近日面（1.35 R☉）内生效。
const SUN_SURF_G = 2.0;
const EARTH_MASS = 5.97;       // ×10²⁴ kg
const EARTH_RADIUS_KM = 6371;
// data.js 里只有行星/太阳带 mass；卫星与矮行星的真实质量表（×10²⁴ kg）
const BODY_MASS = {
  moon: 0.0735, phobos: 1.07e-5, deimos: 1.48e-6,
  io: 0.0893, europa: 0.0480, ganymede: 0.1482, callisto: 0.1076, amalthea: 2.08e-6,
  titan: 0.1345, rhea: 0.00231, enceladus: 0.000108, iapetus: 0.00181,
  dione: 0.00110, tethys: 0.000617, mimas: 3.75e-5,
  titania: 0.000353, oberon: 0.000301, ariel: 0.000135, umbriel: 0.000117, miranda: 6.59e-5,
  triton: 0.0214, proteus: 5.0e-6,
  ceres: 0.000938, pluto: 0.01303,
};
// ⭐ 2026-12-19 用户要求：包括地球轨道在内，所有天体的环绕轨道都按「5 分钟一圈」。
//   环绕角速度 ω = 2π/300；各天体引力常数 μ 按「停泊轨道上 ω 恰为圆轨道角速度」定标：
//     μ_b = ω² · r_orbit³  ⇒ 圆轨道周期 T = 2π/ω = 300 s（各天体一致）。
//   地球入轨点（ISS 同高 1.066R）单独用 r_launch 定标 ⇒ 入轨后正好 5 分钟一圈。
//   dt 用现实秒（不受 timeScale 影响），所以这就是屏幕上看到的实际周期。
const ORBIT_PERIOD = 300;
// 停泊轨道高度系数：1.14R ≈ 月球 240km / 地球 890km，贴近天体表面。
const ORBIT_ALT = 1.14;
const ORBIT_OMEGA = 2 * Math.PI / ORBIT_PERIOD;
const EARTH_LAUNCH_ALT = 420 / 6371;   // 入轨高度 420km（与 ISS 同高）

/** 某天体（观测半径 R）的停泊圆轨道半径：1.14R，小天体至少留 2 倍机身跨度 */
function parkingRadius(R) {
  return Math.max(R * ORBIT_ALT, R + SHIP_SPAN * 2);
}

const ARM_KEYS = [
  { id: 'shoulderPitch', idx: 1, ax: 0, min: -70, max: 95, def: 0 },
  { id: 'shoulderYaw', idx: 0, ax: 0, min: -120, max: 120, def: 0 },
  { id: 'elbowPitch', idx: 3, ax: 0, min: -30, max: 120, def: 42 },
  { id: 'wristPitch', idx: 4, ax: 0, min: -90, max: 120, def: -30 },
];

const DEG = Math.PI / 180;
const clamp = THREE.MathUtils.clamp;

export class Pilot {
  constructor(app) {
    this.app = app;
    this.scene = app.scene;
    this.camera = app.scene.camera;
    this.controls = app.controls;
    this.active = false;
    this.ready = false;
    this.phase = 'idle';
    // ⭐⭐ 能源系统（2026-12-15 用户要求）：
    //   释放后的初始状态 = 机械臂收回 + 太阳翼折叠；必须**先展开太阳翼充电**
    //   10 秒充满，才能进行任何飞控操作（键盘/启航/主发/姿控），
    //   否则一律提示「飞行器能源不足」并拒绝指令。
    this.energy = 0;            // 0~100 %
    this.charging = false;
    this.energyFull = false;
    this._chargeAcc = 0;        // 已充秒数
    this.CHARGE_FULL_S = 10;    // 充满所需秒数（现实秒）
    this._lowWarnT = 0;         // 「能源不足」提示节流
    this.loading = false;

    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.omega = new THREE.Vector3();   // 机体角速度（世界系，rad/s）
    this._grav = new THREE.Vector3();   // 本帧引力加速度（世界系）
    this._gravMag = 0;                  // 主导引力大小（u/s²，HUD 显示）
    this._gravBody = null;              // 主导引力天体名
    this._camLastQ = null;              // 上一帧机体四元数（追尾机位姿态跟随用）
    this._dragging = false;             // 鼠标按住左键拖拽环视中
    // ⭐ 默认追随视角（2026-12-26 用户要求）：
    //   原来是正后方略抬高（0, 0.6, -2.6）×span —— 基本正对机尾，不方便观察机身。
    //   改为「后上方偏右 3/4 机位」：机长 13 m ↔ SHIP_SPAN，偏移 (0.55, 0.40, -1.05)×span
    //   ⇒ 相机距机尾约 10 m、距机身中心约 16 m，能看到后半身与右侧机身轮廓。
    //   局部坐标系：机头 +Z、天顶 +Y、右 +X。
    this._chaseBaseOff = new THREE.Vector3(SHIP_SPAN * 0.55, SHIP_SPAN * 0.40, -SHIP_SPAN * 1.05);
    // 用户拖拽改变视角后锁定当前视角（不再自动回正到默认机位）
    this._userOrbit = false;
    this._dragStartOff = null;
    this.auto = false;
    this.destId = null;
    this.launchT = 0;
    this.engineOn = false;
    // 发射入轨过场（重型火箭 CZ-12B-H · 覆盖层 iframe）状态
    this._cutsceneSrc = null;       // iframe src（首次加载后复用）
    this._cutsceneDone = false;     // 本次发射的过场是否已结束/跳过
    this._cutscenePending = false;  // 页面未就绪时挂起的 restart
    this._cutsceneTimer = null;     // 就绪/完成轮询
    this._cutTimer2 = null;         // 完成后延迟切换
    this._cutsceneMsgBound = false;

    this.detail = null;
    this.joints = [];
    this.gripNode = null;

    // 自动航行：巡航/入轨的姿控指令与停泊轨道状态
    this.navIon = [0, 0, 0, 0];
    this.parking = null;

    this.keys = Object.create(null);
    this._hudTick = 0;
    this._prevMode = null;
    this._prevMin = null;
    this._prevMax = null;
    this._prevPan = null;
    this._prevZoom = null;
    this._chaseInit = false;

    this._buildShipRig();
    this._buildShipLights();
    this._buildAttitudeRef();
    this._bindUI();
    this._bindKeys();
    // ⭐ 2026-12-27 性能改造：21MB 的神龙X GLB 不再随页面启动加载，
    //   首次点击「驾驶神龙X」时按需下载并显示进度条（见 _enterWithProgress）。
  }

  /* ─────────────── 资源装配 ─────────────── */

  _buildShipRig() {
    this.rig = new THREE.Group();
    this.rig.name = 'PILOT_SHENLONGX';
    this.rig.visible = false;
    this.scene.scene.add(this.rig);

    // 相机挂的补光：逆光时给可见面一个**可曝光的**照度，而不是照爆它。
    //
    // ⚠️⚠️ 2026-12-14 修（用户反馈「机身白乎乎一片，远不如原版精细」）：
    //   原来是 PointLight(0xdcefff, 0.9, 14, 2) —— decay=2 且相机到机身只有
    //   0.147 世界单位（SHIP_SPAN=0.06），辐照度 ≈ 0.9/0.147² ≈ **43**，
    //   是太阳光(3.6)的 12 倍，而且光源在相机上 ⇒ 正对镜头那一面被均匀照爆，
    //   实测机身像素中位数 247/255、75% 像素 >230，法线/粗糙度细节全被压平。
    //   但把它直接关掉又走到另一个极端：追尾机位看的是背光面，实测机身中位数
    //   掉到 25/255，整机成了黑剪影。
    //
    //   ⇒ 按「目标辐照度」反算强度：白 TPS（反照率≈0.85）落在 ACES 中高调
    //     （屏幕值 ≈200）需要 E ≈ 2.8；相机到机身 d = SHIP_SPAN×2.4，
    //     点光衰减 1/d² ⇒ I = E·d² ≈ 0.042。衰减指数保持 2，
    //     并把 cutoff 收到 12 倍跨度，避免这盏灯去照亮远处行星。
    //     近端面比远端面亮约 2 倍 —— 这点径向梯度正好给机身做出体积感。
    const camFillD = SHIP_SPAN * 2.4;
    this._camFillBase = 2.8 * camFillD * camFillD;
    this.pilotLight = new THREE.PointLight(0xdcefff, this._camFillBase,
      SHIP_SPAN * 12, 2);
    this.pilotLight.visible = false;
    this.camera.add(this.pilotLight);
    if (!this.camera.parent) this.scene.scene.add(this.camera);
  }

  /**
   * 原调试页的三点布光。
   *
   * ⚠️ 2026-12-14：原调试页的场景里**只有**这三盏灯（4.3 + 0.62 + 0.26 + 环境 0.1）。
   *   主场景另外还有一套给行星调的灯（sunLight 3.6 / hemi 1.1 / ambient 0.55 /
   *   fill 0.45），两套叠加后机身总辐照 ≈ 11，是原版的 2.5 倍 ⇒ 白色 TPS 蒙皮
   *   直接顶到 ACES 曲线平顶。所以这里**把主光交给场景的太阳光**（方向完全一致，
   *   都是「指向太阳」），三点光只保留反照/轮廓这两盏弱光，并在驾驶期间压掉
   *   场景的全向补光（见 _applySceneLightForPilot），还原原版的明暗对比。
   */
  _buildShipLights() {
    this.shipLights = new THREE.Group();
    this.shipLights.visible = false;
    this.scene.scene.add(this.shipLights);
    const mk = (color, intensity) => {
      const L = new THREE.DirectionalLight(color, intensity);
      L.castShadow = false;
      L.visible = true;
      this.scene.scene.add(L.target);
      this.shipLights.add(L);
      return L;
    };
    this.keyLight = mk(0xfff4df, 0.35);   // 主光已由场景太阳光承担，只补一点暖色塑形
    this.bounceLight = mk(0x77a9df, 0.62); // 地球反照（自下方）
    this.rimLight = mk(0xc6ddff, 0.26);    // 冷色轮廓光
  }

  /**
   * 驾驶期间压制主场景的**全向补光**（hemi / ambient / fill）。
   *
   * 这三盏灯是为了让行星夜面不至于死黑而存在的常量填充，但它们同样打在机身上，
   * 把白色 TPS 的明暗交界线整体抬到 140/255，看上去就是"白乎乎一片没有层次"。
   * 太阳光保持不动（机身主光），退出驾驶时原值还原。
   */
  _applySceneLightForPilot(on) {
    const s = this.scene;
    if (!s || !s.sunLight) return;
    if (on) {
      if (!this._prevSceneLights) {
        this._prevSceneLights = {
          hemi: s.hemi ? s.hemi.intensity : 0,
          amb: s.ambient ? s.ambient.intensity : 0,
          fill: s.fillLight ? s.fillLight.intensity : 0,
        };
      }
      if (s.hemi) s.hemi.intensity = 0.16;
      if (s.ambient) s.ambient.intensity = 0.10;
      if (s.fillLight) s.fillLight.intensity = 0.10;
    } else if (this._prevSceneLights) {
      if (s.hemi) s.hemi.intensity = this._prevSceneLights.hemi;
      if (s.ambient) s.ambient.intensity = this._prevSceneLights.amb;
      if (s.fillLight) s.fillLight.intensity = this._prevSceneLights.fill;
      this._prevSceneLights = null;
    }
  }

  _updateShipLights() {
    if (!this.active) return;
    const p = this.rig.position;
    const toSun = p.clone().negate();
    if (toSun.lengthSq() < 1e-9) toSun.set(0, 0, -1);
    toSun.normalize();
    this.keyLight.position.copy(p).addScaledVector(toSun, 20);
    this.keyLight.target.position.copy(p);
    const q = this.rig.quaternion;
    const local = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(q);
    this.bounceLight.position.copy(p).add(local(-6, -11, 5).multiplyScalar(0.25));
    this.bounceLight.target.position.copy(p);
    this.rimLight.position.copy(p).add(local(-10, 5, -12).multiplyScalar(0.25));
    this.rimLight.target.position.copy(p);

    // 相机补光按「顺光/逆光」自动调制度 + 按相机到机身实际距离反算强度：
    //   太阳在镜头背后（顺光）→ 机身已被太阳照亮，补光只留 35%，避免又照白；
    //   太阳在机身背后（逆光）→ 补光给满，否则只剩黑剪影。
    //   ⚠️ 点光衰减 1/d²：相机离得近时（默认机位距机尾仅 ~10 m）固定强度会过曝，
    //      所以按 (d/dRef)² 缩放，保证机身处的辐照度恒定 ≈ 2.8。
    if (this.pilotLight) {
      const toCam = this.camera.position.clone().sub(p);
      if (toCam.lengthSq() > 1e-12) {
        const dCam = toCam.length();
        toCam.normalize();
        const cos = THREE.MathUtils.clamp(toSun.dot(toCam), -1, 1);
        const k = 0.35 + 0.65 * (1 - cos) * 0.5;   // 顺光 0.35 ↔ 逆光 1.0
        const dRef = SHIP_SPAN * 2.4;
        const distK = THREE.MathUtils.clamp((dCam * dCam) / (dRef * dRef), 0.18, 2.4);
        this.pilotLight.intensity = this._camFillBase * k * distK;
      }
    }
  }

  /**
   * 世界坐标系参考环：太空中没有地平线，飞船自身十字对称，光靠机身旋转用户感知不到方向变化。
   * 这个参照系固定在世界（黄道面 + 北方），只跟随飞船「位置」不跟随姿态，
   飞船一偏航/俯仰/滚转，相对参考环的夹角就一目了然。
   */
  _buildAttitudeRef() {
    const g = new THREE.Group();
    g.name = 'PILOT_ATTITUDE_REF';
    g.visible = false;
    const R = SHIP_SPAN * 4.2;
    const mkMat = (color, op) => new THREE.LineBasicMaterial({ color, transparent: true,
      opacity: op, depthTest: false });
    // 黄道水平面参考环（世界 XZ 平面）
    const ringPts = [];
    for (let i = 0; i < 64; i++) {
      const a = i / 64 * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.cos(a) * R, 0, Math.sin(a) * R));
    }
    const ring = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(ringPts), mkMat(0x5bd6ff, 0.32));
    ring.renderOrder = 3;
    g.add(ring);
    // 世界基准轴：+Z 航向(青)、+Y 天顶(金)、+X 右(品红)，带箭头锥
    const axes = [
      { dir: new THREE.Vector3(0, 0, 1), color: 0x5bffd0 },
      { dir: new THREE.Vector3(0, 1, 0), color: 0xffd166 },
      { dir: new THREE.Vector3(1, 0, 0), color: 0xff7bd0 },
    ];
    for (const a of axes) {
      const pts = [new THREE.Vector3(), a.dir.clone().multiplyScalar(R * 1.15)];
      const ln = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts), mkMat(a.color, 0.55));
      ln.renderOrder = 3;
      g.add(ln);
      const tip = new THREE.Mesh(
        new THREE.ConeGeometry(R * 0.035, R * 0.13, 8),
        new THREE.MeshBasicMaterial({ color: a.color, transparent: true,
          opacity: 0.6, depthTest: false })
      );
      tip.position.copy(a.dir).multiplyScalar(R * 1.2);
      tip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), a.dir);
      tip.renderOrder = 3;
      g.add(tip);
    }
    this.scene.scene.add(g);
    this.attitudeRef = g;
  }

  _loadModel(onProgress) {
    if (this.ready) return Promise.resolve();
    // 并发调用共享同一次加载（避免第二次调用看到 loading=true 直接返回、误判失败）
    if (!this._loadPromise) {
      this._loadPromise = this._doLoadModel(onProgress).finally(() => { this._loadPromise = null; });
    }
    return this._loadPromise;
  }

  async _doLoadModel(onProgress) {
    if (this.loading || this.ready) return;
    this.loading = true;
    this._msg('正在载入神龙X高精度模型…');
    try {
      const gltf = await new Promise((resolve, reject) => {
        new GLTFLoader().load(SHIP_MODEL, resolve, (ev) => {
          if (onProgress) { try { onProgress(ev && ev.loaded || 0, ev && ev.total || 0); } catch (e) { /* 忽略 */ } }
        }, reject);
      });
      const root = gltf.scene;
      root.updateMatrixWorld(true);
      // ⭐ 2026-12-26：神龙X 的 GLB 材质原本是单面（doubleSided 缺省 false），
      //   从机腹/喷管/进气道等背面角度会「看穿」成空的。统一双面渲染。
      root.traverse((o) => {
        if (!o.isMesh) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const mm of mats) {
          if (mm && mm.side !== THREE.DoubleSide) { mm.side = THREE.DoubleSide; mm.needsUpdate = true; }
        }
      });
      const box = new THREE.Box3().setFromObject(root);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const s = SHIP_SPAN / Math.max(size.x, size.y, size.z);
      root.scale.setScalar(s);
      root.position.copy(center).multiplyScalar(-s);
      this.rig.add(root);
      this.model = root;

      // ⭐ 原调试版的材质、发光贴图、真实喷流、机械臂时序、能源舱与太阳翼
      //    全部在这一步成套继承；驾驶舱只发指令，不重新实现机构。
      this.detail = new ShenlongXDetail(root, this.scene.renderer, {
        message: (m) => this._msg(m),
      });
      this.joints = this.detail.joints;
      this.gripNode = this.detail.gripNode;
      for (const a of ARM_KEYS) {
        if (this.detail && this._uiArm) this.detail.setArmJoint(a.idx, a.ax, this._uiArm[a.id]);
      }
      if (this._uiSolar) {
        this.detail.setFold(this._uiSolar.fold);
        this.detail.setAlpha(this._uiSolar.alpha);
      }
      this.ready = true;
      // 预编译机身材质 + 预上传贴图（此时 rig 仍隐藏）：否则首次进入驾驶的那一帧
      // 要把 16 套 PBR 材质 + 4K 贴图一次性编译上传 → 明显卡顿（实测单帧 >1s）。
      try {
        const r = this.scene.renderer;
        const seenTex = new Set();
        this.rig.traverse((o) => {
          if (!o.isMesh) return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (!m) continue;
            for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
              if (m[k] && m[k].isTexture && !seenTex.has(m[k])) { seenTex.add(m[k]); try { r.initTexture(m[k]); } catch (e) { /* 忽略 */ } }
            }
          }
        });
        if (r.compile) r.compile(this.rig, this.camera);
      } catch (e) { /* 预编译失败不影响使用 */ }
      this._msg('神龙X已就绪（继承原版 PBR / 喷流 / 机构）· 点击「驾驶神龙X」开始发射');
    } catch (e) {
      console.error('[pilot] 神龙X 加载失败', e);
      this._msg('神龙X模型加载失败：' + (e.message || e));
    } finally {
      this.loading = false;
    }
  }

  /* ─────────────── UI / 输入 ─────────────── */

  _bindUI() {
    const $ = (id) => document.getElementById(id);
    this.panel = $('pilot-panel');
    this.msgEl = $('pilot-msg');
    this.phaseEl = $('pilot-phase');
    this.speedEl = $('pilot-speed');
    this.nearEl = $('pilot-near');
    this.stageEl = $('arm-stage');
    this.destSel = $('pilot-dest');
    this.btnToggle = $('pilot-toggle');
    this.attEls = {
      yaw: $('att-yaw'), pitch: $('att-pitch'), roll: $('att-roll'),
      disc: $('pp-horizon-disc'), tape: $('pp-hdg-tape'),
    };

    if (this.destSel) {
      const add = (val, label, group) => {
        const o = document.createElement('option');
        o.value = val; o.textContent = label;
        if (group) group.appendChild(o); else this.destSel.appendChild(o);
      };
      add('', '— 自由飞行 —');
      const g1 = document.createElement('optgroup'); g1.label = '行星';
      PLANETS.forEach(p => add(p.id, p.name, g1)); this.destSel.appendChild(g1);
      const g2 = document.createElement('optgroup'); g2.label = '卫星';
      MOONS.filter(m => ['moon', 'io', 'europa', 'ganymede', 'titan', 'enceladus', 'triton'].includes(m.id))
        .forEach(m => add(m.id, m.name, g2));
      this.destSel.appendChild(g2);
    }

    const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
    on('pilot-toggle', () => this.toggle());
    on('pilot-exit', () => this.exit());
    on('pilot-launch', () => {
      if (!this._requireEnergy()) return;
      this.startLaunch();
    });
    on('pilot-unfold', () => {
      // 一键：平滑展开太阳翼（之后 _updateEnergy 自动计时充电）
      if (!this.detail || this.energyFull) { if (this.energyFull) this._msg('能源已充满'); return; }
      if (this.detail.fold > 1) {
        this._unfoldSolarCmd = true;
        this._msg('☀ 正在展开太阳翼…');
      } else {
        this._msg('太阳翼已展开 · 正在充电…');
      }
      this._refreshEnergyUi();
    });
    on('pilot-go', () => {
      if (!this.active || this.phase !== 'orbit') { this._msg('请先完成入轨'); return; }
      if (!this._requireEnergy()) return;
      const v = this.destSel ? this.destSel.value : '';
      if (!v) { this.auto = false; this.destId = null; this._msg('已切换到自由飞行'); return; }
      this.setDestination(v);
    });
    on('pilot-stow', () => { if (this.detail) this.detail.toggleStow(true); });
    on('pilot-deploy', () => { if (this.detail) this.detail.toggleStow(false); });
    on('pilot-sep', () => { if (this.detail) this.detail.separate(); });
    on('pilot-dock', () => { if (this.detail) this.detail.dock(); });
    on('pilot-cam-reset', () => {
      if (this.active && this.phase === 'orbit') {
        this._resetChaseCamera();
        this._msg('视角已重置为默认机位（后上方 3/4）');
      }
    });

    this._uiArm = {};
    for (const a of ARM_KEYS) {
      const el = $(a.id);
      if (!el) continue;
      this._uiArm[a.id] = a.def;
      el.value = String(a.def);
      el.addEventListener('input', () => {
        this._uiArm[a.id] = Number(el.value);
        if (this.detail) this.detail.setArmJoint(a.idx, a.ax, Number(el.value));
      });
    }
    this._uiSolar = { fold: 0, alpha: 0 };
    const foldEl = $('solarFold'), alphaEl = $('solarAlpha');
    if (foldEl) foldEl.addEventListener('input', () => {
      this._uiSolar.fold = Number(foldEl.value);
      if (this.detail) this.detail.setFold(Number(foldEl.value));
    });
    if (alphaEl) alphaEl.addEventListener('input', () => {
      this._uiSolar.alpha = Number(alphaEl.value);
      if (this.detail) this.detail.setAlpha(Number(alphaEl.value));
    });

    // ⭐ 追随视角 + 拖拽环视（2026-12-19 加入；2026-12-26 改为「拖拽后保持视角」）：
    //   OrbitControls 的 start/end 对应「按住左键 / 松开」。拖拽期间玩家自由环视；
    //   松开时若相机方向确实变了（> ~1°，排除单纯滚轮缩放），就锁定为用户视角
    //   （_userOrbit=true），之后不再自动回正，只跟随飞船位置/姿态平移旋转。
    //   想回到默认机位：点驾驶舱里的「↺ 重置视角」或重新发射。
    const ctl = this.controls;
    if (ctl && ctl.addEventListener) {
      ctl.addEventListener('start', () => {
        if (this.active && this.phase === 'orbit') {
          this._dragging = true;
          this._dragStartOff = this.camera.position.clone().sub(this.controls.target);
        }
      });
      ctl.addEventListener('end', () => {
        this._dragging = false;
        if (this.active && this.phase === 'orbit' && this._dragStartOff) {
          const cur = this.camera.position.clone().sub(this.controls.target);
          if (this._dragStartOff.lengthSq() > 1e-14 && cur.lengthSq() > 1e-14) {
            if (this._dragStartOff.angleTo(cur) > 0.015) this._userOrbit = true;
          }
        }
        this._dragStartOff = null;
      });
    }
  }

  _bindKeys() {
    const codes = new Set([
      'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE',
      'KeyR', 'KeyF', 'KeyZ', 'KeyC', 'Space',
    ]);
    document.addEventListener('keydown', (e) => {
      if (!this.active) return;
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName || '')) return;
      if (e.code === 'Escape') { this.exit(); return; }
      if (!codes.has(e.code)) return;
      e.preventDefault();
      // 能源不足：飞行操纵键（WASD/QE/RF/ZC/空格）一律不响应
      if (!this._requireEnergy()) return;
      this.keys[e.code] = true;
    });
    document.addEventListener('keyup', (e) => { this.keys[e.code] = false; });
    window.addEventListener('blur', () => { this.keys = Object.create(null); });
  }

  /**
   * 能源检查：未充满时提示并返回 false（调用方据此拒绝指令）。
   * 节流 1.2 秒，避免按住键盘时每帧刷屏。
   */
  _requireEnergy() {
    if (this.energyFull) return true;
    const now = performance.now() / 1000;
    if (now - this._lowWarnT > 1.2) {
      this._lowWarnT = now;
      this._msg('⚠ 飞行器能源不足 · 请先展开太阳翼充电（' + Math.floor(this.energy) + '% / 100%）');
    }
    return false;
  }

  /** 展开 / 折叠太阳翼（充电的前提）。instant=true 时直接到位 */
  setSolarFold(v, instant = true) {
    const fold = clamp(Number(v), 0, 100);
    this._uiSolar.fold = fold;
    const el = document.getElementById('solarFold');
    if (el) el.value = String(fold);
    if (this.detail) this.detail.setFold(fold);
  }

  /** 平滑展开太阳翼（每秒 160% 折叠单位，和能源舱分离的步进一致） */
  _unfoldSolar() {
    const cur = this.detail ? this.detail.fold : this._uiSolar.fold;
    const fold = Math.max(0, cur - 160 * this._dtLast);
    this.setSolarFold(fold, false);
    return fold <= 1;
  }

  _msg(text) {
    if (this.msgEl) this.msgEl.textContent = text;
  }

  /* ─────────────── 模式切换 ─────────────── */

  toggle() { this.active ? this.exit() : this.enter(); }

  enter() {
    if (this.active) return;
    if (!this.ready) { this._enterWithProgress(); return; }
    this._enterNow();
  }

  /** 首次进入驾驶：弹进度条按需加载 21MB 的神龙X 模型，完成后自动进入驾驶 */
  async _enterWithProgress() {
    if (this.active || this._entering) return;
    if (this._enterPromise) { await this._enterPromise; return; }
    this._entering = true;
    const ui = showProgress('正在加载神龙X高精度模型', '神龙X（X-37B 级空天飞行器）');
    await nextPaint();
    this._enterPromise = (async () => {
      try {
        await this._loadModel((loaded, total) => {
          const mb = (loaded / 1048576).toFixed(1);
          if (total > 0) ui.set(Math.min(99, Math.round((loaded / total) * 100)), `正在下载模型… ${mb} / ${(total / 1048576).toFixed(1)} MB`);
          else ui.set(null, `正在下载模型… ${mb} MB`);
        });
        ui.set(100, '正在准备材质与灯光…');
        await nextPaint();
      } catch (e) {
        console.error('[pilot] 预加载失败', e);
      } finally {
        ui.close();
        this._entering = false;
        this._enterPromise = null;
      }
      if (this.ready && !this.active) this._enterNow();
      else if (!this.ready) this._msg('模型加载失败，请稍后重试');
    })();
    await this._enterPromise;
  }

  _enterNow() {
    if (this.active) return;
    // 空间站操控与驾驶模式互斥（两套都独占相机）
    if (this.app && this.app.stationCtl) this.app.exitStationControl();
    this.active = true;
    if (this.pilotLight) this.pilotLight.visible = true;
    if (this.shipLights) this.shipLights.visible = true;
    if (this.attitudeRef) this.attitudeRef.visible = true;
    // 压制场景全向补光，还原原版机身的明暗对比（退出时还原）
    this._applySceneLightForPilot(true);
    if (this.panel) this.panel.hidden = false;
    if (this.btnToggle) this.btnToggle.classList.add('on');
    if (this.app && this.app._syncStationVehPanel) this.app._syncStationVehPanel();

    this._prevMode = this.scene.mode;
    if (this.scene.mode === 'true') this.scene.setMode('observed');
    this._prevMin = this.controls.minDistance;
    this._prevMax = this.controls.maxDistance;
    this._prevPan = this.controls.enablePan;
    this._prevZoom = this.controls.enableZoom;
    // ⭐ 驾驶期间关掉 OrbitControls 的阻尼惯性（2026-12-19）：
    //   拖拽环视要「松手即停、随即自动回正」；若保留阻尼，松手后还有一段
    //   残余惯性持续扭相机，会和 updateCamera 的回正插值打架（回正变慢、拖尾）。
    this._prevDamping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    // ⭐ 视角贴近飞船：最小 0.9 倍跨度（可贴脸看机身细节），最大 6 倍跨度，
    //    保证始终能看到全身且不远离飞船。默认机位距机身中心 ≈1.32 倍跨度（距机尾约 10 m）。
    this.controls.minDistance = SHIP_SPAN * 0.9;
    this.controls.maxDistance = SHIP_SPAN * 6;
    this.controls.enablePan = false;
    this.controls.enableZoom = true;

    const app = this.app;
    if (app.tour) app._endTour(false);
    app.flyTo = null;
    app.followId = null;
    app.earthGaze = false;
    app.userInteracting = false;

    this._chaseInit = false;
    this._resetReleaseState();
    this.startLaunch();
  }

  /**
   * 释放后的初始姿态（用户要求）：
   *   机械臂收回舱内 + 太阳翼折叠 + 能源归零。
   * 用 detail 的低层接口直接设终态（不走 4 阶段动画）：
   *   · 太阳翼：setFold(100) —— 折叠到位
   *   · 机械臂：armMode='stowed' 需要走 toggleStow 的终态处理
   *     （盖合、沉舱、姿态），这里直接调 _armStowPose(2)/setDoorOpen(0)/setArmSink(1)
   *     并把 armMode 置为 stowed —— 与动画结束后的状态完全一致。
   */
  _resetReleaseState() {
    this.energy = 0;
    this.charging = false;
    this.energyFull = false;
    this._chargeAcc = 0;
    this._lowWarnT = 0;
    if (this.detail) {
      // 太阳翼折叠
      this.setSolarFold(100);
      // 机械臂收回（等同 toggleStow(true) 的终态）
      try {
        if (this.detail.armMode !== 'stowed') {
          this.detail.ensureBay();
          this.detail.armAnim = null;
          const pose = this.detail._armStowPose(2);
          this.detail.armPose.forEach((p, i) => { p[0] = pose[i][0]; p[1] = pose[i][1]; });
          this.detail.armK = 1;
          this.detail.setDoorOpen(0);
          this.detail.setArmSink(1);
          this.detail.applyJoints();
          this.detail.armMode = 'stowed';
        }
      } catch (e) { /* 舱口未就绪时忽略，保留原姿态 */ }
      // 滑块同步
      const sf = document.getElementById('solarFold');
      if (sf) sf.value = '100';
    }
    this._refreshEnergyUi();
  }

  /** 刷新能源显示（HUD + 面板） */
  _refreshEnergyUi() {
    const bar = document.getElementById('energy-bar');
    const fillEl = document.getElementById('energy-fill');
    const txt = document.getElementById('energy-text');
    const pct = Math.max(0, Math.min(100, this.energy));
    if (fillEl) fillEl.style.width = pct.toFixed(0) + '%';
    if (bar) bar.classList.toggle('full', this.energyFull);
    if (txt) {
      txt.textContent = this.energyFull
        ? '已充满（100%）· 可操控'
        : (this.charging
            ? `充电中… ${pct.toFixed(0)}%（展开太阳翼中）`
            : `能源不足 ${pct.toFixed(0)}% · 请展开太阳翼充电`);
    }
  }

  exit() {
    if (!this.active) return;
    this.active = false;
    if (this.pilotLight) this.pilotLight.visible = false;
    if (this.shipLights) this.shipLights.visible = false;
    if (this.attitudeRef) this.attitudeRef.visible = false;
    this._applySceneLightForPilot(false);
    this.phase = 'idle';
    this.auto = false;
    this.keys = Object.create(null);
    if (this.panel) this.panel.hidden = true;
    if (this.btnToggle) this.btnToggle.classList.remove('on');
    if (this.app && this.app._syncStationVehPanel) this.app._syncStationVehPanel();
    this.rig.visible = false;
    // 收掉发射入轨过场（若还在播）：清计时器 + 隐藏覆盖层 + 暂停过场页面
    clearTimeout(this._cutTimer2); this._cutTimer2 = null;
    this._hideLaunchCutscene();
    this.engineOn = false;
    this.parking = null;
    this.navIon = [0, 0, 0, 0];
    // 退出驾驶：相机姿态跟随会把 camera.up 带偏，必须还原成世界天顶，
    // 否则回到太阳系视角后整个画面是歪的。
    this.omega.set(0, 0, 0);
    this._camLastQ = null;
    this._dragging = false;
    if (this.camera && this.camera.up) {
      this.camera.up.set(0, 1, 0);
      if (this.controls && this.controls.update) this.controls.update();
    }
    if (this.detail) this.detail.updateFx(1, false, [0, 0, 0, 0]);
    if (this._prevMin != null) this.controls.minDistance = this._prevMin;
    if (this._prevMax != null) this.controls.maxDistance = this._prevMax;
    if (this._prevPan != null) this.controls.enablePan = this._prevPan;
    if (this._prevZoom != null) this.controls.enableZoom = this._prevZoom;
    if (this._prevDamping != null) this.controls.enableDamping = this._prevDamping;
    this._prevDamping = null;
    if (this._prevMode && this._prevMode !== this.scene.mode) this.scene.setMode(this._prevMode);
    this._msg('已退出驾驶模式');
  }

  /* ─────────────── 发射 / 飞行 ─────────────── */

  startLaunch() {
    if (!this.ready) return;
    const earth = this.scene.bodies.get('earth');
    if (!earth) { this._msg('地球尚未加载'); return; }
    const earthPos = earth.group.position.clone();
    const radial = earthPos.clone().normalize();
    if (radial.lengthSq() < 1e-6) radial.set(1, 0, 0);

    this._earthPos = earthPos;
    this._radial0 = radial.clone();
    // ⭐ 与 ISS 同高度：ISS 轨道 ~420km ≈ 地球半径 1.066R。
    //    用基准 b.r（观测模式 3.0）而非 rVisual，避免屏幕补偿让入轨高度漂移。
    const earthR = earth.r || 3;
    this._r1 = earthR * (1 + EARTH_LAUNCH_ALT);     // ≈ 1.066R ≈ 420km（ISS 同高）
    this.launchT = 0;
    this.rig.visible = false;
    this.auto = false; this.destId = null;
    this.parking = null; this.navIon = [0, 0, 0, 0];
    this.omega.set(0, 0, 0);
    this.vel.set(0, 0, 0);
    this._camLastQ = null;
    this.phase = 'launch';
    this._unfoldSolarCmd = false;
    this._msg('运载火箭点火 · 正在送入近地轨道…');
    // ⭐ 2026-12-19：旧的 8 秒粗糙发射动画（小火箭直线上天）已废弃，
    //    改为播放「重型火箭 CZ-12B-H 发射入轨」过场（覆盖层 iframe，约 93 秒，可跳过）。
    this._startLaunchCutscene();
  }

  /* ─────── 发射入轨过场（重型火箭 CZ-12B-H）覆盖层 ─────── */

  _cutFrame() { return document.getElementById('launch-frame'); }
  _cutWin() {
    const f = this._cutFrame();
    if (!f) return null;
    try { return f.contentWindow; } catch (e) { return null; }
  }

  /** 把主应用当前语言同步给过场 iframe（独立页里自己的轻量 i18n 负责应用）。 */
  _sendCutsceneLang() {
    const w = this._cutWin();
    if (!w) return;
    try { w.postMessage({ type: 'shenglong-cutscene-lang', lang: lang() }, '*'); }
    catch (e) { /* ignore */ }
  }

  /**
   * 开播过场：首次加载 iframe（自包含页面，自带「装配箭体」加载进度）；之后复用已加载页面，
   * 直接 __cutscene.restart() 从头播。过场完成（或点「跳过发射」）→ _finishCutsceneIn()。
   */
  _startLaunchCutscene() {
    this._cutsceneDone = false;
    this._cutscenePending = false;
    this._cutsceneLangSent = false;
    clearTimeout(this._cutTimer2); this._cutTimer2 = null;
    clearInterval(this._cutSuspendTimer); this._cutSuspendTimer = null;
    let ov = document.getElementById('launch-overlay');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'launch-overlay';
      ov.innerHTML =
        '<iframe id="launch-frame" title="发射入轨过场"></iframe>' +
        '<div id="launch-loading"><div class="ll-t">CZ-12B-H 重型运载火箭</div>' +
        '<div class="ll-s">装配箭体结构 · 装载神龙X轨道飞行器…</div></div>' +
        '<button id="launch-skip" type="button" title="跳过过场，直接进入在轨驾驶">跳过发射 ›</button>';
      document.body.appendChild(ov);
      ov.querySelector('#launch-skip').addEventListener('click', () => this._skipLaunchCutscene());
    }
    ov.classList.remove('ready');
    ov.classList.add('show');
    if (!this._cutsceneMsgBound) {
      this._cutsceneMsgBound = true;
      window.addEventListener('message', (e) => {
        if (!e || !e.data || e.data.type !== 'shenglong-cutscene-done') return;
        if (!this.active || this.phase !== 'launch') return;
        // 任务完成字幕停留 2.6 秒再进入在轨驾驶
        this._finishCutsceneIn(2600);
      });
    }
    const frame = this._cutFrame();
    if (frame && !frame.dataset.langBound) {
      frame.dataset.langBound = '1';
      frame.addEventListener('load', () => this._sendCutsceneLang());
    }
    this._sendCutsceneLang();
    if (!this._cutsceneSrc) {
      this._cutsceneSrc = encodeURI('航天飞行器/重型火箭_发射入轨_过场动画.html');
      frame.src = this._cutsceneSrc;      // 首次加载：过场页面装配完成后自动开播
    } else {
      const w = this._cutWin();
      const cs = w && w.__cutscene && w.__cutscene.ready ? w.__cutscene : null;
      if (cs) { try { if (typeof cs.wake === 'function') cs.wake(); } catch (e) { /* 忽略 */ } cs.restart(); }
      else this._cutscenePending = true;  // 上次还没加载完：就绪后补一次 restart
    }
    clearInterval(this._cutsceneTimer);
    const t0 = performance.now();
    this._cutsceneTimer = setInterval(() => {
      if (!this.active || this.phase !== 'launch') {
        clearInterval(this._cutsceneTimer); this._cutsceneTimer = null; return;
      }
      const w = this._cutWin();
      // iframe 的 load 事件可能先落在 about:blank 上，这里在轮询里补一次语言同步
      if (!this._cutsceneLangSent && w && w.__cutI18n) {
        this._cutsceneLangSent = true;
        this._sendCutsceneLang();
      }
      const cs = w && w.__cutscene && w.__cutscene.ready ? w.__cutscene : null;
      const ovNow = document.getElementById('launch-overlay');
      if (!cs) {
        // 兜底：过场页面长时间加载不出来 → 别把玩家卡死在黑屏
        if (performance.now() - t0 > 120000) this._skipLaunchCutscene();
        return;
      }
      if (ovNow) ovNow.classList.add('ready');
      if (this._cutscenePending) {
        this._cutscenePending = false;
        try { cs.restart(); } catch (e) { /* 忽略 */ }
      }
      let done = false;
      try {
        done = typeof cs.isDone === 'function'
          ? cs.isDone() : !!(cs.mission() && cs.mission().p === 3);
      } catch (e) { done = false; }
      if (done) this._finishCutsceneIn(2600);   // postMessage 丢失时的兜底
    }, 300);
  }

  _hideLaunchCutscene() {
    clearInterval(this._cutsceneTimer); this._cutsceneTimer = null;
    const ov = document.getElementById('launch-overlay');
    if (ov) ov.classList.remove('show', 'ready');
    const w = this._cutWin();
    // ⭐ 2026-12-27 性能：过场页面即使在「暂停」状态，只要发动机/尾焰还在喷
    //   （pv>0.001）就仍会每帧渲染整个火箭场景 —— iframe 藏在覆盖层后面照样吃 GPU，
    //   导致驾驶模式帧率暴跌（实测 5fps→ 恢复 60fps）。这里改调 suspend() 彻底停画。
    const trySuspend = () => {
      try {
        const cs = w && w.__cutscene;
        if (cs && cs.ready) {
          if (typeof cs.suspend === 'function') cs.suspend();
          else if (typeof cs.pause === 'function') cs.pause();
          return true;
        }
      } catch (e) { /* 跨源/未就绪 */ }
      return false;
    };
    if (!trySuspend()) {
      // 过场页还没加载完就被关掉（用户点了「跳过发射」/直接退出驾驶）：
      // 卸载 iframe，否则它在后台继续下载/解析 33MB 过场页并渲染，拖慢驾驶模式。
      // 下次再发射时 _cutsceneSrc 为 null → 重新装载（仍带装配进度提示）。
      const f = this._cutFrame();
      if (f && this._cutsceneSrc) {
        try { f.src = 'about:blank'; } catch (e) { /* 忽略 */ }
        this._cutsceneSrc = null;
      }
    }
  }

  /** 过场结束（delayMs 后）→ 隐藏覆盖层并切入在轨驾驶 */
  _finishCutsceneIn(delayMs) {
    if (this._cutsceneDone) return;
    this._cutsceneDone = true;
    clearTimeout(this._cutTimer2);
    this._cutTimer2 = setTimeout(() => {
      if (!this.active || this.phase !== 'launch') return;
      this._hideLaunchCutscene();
      this._finishLaunch();
    }, Math.max(0, delayMs || 0));
  }

  /** 「跳过发射」：立刻进入在轨驾驶（过场页面保留在内存，下次发射直接重播） */
  _skipLaunchCutscene() {
    if (!this.active || this.phase !== 'launch') return;
    this._finishCutsceneIn(0);
  }

  _finishLaunch() {
    if (this.phase !== 'launch') return;
    const earth = this.scene.bodies.get('earth');
    const earthPos = earth ? earth.group.position.clone() : this._earthPos.clone();
    // 入轨方向：沿用升起时在地球背阳侧偏 0.16 rad 的基准径向（与旧发射动画一致）
    const radial = (this._radial0 || new THREE.Vector3(1, 0, 0)).clone()
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.16).normalize();
    const tangent = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), radial).normalize();
    if (tangent.lengthSq() < 1e-6) tangent.set(0, 0, 1);

    this.rig.visible = true;
    this.pos.copy(earthPos).addScaledVector(radial, this._r1);
    // 入轨速度 = 地球 5 分钟圆轨道在该高度的切向速度（引力常数 μ⊕ 也按此定标）
    this.vel.copy(tangent).multiplyScalar(ORBIT_OMEGA * this._r1);
    this.rig.position.copy(this.pos);
    const fwd = this.vel.clone().normalize();
    this.rig.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), fwd);
    this.rig.updateMatrixWorld(true);

    this.phase = 'orbit';
    this.omega.set(0, 0, 0);
    this._chaseInit = false;
    this._resetChaseCamera();
    if (this.energyFull) {
      this._msg('入轨完成 · WASD 姿控 / 空格主发动机 / 选择目标后点「启航」');
    } else {
      // 释放状态：机械臂收回 + 太阳翼折叠 + 能源不足
      this._msg('入轨完成 · ⚠ 飞行器能源不足 · 请先展开太阳翼充电（约 10 秒）');
    }
  }

  _resetChaseCamera() {
    // ⭐ 默认追随视角（2026-12-26 用户要求）：
    //   「默认视角是基本正后方的，不方便观察」→ 改为后上方偏右 3/4 机位，
    //   相机距机尾约 10 m（偏移见构造函数 this._chaseBaseOff）。
    //   同时清除「用户拖拽锁定」状态，回到默认机位。
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.rig.quaternion);
    this.camera.position.copy(this.pos)
      .add(this._chaseBaseOff.clone().applyQuaternion(this.rig.quaternion));
    this.controls.target.copy(this.pos);
    // 追尾机位的相机天顶对齐机体天顶：之后 updateCamera 按机体转角同步旋转
    // camera.up 与相机偏移。
    this.camera.up.copy(up);
    this.controls.update();
    this._camLastQ = this.rig.quaternion.clone();
    this._dragging = false;
    this._userOrbit = false;
    this._dragStartOff = null;
    this._chaseInit = true;
  }

  setDestination(id) {
    if (!id) {
      this.auto = false; this.destId = null; this.parking = null;
      this.navIon = [0, 0, 0, 0]; this.engineOn = false;
      return;
    }
    this.destId = id;
    this.auto = true;
    this.parking = null;
    this.navIon = [0, 0, 0, 0];
    this.omega.set(0, 0, 0);   // 自动航行由导航直接控制姿态，清掉手动机动角速度
    const label = PLANETS.concat(MOONS).find(x => x.id === id)?.name || id;
    this._msg('主发动机点火 · 航向：' + label + ' · 姿控待命，接近后自动制动入轨');
  }

  /** 键盘 → 原调试版四组姿控推进器（PX/NX/PY/NY） */
  _ionTarget(k) {
    const ion = [0, 0, 0, 0];
    if (k.KeyA) ion[0] = 1;                  // PX 排气 +X → 推 −X → 左移
    if (k.KeyD) ion[1] = 1;                  // NX → 推 +X → 右移
    if (k.KeyS) ion[2] = 1;                  // PY → 推 −Y → 下降
    if (k.KeyW) ion[3] = 1;                  // NY → 推 +Y → 上升
    if (k.KeyQ) ion[0] = Math.max(ion[0], .6);
    if (k.KeyE) ion[1] = Math.max(ion[1], .6);
    if (k.KeyR) ion[2] = Math.max(ion[2], .6);
    if (k.KeyF) ion[3] = Math.max(ion[3], .6);
    if (k.KeyZ || k.KeyC) ion[0] = ion[1] = ion[2] = ion[3] = .55;
    return ion;
  }

  /**
   * 充电：太阳翼展开到位后，按时间累计充能（10 秒充满）。
   * 太阳翼收起时不能充电；充电过程用充电桩速度（每秒 10%）。
   */
  _updateEnergy(dt) {
    const d = this.detail;
    if (!d) return;
    // 一键充电：用户点过「展开太阳翼充电」后，这里每帧把翼平滑展开到 0
    if (this._unfoldSolarCmd && d.fold > 1) {
      d.setFold(Math.max(0, d.fold - 160 * dt));
      const el = document.getElementById('solarFold');
      if (el) el.value = String(Math.round(d.fold));
    }
    const foldOpen = d.fold <= 1;           // 太阳翼完全展开
    if (foldOpen) this._unfoldSolarCmd = false;
    const was = this.charging;
    this.charging = foldOpen && !this.energyFull;
    if (this.charging) {
      this._chargeAcc += dt;
      this.energy = Math.min(100, (this._chargeAcc / this.CHARGE_FULL_S) * 100);
      if (this.energy >= 100) {
        this.energy = 100;
        this.energyFull = true;
        this.charging = false;
        this._msg('⚡ 充电完成：能源 100% · 可以操控飞行器了');
      }
    } else if (!foldOpen && !this.energyFull) {
      // 太阳翼收回 → 停止充电（已充的保留）
    }
    if (was !== this.charging) this._refreshEnergyUi();
    else this._refreshEnergyUi();
    if (this.energyFull) return;
    // 未满时每隔一段时间刷新一次提示条
    this._lowWarnT = this._lowWarnT || 0;
  }

  update(dt) {
    if (!this.active) return;
    // 充电（全天候，不管在发射/轨道阶段，只要太阳翼展开就充）
    this._updateEnergy(dt);
    if (this.phase === 'launch') {
      // 2026-12-19：发射入轨由「重型火箭 CZ-12B-H」过场（覆盖层 iframe）驱动，
      //   这里不再模拟小火箭；过场结束/跳过时由 _finishLaunch() 切入 orbit。
      if (this.attitudeRef) this.attitudeRef.visible = false;
      this.launchT += dt;
      this._hudTick += dt;
      if (this._hudTick > 0.12) { this._hudTick = 0; this._updateHud(); }
      return;
    }
    if (this.phase !== 'orbit') return;

    const k = this.keys;
    // 能源未满：任何推进/姿控指令都不生效（即使键盘绕过拦截写进了 keys）
    if (!this.energyFull) {
      this.engineOn = false;
      this.navIon = [0, 0, 0, 0];
      this._gravMag = 0; this._gravBody = null;
      this._requireEnergy();
      if (this.detail) {
        this.detail.stepArmAnim(dt);
        this.detail.stepSeparation(dt);
        this.detail.updateFx(dt, false, [0, 0, 0, 0]);
      }
      this._updateShipLights();
      this._hudTick += dt;
      if (this._hudTick > 0.12) { this._hudTick = 0; this._updateHud(); }
      return;
    }
    if (this.auto) {
      // 自动航行：方向调节 / 制动 / 环绕由导航状态机接管，屏蔽手动推进
      this._updateNavigation(dt);
    } else {
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this.rig.quaternion);
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.rig.quaternion);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.rig.quaternion);

      // ── 姿控平移（WASD）：推进器推力恒定 ⇒ 加速度恒定 ⇒ 速度线性增大 ──
      //    太空中没有阻力：松开后速度保持（惯性），不做任何阻尼衰减。
      const a = new THREE.Vector3();
      a.addScaledVector(right, (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0));
      a.addScaledVector(up, (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0));
      if (a.lengthSq() > 0) this.vel.addScaledVector(a.normalize(), RCS_ACC * dt);

      // ── 姿控转向（Q/E/R/F/Z/C）：力矩恒定 ⇒ 角加速度恒定 ⇒ 角速度线性增大 ──
      //    按住姿态键：角速度按 ROT_ACC 线性增大；
      //    松开：姿控反向点火，以同样的恒定角加速度线性制动到 0（不是瞬时停）。
      const rot = new THREE.Vector3();
      rot.addScaledVector(up, (k.KeyQ ? 1 : 0) - (k.KeyE ? 1 : 0));
      rot.addScaledVector(right, (k.KeyR ? 1 : 0) - (k.KeyF ? 1 : 0));
      rot.addScaledVector(fwd, (k.KeyZ ? 1 : 0) - (k.KeyC ? 1 : 0));
      if (rot.lengthSq() > 0) {
        this.omega.addScaledVector(rot.normalize(), ROT_ACC * dt);
      } else if (this.omega.lengthSq() > 1e-12) {
        const w = this.omega.length();
        const dw = Math.min(w, ROT_ACC * dt);
        this.omega.multiplyScalar((w - dw) / w);
      }
      const wLen = this.omega.length();
      if (wLen > 1e-9) {
        const dq = new THREE.Quaternion().setFromAxisAngle(
          this.omega.clone().divideScalar(wLen), wLen * dt);
        this.rig.quaternion.premultiply(dq).normalize();
      }

      // ── 主发动机（空格）：恒定加速度，速度线性增大；熄火后速度保持 ──
      this.engineOn = !!k.Space;
      if (this.engineOn) this.vel.addScaledVector(fwd, MAIN_ACC * dt);
      this.navIon = [0, 0, 0, 0];
    }

    // ── 引力：进入天体引力范围后叠加引力加速度（改变速度大小与方向）──
    //    自动航行阶段同样叠加（导航的 vel 插值占主导，引力只是扰动）。
    this._applyGravity(dt);

    this.pos.addScaledVector(this.vel, dt);
    this.rig.position.copy(this.pos);
    this._resolveCollision();
    // 参考环只跟位置、不跟姿态（quaternion 永远是世界单位），飞船转动才看得出来
    if (this.attitudeRef) {
      this.attitudeRef.visible = true;
      this.attitudeRef.position.copy(this.pos);
    }

    // 原调试版机构时序：机械臂收放、能源舱分离对接、真实喷流
    // 自动航行用导航算出的姿控指令，手动用键盘映射
    if (this.detail) {
      this.detail.stepArmAnim(dt);
      this.detail.stepSeparation(dt);
      const ionCmd = this.auto ? this.navIon : this._ionTarget(k);
      this.detail.updateFx(dt, this.engineOn, ionCmd);
    }
    this._updateShipLights();

    this._hudTick += dt;
    if (this._hudTick > 0.12) { this._hudTick = 0; this._updateHud(); }
  }

  /**
   * 自动航行三阶段：
   *   approach —— 对准目标 + 主发加速；转向时机头调节，对应姿控推进器工作
   *   brake    —— 进入制动半径后掉头反推，主发与姿控同时工作，减速到入轨速度
   *   circuit  —— 切入目标临近圆轨道，发动机周期维持、姿控微调，不再接近天体
   */
  _updateNavigation(dt) {
    const b = this.scene.bodies.get(this.destId);
    if (!b || !b.group) { this.auto = false; this.parking = null; return; }
    const C = b.group.position;                       // 目标中心
    const R = Math.max(0.05, b.r || 0);               // 基准半径（不用 rVisual）
    // ⭐ 贴近天体表面：1.14R（原 1.9R 对月球相当于离面 90% 半径，太远）。
    //    留 SHIP_SPAN×2 的绝对余量，避免小天体轨道落进碰撞壳 1.06R。
    const orbitR = parkingRadius(R);
    // ⭐ 环绕角速度由「5 分钟一圈」反推（2026-12-19 用户要求：所有天体统一 5 分钟）。
    const omega = ORBIT_OMEGA;
    const vOrbit = omega * orbitR;                    // 圆轨道切向速度

    const rel = this.pos.clone().sub(C);
    let d = rel.length();
    if (d < 1e-6) { rel.set(1, 0, 0); d = 1e-6; }
    const radial = rel.clone().multiplyScalar(1 / d); // 目标 → 飞船

    if (!this.parking) {
      this.parking = {
        phase: 'approach',
        approachDir: radial.clone(),   // 锁定接近方向，避免绕着目标打转
        normal: null, trimT: 0,
      };
    }
    const P = this.parking;

    // ── 已在环绕轨道：维持切向飞行 ──
    if (P.phase === 'circuit') {
      this._updateCircuit(dt, C, orbitR, vOrbit, radial);
      return;
    }

    // 距离足够近 → 切入圆轨道（绝不撞向天体）。
    // 放宽到 1.25R 触发：低速入轨时不需要贴到 1.06R 才吸附，避免在外侧来回过冲。
    if (d <= orbitR * 1.25) {
      this._enterCircuit(C, orbitR, radial, vOrbit);
      return;
    }

    const speed = this.vel.length();
    // ── 制动：一进入目标附近就持续反推减速；判据只看距离 + 速度，
    //    不再用 incoming 符号（位置/速度方向抖动会让状态在 approach/brake 间翻转成极限环）。
    const brakeStart = Math.max(orbitR * 3.0, orbitR + 2.5);
    const inBrakeZone = d < brakeStart || P.phase === 'brake';

    if (inBrakeZone && speed > vOrbit * 1.1) {
      const back = this.vel.clone().normalize().negate();     // 机头朝速度反方向
      this._aimTo(back, dt * 2.4);
      this.navIon = this._rcsForTurn(back);
      if (this.navIon.every(v => v === 0)) this.navIon = [0.5, 0, 0.5, 0];
      P.phase = 'brake';
      this.engineOn = true;
      // 目标速度随距离线性收敛：远时快、近时慢，到 orbitR 时正好 = vOrbit。
      // 关键：速度矢量直接 lerp 到「径向朝内 + 少量切向」，不再有 incoming 翻转。
      const approachSpeed = Math.max(vOrbit, (d - orbitR) * 0.85);
      const axis = Math.abs(radial.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const tangent = new THREE.Vector3().crossVectors(axis, radial).normalize();
      const desired = radial.clone().multiplyScalar(-approachSpeed)
        .addScaledVector(tangent, vOrbit * 0.5);
      this.vel.lerp(desired, Math.min(1, dt * 2.0));
      this._navMsg('接近 · 掉头反推制动 / 姿控调整姿态');
      return;
    }

    // ── 巡航：对准目标，主发加速，转向时姿控联动 ──
    P.phase = 'approach';
    const aim = C.clone().addScaledVector(P.approachDir, orbitR);
    const toAim = aim.clone().sub(this.pos);
    const fwdWanted = toAim.lengthSq() > 1e-9
      ? toAim.normalize() : radial.clone().negate();
    this._aimTo(fwdWanted, dt * 1.7);
    this.navIon = this._rcsForTurn(fwdWanted);
    if (this.navIon.every(v => v === 0)) this.navIon = [0.18, 0, 0.18, 0]; // 姿态保持
    this.engineOn = true;
    // 巡航速度按距离收敛：远处快速接近、近处柔和，到制动区前已降到接近 vOrbit。
    const cruiseCap = Math.max(vOrbit * 8, Math.min(50, d * 0.30));
    const cruiseSpeed = clamp(d * 0.24, vOrbit * 3, cruiseCap);
    this.vel.lerp(fwdWanted.clone().multiplyScalar(cruiseSpeed), Math.min(1, dt * 1.5));
    this._navMsg('巡航 · 主发加速 / 姿控修正航向');
  }

  /** 机头（局部 +Z）平滑转向世界方向 dir */
  _aimTo(dir, rate) {
    const cur = new THREE.Vector3(0, 0, 1).applyQuaternion(this.rig.quaternion);
    if (cur.dot(dir) > 0.9994) return;
    const q = new THREE.Quaternion().setFromUnitVectors(cur, dir.clone().normalize());
    this.rig.quaternion.slerp(q.multiply(this.rig.quaternion), clamp(rate, 0, 1)).normalize();
  }

  /**
   * 转向偏差 → 四组姿控推进器指令（PX/NX/PY/NY）。
   * 目标偏左→PX、偏右→NX、偏下→PY、偏上→NY；目标在正后方→成对点火完成掉头。
   */
  _rcsForTurn(dir) {
    const local = dir.clone().normalize().applyQuaternion(this.rig.quaternion.clone().invert());
    const ion = [0, 0, 0, 0];
    const dead = 0.02;
    if (local.x > dead) ion[1] = clamp(local.x * 4, 0, 1);
    else if (local.x < -dead) ion[0] = clamp(-local.x * 4, 0, 1);
    if (local.y > dead) ion[3] = clamp(local.y * 4, 0, 1);
    else if (local.y < -dead) ion[2] = clamp(-local.y * 4, 0, 1);
    if (local.z < -0.9) { ion[0] = Math.max(ion[0], .5); ion[2] = Math.max(ion[2], .5); }
    return ion;
  }

  /** 切入圆轨道：锁定轨道平面、吸附半径、切换为切向速度 */
  _enterCircuit(C, orbitR, radial, vOrbit) {
    const P = this.parking;
    const axis = Math.abs(radial.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const normal = new THREE.Vector3().crossVectors(radial, axis).normalize();
    const tangent = new THREE.Vector3().crossVectors(normal, radial).normalize();
    P.phase = 'circuit';
    P.normal = normal;
    P.trimT = 0;
    this.pos.copy(C).addScaledVector(radial, orbitR);
    this.rig.position.copy(this.pos);
    this.vel.copy(tangent).multiplyScalar(vOrbit);
    this.rig.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);
    this.engineOn = false;
    this.navIon = [0, 0, 0, 0];
    this._navMsg('已入轨 · 临近轨道环绕飞行（发动机维持 / 姿控微调）');
  }

  /** 环绕维持：半径软约束 + 切向速度 + 周期发动机维持与姿控微调 */
  _updateCircuit(dt, C, orbitR, vOrbit, radial) {
    const P = this.parking;
    const d = this.pos.distanceTo(C);
    const tangent = new THREE.Vector3().crossVectors(P.normal, radial).normalize();
    const radialErr = orbitR - d;
    const desired = tangent.clone().multiplyScalar(vOrbit)
      .addScaledVector(radial, clamp(radialErr * 3.2, -vOrbit, vOrbit));
    this.vel.lerp(desired, Math.min(1, dt * 2.2));
    // 半径软吸附：把切向积分累积的径向漂移拉回目标轨道，使 radialErr 收敛到 0
    if (Math.abs(radialErr) > 1e-4) {
      const k = Math.min(1, dt * 2.5);
      this.pos.copy(C).addScaledVector(radial, d + radialErr * k);
      this.rig.position.copy(this.pos);
    }
    this._aimTo(tangent, dt * 1.9);
    this.navIon = this._rcsForTurn(tangent);

    // ⭐ 入轨后主发动机停止工作：圆轨道靠切向速度自然维持，不再周期点火。
    //   仅当半径出现明显偏差时姿控短促介入；偏差归零后发动机与姿控全部熄火。
    this.engineOn = false;
    P.trimT = (P.trimT || 0) + dt;
    if (Math.abs(radialErr) > orbitR * 0.015) {
      this.navIon = radialErr > 0
        ? [0, 0, .3, 0]   // 轨道偏低 → 推 −Y 侧姿控
        : [.3, 0, 0, 0];  // 轨道偏高 → 推 −X 侧姿控
    } else {
      this.navIon = [0, 0, 0, 0];
    }
    if (P.trimT % 6 < dt) this._navMsg('临近轨道环绕中 · 发动机已熄火 / 轨道由切向速度维持');
  }

  _navMsg(suffix) {
    if (!this.destId) return;
    const name = PLANETS.concat(MOONS).find(x => x.id === this.destId)?.name || this.destId;
    this._msg(name + ' · ' + suffix);
  }

  /**
   * 从机体四元数提取相对世界的航向/俯仰/滚转。
   * 机头 = 局部 +Z，天顶 = 局部 +Y；世界黄道面为 XZ，世界天顶 = +Y。
   */
  _attitude() {
    const q = this.rig.quaternion;
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);   // 机头
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);    // 机体天顶
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q); // 机体右
    // 航向：机头在水平面 XZ 投影的方位角（+Z=0，逆时针为正）
    const yaw = Math.atan2(fwd.x, fwd.z) / DEG;
    // 俯仰：机头抬高多少（+Y 分量）
    const pitch = Math.asin(clamp(fwd.y, -1, 1)) / DEG;
    // 滚转：机体天顶相对「水平天顶」绕机头的倾角
    let horizUp = new THREE.Vector3(0, 1, 0).addScaledVector(fwd, -fwd.y);
    if (horizUp.lengthSq() < 1e-6) horizUp = up.clone();
    horizUp.normalize();
    const cosR = clamp(up.dot(horizUp), -1, 1);
    const sinR = clamp(right.dot(horizUp), -1, 1);
    const roll = Math.atan2(sinR, cosR) / DEG;
    return { yaw: ((yaw % 360) + 360) % 360, pitch, roll: -roll };
  }

  /**
   * 叠加天体引力加速度（2026-12-16 新增，2026-12-19 改标定）。
   *
   * 物理模型：a = -μ · r̂ / r²，只在该天体的「引力范围」（GRAV_RANGE_K × 观测半径）内生效；
   * 多个天体范围重叠时加速度矢量相加（例如在木星卫星附近同时受木星 + 卫星引力）。
   *
   * 标定（2026-12-19 用户要求：所有天体轨道都按「5 分钟一圈」）：
   *   每个天体按「停泊圆轨道周期 = ORBIT_PERIOD」反推引力常数：
   *     μ_b = ω² · r_orbit³     （ω = 2π/ORBIT_PERIOD，r_orbit = 1.14R）
   *   ⇒ 在 r_orbit 处，圆轨道角速度正好是 ω，周期 300 s（各天体一致，不再按
   *     真实表面重力比缩放 —— 那会让月球轨道 10 分钟、木星 5 分钟，不统一）。
   *   地球单独用入轨高度（ISS 同高 1.066R）定标：入轨即 5 分钟圆轨道。
   */
  _applyGravity(dt) {
    const acc = this._gravityAt(this.pos);
    if (acc.lengthSq() > 0) this.vel.addScaledVector(acc, dt);
  }

  _gravityAt(pos) {
    const acc = this._grav || (this._grav = new THREE.Vector3());
    acc.set(0, 0, 0);
    this._gravMag = 0;
    this._gravBody = null;
    const bodies = this.scene && this.scene.bodies;
    if (!bodies) return acc;
    const earth = bodies.get('earth');
    const rE = Math.max(0.5, (earth && earth.r) || 3);
    // 地球入轨圆轨道半径：r = R⊕·(1+420/6371)
    const rLaunchE = rE * (1 + EARTH_LAUNCH_ALT);
    for (const [id, b] of bodies) {
      if (!b || !b.group || !b.group.position) continue;
      const rb = Math.max(1e-3, b.r || 0);
      let mu, rInf;
      if (b.isSun || id === 'sun') {
        mu = SUN_SURF_G * rb * rb;
        rInf = rb * 1.35;
      } else {
        // μ = ω² · r_orbit³ ⇒ r_orbit 处圆轨道周期恰为 ORBIT_PERIOD
        const ro = (id === 'earth') ? rLaunchE : parkingRadius(rb);
        mu = ORBIT_OMEGA * ORBIT_OMEGA * ro * ro * ro;
        rInf = rb * GRAV_RANGE_K;
      }
      const dx = pos.x - b.group.position.x;
      const dy = pos.y - b.group.position.y;
      const dz = pos.z - b.group.position.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > rInf * rInf || d2 < 1e-12) continue;
      const d = Math.sqrt(d2);
      const a = mu / d2;                        // 引力加速度大小
      acc.x -= a * dx / d;
      acc.y -= a * dy / d;
      acc.z -= a * dz / d;
      if (a > this._gravMag) {
        this._gravMag = a;
        this._gravBody = (b.data && b.data.name) || id;
      }
    }
    return acc;
  }

  /** 表面重力相对地球的比值：g/g⊕ = (M/M⊕)·(R⊕/R)² */
  _surfaceGravityRel(b) {
    const d = b && b.data;
    if (!d || !(d.radius > 0)) return 0;
    let M = d.mass;
    if (M == null) M = BODY_MASS[d.id];
    // 未知质量：按地球平均密度的一半估算（对不规则小卫星足够）
    if (M == null) M = Math.pow(d.radius / EARTH_RADIUS_KM, 3) * (EARTH_MASS * 0.5);
    const ratio = (M / EARTH_MASS) * Math.pow(EARTH_RADIUS_KM / d.radius, 2);
    return Number.isFinite(ratio) && ratio > 0 ? ratio : 0;
  }

  _resolveCollision() {
    for (const [id, b] of this.scene.bodies) {
      if (!b.group) continue;
      const r = Math.max(0.05, b.r || 0);
      const d = this.pos.clone().sub(b.group.position);
      const len = d.length();
      if (len > r * 1.06 || len < 1e-6) continue;
      d.multiplyScalar(1 / len);
      this.pos.copy(b.group.position).addScaledVector(d, r * 1.06);
      this.rig.position.copy(this.pos);
      const vn = this.vel.dot(d);
      if (vn < 0) this.vel.addScaledVector(d, -vn * 1.3);
    }
  }

  /* ─────────────── 相机 / HUD ─────────────── */

  /**
   * 追随视角（2026-12-16 起：视角随机头指向转；2026-12-19 起：拖拽环视 + 松开自动回正）。
   *
   * ① 位置跟随：target 与相机同步平移到飞行器位置。
   * ② 姿态跟随：把「相机相对飞行器的偏移」与 camera.up 一起按机体本帧的转角 dq
   *    旋转 —— 机头转到哪，视线就跟着转到哪，机头指向始终保持在画面中心方向。
   * ③ 拖拽环视：按住左键期间（this._dragging）方向交给 OrbitControls，玩家可绕飞船
   *    看四周；松开后把「相机相对飞船的方向」用四元数球面插值平滑拉回默认追尾方向
   *    （this._chaseBaseOff：正后方略抬高），距离保留用户滚轮缩放的结果。
   *
   * ⚠️ 必须先平移再旋转；且 exit() 里要把 camera.up 还原成世界天顶。
   */
  updateCamera(dt) {
    if (!this.active) return;
    // 发射入轨过场期间覆盖层全屏遮住主场景：相机保持不动，入轨时由 _resetChaseCamera 重置
    if (this.phase === 'launch') { this._camLastQ = null; return; }
    const focus = this.rig.position;
    const delta = focus.clone().sub(this.controls.target);
    if (delta.lengthSq() > 1e-12) {
      this.controls.target.copy(focus);
      this.camera.position.add(delta);
    }
    const q = this.rig.quaternion;
    if (!this._camLastQ) { this._camLastQ = q.clone(); return; }
    const dq = q.clone().multiply(this._camLastQ.clone().invert());
    this._camLastQ.copy(q);
    // 本帧几乎没转（|dq.w| ≈ 1）→ 跳过，避免浮点误差累积
    if (Math.abs(dq.w) <= 0.9999999) {
      const off = this.camera.position.clone().sub(this.controls.target).applyQuaternion(dq);
      this.camera.position.copy(this.controls.target).add(off);
      this.camera.up.applyQuaternion(dq).normalize();
    }

    // ② 拖拽环视中：方向完全交给 OrbitControls，不干预
    if (this._dragging) return;

    // ③ 用户拖拽过视角 → 保持用户调好的方向（不再自动回正）；仅维持相机天顶跟随机体
    if (this._userOrbit) {
      const upWanted = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
      if (this.camera.up.dot(upWanted) < 0.999999) {
        const kk = 1 - Math.exp(-(dt || 1 / 60) * 7);
        this.camera.up.lerp(upWanted, kk).normalize();
      }
      return;
    }

    // ④ 未拖拽过：方向平滑对齐默认机位（后上方 3/4），距离保留滚轮缩放结果
    const offW = this.camera.position.clone().sub(this.controls.target);
    const dist = offW.length();
    if (dist < 1e-9) return;
    const invQ = q.clone().invert();
    const dirL = offW.multiplyScalar(1 / dist).applyQuaternion(invQ).normalize();
    const baseL = this._chaseBaseOff.clone().normalize();
    const k = 1 - Math.exp(-(dt || 1 / 60) * 7);      // 约 0.4 s 回到默认视角
    if (dirL.dot(baseL) < 0.9999995) {
      // 球面插值：即使视角转到正前方（180°）也能稳定绕回，不会穿过零向量
      const rot = new THREE.Quaternion().setFromUnitVectors(dirL, baseL);
      const part = new THREE.Quaternion().slerpQuaternions(new THREE.Quaternion(), rot, k);
      dirL.applyQuaternion(part).normalize();
      this.camera.position.copy(this.controls.target)
        .addScaledVector(dirL.applyQuaternion(q), dist);
    }
    // 相机天顶对齐机体天顶
    const upWanted = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    if (this.camera.up.dot(upWanted) < 0.999999) {
      this.camera.up.lerp(upWanted, k).normalize();
    }
  }

  _updateHud() {
    if (this.phaseEl) {
      const d = this.detail ? this.detail.getState() : null;
      const arm = d ? (d.anim ? ' · ' + STOW_LABEL(d.anim.phase)
        : ' · ' + (ARM_LABEL[d.armMode] || d.armMode)) : '';
      const sep = d && d.sep !== 'docked' ? ' · 能源舱' + SEP_LABEL[d.sep] : '';
      const navLabel = this.auto
        ? (this.parking && this.parking.phase === 'circuit' ? '环绕飞行'
          : this.parking && this.parking.phase === 'brake' ? '制动入轨' : '自主巡航')
        : null;
      const map = { idle: '待命', launch: '火箭发射中', orbit: navLabel || '手动驾驶' };
      const eng = this.energyFull ? '' : ' · ⚡' + Math.floor(this.energy) + (this.charging ? '%(充电中)' : '%');
      this.phaseEl.textContent = (map[this.phase] || this.phase) + eng + arm + sep;
    }
    if (this.stageEl && this.detail) {
      const d = this.detail.getState();
      this.stageEl.textContent = d.anim
        ? STOW_LABEL(d.anim.phase) + '（' + d.anim.target + '）'
        : '状态：' + (d.armMode === 'stowed' ? '已入舱（盖闭合）' : '已展开');
    }
    // 姿态仪：数字读数 + 人工地平线（滚转反向旋转圆盘、俯仰上下平移）
    const att = this._attitude();
    const sgn = (n) => (n >= 0 ? '+' : '−') + String(Math.abs(Math.round(n))).padStart(2, '0') + '°';
    if (this.attEls) {
      if (this.attEls.yaw) this.attEls.yaw.textContent = String(Math.round(att.yaw) % 360).padStart(3, '0') + '°';
      if (this.attEls.pitch) this.attEls.pitch.textContent = sgn(att.pitch);
      if (this.attEls.roll) this.attEls.roll.textContent = sgn(att.roll);
      if (this.attEls.tape) this.attEls.tape.textContent = String(Math.round(att.yaw) % 360).padStart(3, '0') + '°';
      if (this.attEls.disc) {
        const shift = clamp(att.pitch * 0.9, -42, 42);
        this.attEls.disc.style.transform = `rotate(${(-att.roll).toFixed(1)}deg) translateY(${shift.toFixed(1)}px)`;
      }
    }
    if (this.speedEl) {
      const near = this._nearestBody();
      let text = this.vel.length().toFixed(2) + ' u/s';
      if (near) text += '  ≈ ' + fmtSpeed(this.vel.length() * localOrbitKmPerUnit(near.body));
      this.speedEl.textContent = text;
    }
    if (this.nearEl) {
      const n = this._nearestBody();
      if (!n) { this.nearEl.textContent = '—'; return; }
      const altKm = Math.max(0, n.dist) * (n.body.data.radius / Math.max(1e-6, n.radius));
      let text = n.body.data.name + ' · ' + fmtKm(altKm);
      // 处于引力范围内 → 顺带显示当前引力加速度（u/s²）
      if (this._gravMag > 1e-5 && this._gravBody) {
        // 5 分钟轨道对应的引力加速度在 1e-3 量级 ⇒ 小值多给两位小数，避免显示成 0.00
        text += ' · 引力 ' + (this._gravMag >= 0.01 ? this._gravMag.toFixed(2) : this._gravMag.toFixed(4)) + ' u/s²';
      }
      this.nearEl.textContent = text;
    }
  }

  _nearestBody() {
    let best = null;
    for (const [id, b] of this.scene.bodies) {
      if (!b.group || !b.data || b.isSun) continue;
      const r = Math.max(1e-6, b.r || 1);
      const dist = this.pos.distanceTo(b.group.position) - r;
      if (!best || dist < best.dist) best = { id, body: b, radius: r, dist };
    }
    return best;
  }

  /** 供浏览器探针读取继承后的机构与导航状态 */
  probe() {
    const b = this.destId ? this.scene.bodies.get(this.destId) : null;
    const dist = b ? this.pos.distanceTo(b.group.position) : null;
    return JSON.stringify({
      active: this.active, phase: this.phase, ready: this.ready,
      auto: this.auto, destId: this.destId,
      navPhase: this.parking ? this.parking.phase : null,
      navIon: this.navIon.map(n => +n.toFixed(2)),
      engineOn: this.engineOn,
      distToTarget: dist == null ? null : +dist.toFixed(3),
      targetR: b ? +(b.r || 0).toFixed(3) : null,
      orbitPeriod: ORBIT_PERIOD,
      shipSpan: SHIP_SPAN,
      attitude: this.phase === 'orbit' ? this._attitude() : null,
      camDist: this.camera.position.distanceTo(this.controls.target),
      refVisible: this.attitudeRef ? this.attitudeRef.visible : false,
      launchAltKm: this.phase === 'orbit'
        ? +(((this.pos.length() - 3) / 3) * 6371).toFixed(0) : null,
      cutscene: this.phase === 'launch',
      cargo: null,
      gravity: +this._gravMag.toFixed(4),
      gravityBody: this._gravBody,
      omega: this.omega.toArray().map(n => +n.toFixed(3)),
      camUp: this.camera.up.toArray().map(n => +n.toFixed(3)),
      camOffLocal: (() => {
        // 相机在机体坐标系里的偏移（姿态跟随后应保持不变）
        const off = this.camera.position.clone().sub(this.controls.target)
          .applyQuaternion(this.rig.quaternion.clone().invert());
        return off.toArray().map(n => +n.toFixed(4));
      })(),
      detail: this.detail ? this.detail.getState() : null,
      pos: this.pos.toArray().map(n => +n.toFixed(3)),
      vel: this.vel.toArray().map(n => +n.toFixed(3)),
    });
  }
}

function STOW_LABEL(i) { return ['舱门左右打开', '关节归零竖直', '躺倒进入机体', '舱门左右合拢'][i] || '机构'; }
// HUD 里不要直接暴露内部状态值（原来 zh 模式会显示 "· stowed"）
const ARM_LABEL = { stowed: '已收拢', deployed: '已展开', animating: '动作中' };
const SEP_LABEL = { leaving: '分离中', gone: '已脱离', returning: '对接中' };
function localOrbitKmPerUnit(body) {
  const rkm = Math.max(1, body.data && body.data.radius ? body.data.radius : 6371);
  const muEarth = 398600.4418;
  const mu = body.id === 'earth' ? muEarth : muEarth * Math.pow(rkm / 6371, 3);
  const vReal = Math.sqrt(mu / (1.1 * rkm));           // 真实圆轨道速度（1.1R 处，km/s）
  // 场景里该天体停泊轨道（5 分钟一圈）的速度（u/s）⇒ 换算系数
  const R = Math.max(0.05, body.r || 3);
  const vSim = ORBIT_OMEGA * parkingRadius(R);
  return vReal / Math.max(1e-9, vSim);
}
function fmtSpeed(kmS) {
  if (!Number.isFinite(kmS)) return '—';
  if (kmS >= 1) return kmS.toFixed(2) + ' km/s';
  if (kmS >= 0.001) return (kmS * 1000).toFixed(0) + ' m/s';
  return '0 m/s';
}
function fmtKm(km) {
  if (!Number.isFinite(km)) return '—';
  if (km >= 1e8) return (km / 1e8).toFixed(2) + ' 亿 km';
  if (km >= 1e4) return (km / 1e4).toFixed(1) + ' 万 km';
  return Math.round(km).toLocaleString('en-US') + ' km';
}
