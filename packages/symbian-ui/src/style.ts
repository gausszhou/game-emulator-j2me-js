import {
  OS_FONT_SIZES,
  OS_LINE_HEIGHTS,
  S60,
  type OsFontRole,
  type Rect as LayoutRect,
  type TextLayout,
} from "@gausszhou/j2me-symbian";
import {
  LinearGradient,
  Rect,
  Text,
  type TextStyleProps,
} from "zrender";

/** 外壳字体模式：沿用浏览器宿主的「点阵 / 浏览器字体」设置。 */
export type FontRenderMode = "pixel" | "browser";

/** 浏览器字体模式使用的系统无衬线栈（与宿主既有配置一致）。 */
export const BROWSER_SANS_STACK =
  'Arial, Helvetica, "Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", "WenQuanYi Micro Hei", sans-serif';

const PIXEL_FAMILIES: Readonly<Record<OsFontRole, string>> = {
  small: '"GameHanFont 10px"',
  normal: '"GameHanFont 12px"',
  large: '"GameHanFont 16px"',
};

/** 0xRRGGBB → CSS 颜色。 */
export function hex(value: number): string {
  return `#${value.toString(16).padStart(6, "0")}`;
}

export function fontFamily(mode: FontRenderMode, role: OsFontRole): string {
  return mode === "pixel"
    ? `${PIXEL_FAMILIES[role]}, ${BROWSER_SANS_STACK}`
    : BROWSER_SANS_STACK;
}

export function textStyle(
  layout: TextLayout,
  mode: FontRenderMode,
  fill: string,
): TextStyleProps {
  return {
    text: layout.text,
    x: layout.x,
    y: layout.y,
    fill,
    align: layout.align,
    verticalAlign: layout.verticalAlign,
    fontSize: OS_FONT_SIZES[layout.role],
    fontFamily: fontFamily(mode, layout.role),
    lineHeight: OS_LINE_HEIGHTS[layout.role],
    ...(layout.width === undefined ? {} : { width: layout.width }),
    ...(layout.height === undefined ? {} : { height: layout.height }),
    ...(layout.overflow === undefined ? {} : { overflow: layout.overflow }),
    ...(layout.lineOverflow === undefined ? {} : { lineOverflow: layout.lineOverflow }),
  };
}

export function applyText(
  element: Text,
  layout: TextLayout,
  mode: FontRenderMode,
  fill: string,
): void {
  element.setStyle(textStyle(layout, mode, fill));
}

export function applyRect(element: Rect, rect: LayoutRect): void {
  element.setShape({
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  });
}

export function setIgnored(element: { ignore: boolean }, ignored: boolean): void {
  element.ignore = ignored;
}

/** 内容区自上而下的 S60 渐变。 */
export const contentGradient = new LinearGradient(0, 0, 0, 1, [
  { offset: 0, color: hex(S60.contentTop) },
  { offset: 1, color: hex(S60.contentBottom) },
]);

/** 透明但可参与 zrender 命中测试的填充。 */
export const TRANSPARENT = "rgba(0,0,0,0)";
