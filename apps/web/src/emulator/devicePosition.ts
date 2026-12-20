/** 手机模型在页面中的垂直位置。 */
export const DEVICE_POSITIONS = [
  { id: "top", label: "居上" },
  { id: "center", label: "居中" },
  { id: "bottom", label: "居下" },
] as const;

export type DevicePosition = (typeof DEVICE_POSITIONS)[number]["id"];

export const DEFAULT_DEVICE_POSITION: DevicePosition = "top";

const STORAGE_KEY = "j2me:device-position";

/** 从 localStorage 读取机身位置；缺失或非法值回落到居上。 */
export function loadDevicePosition(): DevicePosition {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    return raw === "center" || raw === "bottom" ? raw : DEFAULT_DEVICE_POSITION;
  } catch {
    return DEFAULT_DEVICE_POSITION;
  }
}

/** 写入 localStorage；存储不可用时静默忽略。 */
export function saveDevicePosition(position: DevicePosition): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, position);
  } catch {
    // 隐私模式或 Node 测试环境没有 localStorage
  }
}
