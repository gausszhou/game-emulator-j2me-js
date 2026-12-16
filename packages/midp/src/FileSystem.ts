import type { Runtime } from "@gausszhou/j2me-cldc";
import type { FileStorage, PersistedFileSystem } from "@gausszhou/j2me-pal";

/**
 * MIDP 上运行的 JSR-75 FileConnection 与 MMAPI file:// 定位器共用的虚拟文件系统。
 *
 * 每个 Runtime 独立一份（与 RMS 的内存适配器一致），不依赖 Node `fs` 或浏览器 API；
 * 保留文件/目录、修改时间、隐藏与只读元数据，供能力测试与离线运行使用。
 */
export interface VirtualFileData {
  bytes: Uint8Array;
  lastModified: number;
  hidden: boolean;
  readOnly: boolean;
}

export interface VirtualDirectoryData {
  lastModified: number;
  hidden: boolean;
  readOnly: boolean;
}

interface FsState {
  files: Map<string, VirtualFileData>;
  dirs: Set<string>;
  dirMetadata: Map<string, VirtualDirectoryData>;
}

const statesByRuntime = new WeakMap<Runtime, FsState>();
const storageByRuntime = new WeakMap<Runtime, { storage: FileStorage; name: string }>();
/** 虚拟卷容量：8 MB，足够可玩且便于测试 availableSize。 */
export const VIRTUAL_VOLUME_SIZE = 8 * 1024 * 1024;

/**
 * 把宿主存储适配器接到该 Runtime 的虚拟盘，并恢复上次保存的快照。
 *
 * 之后所有文件/目录/元数据变更都会写入快照；同一 Runtime 重复调用时
 * 以新的绑定为准。
 */
export function attachVirtualFileStorage(
  runtime: Runtime,
  storage: FileStorage,
  name = "default",
): void {
  storageByRuntime.set(runtime, { storage, name });
  const snapshot = storage.load(name);
  if (!snapshot) return;
  const state = fsStateOf(runtime);
  state.files.clear();
  state.dirs.clear();
  state.dirMetadata.clear();
  state.dirs.add("/");
  for (const dir of snapshot.dirs ?? []) state.dirs.add(normalizeFsPath(dir));
  for (const metadata of snapshot.dirMetadata ?? []) {
    if (typeof metadata?.path !== "string") continue;
    const path = normalizeFsPath(metadata.path);
    state.dirMetadata.set(path, {
      lastModified: metadata.lastModified ?? 0,
      hidden: Boolean(metadata.hidden),
      readOnly: Boolean(metadata.readOnly),
    });
  }
  for (const file of snapshot.files ?? []) {
    if (typeof file?.path !== "string") continue;
    state.files.set(normalizeFsPath(file.path), {
      bytes: Uint8Array.from(file.bytes ?? [], (value) => value & 0xff),
      lastModified: file.lastModified ?? Date.now(),
      hidden: Boolean(file.hidden),
      readOnly: Boolean(file.readOnly),
    });
  }
  for (const dir of state.dirs) ensureDirectoryData(state, dir);
}

/** 立即把当前虚拟盘写回宿主存储（未接存储时无操作）。 */
export function persistVirtualFs(runtime: Runtime): void {
  const binding = storageByRuntime.get(runtime);
  if (!binding) return;
  const state = fsStateOf(runtime);
  const snapshot: PersistedFileSystem = {
    version: 1,
    dirs: [...state.dirs].sort(),
    dirMetadata: [...state.dirs]
      .sort()
      .map((dir) => ({
        path: dir,
        ...ensureDirectoryData(state, dir),
      })),
    files: [...state.files.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([path, file]) => ({
        path,
        bytes: [...file.bytes],
        lastModified: file.lastModified,
        hidden: file.hidden,
        readOnly: file.readOnly,
      })),
  };
  binding.storage.save(binding.name, snapshot);
}

