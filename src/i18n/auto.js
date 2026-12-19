/**
 * DOM 自动翻译层（2026-12-19）。
 *
 * 项目里中文文本分散在 20 个 JS 模块的模板串、动态 innerHTML 与静态 HTML 中，
 * 逐个改成 t() 调用既侵入又易漏。这里改为监听 DOM：任何文本节点/常用属性里
 * 的中文，只要在字典里，就替换成当前语言；切回中文时用 WeakMap 还原原文。
 *
 * 未收录字典的字符串保持原样，不会出现空白或乱码。
 */
import { t } from '../i18n.js';

const TEXT_ATTRS = ['title', 'placeholder', 'alt', 'aria-label'];
const origText = new WeakMap();
const origAttr = new WeakMap();
const lastOutput = new WeakMap();
let applying = false;
let observer = null;

function hasCjk(s) { return /[\u3400-\u9fff]/.test(s); }

function translateTextNode(node) {
  if (!node.nodeValue) return;
  // 若当前内容等于我们上次写入的译文，说明是自己触发的 mutation，用缓存原文；
  // 否则说明程序刚写入了新值（例如每帧更新的速度/距离），以新值为原文。
  let src = origText.get(node);
  if (src === undefined || node.nodeValue !== lastOutput.get(node)) {
    src = node.nodeValue;
    origText.set(node, src);
  }
  const want = t(src);
  if (want === node.nodeValue) return;
  lastOutput.set(node, want);
  applying = true;
  try { node.nodeValue = want; } finally { applying = false; }
}

function translateAttrs(el) {
  for (const name of TEXT_ATTRS) {
    if (!el.hasAttribute(name)) continue;
    let map = origAttr.get(el);
    if (!map) { map = Object.create(null); origAttr.set(el, map); }
    let src = map[name];
    if (src === undefined) {
      src = el.getAttribute(name);
      map[name] = src;
    }
    if (!hasCjk(src)) continue;
    const want = t(src);
    if (want !== el.getAttribute(name)) {
      applying = true;
      try { el.setAttribute(name, want); } finally { applying = false; }
    }
  }
}

function walk(root) {
  if (!root || !root.querySelectorAll) return;
  const doc = root.ownerDocument || root;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      if (!n.nodeValue) return NodeFilter.FILTER_REJECT;
      const p = n.parentElement;
      // 脚本/样式里的中文不是界面文本
      if (p && (p.tagName === 'SCRIPT' || p.tagName === 'STYLE')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let n;
  while ((n = walker.nextNode())) translateTextNode(n);
  const els = root.querySelectorAll ? root.querySelectorAll('*') : [];
  els.forEach(translateAttrs);
  if (root.nodeType === 1) translateAttrs(root);
}

/** 对整棵文档（或某个容器）应用当前语言。可重复调用。 */
export function applyAuto(root) {
  applying = true;
  try { walk(root || document.documentElement); }
  finally { applying = false; if (observer) observer.takeRecords(); }
}

/** 观察后续 DOM 变化，自动翻译新增节点（详情页/信息面板/驾驶面板都是动态生成的）。 */
export function startAuto() {
  if (observer) return;
  observer = new MutationObserver((records) => {
    if (applying) return;
    let affected = false;
    for (const r of records) {
      if (r.type === 'characterData') {
        if (r.target.parentElement && r.target.parentElement.closest('script,style')) continue;
        affected = true;
      } else if (r.addedNodes && r.addedNodes.length) {
        for (const n of r.addedNodes) if (n.nodeType === 1 || n.nodeType === 3) { affected = true; break; }
      } else if (r.type === 'attributes' && TEXT_ATTRS.indexOf(r.attributeName) >= 0) {
        affected = true;
      }
    }
    if (!affected) return;
    applyAuto();
  });
  observer.observe(document.documentElement, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: TEXT_ATTRS,
  });
}

export function stopAuto() {
  if (observer) { observer.disconnect(); observer = null; }
}
