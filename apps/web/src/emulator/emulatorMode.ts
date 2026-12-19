/** 模拟器运行模式：OS 模式进入 S60 外壳，直接模式全屏运行 JAR。 */
export type EmulatorMode = "os" | "direct";

export const EMULATOR_MODES: ReadonlyArray<{ id: EmulatorMode; label: string }> = [
  { id: "os", label: "OS 模式" },
  { id: "direct", label: "直接模式" },
];

export const DEFAULT_EMULATOR_MODE: EmulatorMode = "os";

const STORAGE_KEY = "j2me:mode";

/** 读取持久化运行模式；缺失或非法值默认 OS 模式。 */
export function loadEmulatorMode(): EmulatorMode {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === "direct"
      ? "direct"
      : DEFAULT_EMULATOR_MODE;
  } catch {
    return DEFAULT_EMULATOR_MODE;
  }
}

export function saveEmulatorMode(mode: EmulatorMode): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, mode);
  } catch {
    // 隐私模式或 Node 测试环境没有 localStorage
  }
}

/**
 * 从 URL 查询参数解析明确的模式覆盖。
 *
 * `?os=1` / `?os=0` 明确指定；带 `?jar=` 且未指定 `os` 时保持快速试玩直达直接模式。
 */
export function modeFromQuery(
  search: string | undefined = typeof window === "undefined" ? "" : window.location.search,
): EmulatorMode | undefined {
  const params = new URLSearchParams(search);
  const os = params.get("os");
  if (os === "1") return "os";
  if (os === "0") return "direct";
  if (params.has("jar")) return "direct";
  return undefined;
}

/** 启动模式：URL 覆盖优先，其次 localStorage，最后默认 OS 模式。 */
export function initialEmulatorMode(
  search: string | undefined = typeof window === "undefined" ? "" : window.location.search,
): EmulatorMode {
  return modeFromQuery(search) ?? loadEmulatorMode();
}

/**
 * 切换模式后要加载的目标地址：去掉会覆盖持久化选择的 `os` 与 `jar` 参数，
 * 保留 `device` 等其他参数；模式本身由已保存的 `j2me:mode` 决定。
 */
export function modeSwitchUrl(href: string): string {
  const url = new URL(href);
  url.searchParams.delete("os");
  url.searchParams.delete("jar");
  return url.toString();
}
