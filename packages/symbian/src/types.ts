/**
 * OS 层的尺寸、记录与设置类型（ADR-0012）。
 *
 * 只有一种分辨率 240×320；`240×272` 不是第二套分辨率，而是扣掉状态栏与软键栏
 * 之后的应用区高度。应用调用 `setFullScreenMode(true)` 时应用区回到整屏。
 */

/** 整屏尺寸。全仓库唯一的分辨率。 */
export const SCREEN = { width: 240, height: 320 } as const;

/** 状态栏高度（信号/电量/时钟）。 */
export const STATUS_BAR_HEIGHT = 24;

/** 底部软键栏高度（左/右软键文案）。 */
export const SOFTKEY_BAR_HEIGHT = 24;

/** 应用区在整屏中的起始 y 与高度。 */
export function appArea(fullscreen: boolean): { y: number; height: number } {
  if (fullscreen) return { y: 0, height: SCREEN.height };
  return {
    y: STATUS_BAR_HEIGHT,
    height: SCREEN.height - STATUS_BAR_HEIGHT - SOFTKEY_BAR_HEIGHT,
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
  /** 外壳默认开启（ADR-0012 §3）。 */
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
