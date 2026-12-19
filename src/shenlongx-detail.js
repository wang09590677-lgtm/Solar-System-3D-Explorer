/**
 * 神龙X 高精度机构 / 特效继承层
 *
 * 本模块**逐段继承**自独立调试页 tools/shenlongx_template_dev.html：
 *   · tuneMaterials：原 PBR 材质调校（MLI / 桁架 / 太阳翼 / 白机械臂）+ PMREM 环境反射
 *   · buildFx：GLB 内真实喷口坐标的双层主发动机羽流、16 组姿控喷流、辉光与点光源
 *   · 机械臂回收/展开：4 阶段时序 + 机身蒙皮开真舱口 + 机背表皮双开门 + 舱内 PBR 细节
 *   · 能源舱分离/对接 + 太阳翼 fold / alpha
 *
 * 唯一**不继承**的是原调试页的 3 全向摇杆：主场景沿用用户认可的 4 滑杆绝对角度控制。
 * 动画期间 armPose 由时序接管，结束后继续由滑杆控制。
 */
import * as THREE from 'three';

export const ARM_DEPLOY = [[0, 0], [0, 0], [0, 0], [42, 0], [-30, 0], [0, 0], [0, 0]];
export const STOW_STEPS = [
  { label: '舱门左右打开', dur: 1.2 },
  { label: '关节归零竖直', dur: 1.2 },
  { label: '躺倒进入机体', dur: 1.6 },
  { label: '舱门左右合拢', dur: 1.2 },
];
const ION_GROUPS = ['PX', 'NX', 'PY', 'NY'];
const BAY_Z0 = -3.55, BAY_Z1 = 2.95;
const BAY_FLOOR_TOP = 0.34;
const DEG = Math.PI / 180;
const clamp = THREE.MathUtils.clamp;

function setColorSpace(t) {
  if (THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace;
  else t.encoding = THREE.sRGBEncoding;
  return t;
}

/* ─────────────── 原调试页环境贴图（只给飞船材质用，不影响行星） ─────────────── */
export function makeShipEnv(renderer) {
  const faces = [];
  for (let i = 0; i < 6; i++) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const x = c.getContext('2d');
    x.fillStyle = '#020407'; x.fillRect(0, 0, 256, 256);
    if (i === 1 || i === 2) {
      const g = x.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, '#020407'); g.addColorStop(.5, '#172b43'); g.addColorStop(1, '#507da5');
      x.fillStyle = g; x.fillRect(0, 0, 256, 256);
    }
    if (i === 0) {
      const g = x.createRadialGradient(95, 80, 1, 95, 80, 82);
      g.addColorStop(0, 'rgba(255,248,226,1)'); g.addColorStop(.08, 'rgba(255,232,188,.8)');
      g.addColorStop(.35, 'rgba(150,165,183,.16)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.fillRect(0, 0, 256, 256);
    }
    faces.push(c);
  }
  const cube = new THREE.CubeTexture(faces);
  cube.needsUpdate = true;
  setColorSpace(cube);
  const pm = new THREE.PMREMGenerator(renderer);
  if (pm.compileCubemapShader) pm.compileCubemapShader();
  const env = pm.fromCubemap(cube);
  cube.dispose(); pm.dispose();
  return env.texture;
}

