import type { PersistedStore as PalPersistedStore, RecordStorage as PalRecordStorage } from "@gausszhou/j2me-pal";
import {
  ClassFile,
  ConstantPool,
  diagnostics,
  JavaException,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";

/**
 * 最小 RMS（M1 联调用）：内存版 RecordStore。
 *
 * 只覆盖真实 JAR 启动阶段会用到的 API；持久化（localStorage / IndexedDB）
 * 按 ROADMAP M5 再做。存储按 Runtime 隔离，测试之间互不影响。
 */
const PUBLIC = 0x0001;
const STATIC = 0x0008;
const NATIVE = 0x0100;
const INTERFACE = 0x0200;
const ABSTRACT = 0x0400;

const RECORD_STORE = "javax/microedition/rms/RecordStore";
const RS_EXCEPTION = "javax/microedition/rms/RecordStoreException";
const RS_NOT_FOUND = "javax/microedition/rms/RecordStoreNotFoundException";
const RS_FULL = "javax/microedition/rms/RecordStoreFullException";
const RS_BAD_ID = "javax/microedition/rms/InvalidRecordIDException";
const RS_NOT_OPEN = "javax/microedition/rms/RecordStoreNotOpenException";
const RECORD_ENUMERATION = "javax/microedition/rms/RecordEnumeration";
const RECORD_FILTER = "javax/microedition/rms/RecordFilter";
const RECORD_COMPARATOR = "javax/microedition/rms/RecordComparator";
const RECORD_LISTENER = "javax/microedition/rms/RecordListener";
const RECORD_ENUMERATION_IMPL = "javax/microedition/rms/BasicRecordEnumeration";

interface EnumerationState {
  ids: number[];
  index: number;
  store: StoreData;
  destroyed: boolean;
  /** 记录所属 store 的对象句柄，`rebuild` 需要用它重新建枚举器。 */
  storeHandle: number;
  keepUpdated: boolean;
  /** keepUpdated 时，store 写入后置真，下次访问再惰性重算。 */
  dirty: boolean;
  /** `RecordFilter` 句柄，0 表示不过滤。 */
  filter: number;
  /** `RecordComparator` 句柄，0 表示保持记录号顺序。 */
  comparator: number;
}

interface StoreData {
  readonly name: string;
  records: Map<number, Uint8Array>;
  nextId: number;
  lastModified: number;
  /** 每次写操作自增；`getVersion()` 用它判断「记录是否变过」。 */
  version: number;
  /** 注册在档上的监听器句柄；写入/删除后要回调它们。 */
  listeners: number[];
  /** 由该档创建且开启 keepUpdated 的枚举器，用于写入后自动刷新。 */
  enumerations: EnumerationState[];
  /** `closeRecordStore()` 之后置真；再操作要抛 `RecordStoreException`。 */
  closed: boolean;
}

/** 单个 RecordStore 的容量上限；超出时按规范抛 RecordStoreFullException。 */
const MAX_STORE_BYTES = 1024 * 1024;

/** 可 JSON 序列化的一份存档，宿主存储适配器只处理这个形状。 */
/** 快照形状由 PAL 定义，类库不再持有平台契约。 */
export type PersistedStore = PalPersistedStore;

/** 平台存储适配器：浏览器用 localStorage，Node 可用文件系统。定义在 PAL 层。 */
export type RmsStorage = PalRecordStorage;

const storesByRuntime = new WeakMap<Runtime, Map<string, StoreData>>();
const storageByRuntime = new WeakMap<Runtime, RmsStorage>();

function storesOf(runtime: Runtime): Map<string, StoreData> {
  let stores = storesByRuntime.get(runtime);
  if (!stores) {
    stores = new Map();
    storesByRuntime.set(runtime, stores);
  }
  return stores;
}

function persist(storage: RmsStorage | undefined, store: StoreData): void {
  if (!storage) return;
  storage.save(store.name, {
    version: store.version,
    nextId: store.nextId,
    lastModified: store.lastModified,
    records: [...store.records.entries()].map(([id, data]) => ({ id, data: [...data] })),
  });
}

function restore(name: string, persisted: PersistedStore | undefined): StoreData {
  if (!persisted) {
    return {
      name,
      records: new Map(),
      nextId: 1,
      lastModified: Date.now(),
      version: 0,
      listeners: [],
      enumerations: [],
      closed: false,
    };
  }
  return {
    name,
    records: new Map(persisted.records.map(({ id, data }) => [id, Uint8Array.from(data)])),
    nextId: persisted.nextId,
    lastModified: persisted.lastModified,
    version: persisted.version ?? 0,
    listeners: [],
    enumerations: [],
    closed: false,
  };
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

function abstractMethod(name: string, descriptor: string): MethodInfo {
  return {
    access: PUBLIC | ABSTRACT,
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
  options: { access?: number; interfaces?: string[] } = {},
): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: options.access ?? PUBLIC,
    superName,
    interfaces: options.interfaces ?? [],
    fields: [],
    methods,
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

function throwRms(runtime: Runtime, className: string, message: string): never {
  const handle = runtime.allocateObject(className);
  runtime.setField(handle, "__message", runtime.internString(message));
  throw new JavaException(handle);
}

function exceptionClass(name: string, superName: string): ClassFile {
  return classDef(name, superName, [
    nativeMethod("<init>", "()V"),
    nativeMethod("<init>", "(Ljava/lang/String;)V"),
  ]);
}

export function installRms(runtime: Runtime, storage?: RmsStorage): void {
  if (runtime.getClass(RECORD_STORE)) return;
  if (storage) storageByRuntime.set(runtime, storage);

  runtime.defineCoreClass(exceptionClass(RS_EXCEPTION, "java/lang/Exception"));
  runtime.defineCoreClass(exceptionClass(RS_NOT_FOUND, RS_EXCEPTION));
  runtime.defineCoreClass(exceptionClass(RS_FULL, RS_EXCEPTION));
  runtime.defineCoreClass(exceptionClass(RS_BAD_ID, RS_EXCEPTION));
  runtime.defineCoreClass(exceptionClass(RS_NOT_OPEN, RS_EXCEPTION));
  for (const name of [RS_EXCEPTION, RS_NOT_FOUND, RS_FULL, RS_BAD_ID, RS_NOT_OPEN]) {
    runtime.registerNative(name, "<init>", "()V", () => undefined);
    runtime.registerNative(name, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
      runtime_.setField(args[0], "__message", args[1]);
      return undefined;
    });
  }

  runtime.defineCoreClass(
    classDef(RECORD_STORE, "java/lang/Object", [
      nativeMethod("openRecordStore", `(Ljava/lang/String;Z)L${RECORD_STORE};`, true),
      nativeMethod("openRecordStore", `(Ljava/lang/String;ZIZ)L${RECORD_STORE};`, true),
      nativeMethod("openRecordStore", `(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)L${RECORD_STORE};`, true),
      nativeMethod("deleteRecordStore", "(Ljava/lang/String;)V", true),
      nativeMethod("listRecordStores", "()[Ljava/lang/String;", true),
      nativeMethod("closeRecordStore", "()V"),
      nativeMethod("getName", "()Ljava/lang/String;"),
      nativeMethod("getNumRecords", "()I"),
      nativeMethod("getVersion", "()I"),
      nativeMethod("setMode", "(I)V"),
      nativeMethod("rebuild", "()V"),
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
      nativeMethod("enumerateRecords", `(L${RECORD_FILTER};L${RECORD_COMPARATOR};Z)L${RECORD_ENUMERATION};`),
      nativeMethod("enumerateRecords", `([BL${RECORD_FILTER};L${RECORD_COMPARATOR};Z)L${RECORD_ENUMERATION};`),
      nativeMethod("enumerateRecords", `()L${RECORD_ENUMERATION};`),
      nativeMethod("addRecordListener", `(L${RECORD_LISTENER};)V`),
      nativeMethod("removeRecordListener", `(L${RECORD_LISTENER};)V`),
    ]),
  );

  const interfaceOptions = { access: PUBLIC | INTERFACE | ABSTRACT };
  runtime.defineCoreClass(
    classDef(
      RECORD_FILTER,
      "java/lang/Object",
      [abstractMethod("matches", "([B)Z")],
      interfaceOptions,
    ),
  );
  runtime.defineCoreClass(
    classDef(
      RECORD_COMPARATOR,
      "java/lang/Object",
      [abstractMethod("compare", "([B[B)I")],
      interfaceOptions,
    ),
  );
  runtime.defineCoreClass(
    classDef(
      RECORD_LISTENER,
      "java/lang/Object",
      [
        abstractMethod("recordAdded", "(Ljavax/microedition/rms/RecordStore;I)V"),
        abstractMethod("recordChanged", "(Ljavax/microedition/rms/RecordStore;I)V"),
        abstractMethod("recordDeleted", "(Ljavax/microedition/rms/RecordStore;I)V"),
      ],
      interfaceOptions,
    ),
  );
  // 接口本身也要有完整方法面：真实 JAR 用 invokeinterface 调
  // `hasNextElement()`（`hasNextRecord()` 的历史别名）时，缺方法会直接
  // 以「找不到虚方法」终止线程。
  runtime.defineCoreClass(
    classDef(
      RECORD_ENUMERATION,
      "java/lang/Object",
      [
        abstractMethod("numRecords", "()I"),
        abstractMethod("nextRecord", "()[B"),
        abstractMethod("nextRecordId", "()I"),
        abstractMethod("hasNextRecord", "()Z"),
        abstractMethod("hasNextElement", "()Z"),
        abstractMethod("reset", "()V"),
        abstractMethod("destroy", "()V"),
        abstractMethod("isKeptUpdated", "()Z"),
        abstractMethod("keepUpdated", "(Z)V"),
        abstractMethod("rebuild", "()V"),
      ],
      interfaceOptions,
    ),
  );
  runtime.defineCoreClass(
    classDef(
      RECORD_ENUMERATION_IMPL,
      "java/lang/Object",
      [
        nativeMethod("numRecords", "()I"),
        nativeMethod("nextRecord", "()[B"),
        nativeMethod("nextRecordId", "()I"),
        nativeMethod("hasNextRecord", "()Z"),
        nativeMethod("hasNextElement", "()Z"),
        nativeMethod("reset", "()V"),
        nativeMethod("destroy", "()V"),
        nativeMethod("isKeptUpdated", "()Z"),
        nativeMethod("keepUpdated", "(Z)V"),
        nativeMethod("rebuild", "()V"),
      ],
      { interfaces: [RECORD_ENUMERATION] },
    ),
  );

  const storeOf = (handle: number): StoreData => runtime.hostAt<StoreData>(handle);

  const openStore = (runtime_: Runtime, name: string, create: boolean): number => {
    const stores = storesOf(runtime_);
    const adapter = storageByRuntime.get(runtime_);
    let store = stores.get(name);
    if (!store) {
      const persisted = adapter?.load(name);
      if (!persisted && !create) {
        diagnostics.warn("rms", "打开不存在的存档", { name });
        throwRms(runtime_, RS_NOT_FOUND, `RecordStore 不存在：${name}`);
      }
      store = restore(name, persisted);
      stores.set(name, store);
      diagnostics.info("rms", persisted ? "从存储加载存档" : "新建存档", {
        name,
        records: store.records.size,
      });
    }
    // 重新打开：清掉关闭标记（我们按「一个档一份状态」建模，
    // 句柄级别的一致性按最常用的单实例场景处理）
    store.closed = false;
    return runtime_.allocateNative(RECORD_STORE, store);
  };
  runtime.registerNative(
    RECORD_STORE,
    "openRecordStore",
    `(Ljava/lang/String;Z)L${RECORD_STORE};`,
    (runtime_, args) => openStore(runtime_, runtime_.stringAt(args[0]), args[1] !== 0),
  );
  runtime.registerNative(
    RECORD_STORE,
    "openRecordStore",
    `(Ljava/lang/String;ZIZ)L${RECORD_STORE};`,
    (runtime_, args) => openStore(runtime_, runtime_.stringAt(args[0]), args[1] !== 0),
  );
  runtime.registerNative(
    RECORD_STORE,
    "openRecordStore",
    `(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)L${RECORD_STORE};`,
    (runtime_, args) => openStore(runtime_, runtime_.stringAt(args[0]), false),
  );

  runtime.registerNative(
    RECORD_STORE,
    "deleteRecordStore",
    "(Ljava/lang/String;)V",
    (runtime_, args) => {
      const name = runtime_.stringAt(args[0]);
      const stores = storesOf(runtime_);
      const adapter = storageByRuntime.get(runtime_);
      const persisted = adapter?.list() ?? [];
      if (!stores.has(name) && !persisted.includes(name)) {
        throwRms(runtime_, RS_NOT_FOUND, `RecordStore 不存在：${name}`);
      }
      const existing = stores.get(name);
      if (existing) {
        existing.listeners = [];
        existing.enumerations = [];
      }
      stores.delete(name);
      adapter?.remove(name);
      return undefined;
    },
  );

  runtime.registerNative(RECORD_STORE, "listRecordStores", "()[Ljava/lang/String;", (runtime_) => {
    const names = new Set([...storesOf(runtime_).keys(), ...(storageByRuntime.get(runtime_)?.list() ?? [])]);
    names.delete("");
    if (names.size === 0) return 0;
    const array = runtime_.allocateArray("Ljava/lang/String;", names.size);
    const values = runtime_.arrayAt(array).values;
    let i = 0;
    for (const name of names) {
      values[i] = runtime_.internString(name);
      i += 1;
    }
    return array;
  });

  /**
   * 规范：`closeRecordStore()` 之后再调用任何方法都要抛 `RecordStoreException`。
   * 旧实现是空操作，于是「用过期的句柄继续写」会静默成功——存档看起来正常，
   * 重新打开后却读不到。
   */
  const requireOpen = (runtime_: Runtime, handle: number): StoreData => {
    const store = storeOf(handle);
    if (store.closed) {
      throwRms(runtime_, RS_EXCEPTION, `RecordStore 已关闭：${store.name}`);
    }
    return store;
  };
  runtime.registerNative(RECORD_STORE, "closeRecordStore", "()V", (runtime_, args) => {
    const store = storeOf(args[0]);
    if (store.closed) {
      throwRms(runtime_, RS_EXCEPTION, `RecordStore 已经关闭：${store.name}`);
    }
    // 关闭前把最后的改动落盘，之后的写入会被拒绝
    persist(storageByRuntime.get(runtime_), store);
    store.closed = true;
    return undefined;
  });
  runtime.registerNative(RECORD_STORE, "getName", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(requireOpen(runtime_, args[0]).name),
  );
  // 版本号：每次写入递增；规范用它做「记录是否过期」的判据
  runtime.registerNative(RECORD_STORE, "getVersion", "()I", (runtime_, args) =>
    requireOpen(runtime_, args[0]).version,
  );
  runtime.registerNative(RECORD_STORE, "setMode", "(I)V", (runtime_, args) => {
    requireOpen(runtime_, args[0]);
    return undefined;
  });
  runtime.registerNative(RECORD_STORE, "rebuild", "()V", (runtime_, args) => {
    requireOpen(runtime_, args[0]);
    return undefined;
  });
  runtime.registerNative(RECORD_STORE, "getNumRecords", "()I", (runtime_, args) =>
    requireOpen(runtime_, args[0]).records.size,
  );
  /**
   * 规范：`offset`/`numBytes` 必须落在数组范围内，否则抛
   * `ArrayIndexOutOfBoundsException`。旧实现直接 `slice`，越界会被静默截短——
   * 存档写少了几个字节，读档时才炸。
   */
  const requireRange = (
    runtime_: Runtime,
    data: readonly number[],
    offset: number,
    length: number,
    what: string,
  ): void => {
    if (offset < 0 || length < 0 || offset + length > data.length) {
      throwRms(
        runtime_,
        "java/lang/ArrayIndexOutOfBoundsException",
        `${what} 区间非法 [${offset}, ${offset + length}) / ${data.length}`,
      );
    }
  };
  const storeSize = (store: StoreData): number => {
    let size = 0;
    for (const data of store.records.values()) size += data.length;
    return size;
  };
  const requireCapacity = (
    runtime_: Runtime,
    store: StoreData,
    incoming: number,
    replaced = 0,
  ): void => {
    if (storeSize(store) - replaced + incoming > MAX_STORE_BYTES) {
      throwRms(runtime_, RS_FULL, `RecordStore 空间不足：${store.name}`);
    }
  };
  const markEnumerationsDirty = (store: StoreData): void => {
    for (const enumeration of store.enumerations) {
      if (!enumeration.destroyed && enumeration.keepUpdated) enumeration.dirty = true;
    }
  };
  /** 规范：写入/删除后回调已注册的 `RecordListener`。 */
  const notify = (runtime_: Runtime, store: StoreData, method: string, storeHandle: number, id: number): void => {
    for (const listener of [...store.listeners]) {
      if (listener === 0) continue;
      runtime_.callVirtual(listener, method, "(Ljavax/microedition/rms/RecordStore;I)V", [
        storeHandle,
        id,
      ]);
    }
  };

  runtime.registerNative(RECORD_STORE, "getRecord", "(I)[B", (runtime_, args) => {
    const store = requireOpen(runtime_, args[0]);
    const data = store.records.get(args[1]);
    diagnostics.info("rms", "读取记录", { store: store.name, id: args[1], bytes: data?.length ?? 0 });
    if (!data) throwRms(runtime_, RS_BAD_ID, `记录不存在：${args[1]}`);
    const array = runtime_.allocateArray("B", data.length);
    runtime_.arrayAt(array).values.splice(0, data.length, ...data);
    return array;
  });
  runtime.registerNative(RECORD_STORE, "getRecord", "(I[BI)I", (runtime_, args) => {
    const data = requireOpen(runtime_, args[0]).records.get(args[1]);
    if (!data) throwRms(runtime_, RS_BAD_ID, `记录不存在：${args[1]}`);
    const target = runtime_.arrayAt(args[2]);
    requireRange(runtime_, target.values, args[3], 0, "getRecord");
    const copied = Math.min(data.length, target.values.length - args[3]);
    for (let i = 0; i < copied; i += 1) target.values[args[3] + i] = data[i];
    return copied;
  });
  runtime.registerNative(RECORD_STORE, "addRecord", "([BII)I", (runtime_, args) => {
    const store = requireOpen(runtime_, args[0]);
    const source = runtime_.arrayAt(args[1]).values;
    const offset = args[2];
    const length = args[3];
    requireRange(runtime_, source, offset, length, "addRecord");
    const data = Uint8Array.from(source.slice(offset, offset + length), (v) => v & 0xff);
    requireCapacity(runtime_, store, data.length);
    const id = store.nextId;
    store.nextId += 1;
    store.records.set(id, data);
    store.lastModified = Date.now();
    store.version += 1;
    markEnumerationsDirty(store);
    persist(storageByRuntime.get(runtime_), store);
    diagnostics.info("rms", "写入记录", { store: store.name, id, bytes: length });
    notify(runtime_, store, "recordAdded", args[0], id);
    return id;
  });
  runtime.registerNative(RECORD_STORE, "setRecord", "(I[BII)V", (runtime_, args) => {
    const store = requireOpen(runtime_, args[0]);
    const id = args[1];
    if (!store.records.has(id)) throwRms(runtime_, RS_BAD_ID, `记录不存在：${id}`);
    const source = runtime_.arrayAt(args[2]).values;
    requireRange(runtime_, source, args[3], args[4], "setRecord");
    const data = Uint8Array.from(source.slice(args[3], args[3] + args[4]), (v) => v & 0xff);
    requireCapacity(runtime_, store, data.length, store.records.get(id)!.length);
    store.records.set(id, data);
    store.lastModified = Date.now();
    store.version += 1;
    markEnumerationsDirty(store);
    persist(storageByRuntime.get(runtime_), store);
    notify(runtime_, store, "recordChanged", args[0], id);
    return undefined;
  });
  runtime.registerNative(RECORD_STORE, "deleteRecord", "(I)V", (runtime_, args) => {
    const store = requireOpen(runtime_, args[0]);
    const deletedId = args[1];
    if (!store.records.delete(deletedId)) {
      throwRms(runtime_, RS_BAD_ID, `记录不存在：${args[1]}`);
    }
    store.lastModified = Date.now();
    store.version += 1;
    markEnumerationsDirty(store);
    persist(storageByRuntime.get(runtime_), store);
    notify(runtime_, store, "recordDeleted", args[0], deletedId);
    return undefined;
  });
  runtime.registerNative(RECORD_STORE, "getRecordSize", "(I)I", (runtime_, args) => {
    const data = requireOpen(runtime_, args[0]).records.get(args[1]);
    if (!data) throwRms(runtime_, RS_BAD_ID, `记录不存在：${args[1]}`);
    return data.length;
  });
  runtime.registerNative(RECORD_STORE, "getSize", "()I", (runtime_, args) =>
    storeSize(requireOpen(runtime_, args[0])),
  );
  runtime.registerNative(RECORD_STORE, "getSizeAvailable", "()I", (runtime_, args) =>
    MAX_STORE_BYTES - storeSize(requireOpen(runtime_, args[0])),
  );
  runtime.registerNative(RECORD_STORE, "getNextRecordID", "()I", (runtime_, args) =>
    requireOpen(runtime_, args[0]).nextId,
  );
  const enumOf = (runtime_: Runtime, handle: number): EnumerationState =>
    runtime_.hostAt<EnumerationState>(handle);
  /** 把记录字节做成 Java `byte[]` 句柄，供回调 `RecordFilter` / `RecordComparator` 用。 */
  const recordArray = (runtime_: Runtime, data: Uint8Array): number => {
    const handle = runtime_.allocateArray("B", data.length);
    const values = runtime_.arrayAt(handle).values;
    for (let i = 0; i < data.length; i += 1) values[i] = data[i];
    return handle;
  };

  /**
   * 建枚举器，并**真的**执行过滤与排序。
   *
   * MIDP 要求 `RecordEnumeration` 按 `RecordFilter.matches()` 过滤、
   * 按 `RecordComparator.compare()` 排序；之前两者都被忽略，导致游戏读存档
   * 时拿到全部记录、顺序也不对。
   */
  const computeIds = (
    runtime_: Runtime,
    store: StoreData,
    filterHandle: number,
    comparatorHandle: number,
  ): number[] => {
    let ids = [...store.records.keys()].sort((a, b) => a - b);

    if (filterHandle !== 0) {
      ids = ids.filter((id) => {
        const data = store.records.get(id) ?? new Uint8Array(0);
        const arrayHandle = recordArray(runtime_, data);
        const matched = runtime_.callVirtualValue(filterHandle, "matches", "([B)Z", [arrayHandle]) === 1 ? 1 : 0;
        return matched !== 0;
      });
    }

    if (comparatorHandle !== 0) {
      // 预先算好每条记录对应的 Java 数组句柄，避免排序时重复分配。
      const handles = new Map<number, number>();
      const handleOf = (id: number): number => {
        let handle = handles.get(id);
        if (handle === undefined) {
          handle = recordArray(runtime_, store.records.get(id) ?? new Uint8Array(0));
          handles.set(id, handle);
        }
        return handle;
      };
      ids.sort((left, right) => {
        const result =
          runtime_.callVirtual(comparatorHandle, "compare", "([B[B)I", [
            handleOf(left),
            handleOf(right),
          ]) ?? 0;
        return result;
      });
    }
    return ids;
  };
  const createEnumeration = (
    runtime_: Runtime,
    storeHandle: number,
    filterHandle = 0,
    comparatorHandle = 0,
    keepUpdated = 0,
  ): number => {
    const store = requireOpen(runtime_, storeHandle);
    const ids = computeIds(runtime_, store, filterHandle, comparatorHandle);
    const state: EnumerationState = {
      ids,
      index: 0,
      store,
      storeHandle,
      destroyed: false,
      keepUpdated: keepUpdated !== 0,
      dirty: false,
      filter: filterHandle,
      comparator: comparatorHandle,
    };
    const handle = runtime_.allocateObject(RECORD_ENUMERATION_IMPL);
    runtime_.setHost(handle, state);
    store.enumerations.push(state);
    return handle;
  };
  /** keepUpdated 枚举器在访问前按需重算，避免每次写入都同步回调 Java。 */
  const touchEnumeration = (runtime_: Runtime, state: EnumerationState): void => {
    if (state.destroyed || !state.keepUpdated || !state.dirty) return;
    state.dirty = false;
    const fresh = computeIds(runtime_, state.store, state.filter, state.comparator);
    state.ids = fresh;
    state.index = Math.max(0, Math.min(state.index, fresh.length));
  };
  runtime.registerNative(
    RECORD_STORE,
    "enumerateRecords",
    `(L${RECORD_FILTER};L${RECORD_COMPARATOR};Z)L${RECORD_ENUMERATION};`,
    (runtime_, args) => createEnumeration(runtime_, args[0], args[1], args[2], args[3]),
  );
  runtime.registerNative(
    RECORD_STORE,
    "enumerateRecords",
    `([BL${RECORD_FILTER};L${RECORD_COMPARATOR};Z)L${RECORD_ENUMERATION};`,
    (runtime_, args) => createEnumeration(runtime_, args[0], args[2], args[3], args[4]),
  );
  runtime.registerNative(RECORD_STORE, "enumerateRecords", `()L${RECORD_ENUMERATION};`, (runtime_, args) =>
    createEnumeration(runtime_, args[0]),
  );
  runtime.registerNative(RECORD_STORE, "addRecordListener", `(L${RECORD_LISTENER};)V`, (runtime_, args) => {
    const store = requireOpen(runtime_, args[0]);
    if (args[1] !== 0 && !store.listeners.includes(args[1])) store.listeners.push(args[1]);
    return undefined;
  });
  runtime.registerNative(RECORD_STORE, "removeRecordListener", `(L${RECORD_LISTENER};)V`, (runtime_, args) => {
    const store = requireOpen(runtime_, args[0]);
    store.listeners = store.listeners.filter((handle) => handle !== args[1]);
    return undefined;
  });

  runtime.registerNative(RECORD_ENUMERATION_IMPL, "numRecords", "()I", (runtime_, args) => {
    const state = enumOf(runtime_, args[0]);
    touchEnumeration(runtime_, state);
    return state.destroyed ? 0 : state.ids.length;
  });
  const hasNext = (runtime_: Runtime, args: readonly number[]): number => {
    const state = enumOf(runtime_, args[0]);
    touchEnumeration(runtime_, state);
    return !state.destroyed && state.index < state.ids.length ? 1 : 0;
  };
  runtime.registerNative(RECORD_ENUMERATION_IMPL, "hasNextRecord", "()Z", hasNext);
  runtime.registerNative(RECORD_ENUMERATION_IMPL, "hasNextElement", "()Z", hasNext);
  runtime.registerNative(RECORD_ENUMERATION_IMPL, "nextRecordId", "()I", (runtime_, args) => {
    const state = enumOf(runtime_, args[0]);
    touchEnumeration(runtime_, state);
    if (state.index >= state.ids.length) throwRms(runtime_, RS_BAD_ID, "没有更多记录");
    return state.ids[state.index];
  });
  runtime.registerNative(RECORD_ENUMERATION_IMPL, "nextRecord", "()[B", (runtime_, args) => {
    const state = enumOf(runtime_, args[0]);
    touchEnumeration(runtime_, state);
    if (state.index >= state.ids.length) throwRms(runtime_, RS_BAD_ID, "没有更多记录");
    const data = state.store.records.get(state.ids[state.index++]);
    const array = runtime_.allocateArray("B", data?.length ?? 0);
    if (data) runtime_.arrayAt(array).values.splice(0, data.length, ...data);
    return array;
  });
  runtime.registerNative(RECORD_ENUMERATION_IMPL, "reset", "()V", (runtime_, args) => {
    const state = enumOf(runtime_, args[0]);
    touchEnumeration(runtime_, state);
    state.index = 0;
    return undefined;
  });
  runtime.registerNative(RECORD_ENUMERATION_IMPL, "destroy", "()V", (runtime_, args) => {
    const state = enumOf(runtime_, args[0]);
    state.destroyed = true;
    state.store.enumerations = state.store.enumerations.filter((candidate) => candidate !== state);
    return undefined;
  });
  runtime.registerNative(RECORD_ENUMERATION_IMPL, "keepUpdated", "(Z)V", (runtime_, args) => {
    const state = enumOf(runtime_, args[0]);
    const next = args[1] !== 0;
    if (next && !state.keepUpdated) state.dirty = true;
    state.keepUpdated = next;
    return undefined;
  });
  runtime.registerNative(RECORD_ENUMERATION_IMPL, "isKeptUpdated", "()Z", (runtime_, args) =>
    enumOf(runtime_, args[0]).keepUpdated ? 1 : 0,
  );
  runtime.registerNative(RECORD_ENUMERATION_IMPL, "rebuild", "()V", (runtime_, args) => {
    const state = enumOf(runtime_, args[0]);
    // 重建时要把过滤与排序重新跑一遍，否则 rebuild 之后顺序会退回记录号序。
    state.ids = computeIds(runtime_, state.store, state.filter, state.comparator);
    state.index = 0;
    state.dirty = false;
    return undefined;
  });

  runtime.registerNative(RECORD_STORE, "getLastModified", "()J", (runtime_, args) =>
    requireOpen(runtime_, args[0]).lastModified,
  );
}
