/**
 * 屏幕分辨率档案工具。
 *
 * 分辨率不由用户单独切换：设备档案自带原生分辨率，宿主从所选档案派生尺寸。
 * 尺寸定义由 `@gausszhou/j2me-symbian` 统一提供。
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

/** 把任意输入归一成受支持的档案 id，非法值回落到默认 240×320。 */
export function normalizeScreenSizeId(value: unknown): ScreenSizeId {
  return SCREEN_SIZES.some((item) => item.id === value)
    ? (value as ScreenSizeId)
    : DEFAULT_SCREEN_SIZE_ID;
}