/* ─────────────── 舱内 PBR 贴图库（原样继承） ─────────────── */
const BAYTX = {};
function _bcv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function _btex(c, srgb, rep, aniso) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) setColorSpace(t);
  if (rep !== false) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso || 8;
  return t;
}
function _bNormal(hc, str) {
  const w = hc.width, h = hc.height, sd = hc.getContext('2d').getImageData(0, 0, w, h).data;
  const out = _bcv(w, h), oc = out.getContext('2d'), im = oc.createImageData(w, h), d = im.data;
  const H = (x, y) => sd[(((y + h) % h) * w + ((x + w) % w)) * 4];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) / 255 * str, dy = (H(x, y + 1) - H(x, y - 1)) / 255 * str;
    const nx = -dx, ny = dy, nz = 1, l = Math.sqrt(nx * nx + ny * ny + nz * nz), i = (y * w + x) * 4;
    d[i] = (nx / l * .5 + .5) * 255; d[i + 1] = (ny / l * .5 + .5) * 255;
    d[i + 2] = (nz / l * .5 + .5) * 255; d[i + 3] = 255;
  }
  oc.putImageData(im, 0, 0); return out;
}
function _cbox(w, h, d, c, dens, uo, vo) {
  const hx = w / 2, hy = h / 2, hz = d / 2;
  c = Math.max(0.0004, Math.min(c, hx * .48, hy * .48, hz * .48));
  const P = [], N = [], U = [], I = [];
  const push = (v, n) => {
    P.push(v[0], v[1], v[2]); N.push(n[0], n[1], n[2]);
    const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
    let u, w2;
    if (ax >= ay && ax >= az) { u = v[2]; w2 = v[1]; }
    else if (ay >= az) { u = v[0]; w2 = v[2]; }
    else { u = v[0]; w2 = v[1]; }
    U.push(u * dens + uo, w2 * dens + vo);
  };
  const quad = (a, b, c2, d2, n) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d2[0] - a[0], vy = d2[1] - a[1], vz = d2[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, i0 = P.length / 3;
    if (nx * n[0] + ny * n[1] + nz * n[2] >= 0) [a, b, c2, d2].forEach(v => push(v, n));
    else [a, d2, c2, b].forEach(v => push(v, n));
    I.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
  };
  const tri = (a, b, c2, n) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c2[0] - a[0], vy = c2[1] - a[1], vz = c2[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, i0 = P.length / 3;
    if (nx * n[0] + ny * n[1] + nz * n[2] >= 0) [a, b, c2].forEach(v => push(v, n));
    else [a, c2, b].forEach(v => push(v, n));
    I.push(i0, i0 + 1, i0 + 2);
  };
  const ix = hx - c, iy = hy - c, iz = hz - c, r2 = Math.SQRT1_2, r3 = 1 / Math.sqrt(3);
  for (const s of [1, -1]) {
    quad([s * hx, -iy, -iz], [s * hx, iy, -iz], [s * hx, iy, iz], [s * hx, -iy, iz], [s, 0, 0]);
    quad([-ix, s * hy, -iz], [ix, s * hy, -iz], [ix, s * hy, iz], [-ix, s * hy, iz], [0, s, 0]);
    quad([-ix, -iy, s * hz], [ix, -iy, s * hz], [ix, iy, s * hz], [-ix, iy, s * hz], [0, 0, s]);
  }
  for (const s1 of [1, -1]) for (const s2 of [1, -1]) {
    quad([-ix, s1 * hy, s2 * iz], [ix, s1 * hy, s2 * iz], [ix, s1 * iy, s2 * hz], [-ix, s1 * iy, s2 * hz], [0, s1 * r2, s2 * r2]);
    quad([s1 * hx, -iy, s2 * iz], [s1 * hx, iy, s2 * iz], [s1 * ix, iy, s2 * hz], [s1 * ix, -iy, s2 * hz], [s1 * r2, 0, s2 * r2]);
    quad([s1 * hx, s2 * iy, -iz], [s1 * hx, s2 * iy, iz], [s1 * ix, s2 * hy, iz], [s1 * ix, s2 * hy, -iz], [s1 * r2, s2 * r2, 0]);
  }
  for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1])
    tri([sx * hx, sy * iy, sz * iz], [sx * ix, sy * hy, sz * iz], [sx * ix, sy * iy, sz * hz], [sx * r3, sy * r3, sz * r3]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setIndex(I); return g;
}
function _mergeGeos(list) {
  const gs = list.map(g => g.index ? g.toNonIndexed() : g);
  let n = 0; for (const g of gs) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), Nn = new Float32Array(n * 3), U = new Float32Array(n * 2);
  let o = 0;
  for (const g of gs) {
    const c = g.attributes.position.count;
    P.set(g.attributes.position.array, o * 3);
    Nn.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) U.set(g.attributes.uv.array, o * 2);
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(P, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(Nn, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  return out;
}
class _Batch {
  constructor() { this.m = new Map(); }
  add(geo, mat, pos, rot) {
    const mx = new THREE.Matrix4();
    if (rot) mx.makeRotationFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]));
    mx.setPosition(pos[0], pos[1], pos[2]); geo.applyMatrix4(mx);
    let a = this.m.get(mat); if (!a) { a = []; this.m.set(mat, a); } a.push(geo); return geo;
  }
  build(parent) {
    let n = 0;
    for (const [mat, list] of this.m) {
      const mesh = new THREE.Mesh(_mergeGeos(list), mat);
      mesh.userData.isBayInner = true;
      mesh.castShadow = false; mesh.receiveShadow = false; mesh.frustumCulled = true;
      parent.add(mesh); n++;
      list.forEach(g => g.dispose());
    }
    return n;
  }
}
function bayTextures(ANISO) {
  if (BAYTX.done) return BAYTX;
  let s = 20261212; const R = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const S = 256;
  const grain = (x, amt) => {
    const im = x.getImageData(0, 0, S, S), d = im.data;
    for (let i = 0; i < d.length; i += 4) { const n = (R() * 2 - 1) * amt; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    x.putImageData(im, 0, 0);
  };
  const wrap = (fn) => { for (const ox of [0, -S, S]) for (const oy of [0, -S, S]) fn(ox, oy); };
  const blob = (x, cx, cy, r, rgb, a) => wrap((ox, oy) => {
    const g = x.createRadialGradient(cx + ox, cy + oy, 0, cx + ox, cy + oy, r);
    g.addColorStop(0, `rgba(${rgb},${a})`); g.addColorStop(1, `rgba(${rgb},0)`);
    x.fillStyle = g; x.fillRect(cx + ox - r, cy + oy - r, r * 2, r * 2);
  });
  const streak = (x, n, aMax, horiz) => {
    for (let i = 0; i < n; i++) {
      const p = (R() * S) | 0, q = (R() * S) | 0, l = 18 + R() * S * .9, a = .02 + R() * aMax;
      x.fillStyle = (R() < .5 ? 'rgba(255,255,255,' : 'rgba(0,0,0,') + a.toFixed(3) + ')';
      if (horiz) wrap(ox => x.fillRect(p + ox, q, l, 1));
      else wrap((ox, oy) => x.fillRect(q, p + oy, 1, l));
    }
  };
  const scratch = (x, n, a) => {
    x.lineWidth = 1;
    for (let i = 0; i < n; i++) {
      const x0 = R() * S, y0 = R() * S, an = R() * 6.283, l = 6 + R() * 30;
      x.strokeStyle = 'rgba(255,255,255,' + (a * R()).toFixed(3) + ')';
      wrap((ox, oy) => {
        x.beginPath(); x.moveTo(x0 + ox, y0 + oy);
        x.lineTo(x0 + ox + Math.cos(an) * l, y0 + oy + Math.sin(an) * l); x.stroke();
      });
    }
  };
  const ormNoise = (ox, amt) => {
    const im = ox.getImageData(0, 0, S, S), d = im.data;
    for (let i = 0; i < d.length; i += 4) d[i + 1] += (R() * 2 - 1) * amt;
    ox.putImageData(im, 0, 0);
  };
  const mk = (base, rough, metal, nstr, paint) => {
    const c = _bcv(S, S), x = c.getContext('2d'); x.fillStyle = base; x.fillRect(0, 0, S, S);
    const hc = _bcv(S, S), hx = hc.getContext('2d'); hx.fillStyle = '#808080'; hx.fillRect(0, 0, S, S);
    const oc = _bcv(S, S), ox = oc.getContext('2d');
    ox.fillStyle = `rgb(0,${Math.round(rough * 255)},${Math.round(metal * 255)})`; ox.fillRect(0, 0, S, S);
    if (paint) paint(x, hx, ox);
    return { map: _btex(c, true, true, ANISO), normalMap: _btex(_bNormal(hc, nstr), false, true, ANISO), orm: _btex(oc, false, true, ANISO) };
  };
  BAYTX.alu = mk('#b6bdc5', .36, 1, .8, (x, hx, ox) => {
    streak(x, 700, .045, true); streak(hx, 500, .16, true);
    for (let i = 0; i < 10; i++) blob(x, R() * S, R() * S, 20 + R() * 50, '0,0,0', .05);
    grain(x, 4); ormNoise(ox, 10);
  });
  BAYTX.aluDark = mk('#3b434c', .42, .9, .8, (x, hx, ox) => {
    streak(x, 500, .035, true); streak(hx, 400, .14, true);
    for (let i = 0; i < 8; i++) blob(x, R() * S, R() * S, 20 + R() * 50, '0,0,0', .07);
    grain(x, 5); ormNoise(ox, 10);
  });
  BAYTX.steel = mk('#cfd3d8', .26, 1, .6, (x, hx, ox) => {
    streak(x, 500, .04, true); streak(hx, 350, .12, true); grain(x, 3); ormNoise(ox, 9);
  });
  BAYTX.copper = mk('#b56a3c', .34, 1, .7, (x, hx, ox) => {
    streak(x, 400, .04, true); streak(hx, 300, .13, true);
    for (let i = 0; i < 12; i++) blob(x, R() * S, R() * S, 14 + R() * 40, '40,70,50', .10);
    grain(x, 4); ormNoise(ox, 12);
  });
  BAYTX.foil = mk('#c9a227', .28, 1, 5, (x, hx, ox) => {
    for (let i = 0; i < 300; i++) {
      const cx = R() * S, cy = R() * S, r = 8 + R() * 34, n = 3 + ((R() * 3) | 0), a0 = R() * 6.283, pts = [];
      for (let k = 0; k < n; k++) { const a = a0 + k * 6.283 / n, rr = r * (.5 + R() * .7); pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]); }
      const g = Math.round(60 + R() * 170);
      wrap((ox, oy) => {
        hx.fillStyle = `rgb(${g},${g},${g})`; hx.beginPath();
        pts.forEach((p, k) => k ? hx.lineTo(p[0] + ox, p[1] + oy) : hx.moveTo(p[0] + ox, p[1] + oy));
        hx.closePath(); hx.fill();
      });
      const col = R() < .5 ? 'rgba(255,226,140,' : 'rgba(96,62,6,', al = (.05 + R() * .12).toFixed(3);
      wrap((ox, oy) => {
        x.fillStyle = col + al + ')'; x.beginPath();
        pts.forEach((p, k) => k ? x.lineTo(p[0] + ox, p[1] + oy) : x.moveTo(p[0] + ox, p[1] + oy));
        x.closePath(); x.fill();
      });
    }
    grain(hx, 10); grain(x, 6); ormNoise(ox, 40);
  });
  const paint = (base, rough) => mk(base, rough, .04, 1.0, (x, hx, ox) => {
    grain(x, 6); grain(hx, 10);
    for (let i = 0; i < 9; i++) blob(x, R() * S, R() * S, 25 + R() * 60, '70,58,40', .05);
    scratch(x, 24, .14); ormNoise(ox, 14);
  });
  BAYTX.pW = paint('#d9d8d2', .55); BAYTX.pG = paint('#6c7b70', .6); BAYTX.pB = paint('#b9b39f', .62);
  BAYTX.pD = paint('#4a525b', .55); BAYTX.pO = paint('#b06a2c', .6); BAYTX.pL = paint('#9aa3ad', .5);
  BAYTX.cloth = mk('#d8d4c8', .92, 0, 1.3, (x, hx, ox) => {
    for (let i = 0; i < S; i += 4) {
      x.fillStyle = 'rgba(0,0,0,.035)'; x.fillRect(i, 0, 1, S); x.fillRect(0, i, S, 1);
      hx.fillStyle = (i % 8) ? '#787878' : '#888888'; hx.fillRect(i, 0, 1, S);
      hx.fillStyle = (i % 8) ? '#888888' : '#787878'; hx.fillRect(0, i, S, 1);
    }
    grain(x, 5); ormNoise(ox, 10);
  });
  BAYTX.deck = mk('#2f353c', .62, .75, 1.5, (x, hx, ox) => {
    for (let j = 0; j < S; j += 32) for (let i = 0; i < S; i += 32) {
      const o = ((i + j) / 32) % 2;
      for (const [cc, st] of [[x, 'rgba(255,255,255,.045)'], [hx, '#9c9c9c']]) {
        cc.save(); cc.translate(i + 16, j + 16); cc.rotate(o ? .785 : -.785);
        cc.fillStyle = st; cc.beginPath(); cc.ellipse(0, 0, 10, 3.2, 0, 0, 6.283); cc.fill(); cc.restore();
      }
    }
    grain(x, 5); ormNoise(ox, 12);
  });
  BAYTX.pcb = mk('#0d3a24', .5, .15, 2, (x, hx, ox) => {
    x.strokeStyle = '#1c6e42'; hx.strokeStyle = '#9a9a9a'; x.lineWidth = 2; hx.lineWidth = 2;
    for (let i = 0; i < 70; i++) {
      const x0 = (R() * S) | 0, y0 = (R() * S) | 0, l = 10 + R() * 60, dv = R() < .5;
      for (const cc of [x, hx]) {
        cc.beginPath(); cc.moveTo(x0, y0);
        if (dv) { cc.lineTo(x0 + l, y0); cc.lineTo(x0 + l + 12, y0 + 12); }
        else { cc.lineTo(x0, y0 + l); cc.lineTo(x0 + 12, y0 + l + 12); }
        cc.stroke();
      }
    }
    for (let i = 0; i < 16; i++) {
      const cx = (R() * S) | 0, cy = (R() * S) | 0, w = 10 + R() * 22, h = 8 + R() * 16;
      x.fillStyle = '#141518'; x.fillRect(cx, cy, w, h);
      hx.fillStyle = '#c8c8c8'; hx.fillRect(cx, cy, w, h);
      x.fillStyle = '#c9ccd2';
      for (let k = 0; k < w; k += 3) { x.fillRect(cx + k, cy - 2, 1.4, 2); x.fillRect(cx + k, cy + h, 1.4, 2); }
    }
    for (let i = 0; i < 40; i++) {
      const cx = (R() * S) | 0, cy = (R() * S) | 0;
      x.fillStyle = '#c9a227'; x.beginPath(); x.arc(cx, cy, 1.8, 0, 6.283); x.fill();
      hx.fillStyle = '#d0d0d0'; hx.beginPath(); hx.arc(cx, cy, 1.8, 0, 6.283); hx.fill();
    }
    x.fillStyle = 'rgba(235,235,235,.75)';
    for (let i = 0; i < 12; i++) x.fillRect((R() * S) | 0, (R() * S) | 0, 6 + R() * 10, 1.5);
    grain(x, 4);
  });
  BAYTX.kapton = mk('#c07a18', .3, .1, 2.2, (x, hx, ox) => {
    for (let i = 0; i < 40; i++) { const y = (R() * S) | 0; hx.fillStyle = R() < .5 ? '#909090' : '#707070'; hx.fillRect(0, y, S, 1 + ((R() * 2) | 0)); }
    grain(x, 5); ormNoise(ox, 18);
  });
  const mkScreen = (k) => {
    const c = _bcv(256, 160), x = c.getContext('2d');
    x.fillStyle = '#04121b'; x.fillRect(0, 0, 256, 160);
    x.strokeStyle = 'rgba(90,210,235,.16)'; x.lineWidth = 1;
    for (let i = 1; i < 8; i++) { x.beginPath(); x.moveTo(i * 32, 18); x.lineTo(i * 32, 160); x.stroke(); }
    for (let i = 1; i < 5; i++) { x.beginPath(); x.moveTo(0, 18 + i * 28); x.lineTo(256, 18 + i * 28); x.stroke(); }
    x.fillStyle = ['#0d3d52', '#12402a', '#4a3208', '#3d1240'][k]; x.fillRect(0, 0, 256, 18);
    x.fillStyle = ['#7fe9ff', '#8dffb0', '#ffd27f', '#f59bff'][k]; x.font = 'bold 11px monospace';
    x.fillText(['PWR BUS A', 'THERMAL LOOP', 'GNC / ATT', 'COMM LINK'][k], 7, 13);
    x.strokeStyle = ['#39d7e8', '#4fe07a', '#ffb44a', '#e86ad9'][k]; x.lineWidth = 2; x.beginPath();
    for (let i = 0; i <= 64; i++) {
      const px = i * 4, py = 78 + Math.sin(i * .35 + k) * 20 + Math.sin(i * .11 + k * 2) * 13 + (R() - .5) * 6;
      i ? x.lineTo(px, py) : x.moveTo(px, py);
    }
    x.stroke();
    for (let i = 0; i < 7; i++) {
      const h = 8 + R() * 40; x.fillStyle = ['#39d7e8', '#4fe07a', '#ffb44a', '#e86ad9'][(i + k) % 4];
      x.globalAlpha = .75; x.fillRect(180 + i * 10, 152 - h, 7, h); x.globalAlpha = 1;
    }
    x.fillStyle = 'rgba(160,230,245,.85)'; x.font = '9px monospace';
    ['NOMINAL 28.4V', 'TEMP +12.6 C', 'RATE 0.002', 'SNR 41.2 dB', 'MODE AUTO'].forEach((t, i) => x.fillText(t, 8, 32 + i * 12));
    return _btex(c, true, false, ANISO);
  };
  BAYTX.scr = [0, 1, 2, 3].map(mkScreen);
  const mkLabel = (txt, col) => {
    const c = _bcv(128, 48), x = c.getContext('2d');
    x.fillStyle = '#e8e8e2'; x.fillRect(0, 0, 128, 48); x.fillStyle = col; x.fillRect(0, 0, 128, 10);
    x.fillStyle = '#fff'; x.font = 'bold 8px monospace'; x.fillText('SHENLONG-X', 4, 8);
    x.fillStyle = '#15171a'; x.font = 'bold 13px monospace'; x.fillText(txt, 5, 27);
    x.font = '8px monospace'; x.fillText('SN 0' + (1000 + ((R() * 8999) | 0)), 5, 40);
    for (let i = 0; i < 24; i++) x.fillRect(78 + i * 2, 28, (i % 3 ? 1 : 2), 13);
    return _btex(c, true, false, ANISO);
  };
  BAYTX.lbl = [['PWR-01', '#c0392b'], ['AVN-2', '#2e7d5b'], ['THM-3', '#b7791f'], ['GNC-4', '#2b6cb0'], ['COM-5', '#7b3fa0'], ['HYD-6', '#4a5568']].map(a => mkLabel(a[0], a[1]));
  BAYTX.vent = (() => {
    const c = _bcv(128, 96), x = c.getContext('2d'); x.fillStyle = '#23282e'; x.fillRect(0, 0, 128, 96);
    for (let j = 0; j < 12; j++) for (let i = 0; i < 16; i++) { x.fillStyle = '#07090b'; x.beginPath(); x.arc(6 + i * 8, 6 + j * 8, 2.6, 0, 6.283); x.fill(); }
    x.strokeStyle = 'rgba(255,255,255,.08)'; x.strokeRect(1, 1, 126, 94); return _btex(c, true, false, ANISO);
  })();
  BAYTX.warn = (() => {
    const c = _bcv(64, 64), x = c.getContext('2d'); x.fillStyle = '#e0b020'; x.fillRect(0, 0, 64, 64); x.fillStyle = '#18191b';
    for (let i = -64; i < 128; i += 32) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i + 16, 0); x.lineTo(i + 80, 64); x.lineTo(i + 64, 64); x.closePath(); x.fill(); }
    return _btex(c, true, true, ANISO);
  })();
  const mkAO = (rev) => {
    const c = _bcv(64, 8), x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 64, 0);
    g.addColorStop(0, rev ? 'rgba(0,0,0,0)' : 'rgba(0,0,0,.85)');
    g.addColorStop(.4, 'rgba(0,0,0,.35)');
    g.addColorStop(1, rev ? 'rgba(0,0,0,.85)' : 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 8); return _btex(c, true, false, ANISO);
  };
  BAYTX.aoL = mkAO(false); BAYTX.aoR = mkAO(true);
  BAYTX.aoB = (() => {
    const c = _bcv(64, 64), x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 4, 32, 32, 32);
    g.addColorStop(0, 'rgba(0,0,0,.8)'); g.addColorStop(.6, 'rgba(0,0,0,.42)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64); return _btex(c, true, false, ANISO);
  })();
  BAYTX.done = true; return BAYTX;
}

