/**
 * 主应用：场景装配 + UI + 交互
 */
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { SolarSystemScene, SCENE_UNITS_PER_AU, scaleDistance, bodyHelioPosition, spacecraftHelioPosition } from './scene.js';
import { PLANETS, SUN, MOONS, SPACECRAFT, DWARF_PLANETS, SPACECRAFT_ROUTES, AU_KM } from './data.js';
import { LAUNCH_SITES } from './ephemeris.js';
import { SPACECRAFT_EVENTS } from './spacecraft-events.js';
import { openDetail } from './detail.js';
import { hasDetail } from './info/index.js';
import { Pilot } from './pilot.js';
import { StationControl } from './station-control.js';
import { t, tf, lang, toggleLang, applyStatic, applyAuto } from './i18n.js';
import { PartLabelManager, partsListHtml } from './part-labels.js';
import { showProgress, nextPaint } from './progress.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

/**
 * 两座在轨空间站：不再归入「探测器」列表，而是与神龙飞行器一起放在
 * 独立一级目录「空间站与飞行器操作」下（2026-12-26 用户要求）。
 */
const STATION_VEHICLE_IDS = ['iss', 'tiangong'];
function isStationVehicle(id) { return STATION_VEHICLE_IDS.includes(id); }

/** 直径数值格式化：< 10 万公里显示整数，千位分隔；更大用「万 km」。 */
function fmtDia(km) {
  if (km >= 100000) return `${(km / 10000).toFixed(1)} 万 km`;
  return `${Math.round(km).toLocaleString('en-US')} km`;
}

class App {
  constructor() {
    this.container = $('#viewport');
    this.scene = new SolarSystemScene(this.container);
    this.clock = new THREE.Clock();
    this.selected = null;
    this.showPanel = false;
    this.tour = null;          // 探测器之旅状态
    this.earthArrow = null;    // 「遥望地球」指示箭头
    this.earthGaze = false;    // 是否处于「站位不动、视线锁定地球」状态
    this.followId = null;      // 当前聚焦跟随的天体/探测器 id
    this.tourSpeedMul = 1;     // 旅程演示速度倍率（用户手动拖拽滑块控制）
  }

  async init() {
    const loading = $('#loading-status');
    const step = (msg) => { loading.textContent = msg; };

    step('正在装载恒星背景…');
    await this.scene._initStarfield();

    step('正在生成太阳…');
    await this.scene.buildSun();

    step('正在装载行星纹理…');
    await this.scene.buildPlanets();

    step('正在装载卫星…');
    await this.scene.buildMoons();

    step('正在装载矮行星…');
    await this.scene.buildDwarfs();

    step('正在部署探测器…');
    await this.scene.buildSpacecraft();
    this.scene._buildSpacecraftTrails();

    step('正在标注…');
    this.scene.buildLabels();

    step('初始化控制器…');
    this._initControls();
    step('装配神龙X驾驶系统…');
    this.pilot = new Pilot(this);
    this.stationCtl = null;          // 当前激活的空间站操控器（StationControl）
    this._initNav();
    this._initUI();
    this._initStationUI();
    this.partLabels = new PartLabelManager(this);
    this.partLabels.bindPanelEvents();
    this._initPicking();

    step('正在预热着色器与高清纹理…');
    this._prewarmRenderer();

    $('#loading').classList.add('hidden');
    // 对比条首帧就要有正确的"屏幕实际大小"（否则第一帧全是 0 宽度）
    this._updateScaleCompare();
    // 尺度模式切换 → 对比条立刻换口径（不等渲染循环的帧号轮询）
    this.scene.onModeChange = () => this._updateScaleCompare();
    // ⭐ ISS 这类外部 GLB 模型是**异步加载**的（91MB，约 15 秒）。
    //   如果用户在加载完成前就点了聚焦，视距会按占位尺寸算 ——
    //   模型到位后尺寸变了，画面会突然"跳"一下。
    //   ⇒ 模型就位时，若正聚焦这个探测器，重新算一次视距。
    this.scene.onGLBModelReady = (id) => {
      if (this.followId === id && !this.flyTo) this.focusOn(id);
      // 新模型异步就位：后台增量预编译它的材质（不阻塞用户交互）
      this._scheduleIncrementalCompile();
    };
    // 后到的异步 GLB 模型也补两轮后台预编译，确保任何切换都不在点击瞬间编译 shader
    setTimeout(() => this._scheduleIncrementalCompile(), 5000);
    setTimeout(() => this._scheduleIncrementalCompile(), 14000);
    this._animate();
  }

