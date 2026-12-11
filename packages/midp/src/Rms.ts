import { ClassFile, ConstantPool, type MethodInfo, type Runtime } from "@gausszhou/j2me";

/**
 * 最小 RMS（M1 联调用）：内存版 RecordStore。
 *
 * 只覆盖真实 JAR 启动阶段会用到的 API；持久化（localStorage / IndexedDB）
 * 按 ROADMAP M5 再做。存储按 Runtime 隔离，测试之间互不影响。
 */
const PUBLIC = 0x0001;
const STATIC = 0x0008;
const NATIVE = 0x0100;

const RECORD_STORE = "javax/microedition/rms/RecordStore";

interface StoreData {
  readonly name: string;
  records: Map<number, Uint8Array>;
  nextId: number;
  lastModified: number;
}

const storesByRuntime = new WeakMap<Runtime, Map<string, StoreData>>();

function storesOf(runtime: Runtime): Map<string, StoreData> {
  let stores = storesByRuntime.get(runtime);
  if (!stores) {
    stores = new Map();
    storesByRuntime.set(runtime, stores);
  }
  return stores;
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

function classDef(name: string, superName: string, methods: MethodInfo[]): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: PUBLIC,
    superName,
    interfaces: [],
    fields: [],
    methods,
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

export function installRms(runtime: Runtime): void {
  if (runtime.getClass(RECORD_STORE)) return;

  runtime.defineCoreClass(
    classDef(RECORD_STORE, "java/lang/Object", [
      nativeMethod("openRecordStore", `(Ljava/lang/String;Z)L${RECORD_STORE};`, true),
      nativeMethod("deleteRecordStore", "(Ljava/lang/String;)V", true),
      nativeMethod("listRecordStores", "()[Ljava/lang/String;", true),
      nativeMethod("closeRecordStore", "()V"),
      nativeMethod("getName", "()Ljava/lang/String;"),
      nativeMethod("getNumRecords", "()I"),
      nativeMethod("getRecord", "(I)[B"),
      nativeMethod("getRecord", "(I[BI)I"),
      nativeMethod("addRecord", "([BII)I"),
      nativeMethod("setRecord", "(I[BII)V"),
      nativeMethod("deleteRecord", "(I)V"),
      nativeMethod("getRecordSize", "(I)I"),
      nativeMethod("getSize", "()I"),
      nativeMethod("getSizeAvailable", "()I"),
      nativeMethod("getNextRecordID", "()I"),
      nativeMethod("getLastModified", "()J"),
    ]),
  );

  const storeOf = (handle: number): StoreData => runtime.hostAt<StoreData>(handle);

  runtime.registerNative(
    RECORD_STORE,
    "openRecordStore",
    `(Ljava/lang/String;Z)L${RECORD_STORE};`,
    (runtime_, args) => {
      const name = runtime_.stringAt(args[0]);
      const stores = storesOf(runtime_);
      let store = stores.get(name);
      if (!store) {
        // 规范要求 createIfNecessary=false 时抛 RecordStoreNotFoundException，
        // 但原生方法目前无法抛 Java 异常；这里宽容地直接创建，避免启动即中断。
        store = { name, records: new Map(), nextId: 1, lastModified: Date.now() };
        stores.set(name, store);
      }
      return runtime_.allocateNative(RECORD_STORE, store);
    },
  );

  runtime.registerNative(
    RECORD_STORE,
    "deleteRecordStore",
    "(Ljava/lang/String;)V",
    (runtime_, args) => {
      storesOf(runtime_).delete(runtime_.stringAt(args[0]));
      return undefined;
    },
  );

  runtime.registerNative(RECORD_STORE, "listRecordStores", "()[Ljava/lang/String;", (runtime_) => {
    const names = [...storesOf(runtime_).keys()];
    const array = runtime_.allocateArray("Ljava/lang/String;", names.length);
    const values = runtime_.arrayAt(array).values;
    for (let i = 0; i < names.length; i += 1) values[i] = runtime_.internString(names[i]);
    return array;
  });

  runtime.registerNative(RECORD_STORE, "closeRecordStore", "()V", () => undefined);
  runtime.registerNative(RECORD_STORE, "getName", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(storeOf(args[0]).name),
  );
  runtime.registerNative(RECORD_STORE, "getNumRecords", "()I", (_runtime, args) =>
    storeOf(args[0]).records.size,
  );
  runtime.registerNative(RECORD_STORE, "getRecord", "(I)[B", (runtime_, args) => {
    const data = storeOf(args[0]).records.get(args[1]) ?? new Uint8Array(0);
    const array = runtime_.allocateArray("B", data.length);
    runtime_.arrayAt(array).values.splice(0, data.length, ...data);
    return array;
  });
  runtime.registerNative(RECORD_STORE, "getRecord", "(I[BI)I", (runtime_, args) => {
    const data = storeOf(args[0]).records.get(args[1]) ?? new Uint8Array(0);
    const target = runtime_.arrayAt(args[2]);
    const copied = Math.min(data.length, target.values.length - args[3]);
    for (let i = 0; i < copied; i += 1) target.values[args[3] + i] = data[i];
    return copied;
  });
  runtime.registerNative(RECORD_STORE, "addRecord", "([BII)I", (runtime_, args) => {
    const store = storeOf(args[0]);
    const source = runtime_.arrayAt(args[1]).values;
    const offset = args[2];
    const length = args[3];
    const data = Uint8Array.from(source.slice(offset, offset + length), (v) => v & 0xff);
    const id = store.nextId;
    store.nextId += 1;
    store.records.set(id, data);
    store.lastModified = Date.now();
    return id;
  });
  runtime.registerNative(RECORD_STORE, "setRecord", "(I[BII)V", (runtime_, args) => {
    const store = storeOf(args[0]);
    const id = args[1];
    if (!store.records.has(id)) throw new Error(`记录不存在：${id}`);
    const source = runtime_.arrayAt(args[2]).values;
    const data = Uint8Array.from(source.slice(args[3], args[3] + args[4]), (v) => v & 0xff);
    store.records.set(id, data);
    store.lastModified = Date.now();
    return undefined;
  });
  runtime.registerNative(RECORD_STORE, "deleteRecord", "(I)V", (_runtime, args) => {
    const store = storeOf(args[0]);
    store.records.delete(args[1]);
    store.lastModified = Date.now();
    return undefined;
  });
  runtime.registerNative(RECORD_STORE, "getRecordSize", "(I)I", (_runtime, args) => {
    const data = storeOf(args[0]).records.get(args[1]);
    return data ? data.length : 0;
  });
  runtime.registerNative(RECORD_STORE, "getSize", "()I", (_runtime, args) => {
    let size = 0;
    for (const data of storeOf(args[0]).records.values()) size += data.length;
    return size;
  });
  runtime.registerNative(RECORD_STORE, "getSizeAvailable", "()I", (_runtime, args) => {
    let size = 0;
    for (const data of storeOf(args[0]).records.values()) size += data.length;
    return 1024 * 1024 - size;
  });
  runtime.registerNative(RECORD_STORE, "getNextRecordID", "()I", (_runtime, args) =>
    storeOf(args[0]).nextId,
  );
  runtime.registerNative(RECORD_STORE, "getLastModified", "()J", (_runtime, args) =>
    storeOf(args[0]).lastModified | 0,
  );
}
