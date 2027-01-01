/**
 * 地球云图生成器（运行时版）——算法逐行移植自 `4k_8k_地球.html` 的 `renderEarthClouds()`：
 *   3D 球面无缝 value-noise FBM + 域扭曲 + 科氏力旋涡（热带气旋/飓风眼），
 *   按纬度带叠加赤道辐合带（ITCZ）与中纬度气旋带（温带锋面），副热带高压带留晴。
 *
 * 与原生成器的唯一区别：种子 `seed` 由调用方传入（不再依赖页面全局 SEED），
 * 并把逐行渲染拆成可分段 `await` 的块，启动时不冻结主线程。
 *
 * 输出：标准地球等距圆柱图（行 0 = 北极，u = 0.5 + 经度/360，+u 向东），
 * 黑底 RGB（r=250·cloud，g≈252·cloud，b=255·cloud），云壳/云影/夜灯遮挡统一取 `.r`。
 * 与 `textures/earth_clouds_4k.jpg`（NASA 风格灰度云图）同一套 UV 约定，可直接替换。
 */

/** 默认气象参数（对应 4k_8k_地球.html 滑块的一组「类地」取值） */
export const EARTH_CLOUD_PARAMS = Object.freeze({
  coverage: 0.62,   // 云层覆盖率
  itcz: 0.62,       // 赤道辐合带强度
  midlat: 0.75,     // 中纬度气旋带强度
  swirl: 0.95,      // 域扭曲/旋涡扭曲
  hurricanes: 4,    // 热带气旋（台风眼）数量
  contrast: 0.92,   // 云团厚度锐度
  width: 2048,
  height: 1024,
  octaves: 6,
});

/** 每次启动取一个随机气象种子；URL 带 `?cloudseed=123` 可复现（验收/截图用） */
export function makeEarthCloudSeed() {
  try {
    const q = new URLSearchParams(location.search).get('cloudseed');
    if (q !== null && q !== '' && Number.isFinite(+q)) return Math.abs(Math.floor(+q)) % 1000000;
  } catch (_) { /* 非浏览器环境忽略 */ }
  return Math.floor(Math.random() * 1000000);
}

function seededRandom(s) {
  const x = Math.sin(s) * 10000;
  return x - Math.floor(x);
}

/** 热带气旋/飓风中心（半球交替，纬度在 12.6°~40° 之间） */
function buildCyclones(count, seed) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const hemi = i % 2 === 0 ? 1 : -1;
    const lat = hemi * (0.22 + seededRandom(seed + i * 17.3) * 0.48);
    const lon = (seededRandom(seed + i * 31.7) - 0.5) * Math.PI * 2;
    const radius = 0.22 + seededRandom(seed + i * 53.1) * 0.20;
    const strength = 2.6 + seededRandom(seed + i * 71.9) * 1.8;
    out.push({
      sx: Math.cos(lat) * Math.cos(lon),
      sy: Math.sin(lat),
      sz: Math.cos(lat) * Math.sin(lon),
      hemi, radius, strength,
    });
  }
  return out;
}

/**
 * 渲染整张云图到 `data`（RGBA Uint8ClampedArray，长度 w*h*4）。
 * 返回一个可迭代的分块函数 `renderRows(y0, y1)`，由调用方决定何时让出主线程。
 */
