/**
 * 浏览器宿主的屏幕分辨率设置：在 176×208 与 240×320 两套档案间切换。
 *
 * 尺寸定义由 `@gausszhou/j2me-symbian` 统一提供，宿主只负责 localStorage 持久化。
 */
import {
  DEFAULT_SCREEN_SIZE,
  SCREEN_SIZES,
  resolveScreenSize as resolve,
  type ScreenSize,
  type ScreenSizeId,
} from "@gausszhou/j2me-symbian";

export { SCREEN_SIZES, resolve as resolveScreenSize };
export type { ScreenSize, ScreenSizeId };

export const DEFAULT_SCREEN_SIZE_ID: ScreenSizeId = DEFAULT_SCREEN_SIZE.id;

const STORAGE_KEY = "j2me:screen-size";

/** 把任意输入归一成受支持的档案 id，非法值回落到默认 240×320。 */
export function normalizeScreenSizeId(value: unknown): ScreenSizeId {
  return SCREEN_SIZES.some((item) => item.id === value)
    ? (value as ScreenSizeId)
    : DEFAULT_SCREEN_SIZE_ID;
}

/** 从 localStorage 读取屏幕分辨率；缺失或非法值回落到 240×320。 */
export function loadScreenSize(): ScreenSizeId {
  try {
    return normalizeScreenSizeId(globalThis.localStorage?.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_SCREEN_SIZE_ID;
  }
}

/** 写入 localStorage；存储不可用时静默忽略。 */
export function saveScreenSize(size: ScreenSizeId): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, size);
  } catch {
    // 隐私模式或 Node 测试环境没有 localStorage
  }
}
