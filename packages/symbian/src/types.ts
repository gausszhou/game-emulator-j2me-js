/**
 * OS 层的尺寸、记录与设置类型（ADR-0015 / ADR-0019）。
 *
 * 支持 128×160（早期彩屏）/ 176×208 / 176×220（S60v1/v2/N-Gage 世代）/
 * 208×208 / 240×320（S60 3rd，默认）/ 320×240（横屏 QWERTY）/ 360×640（S60 5th）；
 * `SCREEN` 保留为默认 240×320，旧代码可按默认尺寸继续调用 `appArea()`。
 * 应用调用 `setFullScreenMode(true)` 时应用区回到整屏尺寸。
 */

/** 任意屏幕尺寸（像素）。 */
export interface ScreenSize {
  readonly width: number;
  readonly height: number;
}

/** 可选屏幕档案 id，也是设置持久化的取值。 */
export type ScreenSizeId =
  | "128x160"
  | "176x208"
  | "176x220"
  | "208x208"
  | "240x320"
  | "320x240"
  | "360x640";

/** 带展示名的屏幕档案。 */
export interface NamedScreenSize extends ScreenSize {
  readonly id: ScreenSizeId;
  readonly label: string;
}

/** 支持的屏幕档案；设置页与 Shell 都按这张表切换。 */
export const SCREEN_SIZES = [
  { id: "128x160", label: "128×160", width: 128, height: 160 },
  { id: "176x208", label: "176×208", width: 176, height: 208 },
  { id: "176x220", label: "176×220", width: 176, height: 220 },
  { id: "208x208", label: "208×208", width: 208, height: 208 },
  { id: "240x320", label: "240×320", width: 240, height: 320 },
  { id: "320x240", label: "320×240", width: 320, height: 240 },
  { id: "360x640", label: "360×640", width: 360, height: 640 },
] as const satisfies readonly NamedScreenSize[];

/** 默认屏幕档案（240×320，保持既有会话尺寸不变）。 */
export const DEFAULT_SCREEN_SIZE: NamedScreenSize =
  SCREEN_SIZES.find((size) => size.id === "240x320")!;

/** 默认整屏尺寸。 */
export const SCREEN = {
  width: DEFAULT_SCREEN_SIZE.width,
  height: DEFAULT_SCREEN_SIZE.height,
} as const;

/** 状态栏高度（信号/电量/时钟）。 */
export const STATUS_BAR_HEIGHT = 24;

/** 底部软键栏高度（左/右软键文案）。 */
export const SOFTKEY_BAR_HEIGHT = 24;

/** 把设置值/尺寸对象归一成合法尺寸，非法值回落到默认 240×320。 */
export function resolveScreenSize(value: unknown): ScreenSize {
  if (value && typeof value === "object") {
    const { width, height } = value as Partial<ScreenSize>;
    if (
      Number.isInteger(width) &&
      Number.isInteger(height) &&
      (width as number) > 0 &&
      (height as number) > 0
    ) {
      return { width: width as number, height: height as number };
    }
    return { width: SCREEN.width, height: SCREEN.height };
  }
  if (typeof value === "string") {
    const match = SCREEN_SIZES.find((size) => size.id === value);
    if (match) return { width: match.width, height: match.height };
  }
  return { width: SCREEN.width, height: SCREEN.height };
}

/** 尺寸对象对应的已知档案 id；未知尺寸回落到默认 240×320 档案。 */
export function screenSizeId(size: ScreenSize): ScreenSizeId {
  const match = SCREEN_SIZES.find(
    (candidate) => candidate.width === size.width && candidate.height === size.height,
  );
  return match?.id ?? "240x320";
}

/** 展示用尺寸文案；未知尺寸直接拼宽高。 */
export function screenSizeLabel(size: ScreenSize): string {
  const match = SCREEN_SIZES.find(
    (candidate) => candidate.width === size.width && candidate.height === size.height,
  );
  return match?.label ?? `${size.width}×${size.height}`;
}

/** 循环切换到下一个分辨率档案。 */
export function nextScreenSizeId(current: ScreenSizeId): ScreenSizeId {
  const index = SCREEN_SIZES.findIndex((size) => size.id === current);
  return SCREEN_SIZES[(index + 1) % SCREEN_SIZES.length]!.id;
}

/** 应用区在整屏中的起始 y 与高度；缺省使用 240×320。 */
export function appArea(
  fullscreen: boolean,
  size: ScreenSize = SCREEN,
): { y: number; height: number } {
  if (fullscreen) return { y: 0, height: size.height };
  return {
    y: STATUS_BAR_HEIGHT,
    height: size.height - STATUS_BAR_HEIGHT - SOFTKEY_BAR_HEIGHT,
  };
}

/** 一个已安装套件（一个 JAR）。 */
export interface PackageRecord {
  /** 应用身份：`sha1(jar)` 的前 8 字节，16 位十六进制。 */
  uid: string;
  /** 套件显示名（`MIDlet-Name`；迁移时取旧库名）。 */
  name: string;
  /** `MIDlet-Version`，用于升级/降级判定；旧库迁移来的为空串。 */
  version: string;
  /** 来源：正常安装，还是从旧游戏库迁移。 */
  source: "install" | "migrated";
  installedAt: number;
  lastLaunched: number;
}

/** 一个菜单项：套件里的一个 MIDlet。 */
export interface AppRecord {
  /** 主键：`${uid}:${midletIndex}`。 */
  id: string;
  uid: string;
  midletName: string;
  vendor: string;
  version: string;
  /** MIDlet 主类名，启动时 `newInstance` 用它。 */
  className: string;
  midletIndex: number;
  /** 菜单图标（PNG/GIF 原始字节，取 `MIDlet-Icon`）。 */
  icon?: Uint8Array;
  installedAt: number;
  lastLaunched: number;
}

/** 某应用某存档的全部内容。形状与旧 RMS 适配器保持一致。 */
export interface RmsEntry {
  key: string;
  uid: string;
  store: string;
  data: unknown;
}

/** 系统设置键。 */
export type SettingKey = "osShell" | "osTheme" | `custom:${string}`;

/** 系统设置默认值。 */
export const DEFAULT_SETTINGS = {
  /** 外壳默认开启（ADR-0015 §3）。 */
  osShell: "on",
} as const;

/** 组合出应用记录主键。 */
export function appId(uid: string, midletIndex: number): string {
  return `${uid}:${midletIndex}`;
}

/** 组合出 RMS 主键。 */
export function rmsKey(uid: string, store: string): string {
  return `${uid}/${store}`;
}

/** 展示用的安装位置（S60 风格），不映射真实文件系统。 */
export function installPath(uid: string): string {
  return `C:\\system\\apps\\${uid}\\`;
}