  /* ─────────── 相机控制 ─────────── */
  /**
   * 预上传贴图 + 预编译场景内全部材质（消除首次切换天体时的编译/上传卡顿）。
   *
   * 原理：Three.js 默认在「某个材质第一次真正画到屏幕的那一帧」才 compile/link 它的
   * GLSL program 并上传贴图 —— 聚焦新行星时材质变体（normalMap/roughnessMap/自定义
   * 云/夜灯/大气/环 shader）一次编译十几个程序，主线程同步卡住几百毫秒，表现为
   * 「点一下天体明显卡一下」。
   * 这里在 loading 遮罩期间一次性 initTexture + compile（compile 内部用 traverse，
   * 隐藏物体上的材质也会编译），把编译开销挪到首屏加载阶段一次性完成。
   */
  _prewarmRenderer() {
    const r = this.scene.renderer;
    const seen = new Set();
    const initTex = (t) => {
      if (!t || !t.isTexture || seen.has(t)) return;
      seen.add(t);
      try { r.initTexture(t); } catch (e) { /* 忽略个别非普通贴图 */ }
    };
    this.scene.scene.traverse((o) => {
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) {
        if (!m) continue;
        for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap',
          'bumpMap', 'alphaMap', 'aoMap', 'specularMap', 'displacementMap']) {
          if (m[k]) initTex(m[k]);
        }
        if (m.uniforms) {
          for (const u of Object.values(m.uniforms)) {
            if (u && u.value && u.value.isTexture) initTex(u.value);
          }
        }
      }
    });
    try { r.compile(this.scene.scene, this.scene.camera); } catch (e) { console.warn('prewarm compile', e); }
  }

  _scheduleIncrementalCompile() {
    clearTimeout(this._incCompileTimer);
    this._incCompileTimer = setTimeout(() => {
      const r = this.scene.renderer;
      try {
        if (r.compileAsync) r.compileAsync(this.scene.scene, this.scene.camera);
        else r.compile(this.scene.scene, this.scene.camera);
      } catch (e) { /* 忽略 */ }
      // 顺便把新模型的贴图预传上 GPU
      const seen = new Set();
      this.scene.scene.traverse((o) => {
        if (!o.isMesh || !o.material) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (m && m.map && m.map.isTexture && !seen.has(m.map)) {
            seen.add(m.map);
            try { r.initTexture(m.map); } catch (e) { /* 忽略 */ }
          }
        }
      });
    }, 800);
  }

  _initControls() {
    const controls = new OrbitControls(this.scene.camera, this.scene.renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    // ⚠️ minDistance 必须是真实比例尺度的最小量级。
    //    真实比例下地球半径 0.0043 单位、柯伊伯带矮行星更小，
    //    聚焦时相机距离只有 0.02~0.3 单位。
    //    旧值 0.3 会把相机硬性推远：实测聚焦土星时 camOffset 目标 0.2336
    //    被截成 0.30258，土星本体从 62% 屏高掉到 37%。
    controls.minDistance = 0.001;
    controls.maxDistance = 120000;
    controls.rotateSpeed = 0.8;
    controls.zoomSpeed = 1.2;
    controls.panSpeed = 0.8;
    // ⚠️ 必须启用：否则滚轮/触控板缩放需要「按住 Ctrl」才生效。
    //    用户反馈"滚轮没反应"——根因就在这里（OrbitControls 0.160 起 zoomToCursor 等
    //    行为变化，但更常见的是浏览器焦点问题；这里显式打开缩放确保生效）。
    controls.enableZoom = true;
    controls.enableRotate = true;
    controls.enablePan = true;
    // ★ 以鼠标位置为中心缩放（zoom to cursor）。
    //   Three.js r160 的 OrbitControls 自带这个开关，但默认 false ——
    //   默认行为是「以 controls.target 为中心」缩放，鼠标停在哪无所谓。
    //   用户明确要求：鼠标停在哪，滚轮就以那个位置为中心放大/缩小。
    //   开启后 OrbitControls 内部做的是：把目标点沿视线做一次「绕鼠标射线
    //   与焦平面的交点」的缩放，同时平移 target 让该点保持在光标下方。
    controls.zoomToCursor = true;
    this.controls = controls;

    // ═══════════════════════════════════════════════════════════
    // 相机架构：OrbitControls 是唯一管理者
    //
    // ⚠️ 旧架构的致命 bug：自己在 _animate 里维护 camTarget/camOffset，
    //    每帧强制 `cam.position.copy(camTarget).add(camOffset)` 并覆盖
    //    `controls.target`。结果用户滚轮缩放的距离、拖拽旋转的角度，
    //    下一帧就被硬性拉回旧值 —— 表现为"滚轮没反应、拖拽只轻微动一下"。
    //
    // 新架构：
    //   • 常态：相机完全由 OrbitControls 管理（自由缩放/旋转/平移）
    //   • 切换视角短暂"飞行"：flyTo 状态机插值 controls.target + camera.position
    //   • 聚焦天体随时间公转：每帧把 target 和相机**平移相同的 delta**，
    //     保持用户已设定的观察姿态（不被重置）
    //   • 用户一开始操作（start 事件）立即中断飞行，交还控制权
    // ═══════════════════════════════════════════════════════════
    this.flyTo = null;
    this.followId = null;
    controls.addEventListener('start', () => {
      // 用户开始拖动/滚轮 → 立刻取消自动飞行，否则两者打架
      this.flyTo = null;
      this.userInteracting = true;
      // ⚠️⚠️ 旅程模式下，用户一旦拖拽就说明「他要自己控制视角」——
      //    从此 _animate **不能再重算视线方向**（tour.dir），
      //    否则每帧被拉回，拖拽完全失效（实测 dir 一字不差）。
      if (this.tour) this.tour.userOrbit = true;
    });
    controls.addEventListener('end', () => { this.userInteracting = false; });

    // 滚轮语义随视角状态变化：
    //
    //  · 探测器之旅：滚轮 = 沿视线**前后推进视距**（真正的放大/缩小）。
    //    旧实现把 enableZoom 关掉、只允许改 FOV（12°~80°），最大只有
    //    6 倍变焦，探测器在画面里始终过大，看不到周围行星的位置关系。
    //    现在视距可在 1.6 ~ 640 单位间变化，跨度 40 倍；
    //    同时 FOV 仍可在 20°~75° 微调，两者叠加接近 100 倍。
    //
    //  · 聚焦视角：相机锁定在天体上，滚轮改作视野变焦（FOV），
    //    这样不破坏"以它为中心环视"的语义。
    this.scene.renderer.domElement.addEventListener('wheel', (e) => {
      const cam = this.scene.camera;
      if (this.tour) {
        e.preventDefault();
        // 用 travel 作为"用户想要的视距"，滚轮直接改它；
        // _animate 里每帧重算相机位置，超出范围时自动收敛回去。
        const base = (this.tour.travel != null)
          ? this.tour.travel
          : cam.position.distanceTo(this.controls.target);
        // 指数步进：近距离细调、远距离快进，手感与地图缩放一致
        this.tour.travel = THREE.MathUtils.clamp(
          base * Math.exp(-e.deltaY * 0.0016),
          this.tour.minDist,
          this.tour.maxDist
        );
        // ⚠️⚠️ 必须**同步 OrbitControls 的球半径**（2026-12-01 实测修复）。
        //
        //   旅程模式 controls.enableZoom = false（缩放走我们自己的 travel），
        //   但 `controls.update()` 每帧都会用内部球坐标重算相机位置：
        //       offset = camera.position - target
        //       spherical.setFromVector3(offset)   ← 从当前相机位置反推
        //       camera.position = target + offsetFromSpherical(spherical)
        //   也就是说：只要 camera.position 的**距离**变了，
        //   spherical.radius 就会跟着变，相机**不会**被拉回。
        //   但反过来 —— 我们改了 travel 却没有真的移动 camera.position，
        //   spherical.radius 就还是旧值 → 缩放"弹回去"。
        //
        //   ⇒ 滚轮后**立刻**把相机沿视线方向移动到新视距，
        //     让 spherical.radius 与 travel 保持一致。
        this.tour.userOrbit = true;
        const off = cam.position.clone().sub(this.controls.target);
        if (off.lengthSq() > 1e-12) {
          cam.position.copy(this.controls.target).addScaledVector(off.normalize(), this.tour.travel);
        }
        return;
      }
      // ⭐ 空间站操控模式（2026-12-14 新增）：followId 是 null，
      //    旧代码在这里直接 return ⇒ 用户抱怨「操控时滚轮不能放大缩小」。
      //    改成沿视线 dolly，范围与「天体与探测器」聚焦一致（下限 = 最小可辨部件 8 倍）。
      if (!this.followId && this.stationCtl) {
        e.preventDefault();
        const c = this.stationCtl;
        const off = cam.position.clone().sub(this.controls.target);
        const cur = off.length();
        if (cur < 1e-9) return;
        const lo = c.minFocusDist || cur * 0.5;
        const hi = c.maxFocusDist || cur * 2;
        const next = THREE.MathUtils.clamp(cur * Math.exp(e.deltaY * 0.0016), lo, hi);
        cam.position.copy(this.controls.target).addScaledVector(off.normalize(), next);
        // 让 OrbitControls 内部球半径与新视距一致（否则下一次 update 会拉回）
        if (c.controls && c.controls.update) c.controls.update();
        return;
      }
      if (!this.followId) return;
      e.preventDefault();

      // ⭐⭐ 聚焦探测器时滚轮必须能**真的走近**（2026-12-09 修）。
      //
      //   原来的唯一手段是改 FOV（12°~80°）。FOV 从 50° 收到 12°
      //   只有 4.2 倍放大，而探测器本身只有几像素 —— 滚到底还是看不清。
      //   而 `controls.enableZoom = false` 又让 OrbitControls 的 dolly 不起作用，
      //   于是「选中后滚轮拉不近」。
      //
      //   改成双通道：
      //     · 聚焦**探测器** → 滚轮直接沿视线 dolly（改相机到 target 的距离），
      //       下限 = 探测器自身尺寸的 1.1 倍（不穿模），上限 = 初始视距的 6 倍。
      //     · 聚焦**天体** → 保持原来的 FOV 变焦（天体已经很大会糊住整个屏幕，
      //       再 dolly 进去只会看到一片纹理）。
      const focused = this._targetOf(this.followId);
      if (focused && focused.isSpacecraft) {
        const scEntry = focused.scEntry;
        const gs = focused.group ? focused.group.scale.x : 1;
        const span = Math.max(0.02, (focused.modelSpan || 4.1) * gs);

        // ⭐⭐ 下限：有真实高精度模型时，按**细节尺度**定（2026-12-09 再改）。
        //
        //   用户要求「国际空间站能放大到什么地步就要能放大到什么地步」。
        //   ISS 有 271 万三角面，太阳能板的单个桁架格、舱段上的桁条都建模了，
        //   卡在 `span*1.8`（0.32 单位）等于 99% 的几何精度完全没用上。
        //
        //   ⇒ 有 detailSpan 的模型（外部 GLB 加载时算出的 p10 部件尺寸）：
        //       minD = detailSpan * 8
        //     即「最近推进到最小可辨部件的 8 倍距离」。
        //     ISS 实测 detailSpan ≈ 0.00071 → minD ≈ 0.0057，
        //     约为整体跨度的 **3.2%**（相对初始视距放大 ~104 倍）。
        //     这个位置能看清太阳能板的分格、桁架的斜撑、舱段上的桁条，
        //     同时又还看得出"这是空间站的某一段"，不会变成一堆抽象面片。
        //
        //   ⚠️ 乘数试过 3：能推进到跨度的 1.19%（放大 250 倍），但画面
        //     已经是一堆黑白几何块，271 万面全用上了却读不出结构 —— 无意义。
        //
        //   无 detailSpan 的（程序化模型，零件本来就粗）仍用 span*1.8。
        const detail = scEntry && scEntry.detailSpan ? scEntry.detailSpan * gs : 0;
        const minD = detail > 0
          ? Math.max(detail * 8, span * 0.008)   // 兜底：不小于跨度的 0.8%
          : span * 1.8;
        const maxD = span * 60;           // 最远拉到能看见它贴的天体
        const off = cam.position.clone().sub(this.controls.target);
        const cur = off.length();
        if (cur < 1e-9) return;
        // 指数步进：近处细调、远处快进
        //
        // ⚠️ 符号：`deltaY` **为负 = 向前滚 = 放大（靠近）**，与上面 FOV 那行一致
        //    （`fov + deltaY*0.022`，deltaY 负 ⇒ fov 变小 ⇒ 放大）。
        //    所以这里距离要用 `exp(+deltaY*k)`：deltaY 负 ⇒ 系数 < 1 ⇒ 距离变小。
        //    写成 `exp(-deltaY*k)` 会把手感反过来（实测滚上一格反而退远）。
        const next = THREE.MathUtils.clamp(
          cur * Math.exp(e.deltaY * 0.0016),
          minD, maxD
        );
        cam.position.copy(this.controls.target).addScaledVector(off.normalize(), next);
        this._clampLandedCamera();
        return;
      }

      // ⭐ 小卫星 / 矮行星（2026-12-23）：滚轮不再只调 FOV（4 倍变焦根本看不清火卫一、火卫二
      //    等小天体），而是像探测器一样**沿视线真实推进视距（dolly）**，能一直拉近看清表面。
      if (focused && (focused.isMoon || focused.isDwarf)) {
        const rv = Math.max(1e-5, focused.rVisual || focused.r || 0.01);
        const minD = Math.max(rv * 1.26, (focused._worldBoundR || rv) * 1.22); // 按包围球半径卡下限，永不钻进不规则岩块内部
        const initD = this._smallBodyInitD || rv * 5;
        const maxD = Math.max(initD * 10, rv * 300);
        const off = cam.position.clone().sub(this.controls.target);
        const cur = off.length();
        if (cur < 1e-12) return;
        const next = THREE.MathUtils.clamp(
          cur * Math.exp(e.deltaY * 0.0016),
          minD, maxD
        );
        cam.position.copy(this.controls.target).addScaledVector(off.normalize(), next);
        this._clampLandedCamera();
        return;
      }

      cam.fov = THREE.MathUtils.clamp(cam.fov + e.deltaY * 0.022, 12, 80);
      cam.updateProjectionMatrix();
    }, { passive: false });
  }

  _initPicking() {
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = null;

    this.scene.renderer.domElement.addEventListener('pointerdown', (e) => {
      downPos = { x: e.clientX, y: e.clientY };
    });

    this.scene.renderer.domElement.addEventListener('pointerup', (e) => {
      if (!downPos) return;
      const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      downPos = null;
      if (moved > 5) return; // 是拖拽不是点击

      const rect = this.scene.renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, this.scene.camera);
      const hits = raycaster.intersectObjects(this.scene.pickables, false);
      if (hits.length) {
        const ud = hits[0].object.userData;
        this.select(ud.id, ud.kind);
      } else {
        this.select(null);
      }
    });
  }

  /**
   * 统一聚焦目标查找。
   * 行星/卫星/矮行星/太阳在 scene.bodies 里；探测器单独放在 scene.spacecrafts。
   * 聚焦相机、飞行、跟随都必须走这里，否则探测器点得中却飞不过去。
   * @returns {{group: THREE.Group, r: number, rVisual: number, data: object}|null}
   */
  _targetOf(id) {
    if (!id) return null;
    const b = this.scene.bodies.get(id);
    if (b) return b;
    const sc = this.scene.spacecrafts.find(s => s.data.id === id);
    if (sc) {
      // 探测器标记本体是半径 1 的八面体 + 光晕，按此定观察距离
      //
      // ⚠️ `modelSpan` 必须透出来（2026-12-09）：聚焦时要用它按**实际模型尺寸**
      //    反算视距。模型分两类且差 20 倍以上（ISS 0.18 vs 卡西尼 ~2），
      //    写死一个距离必然有一类看不清。`group.scale` 也要一起透传，
      //    因为 span 是「未缩放」的，得乘上当前的 group 缩放才是世界尺寸。
      return {
        group: sc.group,
        r: 1.0, rVisual: 1.0,
        data: sc.data,
        isSpacecraft: true,
        // 带上真实模型信息，供 focusOn 算视距
        modelSpan: sc.hasModel ? sc.modelSpan : 4.1,
        hasModel: !!sc.hasModel,
        scEntry: sc,
      };
    }
    return null;
  }

  /* ─────────── 选择天体 ─────────── */
  select(id, kind) {
    // 空间站操控期间右侧面板挂的是「空间站整体介绍」快照（或舱室介绍）：
    //   此时若用户在左侧点了别的天体（或点关闭），必须先**把整体介绍快照还原回 DOM**
    //   （恢复 #info-sub/#info-desc/#info-facts/#info-extra 骨架），否则下面的
    //   `_renderInfo()` 找不到这些节点会抛 TypeError → `select()` 中断在 `focusOn()`
    //   之前：相机不飞、操控不退出、面板永远停在舱室 HTML，之后点什么都切不过去。
    if (this.stationCtl) {
      if (this._stModuleOpen || document.querySelector('#mod-back')) this._closeModuleInfo();
      this._stInfoSaved = null;
      this._stModuleOpen = false;
      this._stModuleIdx = null;
    }
    // 即使操控已退出（stationCtl 为 null），只要面板里还残留舱室 HTML（#mod-back），
    // 同样要先还原信息面板骨架，否则 _renderInfo 会再次抛异常。
    if (document.querySelector('#mod-back')) this._closeModuleInfo();
    if (this.partLabels) this.partLabels.onSelectChanged(id, kind);
    // 切换选中对象时清掉上一条航线（_toggleRoute 不会走这里，不受影响）
    if (this.scene.routeId && this.scene.routeId !== id) {
      this.scene.clearRoute();
    }
    this.selected = id ? { id, kind } : null;
    if (this._syncStationVehPanel) this._syncStationVehPanel();
    const panel = $('#info-panel');
    if (this._focusBtn) this._focusBtn.style.display = id ? '' : 'none';
    if (!id) {
      panel.classList.remove('open');
      $$('.item-row').forEach(r => r.classList.remove('active'));
      this.followId = null;
      this.earthGaze = false;
      this.scene.focusId = null;
      this.controls.enableZoom = true;
      this.scene.camera.fov = 50;
      this.scene.camera.updateProjectionMatrix();
      this._updateViewHint();
      return;
    }
    const data = this._findData(id);
    if (!data) return;
    this._renderInfo(data, kind);
    panel.classList.add('open');
    $$('.item-row').forEach(r => {
      r.classList.toggle('active', r.dataset.id === id);
    });
    // 聚焦
    // ⭐ 按需加载：带外部 GLB 的探测器 / 空间站（ISS、天宫、好奇号…）启动时不再预载，
    //   选中时先弹进度条下载并准备材质，完成后再聚焦（否则会按占位尺寸算视距）。
    if (kind === 'spacecraft') {
      const e0 = this.scene.spacecrafts.find((s) => s.data.id === id);
      if (e0 && e0.glbUrl && !e0._glbLoaded) {
        this._ensureModelThen(id, () => {
          if (this.selected && this.selected.id === id) this.focusOn(id);
        });
        return;
      }
    }
    this.focusOn(id);
  }

  /**
   * 带进度弹窗加载某台探测器的外部 GLB（已加载则立即返回）。
   * 失败不阻断流程：照常聚焦占位体，仅打印警告。
   */
  async _loadModelWithProgress(id, title) {
    const e = this.scene.spacecrafts.find((s) => s.data.id === id);
    if (!e || !e.glbUrl || e._glbLoaded) return true;
    const sc = SPACECRAFT.find((x) => x.id === id);
    const ui = showProgress(title || '正在加载高精度模型', sc ? sc.name : id);
    await nextPaint();
    try {
      await this.scene.ensureGLBModel(id, (loaded, total) => {
        const mb = (loaded / 1048576).toFixed(1);
        if (total > 0) {
          const pct = Math.min(99, Math.round((loaded / total) * 100));
          ui.set(pct, `正在下载模型… ${mb} / ${(total / 1048576).toFixed(1)} MB`);
        } else {
          ui.set(null, `正在下载模型… ${mb} MB`);
        }
      });
      ui.set(100, '正在准备材质与几何…');
      await nextPaint();
      return true;
    } catch (err) {
      console.warn('[model] 加载失败', id, err);
      return false;
    } finally {
      ui.close();
    }
  }

  /** 先确保模型就位，再执行后续动作（聚焦 / 进入站控等） */
  async _ensureModelThen(id, after) {
    await this._loadModelWithProgress(id);
    if (typeof after === 'function') {
      try { after(); } catch (e) { console.error(e); }
    }
  }

  _findData(id) {
    if (id === 'sun') return { ...SUN, kind: 'sun' };
    const p = PLANETS.find(x => x.id === id);
    if (p) return { ...p, kind: 'planet' };
    // 矮行星用与行星相同的字段（radius/a/period/i），按行星信息模板渲染
    const d = DWARF_PLANETS.find(x => x.id === id);
    if (d) return { ...d, kind: 'dwarf' };
    const m = MOONS.find(x => x.id === id);
    if (m) return { ...m, kind: 'moon' };
    const s = SPACECRAFT.find(x => x.id === id);
    if (s) return { ...s, kind: 'spacecraft' };
    return null;
  }

  /** 底部提示条随视角状态变化，让用户知道当前处于谁的视角 */
  _updateViewHint() {
    const el = $('#hint-bottom');
    if (!el) return;
    if (this.tour) {
      const sc = SPACECRAFT.find(x => x.id === this.tour.id);
      el.innerHTML = `🚀 ${sc ? sc.name : ''}之旅 · 拖拽环视太空 · 滚轮变焦 · 面板可调速度`;
      return;
    }
    if (this.followId) {
      const t = this._targetOf(this.followId);
      const name = t?.data?.name || this.followId;
      el.innerHTML = `🎯 ${name} 视角 · 拖拽环视宇宙 · 滚轮变焦 · 右键平移`;
      return;
    }
    el.innerHTML = '左键旋转 · 右键平移 · 滚轮缩放 · 点击天体查看详情';
  }

  focusOn(id) {
    // 驾驶神龙X时，点击天体/探测器不再抢走相机控制权。
    if (this.pilot && this.pilot.active) return;
    // 空间站操控同样独占相机：点别的东西先退出操控，避免两套跟随互相拉扯
    if (this.stationCtl) this.exitStationControl();
    if (this.tour) this._endTour(false);
    this.followId = id;
    // 进入「该天体视角」：OrbitControls 的滚轮缩放关闭，改由 wheel 事件
    // 调整 FOV；拖拽仍以该天体为中心环视宇宙。
    this.controls.enableZoom = !id;
    if (id) {
      this.scene.camera.fov = 50;
      this.scene.camera.updateProjectionMatrix();
    }
    this._updateEarthArrow(false);
    this._updateViewHint();
    // ⚠️ 必须同步通知 scene：focusId 控制「只保留焦点天体及其卫星的标签」
    //    与「焦点行星轨道线调淡」。applyView 里设了，focusOn 漏了 ——
    //    结果点列表项聚焦时标签过滤完全不生效，全部天体标签继续挤在画面上。
    this.scene.focusId = id || null;
    if (this.scene.trailGroup) this.scene.trailGroup.visible = !!this.scene.showSpacecraft && !id;
    const b = this._targetOf(id);
    if (!b) return;
    // 根据天体**实际渲染半径 r** 决定观察距离，让天体直径约占屏幕 45%。
    //
    // ⚠️ 绝不能用 rVisual 算聚焦距离：
    //    observed 模式下 applyScreenSizeCompensation 会把远景小天体的
    //    rVisual 撑到统一下限（月球 r=1.74 → rVisual=13，火卫一更是 r=0.21 → 10）。
    //    若按 rVisual*7 定距离，月球被推到 91 单位外，聚焦后只有 28px ——
    //    "聚焦"了却看不清表面纹理。聚焦时相机已贴近，补偿自然退场，
    //    用真实渲染半径 r 才能让所有天体有一致的观感。
    //    FOV=50°、H=900px 时，d ≈ r * 5 → 直径约 400px。
    const r = b.r || 0.004;
    let dist = Math.max(r * 5, 0.01);
    if (this.scene.mode === 'true') {
      // 真实比例：略远一点，避免近裁剪面切进球体
      dist = Math.max(r * 6, 0.01);
    }
    if (b.isSpacecraft) {
      // ⭐⭐ 探测器视距必须按**它自己的实际尺寸**算（2026-12-09 修）。
      //
      //   旧代码写死 `dist = 9`。而探测器有两类尺寸：
      //     · 程序化模型（旅行者/卡西尼/毅力号…）max 边 1.4~4.2 世界单位
      //     · 外部 GLB（ISS）跨度 10.09 × scale 0.0178 = 0.18 世界单位
      //     · 无模型的八面体标记 约 4.1 世界单位
      //   9 单位对第一类还行，对 ISS 就是它自身尺寸的 **50 倍** ——
      //   屏幕上只有几像素，"选中了却看不清"正是这个原因。
      //
      //   正确做法：按屏幕占比反算视距。
      //     FOV=50°、H≈900px 时，屏幕上占 42% 高度需要的距离
      //       d = (span / 0.42) / (2*tan(fov/2))
      //   span = 模型最大边长（世界单位，已含 group.scale）。
      //
      // ⚠️⚠️ 必须在**发起飞行之前**把当前缩放钉进 `_focusLockScale`
      //   （2026-12-09 修）。否则进入聚焦后第一帧才记录，那时相机已贴近、
      //   屏幕补偿已经把 group.scale 缩小了 2.7 倍，锁的是缩小后的值 ——
      //   等于没修。这里记录的才是「远景下的正常比例」。
      const scEntry = b.scEntry;
      if (scEntry && scEntry.group) {
        scEntry._focusLockScale = scEntry.group.scale.x;
      }
      const span = Math.max(0.02, (b.modelSpan || 4.1) * (b.group ? b.group.scale.x : 1));
      const tanHalf = Math.tan((this.scene.camera.fov * Math.PI / 180) / 2);
      // 目标：模型最大边占屏幕高度的 42%
      dist = Math.max(span / 0.42 / (2 * tanHalf), span * 1.25);
    }

    // ⭐ 小卫星 / 矮行星初始聚焦视距（2026-12-23）：
    //   用「贴近后真实的视觉半径」算视距，保证选中后立刻占满约半屏、直接看清外貌。
    //   不按母星轨道放宽（那是针对聚焦母星本身的逻辑，卫星 focusOn 不走那段）。
    if (!b.isSpacecraft && (b.isMoon || b.isDwarf)) {
      const bodyGain = this.scene.bodyGain || 1.0;
      let effR = b.r || 0.01;
      if (b.isMoon && b.parent && this.scene._moonFocusWorldR) {
        // 与 applyScreenSizeCompensation 完全共用同一个固定世界半径，视距恒定可复现
        effR = this.scene._moonFocusWorldR(b);
      } else if (b.isDwarf) {
        effR = (b.rVisual || b.r || 1) * 1.0;
      }
      effR = Math.max(effR, 1e-4);
      dist = effR * 4.6;
      this._smallBodyInitD = dist;
    } else {
      this._smallBodyInitD = 0;
    }

    // ⭐ 紧凑卫星系统：视距放宽到能装下最远卫星的轨道（2026-12-04 修）。
    //   只按本体半径定视距时，聚焦火星后火星直径 ~298px，而火卫二轨道
    //   半径达 7.97 单位（火星半径的 3.5 倍）—— 火卫二落在画面外或
    //   左侧面板背后，用户以为火星只有一颗卫星。
    //   只对「放宽不到 2 倍」的系统生效：木星/土星卫星系统跨度达十几倍
    //   母星半径，强行装下会把本体缩成 50px，聚焦反而失去意义。
    if (this.scene.showMoons && !b.isMoon && !b.isSpacecraft) {
      let farMoon = 0;
      for (const [, mb] of this.scene.bodies) {
        if (mb.isMoon && mb.parent === id) {
          farMoon = Math.max(farMoon, mb.group.position.distanceTo(b.group.position));
        }
      }
      if (farMoon > 0) {
        const tanHalf = Math.tan((this.scene.camera.fov * Math.PI / 180) / 2);
        // 下面的 off 向量长度 = dist × √(0.72²+0.4²+1) ≈ 1.30 dist
        const need = (farMoon * 1.40) / tanHalf / 1.30;
        if (need > dist && need < dist * 2) dist = need;
      }
    }

    // 着陆在星球表面的探测器：相机沿表面法线偏上方看过去（避免钻入星球或贴着地平线看不清）
    let landedOff = null;
    if (b.isSpacecraft && b.scEntry && b.scEntry.data && b.scEntry.data.landedAt) {
      const la = b.scEntry.data.landedAt;
      const hostB = this.scene.bodies.get(la.host);
      const n = (b.scEntry.surfaceNormalWorld
        || (hostB ? b.scEntry.group.position.clone().sub(hostB.group.position).normalize() : new THREE.Vector3(0, 1, 0))).clone().normalize();
      // 偏向太阳方向（顺光面能看清模型与月壤纹理）
      const toSun = (hostB ? hostB.group.position.clone() : new THREE.Vector3()).sub(b.scEntry.group.position).negate().normalize();
      let side = toSun.clone().sub(n.clone().multiplyScalar(toSun.dot(n)));
      if (side.lengthSq() < 1e-6) side = new THREE.Vector3(1, 0, 0).sub(n.clone().multiplyScalar(n.x));
      side.normalize();
      const el = 36 * Math.PI / 180;
      landedOff = n.clone().multiplyScalar(Math.sin(el)).addScaledVector(side, Math.cos(el)).multiplyScalar(dist * 1.42);
    }

    // 天体用斜向偏移（0.72, 0.4, 1）能同时看到球面与环，观感最好。
    //
    // ⭐ 探测器改用一个**更"正对"**的方向（2026-12-09）：
    //   探测器的推进是沿视线做的，斜向偏移在放大到跨度的 3% 时会正好
    //   撞在模型的某个端部/单根梁上（实测 ISS 放大后只看到一根桁架梁的特写）。
    //   改成正前方略偏上（0, 0.35, 1）—— 视线落在主体中心，
    //   滚轮推进时一路看进去，先见整体再见面板分格。
    const off = landedOff ? landedOff
      : (b.isSpacecraft
        ? new THREE.Vector3(0, dist * 0.35, dist)
        : new THREE.Vector3(dist * 0.72, dist * 0.4, dist));
    // 小卫星/矮行星：偏移长度精确等于 dist，并稍微朝向阳面偏转，让受光面纹理更直观
    if (!b.isSpacecraft && (b.isMoon || b.isDwarf)) {
      const sunDir = b.group.position.clone().negate().normalize();
      if (sunDir.lengthSq() > 0.5) {
        const dir = off.clone().normalize().lerp(sunDir, 0.32).normalize();
        off.copy(dir).multiplyScalar(dist);
      } else {
        off.normalize().multiplyScalar(dist);
      }
      // 土卫二：稍微从南半球斜上方看过去，让南极虎斑裂缝与喷射羽流正对镜头而不是藏在背面
      if (id === 'enceladus') {
        off.y = -Math.abs(off.y) - dist * 0.42;
        off.normalize().multiplyScalar(dist);
      }
    }
    // 启动飞行：终点 = 天体当前位置 + off。飞行中天体会继续公转，
    // 由 _animate 的 flyTo 逻辑每帧重新计算终点。
    this._startFly(id, off);
    this.markPreset('__custom');
  }

  /**
   * 启动一段相机飞行。
   * @param {string|null} targetId 跟随的天体 id（null = 不跟随）
   * @param {THREE.Vector3|null} offset 相机相对目标的最终偏移
   * @param {THREE.Vector3|null} lookAt 只转视线、不动相机时的固定世界目标点
   */
  /** 着陆探测器视角防钻地：保证相机与宿主球心的距离始终大于宿主视觉半径 */
  _clampLandedCamera() {
    const fid = this.followId;
    if (!fid || !this.scene || !this.scene.spacecrafts) return;
    const s = this.scene.spacecrafts.find(x => x.data.id === fid);
    if (!s || !s.landedSurface || !s.surfaceHostId) return;
    const hb = this.scene.bodies.get(s.surfaceHostId);
    if (!hb || !hb.group) return;
    const cam = this.scene.camera;
    const R = Math.max(hb.rVisual || 0, hb.r || 0, hb._worldBoundR || 0);
    const v = cam.position.clone().sub(hb.group.position);
    const d = v.length();
    const minD = R * 1.025;
    if (d < minD && d > 1e-9) {
      cam.position.copy(hb.group.position).addScaledVector(v.normalize(), minD);
    }
  }

  _startFly(targetId, offset, lookAt = null) {
    const cam = this.scene.camera;
    const targetPos = targetId
      ? (this._targetOf(targetId)?.group.position.clone() || new THREE.Vector3())
      : new THREE.Vector3();
    const camPos = targetId && offset ? targetPos.clone().add(offset) : null;
    // 记录起点（当前真实相机位置/target），插值在 _animate 里做
    this.flyTo = {
      targetId,
      offset: offset ? offset.clone() : null,
      fromTarget: this.controls.target.clone(),
      fromCam: cam.position.clone(),
      // 只转头：相机终点 = 起点，视线终点 = lookAt
      fixedTarget: lookAt ? lookAt.clone() : null,
      toCam: lookAt ? cam.position.clone() : null,
      t: 0,
      duration: 0.85,  // 秒
    };
  }

  /**
   * 飞向一个固定的世界坐标点（用于航线取景，目标不随天体公转移动）。
   */
  _flyToPoint(targetPos, camPos, duration = 1.0) {
    this.flyTo = {
      targetId: null,
      fixedTarget: targetPos.clone(),
      fromTarget: this.controls.target.clone(),
      fromCam: this.scene.camera.position.clone(),
      toCam: camPos.clone(),
      t: 0,
      duration,
    };
    this.followId = null;
    this.earthGaze = false;
    this._updateEarthArrow(false);
    this.scene.focusId = null;
  }

  /** 切换当前探测器航线的显示，并把相机拉到能看全整条航线的视角 */
  _toggleRoute(id) {
    if (this.scene.routeId === id) {
      // 再次点击 → 收起航线
      this.scene.clearRoute();
      this._updateRouteUI(id, false);
      return;
    }
    const box = this.scene.showRoute(id);
    this._updateRouteUI(id, !!box);
    if (!box) return;

    // 取包围盒中心与半径，算能框住整条航线的相机距离。
    // FOV=50°，留 1.25 倍余量；观测模式与真实比例模式都可正常显示。
    const center = box.min.clone().add(box.max).multiplyScalar(0.5);
    const radius = Math.max(box.min.distanceTo(box.max) * 0.5, 1);
    const fov = this.scene.camera.fov * Math.PI / 180;
    const dist = radius / Math.tan(fov / 2) * 1.25;
    // 从斜上方俯视，避免航线与黄道面重合成一条线
    const camPos = center.clone().add(new THREE.Vector3(
      dist * 0.35, dist * 0.62, dist * 0.7
    ));
    this._flyToPoint(center, camPos, 1.1);
  }

  _updateRouteUI(id, on) {
    const btn = $('#btn-show-route');
    const hint = $('#route-hint');
    if (!btn) return;
    const sc = SPACECRAFT.find(s => s.id === id);
    btn.textContent = on
      ? `✕ 收起 ${sc ? sc.name : ''} 的航线`
      : `🛰 查看 ${sc ? sc.name : ''} 的飞行航线`;
    btn.classList.toggle('on', on);
    if (hint) {
      hint.hidden = !on;
      if (on) hint.textContent = '航线已显示：实线为飞行轨迹，圆点为飞掠/变轨节点。可自由旋转缩放查看。';
    }
  }

  /**
   * 视角预设表
   * distance 为相机到目标的距离（场景单位）
   */
  // 视距按「目标轨道半径 / (tan(fov/2) * 占半高比例)」标定，
  // 保证每个视角的画面恰好框住对应的轨道范围。
  //   内太阳系：含火星轨道(1219 单位) 占画面半高 85%
  //   外太阳系：含木星轨道(2216 单位) 占 85%
  //   全景：含海王星轨道(3001 单位) 占 88%
  static VIEWS = [
    { id: 'inner',  label: '内太阳系', target: null,     dist: 3460, elev: 0.62 },
    { id: 'outer',  label: '外太阳系', target: null,     dist: 6290, elev: 0.66 },
    { id: 'all',    label: '全景',     target: null,     dist: 8230, elev: 0.74 },
    { id: 'sun',    label: '太阳',     target: 'sun',    dist: 120,  elev: 0.18 },
    { id: 'earth',  label: '地球',     target: 'earth',  dist: 26,   elev: 0.22 },
    { id: 'jupiter',label: '木星',     target: 'jupiter',dist: 70,   elev: 0.16 },
    { id: 'saturn', label: '土星',     target: 'saturn', dist: 62,   elev: 0.30 },
  ];

  applyView(view) {
    if (this.pilot && this.pilot.active) return;
    this.followId = view.target;
    // 聚焦模式下只保留焦点天体及其卫星的标签（scene 侧读取）
    this.scene.focusId = view.target || null;

    // ── 真实比例模式：相机距离必须跟着真实半径走 ──
    //
    // 视角预设里的 dist 是按「可观测比例」标定的（地球 26、木星 70）。
    // 真实比例下地球半径只有 0.0043 单位 —— 相机停在 26 单位处，
    // 地球在屏幕上只有 0.18 像素，等于什么都没看见。
    //
    // 真实比例下的距离按「天体真实半径」定：
    //   dist = r * 6   →  天体直径约占画面半高的 60%
    //
    // ⚠️ 绝不能按「最外侧卫星轨道」来定距离：
    //   土卫八轨道 23.8 AU（真实比例下 2380 单位），
    //   而土星半径只有 0.054 单位 —— 相机被推到 2000 单位外，
    //   土星本体缩成 0.03 像素，只剩一条土星轨道横贯画面。
    //   卫星轨道跨度太大，本来就不适合与母星同框。
    let dist = view.dist;
    if (this.scene.mode === 'true' && view.target) {
      const tb = this._targetOf(view.target);
      if (tb) {
        const r = tb.r || 0.004;
        dist = Math.max(r * 6, 0.01);
      }
    }

    const off = new THREE.Vector3(
      dist * Math.sin(view.elev),
      dist * Math.cos(view.elev) * 0.92,
      dist
    );

    // ⚠️ 相位感知：聚焦外行星时，相机不能正好停在「太阳的背面」。
    //
    // 问题的根源：原实现用固定的 (+X, +Z) 方向做相机偏移，
    // 而外行星（木/土）位于太阳系外侧，固定方向恰好落在太阳的背面 ——
    // 实测木星聚焦时 cos(太阳方向, 相机方向) = -0.58，
    // 意味着看到的**八成是夜面**（深蓝灰），
    // 棕色条纹和大红斑全被夜色吞掉，"外形写实"直接落空。
    //
    // 真实的行星观测里，从地球看外行星始终有一定相位。
    // 这里把相机方向强制成「与日心向量 p 垂直」——
    // 因为太阳方向就是 -p，方向垂直 ⟺ 太阳方向与视线夹角 90°，
    // 即**一半亮面一半夜面**：晨昏线纵贯球心，明暗对比最强，
    // 球感最立体，亮面也足够读出条纹与大红斑。
    //
    // ⚠️ 必须用完整三维向量，不能只取水平分量：
    //    行星位置有明显的 Y 偏移（木星 y=2171，与日心距 2216 同量级），
    //    只用 XZ 会算错方位，实测相位角仍是 131°。
    if (view.target && view.target !== 'sun') {
      const b = this._targetOf(view.target);
      if (b) {
        const p = b.group.position;
        const pLen = p.length();
        if (pLen > 1e-6) {
          const pHat = p.clone().divideScalar(pLen);
          // perp：垂直于日心方向、且在轨道面附近
          let perp = new THREE.Vector3().crossVectors(pHat, new THREE.Vector3(0, 1, 0));
          if (perp.lengthSq() < 1e-6) perp.set(1, 0, 0);
          perp.normalize();
          // v：垂直平面内的"上"方向
          const v = new THREE.Vector3().crossVectors(pHat, perp).normalize();
          // 合成相机方向：水平沿 perp，仰角沿 v
          const dir = perp.clone().multiplyScalar(Math.cos(view.elev))
            .addScaledVector(v, Math.sin(view.elev)).normalize();
          off.copy(dir.multiplyScalar(dist));
        }
      }
    }

    this._startFly(view.target || null, off);
    this.markPreset(view.id);
  }

  setCamOffset(x, y, z) {
    // 兼容旧接口：直接设定相机相对 target 的偏移（立即生效）
    this.flyTo = null;
    this.scene.camera.position.set(
      this.controls.target.x + x,
      this.controls.target.y + y,
      this.controls.target.z + z
    );
  }

  /* ─────────── 探测器之旅 ─────────── */

  /**
   * 取得某个探测器的**真实事件序列**（含日期、天体、类型）。
   *
   * 优先用 SPACECRAFT_EVENTS（真实日期）；缺失时退回旧的 label 年份解析。
   */
  _tourEvents(id, route) {
    const evs = SPACECRAFT_EVENTS[id];
    if (evs && evs.length >= 2) {
      return evs.map((e, i) => ({
        date: new Date(e.date + 'T12:00:00Z'),
        body: e.body,
        kind: e.kind,
        label: e.label,
        // 与旧航线一一对应（用于取静态 au/lon/lat 作保底）
        legacy: route[i] || null,
      }));
    }
    // 保底：从 label 抠年份
    return route.map(n => {
      const m = String(n.label || '').match(/(?:19|20)\d{2}/);
      const y = m ? parseInt(m[0], 10) : 2000;
      return {
        date: new Date(Date.UTC(y, 5, 15)),
        body: 'earth', kind: 'current', label: n.label || '',
        legacy: n,
      };
    });
  }

  /**
   * 哪些事件算「关键节点」，需要放慢演示让人看清周围天体与太空状态。
   * 发射、飞掠/引力弹弓、入轨、着陆、撞击、抵达某颗星体都算；
   * "当前位置"这类巡航状态不算（否则旅程会一直慢吞吞）。
   */
  _isTourKeyEvent(ev) {
    const k = ev && ev.kind;
    if (k === 'launch') return true;
    if (k === 'flyby' || k === 'slingshot') return true;
    if (k === 'orbit' || k === 'landing' || k === 'impact') return true;
    if (k === 'arrival' && ev.body && ev.body !== 'sun') return true;
    return false;
  }

  /**
   * 关键节点慢放因子（2026-12-04 新增）。
   *
   * 返回 0.10~1.0：事件正中心降到 10% 速度，前后 2.2% 进度窗口内
   * 用 smoothstep 平滑过渡 —— 用户能明显看出「此刻经过的是哪个天体」，
   * 又不会在事件点出现速度突变。
   *
   * 同时把命中的事件序号/因子写回 tour，供 HUD 提示使用。
   */
  _tourSlowFactor() {
    const t = this.tour;
    if (!t || !t.events || !this._tourEventCum) return 1;
    const cum = this._tourEventCum;
    let best = Infinity, bestIdx = -1;
    for (let i = 0; i < t.events.length; i++) {
      if (!this._isTourKeyEvent(t.events[i])) continue;
      const d = Math.abs(t.t - (cum[i] || 0));
      if (d < best) { best = d; bestIdx = i; }
    }
    const WIN = 0.022;
    if (bestIdx < 0 || best > WIN) {
      t.slowEvent = -1;
      t.slowFactor = 1;
      return 1;
    }
    const x = best / WIN;
    const smooth = x * x * (3 - 2 * x);
    const f = 0.10 + 0.90 * smooth;
    t.slowEvent = bestIdx;
    t.slowFactor = f;
    return f;
  }

  /** 航线各段时间权重：按**真实事件日期**的间隔分配。 */
  _routeWeights(route, events) {
    let w = [];
    if (events && events.length === route.length) {
      for (let i = 0; i < route.length - 1; i++) {
        const dt = (events[i + 1].date - events[i].date) / (365.25 * 86400000);
        w.push(Math.max(0.25, Math.min(dt, 45)));
      }
    } else {
      const years = route.map(n => {
        const m = String(n.label || '').match(/(?:19|20)\d{2}/);
        return m ? parseInt(m[0], 10) : null;
      });
      for (let i = 0; i < route.length - 1; i++) {
        let x = 1;
        if (years[i] != null && years[i + 1] != null && years[i + 1] > years[i]) {
          x = years[i + 1] - years[i];
        }
        w.push(Math.max(1, Math.min(x, 40)));
      }
    }
    const sum = w.reduce((a, b) => a + b, 0) || 1;
    return w.map(x => x / sum);
  }

  /** 旅程的起止时刻：取真实事件的首末日期 */
  _routeYears(route, events) {
    if (events && events.length) {
      return {
        firstY: events[0].date.getUTCFullYear(),
        lastY: events[events.length - 1].date.getUTCFullYear(),
        start: events[0].date,
        end: events[events.length - 1].date,
      };
    }
    const years = route.map(n => {
      const m = String(n.label || '').match(/(?:19|20)\d{2}/);
      return m ? parseInt(m[0], 10) : null;
    });
    const firstY = years.find(y => y != null) ?? null;
    const lastY = [...years].reverse().find(y => y != null) ?? firstY;
    return { firstY, lastY };
  }

  /**
   * 航线各段的**真实**航程（km）。
   *
   * ⚠️ 必须在「真实 AU 空间」里量，不能量场景坐标：
   *    scaleDistance 对内行星做了 800 倍线性放大、对外行星做了幂次压缩，
   *    在场景空间里量出来的长度和真实距离差了 1~2 个数量级，
   *    显示成「已完成航程 1.2 万公里」会被一眼看穿。
   */
  _routeLegKm(route, events) {
    const AU = 149597870.7;
    const sph = (n) => {
      const lon = n.lon * Math.PI / 180, lat = n.lat * Math.PI / 180;
      return new THREE.Vector3(
        n.au * Math.cos(lat) * Math.cos(lon),
        n.au * Math.sin(lat),
        n.au * Math.cos(lat) * Math.sin(lon)
      );
    };
    // ⚠️ 用**真实事件位置**算（2026-12-01）：旧版用 data.js 里写死的
    //    au/lon/lat，其中 lon 是编的 → 算出来的航程也是错的
    //    （例：卡西尼「地球→木星」段，真实是 5.05 AU；
    //      用编造的黄经算出来能差 30%）。
    let pts = route;
    if (events && events.length === route.length && this.scene.routeNodesReal) {
      const real = this.scene.routeNodesReal;
      pts = real.map(n => ({ au: n.au, lon: n.lon, lat: n.lat }));
    }
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      // 用弦长而不是弧长：真实任务里探测器走的确实不是完美圆弧，
      // 而且相邻节点常常跨越大半个公转周期（沿直线飞才符合直觉的
      // 「我飞了多远」）。弦长是保守估计，不会虚报。
      out.push(sph(pts[i]).distanceTo(sph(pts[i + 1])) * AU);
    }
    return out;
  }

  /**
   * 航线某一段内插值点的**真实 AU 坐标**。
   *
   * 与 _routePosition 的区别：后者返回的是**场景坐标**（已过 scaleDistance），
   * 只能用来摆模型；算距离/速度必须回到真实空间。
   *
   * ⚠️ 2026-12-01：优先用**真实事件位置**（scene.routeNodesReal）。
   *    旧版用 data.js 里写死的 au/lon/lat —— 其中 lon 是编的，
   *    算出来的速度是错的（ Cassini 飞掠木星那段，
   *    真实速度约 10 km/s，用编造坐标能算出 30 km/s）。
   */
  _routePositionAU(index, local, route) {
    const sph = (n) => {
      const lon = n.lon * Math.PI / 180, lat = n.lat * Math.PI / 180;
      return new THREE.Vector3(
        n.au * Math.cos(lat) * Math.cos(lon),
        n.au * Math.sin(lat),
        n.au * Math.cos(lat) * Math.sin(lon)
      );
    };
    const real = this.scene.routeNodesReal;
    const src = (real && real.length === route.length)
      ? real.map(n => ({ au: n.au, lon: n.lon, lat: n.lat }))
      : route;
    const a = sph(src[index]);
    const b = sph(src[Math.min(index + 1, src.length - 1)]);
    // 线性插值即可：算速度用的是相邻两帧的差，插值方式不影响量级
    return a.lerp(b, local);
  }

  /**
   * 由旅程 HUD 的滑块值换算演示速度倍率。
   * 用对数刻度：滑块 0~100 → 0.17×~6×，中点 50 恰好 1×。
   * 低速端（0.17~1×）占了滑块一半行程，便于细看飞掠；
   * 高速端（1~6×）用来快进漫长的巡航段。
   *
   * ⚠️ 这个倍率只影响「每现实秒推进多少任务时间」，
   *    不改变 HUD 上的探测器速度读数（那是从真实任务时间算的物理量）。
   */
  _setTourSpeedFromSlider(v) {
    const x = THREE.MathUtils.clamp(Number(v) || 0, 0, 100);
    let mul = Math.pow(6, (x - 50) / 50);
    // 中点附近吸附到 1×，否则滑块看着在中间、读数却是 0.96×
    if (Math.abs(x - 50) <= 1) mul = 1;
    this.tourSpeedMul = mul;
    const label = $('#th-speed-mul');
    if (label) label.textContent = (mul < 1 ? mul.toFixed(2) : mul.toFixed(1)) + '×';
    if (this.tour) this.tour.speedMul = mul;
  }

  /** 刷新旅程 HUD：速度、已完成航程、旅程日期、进度条 */
  _updateTourHud() {
    const hud = $('#tour-hud');
    if (!hud) return;
    const t = this.tour;
    if (!t) { hud.hidden = true; return; }
    hud.hidden = false;
    // 提示标签插入到速度滑块**上方**：HUD 是 bottom 锚定的，
    // 若 appendChild 到末尾，慢放/暂停提示一出现就把整块向上撑高，
    // 滑块会从鼠标底下溜走（2026-12-05 实测跳动 32px）。
    const tagAnchor = $('#th-speed-range')?.closest('.th-speedctl') || $('#th-events');

    const speedEl = $('#th-speed'), distEl = $('#th-dist'), dateEl = $('#th-date');
    const barEl = $('#th-progress');
    if (barEl) barEl.style.width = (t.t * 100).toFixed(1) + '%';

    // 速度：km/s。取 0.6 秒的滑动窗口，避免逐帧抖动跳数。
    const v = t.speedKmS || 0;
    if (speedEl) {
      speedEl.textContent = v > 0
        ? `${v.toFixed(v < 10 ? 1 : 0)} km/s` + (v > 0 ? `（${(v * 3600).toFixed(0)} km/h）` : '')
        : '0 km/s';
      speedEl.classList.toggle('warm', v > 30);
    }

    // 已完成航程：优先用「已经走过的段落累计 + 当前段内插值」
    const km = t.traveledKm || 0;
    if (distEl) {
      const au = km / 149597870.7;
      distEl.textContent = km >= 1e8
        ? `${(km / 1e8).toFixed(2)} 亿 km（${au.toFixed(2)} AU）`
        : `${(km / 1e4).toFixed(0)} 万 km（${au.toFixed(3)} AU）`;
    }

    if (dateEl && this.scene.simDate) {
      const d = this.scene.simDate;
      dateEl.textContent = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
        + `-${String(d.getUTCDate()).padStart(2, '0')}`;
    }

    // ★ 高亮当前所处的真实事件（2026-12-01 新增）
    if (this._tourEventRows && this._tourEventRows.length) {
      const cur = this.tour.nodeIdx;
      for (let i = 0; i < this._tourEventRows.length; i++) {
        this._tourEventRows[i].classList.toggle('on', i === cur);
      }
    }

    // 时间倍速为 0 时旅程不会推进，读数会一直停在 0。
    // 明确告诉用户「是暂停了」，而不是让他以为功能坏了。
    const paused = !(this.scene.timeScale > 0);
    if (speedEl) speedEl.classList.toggle('paused', paused);
    if (this._hudPaused !== paused) {
      this._hudPaused = paused;
      let tag = $('#th-paused');
      if (paused) {
        if (!tag) {
          tag = document.createElement('div');
          tag.id = 'th-paused';
          tag.className = 'th-paused';
          hud.insertBefore(tag, tagAnchor);
        }
        tag.textContent = '⏸ 时间已暂停，旅程未推进';
      } else if (tag) {
        tag.remove();
      }
    }

    // ⭐ 关键节点慢放提示：让用户知道「不是卡了，是特意放慢给你看」
    let slowTag = $('#th-slow');
    const slowOn = !paused && t.slowFactor != null && t.slowFactor < 0.85
      && t.slowEvent >= 0 && t.events && t.events[t.slowEvent];
    if (slowOn) {
      if (!slowTag) {
        slowTag = document.createElement('div');
        slowTag.id = 'th-slow';
        slowTag.className = 'th-slow';
        hud.insertBefore(slowTag, tagAnchor);
      }
      slowTag.textContent = '◷ 关键节点慢放 · ' + (t.events[t.slowEvent].label || '');
    } else if (slowTag) {
      slowTag.remove();
    }
  }

  /**
   * 航线在进度 t(0~1) 处的位置：球面大圆弧插值，与 scene.showRoute 一致。
   *
   * ⚠️ 2026-12-01：节点位置改用**真实事件位置**（scene.routeNodesReal）。
   *    旧版用 data.js 里写死的 au/lon/lat —— 那个 lon 是编的
   *    （卡西尼飞掠木星写 200°，真实 69°），于是探测器实际飞过的地方
   *    离木星本体差着一百多度 → 用户看到「擦着一个黄色简略图飞过」。
   */
  _routePosition(tour, t) {
    const route = tour.route;
    const weights = tour.weights;
    let acc = 0, i = 0;
    while (i < weights.length - 1 && acc + weights[i] < t) { acc += weights[i]; i++; }
    const seg = Math.max(1e-6, weights[i]);
    const local = THREE.MathUtils.clamp((t - acc) / seg, 0, 1);

    // ⚠️ 节点位置必须与 scene.showRoute 画出的航迹**逐点一致**，
    //    否则会出现「探测器不沿着那条虚线飞」的错位。
    //
    // 旧写法在这里用 (au, lon, lat) 重新算一遍球面坐标 —— 少了
    // scene 侧 nodePos 里的**飞掠视觉偏移**（飞掠节点要从本体中心
    // 推到「视觉球面 + 间隙」），于是探测器沿"穿过球心"的直线飞，
    // 而虚线航迹却贴着球面绕 —— 两者在飞掠点附近能差一整个球半径。
    //
    // 正确做法：直接向 scene 要「已算好的节点场景坐标」。
    // scene.routeNodeScene 就是 showRoute 里 nodes[] 的缓存。
    const scenePts = this.scene.routeNodeScene;
    let a, b;
    if (scenePts && scenePts.length === route.length) {
      a = scenePts[i].clone();
      b = scenePts[i + 1 < scenePts.length ? i + 1 : i].clone();
    } else {
      // 兜底：旧算法（没有 scene 缓存时，例如测试环境）
      const real = this.scene.routeNodesReal;
      const src = (real && real.length === route.length)
        ? real.map(n => ({ au: n.au, lon: n.lon, lat: n.lat }))
        : route;
      const nodePos = (n) => {
        const d = scaleDistance(n.au, this.scene.mode);
        const lon = n.lon * Math.PI / 180, lat = n.lat * Math.PI / 180;
        return new THREE.Vector3(
          d * Math.cos(lat) * Math.cos(lon),
          d * Math.sin(lat),
          d * Math.cos(lat) * Math.sin(lon)
        );
      };
      a = nodePos(src[i]);
      b = nodePos(src[Math.min(i + 1, src.length - 1)]);
    }

    // ── 飞掠段的「掠面弧」补偿 ─────────────────────────────
    //
    // ⚠️ 为什么光有节点偏移还不够（2026-12-01 实测 gapToSurface = 6.4）：
    //
    //    节点已经推到了「球面 + 视觉间隙」上，但 app 侧还有一步
    //    **大圆球面插值**：
    //        dir = slerp(va, vb, local)      // 只取方向
    //        rr  = lerp(|a|, |b|, local)     // 半径线性插值
    //    当下一站与天体同向（卡西尼：木星 → 土星，黄经 69° → 106°），
    //    |b| 远大于 |a|，插值到 local≈0 时 rr 已经明显大于 |a|，
    //    于是插值点被「拉离」球面 → 探测器比节点还高 6.4 单位，
    //    看起来「飘在天上掠过」，而不是擦着云顶。
    //
    //    修法：半径插值改成「贴着飞掠球面走」——
    //        rr_base = lerp(|a|, |b|, local)
    //        rr      = min(rr_base, |飞掠球面半径|)   // 只压不拉
    //    即：只要还在飞掠天体的球面半径之外，就把半径压回球面。
    //    曲线在离开时自然回到 rr_base（因为那时球面半径更小）。
    //
    //    可读性最强的那一种写法：直接用「当前方向与飞掠球心的夹角」
    //    算球面半径 —— 但线段两端方向跨度大时会有跳变，
    //    所以这里用「按角度加权的软压缩」，等价且平滑。
    const real = this.scene.routeNodesReal;
    const soft = (idx, p, w) => {
      const n = real && real[idx];
      if (!n || !n.bodyCenter || !n.altVisual) return p;
      // 天体中心场景坐标：**优先用 scene 侧算好的**（与本体摆位口径一致）
      let cS = n._centerScene;
      if (!cS) {
        // 兜底：矢量直线缩放（绝不能走 (r,lon,lat) + scaleDistance，
        // 那与本体的摆位公式不同，simDate 一旦错位就差几百单位）
        const c = n.bodyCenter;
        const cl = Math.hypot(c.x, c.y, c.z);
        if (!(cl > 1e-12)) return p;
        const cd = scaleDistance(cl, this.scene.mode);
        cS = new THREE.Vector3(c.x / cl * cd, c.y / cl * cd, c.z / cl * cd);
      }
      const rSurf = (n.bodyRVisual || 0) + n.altVisual;
      const dCur = p.distanceTo(cS);
      if (dCur <= rSurf) return p;
      // 只在靠近这一站时压缩（w: 0 远离 → 1 抵达）
      const k = Math.max(0, Math.min(1, w));
      const want = dCur + (rSurf - dCur) * k;
      const dirC = p.clone().sub(cS).normalize();
      return cS.clone().add(dirC.multiplyScalar(want));
    };
    // 段首飞掠：local 从 0 增大 = 驶离，权重 (1 - local/F)
    // 段末飞掠：local 趋近 1 = 抵达，权重 ((local - (1-F)) / F)
    const F = 0.34;
    const wStart = Math.max(0, 1 - local / F);
    const wEnd = Math.max(0, (local - (1 - F)) / F);

    const va = a.clone().normalize(), vb = b.clone().normalize();
    const omega = Math.acos(THREE.MathUtils.clamp(va.dot(vb), -1, 1));
    let dir;
    if (omega < 1e-6) dir = va.clone().lerp(vb, local);
    else {
      const s = Math.sin(omega);
      dir = va.clone().multiplyScalar(Math.sin((1 - local) * omega) / s)
        .add(vb.clone().multiplyScalar(Math.sin(local * omega) / s));
    }
    const rr = a.length() + (b.length() - a.length()) * local;
    let pos = dir.normalize().multiplyScalar(rr);
    // 飞掠掠面：段末（抵达飞掠点）与段首（刚离开）各压一次。
    // ⚠️ 顺序不能反 —— 先压段末再压段首；两段窗口（33%）互不重叠，
    //    所以实际上任意时刻只有一个生效，顺序只是为了可读。
    pos = soft(i + 1, pos, wEnd);
    pos = soft(i, pos, wStart);
    return { pos, index: i, local };
  }

  startTour(id) {
    const route = SPACECRAFT_ROUTES[id];
    if (!route || route.length < 2) return;
    if (this.tour) this._endTour(false);

    // ⚠️ 顺序很重要：**先建航线，再取权重/航程**。
    //    因为航线节点位置（以及随后的 legKm）都依赖 showRoute 里
    //    算出的真实事件位置（scene.routeNodesReal）。
    //
    // ⚠️⚠️ 更关键的一点（2026-12-01 实测）：
    //    `nodePos` 里要算「天体本体在场景里的位置」，用的是
    //    `scaleDistance(|c|)`，而 `|c|` 来自星历 —— 与 simDate **无关**。
    //    也就是说：只要天体本体的渲染是有状态的（scene.update 按 simDate
    //    摆位），就要求 **showRoute 执行时的 simDate == 事件日期**，
    //    否则「节点贴着的那个球」和「画面上实际的那个球」是两颗球。
    //
    //    旧顺序是「先 showRoute（此时 simDate 还是今天）→ 再拨 simDate」，
    //    于是卡西尼的木星节点落在 2000-12-30 的木星上，
    //    而木星本体停在 1997 年（用户当前日期）的公转位置 ——
    //    实测相差 1691 个场景单位。
    //
    //    → 所以：**先把 simDate 拨到该航线的起始事件日期，再建航线**。
    //      建完立刻 scene.update(0) 把天体摆到位，用户点下按钮的瞬间
    //      看到的就是「发射那天的太阳系」。
    const evForDate = this._tourEvents(id, route);
    const yr = this._routeYears(route, evForDate);
    const savedDateForRoute = new Date(this.scene.simDate.getTime());
    if (yr.start) this.scene.simDate = new Date(yr.start.getTime());

    if (this.scene.routeId !== id) {
      const box = this.scene.showRoute(id);
      if (box) this._updateRouteUI(id, true);
    }
    // 天体立刻摆到发射那一帧（否则要等下一次 update 才对齐）
    this.scene.update(0);

    // 真实事件序列（真实日期 + 关联天体）
    const events = this._tourEvents(id, route);
    const weights = this._routeWeights(route, events);
    const sc = this.scene.spacecrafts.find(x => x.data.id === id);
    const start = this._routePosition({ route, weights }, 0).pos;
    const cam = this.scene.camera;

    // ── 天体回退到「发射时刻」─────────────────────────────────
    //
    // 用户的要求：「重新调整天体位置为探测器发射那个时候的位置，
    // 然后探测器从地球出现按真实的轨迹完成整个航行过程」。
    //
    // ⚠️ 2026-12-01：这里不只是"拨回起始年份"，而是**精确到事件日期**。
    //   旧版用 Date.UTC(firstY, 5, 15)（6 月 15 日）—— 那是随便挑的
    //   「年内某天」，与真实发射日可能差好几个月。
    //   新版直接用 SPACECRAFT_EVENTS 的真实日期（如旅行者1号 1977-09-05），
    //   天体位置与事件时刻**严格对应**。
    //
    // 之后 simDate 随旅程进度在 [tourStart, tourEnd] 之间线性推进，
    // 沿途行星始终落在航线上。旅程结束再拨回原日期，用户不会察觉。
    const { firstY, lastY, start: evStart, end: evEnd } = this._routeYears(route, events);
    const savedDate = new Date(this.scene.simDate.getTime());
    let tourStart = null, tourEnd = null;
    if (evStart && evEnd) {
      tourStart = new Date(evStart.getTime());
      tourEnd = new Date(evEnd.getTime());
      if (tourEnd <= tourStart) tourEnd = new Date(tourStart.getTime() + 86400000 * 180);
      this.scene.simDate = new Date(tourStart.getTime());
    } else if (firstY != null) {
      tourStart = new Date(Date.UTC(firstY, 5, 15));
      tourEnd = new Date(Date.UTC((lastY ?? firstY + 1), 5, 15));
      if (tourEnd <= tourStart) tourEnd = new Date(tourStart.getTime() + 86400000 * 180);
      this.scene.simDate = new Date(tourStart.getTime());
    }

    // ── 默认机位 ─────────────────────────────────────────────
    // 保留用户当前的环视方向（相机在世界里的朝向），但把视距拉到
    // 「能同时看清探测器与周围天体」的量级。
    //
    // ⚠️ 不能直接沿用当前相机偏移：出发点是内太阳系（地球附近），
    //    而用户很可能刚在外太阳系聚焦着某个天体 —— 偏移可能是几百单位，
    //    一进旅程探测器就成了一个像素点；反过来若刚贴脸聚焦过，
    //    偏移又只有几单位，探测器会占满整屏。
    //    统一按「探测器的视觉尺寸」重算基准视距，方向仍由用户决定。
    const dir = cam.position.clone().sub(this.controls.target);
    if (dir.lengthSq() < 1e-8) dir.set(0.72, 0.4, 1);
    dir.normalize();

    // ── 起点是发射场时，机位放在「发射场外侧」──────────────────
    //
    // ⚠️ 为什么要覆盖（2026-12-02 实测）：
    //   发射节点现在精确落在地球**球面**上（距地心 1.02R）。
    //   如果沿用用户上一刻的环视方向，相机有一半概率在地球**背面** ——
    //   探测器被整个地球挡住，用户只看到一颗地球，以为"没从地球出现"。
    //
    //   取「地心 → 发射场」的外法线作机位方向：相机在太空侧，
    //   探测器在前、地球的球体在后方偏下，一眼就能看出"从地球出发"。
    const ev0 = events && events[0];
    if (ev0 && ev0.kind === 'launch') {
      const earthB = this.scene.bodies.get('earth');
      if (earthB) {
        const nrm = start.clone().sub(earthB.group.position);
        if (nrm.lengthSq() > 1e-9) dir.copy(nrm.normalize());
      }
    }
    // 起始视距：观测模式下探测器本体约 0.6~1 单位，取 21.6 单位
    // 正好让它在画面里占 ~1/5 高度，剩下的空间留给行星和航线。
    const baseDist = 9 * 2.4;   // ≈21.6

    // ⚠️ travel 必须在这里就定死，不能留 null 等 _animate 里再算。
    //    原因：_animate 的旅程分支只在 `!this.flyTo` 时接管相机，
    //    飞行结束的那一帧会用 travel 重算相机位置 ——
    //    如果 flight 终点用的 baseDist 和 travel 初值不一致，
    //    飞行结束的瞬间相机会"跳"一下（21.6 → scaleRef*2.6）。
    //    在近地轨道上两者接近（23.4），跳变不明显；
    //    但探测器一飞离太阳，scaleRef 随距离线性放大，
    //    跳变能到几百单位，看起来像镜头被猛地甩了一下。
    const startScaleRef = Math.max(9, start.length() * 0.06);
    const startHi = THREE.MathUtils.clamp(startScaleRef * 9, 60, 640);
    const initialTravel = THREE.MathUtils.clamp(baseDist, 3, startHi);

    this.tour = {
      id, route, weights, t: 0, nodeIdx: -1,
      events,                       // 真实事件序列（日期 + 天体）
      savedPos: sc ? sc.group.position.clone() : null,
      pos: start.clone(),
      travel: initialTravel,               // 当前视距（由滚轮设定）
      dir: new THREE.Vector3(0.72, 0.4, 1).normalize(),  // 相机相对探测器的方向
      // ⚠️ 用户是否已自己转动过视角（拖拽 / 滚轮）。
      //   false → 每帧允许 _animate 重算 dir（保持预设跟随姿态）
      //   true  → **不再重算 dir**，把视角完全交给 OrbitControls
      //   （否则拖拽每帧被拉回，实测 dir 前后一字不差）
      userOrbit: false,
      // 旅程中滚轮 = 沿视线前后推进（真正的放大/缩小），
      // 视距在 [minDist, maxDist] 间变化，跨度足够从贴脸看到全景。
      // 下限 3 而不是 1.6：探测器模型本身体积就有 1~1.5 单位，
      // 贴到 1.6 单位处等于把镜头怼在模型上 —— 什么也看不见。
      minDist: 3,
      maxDist: 640,
      // 旅程时间轴：simDate 在 [tourStart, tourEnd] 之间随进度推进
      savedDate, tourStart, tourEnd,
      // 航程统计（km）：按航线各段的真实日心距离累加
      legKm: this._routeLegKm(route, events),
      traveledKm: 0,
      lastPos: start.clone(),
      speedKmS: 0,
      speedMul: this.tourSpeedMul,   // 用户拖拽 HUD 滑块设定的演示倍率
    };
    this.scene.tourOverride = { id, position: start.clone() };
    this.followId = null;
    this.earthGaze = false;
    this.scene.focusId = id;

    this.controls.enableZoom = false;
    this.scene.camera.fov = 50;
    this.scene.camera.updateProjectionMatrix();
    this._updateEarthArrow(false);
    this._updateViewHint();
    // ⚠️⚠️ 旅程模式**不要**走 _flyToPoint 的插值飞行（2026-12-01 实测修复）。
    //
    //   原因：flyTo 分支在 _animate 里每帧写 `controls.target` 和
    //   `cam.position`（插值到 f.fixedTarget / f.toCam）。
    //   而旅程分支同时也想写同一对值 —— 两者打架：
    //     · flyTo 的终点是**启动时**算好的位置（start + dir×travel），
    //       旅程推进后探测器已经飞到别处，flyTo 还在把相机往回拽；
    //     · 实测：启动旅程后立刻跳到第 3 个事件，controls.target
    //       从木星 [801.92,-26.18,2054.3] 被拽到 [272.94,168.39,-730.32]，
    //       相机 y 从 -14 跳到 1723，整个视角系统错位。
    //
    //   ⇒ 直接瞬移：target = 探测器位置，相机 = 探测器 + dir×travel。
    //      旅程本来就是「状态切换」，瞬时到位反而更符合预期
    //      （而且省掉 1 秒飞行里相机与天体错位的观感）。
    this.flyTo = null;
    this.controls.target.copy(start);
    cam.position.copy(start).addScaledVector(dir, initialTravel);
    this.controls.update();
    this._updateTourUI(id, true);
    // ★ 真实事件时间轴（可点击直达那一刻）
    this._buildTourEventList();
    // ★ 立刻刷新一次 HUD：否则要等到下一帧旅程推进才显示，
    //   用户点完按钮会以为「没反应」——尤其是时间倍速为 0 时永远不会推进。
    this._updateTourHud();
  }

  _endTour(restoreView = true) {
    if (!this.tour) return;
    const id = this.tour.id;
    const sc = this.scene.spacecrafts.find(x => x.data.id === id);
    if (sc && this.tour.savedPos) sc.group.position.copy(this.tour.savedPos);
    // ★ 时间还原：旅程把 simDate 拨到了发射年代，退出时必须拨回原处。
    //   不还原的话用户会发现「我只是看了个旅程，日期怎么变成 1977 年了」，
    //   而且再点其它探测器时航线会和畸变的天体位置对不上。
    if (this.tour.savedDate) this.scene.simDate = new Date(this.tour.savedDate.getTime());
    this.scene.tourOverride = null;
    this.tour = null;
    const hud = $('#tour-hud');
    if (hud) hud.hidden = true;
    this.controls.enableZoom = true;
    this.scene.camera.fov = 50;
    this.scene.camera.updateProjectionMatrix();
    this.followId = null;
    this.earthGaze = false;
    this.scene.focusId = null;
    const toast = $('#tour-toast');
    if (toast) toast.classList.remove('show');
    this._updateTourUI(id, false);
    this._updateViewHint();
    if (restoreView && sc) this.focusOn(id);
  }

  _updateTourUI(id, on) {
    const btn = $('#btn-tour');
    if (!btn) return;
    const sc = SPACECRAFT.find(x => x.id === id);
    btn.textContent = on ? `⏹ 结束 ${sc ? sc.name : ''}之旅` : `🚀 ${sc ? sc.name : ''}之旅`;
    btn.classList.toggle('active', on);
  }

  /**
   * 渲染旅程的**真实事件时间轴**，并支持点击直达那一刻。
   *
   * ⚠️ 2026-12-01 新增。
   *   用户的核心诉求是「探测器从地球出发，按真实轨迹完成整个航行过程」。
   *   有了真实事件表，这个诉求才能落地 —— 而且时间轴本身就是
   *   最直观的表达：每一条都是**真实发生过的日期 + 真实的天体**。
   *
   * 点击某条 → 探测器瞬移到那一刻，天体位置同步回到那一刻。
   */
  _buildTourEventList() {
    const box = $('#th-events');
    if (!box || !this.tour) return;
    const evs = this.tour.events || [];
    if (!evs.length) { box.innerHTML = ''; return; }

    // 计算每个事件对应的进度 t（与 _routePosition 的权重一致）
    const w = this.tour.weights;
    const cum = [];
    let acc = 0;
    for (let i = 0; i < w.length; i++) { cum.push(acc); acc += w[i]; }
    cum.push(acc);

    box.innerHTML = '';
    evs.forEach((ev, i) => {
      const row = document.createElement('button');
      row.className = 'th-event' + (this._isTourKeyEvent(ev) ? ' is-key' : '');
      row.dataset.idx = String(i);
      const y = ev.date.getUTCFullYear();
      const m = ev.date.getUTCMonth() + 1;
      const d = ev.date.getUTCDate();
      row.innerHTML =
        `<i class="th-ev-dot"></i>` +
        `<span class="th-ev-date">${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}</span>` +
        `<span class="th-ev-label">${ev.label || ''}</span>`
        + (this._isTourKeyEvent(ev) ? `<i class="th-ev-slow" title="关键节点：自动慢放">◷</i>` : '');
      row.addEventListener('click', () => this._jumpToTourEvent(i));
      box.appendChild(row);
    });
    this._tourEventRows = Array.from(box.querySelectorAll('.th-event'));
    this._tourEventCum = cum;
  }

  /**
   * 跳到第 i 个真实事件（探测器与天体位置同时回到那一刻）。
   *
   * ⚠️ 不能只改 tour.t —— 因为：
   *   ① 旅程推进分支只在 timeScale > 0 时跑，时间暂停时 t 改了也不生效；
   *   ② 即便生效，simDate 也是在那一帧里算的，探测器与天体的位置
   *      会晚一帧才对齐 —— 高速跳转时肉眼可见"闪一下"。
   *   → 这里**直接**同步三样东西：进度 t、场景日期、探测器位置。
   */
  _jumpToTourEvent(i) {
    if (!this.tour) return;
    const cum = this._tourEventCum;
    // ⚠️ cum 的长度 = 权重数 + 1 = 事件数（cum[i] 是第 i 个事件的进度）。
    //    旧写法 `i >= cum.length - 1` 把**最后一个事件**也挡掉了 ——
    //    实测：点「2020 返回地球」「2017 坠入土星」时整个函数直接 return，
    //    进度 t 停在 0，探测器还留在发射点（tourT = 0）。
    if (!cum || i < 0 || i >= cum.length) return;

    // 取该事件**刚到达**的时刻（段末）
    const t = Math.min(1, cum[i]);
    this.tour.t = t;
    // ⭐ 跳转后驻留 2.2 秒：让人有时间看清这一刻的天体、轨道与太空状态，
    //    否则刚瞬移过去进度条就继续跑，关键节点一闪而过。
    this.tour.holdUntil = performance.now() + 2200;

    // ① 场景日期 → 该事件的真实日期
    const ev = this.tour.events && this.tour.events[i];
    if (ev) this.scene.simDate = new Date(ev.date.getTime());

    // ①.5 视距按**事件天体的大小**自适应
    //
    // ⚠️ 为什么需要（2026-12-02 实测）：
    //   固定 21.6 的视距在「进入土星轨道」时，土星半径 7.6、光环外径 17，
    //   相机离探测器 21.6 单位 ≈ 1.3 倍光环半径 —— 整个画面被光环铺满，
    //   看不到土星本体，更看不到探测器在干什么。
    //   按 4.5 R 取视距：土星 34、木星 37、地球 21.6（13.5 被下限抬到 21.6）。
    const tb = ev && ev.body ? this.scene.bodies.get(ev.body) : null;
    if (tb && tb.r) {
      // 行星：6 R（土星 45.6 能装下光环；地球 18 被下限抬到 21.6）
      // 卫星：7 R 且允许比 21.6 更近（月球 5.7）—— 否则月球只有 40px，
      //       整个"月球采样"看起来像在深空里放了两颗芝麻。
      const want = tb.isMoon
        ? THREE.MathUtils.clamp(tb.r * 7, 6, 60)
        : THREE.MathUtils.clamp(tb.r * 6, 21.6, 160);
      this.tour.travel = THREE.MathUtils.clamp(want, this.tour.minDist, this.tour.maxDist);
    }
    // ⚠️ 时间倍速为 0 时，scene.update 里 `simDate += dt*timeScale` 不会动，
    //    但天体位置仍需要**立刻**按新日期摆一次，否则探测器已经站在
    //    「2000 年的木星」旁边，木星本体还停在 1997 年的位置 ——
    //    隔着 1400 多单位，画面上看起来就是两条无关的轨迹。
    this.scene.update(0);

    // ② 探测器位置 → 航线在 t 处的位置
    const r = this._routePosition(this.tour, t);
    this.tour.pos.copy(r.pos);
    if (this.scene.tourOverride) this.scene.tourOverride.position.copy(r.pos);
    const touring = this.scene.spacecrafts.find(x => x.data.id === this.tour.id);
    if (touring) touring.group.position.copy(r.pos);

    // ③ 相机跟到探测器（保持用户已调好的环视姿态）
    //
    // ⚠️ 同 _animate：userOrbit 为真时**不能**重算 dir，
    //    否则跳转事件会把用户转好的视角重置。
    const cam = this.scene.camera;
    if (!this.tour.userOrbit) {
      const prevOff = cam.position.clone().sub(this.controls.target);
      const prevLen = prevOff.length();
      if (prevLen > 1e-6) this.tour.dir.copy(prevOff).multiplyScalar(1 / prevLen);
    }
    // ③.5 若探测器被所在天体挡住，把机位转到「能看到它」的一侧
    //
    // ⚠️ 实测（2026-12-02）：旅行者2号「1989 飞掠海王星」跳转后，
    //   相机停在行星背面，探测器整个被海王星遮住 —— 画面上只有一颗蓝球，
    //   用户以为"没有探测器"。飞掠点在天体表面外，相机必须站在
    //   天体外法线那一侧才看得见。
    //
    //   只在「当前视线方向明显偏向球心背后」时才纠正（dot < 0.15），
    //   用户自己转好的视角不会被无脑覆盖。
    const nb = ev && ev.body ? this.scene.bodies.get(ev.body) : null;
    if (nb && nb.group && !this.tour.userOrbit) {
      const outward = r.pos.clone().sub(nb.group.position);
      if (outward.lengthSq() > 1e-9) {
        outward.normalize();
        if (this.tour.dir.dot(outward) < 0.15) {
          this.tour.dir.copy(outward);
          // 抬一点仰角，避免完全平视（平视时天体成一条线）
          this.tour.dir.y += 0.28;
          this.tour.dir.normalize();
        }
      }
    }

    // 只平移 target + 相机，保持相对偏移（与 _animate 一致）
    // ⚠️ 但视距变了（上面的自适应）就必须按新视距重设相机位置，
    //    否则"平移"会保留旧视距，自适应形同虚设。
    this.controls.target.copy(r.pos);
    cam.position.copy(r.pos).addScaledVector(this.tour.dir, this.tour.travel);

    // 让 HUD 立即反映
    this.tour.nodeIdx = i;
    this._showTourNode({ label: ev ? ev.label : '' });
    this._updateTourHud();
  }

  _showTourNode(node) {
    const toast = $('#tour-toast');
    if (!toast || !node) return;
    toast.textContent = node.label || '';
    toast.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => toast.classList.remove('show'), 4200);
  }

  /* ─────────── 遥望地球 ─────────── */

  /**
   * 遥望地球：**站在当前所在的空间位置**，把视线转向地球。
   *
   * ⚠️ 关键点（旧实现错在这里）：
   *    OrbitControls 的「看哪里」由 controls.target 决定，不是相机位置。
   *    旧代码把相机瞬间挪到当前位置、目标也设成当前位置，等于原地不动 ——
   *    视线方向完全没变，看起来就像"什么都没发生"。
   *
   * 正确做法：相机位置一像素都不动，只把 target 设成地球，
   * 由 _animate 的 earthGaze 每帧把 target 跟着地球走 ——
   * 于是用户会看到地球在公转、而自己的站位固定，视线持续锁定它。
   */
  lookAtEarth() {
    if (this.pilot && this.pilot.active) return;
    const earth = this.scene.bodies.get('earth');
    if (!earth) return;
    if (this.tour) this._endTour(false);
    const cam = this.scene.camera;
    const p = earth.group.position.clone();
    const dist = cam.position.distanceTo(p);

    // 已经贴着地球看（距离比地球半径还小）→ 没有"遥望"的意义
    if (dist < (earth.rVisual || earth.r) * 1.15) return;

    this._updateEarthArrow(false);
    this.followId = null;
    this.scene.focusId = null;
    this.controls.enableZoom = true;
    cam.fov = 50;
    cam.updateProjectionMatrix();
    // 不改变相机位置 —— 这正是"从蹲的地方看"的含义
    this._startFly(null, null, p);
    this.earthGaze = true;
    this._updateEarthArrow(true);
    this._updateViewHint();
  }

  _updateEarthArrow(on) {
    if (!on) {
      if (this.earthArrow) {
        this.scene.scene.remove(this.earthArrow);
        this.earthArrow = null;
      }
      if (this.earthHint) { this.earthHint.remove(); this.earthHint = null; }
      this.earthGaze = false;
      return;
    }
    if (this.earthArrow) return;
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: 0xffd43b, depthTest: false });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.9, 16), mat);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 1.0, 8), mat);
    shaft.position.y = 0.92;
    // renderOrder 不会从 Group 继承给子网格，必须逐个设置，
    // 否则箭头会被行星/标签压住看不见。
    cone.renderOrder = 999;
    shaft.renderOrder = 999;
    g.add(cone, shaft);
    g.renderOrder = 999;
    this.scene.scene.add(g);
    this.earthArrow = g;

    // 地球跑出画面时的边缘指示标（DOM 叠层，不受 3D 近/远裁剪影响）
    const hint = document.createElement('div');
    hint.id = 'earth-hint';
    hint.innerHTML = '<span class="eh-arrow">➤</span><span class="eh-txt"></span>';
    document.body.appendChild(hint);
    this.earthHint = hint;
  }

  /**
   * 每帧放置地球指示：
   *  · 地球在相机前方且在视锥内 → 三维箭头悬在地球上方，向下指；
   *  · 否则 → 屏幕边缘的黄色指向标，箭头沿「地球方向」旋转，
   *    并标出距离，告诉用户往哪边转头（或地球在背后）。
   */
  _placeEarthIndicator() {
    const earth = this.scene.bodies.get('earth');
    const cam = this.scene.camera;
    const el = this.scene.renderer.domElement;
    if (!earth || !el) return;
    const W = el.clientWidth, H = el.clientHeight;
    const p = earth.group.position;
    const toE = p.clone().sub(cam.position);
    const dist = toE.length();

    // 相机空间坐标：z>0 在前方；判断是否落在视锥内
    const v = p.clone().project(cam);
    const fovY = cam.fov * Math.PI / 180;
    const halfW = Math.tan(fovY / 2) * cam.aspect;
    // 用 NDC 判断，但补一点「地球半径在屏幕上的余量」
    const screenR = (earth.rVisual || earth.r) / Math.max(1e-6, dist) / Math.tan(fovY / 2);
    const inFront = toE.dot(cam.getWorldDirection(new THREE.Vector3())) > 0;
    const inside = inFront
      && Math.abs(v.x) < 1 - Math.min(0.2, screenR)
      && Math.abs(v.y) < 1 - Math.min(0.2, screenR);

    if (inside) {
      // 三维箭头：沿相机 up 方向抬到地球上方，始终朝下指着地球
      const up = this.scene._cameraUp();
      this.earthArrow.position.copy(p)
        .addScaledVector(up, this.scene._pixelsToWorld(88, dist));
      this.earthArrow.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0), up.clone().negate()
      );
      // 箭头是普通 Mesh（sizeAttenuation=true），必须用世界单位换算。
      const worldPerPx = this.scene._worldPerPixel(dist);
      this.earthArrow.scale.setScalar((44 * worldPerPx) / 1.9); // 1.9 = 几何总高
      this.earthArrow.visible = true;
      if (this.earthHint) this.earthHint.classList.remove('show');
      return;
    }

    // 画面外：隐藏三维箭头，改成屏幕边缘指向标
    this.earthArrow.visible = false;
    const hint = this.earthHint;
    if (!hint) return;
    hint.classList.add('show');

    // 屏幕方向：把「地球 - 相机」投到相机右/上两个轴上
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const dx = toE.dot(right);
    const dy = toE.dot(up);
    const ang = Math.atan2(dy, dx);           // 屏幕平面方向
    const cx = W / 2, cy = H / 2;
    const pad = 64;
    // 把方向射线与屏幕矩形求交，得到边缘落点
    const cosA = Math.cos(ang), sinA = Math.sin(ang);
    const kx = cosA !== 0 ? (cx - pad) / Math.abs(cosA) : Infinity;
    const ky = sinA !== 0 ? (cy - pad) / Math.abs(sinA) : Infinity;
    const k = Math.min(kx, ky);
    const x = cx + cosA * k;
    const y = cy - sinA * k;
    hint.style.left = `${x}px`;
    hint.style.top = `${y}px`;
    const arrow = hint.firstChild;
    // 箭头字形默认朝右，按屏幕角度旋转（CSS 里 y 轴向下，取负）
    arrow.style.transform = `rotate(${-ang}rad)`;
    const km = (dist / 100).toFixed(dist / 100 < 1 ? 3 : 2);
    hint.lastChild.textContent = inFront ? `地球 ${km} AU` : `地球在身后 ${km} AU`;
  }

  markPreset(id) {
    this.activePreset = id;
    $$('#view-presets button').forEach(b => {
      b.classList.toggle('on', b.dataset.view === id);
    });
  }

  /* ─────────── 信息面板 ─────────── */
  /**
   * 保证 #info-body 里是「标准信息骨架」（#info-title/#info-sub/#info-desc/#info-facts/#info-extra）。
   *
   * ⚠️ 2026-12-16 修复「空间站操控后无法切换其他天体」：
   *   空间站「舱室介绍」会把 #info-body 整块 innerHTML 换成舱室 HTML（只有 #info-title），
   *   而 _renderInfo 直接按 id 取其余节点写 textContent ⇒ 节点不存在就抛 TypeError。
   *   任何路径下骨架缺失都先在这里补回，_renderInfo 就再也不会中断 select()。
   */
  _ensureInfoSkeleton() {
    const body = $('#info-body');
    if (!body) return null;
    if (!body.querySelector('#info-sub') || !body.querySelector('#info-desc')
      || !body.querySelector('#info-facts') || !body.querySelector('#info-extra')) {
      body.innerHTML = `
        <h2 id="info-title">—</h2>
        <div id="info-sub" class="sub-en"></div>
        <p id="info-desc" class="desc"></p>
        <div id="info-facts" class="facts"></div>
        <div id="info-extra"></div>`;
    }
    return body;
  }

  _renderInfo(d, kind) {
    this._ensureInfoSkeleton();
    const facts = d.facts || [];
    const rows = [];
    if (kind === 'planet' || kind === 'dwarf') {
      rows.push(['直径', `${(d.radius * 2).toLocaleString()} km`]);
      rows.push(['距太阳', `${d.a} AU（${(d.a * AU_KM / 1e8).toFixed(2)} 亿 km）`]);
      rows.push(['公转周期', `${d.period < 1 ? (d.period * 365.25).toFixed(1) + ' 天' : d.period.toFixed(2) + ' 年'}`]);
      rows.push(['自转周期', `${Math.abs(d.rotation).toFixed(1)} 小时${d.rotation < 0 ? '（逆行）' : ''}`]);
      rows.push(['轨道倾角', `${d.i.toFixed(2)}°`]);
      rows.push(['质量', `×10²⁴ kg = ${d.mass}`]);
    } else if (kind === 'sun') {
      rows.push(['直径', `${(d.radius * 2).toLocaleString()} km`]);
      rows.push(['自转周期', `${d.rotation.toFixed(2)} 小时（赤道）`]);
      rows.push(['质量', `×10²⁴ kg = ${d.mass}`]);
      rows.push(['占系统质量', '99.86%']);
    } else if (kind === 'moon') {
      rows.push(['直径', `${(d.radius * 2).toLocaleString()} km`]);
      rows.push(['距母星', `${d.a.toLocaleString()} km`]);
      rows.push(['公转周期', `${Math.abs(d.period).toFixed(3)} 天`]);
      if (d.e != null) rows.push(['轨道偏心率', d.e.toFixed(4)]);
      if (d.i != null) rows.push(['轨道倾角', `${d.i.toFixed(3)}°`]);
    } else if (kind === 'spacecraft') {
      rows.push(['状态', d.landedAt ? '🟢 已着陆表面' : this._statusCn(d.status)]);
      rows.push(['发射日期', d.launched]);
      const site = d.launchSite ? LAUNCH_SITES[d.launchSite] : null;
      if (site) {
        rows.push(['发射场', `${site.name}（${site.country}）`]);
        rows.push(['场址坐标', `${Math.abs(site.lat).toFixed(1)}°${site.lat >= 0 ? 'N' : 'S'} ${Math.abs(site.lon).toFixed(1)}°${site.lon >= 0 ? 'E' : 'W'}`]);
      }
      if (d.au > 0) rows.push(['当前距太阳', `${d.au} AU`]);
      if (d.landedAt) {
        const hostMap = { moon: '月球', mars: '火星', venus: '金星', earth: '地球', ceres: '谷神星' };
        const hn = hostMap[d.landedAt.host] || d.landedAt.host;
        rows.push(['着陆位置', `${hn}表面 · ${d.landedAt.name || ''}`]);
      }
    }

    $('#info-title').textContent = d.name;
    $('#info-sub').textContent = d.en || '';
    $('#info-desc').textContent = d.desc || '';
    $('#info-facts').innerHTML = rows.map(([k, v]) =>
      `<div class="fact"><span class="fact-k">${k}</span><span class="fact-v">${v}</span></div>`
    ).join('');

    const extra = $('#info-extra');
    // 真实照片（NASA 官方图）。土卫二用专门的 Cassini 实拍图；
    // 没有专属图的天体，onerror 会自动隐藏这一块。
    const photoId = d.id === 'enceladus' ? 'enceladus_real' : d.id;
    const photo = `<figure class="probe-photo"><img src="textures/probes/${photoId}.jpg" alt="${d.name}" onerror="this.parentNode.style.display='none'"><figcaption>${d.name} · 图像来源 NASA/JPL</figcaption></figure>`;
    if (kind === 'spacecraft') {
      const ms = d.milestone ? `<div class="milestone">◆ ${d.milestone}</div>` : '';
      // ⚠️ 「飞行航线」和「探测器之旅」都依赖 SPACECRAFT_ROUTES / SPACECRAFT_EVENTS
      //   里的数据。ISS 这类**没有航线数据**的条目（它只是锚在地球轨道上的
      //   在轨设施，不是从地球飞出去的任务）点了会得到空轨迹 / 空旅程，
      //   所以按数据是否存在决定要不要出按钮。
      const hasRoute = !!SPACECRAFT_ROUTES[d.id];
      const hasTour = !!SPACECRAFT_EVENTS[d.id];
      const routeBtn = hasRoute
        ? `<button id="btn-show-route" class="route-btn">🛰 查看 ${d.name} 的飞行航线</button>` : '';
      const tourBtn = hasTour
        ? `<button id="btn-tour" class="route-btn tour-btn">🚀 ${d.name}之旅</button>` : '';
      const routeInfo = `<div id="route-hint" class="route-hint" hidden></div>`;
      const lk = d.link ? `<a class="src" href="${d.link}" target="_blank" rel="noopener">查看官方状态页 ↗</a>` : '';
      extra.innerHTML = photo + ms + routeBtn + tourBtn + routeInfo + lk
        + partsListHtml(d.id) + this._detailBtnHtml(d);
      extra.style.display = '';
      if (this.partLabels) this.partLabels.bindPanelEvents();
      if (hasRoute) $('#btn-show-route').addEventListener('click', () => this._toggleRoute(d.id));
      if (hasTour) {
        $('#btn-tour').addEventListener('click', () => {
          if (this.tour && this.tour.id === d.id) this._endTour(true);
          else this.startTour(d.id);
        });
        this._updateTourUI(d.id, !!(this.tour && this.tour.id === d.id));
      }
    } else if (facts.length) {
      extra.innerHTML = `<ul class="bullets">${facts.map(f => `<li>${f}</li>`).join('')}</ul>`
        + this._detailBtnHtml(d);
      extra.style.display = '';
    } else if (kind === 'moon' || kind === 'dwarf') {
      // 卫星/矮行星：有实拍图的显示照片（目前仅土卫二有），否则隐藏
      extra.innerHTML = photo + this._detailBtnHtml(d);
      extra.style.display = '';
    } else {
      const btn = this._detailBtnHtml(d);
      extra.innerHTML = btn;
      extra.style.display = btn ? '' : 'none';
    }

    // 详情页入口：绑定点击。按钮统一放在「简单介绍的最下面」，
    // 因此每个分支都要把 html 拼在末尾（上面已处理）。
    const dbtn = extra.querySelector('.detail-link-btn');
    if (dbtn) {
      dbtn.addEventListener('click', () => openDetail(dbtn.dataset.detailId));
    }
  }

  /** 右侧面板底部的「查看详细资料」按钮；没有内容则返回空串（按钮不出现）。 */
  _detailBtnHtml(d) {
    if (!d || !hasDetail(d.id)) return '';
    const kindCn = d.id === 'sun' ? '恒星'
      : (PLANETS.some(p => p.id === d.id) ? '行星'
      : (DWARF_PLANETS.some(p => p.id === d.id) ? '矮行星'
      : (MOONS.some(m => m.id === d.id) ? '卫星' : '探测器')));
    return `<button class="detail-link-btn" data-detail-id="${d.id}">`
      + `<span class="dlb-icon">📖</span>`
      + `<span class="dlb-text">查看${kindCn}详细资料</span>`
      + `<span class="dlb-arrow">→</span>`
      + `</button>`;
  }

  /* ═══════════ 空间站操控 ═══════════ */
  _initStationUI() {
    // 详情页「操控空间站」按钮回调
    window.__onStationControl = (station) => this.enterStationControl(station);

    const q = (s) => document.querySelector(s);
    const on = (s, ev, fn) => { const el = q(s); if (el) el.addEventListener(ev, fn); };
    on('#st-exit', 'click', () => this.exitStationControl());

    // 太阳翼
    const bindSlider = (id, fn) => {
      const el = q(id);
      if (!el) return;
      el.addEventListener('input', () => {
        const val = Number(el.value);
        const out = el.parentElement.querySelector('i');
        if (out) out.textContent = String(val);
        if (this.stationCtl) fn(this.stationCtl, val);
      });
    };
    bindSlider('#st-fold', (c, v) => c.setFold(v));
    bindSlider('#st-alpha', (c, v) => c.setAlpha(v));
    bindSlider('#st-beta', (c, v) => c.setBeta(v));

    // 姿态控制（按住持续转向，松开停止；用 pointerdown/up + 键盘兼容）
    document.querySelectorAll('.st-turn-btn').forEach(btn => {
      const axis = btn.dataset.turn, dir = Number(btn.dataset.dir);
      const start = (e) => {
        e.preventDefault();
        if (!this.stationCtl) return;
        document.querySelectorAll('.st-turn-btn').forEach(b => b.classList.remove('on'));
        if (axis === 'stop') { this.stationCtl.setTurn('yaw', 0); return; }
        btn.classList.add('on');
        this.stationCtl.setTurn(axis, dir);
      };
      const stop = () => {
        btn.classList.remove('on');
        if (this.stationCtl) this.stationCtl.setTurn('yaw', 0);
      };
      btn.addEventListener('pointerdown', start);
      btn.addEventListener('pointerup', stop);
      btn.addEventListener('pointerleave', stop);
      btn.addEventListener('pointercancel', stop);
    });

    on('#st-arm-reset', 'click', () => {
      if (this.stationCtl) { this.stationCtl.resetArm(this._stArmIdx || 0); this._buildStationArmUI(); }
    });
    // 一键展开 / 收拢（折叠动作在肘部 BOOM_2 关节，模型原始姿态是折起来的）
    // 天宫有两条臂（天和 CMM / 问天 EMM），「一键」按字面意思对全部臂生效；
    // 单个关节微调仍用上面的滑杆（按 tab 切臂）。
    on('#st-arm-deploy', 'click', () => {
      if (this.stationCtl) this.stationCtl.arms.forEach((a, i) => this.stationCtl.setArmFold(i, true));
      this._refreshArmState();
    });
    on('#st-arm-stow', 'click', () => {
      if (this.stationCtl) this.stationCtl.arms.forEach((a, i) => this.stationCtl.setArmFold(i, false));
      this._refreshArmState();
    });
    on('#mod-sep', 'click', () => {
      if (!this.stationCtl || this._stModuleIdx == null) return;
      this.stationCtl.toggleSep(this._stModuleIdx);
      this._refreshModuleState();
      const btn = document.querySelector('#mod-sep');
      const m = this.stationCtl.modules[this._stModuleIdx];
      if (btn && m) btn.textContent = m.sepState === 'gone' ? '对接舱段' : '分离舱段';
      // 更新模块列表的分离标记
      const listBtn = document.querySelector(`.st-module[data-m="${this._stModuleIdx}"]`);
      if (listBtn) listBtn.classList.toggle('sep', m.sepState !== 'docked');
    });
  }

  enterStationControl(stationId) {
    if (this.pilot && this.pilot.active) this.pilot.exit();
    const entry = this.scene.spacecrafts.find(s => s.data && s.data.id === stationId);
    if (!entry || !entry.hasModel || !entry.body) {
      // ⭐ 按需加载：空间站 GLB 不再启动即加载。首次进入操控时下载 + 弹进度条，
      //   完成后自动重新进入（期间面板先弹出来，让用户知道正在准备）。
      if (entry && entry.glbUrl && !entry._glbLoaded && !this._stLoading) {
        this._stLoading = true;
        const msg0 = document.querySelector('#st-msg');
        if (msg0) msg0.textContent = '空间站模型正在载入，请稍候…';
        const panel0 = document.querySelector('#station-panel');
        if (panel0) panel0.hidden = false;
        this._loadModelWithProgress(stationId, '正在加载空间站高精度模型').then(() => {
          this._stLoading = false;
          this.enterStationControl(stationId);
        });
        return;
      }
      // 兜底：模型仍在加载/失败 → 提示并等待一次
      const wait = () => {
        const e = this.scene.spacecrafts.find(s => s.data && s.data.id === stationId);
        if (e && e.hasModel && e.body) this.enterStationControl(stationId);
        else setTimeout(wait, 1000);
      };
      setTimeout(wait, 1000);
      const msg = document.querySelector('#st-msg');
      if (msg) msg.textContent = '空间站模型正在载入，请稍候…';
      const panel = document.querySelector('#station-panel');
      if (panel) panel.hidden = false;
      return;
    }
    if (this.stationCtl) this.exitStationControl();
    // ⭐⭐ 2026-12-14：必须**在移动相机之前**锁定站体缩放，并把 focusId 指向它。
    //   scene.update() 里「探测器宿主归一化」每帧按地球 rVisual 重算 group.scale，
    //   相机一贴近站体，屏幕补偿就把站体缩小 —— 越飞越小，最后几乎看不见
    //   （这正是用户反馈「操控时画面里几乎没有空间站」的真因）。
    //   与「天体与探测器」聚焦完全同一套做法：先钉住 scale，再飞。
    if (entry.group) entry._focusLockScale = entry.group.scale.x || 1;
    this.scene.focusId = stationId;
    // 保存原控制器参数，退出时还原
    this._stPrevCtl = {
      min: this.controls.minDistance, max: this.controls.maxDistance,
      zoom: this.controls.enableZoom, pan: this.controls.enablePan,
    };
    this.controls.enablePan = false;
    this.stationCtl = new StationControl(entry.body, {
      station: stationId, renderer: this.scene.renderer,
      message: (m) => { const el = document.querySelector('#st-msg'); if (el) el.textContent = m; },
      camera: this.scene.camera, controls: this.controls, group: entry.group,
      scene: this.scene, scEntry: entry,
    });
    this.stationCtl.enter();
    // 停止其它可能接管相机的模式
    if (this.tour) this._endTour(false);
    this.flyTo = null; this.followId = null; this.earthGaze = false;
    const panel = document.querySelector('#station-panel');
    if (panel) panel.hidden = false;
    const title = document.querySelector('#st-title');
    if (title) title.textContent = (stationId === 'iss' ? '国际空间站' : '中国空间站') + ' · 操控';
    this._stArmIdx = 0;
    this._buildStationArmUI();
    this._buildStationModuleUI(stationId);
    this.stationCtl.focusCamera();
    // 右侧信息面板：保证显示的是**空间站整体介绍**（舱室面板的返回基座）。
    // 用户可能是从详情页直接点「操控空间站」进来的，此时面板可能闭着
    // 或还停在别的天体上。
    this._stStationId = stationId;
    this._ensureStationInfoPanel(stationId);
  }

  /** 进入操控时确保右侧面板展示空间站整体介绍（保存快照供舱室返回恢复） */
  _ensureStationInfoPanel(stationId) {
    const panel = $('#info-panel');
    const body = $('#info-body');
    if (!panel || !body) return;
    const d = SPACECRAFT.find(x => x.id === stationId);
    if (!d) return;
    if (!this.selected || this.selected.id !== stationId) {
      // 只重渲染右侧信息，不去动相机（相机由 stationCtl 接管）
      this._renderInfo(d, 'spacecraft');
    }
    panel.classList.add('open');
    this._stInfoSaved = { html: body.innerHTML, open: true };
    this._stModuleOpen = false;
    this._stModuleIdx = null;
    // 这个快照是「整体介绍」的：重绑详情按钮
    body.querySelectorAll('.detail-link-btn').forEach((dbtn) => {
      dbtn.addEventListener('click', () => openDetail(dbtn.dataset.detailId));
    });
  }

  exitStationControl() {
    if (!this.stationCtl) return;
    this.stationCtl.exit();
    this.stationCtl = null;
    // 解除缩放锁定与聚焦，把相机控制权与屏幕补偿交还给主场景
    this.scene.focusId = null;
    if (this._stPrevCtl) {
      this.controls.minDistance = this._stPrevCtl.min;
      this.controls.maxDistance = this._stPrevCtl.max;
      this.controls.enableZoom = this._stPrevCtl.zoom;
      this.controls.enablePan = this._stPrevCtl.pan;
      this._stPrevCtl = null;
    }
    const panel = document.querySelector('#station-panel');
    if (panel) panel.hidden = true;
    // 若舱室介绍还占着右侧面板（或面板残留舱室 HTML）→ 恢复空间站整体介绍快照。
    // ⚠️ 不能只看 `_stModuleOpen`：旧 bug 里 select() 会先把该标志清掉，
    //   导致退出后舱室 HTML 永久留在面板里，之后选择任何天体都抛异常。
    if (this._stModuleOpen || document.querySelector('#mod-back')) {
      const hadSnapshot = !!this._stInfoSaved;
      this._closeModuleInfo();
      if (!hadSnapshot) {
        // 快照已丢：按空间站数据重渲整体介绍，别留一块空白骨架
        const sd = this._stStationId && SPACECRAFT.find(x => x.id === this._stStationId);
        if (sd && (!this.selected || this.selected.id === this._stStationId)) {
          this._renderInfo(sd, 'spacecraft');
        }
      }
    }
    this._stInfoSaved = null;
    this._stStationId = null;
    document.querySelectorAll('.st-turn-btn').forEach(b => b.classList.remove('on'));
  }

  _buildStationArmUI() {
    const c = this.stationCtl;
    const tabsEl = document.querySelector('#st-arm-tabs');
    const slidersEl = document.querySelector('#st-arm-sliders');
    if (!c || !tabsEl || !slidersEl) return;
    tabsEl.innerHTML = c.arms.map((a, i) =>
      `<button class="st-arm-tab ${i === this._stArmIdx ? 'on' : ''}" data-arm="${i}">${a.label}</button>`).join('');
    tabsEl.querySelectorAll('.st-arm-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        this._stArmIdx = Number(btn.dataset.arm);
        this._buildStationArmUI();
      });
    });
    const arm = c.arms[this._stArmIdx];
    if (!arm) { slidersEl.innerHTML = '<div class="pp-tip">未找到机械臂关节</div>'; return; }
    slidersEl.innerHTML = arm.joints.map((j, i) =>
      `<label class="pp-slider pp-wide">${j.label} <input type="range" data-j="${i}" min="${j.min}" max="${j.max}" step="1" value="${j.value}"><i>${j.value}°</i></label>`
    ).join('');
    slidersEl.querySelectorAll('input[data-j]').forEach(el => {
      el.addEventListener('input', () => {
        const idx = Number(el.dataset.j);
        const val = Number(el.value);
        c.setArmJoint(this._stArmIdx, idx, val);
        const out = el.parentElement.querySelector('i');
        if (out) out.textContent = val + '°';
        // 手动拖肘部滑杆即视为放弃「一键展开」的插值
        if (arm.fold && arm.joints[idx] && arm.joints[idx].node.name === arm.fold.n) {
          arm.foldState = 'manual';
          arm.foldTarget = val;
        }
        this._refreshArmState();
      });
    });
    this._refreshArmState();
  }

  /** 机械臂展开状态文案 + 滑杆读数同步（折叠动画每帧改 j.value，DOM 要跟上） */
  _refreshArmState() {
    const c = this.stationCtl;
    const el = document.querySelector('#st-arm-state');
    const arm = c && c.arms[this._stArmIdx];
    if (!el || !arm) return;
    const map = { stowed: '折叠', deploying: '展开中…', deployed: '已展开', stowing: '收拢中…', blocked: '受阻（防碰撞）', manual: '手动' };
    el.textContent = '状态：' + (arm.fold ? (map[arm.foldState] || arm.foldState) : '—');
    if (!arm.fold) return;
    const box = document.querySelector('#st-arm-sliders');
    if (!box) return;
    arm.joints.forEach((j, i) => {
      const input = box.querySelector(`input[data-j="${i}"]`);
      if (!input) return;
      const v = Math.round(j.value);
      if (Number(input.value) !== v) {
        input.value = String(v);
        const out = input.parentElement.querySelector('i');
        if (out) out.textContent = v + '°';
      }
    });
  }

  _buildStationModuleUI(stationId) {
    const c = this.stationCtl;
    const host = document.querySelector('#st-modules');
    if (!c || !host) return;
    host.innerHTML = c.modules.map((m, i) =>
      `<button class="st-module" data-m="${i}"><b>${m.meta.name}</b>${m.meta.en}</button>`).join('');
    host.querySelectorAll('.st-module').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.m);
        this._showModuleModal(idx);
      });
    });
  }

  /**
   * 舱室介绍改到**右侧信息面板**（替换空间站整体介绍）—— 2026-12-15 用户要求。
   * 原来用的是居中弹窗 `#module-modal`（遮住画面）；现在直接复用
   * `#info-panel`：先保存整体介绍（innerHTML 快照），再换成舱室内容，
   * 「返回」时恢复快照。
   */
  _showModuleModal(idx) {
    const c = this.stationCtl;
    if (!c || !c.modules[idx]) return;
    const m = c.modules[idx];
    this._stModuleIdx = idx;
    this._stModuleOpen = true;
    if (this.partLabels) this.partLabels.disable();
    const panel = $('#info-panel');
    const body = $('#info-body');
    if (!panel || !body) return;
    // 首次进入某个舱室：保存空间站整体介绍的快照
    if (!this._stInfoSaved) {
      // 若面板此刻不是整体介绍（骨架缺失），先按空间站数据重渲一遍，
      // 保证快照是「整体介绍」而不是上一份舱室 HTML。
      if (!body.querySelector('#info-desc')) {
        const sid = this._stStationId || (c.station);
        const sd = sid && SPACECRAFT.find(x => x.id === sid);
        if (sd) this._renderInfo(sd, 'spacecraft');
      }
      this._stInfoSaved = { html: body.innerHTML, open: panel.classList.contains('open') };
    }
    const label = { docked: '已对接', leaving: '分离中…', gone: '已分离', returning: '对接中…' }[m.sepState];
    body.innerHTML = `
      <button class="mod-back" id="mod-back">← 返回空间站介绍</button>
      <div class="module-en">${m.meta.en}</div>
      <h2 id="info-title">${m.meta.name}</h2>
      <div class="module-agency">${m.meta.agency}</div>
      <div class="module-block"><h4>舱段功能</h4><p>${m.meta.role}</p></div>
      <div class="module-block"><h4>科学实验</h4><p>${m.meta.experiments}</p></div>
      <div class="module-block"><h4>重大事件</h4><p>${m.meta.events}</p></div>
      <div class="module-actions">
        <button id="mod-sep" class="pp-btn">${m.sepState === 'gone' ? '对接舱段' : '分离舱段'}</button>
        <span class="module-state" id="mod-state">状态：${label}</span>
      </div>`;
    panel.classList.add('open');
    // 绑定（innerHTML 重建后旧监听丢了）
    const back = $('#mod-back');
    if (back) back.addEventListener('click', () => this._closeModuleInfo());
    const sep = $('#mod-sep');
    if (sep) sep.addEventListener('click', () => {
      const cc = this.stationCtl;
      if (!cc || this._stModuleIdx == null) return;
      cc.toggleSep(this._stModuleIdx);
      const mm = cc.modules[this._stModuleIdx];
      sep.textContent = mm.sepState === 'gone' ? '对接舱段' : '分离舱段';
      const listBtn = document.querySelector(`.st-module[data-m="${this._stModuleIdx}"]`);
      if (listBtn) listBtn.classList.toggle('sep', mm.sepState !== 'docked');
      this._refreshModuleState();
    });
  }

  /** 舱室介绍 → 返回空间站整体介绍（右侧面板恢复快照） */
  _closeModuleInfo() {
    this._stModuleOpen = false;
    this._stModuleIdx = null;
    const panel = $('#info-panel');
    const body = $('#info-body');
    if (!panel || !body) return;
    if (!this._stInfoSaved) {
      // 快照丢失（被 select 提前清掉等）时也必须把骨架还回来，
      // 绝不能让舱室 HTML 永久占着右侧面板 —— 否则之后 _renderInfo 全部抛异常。
      this._ensureInfoSkeleton();
      return;
    }
    body.innerHTML = this._stInfoSaved.html;
    if (!this._stInfoSaved.open) panel.classList.remove('open');
    // 恢复后重新绑定「查看详细资料」按钮（快照里的监听丢了）
    body.querySelectorAll('.detail-link-btn').forEach((dbtn) => {
      dbtn.addEventListener('click', () => openDetail(dbtn.dataset.detailId));
    });
    this._stInfoSaved = null;
  }

  _refreshModuleState() {
    const c = this.stationCtl;
    if (!c || this._stModuleIdx == null) return;
    const m = c.modules[this._stModuleIdx];
    if (!m) return;
    const label = { docked: '已对接', leaving: '分离中…', gone: '已分离', returning: '对接中…' }[m.sepState];
    const el = document.querySelector('.module-state');
    if (el) el.textContent = '状态：' + label;
  }

  _statusCn(s) {
    return {
      active: '🟢 在轨运行中',
      interstellar: '🟣 已进入星际空间',
      kuiper: '🔵 柯伊伯带',
      distant: '⚪ 远日空间',
      enroute: '🟡 飞行途中',
      complete: '⚫ 任务结束',
    }[s] || s;
  }

  /* ─────────── 全部天体选择器 ─────────── */
  _openBodyPicker() {
    const box = $('#body-picker');
    box.hidden = false;
    document.body.classList.add('picker-open');
    this._renderBodyPicker('');
    // 打开时聚焦搜索框，方便直接输入
    setTimeout(() => $('#picker-search').focus(), 0);
  }

  _closeBodyPicker() {
    $('#body-picker').hidden = true;
    document.body.classList.remove('picker-open');
    $('#picker-search').value = '';
  }

  /** 按分组渲染全部天体；q 为搜索关键词（名称/英文名/编号） */
  _renderBodyPicker(q = '') {
    const host = $('#picker-body');
    host.innerHTML = '';
    const needle = q.trim().toLowerCase();
    const groups = [
      { title: '恒星',      icon: '☀', items: [{ ...SUN, kind: 'sun', group: '恒星' }] },
      { title: '行星',      icon: '●', items: PLANETS.map(p => ({ ...p, kind: 'planet', group: '行星' })) },
      { title: '矮行星',    icon: '◐', items: DWARF_PLANETS.map(d => ({ ...d, kind: 'dwarf', group: '矮行星' })) },
      { title: '卫星',      icon: '○', items: MOONS.map(m => ({ ...m, kind: 'moon', group: '卫星' })) },
      { title: '人造探测器', icon: '◆', items: SPACECRAFT.filter(s => !isStationVehicle(s.id)).map(s => ({ ...s, kind: 'spacecraft', group: '探测器' })) },
      { title: '空间站与飞行器', icon: '🛰', items: SPACECRAFT.filter(s => isStationVehicle(s.id)).map(s => ({ ...s, kind: 'spacecraft', group: '空间站' })) },
    ];

    let shown = 0;
    for (const g of groups) {
      const matched = g.items.filter(d => {
        if (!needle) return true;
        return [d.name, d.en, d.id].some(x => (x || '').toLowerCase().includes(needle))
          || g.title.toLowerCase().includes(needle);
      });
      if (!matched.length) continue;
      shown += matched.length;

      const sec = document.createElement('section');
      sec.className = 'picker-group';
      const head = document.createElement('h3');
      head.innerHTML = `<span class="pg-icon">${g.icon}</span>${g.title}<span class="pg-num">${matched.length}</span>`;
      sec.appendChild(head);

      const grid = document.createElement('div');
      grid.className = 'picker-grid';
      for (const d of matched) {
        const card = document.createElement('button');
        card.className = 'picker-item' + (this.selected?.id === d.id ? ' active' : '');
        card.dataset.id = d.id;
        const sub = d.en || (d.parent ? `环绕 ${d.parent}` : '');
        card.innerHTML = `
          <span class="pi-dot" style="background:${d.color || '#8ab4f8'};color:${d.color || '#8ab4f8'}"></span>
          <span class="pi-text"><b>${d.name}</b><small>${sub}</small></span>`;
        card.addEventListener('click', () => {
          this.select(d.id, d.kind);
          this._closeBodyPicker();
        });
        grid.appendChild(card);
      }
      sec.appendChild(grid);
      host.appendChild(sec);
    }
    $('#picker-count').textContent = needle ? `匹配 ${shown} 项` : `共 ${shown} 项`;
  }

  _filterBodyPicker(q) { this._renderBodyPicker(q); }

  /**
   * 真实直径对比条 —— 见 `_initUI` 里的说明。
   *
   * 映射规则：条长 ∝ log(真实半径) 归一化到 [MIN%, 100%]
   *   · 为什么用对数：真实半径从谷神星 470km 到太阳 695700km 跨 1480 倍，
   *     线性映射会把所有类地行星压成 0；
   *   · 为什么留 8% 下限：最小的那几颗也要看得见一条。
   * 实际结果：太阳 100% / 木星 69% / 土星 64% / 天王星 41% /
   *          地球 36% / 金星 34% / 火星 31% / 水星 8%。
   */
  _initScaleCompare() {
    const host = $('#sc-bars');
    if (!host) return;

    // 只列恒星 + 行星 + 矮行星（月球和探测器的直径尺度差太远，列进来没有信息量）
    const items = [SUN, ...PLANETS, ...DWARF_PLANETS];

    const radii = items.map(d => d.radius).filter(r => r > 0);
    const rMin = Math.min(...radii);
    const rMax = Math.max(...radii);
    const lnMin = Math.log(rMin);
    const lnSpan = Math.log(rMax) - lnMin;
    const MIN_PCT = 8;

    this._scaleCompareRows = items.map(d => {
      const row = document.createElement('div');
      row.className = 'sc-row';
      row.dataset.id = d.id;
      const pct = MIN_PCT + (100 - MIN_PCT) *
        ((Math.log(d.radius) - lnMin) / lnSpan);
      const dia = d.radius * 2;
      row.innerHTML = `
        <span class="sc-line1">
          <span class="sc-name" title="${d.name}">${d.name}</span>
          <span class="sc-val">${fmtDia(dia)}</span>
        </span>
        <span class="sc-track">
          <span class="sc-bar real" style="width:${pct.toFixed(1)}%;background:linear-gradient(90deg,${d.color || '#ffb45c'}dd,${d.color || '#ffb45c'}88)"></span>
          <span class="sc-bar screen" style="width:0%;display:none"></span>
        </span>`;
      row.addEventListener('click', () => {
        const kind = d.id === 'sun' ? 'sun'
          : (PLANETS.some(p => p.id === d.id) ? 'planet' : 'dwarf');
        this.select(d.id, kind);
      });
      host.appendChild(row);
      return {
        id: d.id,
        row,
        real: row.querySelector('.sc-bar.real'),
        screen: row.querySelector('.sc-bar.screen'),
      };
    });
  }

  /**
   * 刷新对比条：
   *   · 真实比例模式 → 只显示橙条（真实直径），隐藏"屏幕实际大小"细条；
   *   · 观测模式   → 额外画一条蓝细条 = 该天体在屏幕上实际占多少像素
   *                  （按当前相机距离实算，随视角变化实时更新）。
   */
  _updateScaleCompare() {
    if (!this._scaleCompareRows || !this._scaleCompareRows.length) return;
    const sc = this.scene;
    const isTrue = sc.mode === 'true';
    const tag = $('#sc-mode-tag');
    if (tag) tag.textContent = isTrue ? '真实直径 · 对数压缩' : '真实直径 + 屏幕实际大小';

    const cam = sc.camera;
    const H = sc.renderer.domElement.clientHeight || 900;
    const tan = Math.tan((cam.fov * Math.PI) / 360);
    const maxScreenPx = 26;   // 屏幕条的最大宽度对应多少像素

    for (const r of this._scaleCompareRows) {
      const b = sc.bodies.get(r.id);
      if (!b) continue;
      if (isTrue) {
        // ⚠️ 真实比例模式下**直接隐藏**蓝条（display:none），而不是把 width 设成 0%。
        //   原因：`.sc-bar` 带 `transition: width .28s`，宽度变化靠过渡动画完成。
        //   无头 SwiftShader 只有 ~1fps，过渡永远跑不完 ⇒ 读到的 offsetWidth
        //   一直是旧值（实测 width:0% 仍显示 221px = 轨道全宽），
        //   看起来像"蓝条没藏住"。display 切换是瞬时的，无此问题。
        r.screen.style.display = 'none';
      } else {
        r.screen.style.display = 'block';
        const d = cam.position.distanceTo(b.group.position);
        const px = (b.rVisual || b.r || 0) * 2 / ((2 * d * tan) / H);
        r.screen.style.width = `${Math.min(100, (px / maxScreenPx) * 100).toFixed(1)}%`;
      }
      // 聚焦中的天体高亮
      const isFocus = sc.focusId === r.id;
      if (isFocus !== r.row.classList.contains('on')) {
        r.row.classList.toggle('on', isFocus);
      }
    }
  }

  /* ─────────── UI ─────────── */
  /* ═══════════ 左侧目录（一级 / 二级面板，2026-12-15 重构） ═══════════ */

  /**
   * 6 个一级目录各自对应一段**二级面板 HTML 模板** + 初始化钩子。
   * 模板里的 id 都在这里定义，二级面板打开时注入 DOM，然后调用
   * 对应的 init 把事件挂上。
   *
   * ⚠️⚠️ 不能在每次打开时都用 innerHTML 重建 + 重新初始化：
   *   · 天体列表是 60+ 节点，每次重建都卡（且 SwiftShader 下更慢）；
   *   · 更致命的是**状态丢失**：时间速度按钮的 .on、显示选项的复选框、
   *     测量下拉框当前选值都会被重置（实测：选了「1天/秒」→ 关闭面板
   *     再打开 → 又变回「实时」）。
   * 正确做法：二级面板**常驻 DOM**（一开始就建好 6 个 <section>），
   *   打开 = 只切 hidden / class，初始化只在首建时跑一次。
   */
  _navDefs() {
    const vessel = ['太阳', '水星', '金星', '地球', '火星', '木星', '土星', '天王星', '海王星'];
    return [
      { key: 'body', icon: '🌍', label: '天体', sub: '天体与探测器' },
      { key: 'probe', icon: '🛰', label: '探测器', sub: '人造探测器' },
      // ⭐ 2026-12-26 用户要求：中国空间站、国际空间站不再与探测器混在一起，
      //   和神龙飞行器一起放进这个独立的一级目录（排在「天体」「探测器」之后）。
      { key: 'station', icon: '🏗', label: '空间站与飞行器操作', sub: '空间站与飞行器' },
      { key: 'scale', icon: '📐', label: '尺度模式', sub: '尺度模式' },
      { key: 'measure', icon: '📏', label: '距离测量', sub: '距离测量' },
      { key: 'display', icon: '👁', label: '显示选项', sub: '显示选项' },
      { key: 'speed', icon: '⏱', label: '时间速度', sub: '时间速度' },
    ];
  }

  _initNav() {
    const root = $('#nav-root');
    if (!root) return;
    root.innerHTML = this._navDefs().map(d =>
      `<button class="nav-item" data-nav="${d.key}"><span class="ni-ico">${d.icon}</span><span class="ni-label">${d.label}</span><span class="ni-arrow">›</span></button>`
    ).join('');
    root.querySelectorAll('.nav-item').forEach(btn => {
      btn.addEventListener('click', () => this._openNav(btn.dataset.nav));
    });
    // 先建好 6 个二级面板（常驻、隐藏），只初始化一次
    this._buildNavPanels();
    this._navActive = null;
    // 点击面板外部 / Esc 关闭二级面板
    document.addEventListener('mousedown', (e) => {
      if (!this._navActive) return;
      const sub = $('#nav-sub');
      if (sub && sub.contains(e.target)) return;
      if (e.target.closest && e.target.closest('.nav-item')) return;
      this._closeNav();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this._navActive) { this._closeNav(); return; }
      // 方向键翻页
      if (!this._navActive) return;
      const idx = this._navDefs().findIndex(d => d.key === this._navActive);
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const list = this._navDefs();
        const n = (idx + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length;
        this._openNav(list[n].key);
      }
    });
    // 默认展开第一个目录
    this._openNav('body', { silent: true });
  }

  _closeNav() {
    this._navActive = null;
    const sub = $('#nav-sub');
    if (sub) sub.hidden = true;
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('on'));
  }

  _openNav(key, opts = {}) {
    const def = this._navDefs().find(d => d.key === key);
    const sub = $('#nav-sub');
    if (!def || !sub) return;
    // 再点一次同一个 → 收起
    if (this._navActive === key && !opts.force) { this._closeNav(); return; }
    this._navActive = key;
    document.querySelectorAll('.nav-item').forEach(b =>
      b.classList.toggle('on', b.dataset.nav === key));
    sub.hidden = false;
    // 只切 section 显隐（面板在 _buildNavPanels 里已建好）
    sub.querySelectorAll('.nav-sec').forEach(sec => {
      sec.hidden = sec.dataset.nav !== key;
    });
    if (key === 'station' && this._syncStationVehPanel) this._syncStationVehPanel();
  }

  /** 一次性建好 6 个二级面板并初始化（只在启动时跑一次） */
  _buildNavPanels() {
    const sub = $('#nav-sub');
    if (!sub) return;
    const tmpl = {
      body: `
        <h3>天体与探测器</h3>
        <div id="body-list" class="sub-list"></div>`,
      probe: `
        <h3>人造探测器</h3>
        <div id="body-list-probe" class="sub-list"></div>`,
      station: `
        <h3>空间站与飞行器操作</h3>
        <p class="hint">两座在轨空间站与神龙X空天飞行器。点击条目查看 / 聚焦，点右侧小按钮可直接进入操控或驾驶。</p>
        <div id="station-veh-list" class="sub-list sv-list"></div>`,
      scale: `
        <h3>尺度模式</h3>
        <div id="scale-mode" class="seg-group">
          <button class="seg on" data-mode="observed" data-hint="视觉友好模式：保留大小与距离的相对关系，同时压缩极端数值，让所有天体与探测器都能看见。下方对比条里，橙色是真实直径、蓝色细条是它在屏幕上实际占的大小。">可观测</button>
          <button class="seg" data-mode="true" data-hint="严格真实比例：天体尺寸与轨道距离完全按实际数值绘制。远看时所有天体都只有亚像素（太阳 0.3px、地球 0.003px）——这正是真实太阳系的样貌。体积差异请看下方对比条。">真实比例</button>
        </div>
        <p id="scale-hint" class="hint">视觉友好模式：保留大小与距离的相对关系，同时压缩极端数值，让所有天体与探测器都能看见。</p>
        <div id="scale-compare" class="scale-compare">
          <div class="sc-head">
            <span class="sc-title">真实直径对比</span>
            <span class="sc-sub" id="sc-mode-tag">按真实半径（对数压缩）</span>
          </div>
          <div id="sc-bars"></div>
        </div>`,
      measure: `
        <h3>距离测量</h3>
        <div class="measure-row"><label for="measure-a">起点</label><select id="measure-a"></select></div>
        <div class="measure-row"><label for="measure-b">终点</label><select id="measure-b"></select></div>
        <button id="measure-go" class="measure-btn">测量直线距离</button>
        <div id="measure-result" class="measure-result" hidden></div>
        <p class="hint">取两个天体/探测器的<b>当前真实位置</b>（非视觉放大后的位置），按 km 与 AU 双单位给出直线距离。</p>`,
      display: `
        <h3>显示选项</h3>
        <label class="chk"><input type="checkbox" id="t-orbits" checked><span>行星轨道</span></label>
        <label class="chk"><input type="checkbox" id="t-moons" checked><span>卫星</span></label>
        <label class="chk"><input type="checkbox" id="t-spacecraft" checked><span>人造探测器</span></label>
        <label class="chk"><input type="checkbox" id="t-labels" checked><span>名称标签</span></label>
        <div class="slider-row">
          <span class="slider-label">天体放大</span>
          <input type="range" id="t-gain" min="1" max="6" step="0.1" value="1">
          <span class="slider-val" id="gain-val">1.0×</span>
        </div>
        <p class="hint">放大天体不改变它们之间的相对大小关系，只是让行星本体在远景中也看得清。</p>
        <div class="slider-row">
          <span class="slider-label">气流速度</span>
          <input type="range" id="t-jflow" min="0" max="2" step="0.05" value="0.6">
          <span class="slider-val" id="jflow-val">0.60 h/s</span>
        </div>
        <div class="slider-row">
          <span class="slider-label">云带差速</span>
          <input type="range" id="t-jdiff" min="0" max="3" step="0.05" value="0.9">
          <span class="slider-val" id="jdiff-val">0.90 °/s</span>
        </div>
        <div class="slider-row">
          <span class="slider-label">大红斑涡旋</span>
          <input type="range" id="t-jgrs" min="0" max="40" step="1" value="10">
          <span class="slider-val" id="jgrs-val">10×</span>
        </div>
        <p class="hint">木星云带的真实相对漂移折算到屏幕上只有 0.25 像素/秒（几乎不动），大红斑自转周期 6 天。这里三个档位分别控制时间流速、云带差速与涡旋转速，让"气态流动"在几秒内可辨；全部调回 0 即为纯物理速度。</p>`,
      speed: `
        <h3>时间速度</h3>
        <div id="speed-seg" class="seg-group"></div>
        <div class="speed-custom">
          <label for="speed-min">现实 1 秒 = 程序</label>
          <input type="number" id="speed-min" min="0" step="any" placeholder="分钟数">
          <span>分钟</span>
        </div>
        <p class="speed-readout" id="speed-readout"></p>
        <p class="hint">输入 1 表示现实 1 秒走过程序内 1 分钟，输入 60 就是 60 分钟。行星位置由开普勒轨道根数实时计算。</p>`,
    };
    sub.innerHTML = this._navDefs().map(d =>
      `<section class="nav-sec" data-nav="${d.key}" hidden>${tmpl[d.key] || ''}</section>`).join('');
    // 初始化一次（此时所有 section 都在 DOM 里，哪怕 hidden，
    // 初始化函数里的 querySelector 依然能命中）
    this._initBodyList('body');
    this._initBodyList('probe');
    this._initStationVehPanel();
    this._initScalePanel();
    this._initMeasurePanel();
    this._initDisplayPanel();
    this._initSpeedPanel();
  }

  /** 天体列表（body = 全部 / probe = 只有人造探测器） */
  _initBodyList(key) {
    const list = key === 'probe' ? $('#body-list-probe') : $('#body-list');
    if (!list) return;
    // 两座空间站已移到独立一级目录「空间站与飞行器操作」，不再混在探测器列表里
    const probes = SPACECRAFT.filter(s => !isStationVehicle(s.id));
    const mk = (d, kind, group) => {
      const el = document.createElement('div');
      el.className = 'item-row';
      el.dataset.id = d.id;
      el.innerHTML = `
        <span class="dot" style="background:${d.color || '#888'};color:${d.color || '#888'}"></span>
        <span class="nm">${d.name}</span>
        <span class="sub">${group}</span>`;
      el.addEventListener('click', () => this.select(d.id, kind));
      list.appendChild(el);
      return el;
    };
    if (key === 'probe') {
      probes.forEach(s => mk(s, 'spacecraft', '探测器'));
      return;
    }
    const group = (title) => {
      const el = document.createElement('div');
      el.className = 'group-title';
      el.textContent = title;
      list.appendChild(el);
    };
    mk(SUN, 'sun', '恒星');
    PLANETS.forEach(p => mk(p, 'planet', '行星'));
    group('矮行星');
    DWARF_PLANETS.forEach(d => mk(d, 'dwarf', '矮行星'));
    group('卫星');
    MOONS.forEach(m => mk(m, 'moon', '卫星'));
    group('人造探测器');
    probes.forEach(s => mk(s, 'spacecraft', '探测器'));
  }

  /**
   * 二级面板「空间站与飞行器操作」：中国空间站 / 国际空间站 / 神龙飞行器。
   *   · 点条目 → 选中并聚焦（两座空间站）或进入/退出神龙X 驾驶模式
   *   · 条目右侧小按钮 → 直接进入空间站操控 / 驾驶
   */
  _initStationVehPanel() {
    const list = $('#station-veh-list');
    if (!list) return;
    const defs = [
      { id: 'tiangong', ico: '🛰', name: '中国空间站', en: 'Tiangong Space Station',
        sub: '天和核心舱 · 问天 / 梦天实验舱 · 天舟 / 神舟', action: '操控', act: 'ctl' },
      { id: 'iss', ico: '🛰', name: '国际空间站', en: 'International Space Station',
        sub: '多国合作 · 长期有人驻留的轨道实验室', action: '操控', act: 'ctl' },
      { id: 'shenlong', ico: '🚀', name: '神龙飞行器', en: 'Shenlong-X Spaceplane',
        sub: '神龙X · 空天飞行器驾驶（发射入轨 / 姿控 / 太阳系航行）', action: '驾驶', act: 'pilot' },
    ];
    list.innerHTML = '';
    for (const d of defs) {
      const el = document.createElement('div');
      el.className = 'sv-item' + (d.id === 'shenlong' ? ' sv-shenlong' : '');
      el.dataset.sv = d.id;
      el.innerHTML = `
        <span class="sv-ico">${d.ico}</span>
        <span class="sv-txt"><b>${d.name}</b><small>${d.sub}</small></span>
        <button class="sv-go" data-act="${d.act}" title="${d.action}${d.name}">${d.action} ›</button>`;
      el.addEventListener('click', (e) => {
        if (e.target.closest('.sv-go')) return; // 按钮单独处理
        if (d.id === 'shenlong') { this._togglePilotFromNav(); return; }
        this.select(d.id, 'spacecraft');
      });
      const btn = el.querySelector('.sv-go');
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (d.act === 'pilot') { this._togglePilotFromNav(); return; }
        this.select(d.id, 'spacecraft');
        this.enterStationControl(d.id);
      });
      list.appendChild(el);
    }
    this._syncStationVehPanel();
  }

  /** 导航里点「神龙飞行器」：未驾驶则进入驾驶，已在驾驶则退出 */
  _togglePilotFromNav() {
    if (!this.pilot) return;
    if (this.pilot.active) this.pilot.exit();
    else { this._closeNav(); this.pilot.enter(); }
  }

  /** 同步条目高亮（当前选中的空间站 / 是否在驾驶） */
  _syncStationVehPanel() {
    const list = $('#station-veh-list');
    if (!list) return;
    list.querySelectorAll('.sv-item').forEach(el => {
      const id = el.dataset.sv;
      if (id === 'shenlong') {
        el.classList.toggle('active', !!(this.pilot && this.pilot.active));
      } else {
        el.classList.toggle('active', !!(this.selected && this.selected.id === id));
      }
    });
  }

  _initScalePanel() {
    $$('#scale-mode .seg').forEach(btn => {
      btn.addEventListener('click', () => {
        $$('#scale-mode .seg').forEach(b => b.classList.remove('on'));
        btn.classList.add('on');
        this.scene.setMode(btn.dataset.mode);
        $('#scale-hint').textContent = btn.dataset.hint;
        this._updateScaleCompare();
      });
    });
    this._initScaleCompare();
    this._updateScaleCompare();
  }

  /** 二级面板「距离测量」：直接复用完整的 _initMeasure()（含分组选项与默认值） */
  _initMeasurePanel() {
    this._initMeasure();
  }

  _initDisplayPanel() {
    const toggle = (id, key, init) => {
      const el = $(id);
      if (!el) return;
      el.checked = init;
      el.addEventListener('change', () => this.scene[key](el.checked));
    };
    toggle('#t-orbits', 'setOrbits', true);
    toggle('#t-moons', 'setMoons', true);
    toggle('#t-spacecraft', 'setSpacecraft', true);
    toggle('#t-labels', 'setLabels', true);
    const gain = $('#t-gain'), gainVal = $('#gain-val');
    if (gain) {
      gain.addEventListener('input', () => {
        const v = parseFloat(gain.value);
        this.scene.setBodyGain(v);
        gainVal.textContent = v.toFixed(1) + '×';
      });
      gain.value = String(this.scene.bodyGain || 1);
      gainVal.textContent = (this.scene.bodyGain || 1).toFixed(1) + '×';
    }
    const jflow = $('#t-jflow'), jflowVal = $('#jflow-val');
    const jdiff = $('#t-jdiff'), jdiffVal = $('#jdiff-val');
    const jgrs = $('#t-jgrs'), jgrsVal = $('#jgrs-val');
    const applyJFlow = () => { const v = parseFloat(jflow.value); this.scene.jupiterHoursPerSec = v; jflowVal.textContent = v.toFixed(2) + ' h/s'; };
    const applyJDiff = () => { const v = parseFloat(jdiff.value); this.scene.jupiterDiffSpeed = v; jdiffVal.textContent = v.toFixed(2) + ' °/s'; };
    const applyJGrs = () => { const v = parseFloat(jgrs.value); this.scene.jupiterGrsGain = v; jgrsVal.textContent = v.toFixed(0) + '×'; };
    if (jflow) jflow.addEventListener('input', applyJFlow);
    if (jdiff) jdiff.addEventListener('input', applyJDiff);
    if (jgrs) jgrs.addEventListener('input', applyJGrs);
    if (jflow) applyJFlow();
    if (jdiff) applyJDiff();
    if (jgrs) applyJGrs();
  }

  _initSpeedPanel() {
    const spWrap = $('#speed-seg');
    const speedMinInput = $('#speed-min');
    const speedReadout = $('#speed-readout');
    if (!spWrap) return;
    const speeds = [
      { label: '实时', v: 1 },
      { label: '1天/秒', v: 86400 },
      { label: '1月/秒', v: 2629800 },
      { label: '1年/秒', v: 31557600 },
    ];
    const fmtSpeed = (scale) => {
      if (scale === 0) return '现实 1 秒 = 程序 0（时间暂停）';
      const r = (x) => +x.toFixed(2);
      if (scale < 60) return `现实 1 秒 = 程序 ${r(scale)} 秒`;
      if (scale < 3600) return `现实 1 秒 = 程序 ${r(scale / 60)} 分钟`;
      if (scale < 86400) return `现实 1 秒 = 程序 ${r(scale / 3600)} 小时`;
      if (scale < 2629800) return `现实 1 秒 = 程序 ${r(scale / 86400)} 天`;
      if (scale < 31557600) return `现实 1 秒 = 程序 ${r(scale / 2629800)} 个月`;
      return `现实 1 秒 = 程序 ${r(scale / 31557600)} 年`;
    };
    const cur = this.scene.timeScale || 1;
    speeds.forEach((s) => {
      const b = document.createElement('button');
      b.className = 'seg' + (Math.abs(s.v - cur) < 1 ? ' on' : '');
      b.textContent = s.label;
      b.addEventListener('click', () => {
        spWrap.querySelectorAll('.seg').forEach(x => x.classList.remove('on'));
        b.classList.add('on');
        if (speedMinInput) speedMinInput.value = '';
        this.scene.setTimeScale(s.v);
        if (speedReadout) speedReadout.textContent = fmtSpeed(s.v);
      });
      spWrap.appendChild(b);
    });
    if (speedMinInput) {
      speedMinInput.addEventListener('input', () => {
        const raw = speedMinInput.value.trim();
        if (raw === '') return;
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0) return;
        spWrap.querySelectorAll('.seg').forEach(x => x.classList.remove('on'));
        this.scene.setTimeScale(n * 60);
        if (speedReadout) speedReadout.textContent = n === 0
          ? '现实 1 秒 = 程序 0（时间暂停）'
          : `现实 1 秒 = 程序 ${n} 分钟`;
      });
    }
    if (speedReadout) speedReadout.textContent = fmtSpeed(cur);
  }

  _initUI() {
    // ⭐ 2026-12-15：左侧栏重构为「一级目录 + 右侧弹出二级面板」，
    //    原来内联在 index.html 里的所有控件（天体列表/尺度模式/测量/显示/时间）
    //    都改由 _openNav() 的模板生成，这里只保留与目录无关的部分：
    //    顶部按钮、视角预设条、天体选择器、控制器。
    //    ⚠️ `_initScaleCompare()` 依赖 #sc-bars（在二级面板模板里），
    //      所以它不能再在 _initUI 里直接调 —— 由 _initScalePanel() 负责，
    //      `_updateScaleCompare()` 自己会判断元素是否存在。

    // 面板折叠
    $('#panel-toggle').addEventListener('click', () => {
      document.body.classList.toggle('panel-collapsed');
    });
    $('#info-close').addEventListener('click', () => this.select(null));
    $('#reset-view').addEventListener('click', () => {
      this.applyView(App.VIEWS[0]);
    });
    $('#look-earth').addEventListener('click', () => this.lookAtEarth());

    // 旅程 HUD 上的「结束旅程」按钮
    const thExit = $('#th-exit');
    if (thExit) thExit.addEventListener('click', () => this._endTour(true));

    // 旅程 HUD 上的「演示速度」滑块
    const spRange = $('#th-speed-range');
    if (spRange) {
      const setValue = (v) => {
        spRange.value = String(v);
        this._setTourSpeedFromSlider(v);
      };
      spRange.addEventListener('input', () => this._setTourSpeedFromSlider(Number(spRange.value)));
      spRange.addEventListener('dblclick', () => setValue(50));
      this._setTourSpeedFromSlider(Number(spRange.value));
    }

    // 视角预设
    const vp = $('#view-presets');
    vp.innerHTML = '';
    App.VIEWS.forEach((v, i) => {
      const b = document.createElement('button');
      b.textContent = v.label;
      b.dataset.view = v.id;
      if (i === 0) b.classList.add('on');
      b.addEventListener('click', () => this.applyView(v));
      vp.appendChild(b);
    });
    // 「全部天体」选择器入口
    const ab = document.createElement('button');
    ab.id = 'btn-all-bodies';
    ab.className = 'all-bodies-btn';
    ab.textContent = '☰ 全部天体';
    ab.title = '列出所有行星、卫星、矮行星与探测器';
    ab.addEventListener('click', () => this._openBodyPicker());
    vp.appendChild(ab);

    // 动态「聚焦当前选中」按钮
    const fb = document.createElement('button');
    fb.id = 'btn-focus-cur';
    fb.textContent = '聚焦选中';
    fb.style.display = 'none';
    fb.addEventListener('click', () => {
      if (this.selected?.id) this.focusOn(this.selected.id);
    });
    vp.appendChild(fb);
    this.activePreset = 'inner';
    this._focusBtn = fb;

    // 选择器的关闭 / 搜索 / Esc
    $('#picker-close').addEventListener('click', () => this._closeBodyPicker());
    $('#body-picker').addEventListener('click', (e) => {
      if (e.target.id === 'body-picker') this._closeBodyPicker();
    });
    $('#picker-search').addEventListener('input', (e) => this._filterBodyPicker(e.target.value));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !$('#body-picker').hidden) this._closeBodyPicker();
    });

    this._dateEl = $('#sim-date');

    window.addEventListener('resize', () => this.scene.resize());
  }

  /* ─────────── 距离测量 ─────────── */

  /**
   * 初始化「距离测量」卡片。
   *
   * 关键设计：测量用的是**真实位置的物理坐标**（AU），不是场景坐标。
   *   · 场景坐标通过了 scaleDistance 的非线性缩放，量出来的数
   *     既不是公里也不是比例化的视觉距离，毫无意义。
   *   · 天体位置随时间实时变化（行星在公转、探测器跟着宿主跑），
   *     所以每次点按钮都**重新求解**，不缓存。
   */
  _initMeasure() {
    const selA = $('#measure-a'), selB = $('#measure-b');
    const btn = $('#measure-go'), out = $('#measure-result');
    if (!selA || !selB || !btn || !out) return;   // 卡片可能被精简掉

    // ── 构建选项：行星 / 卫星 / 矮行星 / 探测器 ──
    const opt = (val, label) => {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = label;
      return o;
    };

    /**
     * 一次性生成选项树（含分组），两个 select 各用一份独立克隆。
     * ⚠️ 同一个 DOM 节点不能被 append 到两个父节点里 —— 后 append 的
     *    会把节点从前者"抢"走，结果起点下拉里一个选项都没有。
     *    所以这里做成「构建函数 + 各自调用一次」，而不是共享节点。
     */
    const buildOptions = (sel) => {
      sel.innerHTML = '';
      sel.appendChild(opt('sun', '☉ 太阳'));
      const groups = [
        ['行星', PLANETS],
        ['卫星', MOONS],
        ['矮行星', DWARF_PLANETS],
        ['探测器', SPACECRAFT],
      ];
      for (const [label, list] of groups) {
        const g = document.createElement('optgroup');
        g.label = label;
        list.forEach(x => g.appendChild(opt(x.id, x.name)));
        sel.appendChild(g);
      }
    };
    buildOptions(selA);
    buildOptions(selB);

    // 默认：地球 → 月球（最有代入感的一组，且能立刻验证功能）
    selA.value = 'earth';
    selB.value = 'moon';

    const fmtKm = (km) => {
      if (km >= 1e8) return `${(km / 1e8).toFixed(3)} 亿公里`;
      if (km >= 1e4) return `${(km / 1e4).toFixed(1)} 万公里`;
      return `${km.toFixed(0)} 公里`;
    };

    /** 按 id 求真实日心位置（AU）。天体与探测器各走各的解算器。 */
    const helioOf = (id) => {
      const now = this.scene.simDate;
      if (id === 'sun') return { x: 0, y: 0, z: 0, au: 0 };
      const body = bodyHelioPosition(id, now);
      if (body) return { ...body, au: Math.hypot(body.x, body.y, body.z) };
      const sc = SPACECRAFT.find(s => s.id === id);
      if (sc) return spacecraftHelioPosition(sc, now);
      return null;
    };

    /** 信息面板里显示的名字（下拉框里带 emoji 前缀，取干净名字用于文案） */
    const nameOf = (id) => {
      if (id === 'sun') return '太阳';
      const p = PLANETS.find(x => x.id === id) || MOONS.find(x => x.id === id)
        || DWARF_PLANETS.find(x => x.id === id) || SPACECRAFT.find(x => x.id === id);
      return p ? p.name : id;
    };

    const doMeasure = () => {
      const A = helioOf(selA.value), B = helioOf(selB.value);
      if (!A || !B) {
        out.hidden = false;
        out.innerHTML = '<span class="mr-warn">无法获取位置（该目标尚未在当前比例模式下建立）</span>';
        return;
      }
      if (selA.value === selB.value) {
        out.hidden = false;
        out.innerHTML = '<span class="mr-warn">起点与终点是同一个目标，距离为 0。</span>';
        return;
      }
      const dAU = Math.hypot(A.x - B.x, A.y - B.y, A.z - B.z);
      const dKm = dAU * AU_KM;

      // 光行时：给距离一个直观的时间尺度参照
      const lightSec = dKm / 299792.458;
      const lightTxt = lightSec < 60
        ? `${lightSec.toFixed(1)} 秒`
        : lightSec < 3600
          ? `${(lightSec / 60).toFixed(1)} 分钟`
          : lightSec < 86400
            ? `${(lightSec / 3600).toFixed(2)} 小时`
            : `${(lightSec / 86400).toFixed(2)} 天`;

      const dateStr = this.scene.simDate.toLocaleDateString('zh-CN');
      out.hidden = false;
      out.innerHTML = `
        <div class="mr-main">${fmtKm(dKm)}</div>
        <div class="mr-sub">${dAU.toFixed(4)} AU · 光行时 ${lightTxt}</div>
        <div class="mr-sub" style="margin-top:4px">${nameOf(selA.value)} → ${nameOf(selB.value)}，取 ${dateStr} 的真实位置</div>
      `;

      // 在 3D 场景里画一条测量线，让「两点之间」这件事看得见。
      this._drawMeasureLine(A, B, selA.value, selB.value);
    };

    btn.addEventListener('click', doMeasure);
    selA.addEventListener('change', () => { if (!out.hidden) doMeasure(); });
    selB.addEventListener('change', () => { if (!out.hidden) doMeasure(); });
  }

  /**
   * 在场景里画测量线。
   *
   * ⚠️ 端点必须用「场景里实际渲染的位置」，不能用把 AU 数值再缩放一遍：
   *    · 探测器若锚定在宿主天体上，它的渲染位置是「宿主视觉球面外一点」，
   *      而不是 AU 坐标缩放的结果（小天体被屏幕补偿放到几十倍大，
   *      两者差了整整一个视觉半径）。
   *    · 用 AU 缩放画出来的线，会从「嫦娥五号」的真实画面上飘出去。
   *    所以：能取到 scene 里的实际对象，就直接读它的 group.position。
   */
  _drawMeasureLine(A, B, idA, idB) {
    const sc = this.scene;
    if (sc.clearMeasureLine) sc.clearMeasureLine();

    // 优先取场景中对象的真实渲染位置
    const worldOf = (id, fallbackAU) => {
      if (id) {
        const holder = this._targetOf(id);
        if (holder && holder.group) return holder.group.position.clone();
        // 太阳：group 在原点，_targetOf('sun') 也能取到
      }
      const r = Math.hypot(fallbackAU.x, fallbackAU.y, fallbackAU.z);
      if (r < 1e-9) return new THREE.Vector3(0, 0, 0);
      const d = scaleDistance(r, sc.mode);
      return new THREE.Vector3(d * fallbackAU.x / r, d * fallbackAU.y / r, d * fallbackAU.z / r);
    };

    const a = worldOf(idA, A);
    const b = worldOf(idB, B);
    const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
    const mat = new THREE.LineDashedMaterial({
      color: 0x7fe7ff, dashSize: 1.2, gapSize: 0.8,
      transparent: true, opacity: 0.95, depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    line.computeLineDistances();
    line.renderOrder = 9;
    sc.scene.add(line);
    sc.measureLine = line;

    // 端点标记：让两端的落点有实体感
    const dotMat = new THREE.MeshBasicMaterial({ color: 0x7fe7ff, depthWrite: false });
    const dots = [a, b].map((p) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), dotMat);
      m.position.copy(p);
      const camD = sc.camera.position.distanceTo(p);
      m.scale.setScalar(sc._pixelsToWorld(4, camD));
      sc.scene.add(m);
      return m;
    });
    sc.measureDots = dots;
  }

  clearMeasure() {
    const sc = this.scene;
    if (sc.clearMeasureLine) sc.clearMeasureLine();
    const out = $('#measure-result');
    if (out) { out.hidden = true; out.innerHTML = ''; }
  }

  /* ─────────── 主循环 ─────────── */
  _animate() {
    requestAnimationFrame(() => this._animate());
    if (this._testPauseLoop) return; // 仅自动化截图/基准测试手动步进时使用
    // ⚠️ dt 截断到 0.1 秒是为了防止「切走标签页再切回来」时动画瞬移。
    //    但旅程进度是**按真实时间**推进的，若也用截断值，
    //    低帧率机器（实测无头 Chrome 只有 2 fps）上旅程会慢 5 倍。
    //    → 旅程用 rawDt（上限 0.5 秒），其余仍用截断值。
    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, 0.1);
    const tourDt = Math.min(rawDt, 0.5);

    this.scene.update(dt);
    // 神龙X驾驶模式：先积分飞行动力学，下面相机分支再把控制权交给它。
    if (this.pilot) this.pilot.update(dt);
    // 空间站操控：姿态转向、喷流、舱室分离对接动画、机械臂收放
    if (this.stationCtl) {
      this.stationCtl.update(dt);
      // 折叠动画会改关节角度 → 滑杆读数要跟着走（0.15s 节流，避免每帧查 DOM）
      // ⚠️ 只判「正在动」会漏掉收尾那一帧：动画在 2.6s 结束，而节流点可能落在
      //    2.55s（还是 deploying）→ 之后条件变假，状态文案永久卡在「展开中…」。
      //    所以再加一个状态签名比对，状态一变立刻刷新一次。
      this._armSyncT = (this._armSyncT || 0) + dt;
      const armSig = this.stationCtl.arms.map(a => a.foldState).join(',');
      const armMoving = /deploying|stowing/.test(armSig);
      if (armSig !== this._armSig || (armMoving && this._armSyncT > 0.15)) {
        this._armSig = armSig;
        this._armSyncT = 0;
        this._refreshArmState();
      }
    }

    const cam = this.scene.camera;

    // ═══════════════════════════════════════════════════════════
    // 相机控制（OrbitControls 主导）
    //
    // ⚠️ 这里**绝不**写死 cam.position —— 那样会覆盖用户的滚轮缩放
    //    与拖拽旋转（旧架构就是这样坏的）。只有两种情况介入：
    //
    //  ① flyTo：切换视角时的短途飞行。用 smoothstep 在起点/终点间插值，
    //     飞行结束即置 null，再把控制权彻底交还 OrbitControls。
    //  ② followId：聚焦天体在公转。每帧把 target 和相机**同步平移**
    //     同一个 delta —— 相对姿态不变，用户缩放/旋转的结果被保留。
    // ═══════════════════════════════════════════════════════════
    // 探测器之旅：沿真实航线推进。相机与 target 同步平移，
    // 保留用户已经调好的环视姿态，飞行期间仍可自由拖拽观察太空。
    if (this.pilot && this.pilot.active) {
      // 驾驶模式：飞船/火箭每帧带着 controls.target 与相机一起平移，
      // 用户仍可用鼠标环绕飞船观察，但不能把焦点拖走。
      this.pilot.updateCamera(dt);
    } else if (this.stationCtl) {
      // 空间站操控：站体沿真实轨道飞行，相机与 target 同步平移（保留用户环绕角度）
      const g = this.stationCtl.group;
      if (g && this.stationCtl._camLast) {
        const delta = g.position.clone().sub(this.stationCtl._camLast);
        if (delta.lengthSq() > 1e-12) {
          this.controls.target.add(delta);
          cam.position.add(delta);
        }
      }
      if (g) this.stationCtl._camLast = g.position.clone();
    } else if (this.tour && !this.flyTo) {
      const ts = this.scene.timeScale;
      if (ts > 0) {
        // 对数压缩：现实1秒=1分钟 → 慢速；=60分钟 → 快速
        const rate = THREE.MathUtils.clamp(Math.pow(Math.max(ts, 1) / 60, 0.4), 0.1, 12);
        const prevT = this.tour.t;
        // ⭐ 关键节点慢放：发射 / 飞掠 / 入轨附近自动降到 10% 速度，
        //    让人看清周围天体、轨道与探测器姿态。
        const slow = this._tourSlowFactor();
        // 点击时间轴跳到某事件后，先驻留 2.2 秒再继续推进
        const holding = this.tour.holdUntil && performance.now() < this.tour.holdUntil;
        // ⭐ 用户手动倍率：与关键节点自动慢放相乘（慢放仍起作用，只是整体快慢可调）
        const step = holding ? 0 : (tourDt * rate * slow * this.tourSpeedMul) / 90;
        this.tour.t = Math.min(1, this.tour.t + step);
        const r = this._routePosition(this.tour, this.tour.t);
        this.tour.pos.copy(r.pos);
        if (this.scene.tourOverride) this.scene.tourOverride.position.copy(r.pos);
        // 场景 update 在相机逻辑之前跑，探测器位置会滞后一帧；
        // 高速航行时这一帧足以让它飞出画面，所以这里直接同步。
        const touring = this.scene.spacecrafts.find(x => x.data.id === this.tour.id);
        if (touring) touring.group.position.copy(r.pos);

        // ── 旅程时间轴：simDate 跟随**当前所在事件**推进 ──
        //
        // ⚠️ 2026-12-01 修正：原来是「全局线性」映射
        //      simDate = tourStart + (tourEnd - tourStart) * t
        //    但 t 是按**事件日期间隔**分配权重的（非线性），
        //    两者不是同一个映射 —— 结果是「探测器到达木星时，
        //    场景日期是 2007 年」，木星早跑到轨道另一侧去了，
        //    探测器还是擦着一个空图标飞过。
        //
        //    现在改成：**在相邻两个事件之间按局部比例插值日期**，
        //    与 _routePosition 的局部插值完全对应 → 时刻与位置严格同步。
        const { tourStart, tourEnd } = this.tour;
        if (tourStart && tourEnd) {
          const evs = this.tour.events;
          if (evs && evs.length === this.tour.route.length) {
            const i = r.index;
            const d0 = evs[i].date.getTime();
            const d1 = evs[Math.min(i + 1, evs.length - 1)].date.getTime();
            this.scene.simDate = new Date(d0 + (d1 - d0) * r.local);
          } else {
            this.scene.simDate = new Date(
              tourStart.getTime() + (tourEnd.getTime() - tourStart.getTime()) * this.tour.t
            );
          }
        }

        // ── 航程与速度统计 ──
        // 航程 = 已走完段落的真实长度 + 当前段内的线性插值。
        // 段内比例用 local 而不是全局 t —— 各段权重不同，用全局 t 会把
        // 「飞了 3 年的一段」和「飞了 1 年的一段」当成等长，误差可达数倍。
        const legKm = this.tour.legKm || [];
        let done = 0;
        for (let i = 0; i < r.index; i++) done += legKm[i] || 0;
        done += (legKm[r.index] || 0) * r.local;
        this.tour.traveledKm = done;

        // 速度：在**真实 AU 空间**里做差分，再除以真实经过的任务时间。
        // ⚠️ 绝不能用场景坐标的差分 —— scaleDistance 是非线性的，
        //    场景里走 1 单位在外围可能是 1 AU、在内圈可能只有 0.001 AU。
        //    也绝不能除以现实的 dt —— 一轮 90 秒的旅程演完 50 年，
        //    那样算出来的"速度"会是光速的上百倍。
        const auNow = this._routePositionAU(r.index, r.local, this.tour.route);
        const auPrev = this.tour.lastAU;
        let v = this.tour.speedKmS || 0;
        if (auPrev && tourStart && tourEnd && this.tour.t > prevT) {
          const dAU = auNow.distanceTo(auPrev);
          // ⚠️ 不要在这里除以 slow！tour.t 本身就是**真实任务时间**的归一化，
          //    慢放只让 t 推进得慢，不改 t ↔ 真实时间的映射。
          //    除以 slow 会把真实任务时间放大 10 倍，速度读数反而小 10 倍
          //    （2026-12-04 实测：不除 7.62 km/s，除后 0.79 km/s）。
          const dSec = (tourEnd.getTime() - tourStart.getTime()) / 1000
            * (this.tour.t - prevT);
          if (dSec > 1e-6) v = (dAU * 149597870.7) / dSec;
        }
        // 一阶低通：逐帧原始值抖动剧烈（arc 插值 + 变速权重），
        // 平滑后读数才稳定可读。系数 0.25 ≈ 0.2 秒时间常数。
        this.tour.speedKmS = v * 0.25 + (this.tour.speedKmS || 0) * 0.75;
        this.tour.lastAU = auNow;

        // 视线方向 = 用户在上一帧调好的（相机 → 探测器）方向；
        // 视距 = tour.travel（滚轮设定，夹在合理区间内）。
        // 这样探测器始终稳稳居中，滚轮可以前后拉开看周围行星的位置关系。
        //
        // ⚠️⚠️ 但**不能**在这里重算 dir（2026-12-01 实测修复）：
        //   旧写法每帧 `dir = normalize(cam.position - controls.target)`。
        //   而 OrbitControls 拖拽时改的是 camera.position（绕 target 转），
        //   target 又被下一行覆盖成 r.pos —— 于是 dir 每帧被"拉回"，
        //   **鼠标拖拽完全失效**（实测拖拽前后 dir 一字不差：
        //   [0, 0.5511, 0.8345] → [0, 0.5511, 0.8345]）。
        //   而且更糟：controls.target 被拖拽带到了别处（实测从木星
        //   [801.92,-26.18,2054.3] 跳到 [272.94,168.39,-730.32]），
        //   整个相机系统错位。
        //
        //   ✅ 正确做法：**让 OrbitControls 主导相机环绕**。
        //      · controls.target 永远是探测器位置（每帧只平移 target）
        //      · 相机位置由 controls 自己按内部球坐标维护
        //      · 滚轮缩放仍走我们自己的 tour.travel（controls.enableZoom=false），
        //        但要**同步回 controls 的球半径**，否则下一次 controls.update()
        //        会把相机拉回旧距离
        const prevOff = cam.position.clone().sub(this.controls.target);
        const prevLen = prevOff.length();
        if (prevLen > 1e-6 && !this.tour.userOrbit) {
          this.tour.dir.copy(prevOff).multiplyScalar(1 / prevLen);
        }

        // 视距软上限随航线尺度变化：航线跨几 AU 时，一成不变的近景
        // 会让轨道、行星全部落在画面外。上限按距太阳的距离缩放，
        // 下限保留贴脸观察的能力。
        const scaleRef = Math.max(9, r.pos.length() * 0.06);
        const hi = THREE.MathUtils.clamp(scaleRef * 9, 60, this.tour.maxDist);
        if (this.tour.travel == null) this.tour.travel = Math.min(scaleRef * 2.6, hi);
        this.tour.travel = THREE.MathUtils.clamp(this.tour.travel, this.tour.minDist, hi);

        // ⚠️ 只**平移** target 与相机（保持相对偏移），不要重设相机位置 ——
        //    这样 OrbitControls 的球坐标（方位角/极角/半径）保持有效，
        //    用户的拖拽视角不会丢。
        //
        //    滚轮改 travel 时，wheel 处理器已经把相机**真正**移到了新视距，
        //    所以这里不需要再手动同步 spherical.radius ——
        //    controls.update() 会从 camera.position 自动反推球坐标。
        const newTarget = r.pos;
        const delta = newTarget.clone().sub(this.controls.target);
        if (delta.lengthSq() > 1e-12) {
          this.controls.target.copy(newTarget);
          cam.position.add(delta);
        }
        const nodeIdx = r.local >= 0.985
          ? Math.min(r.index + 1, this.tour.route.length - 1) : r.index;
        if (nodeIdx !== this.tour.nodeIdx) {
          this.tour.nodeIdx = nodeIdx;
          // 标签优先用真实事件的文案，退回旧航线
          const ev = this.tour.events ? this.tour.events[nodeIdx] : null;
          this._showTourNode(ev ? { label: ev.label } : this.tour.route[nodeIdx]);
        }

        this._updateTourHud();
      }
    }

    if (this.flyTo) {
      const f = this.flyTo;
      f.t = Math.min(1, f.t + dt / f.duration);
      // smoothstep：起止两端速度为 0，中段快，比线性/指数更自然
      const s = f.t * f.t * (3 - 2 * f.t);
      // 终点天体在飞行中仍在公转 → 每帧重新取它的当前位置
      const toTarget = f.fixedTarget
        ? f.fixedTarget
        : (f.targetId
            ? (this._targetOf(f.targetId)?.group.position || new THREE.Vector3())
            : new THREE.Vector3());
      const toCam = f.toCam ? f.toCam : toTarget.clone().add(f.offset);

      this.controls.target.lerpVectors(f.fromTarget, toTarget, s);
      cam.position.lerpVectors(f.fromCam, toCam, s);

      if (f.t >= 1) this.flyTo = null;
    } else if (this.followId) {
      const b = this._targetOf(this.followId);
      if (b) {
        // delta = 天体新位置 - 当前 target。把 target 和 cam 各平移 delta，
        // 相机相对 target 的方向与距离保持不变（用户刚调好的视角不丢）。
        const delta = b.group.position.clone().sub(this.controls.target);
        this.controls.target.add(delta);
        cam.position.add(delta);
      }
    } else if (this.earthGaze) {
      // 遥望地球：站位不动，视线（controls.target）持续锁定地球。
      // 注意这里**不能**平移 cam.position —— 用户要的就是"站在原地看"。
      const earth = this.scene.bodies.get('earth');
      if (earth) this.controls.target.copy(earth.group.position);
    }

    // ── 光标缩放的开/关 ──
    // zoomToCursor 的工作方式是「缩放时把 target 也挪到光标射线上」。
    // 但 followId / earthGaze 这两个模式**每帧都在重写 target**
    // （一个平移跟随、一个硬锁天体），光标缩放刚算好的新 target 立刻被覆盖 ——
    // 表现为「滚轮能放大，但画面中心又猛地弹回天体」。
    // 所以这两种状态下关掉光标缩放，退回「以 target 为中心」缩放，
    // 这才是跟随/遥望场景下的正确语义。
    //
    // 旅程模式不走这里（它在上面直接接管相机，且 enableZoom=false），
    // 单独在 startTour/_endTour 里处理。
    const wantCursorZoom = !this.followId && !this.earthGaze && !this.tour;
    if (this.controls.zoomToCursor !== wantCursorZoom) {
      this.controls.zoomToCursor = wantCursorZoom;
    }

    // ⭐⭐ 动态近裁剪面（2026-12-09 新增）。
    //
    //   相机 near 固定 0.05。聚焦探测器后允许推进到 0.004（ISS 按细节尺度），
    //   这时 near(0.05) > 相机到模型的距离(0.004)，**整个模型被近裁剪面切掉**，
    //   画面变成一片空白 —— 用户会以为"放太大就没了"。
    //
    //   ⇒ 每帧按「相机到 target 的距离」反算 near：取距离的 1/500，
    //     夹在 [1e-6, 0.05] 之间。远景时仍是 0.05（不会引入深度精度问题），
    //     近景时自动收到 1e-5 量级，贴脸看也不会被切。
    {
      // ⭐ 空间站操控 / 神龙X 驾驶同样是「贴近看小物体」的模式，
      //    followId 为 null 时也要按真实视距算 near，否则放大到 0.006 时
      //    整个模型会被 near=0.05 的近裁剪面切掉（画面一片空白）。
      const closeUp = this.followId || this.stationCtl || (this.pilot && this.pilot.active);
      const refD = closeUp
        ? cam.position.distanceTo(this.controls.target)
        : 1000;
      const wantNear = THREE.MathUtils.clamp(refD / 500, 1e-6, 0.05);
      if (Math.abs(cam.near - wantNear) > wantNear * 0.02) {
        cam.near = wantNear;
        cam.updateProjectionMatrix();
      }
    }

    // OrbitControls 更新阻尼/惯性。用户的滚轮与拖拽在这一步生效。
    this.controls.update();
    this._clampLandedCamera();

    // 「遥望地球」指示标：地球在视野内 → 上方悬浮箭头；
    // 在地球背面/画面外 → 贴屏幕边缘的指向标（含距离与方位），
    // 否则用户看不到任何提示，会以为按钮没生效。
    if (this.earthArrow) this._placeEarthIndicator();

    // 探测器的姿态动画
    //
    // ⚠️ 空间站（ISS / 天宫）**不参与**展示自转（2026-12-15 用户反馈）：
    //    它们是真实在轨设施，默认只沿 TLE 轨道绕地球运行，姿态固定不翻滚。
    //    原来统一写的 `body.rotation.y = t*0.22` 会让空间站自己转圈，
    //    和「在轨道上绕地球运行」的物理直觉冲突。
    //    判定用 data.control.type === 'station'（两站独有），
    //    并把 rotation 归零 —— 否则退出时停在某个角度上。
    const t = performance.now() * 0.001;
    for (const s of this.scene.spacecrafts) {
      // ⚠️⚠️ 判定「是不是空间站」**不能只看 data.control** ——
      //    `control` 字段在 src/info/spacecraft.js 里（详情页数据），
      //    data.js 的 SPACECRAFT 条目里**没有**它 ⇒ 之前的判定恒为 false，
      //    空间站照样被自转（实测：每帧 rotation.y 在 3.6~5.9 间乱跳）。
      //    真正可靠的标识是 data.anchor.orbitStation（'iss' / 'tiangong'），
      //    再兜一个 id 白名单。
      if (s.landedSurface) {
        // 着陆探测器固定停在星球表面，姿态由 scene.js 按表面法线立正，不做展示自转
        if (s.body) {
          if (s.body.rotation.x !== 0) s.body.rotation.x = 0;
          if (s.body.rotation.y !== 0) s.body.rotation.y = 0;
          if (s.body.rotation.z !== 0) s.body.rotation.z = 0;
        }
        continue;
      }
      const isStation = !!(s.data && (
        (s.data.control && s.data.control.type === 'station')
        || (s.data.anchor && s.data.anchor.orbitStation)
        || s.data.id === 'iss' || s.data.id === 'tiangong'));
      if (isStation) {
        // 姿态锁死：既不转也不俯仰（模型原始姿态就是对的）
        if (s.body) {
          if (s.body.rotation.y !== 0) s.body.rotation.y = 0;
          if (s.body.rotation.x !== 0) s.body.rotation.x = 0;
          if (s.body.rotation.z !== 0) s.body.rotation.z = 0;
        }
        continue;
      }
      // ⭐ 2026-12-25 用户反馈：选中并聚焦到某台探测器后停止展示自转，
      //    否则「关键设备/部件」标注的目标会一直转、指向乱掉。
      //    用每台探测器各自的累积角度代替全局时间 t：聚焦时不再累加 ⇒ 姿态冻结，
      //    取消聚焦后从当前角度平滑续转，不会突然跳回全局相位。
      const frozen = !!(s.data && (
        this.followId === s.data.id
        || (this.selected && this.selected.kind === 'spacecraft' && this.selected.id === s.data.id)
      ));
      if (s.hasModel) {
        // 非空间站真实模型：绕居中枢轴缓慢展示旋转 + 极轻俯仰（0.09 rad/s ≈ 70秒一圈），
        // 太阳翼不会反复侧棱对镜头，也不再快速翻跟头。
        if (!frozen) {
          s._spinY = (s._spinY || 0) + dt * 0.09;
          s._spinClock = (s._spinClock || 0) + dt;
        }
        s.body.rotation.y = s._spinY || 0;
        s.body.rotation.x = Math.sin((s._spinClock || 0) * 0.21) * 0.07;
      } else {
        if (!frozen) {
          s._spinY = (s._spinY || 0) + dt * 0.9;
          s._spinX = (s._spinX || 0) + dt * 0.5;
        }
        s.body.rotation.y = s._spinY || 0;
        s.body.rotation.x = s._spinX || 0;
      }
      if (s.halo) {
        const pulse = 0.75 + Math.sin(t * 2.2 + s.group.position.x * 0.01) * 0.25;
        s.halo.material.opacity = 0.45 + pulse * 0.45;
      }
    }

    // 日期
    if (this._dateEl) {
      const d = this.scene.simDate;
      this._dateEl.textContent = d.toLocaleString('zh-CN', { hour12: false })
        .replace(/\//g, '-');
    }

    // 真实直径对比条：每 3 帧刷一次即可
    // ⚠️ 刷新间隔不能太大 —— 无头 SwiftShader 下只有 ~1fps，
    //   6 帧间隔意味着切模式后 6 秒才更新，看起来像"没生效"。
    this._scTick = (this._scTick || 0) + 1;
    // ⭐ 2026-12-27 性能：驾驶模式下对比条不可见，不再刷新（实测单次 2~90ms，白占主线程）；
    //   其余时候降到每 6 帧一次（视觉上仍是实时）。
    const pilotRunning = !!(this.pilot && this.pilot.active);
    if (!pilotRunning && this._scTick % 6 === 0) this._updateScaleCompare();

    // 探测器关键部件 3D 标注（每帧跟随部件投影位置、处理悬停拾取）
    if (this.partLabels) this.partLabels.update(t);

    this.scene.renderer.render(this.scene.scene, cam);
  }
}

