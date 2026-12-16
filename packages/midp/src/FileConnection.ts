import {
  ClassFile,
  ConstantPool,
  JavaException,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import {
  VIRTUAL_VOLUME_SIZE,
  createVirtualFile,
  deleteVirtualPath,
  isVirtualDirectory,
  listVirtualEntries,
  mkdirVirtual,
  normalizeFsPath,
  readVirtualFile,
  renameVirtualPath,
  truncateVirtualFile,
  virtualDirectorySize,
  virtualDirectoryData,
  virtualFileData,
  virtualFileExists,
  virtualFileSize,
  virtualPathExists,
  virtualUsedSize,
  writeVirtualFile,
  persistVirtualFs,
} from "./FileSystem.ts";

const PUBLIC = 0x0001;
const STATIC = 0x0008;
const NATIVE = 0x0100;

const FILE_CONNECTION = "javax/microedition/io/file/FileConnection";
const FILE_SYSTEM_LISTENER = "javax/microedition/io/file/FileSystemListener";
const CONNECTION_CLOSED = "javax/microedition/io/ConnectionClosedException";
const FILE_CLOSED = "javax/microedition/io/file/ConnectionClosedException";
const FILE_OUTPUT = "javax/microedition/io/file/FileConnectionOutputStream";
const FILE_SYSTEM_REGISTRY = "javax/microedition/io/file/FileSystemRegistry";
const FILE_ENUMERATION = "javax/microedition/io/file/FileConnectionEnumeration";

const READ = 1;
const WRITE = 2;
const READ_WRITE = 3;

interface FileConnectionState {
  readonly runtime: Runtime;
  path: string;
  readonly url: string;
  readonly mode: number;
  closed: boolean;
}

interface FileOutputState {
  readonly connection: FileConnectionState;
  bytes: number[];
  offset: number;
  closed: boolean;
}

interface FileEnumerationState {
  readonly names: string[];
  index: number;
}

function nativeMethod(name: string, descriptor: string, isStatic = false): MethodInfo {
  return {
    access: PUBLIC | NATIVE | (isStatic ? STATIC : 0),
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

function classDef(
  name: string,
  superName: string,
  methods: MethodInfo[],
  options: { interfaces?: string[]; access?: number; fields?: ClassFile["fields"] } = {},
): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: options.access ?? PUBLIC,
    superName,
    interfaces: options.interfaces ?? [],
    fields: options.fields ?? [],
    methods,
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

function throwJava(runtime: Runtime, className: string, message: string): never {
  const handle = runtime.allocateObject(className);
  runtime.setField(handle, "__message", runtime.internString(message));
  throw new JavaException(handle);
}

function parseFileUrl(url: string): string {
  let rest = url.slice("file://".length);
  // file:///path 或 file://localhost/path
  if (rest.startsWith("localhost/")) rest = rest.slice("localhost".length);
  if (!rest.startsWith("/")) rest = `/${rest}`;
  try {
    rest = decodeURIComponent(rest);
  } catch {
    // 保留原路径
  }
  return normalizeFsPath(rest);
}

function openFileConnection(runtime: Runtime, url: string, mode = READ_WRITE): number {
  const state: FileConnectionState = {
    runtime,
    path: parseFileUrl(url),
    url,
    mode,
    closed: false,
  };
  return runtime.allocateNative(FILE_CONNECTION, state);
}

function connOf(runtime: Runtime, handle: number): FileConnectionState {
  const state = runtime.hostAt<FileConnectionState>(handle);
  if (state.closed) {
    throwJava(runtime, CONNECTION_CLOSED, `FileConnection 已关闭：${state.url}`);
  }
  return state;
}

function requireRead(runtime: Runtime, state: FileConnectionState): void {
  if ((state.mode & READ) === 0) {
    throwJava(runtime, "java/io/IOException", `FileConnection 没有读权限：${state.url}`);
  }
}

function requireWrite(runtime: Runtime, state: FileConnectionState): void {
  if ((state.mode & WRITE) === 0) {
    throwJava(runtime, "java/io/IOException", `FileConnection 没有写权限：${state.url}`);
  }
}

function fileArray(runtime: Runtime, bytes: Uint8Array): number {
  const handle = runtime.allocateArray("B", bytes.length);
  const values = runtime.arrayAt(handle).values;
  for (let i = 0; i < bytes.length; i += 1) values[i] = bytes[i] ?? 0;
  return handle;
}

function makeInputStream(runtime: Runtime, bytes: Uint8Array, offset = 0): number {
  const handle = runtime.allocateObject("java/io/ByteArrayInputStream");
  const array = fileArray(runtime, bytes);
  runtime.setField(handle, "__bytes", array);
  runtime.setField(handle, "__offset", offset);
  runtime.setField(handle, "__count", bytes.length);
  runtime.setField(handle, "__position", 0);
  return handle;
}

function makeOutputStream(runtime: Runtime, state: FileConnectionState, offset: number): number {
  const current = readVirtualFile(runtime, state.path) ?? new Uint8Array(0);
  const output: FileOutputState = {
    connection: state,
    bytes: [],
    offset: Math.max(0, offset),
    closed: false,
  };
  if (offset > current.length) {
    throwJava(runtime, "java/io/IOException", `openOutputStream 偏移超出文件长度：${offset}`);
  }
  return runtime.allocateNative(FILE_OUTPUT, output);
}

function writeOutput(runtime: Runtime, output: FileOutputState): void {
  const conn = output.connection;
  if (conn.closed) throwJava(runtime, CONNECTION_CLOSED, `FileConnection 已关闭：${conn.url}`);
  const target = conn.path;
  const state = virtualFileData(runtime, target);
  if (state?.readOnly) throwJava(runtime, "java/io/IOException", `文件只读：${conn.url}`);
  const written = Uint8Array.from(output.bytes, (value) => value & 0xff);
  if (output.offset > 0) {
    const current = readVirtualFile(runtime, target) ?? new Uint8Array(0);
    const combined = new Uint8Array(Math.max(current.length, output.offset + written.length));
    combined.set(current, 0);
    combined.set(written, output.offset);
    writeVirtualFile(runtime, target, combined);
  } else {
    writeVirtualFile(runtime, target, written);
  }
}

function closeOutput(runtime: Runtime, handle: number): void {
  const output = runtime.hostAt<FileOutputState>(handle);
  if (output.closed) return;
  writeOutput(runtime, output);
  output.closed = true;
}

export function installFileConnection(runtime: Runtime): void {
  if (runtime.getClass(FILE_CONNECTION)) return;

  const closedClass = classDef(CONNECTION_CLOSED, "java/io/IOException", [
    nativeMethod("<init>", "()V"),
    nativeMethod("<init>", "(Ljava/lang/String;)V"),
  ]);
  runtime.defineCoreClass(closedClass);
  runtime.registerNative(CONNECTION_CLOSED, "<init>", "()V", () => undefined);
  runtime.registerNative(CONNECTION_CLOSED, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__message", args[1]);
    return undefined;
  });
  if (!runtime.getClass(FILE_CLOSED)) {
    runtime.defineCoreClass(classDef(FILE_CLOSED, "java/io/IOException", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
    ]));
    runtime.registerNative(FILE_CLOSED, "<init>", "()V", () => undefined);
    runtime.registerNative(FILE_CLOSED, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
      runtime_.setField(args[0], "__message", args[1]);
      return undefined;
    });
  }

  runtime.defineCoreClass(
    classDef(FILE_SYSTEM_LISTENER, "java/lang/Object", [
      {
        access: PUBLIC | 0x0400,
        name: "rootChanged",
        descriptor: "(ILjava/lang/String;)V",
        attributes: [],
        code: null,
      },
    ]),
  );

  runtime.defineCoreClass(
    classDef(FILE_CONNECTION, "java/lang/Object", [
      nativeMethod("exists", "()Z"),
      nativeMethod("canRead", "()Z"),
      nativeMethod("canWrite", "()Z"),
      nativeMethod("create", "()V"),
      nativeMethod("delete", "()V"),
      nativeMethod("mkdir", "()V"),
      nativeMethod("openInputStream", "()Ljava/io/InputStream;"),
      nativeMethod("openInputStream", "(J)Ljava/io/InputStream;"),
      nativeMethod("openOutputStream", "()Ljava/io/OutputStream;"),
      nativeMethod("openOutputStream", "(J)Ljava/io/OutputStream;"),
      nativeMethod("directorySize", "(Z)J"),
      nativeMethod("fileSize", "()J"),
      nativeMethod("lastModified", "()J"),
      nativeMethod("totalSize", "()J"),
      nativeMethod("usedSize", "()J"),
      nativeMethod("availableSize", "()J"),
      nativeMethod("isHidden", "()Z"),
      nativeMethod("setHidden", "(Z)V"),
      nativeMethod("setReadOnly", "()V"),
      nativeMethod("setWritable", "()V"),
      nativeMethod("truncate", "(J)V"),
      nativeMethod("rename", "(Ljava/lang/String;)V"),
      nativeMethod("list", "()Ljava/util/Enumeration;"),
      nativeMethod("list", "(Ljava/lang/String;Z)Ljava/util/Enumeration;"),
      nativeMethod("getName", "()Ljava/lang/String;"),
      nativeMethod("getPath", "()Ljava/lang/String;"),
      nativeMethod("getURL", "()Ljava/lang/String;"),
      nativeMethod("isDirectory", "()Z"),
      nativeMethod("close", "()V"),
    ]),
  );

  runtime.defineCoreClass(
    classDef(FILE_OUTPUT, "java/io/OutputStream", [
      nativeMethod("write", "(I)V"),
      nativeMethod("write", "([BII)V"),
      nativeMethod("flush", "()V"),
      nativeMethod("close", "()V"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(FILE_ENUMERATION, "java/util/Enumeration", [
      nativeMethod("hasMoreElements", "()Z"),
      nativeMethod("nextElement", "()Ljava/lang/Object;"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(FILE_SYSTEM_REGISTRY, "java/lang/Object", [
      nativeMethod("listRoots", "()Ljava/util/Enumeration;", true),
      nativeMethod("addRootListener", "(Ljavax/microedition/io/file/FileSystemListener;)Z", true),
      nativeMethod("removeRootListener", "(Ljavax/microedition/io/file/FileSystemListener;)Z", true),
    ], { access: PUBLIC | 0x0010 }),
  );
  const rootListeners: number[] = [];

  const stateOf = (runtime_: Runtime, handle: number): FileConnectionState => connOf(runtime_, handle);

  runtime.registerNative(FILE_CONNECTION, "exists", "()Z", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireRead(runtime_, state);
    return virtualPathExists(runtime_, state.path) ? 1 : 0;
  });
  runtime.registerNative(FILE_CONNECTION, "canRead", "()Z", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    return (state.mode & READ) !== 0 ? 1 : 0;
  });
  runtime.registerNative(FILE_CONNECTION, "canWrite", "()Z", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    if ((state.mode & WRITE) === 0) return 0;
    if (isVirtualDirectory(runtime_, state.path)) {
      return virtualDirectoryData(runtime_, state.path)?.readOnly ? 0 : 1;
    }
    const data = virtualFileData(runtime_, state.path);
    return data?.readOnly ? 0 : 1;
  });
  runtime.registerNative(FILE_CONNECTION, "create", "()V", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireWrite(runtime_, state);
    if (!createVirtualFile(runtime_, state.path)) {
      throwJava(runtime_, "java/io/IOException", `文件已存在：${state.url}`);
    }
    return undefined;
  });
  runtime.registerNative(FILE_CONNECTION, "mkdir", "()V", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireWrite(runtime_, state);
    if (!mkdirVirtual(runtime_, state.path)) {
      throwJava(runtime_, "java/io/IOException", `目录已存在：${state.url}`);
    }
    return undefined;
  });
  runtime.registerNative(FILE_CONNECTION, "delete", "()V", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireWrite(runtime_, state);
    if (!virtualPathExists(runtime_, state.path)) {
      throwJava(runtime_, "java/io/IOException", `路径不存在：${state.url}`);
    }
    if (!deleteVirtualPath(runtime_, state.path)) {
      throwJava(runtime_, "java/io/IOException", `目录非空或无法删除：${state.url}`);
    }
    return undefined;
  });
  const openInput = (runtime_: Runtime, args: readonly number[], offset: number): number => {
    const state = stateOf(runtime_, args[0]);
    requireRead(runtime_, state);
    if (isVirtualDirectory(runtime_, state.path)) {
      throwJava(runtime_, "java/io/IOException", `不能把目录当文件打开：${state.url}`);
    }
    if (!virtualFileExists(runtime_, state.path)) {
      throwJava(runtime_, "java/io/IOException", `文件不存在：${state.url}`);
    }
    const bytes = readVirtualFile(runtime_, state.path) ?? new Uint8Array(0);
    if (offset < 0 || offset > bytes.length) {
      throwJava(runtime_, "java/io/IOException", `文件偏移非法：${offset}`);
    }
    return makeInputStream(runtime_, bytes.slice(offset), 0);
  };
  runtime.registerNative(FILE_CONNECTION, "openInputStream", "()Ljava/io/InputStream;", (runtime_, args) =>
    openInput(runtime_, args, 0),
  );
  runtime.registerNative(FILE_CONNECTION, "openInputStream", "(J)Ljava/io/InputStream;", (runtime_, args) =>
    openInput(runtime_, args, args[1] * 4294967296 + (args[2] >>> 0)),
  );
  runtime.registerNative(FILE_CONNECTION, "openOutputStream", "()Ljava/io/OutputStream;", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireWrite(runtime_, state);
    if (isVirtualDirectory(runtime_, state.path)) {
      throwJava(runtime_, "java/io/IOException", `不能把目录当文件打开：${state.url}`);
    }
    const data = virtualFileData(runtime_, state.path);
    if (data?.readOnly) throwJava(runtime_, "java/io/IOException", `文件只读：${state.url}`);
    return makeOutputStream(runtime_, state, 0);
  });
  runtime.registerNative(FILE_CONNECTION, "openOutputStream", "(J)Ljava/io/OutputStream;", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireWrite(runtime_, state);
    if (isVirtualDirectory(runtime_, state.path)) {
      throwJava(runtime_, "java/io/IOException", `不能把目录当文件打开：${state.url}`);
    }
    const data = virtualFileData(runtime_, state.path);
    if (data?.readOnly) throwJava(runtime_, "java/io/IOException", `文件只读：${state.url}`);
    const offset = args[1] * 4294967296 + (args[2] >>> 0);
    return makeOutputStream(runtime_, state, offset);
  });
  runtime.registerNative(FILE_CONNECTION, "directorySize", "(Z)J", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireRead(runtime_, state);
    if (!isVirtualDirectory(runtime_, state.path)) {
      throwJava(runtime_, "java/io/IOException", `不是目录：${state.url}`);
    }
    return virtualDirectorySize(runtime_, state.path, args[1] !== 0);
  });
  runtime.registerNative(FILE_CONNECTION, "fileSize", "()J", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireRead(runtime_, state);
    if (isVirtualDirectory(runtime_, state.path)) {
      throwJava(runtime_, "java/io/IOException", `目录没有文件大小：${state.url}`);
    }
    return virtualFileSize(runtime_, state.path);
  });
  runtime.registerNative(FILE_CONNECTION, "lastModified", "()J", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireRead(runtime_, state);
    if (isVirtualDirectory(runtime_, state.path)) {
      return virtualDirectoryData(runtime_, state.path)?.lastModified ?? 0;
    }
    return virtualFileData(runtime_, state.path)?.lastModified ?? 0;
  });
  runtime.registerNative(FILE_CONNECTION, "totalSize", "()J", (runtime_, args) => {
    requireRead(runtime_, stateOf(runtime_, args[0]));
    return VIRTUAL_VOLUME_SIZE;
  });
  runtime.registerNative(FILE_CONNECTION, "usedSize", "()J", (runtime_, args) => {
    requireRead(runtime_, stateOf(runtime_, args[0]));
    return virtualUsedSize(runtime_);
  });
  runtime.registerNative(FILE_CONNECTION, "availableSize", "()J", (runtime_, args) => {
    requireRead(runtime_, stateOf(runtime_, args[0]));
    return Math.max(0, VIRTUAL_VOLUME_SIZE - virtualUsedSize(runtime_));
  });
  runtime.registerNative(FILE_CONNECTION, "isHidden", "()Z", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireRead(runtime_, state);
    if (isVirtualDirectory(runtime_, state.path)) {
      return virtualDirectoryData(runtime_, state.path)?.hidden ? 1 : 0;
    }
    return virtualFileData(runtime_, state.path)?.hidden ? 1 : 0;
  });
  runtime.registerNative(FILE_CONNECTION, "setHidden", "(Z)V", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireWrite(runtime_, state);
    if (isVirtualDirectory(runtime_, state.path)) {
      const metadata = virtualDirectoryData(runtime_, state.path);
      if (!metadata) throwJava(runtime_, "java/io/IOException", `路径不存在：${state.url}`);
      metadata.hidden = args[1] !== 0;
      persistVirtualFs(runtime_);
      return undefined;
    }
    const data = virtualFileData(runtime_, state.path);
    if (!data) throwJava(runtime_, "java/io/IOException", `路径不存在：${state.url}`);
    data.hidden = args[1] !== 0;
    persistVirtualFs(runtime_);
    return undefined;
  });
  runtime.registerNative(FILE_CONNECTION, "setReadOnly", "()V", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireWrite(runtime_, state);
    if (isVirtualDirectory(runtime_, state.path)) {
      const metadata = virtualDirectoryData(runtime_, state.path);
      if (!metadata) throwJava(runtime_, "java/io/IOException", `目录不存在：${state.url}`);
      metadata.readOnly = true;
      persistVirtualFs(runtime_);
      return undefined;
    }
    const data = virtualFileData(runtime_, state.path);
    if (!data) throwJava(runtime_, "java/io/IOException", `文件不存在：${state.url}`);
    data.readOnly = true;
    persistVirtualFs(runtime_);
    return undefined;
  });
  runtime.registerNative(FILE_CONNECTION, "setWritable", "()V", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireWrite(runtime_, state);
    if (isVirtualDirectory(runtime_, state.path)) {
      const metadata = virtualDirectoryData(runtime_, state.path);
      if (!metadata) throwJava(runtime_, "java/io/IOException", `目录不存在：${state.url}`);
      metadata.readOnly = false;
      persistVirtualFs(runtime_);
      return undefined;
    }
    const data = virtualFileData(runtime_, state.path);
    if (!data) throwJava(runtime_, "java/io/IOException", `文件不存在：${state.url}`);
    data.readOnly = false;
    persistVirtualFs(runtime_);
    return undefined;
  });
  runtime.registerNative(FILE_CONNECTION, "truncate", "(J)V", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireWrite(runtime_, state);
    const size = args[1] * 4294967296 + (args[2] >>> 0);
    const data = virtualFileData(runtime_, state.path);
    if (!data) throwJava(runtime_, "java/io/IOException", `文件不存在：${state.url}`);
    if (size < 0 || size > data.bytes.length) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `truncate 长度非法：${size}`);
    }
    truncateVirtualFile(runtime_, state.path, size);
    return undefined;
  });
  runtime.registerNative(FILE_CONNECTION, "rename", "(Ljava/lang/String;)V", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireWrite(runtime_, state);
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "rename 的新名称为 null");
    const newName = runtime_.stringAt(args[1]);
    if (newName.length === 0 || newName.includes("/")) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `rename 的新名称非法：${newName}`);
    }
    const slash = state.path.lastIndexOf("/");
    const parent = slash <= 0 ? "/" : state.path.slice(0, slash);
    const target = normalizeFsPath(`${parent === "/" ? "" : parent}/${newName}`);
    if (!renameVirtualPath(runtime_, state.path, target)) {
      throwJava(runtime_, "java/io/IOException", `重命名失败：${state.url}`);
    }
    state.path = target;
    return undefined;
  });
  const makeEnumeration = (runtime_: Runtime, names: string[]): number =>
    runtime_.allocateNative(FILE_ENUMERATION, { names, index: 0 } satisfies FileEnumerationState);
  runtime.registerNative(FILE_CONNECTION, "list", "()Ljava/util/Enumeration;", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireRead(runtime_, state);
    if (!isVirtualDirectory(runtime_, state.path)) {
      throwJava(runtime_, "java/io/IOException", `不是目录：${state.url}`);
    }
    return makeEnumeration(runtime_, listVirtualEntries(runtime_, state.path));
  });
  runtime.registerNative(FILE_CONNECTION, "list", "(Ljava/lang/String;Z)Ljava/util/Enumeration;", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireRead(runtime_, state);
    if (!isVirtualDirectory(runtime_, state.path)) {
      throwJava(runtime_, "java/io/IOException", `不是目录：${state.url}`);
    }
    const filter = args[1] === 0 ? "" : runtime_.stringAt(args[1]);
    const includeHidden = args[2] !== 0;
    const names = listVirtualEntries(runtime_, state.path).filter((name) => {
      const childPath = normalizeFsPath(`${state.path}/${name.replace(/\/$/, "")}`);
      const hidden =
        virtualFileData(runtime_, childPath)?.hidden ??
        virtualDirectoryData(runtime_, childPath)?.hidden ??
        false;
      if (hidden && !includeHidden) return false;
      if (!filter) return true;
      return name.startsWith(filter) || name.includes(filter);
    });
    return makeEnumeration(runtime_, names);
  });
  runtime.registerNative(FILE_CONNECTION, "getName", "()Ljava/lang/String;", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    if (state.path === "/") return runtime_.internString("/");
    const name = state.path.slice(state.path.lastIndexOf("/") + 1);
    return runtime_.internString(isVirtualDirectory(runtime_, state.path) ? `${name}/` : name);
  });
  runtime.registerNative(FILE_CONNECTION, "getPath", "()Ljava/lang/String;", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    return runtime_.internString(state.path);
  });
  runtime.registerNative(FILE_CONNECTION, "getURL", "()Ljava/lang/String;", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    return runtime_.internString(state.url);
  });
  runtime.registerNative(FILE_CONNECTION, "isDirectory", "()Z", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    requireRead(runtime_, state);
    return isVirtualDirectory(runtime_, state.path) ? 1 : 0;
  });
  runtime.registerNative(FILE_CONNECTION, "close", "()V", (runtime_, args) => {
    const state = runtime_.hostAt<FileConnectionState>(args[0]);
    state.closed = true;
    return undefined;
  });

  runtime.registerNative(FILE_OUTPUT, "write", "(I)V", (runtime_, args) => {
    const output = runtime_.hostAt<FileOutputState>(args[0]);
    if (output.closed) throwJava(runtime_, CONNECTION_CLOSED, "输出流已关闭");
    output.bytes.push((args[1] ?? 0) & 0xff);
    return undefined;
  });
  runtime.registerNative(FILE_OUTPUT, "write", "([BII)V", (runtime_, args) => {
    const output = runtime_.hostAt<FileOutputState>(args[0]);
    if (output.closed) throwJava(runtime_, CONNECTION_CLOSED, "输出流已关闭");
    const values = runtime_.arrayAt(args[1]).values;
    const offset = args[2] ?? 0;
    const length = args[3] ?? 0;
    for (let i = 0; i < length; i += 1) output.bytes.push((values[offset + i] ?? 0) & 0xff);
    return undefined;
  });
  runtime.registerNative(FILE_OUTPUT, "flush", "()V", (runtime_, args) => {
    const output = runtime_.hostAt<FileOutputState>(args[0]);
    if (output.closed) throwJava(runtime_, CONNECTION_CLOSED, "输出流已关闭");
    writeOutput(runtime_, output);
    return undefined;
  });
  runtime.registerNative(FILE_OUTPUT, "close", "()V", (runtime_, args) => {
    closeOutput(runtime_, args[0]);
    return undefined;
  });

  runtime.registerNative(FILE_ENUMERATION, "hasMoreElements", "()Z", (runtime_, args) => {
    const state = runtime_.hostAt<FileEnumerationState>(args[0]);
    return state.index < state.names.length ? 1 : 0;
  });
  runtime.registerNative(FILE_ENUMERATION, "nextElement", "()Ljava/lang/Object;", (runtime_, args) => {
    const state = runtime_.hostAt<FileEnumerationState>(args[0]);
    if (state.index >= state.names.length) {
      throwJava(runtime_, "java/util/NoSuchElementException", "目录枚举已结束");
    }
    return runtime_.internString(state.names[state.index++]!);
  });
  runtime.registerNative(FILE_SYSTEM_REGISTRY, "listRoots", "()Ljava/util/Enumeration;", (runtime_) =>
    runtime_.allocateNative(FILE_ENUMERATION, { names: ["file:///"], index: 0 } satisfies FileEnumerationState),
  );
  runtime.registerNative(
    FILE_SYSTEM_REGISTRY,
    "addRootListener",
    "(Ljavax/microedition/io/file/FileSystemListener;)Z",
    (runtime_, args) => {
      if (args[0] === 0) throwJava(runtime_, "java/lang/NullPointerException", "FileSystemListener 为 null");
      if (!rootListeners.includes(args[0]!)) rootListeners.push(args[0]!);
      return 1;
    },
  );
  runtime.registerNative(
    FILE_SYSTEM_REGISTRY,
    "removeRootListener",
    "(Ljavax/microedition/io/file/FileSystemListener;)Z",
    (runtime_, args) => {
      if (args[0] === 0) throwJava(runtime_, "java/lang/NullPointerException", "FileSystemListener 为 null");
      const index = rootListeners.indexOf(args[0]!);
      if (index < 0) return 0;
      rootListeners.splice(index, 1);
      return 1;
    },
  );
}

export { openFileConnection, parseFileUrl };
