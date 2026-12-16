/**
 * 浏览器宿主的设备档案选择：档案定义在 `@gausszhou/j2me`，
 * 这里只负责持久化与「档案 → 屏幕尺寸档案」映射。
 */
import {
  DEFAULT_DEVICE_PROFILE,
  DEVICE_PROFILES,
  deviceKeyCode,
  findDeviceProfile,
  findDeviceProfileBySize,
  type DeviceFontSet,
  type DeviceKeymap,
  type DeviceKeyName,
  type DeviceProfile,
  type DeviceSoftkeys,
} from "@gausszhou/j2me";
import { normalizeScreenSizeId, type ScreenSizeId } from "./screenSize.ts";
import type { FontSize } from "./fontSize.ts";

export {
  DEFAULT_DEVICE_PROFILE,
  DEVICE_PROFILES,
  deviceKeyCode,
  findDeviceProfile,
  findDeviceProfileBySize,
};
export type { DeviceFontSet, DeviceKeymap, DeviceKeyName, DeviceProfile, DeviceSoftkeys };

export const DEVICE_PROFILE_STORAGE_KEY = "j2me:device-profile";
export const DEFAULT_DEVICE_PROFILE_ID = DEFAULT_DEVICE_PROFILE.id;

/** 把任意输入归一成受支持的设备档案 id，非法值回落到默认 S700。 */
export function normalizeDeviceProfileId(value: unknown): string {
  return typeof value === "string" && findDeviceProfile(value)
    ? value
    : DEFAULT_DEVICE_PROFILE_ID;
}

/** 从 localStorage 读取设备档案；缺失或非法值回落到默认 S700。 */
export function loadDeviceProfileId(): string {
  try {
    return normalizeDeviceProfileId(
      globalThis.localStorage?.getItem(DEVICE_PROFILE_STORAGE_KEY),
    );
  } catch {
    return DEFAULT_DEVICE_PROFILE_ID;
  }
}

/** 写入 localStorage；存储不可用时静默忽略。 */
export function saveDeviceProfileId(id: string): void {
  try {
    globalThis.localStorage?.setItem(
      DEVICE_PROFILE_STORAGE_KEY,
      normalizeDeviceProfileId(id),
    );
  } catch {
    // 隐私模式或 Node 测试环境没有 localStorage
  }
}

/** 解析档案 id；未知值回落到默认档案。 */
export function resolveDeviceProfile(id: unknown): DeviceProfile {
  return findDeviceProfile(normalizeDeviceProfileId(id)) ?? DEFAULT_DEVICE_PROFILE;
}

/** 设备档案的像素尺寸对应的屏幕分辨率档案 id。 */
export function deviceProfileSizeId(profile: DeviceProfile): ScreenSizeId {
  return normalizeScreenSizeId(`${profile.width}x${profile.height}`);
}

/** 设备档案字体集的中号档映射到宿主字号设置（非法值回落 14px）。 */
export function deviceProfileFontSize(profile: DeviceProfile): FontSize {
  const medium = profile.fontSet.medium;
  return medium === 12 || medium === 14 || medium === 16 ? medium : 14;
}
