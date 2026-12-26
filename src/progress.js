/**
 * 通用「等待进度弹窗」。
 *
 * 用途：某些操作确实需要等待（按需下载高精度探测器/空间站 GLB、神龙X 21MB 模型、
 * 准备材质）时，弹出一个带进度条的遮罩，让用户明确知道「还要等多久」，
 * 而不是画面卡住没反应。
 *
 * 用法：
 *   const ui = showProgress('正在加载高精度模型', '中国空间站');
 *   ui.set(42, '正在下载 42%');      // 0~100；传 null 显示不确定动画
 *   await nextPaint();               // 让弹窗先画出来再做重活
 *   ...
 *   ui.close();
 */
let el = null, titleEl = null, barEl = null, pctEl = null, textEl = null, spinEl = null;

function ensure() {
  if (el) return;
  el = document.createElement('div');
  el.id = 'task-progress';
  el.innerHTML = `
    <div class="tp-card" role="status" aria-live="polite">
      <div class="tp-spin"></div>
      <div class="tp-title"></div>
      <div class="tp-bar"><div class="tp-fill"></div></div>
      <div class="tp-row"><span class="tp-text"></span><span class="tp-pct"></span></div>
    </div>`;
  document.body.appendChild(el);
  titleEl = el.querySelector('.tp-title');
  barEl = el.querySelector('.tp-fill');
  pctEl = el.querySelector('.tp-pct');
  textEl = el.querySelector('.tp-text');
  spinEl = el.querySelector('.tp-spin');
}

export function showProgress(title, detail) {
  ensure();
  titleEl.textContent = title || '正在加载';
  textEl.textContent = detail || '';
  barEl.style.width = '0%';
  barEl.classList.add('indeterminate');
  pctEl.textContent = '';
  el.classList.add('show');
  let closed = false;
  return {
    set(pct, text) {
      if (closed) return;
      if (text !== undefined && text !== null) textEl.textContent = text;
      if (pct === null || pct === undefined || !isFinite(pct)) {
        barEl.classList.add('indeterminate');
        pctEl.textContent = '';
        return;
      }
      const v = Math.max(0, Math.min(100, pct));
      barEl.classList.remove('indeterminate');
      barEl.style.width = v.toFixed(0) + '%';
      pctEl.textContent = v.toFixed(0) + '%';
    },
    close() {
      if (closed) return;
      closed = true;
      el.classList.remove('show');
    },
  };
}

/** 等浏览器把当前 DOM 变化真正画出来（两帧），再做耗时操作 */
export function nextPaint() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0)));
  });
}