/* ─────────────── 舱内细节（原样继承 8 个分区） ─────────────── */
function buildBayInterior(parent, ANISO) {
  const TX = bayTextures(ANISO);
  const IZ0 = BAY_Z0 + .10, IZ1 = BAY_Z1 - .10, ilz = IZ1 - IZ0, izc = (IZ0 + IZ1) / 2;
  const FLOOR = BAY_FLOOR_TOP + .055, FY = FLOOR + .006;
  const TOP = .725;
  const B = new _Batch();
  let seed = 90210; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = a => a[(rnd() * a.length) | 0];
  const DENS = 6;
  const std = (t, o = {}) => new THREE.MeshStandardMaterial({
    map: t.map, normalMap: t.normalMap, roughnessMap: t.orm, metalnessMap: t.orm,
    roughness: 1, metalness: 1, envMapIntensity: o.env ?? .85,
    normalScale: new THREE.Vector2(o.ns ?? 1, o.ns ?? 1),
    emissiveMap: t.map, emissive: 0xffffff, emissiveIntensity: o.em ?? .07,
  });
  const flat = (c, ro, me, ei) => new THREE.MeshStandardMaterial({ color: c, roughness: ro, metalness: me, envMapIntensity: .85, emissive: c, emissiveIntensity: ei ?? .08 });
  const dec = (t, o = {}) => new THREE.MeshStandardMaterial({
    map: t, roughness: o.r ?? .55, metalness: o.m ?? .05, envMapIntensity: .7,
    emissiveMap: t, emissive: 0xffffff, emissiveIntensity: o.em ?? .08,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const aoM = (t, op) => new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: op ?? 1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const M = {
    alu: std(TX.alu, { env: 1.0 }), aluDark: std(TX.aluDark, { env: .9 }), steel: std(TX.steel, { env: 1.15 }),
    copper: std(TX.copper, { env: 1.1 }), foil: std(TX.foil, { env: 1.25, ns: 1.3, em: .10 }), cloth: std(TX.cloth, { env: .5, em: .10 }),
    deck: std(TX.deck, { env: .8, em: .06 }), pcb: std(TX.pcb, { env: .7, em: .12 }), kapton: std(TX.kapton, { env: .9 }),
    pW: std(TX.pW), pG: std(TX.pG), pB: std(TX.pB), pD: std(TX.pD), pO: std(TX.pO), pL: std(TX.pL),
    dark: flat(0x1b1e22, .7, .3), rubber: flat(0x141618, .9, 0),
    cabR: flat(0xb3261e, .55, .05), cabY: flat(0xd6a516, .55, .05), cabB: flat(0x2456a6, .55, .05),
    cabO: flat(0xd9631a, .55, .05), cabG: flat(0x2f8f4e, .55, .05), cabW: flat(0xd8d8d2, .55, .05),
    brass: flat(0xc8a02c, .3, 1, .10), yellow: flat(0xe2b21c, .5, .2),
  };
  const PAINT = [M.pW, M.pG, M.pB, M.pD, M.pO, M.pL];
  const CAB = [M.cabR, M.cabY, M.cabB, M.cabO, M.cabG, M.cabW];
  const SCR = TX.scr.map(t => new THREE.MeshBasicMaterial({ map: t }));
  const LBL = TX.lbl.map(t => dec(t, { r: .6 }));
  const LED = [0x6ff0ff, 0x7dffa0, 0xffb44a, 0xff5a5a, 0xf0f4ff].map(c => new THREE.MeshBasicMaterial({ color: c }));
  const VENT = dec(TX.vent, { r: .7 }), WARN = dec(TX.warn, { r: .6 });
  const AOL = aoM(TX.aoL, .85), AOR = aoM(TX.aoR, .85), AOB = aoM(TX.aoB, .7);
  const cbox = (w, h, d, x, y, z, m, ch) => B.add(_cbox(w, h, d, ch ?? Math.min(w, h, d) * .14, DENS, rnd(), rnd()), m, [x, y, z], null);
  const cyl = (r, l, x, y, z, m, axis, seg) => {
    const g = new THREE.CylinderGeometry(r, r, l, seg || 14, 1, false), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 6.283 * r * DENS, uv.getY(i) * Math.min(l * DENS, 5));
    B.add(g, m, [x, y, z], axis === 'z' ? [Math.PI / 2, 0, 0] : axis === 'x' ? [0, 0, Math.PI / 2] : null);
  };
  const tube = (pts, r, m, seg, rad) => B.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], p[1], p[2]))), seg || 20, r, rad || 7, false), m, [0, 0, 0], null);
  const decal = (w, h, x, y, z, face, m, spin, rep) => {
    const g = new THREE.PlaneGeometry(w, h);
    if (rep) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w * rep, uv.getY(i) * h * rep); }
    if (face === 'up') { g.rotateX(-Math.PI / 2); if (spin) g.rotateY(spin); }
    else if (face === 'down') { g.rotateX(Math.PI / 2); if (spin) g.rotateY(spin); }
    else if (face === '+x') { g.rotateY(Math.PI / 2); if (spin) g.rotateX(spin); }
    else if (face === '-x') { g.rotateY(-Math.PI / 2); if (spin) g.rotateX(spin); }
    else if (face === '-z') { g.rotateY(Math.PI); if (spin) g.rotateZ(spin); }
    else if (spin) g.rotateZ(spin);
    B.add(g, m, [x, y, z], null);
  };
  for (let z = IZ0 + .02; z < IZ1 - .02; z += .63) {
    const len = Math.min(.626, IZ1 - .02 - z); if (len < .08) break;
    cbox(.74, .012, len, 0, FY - .006, z + len / 2, M.deck, .003);
  }
  for (let z = IZ0 + .65; z < IZ1 - .1; z += .63) cbox(.74, .004, .018, 0, FY + .001, z, M.alu, .001);
  for (const sx of [-1, 1]) cbox(.014, .030, ilz - .04, sx * .088, FY + .015, izc, M.alu, .003);
  cbox(.162, .004, ilz - .04, 0, FY + .002, izc, M.dark, .001);
  for (let i = 0; i < 6; i++) {
    const x0 = -.062 + i * .025, pts = [];
    for (let z = IZ0 + .06; z <= IZ1 - .06 + 1e-6; z += .42) pts.push([x0 + Math.sin(z * 3.1 + i) * .004, FY + .013 + Math.sin(z * 2.3 + i * 1.7) * .002, z]);
    tube(pts, .0085, CAB[i], 64, 7);
  }
  for (let z = IZ0 + .2; z < IZ1 - .1; z += .32) cbox(.170, .006, .014, 0, FY + .025, z, M.alu, .002);
  for (const sx of [-1, 1]) {
    cbox(.020, .014, ilz - .04, sx * .300, FY + .007, izc, M.alu, .003);
    decal(.016, ilz - .10, sx * .132, FY + .0012, izc, 'up', WARN, 0, 33);
  }
  const ribs = []; for (let z = IZ0 + .31; z < IZ1 - .1; z += .63) ribs.push(z);
  for (const sx of [-1, 1]) for (const z of ribs) cbox(.018, .24, .028, sx * .366, FY + .12, z, M.alu, .004);
  for (const sx of [-1, 1]) {
    for (let i = 0; i < ribs.length - 1; i++) {
      const z0 = ribs[i] + .020, z1 = ribs[i + 1] - .020, len = z1 - z0, kind = (i + (sx > 0 ? 1 : 0)) % 3;
      const strips = 2 + ((rnd() * 2) | 0);
      for (let k = 0; k < strips; k++) {
        const sl = len / strips, zs = z0 + sl * (k + .5), inset = .004 + rnd() * .008;
        if (kind === 0) cbox(.008, .23, sl - .006, sx * (.375 - inset), FY + .125, zs, M.foil, .002);
        else if (kind === 1) cbox(.008, .23, sl - .006, sx * (.375 - inset), FY + .125, zs, M.cloth, .002);
        else {
          cbox(.010, .11, sl - .006, sx * (.375 - inset), FY + .06, zs, M.foil, .002);
          cbox(.008, .11, sl - .006, sx * (.375 - inset - .002), FY + .175, zs, pick(PAINT), .002);
        }
        cbox(.004, .012, sl, sx * (.375 - inset - .006), FY + .245, zs, M.kapton, .001);
      }
      if (kind === 2) decal(.11, .034, sx * (.375 - .012), FY + .19, (z0 + z1) / 2, sx > 0 ? '-x' : '+x', pick(LBL), 0);
    }
    cbox(.034, .010, ilz - .06, sx * .348, .668, izc, M.alu, .003);
    cbox(.006, .028, ilz - .06, sx * .330, .682, izc, M.alu, .002);
    for (let i = 0; i < 5; i++) {
      const x0 = sx * (.337 + i * .0045), pts = [];
      for (let z = IZ0 + .08; z <= IZ1 - .08 + 1e-6; z += .45) pts.push([x0, .678 + Math.sin(z * 2.7 + i) * .002, z]);
      tube(pts, .0042, CAB[(i + (sx > 0 ? 2 : 0)) % 6], 48, 6);
    }
    for (let z = IZ0 + .25; z < IZ1 - .1; z += .5) cbox(.038, .012, .012, sx * .346, .684, z, M.dark, .002);
  }
  const PIPES = [[.612, .020, M.steel], [.545, .014, M.copper], [.486, .011, M.aluDark]];
  for (const sx of [-1, 1]) for (const [yy, rr, pm] of PIPES) {
    const px = sx * .330;
    cyl(rr, ilz - .06, px, yy, izc, pm, 'z', 18);
    for (let z = IZ0 + .30; z < IZ1 - .12; z += .84) {
      cyl(rr * 1.65, .014, px, yy, z, M.steel, 'z', 18);
      for (let b = 0; b < 6; b++) {
        const a = b * 1.047;
        cyl(.0035, .020, px + Math.cos(a) * rr * 1.32, yy + Math.sin(a) * rr * 1.32, z, M.brass, 'z', 6);
      }
      cbox(.030, rr * 3.2, .030, sx * .356, yy, z + .05, M.alu, .003);
    }
    if (yy < .6) for (let z = IZ0 + .62; z < IZ1 - .3; z += 1.68) {
      cbox(.046, rr * 2.6, .050, px, yy, z, M.aluDark, .006);
      cyl(.006, .050, px, yy + rr * 1.3 + .025, z, M.steel, 'y', 10);
      const tg = new THREE.TorusGeometry(.026, .0045, 8, 20); tg.rotateX(Math.PI / 2);
      B.add(tg, M.yellow, [px, yy + rr * 1.3 + .052, z], null);
    }
  }
  const boxes = [];
  for (let z = IZ0 + .26; z < IZ1 - .22; z += .50) {
    for (const sx of [-1, 1]) {
      const w = .105 + rnd() * .030, h = .095 + rnd() * .125, d = .30 + rnd() * .11;
      const bx = sx * (.152 + w / 2 + rnd() * .010), by = FY + h / 2, top = by + h / 2;
      cbox(w, h, d, bx, by, z, pick(PAINT), .006);
      cbox(w - .012, .004, d - .012, bx, top + .001, z, M.aluDark, .001);
      const ty = top + .0035;
      for (const dx of [-1, 1]) for (const dz of [-1, 1]) cyl(.0042, .004, bx + dx * (w / 2 - .011), ty + .001, z + dz * (d / 2 - .011), M.steel, 'y', 8);
      decal(w * .52, .026, bx, ty + .0005, z - d * .30, 'up', pick(LBL), 0);
      if (rnd() < .72) {
        const sw = w * .60, sh = Math.min(.062, d * .28);
        cbox(sw + .010, .005, sh + .010, bx, ty, z - d * .03, M.dark, .001);
        decal(sw, sh, bx, ty + .0032, z - d * .03, 'up', pick(SCR), 0);
      }
      const nl = 3 + ((rnd() * 4) | 0);
      for (let l = 0; l < nl; l++) cbox(.008, .004, .010, bx - w * .30 + l * (w * .60 / nl), ty + .001, z + d * .28, pick(LED), .001);
      const nb = 2 + ((rnd() * 3) | 0);
      for (let b = 0; b < nb; b++) cbox(.013, .006, .013, bx - w * .26 + b * (w * .52 / Math.max(1, nb - 1)), ty + .002, z + d * .16, pick(PAINT), .002);
      decal(d * .52, h * .46, bx - sx * (w / 2 + .0012), by, z, sx > 0 ? '-x' : '+x', VENT, 0);
      for (const dz of [-1, 1]) cbox(.006, .008, .060, bx + sx * (w / 2 - .004), top + .007, z + dz * (d * .30), M.alu, .002);
      if (rnd() < .8) {
        const cx = bx + sx * (w * .22), cz = z + d * .40;
        cyl(.010, .016, cx, ty + .008, cz, M.steel, 'y', 12);
        cyl(.0125, .006, cx, ty + .017, cz, M.brass, 'y', 12);
        tube([[cx, ty + .018, cz], [cx + sx * .02, ty + .05, cz + .03], [sx * .30, .50, cz + .07], [sx * .322, .545, cz + .10]], .0042, pick(CAB), 16, 6);
      }
      if (top + .070 < TOP && rnd() < .5) {
        const h2 = .035 + rnd() * .03, w2 = w * .62, d2 = d * .36, z2 = z + (rnd() - .5) * d * .3;
        cbox(w2, h2, d2, bx, top + h2 / 2 + .004, z2, pick(PAINT), .004);
        decal(w2 * .7, d2 * .5, bx, top + h2 + .0048, z2, 'up', pick(SCR), 0);
      }
      decal(Math.min(w * .8, .09), Math.min(h * .4, .05), bx - sx * (w / 2 + .0012), by + h * .2, z - d * .2, sx > 0 ? '-x' : '+x', pick(LBL), 0);
      boxes.push({ bx, sx, z, w, h, d, top });
    }
  }
  for (const [zz, face] of [[IZ0 + .031, '+z'], [IZ1 - .031, '-z']]) {
    for (let i = 0; i < 4; i++) {
      const x = -.27 + i * .18;
      cbox(.168, .25, .010, x, FY + .135, zz, M.foil, .002);
      cbox(.170, .010, .012, x, FY + .262, zz + (face === '+z' ? .004 : -.004), M.kapton, .001);
    }
    cbox(.20, .12, .012, 0, FY + .15, zz + (face === '+z' ? .012 : -.012), M.aluDark, .003);
    decal(.16, .05, 0, FY + .17, zz + (face === '+z' ? .0185 : -.0185), face, pick(LBL), 0);
    for (let i = 0; i < 5; i++) cyl(.008, .012, -.07 + i * .035, FY + .11, zz + (face === '+z' ? .018 : -.018), M.steel, 'z', 10);
  }
  for (const sx of [-1, 1]) {
    cyl(.006, ilz - .10, sx * .352, .712, izc, M.yellow, 'z', 10);
    for (let z = IZ0 + .15; z < IZ1 - .05; z += .55) cbox(.014, .012, .020, sx * .362, .712, z, M.yellow, .002);
    for (let z = IZ0 + .10; z < IZ1 - .06; z += .30) cbox(.008, .010, .085, sx * .370, .700, z, pick(LED), .001);
  }
  for (const sx of [-1, 1]) decal(.085, ilz - .02, sx * .3325, FY + .0018, izc, 'up', sx > 0 ? AOR : AOL, 0);
  decal(.085, .74, 0, FY + .0018, IZ0 + .068, 'up', AOR, Math.PI / 2);
  decal(.085, .74, 0, FY + .0018, IZ1 - .068, 'up', AOL, Math.PI / 2);
  for (const b of boxes) decal(b.w * 1.55, b.d * 1.35, b.bx, FY + .0016, b.z, 'up', AOB, 0);
  const lights = [];
  for (const z of [IZ0 + 1.1, izc, IZ1 - 1.1]) {
    const pl = new THREE.PointLight(0xfff1dc, .055, 1.7, 2);
    pl.position.set(0, .69, z); parent.add(pl); lights.push(pl);
  }
  const meshes = B.build(parent);
  return { meshes, lights, boxes: boxes.length };
}

