// 分析等距圆柱投影贴图的极轴对齐情况。
// 思路：真实星球贴图上，经度方向（水平）是"纬向条纹"的主延伸方向。
// 地球这类大陆贴图不适用，只对有纬向带状结构的行星（木/土/天/海/火）判定。
const fs = require('fs');
const jpeg = require('jpeg-js');

function load(p) { return jpeg.decode(fs.readFileSync(p), { useTArray: true }); }

// 1) 纬度结构检测：把每一行(纬度)当作一个平均色带，看相邻行的色差变化
function rowProfile(img) {
  const { width: w, height: h, data } = img;
  const rows = [];
  for (let y = 0; y < h; y++) {
    let r = 0, g = 0, b = 0;
    for (let x = 0; x < w; x += 8) {
      const i = (y * w + x) * 4;
      r += data[i]; g += data[i + 1]; b += data[i + 2];
    }
    const n = Math.ceil(w / 8);
    rows.push([r / n, g / n, b / n]);
  }
  return rows;
}

// 2) 计算相邻行之间的差异 -> 找出"纬向带边界"所在的行位置
function bandEdges(img) {
  const rows = rowProfile(img);
  const h = rows.length;
  const diffs = [];
  for (let y = 1; y < h; y++) {
    let d = 0;
    for (let c = 0; c < 3; c++) d += Math.abs(rows[y][c] - rows[y - 1][c]);
    diffs.push(d / 3);
  }
  return diffs;
}

// 3) 方向性检测：对每个像素，比较"水平梯度"与"垂直梯度"强度
// 纬向条纹 => 垂直梯度 >> 水平梯度（颜色沿水平方向变化慢，沿垂直方向变化快）
function anisotropy(img) {
  const { width: w, height: h, data } = img;
  let horiz = 0, vert = 0, n = 0;
  for (let y = 8; y < h - 8; y += 4) {
    for (let x = 8; x < w - 8; x += 4) {
      const i = (y * w + x) * 4;
      const iL = (y * w + x - 4) * 4, iR = (y * w + x + 4) * 4;
      const iU = ((y - 4) * w + x) * 4, iD = ((y + 4) * w + x) * 4;
      const lum = (o) => 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
      horiz += Math.abs(lum(iR) - lum(iL));
      vert += Math.abs(lum(iD) - lum(iU));
      n++;
    }
  }
  return { horiz: horiz / n, vert: vert / n };
}

// 4) 检测"极点压缩"痕迹：等距圆柱投影正确时，两极附近条纹应被压缩，
//    导致顶/底若干行内出现大量高频细节。用顶/底行方差检测
function poleDetail(img) {
  const { width: w, height: h, data } = img;
  const bandH = Math.max(2, Math.floor(h * 0.06));
  function variance(y0, y1) {
    let vals = [];
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < w; x += 4) {
        const i = (y * w + x) * 4;
        vals.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      }
    }
    const m = vals.reduce((a, b) => a + b, 0) / vals.length;
    return vals.reduce((a, b) => a + (b - m) ** 2, 0) / vals.length;
  }
  return { top: variance(0, bandH), bottom: variance(h - bandH, h), mid: variance(h * 0.45, h * 0.55) };
}

const files = process.argv.slice(2);
for (const f of files) {
  const img = load(f);
  const an = anisotropy(img);
  const pd = poleDetail(img);
  // 条带垂直梯度/水平梯度 比值: >1 表示纬向条纹（正确）
  const ratio = an.vert / an.horiz;
  console.log(f.replace(/.*\//, '').padEnd(26),
    'W/H=' + img.width + '/' + img.height,
    'vertGrad=' + an.vert.toFixed(2).padStart(6),
    'horizGrad=' + an.horiz.toFixed(2).padStart(6),
    'v/h=' + ratio.toFixed(2).padStart(6),
    '| poleVar top=' + pd.top.toFixed(0).padStart(5),
    'mid=' + pd.mid.toFixed(0).padStart(5),
    'bot=' + pd.bottom.toFixed(0).padStart(5));
}
