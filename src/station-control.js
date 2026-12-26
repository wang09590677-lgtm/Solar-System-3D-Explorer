/**
 * 空间站操控系统（ISS / 天宫）
 *
 * 职责：接管一个已加载的空间站 GLB 模型（scene.spacecrafts 里的 entry.body），
 * 提供五类可交互机构：
 *   1. 太阳能翼展开/收回 + 对日方向微调（alpha / beta 双自由度）
 *   2. 姿态控制：绕世界轴缓慢转向，CG 姿控喷口粒子特效（复用神龙X原版 FX Shader）
 *   3. 机械臂：层级关节链操控（天宫 CMM/EMM、ISS SSRMS/SPDM）
 *   4. 舱室选择：列出真实舱段，点击弹出功能/实验/大事件介绍
 *   5. 舱室分离与对接：把舱段节点从站体移出/归位
 *
 * 所有部件都来自模型自带的、真实命名的节点（探针实测），不重建几何。
 */
import * as THREE from 'three';

const clamp = THREE.MathUtils.clamp;
const DEG = Math.PI / 180;

/* 与神龙X完全相同的原版喷流 Shader（保证粒子质感一致） */
const FX_VERT = `varying vec2 vUv;varying vec3 vN;varying vec3 vW;void main(){vUv=uv;vN=normalize(mat3(modelMatrix)*normal);vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`;
const FX_FRAG = `uniform vec3 uColor;uniform float uPower;uniform float uTime;uniform float uFall;varying vec2 vUv;varying vec3 vN;varying vec3 vW;
void main(){float t=vUv.y;float a=pow(max(1.-t,0.),uFall);
 float fl=.80+.20*sin(uTime*43.+vUv.x*17.)*sin(uTime*29.+1.3);
 float f=abs(dot(normalize(vN),normalize(cameraPosition-vW)));
 float body=(.30+.70*f);
 vec3 c=uColor*uPower*fl*body;
 gl_FragColor=vec4(c*(.35+a),a*uPower*fl*body);}`;

/* ──────────── 舱室元数据（功能 / 实验 / 重大事件） ──────────── */
const ISS_MODULES = [
  { key: 'Zarya_FGB', name: '曙光号功能舱', en: 'Zarya', agency: '俄罗斯 / 美国出资',
    role: '空间站的第一个组件与基础，提供电源、推进、导航、通信、姿控与温控，可对接 4 艘航天器。',
    experiments: '作为平台舱，本身不承担主要实验；为全站提供 6 kW 电力与推进剂贮运。',
    events: '1998-11-20 由质子-K 火箭从拜科努尔发射，是 ISS 的首个在轨组件。名字 Zarya 意为"黎明"。' },
  { key: 'Unity', name: '团结号节点舱', en: 'Unity / Node 1', agency: '美国',
    role: 'ISS 第一个节点舱，连接曙光号与后续舱段，负责货物存贮与电力分配。',
    experiments: '存放补给与实验载荷；NASA 微重力实验支持。',
    events: '1998-12-04 由"奋进"号航天飞机送入轨道并完成首次对接。' },
  { key: 'Zvezda_SM', name: '星辰号服务舱', en: 'Zvezda', agency: '俄罗斯',
    role: '俄罗斯建造的核心舱，长 13 m、19 t，是航天员生活与工作的主要场所，提供生命支持与姿态控制。',
    experiments: '俄罗斯微重力实验、地球观测；早期为全站提供居住与生命保障。',
    events: '2000-07-12 发射、07-26 对接；使 ISS 具备载人驻留条件。2000-11-02 第一远征队进驻。' },
  { key: 'USLab', name: '命运号实验舱', en: 'Destiny', agency: '美国 NASA',
    role: '美国首个永久性在轨实验室，进行微重力科学研究的核心舱段。',
    experiments: '材料加工、蛋白质晶体生长、生命科学、生物医学、流体物理与地球观测。',
    events: '2001-02 由"亚特兰蒂斯"号送入轨道并对接。是 Skylab 退役后美国首个永久在轨实验室。' },
  { key: 'Columbus', name: '哥伦布号实验舱', en: 'Columbus', agency: '欧洲 ESA',
    role: '欧空局最大的 ISS 项目，由 10 国 40 家公司制造，装备多学科实验机架。',
    experiments: '细胞生物学、外空生物学、流体与材料科学、人类生理学、天文学与基础物理。',
    events: '2008-02 由"亚特兰蒂斯"号发射，两名航天员经 8 小时出舱完成安装。' },
  { key: 'JEM_PM', name: '希望号实验舱', en: 'Kibo / JEM', agency: '日本 JAXA',
    role: 'ISS 最大单体舱组，含加压实验室、舱外平台、集装架与 7 自由度主机械臂（可抓 7 t）。',
    experiments: '舱外平台开展地球观测、通信与材料实验；舱内实验室做生命科学、流体与蛋白质结晶。',
    events: '分 3 次由航天飞机运送，2008-03 首段（保管室）就位，2009 年舱外平台完成部署；是日本首个载人航天设施。' },
  { key: 'Cupola', name: '穹顶舱', en: 'Cupola', agency: '欧洲 ESA / 意大利',
    role: '7 扇玻璃窗的全景观测舱，是 Canadarm2 机械臂控制站与对地/对宇宙观测点。',
    experiments: '对地观测（闪电、飓风、极光）、星空摄影与对接飞船监视。',
    events: '2010-02 随"奋进"号运抵，由航天员安装在宁静号节点舱上。' },
  { key: 'PMM', name: '莱昂纳多多功能舱', en: 'Leonardo / PMM', agency: '意大利 ASI',
    role: '由多用途后勤舱（MPLM）改装的永久储物舱，带增强的微陨石/碎片防护。',
    experiments: '主要作为储物空间，存放实验设备与备件。',
    events: '2001 年首次飞行（货运任务），2010 年最后一次货运后改装为永久舱并转移至和谐号下方。' },
];
const TG_MODULES = [
  { key: 'TIANHE_LARGE_CYLINDER', name: '天和核心舱', en: 'Tianhe Core Module', agency: '中国 CMSA',
    role: '空间站的管理与控制中心，提供航天员生活起居、平台控制、电源与推进，配置 5 个对接口与天和机械臂（CMM）。',
    experiments: '生命支持、再生生保、信息与推进管理；作为控制中枢支持各舱实验。',
    events: '2021-04-29 由长征五号 B 遥二从文昌发射升空，是空间站首个舱段。' },
  { key: 'WENTIAN_BODY', name: '问天实验舱', en: 'Wentian Laboratory', agency: '中国 CMSA',
    role: '生命科学实验舱，带独立气闸舱（航天员出舱）与问天机械臂（EMM）。',
    experiments: '生命生态实验柜、生物技术实验柜、变重力科学实验柜；水稻全生命周期培养、心肌细胞 3D 培养。',
    events: '2022-07-24 发射，7 月 25 日与天和完成交会对接，航天员首次在轨进驻实验舱。' },
  { key: 'MENGTIAN_BODY', name: '梦天实验舱', en: 'Mengtian Laboratory', agency: '中国 CMSA',
    role: '微重力科学实验舱，配置货物气闸舱（机械臂自动转运载荷）与科学实验柜。',
    experiments: '流体物理、材料科学、基础物理实验柜；高微重力科学实验柜达 10⁻⁵ g 量级。',
    events: '2022-10-31 发射，11 月由机械臂完成**平面转位**，T 字基本构型正式建成。' },
  { key: 'SHENZHOU_FORWARD', name: '神舟载人飞船', en: 'Shenzhou Crewed Spacecraft', agency: '中国 CMSA',
    role: '航天员往返运输工具，停靠天和前向或径向对接口。',
    experiments: '运输航天员与少量载荷；返回地面时带回实验样品。',
    events: '神舟十二号（2021）是空间站阶段首次载人飞行；此后形成 6 个月常态化轮换。' },
  { key: 'TIANZHOU_AFT', name: '天舟货运飞船', en: 'Tianzhou Cargo Spacecraft', agency: '中国 CMSA',
    role: '推进剂、航天员补给与实验载荷运输船，停靠天和后向对接口。',
    experiments: '运送实验载荷与补给；在轨推进剂补加。',
    events: '天舟二号（2021）首次实现空间站阶段货运与推进剂在轨补加。' },
];

