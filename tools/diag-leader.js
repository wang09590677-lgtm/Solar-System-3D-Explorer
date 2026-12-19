// 诊断：土星视角下，各卫星标签的引线是否真的渲染出像素
(() => {
  const app = window.__app;
  const S = app.scene;
  const out = [];
  for (const spr of S.labelSprites) {
    if (!spr.visible) continue;
    const t = spr.userData.target;
    if (!/mimas|tethys|dione|rhea|titan|iapetus|enceladus/.test(t)) continue;
    const L = spr.userData.leader;
    const body = S.bodies.get(t);
    const p = L.geometry.getAttribute('position');
    // 取每条平行线的第 0 与第 3 个顶点（起点与终点）
    const verts = [];
    for (let s = 0; s < 3; s++) {
      const b = s * 9;
      verts.push({
        start: [p.getX(b), p.getY(b), p.getZ(b)].map(v=>+v.toFixed(1)),
        mid:   [p.getX(b+1), p.getY(b+1), p.getZ(b+1)].map(v=>+v.toFixed(1)),
        end:   [p.getX(b+3), p.getY(b+3), p.getZ(b+3)].map(v=>+v.toFixed(1)),
      });
    }
    out.push({
      t,
      lvis: L ? L.visible : null,
      dotvis: L && L.userData.dot ? L.userData.dot.visible : null,
      op: L ? L.material.opacity : null,
      color: L ? L.material.color.getHexString() : null,
      drawRange: L ? JSON.stringify(L.geometry.drawRange) : null,
      posCount: p.count,
      verts,
      bodyPos: body ? body.group.position.toArray().map(v=>+v.toFixed(1)) : null,
      sprPos: spr.position.toArray().map(v=>+v.toFixed(1)),
    });
  }
  return out;
})()
