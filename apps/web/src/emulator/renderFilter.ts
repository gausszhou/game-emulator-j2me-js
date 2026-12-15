/** 屏幕渲染滤镜（只作用于宿主显示层，不修改核心 Surface）。 */
export type RenderFilter = "none" | "lcd";

export const RENDER_FILTERS: ReadonlyArray<{ id: RenderFilter; label: string }> = [
  { id: "none", label: "无滤镜" },
  { id: "lcd", label: "LCD" },
];

const STORAGE_KEY = "j2me:render-filter";

/** 从 localStorage 读取用户选择的滤镜；缺失或非法值一律回落到无滤镜。 */
export function loadRenderFilter(): RenderFilter {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    return raw === "lcd" ? "lcd" : "none";
  } catch {
    return "none";
  }
}

/** 写入 localStorage；存储不可用时静默忽略。 */
export function saveRenderFilter(filter: RenderFilter): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, filter);
  } catch {
    // 隐私模式或 Node 测试环境没有 localStorage
  }
}

/**
 * LCD 2×2 源像素网格亮度系数：
 * 偶数列/偶数行保持 1.0，奇数列或奇数行 ×0.85，行列交点 ×0.85² ≈ 0.7225。
 * 下标为 `((y & 1) << 1) | (x & 1)`。
 */
export const LCD_GRID_FACTORS: readonly number[] = [1, 0.85, 0.85, 0.85 * 0.85];

/**
 * 对 RGBA 像素缓冲原地应用滤镜。
 *
 * 只调亮度、不动 alpha 与色相；默认 none 直接返回，保持零开销原始路径。
 */
export function applyRenderFilter(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  filter: RenderFilter,
): void {
  if (filter !== "lcd") return;
  for (let y = 0; y < height; y += 1) {
    const rowOffset = (y & 1) << 1;
    const rowStart = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const factor = LCD_GRID_FACTORS[rowOffset | (x & 1)] ?? 1;
      if (factor === 1) continue;
      const index = rowStart + x * 4;
      pixels[index] = Math.round((pixels[index] ?? 0) * factor);
      pixels[index + 1] = Math.round((pixels[index + 1] ?? 0) * factor);
      pixels[index + 2] = Math.round((pixels[index + 2] ?? 0) * factor);
    }
  }
}