export function normalizeFsPath(path: string): string {
  const withSlash = path.startsWith("/") ? path : `/${path}`;
  const parts: string[] = [];
  for (const part of withSlash.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `/${parts.join("/")}`;
}

export function fsStateOf(runtime: Runtime): FsState {
  let state = statesByRuntime.get(runtime);
  if (!state) {
    state = {
      files: new Map(),
      dirs: new Set(["/"]),
      dirMetadata: new Map([["/", { lastModified: 0, hidden: false, readOnly: false }]]),
    };
    statesByRuntime.set(runtime, state);
  }
  return state;
}

function ensureDirectoryData(state: FsState, path: string, timestamp = Date.now()): VirtualDirectoryData {
  let metadata = state.dirMetadata.get(path);
  if (!metadata) {
    metadata = { lastModified: timestamp, hidden: false, readOnly: false };
    state.dirMetadata.set(path, metadata);
  }
  return metadata;
}

export function filesOf(runtime: Runtime): Map<string, VirtualFileData> {
  return fsStateOf(runtime).files;
}

export function virtualFileExists(runtime: Runtime, path: string): boolean {
  return fsStateOf(runtime).files.has(normalizeFsPath(path));
}

export function virtualPathExists(runtime: Runtime, path: string): boolean {
  const normalized = normalizeFsPath(path);
  return virtualFileExists(runtime, normalized) || isVirtualDirectory(runtime, normalized);
}

export function isVirtualDirectory(runtime: Runtime, path: string): boolean {
  const normalized = normalizeFsPath(path);
  const state = fsStateOf(runtime);
  if (state.dirs.has(normalized)) return true;
  const prefix = normalized === "/" ? "/" : `${normalized}/`;
  for (const file of state.files.keys()) {
    if (file.startsWith(prefix)) return true;
  }
  return false;
}

export function readVirtualFile(runtime: Runtime, path: string): Uint8Array | undefined {
  const file = fsStateOf(runtime).files.get(normalizeFsPath(path));
  return file ? file.bytes.slice() : undefined;
}

export function writeVirtualFile(runtime: Runtime, path: string, bytes: Uint8Array): void {
  const normalized = normalizeFsPath(path);
  const state = fsStateOf(runtime);
  const previous = state.files.get(normalized);
  state.files.set(normalized, {
    bytes: bytes.slice(),
    lastModified: Date.now(),
    hidden: previous?.hidden ?? false,
    readOnly: previous?.readOnly ?? false,
  });
  // 自动补上父目录链，方便直接写 file:///a/b/c。
  let parent = normalized;
  while (parent.length > 1) {
    const index = parent.lastIndexOf("/");
    parent = index <= 0 ? "/" : parent.slice(0, index);
    state.dirs.add(parent);
    ensureDirectoryData(state, parent);
  }
  persistVirtualFs(runtime);
}

export function createVirtualFile(runtime: Runtime, path: string): boolean {
  const normalized = normalizeFsPath(path);
  if (virtualPathExists(runtime, normalized)) return false;
  writeVirtualFile(runtime, normalized, new Uint8Array(0));
  return true;
}

export function mkdirVirtual(runtime: Runtime, path: string): boolean {
  const normalized = normalizeFsPath(path);
  if (virtualPathExists(runtime, normalized)) return false;
  const state = fsStateOf(runtime);
  state.dirs.add(normalized);
  ensureDirectoryData(state, normalized);
  let parent = normalized;
  while (parent.length > 1) {
    const index = parent.lastIndexOf("/");
    parent = index <= 0 ? "/" : parent.slice(0, index);
    state.dirs.add(parent);
    ensureDirectoryData(state, parent);
  }
  persistVirtualFs(runtime);
  return true;
}

export function deleteVirtualPath(runtime: Runtime, path: string): boolean {
  const normalized = normalizeFsPath(path);
  const state = fsStateOf(runtime);
  if (state.files.delete(normalized)) {
    persistVirtualFs(runtime);
    return true;
  }
  if (normalized === "/") return false;
  const prefix = `${normalized}/`;
  let hasChild = false;
  for (const file of state.files.keys()) if (file.startsWith(prefix)) hasChild = true;
  for (const dir of state.dirs) if (dir.startsWith(prefix)) hasChild = true;
  if (hasChild) return false;
  const deleted = state.dirs.delete(normalized);
  if (deleted) {
    state.dirMetadata.delete(normalized);
    persistVirtualFs(runtime);
  }
  return deleted;
}

export function virtualFileData(runtime: Runtime, path: string): VirtualFileData | undefined {
  return fsStateOf(runtime).files.get(normalizeFsPath(path));
}

export function virtualFileSize(runtime: Runtime, path: string): number {
  const file = virtualFileData(runtime, path);
  return file ? file.bytes.length : -1;
}

export function virtualDirectoryData(runtime: Runtime, path: string): VirtualDirectoryData | undefined {
  const normalized = normalizeFsPath(path);
  const state = fsStateOf(runtime);
  if (!state.dirs.has(normalized)) return undefined;
  return ensureDirectoryData(state, normalized);
}

export function truncateVirtualFile(runtime: Runtime, path: string, size: number): void {
  const file = virtualFileData(runtime, path);
  if (!file) return;
  file.bytes = file.bytes.slice(0, size);
  file.lastModified = Date.now();
  persistVirtualFs(runtime);
}

export function renameVirtualPath(runtime: Runtime, from: string, to: string): boolean {
  const source = normalizeFsPath(from);
  const target = normalizeFsPath(to);
  if (source === target) return true;
  if (virtualPathExists(runtime, target)) return false;
  const state = fsStateOf(runtime);
  const file = state.files.get(source);
  if (file) {
    state.files.set(target, file);
    state.files.delete(source);
    persistVirtualFs(runtime);
    return true;
  }
  if (!isVirtualDirectory(runtime, source)) return false;
  const prefix = `${source}/`;
  for (const [path, data] of [...state.files]) {
    if (!path.startsWith(prefix)) continue;
    state.files.delete(path);
    state.files.set(`${target}${path.slice(source.length)}`, data);
  }
  for (const dir of [...state.dirs]) {
    if (dir === source || dir.startsWith(prefix)) {
      state.dirs.delete(dir);
      state.dirs.add(`${target}${dir.slice(source.length)}`);
    }
  }
  for (const [dir, metadata] of [...state.dirMetadata]) {
    if (dir === source || dir.startsWith(prefix)) {
      state.dirMetadata.delete(dir);
      state.dirMetadata.set(`${target}${dir.slice(source.length)}`, metadata);
    }
  }
  state.dirs.add(target);
  ensureDirectoryData(state, target);
  persistVirtualFs(runtime);
  return true;
}

export function listVirtualEntries(runtime: Runtime, directory: string): string[] {
  const dir = normalizeFsPath(directory);
  const prefix = dir === "/" ? "/" : `${dir}/`;
  const state = fsStateOf(runtime);
  const names = new Set<string>();
  for (const path of state.files.keys()) {
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    if (!rest) continue;
    names.add(rest.split("/")[0]!);
  }
  for (const path of state.dirs) {
    if (path === dir || !path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    if (!rest) continue;
    const child = rest.split("/")[0]!;
    names.add(`${child}/`);
  }
  return [...names].sort();
}

/** 兼容旧导出（Media / 测试使用）。 */
export function listVirtualFiles(runtime: Runtime, directory: string): string[] {
  return listVirtualEntries(runtime, directory);
}

export function virtualDirectorySize(runtime: Runtime, directory: string, includeSubDirs: boolean): number {
  const dir = normalizeFsPath(directory);
  const prefix = dir === "/" ? "/" : `${dir}/`;
  let total = 0;
  for (const [path, file] of fsStateOf(runtime).files) {
    if (!path.startsWith(prefix)) continue;
    if (!includeSubDirs) {
      const rest = path.slice(prefix.length);
      if (rest.includes("/")) continue;
    }
    total += file.bytes.length;
  }
  return total;
}

export function virtualUsedSize(runtime: Runtime): number {
  let total = 0;
  for (const file of fsStateOf(runtime).files.values()) total += file.bytes.length;
  return total;
}