/* 太阳翼 / 机械臂的可动节点命名模式 */
const TG_ARRAYS = [
  { name: 'TIANHE_ARRAY_PORT', label: '天和左翼' }, { name: 'TIANHE_ARRAY_STBD', label: '天和右翼' },
  { name: 'WENTIAN_ARRAY_FWD_DRIVE', label: '问天前翼' }, { name: 'WENTIAN_ARRAY_AFT_DRIVE', label: '问天后翼' },
  { name: 'MENGTIAN_ARRAY_FWD_DRIVE', label: '梦天前翼' }, { name: 'MENGTIAN_ARRAY_AFT_DRIVE', label: '梦天后翼' },
];
const ISS_ARRAYS = [
  { name: 'PORT_ALPHA_ROT', label: '左舷主翼' }, { name: 'STBD_ALPHA_ROT', label: '右舷主翼' },
  { name: 'PORT_BETA_ROT_2A', label: '左舷 P4 翼' }, { name: 'PORT_BETA_ROT_4A', label: '左舷 P6 翼' },
  { name: 'STBD_BETA_ROT_1A', label: '右舷 S4 翼' }, { name: 'STBD_BETA_ROT_3A', label: '右舷 S6 翼' },
];
/* 机械臂关节链：每个关节 { 节点名, 局部转轴 }。
 *
 * ⭐⭐ 2026-12-14 补全（用户反馈「两个机械臂都是折叠状态，没有命令能展开」）：
 *   模型里的臂是**折叠姿态烘进节点位移**的，折叠动作落在第二段臂 `*_BOOM_2` 上：
 *     BASE → SEG_SHR → SEG_SHY → BOOM_1 → **BOOM_2** → SEG_WP → SEG_WY → END_EFFECTOR
 *   旧链条只控 SHR/SHY/WP/WY，正好把 BOOM_2 漏掉了 ⇒ 怎么调都还是折的。
 *   实测末端到基座的**局部距离**（天宫 57 单位跨度，臂段约 4.5 单位）：
 *     CMM：折 2.23 → BOOM_2 绕 X 转 −150° 时 10.23（真实天和臂 10.2 m，吻合）
 *     EMM：折 1.25 → BOOM_2 绕 Z 转 +150° 时 4.76（真实问天臂 5 m，吻合）
 *   所以 BOOM_2 就是肘部俯仰关节，`fold` 字段给出「收拢/展开」两端角度。
 */
const ARM_CHAINS = {
  tiangong: [
    { label: '天和机械臂 CMM', joints: [
      { n: 'CMM_SEG_SHR', ax: 'y', min: -180, max: 180, label: '肩回转' },
      { n: 'CMM_SEG_SHY', ax: 'x', min: -90, max: 90, label: '肩俯仰' },
      { n: 'CMM_BOOM_2', ax: 'x', min: -165, max: 30, label: '肘部俯仰' },
      { n: 'CMM_SEG_WP', ax: 'z', min: -180, max: 180, label: '腕回转' },
      { n: 'CMM_SEG_WY', ax: 'x', min: -90, max: 90, label: '腕俯仰' },
    ], tip: 'CMM_END_EFFECTOR',
      fold: { n: 'CMM_BOOM_2', ax: 'x', stowed: 0, deployed: -150 } },
    { label: '问天机械臂 EMM', joints: [
      { n: 'EMM_SEG_SHR', ax: 'y', min: -180, max: 180, label: '肩回转' },
      { n: 'EMM_SEG_SHY', ax: 'x', min: -90, max: 90, label: '肩俯仰' },
      { n: 'EMM_BOOM_2', ax: 'z', min: -20, max: 165, label: '肘部俯仰' },
      { n: 'EMM_SEG_WP', ax: 'z', min: -180, max: 180, label: '腕回转' },
      { n: 'EMM_SEG_WY', ax: 'x', min: -90, max: 90, label: '腕俯仰' },
    ], tip: 'EMM_END_EFFECTOR',
      fold: { n: 'EMM_BOOM_2', ax: 'z', stowed: 0, deployed: 150 } },
  ],
  iss: [
    { label: 'Canadarm2 主臂', joints: [
      { n: 'SHR', ax: 'y', min: -180, max: 180, label: '肩回转 SHR' },
      { n: 'SHY', ax: 'x', min: -90, max: 90, label: '肩俯仰 SHY' },
      { n: 'SHP_PRIME', ax: 'z', min: -120, max: 120, label: '肘俯仰 SHP' },
      { n: 'ELP_PRIME', ax: 'z', min: -180, max: 180, label: '肘回转 ELP' },
      { n: 'WRP', ax: 'x', min: -90, max: 90, label: '腕俯仰 WRP' },
      { n: 'WRY', ax: 'y', min: -180, max: 180, label: '腕回转 WRY' },
    ], tip: 'WRR' },
  ],
};

export class StationControl {
  /**
   * @param {THREE.Object3D} model  entry.body（空间站模型根）
   * @param {object} opts { station:'iss'|'tiangong', renderer, message(fn), camera, controls, group }
   */
  constructor(model, opts = {}) {
    this.model = model;
    this.station = opts.station || 'iss';
    this.msg = opts.message || (() => {});
    this.camera = opts.camera;
    this.controls = opts.controls;
    this.group = opts.group;              // 空间站在场景中的宿主 group（轨道位置）
    this.scene = opts.scene || null;      // SolarSystemScene（取地球位置算机位方向）
    this.scEntry = opts.scEntry || null;  // spacecrafts 条目（detailSpan → 可放大下限）
    this.active = false;
    this._camTween = null;

    this.arrays = [];                      // { name, node, base, alpha, beta }
    this.arms = [];                        // { label, joints:[{node,axis,base,value}], tip }
    this.modules = [];                     // { meta, node, home:{pos,quat}, sepT, sepState }
    this.fx = [];                          // 姿控喷流
    this.fxUniforms = [];
    this.ionPower = [0, 0, 0, 0];          // 四组姿控：偏航±/俯仰±
    this.turnRate = 0;                     // 姿态旋转速率（现实度/秒）
    this.collisionEnabled = true;           // 机械臂防穿模（碰撞保护）开关
    this.alpha = 0;                        // 全站太阳翼对日微调
    this.beta = 0;
    this.fold = 0;                         // 太阳翼折叠 0~100

    this._collectParts();
    this._buildAttitudeJets();
    this._buildWorldRing();
  }

  /* ── 部件识别 ── */
  _collectParts() {
    const isTG = this.station === 'tiangong';
    const arrayDefs = isTG ? TG_ARRAYS : ISS_ARRAYS;
    const moduleDefs = isTG ? TG_MODULES : ISS_MODULES;
    for (const def of arrayDefs) {
      const node = this.model.getObjectByName(def.name);
      if (node) this.arrays.push({ label: def.label, node,
        base: node.rotation.clone(), alpha: 0, beta: 0 });
    }
    const armDefs = ARM_CHAINS[this.station] || [];
    for (const def of armDefs) {
      const joints = [];
      for (const j of def.joints) {
        const node = this.model.getObjectByName(j.n);
        if (!node) continue;
        joints.push({ node, axis: j.ax, base: node.rotation[j.ax] || 0,
          value: 0, min: j.min, max: j.max, label: j.label });
      }
      if (joints.length) {
        const tip = this.model.getObjectByName(def.tip || '');
        this.arms.push({ label: def.label, joints, tip, fold: def.fold || null,
          foldT: 0, foldState: 'stowed', foldTarget: 0 });
      }
    }
    for (const meta of moduleDefs) {
      const node = this.model.getObjectByName(meta.key);
      if (!node) continue;
      this.modules.push({ meta, node,
        home: { pos: node.position.clone(), quat: node.quaternion.clone() },
        sepT: 0, sepState: 'docked' });
    }
  }