export function createEarthCloudRenderer(params = {}, seed = 1) {
  const p = { ...EARTH_CLOUD_PARAMS, ...params };
  const w = p.width, h = p.height, octaves = p.octaves;
  const cyclones = buildCyclones(p.hurricanes, seed);
  const seedTerm = Math.imul(seed, 1274126177);
  const threshold = 1.0 - p.coverage * 0.85;
  const data = new Uint8ClampedArray(w * h * 4);

  function hash3(x, y, z) {
    let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + seedTerm;
    n = (n ^ (n >>> 13)) >>> 0;
    n = Math.imul(n, 1274126177) >>> 0;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  }

  function smooth(t) { return t * t * (3 - 2 * t); }

  function noise3(x, y, z) {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const fx = smooth(x - ix), fy = smooth(y - iy), fz = smooth(z - iz);
    const n000 = hash3(ix, iy, iz), n100 = hash3(ix + 1, iy, iz);
    const n010 = hash3(ix, iy + 1, iz), n110 = hash3(ix + 1, iy + 1, iz);
    const n001 = hash3(ix, iy, iz + 1), n101 = hash3(ix + 1, iy, iz + 1);
    const n011 = hash3(ix, iy + 1, iz + 1), n111 = hash3(ix + 1, iy + 1, iz + 1);
    const nx00 = n000 + (n100 - n000) * fx;
    const nx10 = n010 + (n110 - n010) * fx;
    const nx01 = n001 + (n101 - n001) * fx;
    const nx11 = n011 + (n111 - n011) * fx;
    const nxy0 = nx00 + (nx10 - nx00) * fy;
    const nxy1 = nx01 + (nx11 - nx01) * fy;
    return nxy0 + (nxy1 - nxy0) * fz;
  }

  function fbm3(x, y, z, oct) {
    let value = 0, amp = 0.5, freq = 1.0, norm = 0;
    for (let i = 0; i < oct; i++) {
      value += amp * noise3(x * freq, y * freq, z * freq);
      norm += amp;
      freq *= 2.05;
      amp *= 0.5;
    }
    return value / norm;
  }

  function renderRows(y0, y1) {
    const swirl = p.swirl, contrast = p.contrast, octDetail = Math.max(2, octaves - 2);
    const nCy = cyclones.length;
    for (let py = y0; py < y1; py++) {
      const v = (py + 0.5) / h;
      const lat = (0.5 - v) * Math.PI;
      const absLat = Math.abs(lat) / (Math.PI * 0.5);
      const cosLat = Math.cos(lat), sinLat = Math.sin(lat);

      // 大气环流纬度带：赤道辐合带 + 中纬度气旋带 − 副热带高压晴空带
      const itczMask = Math.exp(-Math.pow((absLat - 0.04) / 0.14, 2)) * p.itcz;
      const dryBelt = Math.exp(-Math.pow((absLat - 0.30) / 0.12, 2)) * 0.25;
      const midLatMask = Math.exp(-Math.pow((absLat - 0.58) / 0.20, 2)) * p.midlat;
      const latBonus = itczMask * 0.32 + midLatMask * 0.36 - dryBelt;

      for (let px = 0; px < w; px++) {
        const u = (px + 0.5) / w;
        const lon = (u - 0.5) * Math.PI * 2;
        let sx = cosLat * Math.cos(lon);
        let sy = sinLat;
        let sz = cosLat * Math.sin(lon);

        // 气旋旋涡：以气旋中心为轴把采样方向旋转，并留出清晰台风眼
        let cycloneDensity = 0;
        for (let c = 0; c < nCy; c++) {
          const cy = cyclones[c];
          const dx = sx - cy.sx, dy = sy - cy.sy, dz = sz - cy.sz;
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist < cy.radius) {
            const f = 1.0 - dist / cy.radius;
            const angle = f * f * cy.strength * cy.hemi;
            const ca = Math.cos(angle), sa = Math.sin(angle);
            const dot = sx * cy.sx + sy * cy.sy + sz * cy.sz;
            const cx = cy.sy * sz - cy.sz * sy;
            const cyy = cy.sz * sx - cy.sx * sz;
            const cz = cy.sx * sy - cy.sy * sx;
            sx = sx * ca + cx * sa + cy.sx * dot * (1 - ca);
            sy = sy * ca + cyy * sa + cy.sy * dot * (1 - ca);
            sz = sz * ca + cz * sa + cy.sz * dot * (1 - ca);
            const eyeClear = Math.exp(-Math.pow(dist / (cy.radius * 0.14), 2));
            cycloneDensity = Math.max(cycloneDensity, f * 0.55 - eyeClear * 0.65);
          }
        }

        const fx = sx * 3.1, fy = sy * 3.8, fz = sz * 3.1;
        const w1 = fbm3(fx + 2.4, fy + 7.1, fz + 1.9, 3);
        const w2 = fbm3(fx + 9.2, fy + 3.4, fz + 6.3, 3);
        const nx = fx + (w1 - 0.5) * swirl * 1.9;
        const ny = fy + (w2 - 0.5) * swirl * 1.2;
        const nz = fz + (w1 - 0.5) * swirl * 1.9;

        const base = fbm3(nx, ny, nz, octaves);
        const detail = fbm3(nx * 2.8, ny * 2.8, nz * 2.8, octDetail);

        let cloud = base * 0.78 + detail * 0.22 + latBonus + cycloneDensity;
        cloud = (cloud - threshold) / (1.0 - threshold + 0.26);
        cloud = cloud < 0 ? 0 : (cloud > 1 ? 1 : cloud);
        cloud = Math.pow(cloud, contrast);

        const idx = (py * w + px) * 4;
        data[idx] = 250 * cloud;
        data[idx + 1] = (252 + cloud * 3) * cloud;
        data[idx + 2] = 255 * cloud;
        data[idx + 3] = 255;
      }
    }
  }

  return { data, width: w, height: h, params: p, seed, renderRows };
}

/**
 * 异步生成整张云图（分块渲染，每块之间让出主线程，加载动画不卡）。
 * 返回 { canvas, data, seed, params, ms }；canvas 可直接喂给 THREE.CanvasTexture。
 */
export async function generateEarthCloudMap(opts = {}) {
  const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const seed = opts.seed !== undefined ? opts.seed : makeEarthCloudSeed();
  const r = createEarthCloudRenderer(opts.params || {}, seed);
  const { width: w, height: h, data } = r;
  const rowsPerChunk = opts.rowsPerChunk || 32;
  const yieldNow = () => new Promise((res) => setTimeout(res, 0));

  for (let y = 0; y < h; y += rowsPerChunk) {
    r.renderRows(y, Math.min(h, y + rowsPerChunk));
    if (opts.onProgress) opts.onProgress(Math.min(1, (y + rowsPerChunk) / h));
    if (y + rowsPerChunk < h) await yieldNow();
  }

  let canvas;
  if (typeof document !== 'undefined' && document.createElement) {
    canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.putImageData(new ImageData(data, w, h), 0, 0);
  }
  const t1 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  return { canvas, data, width: w, height: h, seed, params: r.params, ms: Math.round(t1 - t0) };
}
