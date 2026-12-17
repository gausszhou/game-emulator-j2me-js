import type { OsFontRole } from "./primitives.ts";

/** 外壳紧凑档字号；应用字号设置不会影响这些固定栏。 */
export const OS_FONT_SIZES: Readonly<Record<OsFontRole, number>> = {
  small: 10,
  normal: 12,
  large: 16,
};

/** 点阵/系统字体都用同一行高，保证 Node 里的布局能与浏览器里的排版对齐。 */
export const OS_LINE_HEIGHTS: Readonly<Record<OsFontRole, number>> = {
  small: 10,
  normal: 12,
  large: 16,
};