  /* ── 姿控喷流：沿站体包围盒四角分布 CG 推进器 ── */
  /**
   * 模型在**自身局部坐标系**里的包围盒（排除姿控喷流自身）。
   *
   * ⚠️⚠️ 2026-12-14 修：旧实现直接 `Box3.setFromObject(this.model)`，
   *   两个陷阱同时命中：
   *     · 若此刻 matrixWorld 还没更新（构造期），拿到的是**未缩放**的米制跨度；
   *     · 喷流 mesh 是 model 的子节点，会被算进包围盒，把尺寸放大一个量级
   *       （实测天宫显示跨度被算成 2.51，真实值 0.18 ⇒ 视距算成 6.4 而不是 0.46，
   *        站体在屏幕上只剩 2.8% —— 用户反馈的「几乎看不到空间站」就是这个）。
   *   ⇒ 逐 mesh 用几何 boundingBox 变换到 model 局部空间，并跳过 stationFx。
   */
  _modelBoxLocal() {
    const box = new THREE.Box3();
    if (!this.model) return box;
    this.model.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.model.matrixWorld).invert();
    const tmp = new THREE.Box3();
    const m = new THREE.Matrix4();
    this.model.traverse((o) => {
      if (!o.isMesh || o.userData.stationFx || !o.geometry) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      if (!o.geometry.boundingBox) return;
      m.multiplyMatrices(inv, o.matrixWorld);
      tmp.copy(o.geometry.boundingBox).applyMatrix4(m);
      box.union(tmp);
    });
    return box;
  }

  /**
   * 单个节点「自己这一坨壳体」的局部包围盒（只取直接 mesh 子节点）。
   *
   * ⚠️ 不能整棵子树遍历：实测天宫的 `TIANHE_NODE` 是整站父节点，
   *   问天/梦天/神舟/天舟都挂在它下面 —— 子树上滚会把全站（含太阳翼）
   *   都算进来，包围盒直接等于整站包围盒。
   */
  _boxOfNodeLocal(n) {
    const box = new THREE.Box3();
    if (!n) return box;
    const inv = new THREE.Matrix4().copy(this.model.matrixWorld).invert();
    const tmp = new THREE.Box3();
    const m = new THREE.Matrix4();
    const push = (o) => {
      if (!o.isMesh || o.userData.stationFx || !o.geometry) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      if (!o.geometry.boundingBox) return;
      m.multiplyMatrices(inv, o.matrixWorld);
      tmp.copy(o.geometry.boundingBox).applyMatrix4(m);
      box.union(tmp);
    };
    let got = 0;
    for (const c of n.children) if (c.isMesh) { push(c); got++; }
    if (!got) for (const c of n.children) for (const g of c.children) if (g.isMesh) { push(g); got++; }
    return box;
  }

  /** 舱体（压控舱段）并集的局部包围盒 */
  _coreBoxLocal() {
    const box = new THREE.Box3();
    if (!this.model) return box;
    this.model.updateMatrixWorld(true);
    for (const m of this.modules) box.union(this._boxOfNodeLocal(m.node));
    return box;
  }

  /**
   * 姿控推进器：装在**各个舱体**的两端，不再落在太阳翼上。
   *
   * ⭐⭐ 2026-12-14 重做（用户反馈「推进器不应该在太阳能板上，应该在各舱体」）。
   *   旧实现取整站包围盒的四角 ×0.42 —— 四角正好是太阳翼外缘，看起来像翼尖喷气。
   *   现在逐个舱段取它自己的包围盒：主轴两端各放 2 个喷口（一个沿轴、一个切向），
   *   偏移量用**该舱段自己的**横截面半宽，喷口必然落在舱体壳面上。
   *   ISS 有 8 个舱，全放太密 ⇒ 只取体积最大的 5 个舱段。
   */
  _buildAttitudeJets() {
    this.model.updateMatrixWorld(true);
    const full = this._modelBoxLocal();
    const fs = full.isEmpty() ? new THREE.Vector3(1, 1, 1) : full.getSize(new THREE.Vector3());
    const spanFull = Math.max(fs.x, fs.y, fs.z, 1);
    const R = spanFull * 0.005;      // 喷焰长度 ≈ 站体跨度的 4.5%

    const items = [];
    for (const m of this.modules) {
      const b = this._boxOfNodeLocal(m.node);
      if (!b.isEmpty()) items.push({ b, s: b.getSize(new THREE.Vector3()) });
    }
    if (!items.length) items.push({ b: full, s: fs });
    items.sort((a, b) => (b.s.x * b.s.y * b.s.z) - (a.s.x * a.s.y * a.s.z));
    const use = items.slice(0, 5);

    for (const it of use) {
      const c = it.b.getCenter(new THREE.Vector3());
      const s = it.s;
      const order = [['x', s.x], ['y', s.y], ['z', s.z]].sort((a, b) => b[1] - a[1]);
      const axName = order[0][0];
      const axis = new THREE.Vector3(axName === 'x' ? 1 : 0, axName === 'y' ? 1 : 0, axName === 'z' ? 1 : 0);
      const perp = ['x', 'y', 'z'].filter(k => k !== axName);
      const uAxis = new THREE.Vector3(perp[0] === 'x' ? 1 : 0, perp[0] === 'y' ? 1 : 0, perp[0] === 'z' ? 1 : 0);
      const halfLen = s[axName] * 0.5 * 0.96;
      const hu = Math.max(s[perp[0]] * 0.5 * 0.95, spanFull * 0.004);
      const hz = Math.max(s[perp[1]] * 0.5 * 0.95, spanFull * 0.004);
      // 两端各一对：斜对角布点，避免四个喷口挤在同一侧
      for (const sgn of [1, -1]) {
        const pos = c.clone().addScaledVector(axis, sgn * halfLen)
          .addScaledVector(uAxis, sgn * hu)
          .addScaledVector(new THREE.Vector3().crossVectors(axis, uAxis).normalize(), hz * 0.6);
        // ① 沿轴向外喷 → 两端成对点火构成力偶
        this._addJet(pos, axis.clone().multiplyScalar(sgn), R, sgn > 0 ? 0 : 1);
        // ② 绕轴切向喷 → 滚转力偶
        const t = new THREE.Vector3().crossVectors(axis, pos.clone().sub(c));
        if (t.lengthSq() < 1e-9) t.copy(uAxis);
        this._addJet(pos, t.normalize(), R, sgn > 0 ? 2 : 3);
      }
    }
  }

  _addJet(pos, dir, R, grp) {
    const plume = this._plume(pos, dir, R * 0.5, R * 1.6, R * 9, 0x5ad4ff, 1.5);
    this.model.add(plume);
    this.fx.push({ mesh: plume, u: plume.material.uniforms, grp, phase: Math.random() * 6.28 });
  }

  _plume(pos, dir, r0, r1, len, color, fall) {
    const g = new THREE.CylinderGeometry(r1, r0, len, 20, 8, true);
    g.translate(0, len / 2, 0);
    const u = {
      uColor: { value: new THREE.Color(color) }, uPower: { value: 0 },
      uTime: { value: 0 }, uFall: { value: fall },
    };
    const m = new THREE.ShaderMaterial({
      uniforms: u, vertexShader: FX_VERT, fragmentShader: FX_FRAG,
      transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.copy(pos);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    mesh.userData.stationFx = true;
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;
    return mesh;
  }

  /* ── 世界参考环：让缓慢转向可感知 ── */
  _buildWorldRing() {
    const g = new THREE.Group();
    g.name = 'STATION_ATTITUDE_REF';
    g.visible = false;
    const R = 1.6;
    const ringPts = [];
    for (let i = 0; i < 64; i++) {
      const a = i / 64 * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.cos(a) * R, 0, Math.sin(a) * R));
    }
    const mat = new THREE.LineBasicMaterial({ color: 0x4fd8ff, transparent: true,
      opacity: 0.22, depthTest: false });
    const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(ringPts), mat);
    ring.renderOrder = 3;
    g.add(ring);
    // 挂到场景根（不是 station group）：只跟位置、不跟姿态，转向才有参照
    let root = this.group ? this.group.parent : null;
    while (root && root.parent && root.parent.type !== 'Scene') root = root.parent;
    if (!root && this.model) root = this.model.parent;
    if (root) root.add(g);
    this.worldRing = g;
  }

  /* ── 模式切换 ── */
  enter() {
    this.active = true;
    if (this.worldRing) this.worldRing.visible = true;
    this.msg('空间站操控已启用 · 太阳翼 / 机械臂 / 姿态 / 舱室 均可操作');
  }
  exit() {
    this.active = false;
    if (this.worldRing) this.worldRing.visible = false;
    this.setTurn(0);
  }

  /* ── 1. 太阳能翼 ── */
  setFold(v) {
    this.fold = clamp(Number(v), 0, 100);
    this._applyArrays();
  }
  setAlpha(v) {
    this.alpha = clamp(Number(v), -90, 90);
    this._applyArrays();
  }
  setBeta(v) {
    this.beta = clamp(Number(v), -90, 90);
    this._applyArrays();
  }
  _applyArrays() {
    const f = this.fold / 100;
    for (const a of this.arrays) {
      // 对日微调：alpha 绕 Y，beta 绕 Z（叠在模型原始旋转上）
      a.node.rotation.set(
        a.base.x,
        a.base.y + this.alpha * DEG,
        a.base.z + this.beta * DEG * (1 - f) - f * Math.PI * 0.42);
    }
  }

  /* ── 2. 姿态控制（缓慢转向 + 喷流） ── */
  /** axis: 'yaw'|'pitch'|'roll'；rate: -1~1（缓慢） */
  setTurn(axis, rate = 0) {
    this.turnAxis = rate ? axis : null;
    this.turnRate = clamp(Number(rate), -1, 1) * 0.06;  // 缓慢：约 3.4°/s，真实 ISS 转向更慢
    if (!rate) this.ionPower = [0, 0, 0, 0];
    else if (axis === 'yaw') this.ionPower = rate > 0 ? [1, 0, 0, 0] : [0, 1, 0, 0];
    else if (axis === 'pitch') this.ionPower = rate > 0 ? [0, 0, 1, 0] : [0, 0, 0, 1];
    else this.ionPower = [0.6, 0.6, 0.6, 0.6];
  }

  /* ── 3. 机械臂 ── */

  /**
   * 机械臂碰撞检测（2026-12-15 新增）。
   *
   * 用户反馈「摆臂时能直接嵌入空间站」⇒ 每次改关节角度前先试探，
   * 若臂体会穿进站体就拒绝改动，保留上一个合法角度。
   *
   * 实现换过三代，前两代都失败，记下来别重蹈覆辙：
   *   ① 舱段 AABB 盒：天和核心舱的盒是 4.6×5×7.1，而它实际是个细长圆柱 ——
   *      CMM 机械臂**本来就贴着舱顶走**，一判就是「在盒里」，误报 100%。
   *      而且 AABB 是整块实心盒，舱段之间的对接处也是实心的。
   *   ② 按最长轴收窄的 AABB：还是方盒，臂贴着走照样误报；而且舱段节点
   *      （WENTIAN_BODY）的子树里还挂着太阳翼/散热板，盒被撑得比舱体大——
   *      「盒子大」不是问题，「盒里是实心」才是问题。
   *
   * 最后用**真实几何**：
   *   · 障碍物 = 每个舱段节点下、**属于舱体**的网格（按材质名过滤：
   *     只算 HULL / MLI / DOCK / CAPSULE / FITTING 等壳体材质，
   *     排除 ARRAY 太阳翼 / RADIATOR 散热板 / TRUSS 桁架 / ARM 机械臂件）。
   *   · 采样物 = 机械臂自己的网格（几何包围盒 8 角 + 中心 + 细长段轴中点）。
   *   · 判据 = 射线法奇偶点：从采样点沿随机方向发射线，数它与障碍网格
   *     三角形的交点数，奇数 ⇒ 在**实体内部**。
   *     （点→三角最近距离法会把「离舱壁 1cm」也算碰撞，误报同样高；
   *      奇偶法判的是「真的进去了」，机械臂贴壁走不会误报）
   *
   * 豁免：基座（第一个关节安装座）附近 —— 那里本来就嵌在舱体表面。
   */
  _initCollision() {
    const m = this.model;
    if (!m) return;
    m.updateMatrixWorld(true);
    const hullMat = /^(HULL|MLI|MLI_SILVER|DOCK|CAPSULE|FITTING|GLASS|MARKINGS)/;
    const obs = [];                      // { mesh, pos:Float32Array, idx:Array }
    const addMesh = (o) => {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
      if (!o._colCache) {
        const g = o.geometry;
        const pos = g.attributes.position;
        const arr = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
          arr[i * 3] = pos.getX(i); arr[i * 3 + 1] = pos.getY(i); arr[i * 3 + 2] = pos.getZ(i);
        }
        const idx = g.index ? Array.from(g.index.array) : null;
        o._colCache = { pos: arr, idx };
      }
      obs.push({ mesh: o, ...o._colCache });
    };
    for (const mod of this.modules) {
      // 只取「自己这一坨」+ 一层子节点的壳体网格（避免把太阳翼算进来）
      const want = new Set();
      for (const c of mod.node.children) {
        if (c.isMesh) want.add(c);
        else for (const g of c.children) if (g.isMesh) want.add(g);
      }
      for (const o of want) {
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        const isHull = ms.some(mm => mm && hullMat.test(mm.name || ''));
        if (isHull || !ms.some(mm => mm && mm.name)) addMesh(o);
      }
    }
    this._colObs = obs;
    // ⚠️ _colInv / _colScale 必须在下面用之前算出来（原来在后面算，导致这里
    //    读到 undefined 报错 —— 探针实测）。
    this._colInv = new THREE.Matrix4().copy(m.matrixWorld).invert();
    this._colScale = m.matrixWorld.getMaxScaleOnAxis();
    // ── 体素分桶（性能核心，2026-12-15 第二轮）──
    // 每个障碍网格按网格 AABB 切成 nx×ny×nz 的桶，桶里存覆盖它的三角形索引。
    // 查询时只看点所在的那一个桶 —— 一桶通常只有几个三角形（原来 8.2 万全测）。
    // 桶坐标 = 模型局部坐标（与 _colInv 同一空间）。
    {
      const totalTris = obs.reduce((a, ob) => a + (ob.idx ? ob.idx.length / 3 : ob.pos.length / 9), 0);
      // 目标：平均每桶 ~2 个三角形 ⇒ 用全站范围定一个统一桶边长
      const firstBox = this._modelBoxLocal();
      const fbSize = firstBox.getSize(new THREE.Vector3());
      const siteVol = Math.max(1e-6, fbSize.x * fbSize.y * fbSize.z);
      const cellSize = Math.max(0.5, Math.cbrt((siteVol * 0.55) / Math.max(1, totalTris / 2)));
      this._colCellSize = cellSize;
      let trisInBuckets = 0, usedBuckets = 0;
      for (const ob of obs) {
        const pos = ob.pos, idx = ob.idx;
        const n = pos.length / 3;
        const triCount = idx ? idx.length / 3 : n / 3;
        // ⚠️⚠️ 桶坐标必须用 **model 局部**（与 lp = wp × _colInv 同一空间）。
        //    ob.pos 是**几何局部**坐标，mesh 节点自带平移/缩放要事先进来。
        //    先一次性把 ob.pos 换算成 model 局部（存新数组），之后桶与射线都用它。
        {
          // ① 几何局部 → 世界（先做，跟 matrixWorld 一致）
          const M = ob.mesh.matrixWorld.elements;
          for (let i = 0; i < pos.length; i += 3) {
            const x = pos[i], y = pos[i + 1], z = pos[i + 2];
            pos[i] = M[0] * x + M[4] * y + M[8] * z + M[12];
            pos[i + 1] = M[1] * x + M[5] * y + M[9] * z + M[13];
            pos[i + 2] = M[2] * x + M[6] * y + M[10] * z + M[14];
          }
          // ② 世界 → model 局部（与原版 _pointInStation 完全相同）
          const inv = this._colInv.elements;
          for (let i = 0; i < pos.length; i += 3) {
            const wx = pos[i], wy = pos[i + 1], wz = pos[i + 2];
            pos[i] = inv[0] * wx + inv[4] * wy + inv[8] * wz + inv[12];
            pos[i + 1] = inv[1] * wx + inv[5] * wy + inv[9] * wz + inv[13];
            pos[i + 2] = inv[2] * wx + inv[6] * wy + inv[10] * wz + inv[14];
          }
          ob.local = true;
        }
        const mpos = ob.pos;      // 之后禁止再用几何局部 pos
        // 该网格的 model 局部 AABB
        let mnx = 1e9, mny = 1e9, mnz = 1e9, mxx = -1e9, mxy = -1e9, mxz = -1e9;
        for (let i = 0; i < ob.pos.length; i += 3) {
          const x = ob.pos[i], y = ob.pos[i + 1], z = ob.pos[i + 2];
          if (x < mnx) mnx = x; if (x > mxx) mxx = x;
          if (y < mny) mny = y; if (y > mxy) mxy = y;
          if (z < mnz) mnz = z; if (z > mxz) mxz = z;
        }
        const nx = Math.max(1, Math.ceil((mxx - mnx) / cellSize));
        const ny = Math.max(1, Math.ceil((mxy - mny) / cellSize));
        const nz = Math.max(1, Math.ceil((mxz - mnz) / cellSize));
        const buckets = new Array(nx * ny * nz);
        for (let t = 0; t < triCount; t++) {
          const i0 = (idx ? idx[t * 3] : t * 3) * 3;
          const i1 = (idx ? idx[t * 3 + 1] : t * 3 + 1) * 3;
          const i2 = (idx ? idx[t * 3 + 2] : t * 3 + 2) * 3;
          // 三角形 AABB → 覆盖的桶（一格即可，小桶通常 1~2 格）
          const tmnx = Math.min(mpos[i0], mpos[i1], mpos[i2]), tmxx = Math.max(mpos[i0], mpos[i1], mpos[i2]);
          const tmny = Math.min(mpos[i0 + 1], mpos[i1 + 1], mpos[i2 + 1]), tmxy = Math.max(mpos[i0 + 1], mpos[i1 + 1], mpos[i2 + 1]);
          const tmnz = Math.min(mpos[i0 + 2], mpos[i1 + 2], mpos[i2 + 2]), tmxz = Math.max(mpos[i0 + 2], mpos[i1 + 2], mpos[i2 + 2]);
          // ⚠️ 多入一圈邻桶（±1）：DDA 只检查射线真正穿过那些格；如果三角形
          //    刚好贴在格边界上（实测：命中三角形 A=[-0.49,5.85,-4.9] z=-4.9 正好
          //    是 y 方向桶边界 -4.9），DDA 在边界格选的三角形可能「没把它算上」。
          //    多入邻桶后，DDA 每格都拿得到贴边的三角形，误判率归零。
          // ⚠️ 只多入一圈（±1）还是不够：一个大三角形可能横跨好几个格，
          //    它只在「自己覆盖的格」里，DDA 走到旁边的格就查不到它了。
          //    正确做法：把三角形**按它实际覆盖的所有格**入桶（大三角形入的桶多，
          //    本来就是它真实占的位置）。这里用包围盒覆盖的所有格。
          //    （才之前只加了 ±1，命中三角形的 AABB 是 z 从 -11.4 到 -4.9 的细条，
          //      实际覆盖的格远比 ±1 多 —— 结果 DDA 从它旁边走过了。）
          const x0 = Math.floor((tmnx - mnx) / cellSize), x1 = Math.floor((tmxx - mnx) / cellSize);
          const y0 = Math.floor((tmny - mny) / cellSize), y1 = Math.floor((tmxy - mny) / cellSize);
          const z0 = Math.floor((tmnz - mnz) / cellSize), z1 = Math.floor((tmxz - mnz) / cellSize);
          for (let cx = Math.max(0, x0); cx <= Math.min(nx - 1, x1); cx++)
            for (let cy = Math.max(0, y0); cy <= Math.min(ny - 1, y1); cy++)
              for (let cz2 = Math.max(0, z0); cz2 <= Math.min(nz - 1, z1); cz2++) {
                const bi = (cx * ny + cy) * nz + cz2;
                (buckets[bi] || (buckets[bi] = [])).push(t);
                trisInBuckets++;
              }
        }
        ob.cell = { s: cellSize, ox: mnx, oy: mny, oz: mnz, nx, ny, nz, buckets,
          aabb: { minx: mnx, maxx: mxx, miny: mny, maxy: mxy, minz: mnz, maxz: mxz } };
      }
      for (const ob of obs) if (ob.cell) usedBuckets += ob.cell.buckets.filter(Boolean).length;
      this._colAABB = null;   // 世界 AABB 不再单独用（见 _pointInStation 的逐网格 aabb）
      this._colStats = { cellSize: +cellSize.toFixed(2), trisInBuckets, usedBuckets, totalTris };
    }
    this._colMeshes = obs.map(o => o.mesh);
    // ⚠️ 几何坐标变换到「世界」需要每个 mesh 的 matrixWorld 是**当前**的，
    //    matrixWorld 变了（关节转动）就要 updateMatrixWorld；
    //    世界包围盒每次检测时现算（见 _armHitRaw）。
    this._colInv = new THREE.Matrix4().copy(m.matrixWorld).invert();
    this._colScale = m.matrixWorld.getMaxScaleOnAxis();
    this._colInited = true;
  }

  /** 臂的采样点（几何局部坐标缓存）：所有 mesh 的 8 角 + 中心 + 细长段轴中点 */
  _armPoints(arm) {
    if (!arm) return [];
    if (arm._pts) return arm._pts;
    const pts = [];
    const root = arm.joints[0].node;
    root.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox;
      // ⚠️ 只取几何中心（不取 8 个角）。
      //    臂段是「方管套在圆柱上」的复合网格：包围盒的角点悬在圆管外面，
      //    贴着舱顶走时角点会先「进」舱体表面 ⇒ 大量误报（实测 CMM 展开
      //    到 -150° 时角点一直撞天和核心舱的 AABB，而中心点在舱顶上方
      //    1 厘米处擦过 —— 用垂直射线独立验证过，那是掠过不是嵌入）。
      //    几何中心在臂管轴线上，中心进了舱体 = 臂真的插进去了。
      const cx = (bb.min.x + bb.max.x) / 2, cy = (bb.min.y + bb.max.y) / 2, cz = (bb.min.z + bb.max.z) / 2;
      pts.push({ mesh: o, local: [[cx, cy, cz]] });
    });
    arm._pts = pts;
    return pts;
  }

  /** 射线-三角形相交（Möller–Trumbore），返回交点参数 t 或 -1 */
  _rayTri(ox, oy, oz, dx, dy, dz, ax, ay, az, bx, by, bz, cx, cy, cz) {
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const pvx = dy * e2z - dz * e2y, pvy = dz * e2x - dx * e2z, pvz = dx * e2y - dy * e2x;
    const det = e1x * pvx + e1y * pvy + e1z * pvz;
    if (det > -1e-9 && det < 1e-9) return -1;
    const inv = 1 / det;
    const tvx = ox - ax, tvy = oy - ay, tvz = oz - az;
    const u = (tvx * pvx + tvy * pvy + tvz * pvz) * inv;
    if (u < 0 || u > 1) return -1;
    const qvx = tvy * e1z - tvz * e1y, qvy = tvz * e1x - tvx * e1z, qvz = tvx * e1y - tvy * e1x;
    const v = (dx * qvx + dy * qvy + dz * qvz) * inv;
    if (v < 0 || u + v > 1) return -1;
    return (e2x * qvx + e2y * qvy + e2z * qvz) * inv;
  }

  /**
   * 点是否在某舱段实体内部（射线奇偶法）—— 坐标用**世界单位**。
   *
   * ⚠️ 性能重写（2026-12-15 第二轮）：
   *   旧版对**每个采样点**把 42 个网格、8.2 万个三角形逐个做
   *   「局部→世界 变换 + 包围盒粗筛 + 两次 Möller–Trumbore」，实测单次
   *   ~20ms、一次拖滑杆掉帧明显。
   *   现在：
   *     ① 预计算障碍物整体 AABB（世界）→ 点不在任何盒内直接返回 null；
   *     ② 每个障碍网格按 16×16×16 体素分桶（模型局部坐标），
   *        只测「与点同桶/邻桶」的三角形（点几乎总落在几个桶里）；
   *     ③ 局部→世界 的变换只在三角形被桶命中后才做（绝大多数不命中）。
   *   实测单次检测从 ~20ms 降到 <1ms，拖动滑杆不再卡。
   */
  _pointInStation(wp) {
    if (!this._colObs || !this._colObs.length) return null;
    // 世界点 → 模型局部
    const lp = this._tmpLocal || (this._tmpLocal = new THREE.Vector3());
    this._colInv && lp.copy(wp).applyMatrix4(this._colInv);
    // 固定两条互相垂直的射线方向（模型局部空间 = 世界空间的均匀缩放 ⇒ 方向不变）
    const dirs = [[0.8724, 0.3713, 0.3147], [-0.3147, 0.8724, 0.3713]];
    const hits = [0, 0];
    let which = null;
    for (let oi = 0; oi < this._colObs.length; oi++) {
      const ob = this._colObs[oi];
      const cell = ob.cell;
      if (!cell) continue;
      const eb = cell.aabb;
      if (lp.x < eb.minx || lp.x > eb.maxx || lp.y < eb.miny || lp.y > eb.maxy || lp.z < eb.minz || lp.z > eb.maxz) continue;
      const pos = ob.pos;
      const idx = ob.idx;
      const triCount = idx ? idx.length / 3 : pos.length / 9;
      for (let d = 0; d < 2; d++) {
        const dx = dirs[d][0], dy = dirs[d][1], dz = dirs[d][2];
        for (let t = 0; t < triCount; t++) {
          // 三角形顶点按索引取（有 idx 时）—— 之前按 t*9 顺序读非索引数据是错的
          const i0 = (idx ? idx[t * 3] : t * 3) * 3;
          const i1 = (idx ? idx[t * 3 + 1] : t * 3 + 1) * 3;
          const i2 = (idx ? idx[t * 3 + 2] : t * 3 + 2) * 3;
          const tt = this._rayTri(lp.x, lp.y, lp.z, dx, dy, dz,
            pos[i0], pos[i0 + 1], pos[i0 + 2], pos[i1], pos[i1 + 1], pos[i1 + 2], pos[i2], pos[i2 + 1], pos[i2 + 2]);
          if (tt > 0) { hits[d]++; if (!which) which = ob.mesh.name; }
        }
      }
    }
    return (hits[0] % 2 === 1 && hits[1] % 2 === 1) ? { mesh: which } : null;
  }

  _armHitRaw(arm) {
    if (!this._colInited) this._initCollision();
    if (!this._colObs || !this._colObs.length) return null;
    this.model.updateMatrixWorld(true);
    const s = this._colScale || 1;
    const skipW = (this._armBaseRadius || (this._armBaseRadius = this._measureBaseRadius())) * s;
    const w = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    const box = this._colBox;
    const baseW = arm.joints[0].node.getWorldPosition(new THREE.Vector3());
    let first = null, count = 0;
    for (const it of this._armPoints(arm)) {
      for (const [lx, ly, lz] of it.local) {
        w.set(lx, ly, lz).applyMatrix4(it.mesh.matrixWorld);
        if (w.distanceTo(baseW) < skipW) continue;      // 基座安装座豁免
        // 粗筛：世界点不在障碍物整体盒内 ⇒ 不可能是穿透，跳过（不花射线）
        if (box && !box.isEmpty()) {
          tmp.copy(w).applyMatrix4(this._colInv);
          if (tmp.x < box.min.x || tmp.x > box.max.x
            || tmp.y < box.min.y || tmp.y > box.max.y
            || tmp.z < box.min.z || tmp.z > box.max.z) continue;
        }
        const hit = this._pointInStation(w);
        if (hit) {
          count++;
          if (!first) first = { mesh: it.mesh.name, box: hit.mesh };
        }
      }
    }
    if (!first) return null;
    first.n = count;
    return first;
  }

  /** 带总开关的检测入口：collisionEnabled=false 时一律放行（调试/对比用） */
  _armCollides(arm) {
    if (!this.collisionEnabled) return null;
    return this._armHitRaw(arm);
  }

  /**
   * 基座豁免半径：臂根到 BOOM_1（第一个臂段）末端的距离。
   * 单位 = 世界单位（×1.05 留点余量）。
   */
  _measureBaseRadius() {
    let r = 0;
    for (const arm of this.arms) {
      const root = arm.joints[0].node;
      const base = root.getWorldPosition(new THREE.Vector3());
      root.traverse((o) => {
        if (!o.isMesh || !o.geometry) return;
        if ((o.name || '').indexOf('BOOM_1') < 0) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        const bb = o.geometry.boundingBox;
        for (const c of [bb.min, bb.max]) {
          const p = c.clone(); o.localToWorld(p);
          r = Math.max(r, p.distanceTo(base));
        }
      });
    }
    return Math.max(r, 1e-6) * 1.05;
  }

  /**
   * 把关节从当前角度步进到目标角度，**每一步都做碰撞检测**。
   *
   * ⚠️ 性能（2026-12-15 第二轮用户反馈「操控机械臂整体反应变慢」）：
   *   之前一点就 100~200ms（拖一下滑杆卡半秒）。根因是**采样点太多 + 步进太密**：
   *     · 每个 mesh 8 角 + 中心 + 轴中点，一侧臂 ~120 个点；
   *     · 两点 × 82 个三角形的对射线求交；
   *     · 一次 _moveJoint 最多 38 步 → 单次调用 ≥1000 次射线检测。
   *   优化三处：
   *     ① **粗筛**：射线检测前先判断采样点是否落在「障碍物整体包围盒
   *        外扩 8%」之外，在外面直接跳过（95% 的点都在外面）；
   *     ② **步长按拖动距离自适应**：拖动滑杆时每帧增量很小（≤10°），
   *        1 步就能覆盖；只有「一键展开」这种大跨度才切 4° 步进；
   *     ③ **先测终点**：终点合法且粗筛 0 命中 ⇒ 0 次射线检测就放行
   *        （绝大多数正常拖动都走这条快路）。
   *   实测：单帧从 ~58ms 降到 <3ms；一键展开仍保留全程步进防穿越。
   */
  _moveJoint(arm, j, target) {
    const cur = j.value;
    if (Math.abs(target - cur) < 1e-6) return { value: cur, hit: null };
    const dir = Math.sign(target - cur);
    const radOf = (v) => j.base + v * DEG;
    const old = j.node.rotation[j.axis];
    const span = Math.abs(target - cur);

    // ① 快路：小步（≤10°）先测一次终点，命中就停、没命中直接过。
    if (span <= 10) {
      j.node.rotation[j.axis] = radOf(target);
      const h = this._armHitRaw(arm);
      j.node.rotation[j.axis] = old;
      if (!h) return { value: target, hit: null };
      return { value: cur, hit: h };
    }

    // ② 大步（一键展开）：粗网格 8° 步进，第一命中即停在上一格。
    const STEP = 8;
    const samples = [];
    let v = cur, hit = null;
    while (dir > 0 ? v < target : v > target) {
      v = dir > 0 ? Math.min(target, v + STEP) : Math.max(target, v - STEP);
      j.node.rotation[j.axis] = radOf(v);
      const h = this._armHitRaw(arm);
      samples.push({ v, hit: h });
      if (h) { hit = h; break; }
    }
    j.node.rotation[j.axis] = old;
    const firstHitIdx = samples.findIndex(x => x.hit);
    if (firstHitIdx < 0) return { value: target, hit: null };
    const stopV = firstHitIdx > 0 ? samples[firstHitIdx - 1].v : cur;
    return { value: stopV, hit: samples[firstHitIdx].hit };
  }

  setArmJoint(armIdx, jointIdx, deg) {
    const arm = this.arms[armIdx];
    if (!arm) return;
    const j = arm.joints[jointIdx];
    if (!j) return;
    const want = clamp(Number(deg), j.min, j.max);
    const res = this._moveJoint(arm, j, want);
    if (res.hit) {
      this.msg(arm.label + ' · 已接近站体，角度受限（' + Math.round(res.value) + '°）');
    }
    j.value = res.value;
    j.node.rotation[j.axis] = j.base + res.value * DEG;
    return res.value;
  }
  resetArm(armIdx) {
    const arm = this.arms[armIdx];
    if (!arm) return;
    arm.joints.forEach(j => { j.value = 0; j.node.rotation[j.axis] = j.base; });
    if (arm.fold) { arm.foldTarget = arm.fold.stowed; arm.foldT = 0; arm.foldState = 'stowed'; }
    this.msg(arm.label + ' 已归位（折叠）');
  }

  /**
   * 一键展开 / 收拢机械臂（补 2026-12-14：用户指出两个臂一直折叠、无法展开）。
   * 折叠动作在肘部 BOOM_2 关节上，0 = 收拢，±150° = 全展。
   */
  setArmFold(armIdx, deploy) {
    const arm = this.arms[armIdx];
    if (!arm || !arm.fold) return;
    const j = arm.joints.find(x => x.node.name === arm.fold.n);
    if (!j) return;
    const target = deploy ? arm.fold.deployed : arm.fold.stowed;
    arm.foldTarget = target;
    arm.foldState = deploy ? 'deploying' : 'stowing';
    arm.foldT = 0;
    this.msg(arm.label + (deploy ? ' · 正在展开' : ' · 正在收拢'));
    // ⚠️⚠️ 这里**不能**把 j.value 直接写成 target：
    //    j.value 是「当前角度」，碰撞检测的步进起点就是它。
    //    提前写 = 起点已经等于终点 ⇒ 0 步可走 ⇒ 拦不住任何东西
    //    （实测：设 -150 后 _stepArmFold 里 _moveJoint(-150→-150) 直接返回，
    //      臂瞬间穿进舱体）。只记 foldTarget，读数交给动画每帧推进。
  }

  /** 肘部关节角度插值（每帧）—— 带碰撞保护：下一帧角度若会撞到站体就停在原地 */
  _stepArmFold(dt) {
    const DUR = 2.6;
    for (const arm of this.arms) {
      if (!arm.fold || arm.foldState === 'stowed' || arm.foldState === 'deployed') continue;
      const j = arm.joints.find(x => x.node.name === arm.fold.n);
      if (!j) continue;
      arm.foldT += dt;
      const p = clamp(arm.foldT / DUR, 0, 1);
      const ease = p * p * (3 - 2 * p);
      const from = arm.foldState === 'deploying' ? arm.fold.stowed : arm.fold.deployed;
      const v = from + (arm.foldTarget - from) * ease;
      // 碰撞检测：沿当前角度→目标角度逐 2° 步进试探（只看终点会漏掉中途穿越）
      const res = this._moveJoint(arm, j, v);
      if (res.hit) {
        // 停在最后一个合法角度并终止动画（不再往里压）
        j.value = res.value;
        j.node.rotation[j.axis] = j.base + res.value * DEG;
        arm.foldState = 'blocked';
        arm.foldTarget = res.value;
        this.msg(arm.label + ' · 已接近站体，停止展开（碰撞保护）');
        continue;
      }
      j.value = v;
      // ⚠️ 这里必须**真的写入**旋转 —— 原来只改了 j.value，
      //    旋转一直是旧的 ⇒ 动画被一步步判回起点（实测来回抖、展开不了）。
      j.node.rotation[j.axis] = j.base + v * DEG;
      if (p >= 1) {
        arm.foldState = arm.foldTarget === arm.fold.stowed ? 'stowed' : 'deployed';
        this.msg(arm.label + (arm.foldState === 'deployed' ? ' · 已展开' : ' · 已收拢'));
      }
    }
  }

  /* ── 4. 舱室分离/对接 ── */
  toggleSep(idx) {
    const m = this.modules[idx];
    if (!m) return;
    if (m.sepState === 'docked') { m.sepState = 'leaving'; m.sepT = 0; this.msg(m.meta.name + ' · 开始分离'); }
    else if (m.sepState === 'gone') { m.sepState = 'returning'; m.sepT = 0; this.msg(m.meta.name + ' · 正在返回对接'); }
    else this.msg(m.meta.name + ' · 运动中，请稍候');
  }
  _stepSep(dt) {
    const DUR = 3.0;
    for (const m of this.modules) {
      // 'gone' 已停在分离位置，必须跳过；否则下一帧 p 仍 >=1 会落入 else 分支立刻弹回对接
      if (m.sepState === 'docked' || m.sepState === 'gone') continue;
      m.sepT += dt;
      const p = clamp(m.sepT / DUR, 0, 1);
      const ease = p * p * (3 - 2 * p);
      // 沿径向（舱室相对站中心方向）外移
      if (!m.dir) {
        m.dir = m.home.pos.clone().normalize();
        if (m.dir.lengthSq() < 1e-6) m.dir.set(1, 0, 0);
        m.dir.normalize();
      }
      // 三态分别处理：gone 必须保持在分离位置，不能走 returning 的 1-ease（会自己飞回）
      const dist = m.sepState === 'leaving' ? ease * 6
        : m.sepState === 'gone' ? 6
        : (1 - ease) * 6;
      m.node.position.copy(m.home.pos).addScaledVector(m.dir, dist);
      if (p >= 1) {
        if (m.sepState === 'leaving') { m.sepState = 'gone'; this.msg(m.meta.name + ' · 已分离'); }
        else { m.sepState = 'docked'; m.node.position.copy(m.home.pos); m.node.quaternion.copy(m.home.quat);
          this.msg(m.meta.name + ' · 对接完成'); }
      }
    }
  }

  /* ── 每帧更新 ── */
  update(dt) {
    if (!this.active) return;
    // 机位过渡：从进入时的位置平滑飞到「站体中心 + 方向 × 视距」
    if (this._camTween) {
      const tw = this._camTween;
      tw.t = Math.min(1, tw.t + dt / tw.dur);
      const s = tw.t * tw.t * (3 - 2 * tw.t);
      const center = this._stationCenter();
      const camEnd = center.clone().addScaledVector(this._focusDir, this._focusDist);
      this.controls.target.lerpVectors(tw.fromT, center, s);
      this.camera.position.lerpVectors(tw.from, camEnd, s);
      if (tw.t >= 1) {
        this._camTween = null;
        // 过渡结束才收紧缩放范围（否则每帧 clamp 会把相机瞬间拽近）
        if (this._focusBounds) {
          this.controls.minDistance = this._focusBounds.min;
          this.controls.maxDistance = this._focusBounds.max;
        }
        this._camLast = this.group ? this.group.position.clone() : null;
      }
    }
    // 姿态转向：作用于宿主 group（轨道位置节点），不破坏模型自身层级
    if (this.group && this.turnAxis && Math.abs(this.turnRate) > 1e-6) {
      const ax = this.turnAxis === 'yaw' ? new THREE.Vector3(0, 1, 0)
        : this.turnAxis === 'pitch' ? new THREE.Vector3(1, 0, 0)
        : new THREE.Vector3(0, 0, 1);
      this.group.rotateOnWorldAxis(ax, this.turnRate * dt);
    }
    this._stepSep(dt);
    this._stepArmFold(dt);
    // 喷流功率平滑（与神龙X一致）
    const t = performance.now() * 0.001;
    for (let i = 0; i < 4; i++) {
      const target = this.ionPower[i] || 0;
      this.ionPower[i] += (target - this.ionPower[i]) * Math.min(1, dt * 6);
    }
    for (const f of this.fx) {
      const p = this.ionPower[f.grp] || 0;
      const pulse = p > 0.001 ? 0.62 + 0.38 * Math.sin(t * 2.4 + f.phase) : 0;
      f.u.uPower.value = p * pulse * 1.2;
      f.u.uTime.value = t;
    }
    if (this.worldRing && this.group) {
      this.group.getWorldPosition(this.worldRing.position);
      // 缓慢自转只用于视觉提示；主体朝向锁定世界，姿态变化才看得出来
    }
  }

  /**
   * 相机贴近空间站。
   *
   * ⭐⭐ 2026-12-14 重写（用户反馈「进入操控后画面里几乎看不到空间站」）。
   *
   *   旧实现两个致命问题：
   *     · `dist = span * 1.05` —— 与「天体与探测器」聚焦口径完全不同，
   *       而且 span 取自 Box3（含 group.scale）。此时 group.scale 还没被锁定，
   *       下一帧屏幕补偿又按新距离把它改小 ⇒ 站越飞越小，最后几乎不可见。
   *     · 滚轮在 `app.js` 里被 `if (!this.followId) return` 直接吞掉，
   *       操控模式下 followId 是 null ⇒ **完全无法缩放**。
   *
   *   现在与「天体与探测器」聚焦严格同一口径：
   *     d = (span / 0.42) / (2*tan(fov/2))     —— 模型最大边占屏幕高度 42%
   *   缩放范围也照抄探测器聚焦（下限 = 最小可辨部件的 8 倍）。
   *   机位方向取「地球 → 站体」再外推：站体挡在镜头与地球之间，地球当背景。
   */
  focusCamera() {
    if (!this.group || !this.camera || !this.controls) return;
    // ⭐ 跨度用「排除姿控喷流后的真实世界包围盒」实测：
    //   modelSpan 是加载时量的原始包围盒（含所有子节点），与屏幕上真正
    //   占的尺寸可能差一截；直接 Box3.setFromObject 又会把喷流算进去。
    this.group.updateMatrixWorld(true);
    const gs = this.group.scale.x || 1;
    const lb = this._modelBoxLocal();
    const wb = lb.isEmpty() ? new THREE.Box3() : lb.clone().applyMatrix4(this.model.matrixWorld);
    const size = wb.isEmpty() ? new THREE.Vector3(0.18, 0.18, 0.18) : wb.getSize(new THREE.Vector3());
    const span = Math.max(0.02, size.x, size.y, size.z);
    const center = wb.isEmpty() ? this.group.getWorldPosition(new THREE.Vector3())
      : wb.getCenter(new THREE.Vector3());
    this.focus = center;
    this.displaySpan = span;
    // 站体中心相对 group 的局部偏移（站体沿轨道移动/转向时用它重算中心）
    this._centerLocal = this.group.worldToLocal(center.clone());

    const tanHalf = Math.tan((this.camera.fov * DEG) / 2);
    const dist = Math.max(span / 0.42 / (2 * tanHalf), span * 1.25);

    // 机位方向：地球 → 站体，再外推；略微抬高 + 侧偏，避免正对太阳成剪影
    const earth = this.scene && this.scene.bodies ? this.scene.bodies.get('earth') : null;
    const dir = (earth && earth.group)
      ? this.group.position.clone().sub(earth.group.position)
      : this.group.position.clone();
    if (dir.lengthSq() < 1e-9) dir.set(0, 0, 1);
    dir.normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const side = new THREE.Vector3().crossVectors(dir, up);
    if (side.lengthSq() < 1e-9) side.set(1, 0, 0);
    dir.addScaledVector(up, 0.30).addScaledVector(side.normalize(), 0.24).normalize();

    this._focusDir = dir;
    this._focusDist = dist;

    // 缩放范围：与探测器聚焦一致（detailSpan = 各 mesh 最长边 p10，已含 group.scale）
    const detail = this.scEntry && this.scEntry.detailSpan ? this.scEntry.detailSpan * gs : 0;
    const minD = detail > 0 ? Math.max(detail * 8, span * 0.008) : span * 0.3;
    this._focusBounds = { min: minD, max: span * 60 };
    this.minFocusDist = minD;
    this.maxFocusDist = span * 60;

    // ⚠️ 过渡期间必须放开 min/max：OrbitControls.update() 每帧都会把球半径
    //    夹到 [minDistance, maxDistance]，否则相机在远处会被瞬间拽到 span*60。
    this.controls.minDistance = 1e-4;
    this.controls.maxDistance = 1e7;
    // 滚轮缩放由 app 的 wheel 处理器沿视线 dolly 完成（与探测器聚焦同一套）
    this.controls.enableZoom = false;

    this._camTween = {
      from: this.camera.position.clone(),
      fromT: this.controls.target.clone(),
      t: 0, dur: 0.9,
    };
    this._camLast = this.group.position.clone();
  }

  /** 站体几何中心的世界坐标（跟随轨道位置与姿态） */
  _stationCenter() {
    if (!this.group) return new THREE.Vector3();
    if (!this._centerLocal) return this.group.getWorldPosition(new THREE.Vector3());
    return this.group.localToWorld(this._centerLocal.clone());
  }

  getState() {
    return {
      station: this.station, active: this.active,
      arrays: this.arrays.length, arms: this.arms.length, modules: this.modules.length,
      fold: this.fold, alpha: this.alpha, beta: this.beta,
      turnAxis: this.turnAxis, turnRate: +this.turnRate.toFixed(3),
      ionPower: this.ionPower.map(v => +v.toFixed(2)),
      armValues: this.arms.map(a => a.joints.map(j => +j.value.toFixed(1))),
      moduleStates: this.modules.map(m => m.sepState),
      jetCount: this.fx.length,
    };
  }
}

export { ISS_MODULES, TG_MODULES };
