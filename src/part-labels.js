/**
 * 探测器「关键设备 / 部件」3D 标注与悬停说明管理器
 * ─────────────────────────────────────────────────────────────
 * 用法：
 *   const plm = new PartLabelManager(app);
 *   plm.enable('change4');   // 打开该探测器部件标注
 *   plm.disable();           // 关闭
 *   plm.update(nowSec);      // 每帧在主渲染循环里调用（在 render 之前）
 *
 * 定位原理：
 *   部件世界坐标 = s.body.localToWorld(localPos) —— 直接挂到模型的居中枢轴空间，
 *   因此无论模型自转、缩放（applyScreenSizeCompensation 改 group.scale）还是着陆立正，
 *   标注点都严格跟随部件移动。
 */
import * as THREE from 'three';
import { PROBE_PARTS } from './probe-parts.js';

const ESC = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function getProbeParts(id) {
  return PROBE_PARTS[id] || [];
}

export function partsListHtml(id) {
  const list = getProbeParts(id);
  if (!list.length) return '';
  const items = list.map((p, i) => `
    <li class="part-item" data-part-idx="${i}" title="点击在模型上高亮该部件">
      <div class="part-item-head">
        <span class="part-num">${String(i + 1).padStart(2, '0')}</span>
        <span class="part-item-name">${ESC(p.name)}</span>
      </div>
      <p class="part-brief">${ESC(p.brief)}</p>
      <p class="part-innov"><span class="part-innov-tag">★ 创新 / 代表技术</span>${ESC(p.innov)}</p>
    </li>`).join('');
  return `
    <div class="probe-parts-block" id="probe-parts-block">
      <button id="btn-toggle-parts" class="route-btn parts-toggle-btn" type="button" aria-pressed="false">
        <span class="ptb-icon">🔧</span><span class="ptb-label">显示关键设备/部件</span>
      </button>
      <div class="parts-tip" id="parts-mode-hint">开启后鼠标移到探测器各部件上可查看名称与创新点；下方列表点击可定位高亮。</div>
      <div class="parts-list-head">🔬 核心设备与科学史创新（共 ${list.length} 项）</div>
      <ul class="parts-list" id="probe-parts-list">${items}</ul>
    </div>`;
}

export class PartLabelManager {
  constructor(app) {
    this.app = app;
    this.enabled = false;
    this.probeId = null;
    this.hoverIndex = -1;      // 鼠标悬停部件索引
    this.selectedIndex = -1;   // 列表点击锁定高亮索引
    this._selectedUntil = 0;
    this._listHoverIndex = -1;
    this._listHoverUntil = 0;

    // DOM 层（在 WebGL canvas 之上，不挡鼠标）
    const layer = document.createElement('div');
    layer.id = 'part-label-layer';
    layer.innerHTML = `<svg class="part-leaders" id="part-leaders-svg" width="100%" height="100%"></svg>`;
    document.body.appendChild(layer);
    this.layer = layer;
    this.svg = layer.querySelector('#part-leaders-svg');

    const tip = document.createElement('div');
    tip.id = 'part-tooltip';
    tip.setAttribute('role', 'tooltip');
    document.body.appendChild(tip);
    this.tooltip = tip;

    // 指针状态（监听在 canvas 上）
    this.pointer = { x: -9999, y: -9999, inside: false, active: false };
    const dom = app.scene.renderer.domElement;
    dom.addEventListener('pointermove', (e) => {
      const r = dom.getBoundingClientRect();
      this.pointer.x = e.clientX - r.left;
      this.pointer.y = e.clientY - r.top;
      this.pointer.inside = true;
      this.pointer.active = true;
    });
    dom.addEventListener('pointerleave', () => {
      this.pointer.inside = false;
      this.pointer.active = false;
      if (this.hoverIndex >= 0) this.hoverIndex = -1;
    });

    // 3D 小圆点（恒定屏幕像素大小，挂在 scene 根下避免随模型 group.scale 缩飞）
    this._dotGroup = new THREE.Group();
    this._dotGroup.visible = false;
    app.scene.scene.add(this._dotGroup);
    this._dotGeo = new THREE.SphereGeometry(1, 12, 8);
    this._dotMat = new THREE.MeshBasicMaterial({ color: 0x4de2ff, depthTest: false, transparent: true, opacity: 0.92 });
    this._dotBackMat = new THREE.MeshBasicMaterial({ color: 0x4de2ff, depthTest: false, transparent: true, opacity: 0.32 });
    this._dotHotMat = new THREE.MeshBasicMaterial({ color: 0xffc857, depthTest: false, transparent: true, opacity: 1 });
    // 高亮光环（双层脉冲圆环）
    const ringGeo = new THREE.RingGeometry(0.82, 1.0, 36);
    this._ringMat = new THREE.MeshBasicMaterial({
      color: 0xffc857, side: THREE.DoubleSide, transparent: true, opacity: 0.95,
      depthTest: false, depthWrite: false,
    });
    this._ring = new THREE.Mesh(ringGeo, this._ringMat);
    this._ring.visible = false;
    this._ring.renderOrder = 999;
    app.scene.scene.add(this._ring);
    this._ray = new THREE.Raycaster();
    this._chips = [];
    this._markers = [];
    this._localPts = null;
    this._localR = [];
    this._builtKey = '';
  }

