/** 应用字号档位：三档统一为 12px / 14px / 16px，浏览器字体与点阵字体共用。 */
export type FontSize = 12 | 14 | 16;

export const FONT_SIZES: ReadonlyArray<{ id: FontSize; label: string }> = [
  { id: 12, label: "12px" },
  { id: 14, label: "14px" },
  { id: 16, label: "16px" },
];

/** 默认字号 14px：配合 SMALL/MEDIUM/LARGE 的 ±2px 阶差，默认三档正好是 12/14/16px。 */
export const DEFAULT_FONT_SIZE: FontSize = 14;

const STORAGE_KEY = "j2me:font-size";

/** 从 localStorage 读取字号；缺失或非法值回落到默认 14px。 */
export function loadFontSize(): FontSize {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    const value = Number(raw);
    return FONT_SIZES.some((item) => item.id === value) ? (value as FontSize) : DEFAULT_FONT_SIZE;
  } catch {
    return DEFAULT_FONT_SIZE;
  }
}

/** 写入 localStorage；存储不可用时静默忽略。 */
export function saveFontSize(size: FontSize): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, String(size));
  } catch {
    // 隐私模式或 Node 测试环境没有 localStorage
  }
}
