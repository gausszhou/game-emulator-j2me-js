/** 宿主上屏渲染器：Canvas2D 兼容路径或指定版本的 WebGL 加速路径。 */
export type RendererMode = "canvas2d" | "webgl1" | "webgl2";

export const RENDERER_MODES: ReadonlyArray<{ id: RendererMode; label: string }> = [
  { id: "canvas2d", label: "Canvas2D" },
  { id: "webgl1", label: "WebGL1" },
  { id: "webgl2", label: "WebGL2" },
];

const STORAGE_KEY = "j2me:renderer";

/** 解析 URL / 配置里的渲染器别名；未知值返回 null。 */
export function resolveRendererMode(raw: string | null | undefined): RendererMode | null {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "2d" || value === "canvas2d" || value === "canvas") return "canvas2d";
  if (value === "webgl1") return "webgl1";
  // 旧版通用的 `webgl` 选项优先使用 WebGL2，兼容既有 URL 与 localStorage。
  if (value === "webgl" || value === "webgl2") return "webgl2";
  return null;
}

/** 读取持久化渲染器；缺失或非法值默认 Canvas2D。 */
export function loadRendererMode(): RendererMode {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    return resolveRendererMode(raw) ?? "canvas2d";
  } catch {
    return "canvas2d";
  }
}

export function saveRendererMode(mode: RendererMode): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, mode);
  } catch {
    // 隐私模式或 Node 测试环境没有 localStorage
  }
}

/** 启动时的渲染器：URL `?renderer=` 优先，其次 localStorage，最后默认 Canvas2D。 */
export function initialRendererMode(
  search: string | undefined = typeof window === "undefined" ? undefined : window.location.search,
): RendererMode {
  if (search !== undefined) {
    const fromQuery = resolveRendererMode(new URLSearchParams(search).get("renderer"));
    if (fromQuery) return fromQuery;
  }
  return loadRendererMode();
}