  enable(probeId) {
    const parts = getProbeParts(probeId);
    if (!parts.length) { this.disable(); return false; }
    if (this.probeId !== probeId) {
      this.selectedIndex = -1;
      this.hoverIndex = -1;
      this._listHoverIndex = -1;
    }
    this.enabled = true;
    this.probeId = probeId;
    this._builtKey = '';
    this._syncPanelUI();
    return true;
  }

  disable() {
    this.enabled = false;
    this.probeId = null;
    this.hoverIndex = -1;
    this.selectedIndex = -1;
    this._dotGroup.visible = false;
    this._ring.visible = false;
    this.layer.style.display = 'none';
    this.tooltip.style.display = 'none';
    this._syncPanelUI();
    for (const c of this._chips) c.style.display = 'none';
  }

  toggle(probeId) {
    if (this.enabled && this.probeId === probeId) { this.disable(); return false; }
    return this.enable(probeId);
  }

  onSelectChanged(id, kind) {
    if (!id || kind !== 'spacecraft' || id !== this.probeId) {
      if (this.enabled) this.disable();
    }
  }

  /** 右侧信息面板重绘后同步按钮文案、按压状态、列表项绑定 */
  bindPanelEvents() {
    const btn = document.getElementById('btn-toggle-parts');
    if (btn && !btn._bound) {
      btn._bound = true;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const scId = this.app.selected && this.app.selected.id;
        if (scId) this.toggle(scId);
      });
    }
    const listEl = document.getElementById('probe-parts-list');
    if (listEl && !listEl._bound) {
      listEl._bound = true;
      listEl.addEventListener('click', (e) => {
        const li = e.target.closest('.part-item');
        if (!li) return;
        const idx = parseInt(li.dataset.partIdx, 10);
        this.selectedIndex = idx;
        this._selectedUntil = performance.now() + 6000;
        if (!this.enabled) {
          const scId = this.app.selected && this.app.selected.id;
          if (scId) this.enable(scId);
        }
        this._syncListActiveClasses();
        // 若被高亮的部件正好在背面，给一个温和镜头提示（仅闪高亮环，不强制抢用户相机）
      });
      listEl.addEventListener('pointerover', (e) => {
        const li = e.target.closest('.part-item');
        if (!li) return;
        this._listHoverIndex = parseInt(li.dataset.partIdx, 10);
        this._listHoverUntil = performance.now() + 120;
      });
      listEl.addEventListener('pointerout', (e) => {
        const li = e.target.closest('.part-item');
        if (li && !li.contains(e.relatedTarget)) this._listHoverIndex = -1;
      });
    }
    this._syncPanelUI();
  }

  _syncListActiveClasses() {
    const listEl = document.getElementById('probe-parts-list');
    if (!listEl) return;
    const hot = this.hoverIndex >= 0 ? this.hoverIndex
      : (this._listHoverIndex >= 0 ? this._listHoverIndex : this.selectedIndex);
    listEl.querySelectorAll('.part-item').forEach((li) => {
      li.classList.toggle('active-hover', parseInt(li.dataset.partIdx, 10) === hot);
    });
  }

  _syncPanelUI() {
    const btn = document.getElementById('btn-toggle-parts');
    if (btn) {
      const on = this.enabled && btn.getAttribute('data-for') !== '__never__'
        && (!this.app.selected || this.app.selected.id === this.probeId);
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      const lab = btn.querySelector('.ptb-label');
      if (lab) lab.textContent = on ? '隐藏关键设备/部件' : '显示关键设备/部件';
    }
    const hint = document.getElementById('parts-mode-hint');
    if (hint) {
      hint.classList.toggle('on', this.enabled);
      hint.textContent = this.enabled
        ? '标注已开启：将鼠标移到模型上的蓝点/部件处即可查看名称、功能与科学史创新（点击列表项可持续高亮 6 秒）。'
        : '开启后鼠标移到探测器各部件上可查看名称与创新点；下方列表点击可定位高亮。';
    }
    this._syncListActiveClasses();
  }

  /** 找到 GLB 中最佳匹配的节点（精确名优先；其次取包围盒最小的子串匹配，避免选到大容器/对称对） */
  _resolveNode(body, patterns) {
    const pats = (Array.isArray(patterns) ? patterns : [patterns]).map(s => String(s).toLowerCase());
    const nodes = [];
    body.traverse((o) => {
      if (o === body || o.userData._partOverlay) return;
      if (o.name) nodes.push(o);
    });
    for (const pat of pats) {
      const exact = nodes.filter(o => o.name.toLowerCase() === pat);
      if (exact.length) return exact[0];
      const partial = nodes.filter(o => o.name.toLowerCase().includes(pat));
      if (partial.length) {
        if (partial.length === 1) return partial[0];
        // 按几何体局部包围盒大小升序排序（小部件优先于同名父容器）
        const scored = partial.slice(0, 16).map(o => {
          let vol = Infinity;
          if (o.geometry) {
            if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
            const bb = o.geometry.boundingBox;
            if (bb) vol = bb.getSize(new THREE.Vector3()).length();
          }
          return { o, vol };
        });
        scored.sort((a, b) => a.vol - b.vol);
        return scored[0].o;
      }
    }
    return null;
  }

  _buildAnchors(s) {
    const body = s.body;
    if (!body) return false;
    body.updateWorldMatrix(true, true);
    const span = s.modelSpan || 3.0;
    const worldBox = new THREE.Box3().setFromObject(body);
    const centerLocal = worldBox.getCenter(new THREE.Vector3());
    body.worldToLocal(centerLocal);

    const list = getProbeParts(s.data.id);
    const pts = [];
    const rs = [];
    for (const p of list) {
      let lp = null;
      if (p.node) {
        const n = this._resolveNode(body, p.node);
        if (n) {
          n.updateWorldMatrix(true, true);
          const nb = new THREE.Box3().setFromObject(n);
          if (!nb.isEmpty()) {
            lp = body.worldToLocal(nb.getCenter(new THREE.Vector3()));
          }
        }
      }
      if (!lp && p.p) {
        lp = new THREE.Vector3(
          centerLocal.x + p.p[0] * span,
          centerLocal.y + p.p[1] * span,
          centerLocal.z + p.p[2] * span,
        );
      }
      if (!lp) continue;
      if (p.offset) {
        lp.x += p.offset[0] * span;
        lp.y += p.offset[1] * span;
        lp.z += p.offset[2] * span;
      }
      pts.push({ index: pts.length, data: p, local: lp });
      rs.push((p.r || 0.075) * span);
    }
    this._localPts = pts;
    this._localR = rs;
    this._builtKey = `${s.data.id}:${Math.round(span * 1000)}:${s.hasModel}`;

    // 重建 3D 圆点与 HTML chip
    for (const m of this._markers) this._dotGroup.remove(m);
    for (const c of this._chips) c.remove();
    this._markers = [];
    this._chips = [];
    for (let i = 0; i < pts.length; i++) {
      const dot = new THREE.Mesh(this._dotGeo, this._dotMat);
      dot.userData._partOverlay = true;
      dot.renderOrder = 995;
      this._dotGroup.add(dot);
      this._markers.push(dot);

      const chip = document.createElement('div');
      chip.className = 'part-chip';
      chip.innerHTML = `<span class="pc-idx">${String(i + 1).padStart(2, '0')}</span><span class="pc-txt">${ESC(pts[i].data.name.split('（')[0])}</span>`;
      chip.addEventListener('pointerenter', () => { this.hoverIndex = i; });
      chip.addEventListener('pointerleave', () => { if (this.hoverIndex === i) this.hoverIndex = -1; });
      this.layer.appendChild(chip);
      this._chips.push(chip);
    }
    return pts.length > 0;
  }

  update(nowSec) {
    if (!this.enabled || !this.probeId) {
      this.layer.style.display = 'none';
      this.tooltip.style.display = 'none';
      this._dotGroup.visible = false;
      this._ring.visible = false;
      return;
    }
    const app = this.app;
    //  spacecraft 模型必须仍在当前选中态（切到天体或关闭面板时自动退出）
    if (!app.selected || app.selected.kind !== 'spacecraft' || app.selected.id !== this.probeId) {
      this.disable();
      return;
    }
    const s = app.scene.spacecrafts.find(x => x.data.id === this.probeId);
    if (!s || !s.hasModel || !s.body || !s.group.visible) {
      // GLB 还没加载完：隐藏标注，保留右侧开关为开启态，加载完成后自动显示
      this.layer.style.display = 'none';
      this.tooltip.style.display = 'none';
      this._dotGroup.visible = false;
      this._ring.visible = false;
      return;
    }
    const key = `${s.data.id}:${Math.round((s.modelSpan || 0) * 1000)}:true`;
    if (this._builtKey !== key || !this._localPts || this._chips.length !== this._localPts.length) {
      if (!this._buildAnchors(s)) return;
    }

    const cam = app.scene.camera;
    const camPos = cam.position;
    cam.updateMatrixWorld();
    s.body.updateWorldMatrix(true, false);
    const gs = s.group.scale.x || 1;
    const W = window.innerWidth, H = window.innerHeight;
    // 右侧信息面板宽度：鼠标在面板上时不触发模型悬停
    const panel = document.getElementById('info-panel');
    const panelLeft = (panel && panel.classList.contains('open'))
      ? (panel.getBoundingClientRect().left) : W + 9999;

    const modelCenterWorld = s.body.localToWorld(this._bodyOriginLocal || new THREE.Vector3());
    if (!this._bodyOriginLocal) this._bodyOriginLocal = new THREE.Vector3();
    const centerW = modelCenterWorld;
    const camRight = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const camUp = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);

    // 组装屏幕投影
    const items = [];
    for (let i = 0; i < this._localPts.length; i++) {
      const entry = this._localPts[i];
      const wp = s.body.localToWorld(entry.local.clone());
      const distCam = camPos.distanceTo(wp);
      const perPx = 2 * distCam * Math.tan((cam.fov * Math.PI / 180) / 2) / Math.max(1, H);
      const pr = wp.clone().project(cam);
      if (pr.z > 1 || pr.z < -1) continue;
      const sx = (pr.x * 0.5 + 0.5) * W;
      const sy = (-pr.y * 0.5 + 0.5) * H;
      if (sx < -40 || sy < -40 || sx > W + 40 || sy > H + 40) continue;

      // 前后半空间判定（让背面标签变淡）
      const outward = wp.clone().sub(centerW);
      const toCam = camPos.clone().sub(wp);
      const backSide = outward.lengthSq() > 1e-12 && outward.dot(toCam) < 0;

      // 被行星遮挡时不显示小圆点/标签，也不拾取
      const occluded = s.landedSurface ? false : app.scene._isOccluded(wp, 0);
      items.push({ i, wp, distCam, perPx, sx, sy, backSide, occluded, rWorld: this._localR[i] * gs });
    }

    this.layer.style.display = 'block';
    this._dotGroup.visible = true;

    // 指针悬停拾取：1) 射线穿碰撞球；2) 屏幕距离 < 30px。选离相机最近者。
    let hover = -1;
    if (this.pointer.inside && (this.pointer.x + (app.scene.renderer.domElement.getBoundingClientRect().left || 0)) < panelLeft - 8) {
      const rect = app.scene.renderer.domElement.getBoundingClientRect();
      const ndcX = ((this.pointer.x + rect.left) / window.innerWidth) * 2 - 1;
      const ndcY = -(((this.pointer.y + rect.top) / window.innerHeight) * 2 - 1);
      this._ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), cam);
      let bestDist = Infinity;
      const bestScreen = [];
      for (const it of items) {
        if (it.occluded) continue;
        const rayDistSq = this._ray.ray.distanceSqToPoint(it.wp);
        const rayHit = rayDistSq <= (it.rWorld * it.rWorld);
        const dsPx = Math.hypot(it.sx - this.pointer.x, it.sy - this.pointer.y);
        if (rayHit || dsPx < 30) {
          const score = it.distCam * (rayHit ? 1 : 1.35);
          if (score < bestDist) { bestDist = score; hover = it.i; }
          bestScreen.push(it.i);
        }
      }
    }
    this.hoverIndex = hover;

    // 决定高亮索引（列表点击高亮 > 列表悬停 > 模型悬停）
    const nowMs = performance.now();
    if (this.selectedIndex >= 0 && nowMs > this._selectedUntil && this._listHoverIndex < 0) {
      // 保留选中高亮 6 秒后清除
      if (this.hoverIndex < 0) this.selectedIndex = -1;
    }
    let hi = hover;
    if (hi < 0 && this._listHoverIndex >= 0 && nowMs <= this._listHoverUntil + 400) hi = this._listHoverIndex;
    if (hi < 0 && this.selectedIndex >= 0) hi = this.selectedIndex;

    // 摆放 3D 小圆点与 HTML 标签：围绕模型屏幕中心呈放射状环形排布，
    // 按角度均匀推开，避免标签堆在模型中央互相压盖。
    const visible = [];
    let svgLines = '';
    const positions = {};
    for (const it of items) {
      const dot = this._markers[it.i];
      const chip = this._chips[it.i];
      if (!dot || !chip) continue;
      const isHot = (it.i === hi || it.i === this.hoverIndex);
      dot.visible = !it.occluded && (it.sx > -30 && it.sy > -30 && it.sx < W + 30 && it.sy < H + 30);
      dot.material = isHot ? this._dotHotMat : (it.backSide ? this._dotBackMat : this._dotMat);
      dot.position.copy(it.wp);
      const dotPx = isHot ? 6.5 : 4.2;
      dot.scale.setScalar(Math.max(1e-7, it.perPx * dotPx));
      dot.renderOrder = isHot ? 999 : 995;
      if (it.occluded) { chip.style.display = 'none'; continue; }
      chip.style.display = 'flex';
      chip.classList.toggle('is-back', it.backSide && !isHot);
      chip.classList.toggle('hovered', isHot);
      visible.push(it);
    }

    const originWorld = s.body.localToWorld(new THREE.Vector3());
    const cPr = originWorld.clone().project(cam);
    const mcx = (cPr.x * 0.5 + 0.5) * W;
    const mcy = (-cPr.y * 0.5 + 0.5) * H;
    const distCenter = Math.max(1, camPos.distanceTo(originWorld));
    const perPxCenter = 2 * distCenter * Math.tan((cam.fov * Math.PI / 180) / 2) / Math.max(1, H);
    const modelRpx = Math.min(210, Math.max(40, (s.modelSpan || 3) * gs / (2 * perPxCenter)));
    const ringR = modelRpx + 26;
    const sub = document.getElementById('nav-sub');
    const navRight = (sub && !sub.hidden) ? sub.getBoundingClientRect().right : 118;
    const leftBound = Math.max(118, navRight + 12);
    const rightBound = Math.min(panelLeft - 12, W - 12);
    const minX = leftBound + 196, maxX = Math.max(minX + 20, rightBound - 206);
    const minAng = Math.min(0.44, (Math.PI * 2) / Math.max(1, visible.length));
    const byAngle = visible.map(it => {
      const d = Math.hypot(it.sx - mcx, it.sy - mcy);
      return { it, ang: d < 5 ? (it.i * 2.399963) : Math.atan2(it.sy - mcy, it.sx - mcx) };
    }).sort((a, b) => a.ang - b.ang);
    let lastAng = -999;
    for (const { it, ang } of byAngle) {
      let a = ang;
      if (lastAng > -900 && a - lastAng < minAng) a = lastAng + minAng;
      lastAng = a;
      const ca = Math.cos(a), sa = Math.sin(a);
      let lx = mcx + ca * ringR;
      let ly = mcy + sa * ringR * 0.76;
      lx = Math.max(minX, Math.min(maxX, lx));
      ly = Math.max(64, Math.min(H - 64, ly));
      positions[it.i] = {
        lx, ly, cx: lx, cy: ly, x: it.sx, y: it.sy, distCam: it.distCam,
        backSide: it.backSide, side: ca >= 0 ? 1 : -1,
      };
    }
    // 竖直方向去重叠：避免夹紧到可见区后多个标签叠在一起
    const vertical = visible.map(it => positions[it.i]).sort((a, b) => a.cy - b.cy);
    for (let i = 1; i < vertical.length; i++) {
      const p = vertical[i], q = vertical[i - 1];
      if (Math.abs(p.cx - q.cx) < 205 && p.cy - q.cy < 27) p.cy = q.cy + 27;
    }
    for (const p of vertical) {
      if (p.cy > H - 62) p.cy = H - 62;
    }

    for (const it of visible) {
      const p = positions[it.i];
      const chip = this._chips[it.i];
      const useLeft = p.side < 0;
      chip.style.transform = useLeft
        ? `translate(${Math.round(p.cx - 10)}px, ${Math.round(p.cy)}px) translate(-100%, -50%)`
        : `translate(${Math.round(p.cx + 10)}px, ${Math.round(p.cy)}px) translate(0, -50%)`;
      const ex = useLeft ? p.cx - 10 : p.cx + 10;
      const ey = p.cy;
      const col = (it.i === hi || it.i === this.hoverIndex) ? '#ffc857'
        : (it.backSide ? 'rgba(110,200,255,0.28)' : 'rgba(77,226,255,0.65)');
      svgLines += `<line x1="${p.x.toFixed(1)}" y1="${p.y.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}" stroke="${col}" stroke-width="1.2"/>`;
    }
    this.svg.innerHTML = svgLines;

    // 高亮光环（位于高亮部件中心，面向相机，脉冲）
    if (hi >= 0) {
      const hp = items.find(x => x.i === hi);
      if (hp) {
        this._ring.visible = true;
        this._ring.position.copy(hp.wp);
        this._ring.quaternion.copy(cam.quaternion);
        const pulse = 1 + Math.sin(nowSec * 6) * 0.18;
        const rPx = 20 + Math.min(26, (hp.rWorld / hp.perPx) * 0.45);
        this._ring.scale.setScalar(hp.perPx * rPx * pulse);
      } else {
        this._ring.visible = false;
      }
    } else {
      this._ring.visible = false;
    }

    // Tooltip：模型悬停跟随鼠标；列表点击高亮时贴在部件屏幕坐标旁
    if (hover >= 0) {
      const part = this._localPts[hover].data;
      this.tooltip.innerHTML = `
        <div class="ptt-title"><span class="ptt-dot"></span>${ESC(part.name)}</div>
        <div class="ptt-brief">${ESC(part.brief)}</div>
        <div class="ptt-innov"><b>★ 创新 / 代表技术</b>${ESC(part.innov)}</div>`;
      this.tooltip.style.display = 'block';
      const tw = Math.min(340, window.innerWidth - 20);
      this.tooltip.style.maxWidth = `${tw}px`;
      const tb = this.tooltip.getBoundingClientRect();
      const rect = app.scene.renderer.domElement.getBoundingClientRect();
      let tx = this.pointer.x + rect.left + 18;
      let ty = this.pointer.y + rect.top + 18;
      if (tx + tb.width > Math.min(W - 8, panelLeft - 12)) tx = this.pointer.x + rect.left - tb.width - 18;
      if (ty + tb.height > H - 8) ty = H - tb.height - 10;
      tx = Math.max(8, tx); ty = Math.max(8, ty);
      this.tooltip.style.left = `${Math.round(tx)}px`;
      this.tooltip.style.top = `${Math.round(ty)}px`;
      this._syncListActiveClasses();
    } else if (hi >= 0 && positions[hi]) {
      const part = this._localPts[hi].data;
      this.tooltip.innerHTML = `
        <div class="ptt-title"><span class="ptt-dot"></span>${ESC(part.name)}</div>
        <div class="ptt-brief">${ESC(part.brief)}</div>
        <div class="ptt-innov"><b>★ 创新 / 代表技术</b>${ESC(part.innov)}</div>`;
      this.tooltip.style.display = 'block';
      const tb = this.tooltip.getBoundingClientRect();
      let tx = positions[hi].cx + 150;
      let ty = positions[hi].cy - tb.height * 0.5;
      if (tx + tb.width > Math.min(W - 10, panelLeft - 12)) tx = positions[hi].cx - tb.width - 150;
      tx = Math.max(10, tx);
      ty = Math.max(70, Math.min(H - tb.height - 12, ty));
      this.tooltip.style.left = `${Math.round(tx)}px`;
      this.tooltip.style.top = `${Math.round(ty)}px`;
      this._syncListActiveClasses();
    } else {
      this.tooltip.style.display = 'none';
      this._syncListActiveClasses();
    }
  }
}
