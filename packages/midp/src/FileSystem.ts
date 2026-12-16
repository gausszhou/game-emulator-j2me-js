import type { Runtime } from "@gausszhou/j2me-cldc";

/**
 * MIDP 上运行的 JSR-75 FileConnection 与 MMAPI file:// 定位器共用的虚拟文件系统。
 *
 * 每个 Runtime 独立一份（与 RMS 的内存适配器一致），不依赖 Node `fs` 或浏览器 API；
 * 宿主以后可以注入持久化实现，但默认在内存里提供完整读写/目录语义。
 */
type Files = Map<string, Uint8Array>;

const filesByRuntime = new WeakMap<Runtime, Files>();

export function normalizeFsPath(path: string): string {
  const withSlash = path.startsWith("/") ? path : `/${path}`;
  const parts: string[] = [];
  for (const part of withSlash.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return `/${parts.join("/")}`;
}

export function filesOf(runtime: Runtime): Files {
  let files = filesByRuntime.get(runtime);
  if (!files) {
    files = new Map();
    filesByRuntime.set(runtime, files);
  }
  return files;
}

export function readVirtualFile(runtime: Runtime, path: string): Uint8Array | undefined {
  const value = filesOf(runtime).get(normalizeFsPath(path));
  return value ? value.slice() : undefined;
}

export function writeVirtualFile(runtime: Runtime, path: string, bytes: Uint8Array): void {
  filesOf(runtime).set(normalizeFsPath(path), bytes.slice());
}

export function deleteVirtualFile(runtime: Runtime, path: string): boolean {
  return filesOf(runtime).delete(normalizeFsPath(path));
}

export function virtualFileExists(runtime: Runtime, path: string): boolean {
  return filesOf(runtime).has(normalizeFsPath(path));
}

export function listVirtualFiles(runtime: Runtime, directory: string): string[] {
  const dir = normalizeFsPath(directory);
  const prefix = dir === "/" ? "/" : `${dir}/`;
  const names: string[] = [];
  for (const path of filesOf(runtime).keys()) {
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    if (rest.length === 0) continue;
    const first = rest.split("/")[0]!;
    names.push(first);
  }
  return [...new Set(names)];
}
