/**
 * 详情页控制器。
 *
 * 用法：app.js 在右侧信息面板底部放一个「查看详细资料」按钮，
 * 点击后调用 `openDetail(id)`。内容来自 src/info/*.js。
 *
 * 设计要点：
 *  - 全屏浮层，不改变 URL、不重新加载场景（离线 file:// 也能用）
 *  - 目录锚点用 scrollIntoView，章节 id 自动生成
 *  - 图片缺失时整块隐藏，不出现破图
 */
import { getDetail } from './info/index.js';

let inited = false;
let pageEl = null;
let scrollEl = null;

function el(id) { return document.getElementById(id); }

function esc(s) {
  return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/** 把一段文本里的 **粗体** 转成 <b>，其余转义 */
function rich(s) {
  return esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
}

function renderSection(sec, idx) {
  const sid = `ds-${idx}`;
  const parts = [`<section id="${sid}">`, `<h3>${esc(sec.title)}</h3>`];
  if (sec.paras) for (const p of sec.paras) parts.push(`<p>${rich(p)}</p>`);
  if (sec.bullets && sec.bullets.length) {
    parts.push(`<ul>${sec.bullets.map(b => `<li>${rich(b)}</li>`).join('')}</ul>`);
  }
  if (sec.table && sec.table.length) {
    parts.push('<div class="detail-table">' + sec.table.map(([k, v]) =>
      `<div class="row"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`
    ).join('') + '</div>');
  }
  if (sec.note) parts.push(`<div class="detail-note">${rich(sec.note)}</div>`);
  parts.push('</section>');
  return { html: parts.join(''), sid };
}

export function openDetail(id) {
  const d = getDetail(id);
  if (!d) return;
  if (!inited) initDetail();

  el('detail-title').textContent = d.name || id;
  el('detail-en').textContent = d.en || '';
  el('detail-kicker').textContent = d.kicker || '';
  el('detail-summary').innerHTML = rich(d.summary || '');

  // 主图：天体用圆形（模拟球面），探测器用实拍方图
  const hero = document.querySelector('.detail-hero');
  hero.classList.toggle('is-body', !!d.isBody);
  hero.classList.toggle('is-wide', d.heroFit === 'contain');
  const img = el('detail-img');
  img.style.display = '';
  img.onerror = () => { img.style.display = 'none'; };
  img.src = d.photo || '';
  img.alt = d.name || '';
  el('detail-credit').textContent = d.credit || '';

  // 参数卡
  el('detail-meta').innerHTML = (d.meta || []).map(([k, v]) =>
    `<div class="m"><span class="m-k">${esc(k)}</span><span class="m-v">${esc(v)}</span></div>`
  ).join('');

  // 正文 + 目录
  const built = (d.sections || []).map(renderSection);
  let bodyHtml = built.map(b => b.html).join('');
  // 空间站：正文末尾加「操控空间站」入口
  if (d.control && d.control.type === 'station') {
    bodyHtml += `<section class="detail-control-entry">
      <div class="dce-icon">🛰️</div>
      <div class="dce-text"><h3>操控空间站</h3>
        <p>进入交互操控模式：展开/收回太阳能翼、微调对日方向、姿态推进器转向、机械臂关节控制、舱室选择与分离对接。</p></div>
      <button id="detail-station-ctl" class="dce-btn" data-station="${esc(d.control.station)}">进入操控 →</button>
    </section>`;
  }
  el('detail-body').innerHTML = bodyHtml;
  el('detail-toc').innerHTML = built.map((b, i) =>
    `<a href="#${b.sid}" data-sid="${b.sid}">${esc(d.sections[i].title)}</a>`
  ).join('') + (d.control && d.control.type === 'station'
    ? '<a href="#" data-sid="__control__">操控空间站</a>' : '');

  pageEl.hidden = false;
  scrollEl.scrollTop = 0;
  document.body.style.overflow = 'hidden';
}

// 便于自检脚本批量验证（不影响正常使用）
if (typeof window !== 'undefined') window.__openDetail = openDetail;

export function closeDetail() {
  if (!pageEl) return;
  pageEl.hidden = true;
  document.body.style.overflow = '';
}

export function initDetail() {
  if (inited) return;
  inited = true;
  pageEl = el('detail-page');
  scrollEl = el('detail-scroll');
  if (!pageEl) return;

  el('detail-close').addEventListener('click', closeDetail);
  el('detail-back').addEventListener('click', closeDetail);
  // 点遮罩空白处关闭
  pageEl.addEventListener('mousedown', (e) => {
    if (e.target === pageEl) closeDetail();
  });
  // 目录：平滑滚动到章节 / 操控入口
  el('detail-toc').addEventListener('click', (e) => {
    const a = e.target.closest('a[data-sid]');
    if (!a) return;
    e.preventDefault();
    if (a.dataset.sid === '__control__') {
      const entry = document.querySelector('.detail-control-entry');
      if (entry) entry.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const target = document.getElementById(a.dataset.sid);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  // 操控空间站按钮：回调 app（在 app.js 里注入 window.__onStationControl）
  el('detail-body').addEventListener('click', (e) => {
    const btn = e.target.closest('#detail-station-ctl');
    if (!btn) return;
    if (typeof window.__onStationControl === 'function') {
      closeDetail();
      window.__onStationControl(btn.dataset.station);
    }
  });
  // Esc 关闭
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !pageEl.hidden) closeDetail();
  });
}