/* ─────────────── 主类 ─────────────── */
const FX_VERT = `varying vec2 vUv;varying vec3 vN;varying vec3 vW;void main(){vUv=uv;vN=normalize(mat3(modelMatrix)*normal);vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`;
const FX_FRAG = `uniform vec3 uColor;uniform float uPower;uniform float uTime;uniform float uFall;varying vec2 vUv;varying vec3 vN;varying vec3 vW;
void main(){float t=vUv.y;float a=pow(max(1.-t,0.),uFall);
 float fl=.80+.20*sin(uTime*43.+vUv.x*17.)*sin(uTime*29.+1.3);
 float f=abs(dot(normalize(vN),normalize(cameraPosition-vW)));
 float body=(.30+.70*f);
 vec3 c=uColor*uPower*fl*body;
 gl_FragColor=vec4(c*(.35+a),a*uPower*fl*body);}`;

export class ShenlongXDetail {
  constructor(model, renderer, opts = {}) {
    this.model = model;
    this.renderer = renderer;
    this.msg = opts.message || (() => {});
    this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 8);

    this.joints = [];
    this.gripNode = null;
    this.armPose = ARM_DEPLOY.map(p => p.slice());
    this.alpha = 0; this.fold = 0; this.armK = 1; this.gripK = 0;
    this.armMode = 'deployed'; this.armAnim = null;
    this.doorOpen = 0; this.armSink = 0;
    this.doorHinge = null; this.doorHingeR = null; this.bayReady = false;
    this.bayInfo = null;

