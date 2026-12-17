/** 纯几何布局的基本类型。布局层不含 DOM、不含 zrender 对象。 */

/** 屏幕坐标系中的矩形。 */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** OS 界面的三档紧凑字号（与 S60 外壳的固定栏高一致）。 */
export type OsFontRole = "small" | "normal" | "large";

export type TextAlign = "left" | "center" | "right";
export type TextVerticalAlign = "top" | "middle" | "bottom";
export type TextOverflow = "truncate" | "break" | "breakAll" | "none";

/**
 * 一段需要绘制的文字及其落点。
 *
 * 只给锚点、最大宽高和溢出策略，实际字形宽度与换行交给渲染器测量。
 * 这样 Node 里不需要字体，渲染器也不必复制坐标。
 */
export interface TextLayout {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly role: OsFontRole;
  readonly align: TextAlign;
  readonly verticalAlign: TextVerticalAlign;
  /** 最大宽度；配合 `overflow` 使用。 */
  readonly width?: number;
  /** 最大高度；配合 `lineOverflow` 使用。 */
  readonly height?: number;
  readonly overflow?: TextOverflow;
  readonly lineOverflow?: "truncate";
}
