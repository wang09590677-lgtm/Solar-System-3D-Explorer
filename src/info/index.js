/**
 * 详情页内容聚合入口。
 *
 * 所有条目按 id 平铺到一张表里 —— 天体 id 与探测器 id 在 data.js 中
 * 本来就互不冲突，因此不需要按类型分开查询。
 */
import { PLANET_INFO } from './planets.js';
import { MOON_INFO } from './moons.js';
import { SPACECRAFT_INFO } from './spacecraft.js';

const ALL = { ...PLANET_INFO, ...MOON_INFO, ...SPACECRAFT_INFO };

/** 取某个 id 的详情内容；没有则返回 null（调用方据此隐藏按钮）。 */
export function getDetail(id) {
  if (!id) return null;
  return ALL[id] || null;
}

/** 是否已有该对象的详情页（用于决定要不要显示「查看详细资料」按钮）。 */
export function hasDetail(id) {
  return !!(id && ALL[id]);
}

/** 全部已有详情页的 id，供自检脚本核对覆盖率。 */
export function detailIds() {
  return Object.keys(ALL);
}