    this.fxUniforms = []; this.engineFx = []; this.ionFx = [];
    this.engineLight = null; this.ionLights = [];
    this.enginePower = 0; this.ionGroupPower = [0, 0, 0, 0];

    this.powerNode = null; this.powerHome = null;
    this.sepState = 'docked'; this.sepT = 0;

    this._collectJoints();
    this._hideCargo();
    this.envMap = makeShipEnv(renderer);
    this._tuneMaterials();
    this.powerNode = model.getObjectByName('POWER_MODULE');
    if (this.powerNode) this.powerHome = this.powerNode.position.clone();
    this._buildFx();
    this.applyJoints();
  }

  _collectJoints() {
    this.model.traverse(o => {
      const u = o.userData || {};
      if (u.kind && u.axis) {
        this.joints.push({
          node: o, kind: u.kind, idx: u.idx,
          axis: new THREE.Vector3(u.axis[0], u.axis[1], u.axis[2]).normalize(),
          axis2: u.axis2 ? new THREE.Vector3(u.axis2[0], u.axis2[1], u.axis2[2]).normalize() : null,
        });
      }
      if (u.kind === 'grip' && u.idx === 0) this.gripNode = o;
    });
  }

  /**
   * 隐藏 GLB 内机械臂抓手自带的货包方块（ARM_CARGO / ARM_CARGO_1 / ARM_CARGO_2）。
   * 用户要求主场景不带这个演示物品；抓手本体与 34 关节照常保留。
   */
  _hideCargo() {
    let n = 0;
    this.model.traverse(o => {
      if ((o.name || '').indexOf('ARM_CARGO') === 0) { o.visible = false; n++; }
    });
    this.cargoHidden = n;
  }

  /** 原调试版 tuneMaterials，外加把同一张 PMREM 环境图挂到飞船材质上 */
  _tuneMaterials() {
    const mats = new Set();
    this.model.traverse(o => {
      if (!o.isMesh || o.userData.fx || o.userData.isBayInner) return;
      o.castShadow = true; o.receiveShadow = true;
      const list = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of list) {
        if (!m || mats.has(m)) continue;
        mats.add(m);
        m.envMapIntensity = .72;
        const n = (m.name || '').toLowerCase();
        if (m.normalScale) m.normalScale.multiplyScalar(n.indexOf('mli') >= 0 ? .32 : .65);
        if (n.indexOf('mli') >= 0) { m.roughness = .66; m.metalness = .08; m.envMapIntensity = .38; }
        else if (n.indexOf('truss') >= 0) { m.roughness = Math.min(m.roughness, .52); m.envMapIntensity = .8; }
        else if (n.indexOf('array') >= 0 && n.indexOf('back') < 0 && n.indexOf('frame') < 0) {
          m.envMapIntensity = 1.05; m.color.setRGB(1.5, 1.55, 1.7);
        } else if (n.indexOf('arm_white') >= 0) m.envMapIntensity = .55;
        if (m.map) { m.map.anisotropy = this.aniso; setColorSpace(m.map); }
        if (m.normalMap) m.normalMap.anisotropy = this.aniso;
        if (m.metalnessMap) m.metalnessMap.anisotropy = this.aniso;
        if (m.roughnessMap) m.roughnessMap.anisotropy = this.aniso;
        if (m.envMap == null) m.envMap = this.envMap;
        if (m.transparent) { m.depthWrite = false; o.castShadow = false; }
        m.needsUpdate = true;
      }
    });
  }

  /* ── 关节与机构姿态 ── */
  applyJoints() {
    for (const j of this.joints) {
      const q = new THREE.Quaternion();
      if (j.kind === 'arm') {
        const i = j.idx || 0;
        const pitch = (this.armPose[i] ? this.armPose[i][0] : 0) * this.armK * DEG;
        const yaw = (this.armPose[i] ? this.armPose[i][1] : 0) * this.armK * DEG;
        const q1 = new THREE.Quaternion().setFromAxisAngle(j.axis, pitch);
        const q2 = new THREE.Quaternion().setFromAxisAngle(j.axis2 || new THREE.Vector3(1, 0, 0), yaw);
        q.copy(q1).multiply(q2);
      } else if (j.kind === 'alpha') {
        q.setFromAxisAngle(j.axis, this.alpha * DEG);
      } else if (j.kind === 'fold') {
        q.setFromAxisAngle(j.axis, 176 * (this.fold / 100) * DEG);
      } else if (j.kind === 'grip') {
        const sgn = j.idx === 1 ? -1 : 1;
        q.setFromAxisAngle(j.axis, sgn * this.gripK * .72);
      }
      j.node.quaternion.copy(q);
    }
    this.model.updateMatrixWorld(true);
  }
  setAlpha(v) { this.alpha = Number(v); this.applyJoints(); }
  setFold(v) { this.fold = clamp(Number(v), 0, 100); this.applyJoints(); }
  setGrip(v) { this.gripK = clamp(Number(v), 0, 1); this.applyJoints(); }
  setArmJoint(idx, ax, deg) {
    if (idx < 0 || idx >= this.armPose.length || ax < 0 || ax > 1) return;
    this.armPose[idx][ax] = Number(deg); this.applyJoints();
  }

  /* ── 机身开真舱口 + 双开门 + 舱内细节（原样继承） ── */
  ensureBay() {
    if (this.bayReady) return;
    const top = this.model.getObjectByName('OTV_FUSELAGE_TOP_1');
    if (!top || !top.isMesh || !top.geometry.index) return;
    this.armBase = this.model.getObjectByName('ARM_BASE');
    const parent = top.parent;
    const g = top.geometry, pos = g.attributes.position, uv = g.attributes.uv, nor = g.attributes.normal;
    const idx = Array.from(g.index.array);
    const keep = [], doorTris = [[], []];
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i], b = idx[i + 1], c = idx[i + 2];
      const cx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3;
      const cz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
      const inBay = Math.min(pos.getY(a), pos.getY(b), pos.getY(c)) > .84 && Math.abs(cx) < .33 && cz > -3.5 && cz < 2.9;
      if (!inBay) keep.push(a, b, c);
      else doorTris[cx < 0 ? 0 : 1].push(a, b, c);
    }
    const buildDoor = (tris) => {
      const vp = [], vt = [], vn = [], ip = [], map = new Map();
      for (const vi of tris) {
        let ni = map.get(vi);
        if (ni === undefined) {
          ni = vp.length / 3;
          vp.push(pos.getX(vi), pos.getY(vi), pos.getZ(vi));
          vt.push(uv ? uv.getX(vi) : 0, uv ? uv.getY(vi) : 0);
          vn.push(nor ? nor.getX(vi) : 0, nor ? nor.getY(vi) : 1, nor ? nor.getZ(vi) : 0);
          map.set(vi, ni);
        }
        ip.push(ni);
      }
      const ng = new THREE.BufferGeometry();
      ng.setAttribute('position', new THREE.Float32BufferAttribute(vp, 3));
      ng.setAttribute('uv', new THREE.Float32BufferAttribute(vt, 2));
      ng.setAttribute('normal', new THREE.Float32BufferAttribute(vn, 3));
      ng.setIndex(ip); return ng;
    };
    const ng = g.clone(); ng.setIndex(keep); top.geometry = ng;
    const srcMat = Array.isArray(top.material) ? top.material[0] : top.material;
    const doorMat = srcMat.clone();
    doorMat.side = THREE.DoubleSide;
    doorMat.normalMap = null; doorMat.roughnessMap = null; doorMat.metalnessMap = null; doorMat.aoMap = null;
    doorMat.roughness = .78; doorMat.metalness = .04; doorMat.envMapIntensity = .6; doorMat.needsUpdate = true;
    const HX = .33, HY = .958;
    const mkHinge = (sx, geo) => {
      const h = new THREE.Object3D();
      h.position.set(sx * HX, HY, 0);
      const door = new THREE.Mesh(geo, doorMat);
      door.position.set(-sx * HX, -HY, 0);
      door.castShadow = false; door.receiveShadow = false;
      h.add(door); parent.add(h); return h;
    };
    this.doorHinge = mkHinge(-1, buildDoor(doorTris[0]));
    this.doorHingeR = mkHinge(+1, buildDoor(doorTris[1]));

    const innerMat = new THREE.MeshStandardMaterial({
      color: 0x8e949c, roughness: .86, metalness: .05, envMapIntensity: .5,
      emissive: 0x8e949c, emissiveIntensity: .10, side: THREE.DoubleSide,
    });
    const zc = (BAY_Z0 + BAY_Z1) / 2, len = BAY_Z1 - BAY_Z0;
    const addBox = (w, h, d, px, py, pz) => {
      const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), innerMat);
      o.position.set(px, py, pz); o.userData.isBayInner = true; parent.add(o);
    };
    const IZ0 = BAY_Z0 + .10, IZ1 = BAY_Z1 - .10, ilz = IZ1 - IZ0, izc = (IZ0 + IZ1) / 2;
    const WALL_TOP = .74, wallH = WALL_TOP - (BAY_FLOOR_TOP + .05);
    const wallY = BAY_FLOOR_TOP + .05 + wallH / 2;
    addBox(.82, .05, ilz, 0, BAY_FLOOR_TOP + .03, izc);
    addBox(.05, wallH, ilz, -.40, wallY, izc);
    addBox(.05, wallH, ilz, .40, wallY, izc);
    addBox(.82, wallH, .05, 0, wallY, IZ0);
    addBox(.82, wallH, .05, 0, wallY, IZ1);
    this.bayInfo = buildBayInterior(parent, this.aniso);
    const cover = this.model.getObjectByName('OTV_PAYLOAD_DOORS_1');
    if (cover) cover.visible = false;
    parent.traverse(o => {
      if (!o.isMesh || !o.visible || !o.material || o.material.type !== 'MeshBasicMaterial') return;
      if (o.userData.isBayInner) return;
      if (o.geometry.index && o.geometry.index.count / 3 === 12) o.visible = false;
    });
    this.bayReady = true;
    this.setDoorOpen(this.doorOpen);
    this.setArmSink(this.armSink);
  }

  setDoorOpen(v) {
    this.doorOpen = clamp(v, 0, 1);
    const a = this.doorOpen * 1.92;
    if (this.doorHinge) this.doorHinge.rotation.z = a;
    if (this.doorHingeR) this.doorHingeR.rotation.z = -a;
  }
  setArmSink(v) {
    this.armSink = clamp(v, 0, 1);
    if (this.armBase) this.armBase.position.y = -this.armSink * .56;
  }

  _armStowPose(step) {
    const zero = ARM_DEPLOY.map(() => [0, 0]);
    if (step === 0 || step === 1) return zero;
    if (step >= 2) { const p = zero.map(x => x.slice()); p[1][0] = -90; return p; }
    return zero;
  }
  _lerpPose(a, b, k) { return a.map((p, i) => [p[0] + (b[i][0] - p[0]) * k, p[1] + (b[i][1] - p[1]) * k]); }

  toggleStow(stow) {
    if (this.armAnim) return false;
    if (stow && this.armMode === 'stowed') { this.msg('机械臂已在舱内'); return false; }
    if (!stow && this.armMode === 'deployed') { this.msg('机械臂已展开'); return false; }
    this.ensureBay();
    this.armK = 1;
    this.armAnim = { phase: 0, t: 0, target: stow ? 'stow' : 'deploy' };
    this.armMode = 'animating';
    this.msg(stow ? '开始回收：开盖 → 竖直 → 入舱 → 合盖' : '开始展开：开盖 → 竖直 → 展开 → 合盖');
    return true;
  }
  stepArmAnim(dt) {
    if (!this.armAnim) return;
    const s = STOW_STEPS[this.armAnim.phase];
    if (!s) return;
    this.armAnim.t += dt;
    const k = Math.min(1, this.armAnim.t / s.dur);
    const ease = k * k * (3 - 2 * k);
    const stow = this.armAnim.target === 'stow';
    const ph = this.armAnim.phase;
    let pose, door, sink;
    if (stow) {
      if (ph === 0) { door = this.doorOpen + (1 - this.doorOpen) * ease; pose = this.armPose; sink = 0; }
      else if (ph === 1) { door = 1; pose = this._lerpPose(this.armPose, this._armStowPose(1), ease); sink = 0; }
      else if (ph === 2) { door = 1; pose = this._lerpPose(this._armStowPose(1), this._armStowPose(2), ease); sink = ease; }
      else { door = 1 - ease; pose = this._armStowPose(2); sink = 1; }
    } else {
      if (ph === 0) { door = this.doorOpen + (1 - this.doorOpen) * ease; pose = this._armStowPose(2); sink = 1; }
      else if (ph === 1) { door = 1; pose = this._lerpPose(this._armStowPose(2), this._armStowPose(1), ease); sink = 1 - ease; }
      else if (ph === 2) { door = 1; pose = this._lerpPose(this._armStowPose(1), ARM_DEPLOY, ease); sink = 0; }
      else { door = 1 - ease; pose = ARM_DEPLOY; sink = 0; }
    }
    this.setDoorOpen(door); this.setArmSink(sink);
    this.armPose.forEach((p, i) => { p[0] = pose[i][0]; p[1] = pose[i][1]; });
    this.applyJoints();
    if (k >= 1) {
      this.armAnim.phase++; this.armAnim.t = 0;
      if (this.armAnim.phase >= 4) {
        this.armMode = stow ? 'stowed' : 'deployed';
        this.armAnim = null;
        this.setDoorOpen(0);
        this.msg(stow ? '机械臂已收回舱内' : '机械臂已展开到位');
      }
    }
  }

  /* ── 能源舱分离 / 对接 ── */
  separate() {
    if (this.sepState !== 'docked' || !this.powerNode) return false;
    this.sepState = 'leaving'; this.sepT = 0;
    this.msg('太阳翼收拢，能源舱解锁分离');
    return true;
  }
  dock() {
    if (!this.powerNode || this.sepState === 'docked') return false;
    this.sepState = 'returning'; this.sepT = 0; this.powerNode.visible = true;
    this.msg('能源舱重新对接');
    return true;
  }
  stepSeparation(dt) {
    if (!this.powerNode) return;
    if (this.sepState === 'leaving') {
      if (this.fold < 100) { this.setFold(Math.min(100, this.fold + dt * 160)); return; }
      this.sepT += dt;
      const d = .25 * this.sepT + .9 * this.sepT * this.sepT;
      this.powerNode.position.z = this.powerHome.z - d;
      if (this.sepT > 2.6) {
        this.powerNode.visible = false; this.sepState = 'gone';
        this.msg('能源舱已脱离，主发动机可点火');
      }
    } else if (this.sepState === 'returning') {
      if (this.fold > 0) this.setFold(Math.max(0, this.fold - dt * 160));
      this.sepT += dt;
      const k = Math.min(1, this.sepT / 1.4);
      this.powerNode.position.z = this.powerHome.z - 9 * (1 - k) * (1 - k);
      if (k >= 1 && this.fold <= 0) {
        this.powerNode.position.z = this.powerHome.z;
        this.sepState = 'docked';
        this.msg('能源舱已硬对接锁定');
      }
    }
  }

  /* ── 原调试版喷流特效 ── */
  _plume(pos, dir, r0, r1, len, color, fall, power) {
    const g = new THREE.CylinderGeometry(r1, r0, len, 28, 10, true);
    g.translate(0, len / 2, 0);
    const u = {
      uColor: { value: new THREE.Color(color) }, uPower: { value: 0 },
      uTime: { value: 0 }, uFall: { value: fall },
    };
    const m = new THREE.ShaderMaterial({
      uniforms: u, vertexShader: FX_VERT, fragmentShader: FX_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.copy(pos);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    mesh.userData.fx = true; mesh.frustumCulled = false; mesh.renderOrder = 10;
    this.fxUniforms.push(u);
    return mesh;
  }
  _glow(pos, dir, r, color) {
    const g = new THREE.CircleGeometry(r, 28);
    const u = {
      uColor: { value: new THREE.Color(color) }, uPower: { value: 0 },
      uTime: { value: 0 }, uFall: { value: 0 },
    };
    const m = new THREE.ShaderMaterial({
      uniforms: u,
      vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `uniform vec3 uColor;uniform float uPower;uniform float uTime;varying vec2 vUv;void main(){float d=length(vUv-.5)*2.;float a=pow(max(1.-d,0.),2.4)*uPower*(.9+.1*sin(uTime*37.));gl_FragColor=vec4(uColor*a*1.6,a);}`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.copy(pos);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.clone().normalize());
    mesh.userData.fx = true; mesh.frustumCulled = false; mesh.renderOrder = 11;
    this.fxUniforms.push(u);
    return mesh;
  }
  _buildFx() {
    const eng = this.model.getObjectByName('OTV_ENGINES');
    if (eng) {
      [-.30, .30].forEach(x => {
        const p = new THREE.Vector3(x, 0, -4.78), d = new THREE.Vector3(0, 0, -1);
        const outer = this._plume(p, d, .20, .95, 6.4, 0xff7a2e, 1.15, 1);
        const core = this._plume(p, d, .13, .42, 3.6, 0xfff2d6, 2.0, 1);
        const glow = this._glow(p, d, .62, 0xffb866);
        eng.add(outer); eng.add(core); eng.add(glow);
        this.engineFx.push({ u: outer.material.uniforms, gain: 2.0 }, { u: core.material.uniforms, gain: 2.3 }, { u: glow.material.uniforms, gain: 2.2 });
      });
    }
    const ionNode = this.model.getObjectByName('OTV_ION_THRUSTERS');
    let sites = [];
    try { sites = JSON.parse((ionNode && ionNode.userData && ionNode.userData.ions) || '[]'); } catch (e) { sites = []; }
    if (ionNode && sites.length) {
      sites.forEach((s, i) => {
        const p = new THREE.Vector3(s[0], s[1], s[2]);
        const d = new THREE.Vector3(s[3], s[4], s[5]).normalize();
        const grp = ION_GROUPS.indexOf(s[6] || 'PX');
        const plume = this._plume(p, d, .085, .34, 1.5, 0x4fb6ff, 1.5, 1);
        const glow = this._glow(p, d, .20, 0x8fd8ff);
        ionNode.add(plume); ionNode.add(glow);
        this.ionFx.push({ u: plume.material.uniforms, gain: 1.0, phase: i * 1.7, grp },
          { u: glow.material.uniforms, gain: 1.4, phase: i * 1.7, grp });
      });
    }
    this.ionLights = ION_GROUPS.map((g, i) => {
      const L = new THREE.PointLight(0x49aaff, 0, 10, 2);
      const s = sites.find(v => (v[6] || 'PX') === g);
      if (s) L.position.set(s[0], s[1], s[2]);
      (ionNode || this.model).add(L); return L;
    });
    if (eng) {
      const L = new THREE.PointLight(0xff9a4a, 0, 26, 2);
      L.position.set(0, 0, -5.4); eng.add(L); this.engineLight = L;
    }
    this.ionThrusters = sites.length;
    this.mainEngines = this.engineFx.length ? 2 : 0;
  }

  updateFx(dt, engineOn, ionTarget) {
    const t = performance.now() * .001;
    const ep = engineOn ? 1 : 0;
    this.enginePower += (ep - this.enginePower) * Math.min(1, dt * 5);
    for (let i = 0; i < 4; i++) this.ionGroupPower[i] += ((ionTarget[i] || 0) - this.ionGroupPower[i]) * Math.min(1, dt * 6);
    this.engineFx.forEach(f => { f.u.uPower.value = this.enginePower * f.gain; f.u.uTime.value = t; });
    if (this.engineLight) this.engineLight.intensity = this.enginePower * 38 * (.85 + .15 * Math.sin(t * 41));
    this.ionFx.forEach(f => {
      const p = this.ionGroupPower[f.grp] || 0;
      const pulse = p > .001 ? (.62 + .38 * Math.sin(t * 2.4 + f.phase)) : 0;
      f.u.uPower.value = p * pulse * f.gain; f.u.uTime.value = t;
    });
    this.ionLights.forEach((L, i) => { L.intensity = this.ionGroupPower[i] * 9 * (.85 + .15 * Math.sin(t * 17 + i)); });
  }

  getState() {
    return {
      armMode: this.armMode, anim: this.armAnim ? { phase: this.armAnim.phase, target: this.armAnim.target } : null,
      door: +this.doorOpen.toFixed(3), sink: +this.armSink.toFixed(3),
      armPose: this.armPose.map(p => p.map(n => +n.toFixed(1))),
      bayReady: this.bayReady, bayMeshes: this.bayInfo ? this.bayInfo.meshes : 0,
      alpha: this.alpha, fold: +this.fold.toFixed(1),
      sep: this.sepState, powerZ: this.powerNode ? +this.powerNode.position.z.toFixed(3) : null,
      ionThrusters: this.ionThrusters, mainEngines: this.mainEngines,
      enginePower: +this.enginePower.toFixed(3), ionPower: this.ionGroupPower.map(v => +v.toFixed(3)),
    };
  }
}
