/** 字体渲染模式：默认用浏览器系统字体，备选随包分发的点阵字体。 */
export type FontRenderMode = "browser" | "pixel";

export const FONT_RENDER_MODES: ReadonlyArray<{ id: FontRenderMode; label: string }> = [
  { id: "browser", label: "浏览器字体" },
  { id: "pixel", label: "点阵字体" },
];

const STORAGE_KEY = "j2me:font-render";

/** 从 localStorage 读取字体渲染模式；缺失或非法值一律回落到浏览器字体。 */
export function loadFontRenderMode(): FontRenderMode {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    return raw === "pixel" ? "pixel" : "browser";
  } catch {
    return "browser";
  }
}

/** 写入 localStorage；存储不可用时静默忽略。 */
export function saveFontRenderMode(mode: FontRenderMode): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, mode);
  } catch {
    // 隐私模式或 Node 测试环境没有 localStorage
  }
}