const app = new App();
app.init().catch(e => {
  console.error(e);
  const s = document.querySelector('#loading-status');
  if (s) s.textContent = '加载失败：' + e.message;
});
window.__app = app;
// 语言切换（顶栏按钮的 onclick 走这里；同时供自动化脚本调用）
window.__toggleLang = () => { toggleLang(); return lang(); };
window.__setLang = (l) => { import('./i18n.js').then(m => m.setLang(l)); };
// 语言切换后重绘：当前信息面板 / 详情面板 / 各动态列表由 auto 层处理 DOM 文本，
// 这里只需重新走一次初始化以刷新那些"按语言生成 HTML"的区域。
window.addEventListener('i18n:change', () => {
  applyStatic();
  applyAuto();
  // 3D 天体/卫星/探测器标签：英文模式用英文名重绘（原来只画了中文）
  if (app.scene && app.scene.refreshLabelText) app.scene.refreshLabelText();
  if (app.selected) {
    const d = app._findData(app.selected.id);
    if (d) app._renderInfo(d, app.selected.kind || 'body');
  }
  if (app.stationCtl && app._stStationId) {
    const sd = SPACECRAFT.find(x => x.id === app._stStationId);
    if (sd) app._renderInfo(sd, 'spacecraft');
  }
  if (app.pilot && app.pilot._sendCutsceneLang) app.pilot._sendCutsceneLang();
});
// 调试/自动化用：暴露 THREE，方便截图脚本构造 Vector3 等
window.__THREE = THREE;

// 诊断用的全局助手（供 tools/shot.js 的探针脚本调用）
// bodyHelioPosition：天体在指定时刻的物理日心位置（AU）
// scaleDistance：AU → 场景单位
window.__bh = bodyHelioPosition;
window.__sd = scaleDistance;
