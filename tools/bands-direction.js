// 判定贴图的纬向条纹走向：水平(正确) vs 垂直(需旋转90°)
// 做法：在图片中心开一个方形窗口，比较"水平边缘能量"与"垂直边缘能量"。
// 若条纹水平(水平纬线)，则上下相邻像素差异大 => 垂直边缘能量高。
const fs = require('fs');
const jpeg = require('jpeg-js');
function load(p) { return jpeg.decode(fs.readFileSync(p), { useTArray: true }); }

for (const f of process.argv.slice(2)) {
  const img = load(f);
  const { width: w, height: h, data } = img;
  const cx = Math.floor(w / 2), cy = Math.floor(h / 2);
  const R = 180;                 // 中心窗口半径
  let eH = 0, nH = 0, eV = 0, nV = 0;
  const lum = (x, y) => { const i = (y * w + x) * 4; return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]; };
  for (let y = cy - R; y < cy + R; y += 2) {
    for (let x = cx - R; x < cx + R; x += 2) {
      // 水平相邻差 -> 表示"垂直边缘"(上下排列的边)
      eV += Math.abs(lum(x, y) - lum(x, y + 1)); nV++;
      // 垂直相邻差 -> 表示"水平边缘"(左右排列的边)
      eH += Math.abs(lum(x, y) - lum(x + 1, y)); nH++;
    }
  }
  const vertEdge = eV / nV;  // 条纹水平时高
  const horizEdge = eH / nH; // 条纹竖直时高
  const verdict = vertEdge > horizEdge * 1.25 ? 'HORIZONTAL bands (polar axis OK)'
               : horizEdge > vertEdge * 1.25 ? '>>> VERTICAL bands (NEEDS 90deg ROTATION) <<<'
               : 'ambiguous/weak bands';
  console.log(f.replace(/.*\//, '').padEnd(26),
    'vertEdge=' + vertEdge.toFixed(3), 'horizEdge=' + horizEdge.toFixed(3),
    '=> ' + verdict);
}
