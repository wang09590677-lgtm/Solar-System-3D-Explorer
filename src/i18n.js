/**
 * 中英双语支持（2026-12-19）。
 *
 * 设计要点：
 *  - 中文原文即 key：代码里照常写中文，英文模式用字典查译；字典缺失时回落中文，
 *    因此任何未翻译的字符串都不会让界面变空白。
 *  - 静态 HTML 用 data-i18n / data-i18n-title / data-i18n-ph / data-i18n-html
 *    标记；动态文本在渲染处调用 t()。
 *  - 语言选择存在 localStorage，切换时派发 window 事件 'i18n:change'，
 *    由各面板重新渲染当前内容。
 */
import { UI_EN } from './i18n/en-ui.js';
import { CONTENT_EN } from './i18n/en-content.js';
import { applyAuto, startAuto, stopAuto } from './i18n/auto.js';

const DICTS = {
  zh: Object.create(null),
  en: { ...UI_EN, ...CONTENT_EN },
};

const STORAGE_KEY = 'solar-explorer-lang';

function detectLang() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch (e) { /* 隐私模式下 localStorage 可能不可用 */ }
  try {
    const nav = navigator.language || (navigator.languages && navigator.languages[0]) || '';
    return /^zh\b/i.test(nav) ? 'zh' : 'en';
  } catch (e) { /* 非浏览器环境 */ }
  return 'zh';
}

let current = detectLang();

export function lang() { return current; }

/** 中文原文 → 当前语言文本。非字符串/空值原样返回。
 *  整句命中词典则用整句译文；否则对含中文的动态拼接串做逐段替换
 *  （如「地球 · 420 km · 引力 0.0014 u/s²」），结果带缓存。 */
let partKeys = null;
const partCache = new Map();
export function t(text) {
  if (typeof text !== 'string' || !text) return text;
  if (current === 'zh') return text;
  const exact = DICTS.en[text];
  if (exact) return exact;
  if (!/[\u3400-\u9fff]/.test(text)) return text;
  const cached = partCache.get(text);
  if (cached !== undefined) return cached;
  if (!partKeys) {
    partKeys = Object.keys(DICTS.en)
      .filter(k => /[\u3400-\u9fff]/.test(k))
      .sort((a, b) => b.length - a.length);
  }
  let out = text;
  for (const k of partKeys) {
    if (out.indexOf(k) >= 0) out = out.split(k).join(DICTS.en[k]);
  }
  if (out !== text && partCache.size < 4000) partCache.set(text, out);
  return out;
}

/** 带插值的翻译：t('已飞行 {n} 天', { n: 3 }) */
export function tf(text, vars) {
  const out = t(text);
  if (!vars) return out;
  return out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

/** 设置语言；返回是否真的发生了变化。 */
export function setLang(next) {
  if (next !== 'zh' && next !== 'en') return false;
  if (next === current) return false;
  current = next;
  try { localStorage.setItem(STORAGE_KEY, next); } catch (e) { /* ignore */ }
  applyStatic();
  applyAuto();
  window.dispatchEvent(new CustomEvent('i18n:change', { detail: { lang: next } }));
  return true;
}

export function toggleLang() { return setLang(current === 'zh' ? 'en' : 'zh'); }

/** 把静态 DOM 上的中文标记替换为当前语言。可重复调用（始终从 data-* 原文重取）。 */
export function applyStatic(root) {
  const scope = root || document;
  const nodes = scope.querySelectorAll
    ? scope.querySelectorAll('[data-i18n],[data-i18n-title],[data-i18n-ph],[data-i18n-html]')
    : [];
  nodes.forEach((el) => {
    if (el.dataset.i18n !== undefined) el.textContent = t(el.dataset.i18n);
    if (el.dataset.i18nTitle !== undefined) el.title = t(el.dataset.i18nTitle);
    if (el.dataset.i18nPh !== undefined) el.placeholder = t(el.dataset.i18nPh);
    if (el.dataset.i18nHtml !== undefined) el.innerHTML = t(el.dataset.i18nHtml);
  });
  document.documentElement.lang = current === 'zh' ? 'zh-CN' : 'en';
  document.title = t('太阳系 3D 立体场景 · 行星 · 卫星 · 探测器');
  const btn = document.getElementById('lang-toggle');
  if (btn) {
    btn.textContent = current === 'zh' ? 'EN' : '中';
    btn.title = t('切换语言 / Switch language');
  }
}

export { applyAuto, startAuto, stopAuto };

/** 模块加载后立刻应用静态文本，避免中文先闪一下；随后监听动态 DOM。 */
applyStatic();
applyAuto();
startAuto();
