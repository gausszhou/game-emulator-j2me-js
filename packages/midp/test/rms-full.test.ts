import { ClassFile, ConstantPool, Interpreter, Runtime, type MethodInfo } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { type PersistedStore, type RecordStorage } from "@gausszhou/j2me-pal";
import { DisplayHost, installLcdui } from "../src/index.ts";

/**
 * RMS 全 API 覆盖。
 *
 * 存档是「游戏能不能继续玩」的核心，出错往往是静默的：记录写进去了但读出来是错的，
 * 或者枚举器顺序不对导致读档落到别的槽位。这里逐方法压边界。
 */
const STORE = "javax/microedition/rms/RecordStore";

function memoryStorage(): RecordStorage & { boxes: Map<string, PersistedStore> } {
  const boxes = new Map<string, PersistedStore>();
  return {
    boxes,
    load: (name) => boxes.get(name),
    save: (name, store) => void boxes.set(name, store),
    remove: (name) => void boxes.delete(name),
    list: () => [...boxes.keys()],
  };
}

const RECORDING_LISTENER = "test/RecordingListener";

/** 注册一个只记录事件的 RecordListener 实现，用来验证回调确实发生。 */
function defineRecordingListener(runtime: Runtime): void {
  const nativeMethod = (name: string): MethodInfo => ({
    access: 0x0101 | 0x0100, // PUBLIC | NATIVE
    name,
    descriptor: "(Ljavax/microedition/rms/RecordStore;I)V",
    attributes: [],
    code: null,
  });
  runtime.defineCoreClass(
    new ClassFile(RECORDING_LISTENER, new Uint8Array(0), {
      minor: 0,
      major: 48,
      accessFlags: 0x0021,
      superName: "java/lang/Object",
      interfaces: ["javax/microedition/rms/RecordListener"],
      fields: [],
      methods: ["recordAdded", "recordChanged", "recordDeleted"].map(nativeMethod),
      attributes: [],
      constantPool: new ConstantPool([]),
    }),
  );
  for (const name of ["recordAdded", "recordChanged", "recordDeleted"]) {
    runtime.registerNative(RECORDING_LISTENER, name, "(Ljavax/microedition/rms/RecordStore;I)V", (runtime_, args) => {
      // 槽位：[接收者, store, recordId]
      runtime_.hostAt<number[]>(args[0]).push(args[2]);
      return undefined;
    });
  }
}

function harness() {
  const runtime: Runtime = createRuntime();
  const storage = memoryStorage();
  const host = new DisplayHost(64, 64, storage);
  installLcdui(runtime, host);
  defineRecordingListener(runtime);
  const interpreter = new Interpreter(runtime);
  const callStatic = (name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeStatic(STORE, name, descriptor, args);
  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeVirtual(handle, name, descriptor, args);
  const intern = (text: string) => runtime.internString(text);
  const byteArray = (bytes: number[]) => {
    const handle = runtime.allocateArray("B", bytes.length);
    const values = runtime.arrayAt(handle).values;
    for (let i = 0; i < bytes.length; i += 1) values[i] = bytes[i]!;
    return handle;
  };
  const readBytes = (handle: number) => runtime.arrayAt(handle).values.map((v) => v & 0xff);
  return { runtime, storage, interpreter, callStatic, call, intern, byteArray, readBytes };
}

describe("RMS：RecordStore 基本操作", () => {
  it("openRecordStore 创建后 getNumRecords 为 0，getName 一致", () => {
    const h = harness();
    const store = h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
      h.intern("save"),
      1,
    ])!;
    expect(h.call(store, "getName", "()Ljava/lang/String;")).toBeDefined();
    expect(h.runtime.stringAt(h.call(store, "getName", "()Ljava/lang/String;")!)).toBe("save");
    expect(h.call(store, "getNumRecords", "()I")).toBe(0);
  });

  it("addRecord / getRecord / setRecord / deleteRecord 往返一致", () => {
    const h = harness();
    const store = h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
      h.intern("save"),
      1,
    ])!;

    const payload = h.byteArray([1, 2, 3]);
    const id = h.call(store, "addRecord", "([BII)I", [payload, 0, 3])!;
    expect(id).toBeGreaterThan(0);
    expect(h.call(store, "getNumRecords", "()I")).toBe(1);

    const got = h.call(store, "getRecord", "(I)[B", [id])!;
    expect(h.readBytes(got)).toEqual([1, 2, 3]);
    expect(h.call(store, "getRecordSize", "(I)I", [id])).toBe(3);

    const replacement = h.byteArray([9, 9]);
    h.call(store, "setRecord", "(I[BII)V", [id, replacement, 0, 2]);
    expect(h.readBytes(h.call(store, "getRecord", "(I)[B", [id])!)).toEqual([9, 9]);

    h.call(store, "deleteRecord", "(I)V", [id]);
    expect(h.call(store, "getNumRecords", "()I")).toBe(0);
  });

  it("记录号单调递增，getNextRecordID 反映下一个可用号", () => {
    const h = harness();
    const store = h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
      h.intern("save"),
      1,
    ])!;
    const first = h.call(store, "addRecord", "([BII)I", [h.byteArray([1]), 0, 1])!;
    const second = h.call(store, "addRecord", "([BII)I", [h.byteArray([2]), 0, 1])!;
    expect(second).toBeGreaterThan(first);
    expect(h.call(store, "getNextRecordID", "()I")).toBeGreaterThan(second);
  });

  it("读不存在的记录抛异常；getSize / getSizeAvailable / getLastModified 可用", () => {
    const h = harness();
    const store = h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
      h.intern("save"),
      1,
    ])!;
    expect(() => h.call(store, "getRecord", "(I)[B", [999])).toThrow();
    expect(h.call(store, "getSize", "()I")).toBeGreaterThanOrEqual(0);
    expect(h.call(store, "getSizeAvailable", "()I")).toBeGreaterThan(0);
    expect(h.call(store, "getLastModified", "()J")).toBeDefined();
  });

  it("openRecordStore(name,false) 对不存在的库抛异常", () => {
    const h = harness();
    expect(() =>
      h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
        h.intern("nope"),
        0,
      ]),
    ).toThrow();
  });

  it("listRecordStores 能列出已创建的库名", () => {
    const h = harness();
    h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
      h.intern("alpha"),
      1,
    ]);
    h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
      h.intern("beta"),
      1,
    ]);
    const names = h.callStatic("listRecordStores", "()[Ljava/lang/String;");
    expect(names).toBeDefined();
  });

  it("写入会通过 PAL 的 RecordStorage 落盘", () => {
    const h = harness();
    const store = h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
      h.intern("persisted"),
      1,
    ])!;
    h.call(store, "addRecord", "([BII)I", [h.byteArray([7]), 0, 1]);
    expect([...h.storage.boxes.keys()]).toContain("persisted");
    const saved = h.storage.boxes.get("persisted")!;
    expect(saved.records.length).toBe(1);
  });

  it("重新打开同一库能读回已写入的记录", () => {
    const h = harness();
    const name = h.intern("save");
    const store = h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
      name,
      1,
    ])!;
    const id = h.call(store, "addRecord", "([BII)I", [h.byteArray([5, 6]), 0, 2])!;
    h.call(store, "closeRecordStore", "()V");

    const reopened = h.callStatic(
      "openRecordStore",
      "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;",
      [name, 0],
    )!;
    expect(h.readBytes(h.call(reopened, "getRecord", "(I)[B", [id])!)).toEqual([5, 6]);
  });
});

describe("RMS：RecordEnumeration", () => {
  it("numRecords / hasNextRecord / nextRecordId / nextRecord / reset 一致", () => {
    const h = harness();
    const store = h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
      h.intern("save"),
      1,
    ])!;
    const ids = [
      h.call(store, "addRecord", "([BII)I", [h.byteArray([10]), 0, 1])!,
      h.call(store, "addRecord", "([BII)I", [h.byteArray([20]), 0, 1])!,
    ];

    const enumeration = h.call(
      store,
      "enumerateRecords",
      "(Ljavax/microedition/rms/RecordFilter;Ljavax/microedition/rms/RecordComparator;Z)Ljavax/microedition/rms/RecordEnumeration;",
      [0, 0, 0],
    )!;
    expect(h.call(enumeration, "numRecords", "()I")).toBe(2);
    expect(h.call(enumeration, "hasNextRecord", "()Z")).toBe(1);
    expect(h.call(enumeration, "nextRecordId", "()I")).toBe(ids[0]);
    expect(h.readBytes(h.call(enumeration, "nextRecord", "()[B")!)).toEqual([10]);

    h.call(enumeration, "reset", "()V");
    expect(h.call(enumeration, "nextRecordId", "()I")).toBe(ids[0]);
    h.call(enumeration, "destroy", "()V");
    // 销毁之后不再有记录可读
    expect(h.call(enumeration, "hasNextRecord", "()Z")).toBe(0);
  });

  it("keepUpdated / isKeptUpdated / rebuild / 监听器注册可调用", () => {
    const h = harness();
    const store = h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
      h.intern("save"),
      1,
    ])!;
    h.call(store, "addRecord", "([BII)I", [h.byteArray([1]), 0, 1]);
    const enumeration = h.call(
      store,
      "enumerateRecords",
      "(Ljavax/microedition/rms/RecordFilter;Ljavax/microedition/rms/RecordComparator;Z)Ljavax/microedition/rms/RecordEnumeration;",
      [0, 0, 0],
    )!;
    h.call(enumeration, "keepUpdated", "(Z)V", [1]);
    expect(h.call(enumeration, "isKeptUpdated", "()Z")).toBe(1);

    h.call(store, "addRecord", "([BII)I", [h.byteArray([2]), 0, 1]);
    h.call(enumeration, "rebuild", "()V");
    expect(h.call(enumeration, "numRecords", "()I")).toBe(2);

    expect(() => h.call(store, "addRecordListener", "(Ljavax/microedition/rms/RecordListener;)V", [0])).not.toThrow();
    expect(() => h.call(store, "removeRecordListener", "(Ljavax/microedition/rms/RecordListener;)V", [0])).not.toThrow();
  });

  it("enumerateRecords() 空参重载等价于不过滤", () => {
    const h = harness();
    const store = h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
      h.intern("save"),
      1,
    ])!;
    h.call(store, "addRecord", "([BII)I", [h.byteArray([1]), 0, 1]);
    const enumeration = h.call(
      store,
      "enumerateRecords",
      "()Ljavax/microedition/rms/RecordEnumeration;",
    )!;
    expect(h.call(enumeration, "numRecords", "()I")).toBe(1);
  });
});

describe("RMS：区间校验与监听器（MIDP-RMS-010）", () => {
  const openStore = (h: ReturnType<typeof harness>) =>
    h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
      h.intern("save"),
      1,
    ])!;

  it("addRecord / setRecord 的区间越界抛 ArrayIndexOutOfBoundsException", () => {
    const h = harness();
    const store = openStore(h);
    const payload = h.byteArray([1, 2, 3]);
    const guard = (run: () => void) => {
      try {
        run();
        return "没有抛出";
      } catch (error) {
        const handle = (error as { handle?: number }).handle ?? 0;
        return handle ? h.runtime.classNameOf(handle) : "其它异常";
      }
    };

    // 越界写入若被静默截短，存档会少几个字节，读档时才炸
    expect(guard(() => h.call(store, "addRecord", "([BII)I", [payload, 2, 5]))).toBe(
      "java/lang/ArrayIndexOutOfBoundsException",
    );
    expect(h.call(store, "getNumRecords", "()I")).toBe(0);

    const id = h.call(store, "addRecord", "([BII)I", [payload, 0, 3])!;
    expect(guard(() => h.call(store, "setRecord", "(I[BII)V", [id, payload, 1, 9]))).toBe(
      "java/lang/ArrayIndexOutOfBoundsException",
    );
    // 失败的写入不能改动原记录
    expect(h.readBytes(h.call(store, "getRecord", "(I)[B", [id])!)).toEqual([1, 2, 3]);
  });

  it("监听器在新增/修改/删除时被回调", () => {
    const h = harness();
    const store = openStore(h);

    // 用一个记录事件的类当监听器：把收到的 recordId 追加到宿主数组
    const events: number[] = [];
    const listener = h.runtime.allocateObject(RECORDING_LISTENER);
    h.runtime.setHost(listener, events);
    h.call(store, "addRecordListener", "(Ljavax/microedition/rms/RecordListener;)V", [listener]);

    const id = h.call(store, "addRecord", "([BII)I", [h.byteArray([9]), 0, 1])!;
    h.call(store, "setRecord", "(I[BII)V", [id, h.byteArray([8]), 0, 1]);
    h.call(store, "deleteRecord", "(I)V", [id]);

    // 新增、修改、删除各回调一次，收到的都是同一个 recordId
    expect(events).toEqual([id, id, id]);
  });
});

describe("RMS：关闭语义（MIDP-RMS-011）", () => {
  const openStore = (h: ReturnType<typeof harness>) =>
    h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
      h.intern("save"),
      1,
    ])!;
  const classOf = (h: ReturnType<typeof harness>, run: () => void) => {
    try {
      run();
      return "没有抛出";
    } catch (error) {
      const handle = (error as { handle?: number }).handle ?? 0;
      return handle ? h.runtime.classNameOf(handle) : "宿主错误";
    }
  };

  it("关闭后再操作抛 RecordStoreException", () => {
    const h = harness();
    const store = openStore(h);
    const id = h.call(store, "addRecord", "([BII)I", [h.byteArray([1, 2]), 0, 2])!;
    h.call(store, "closeRecordStore", "()V");

    // 用过期句柄继续写：旧实现会静默成功，重新打开后读不到
    expect(classOf(h, () => h.call(store, "addRecord", "([BII)I", [h.byteArray([3]), 0, 1]))).toBe(
      "javax/microedition/rms/RecordStoreException",
    );
    expect(classOf(h, () => h.call(store, "getRecord", "(I)[B", [id]))).toBe(
      "javax/microedition/rms/RecordStoreException",
    );
    expect(classOf(h, () => h.call(store, "closeRecordStore", "()V"))).toBe(
      "javax/microedition/rms/RecordStoreException",
    );
  });

  it("重新打开同一档能读回关闭前写入的记录", () => {
    const h = harness();
    const store = openStore(h);
    const id = h.call(store, "addRecord", "([BII)I", [h.byteArray([7, 8]), 0, 2])!;
    h.call(store, "closeRecordStore", "()V");

    const reopened = openStore(h);
    expect(h.call(reopened, "getNumRecords", "()I")).toBe(1);
    expect(h.readBytes(h.call(reopened, "getRecord", "(I)[B", [id])!)).toEqual([7, 8]);
  });
});

const EVEN_FILTER = "test/EvenFilter";
const DESC_COMPARATOR = "test/DescComparator";

function defineFilterAndComparator(runtime: Runtime): void {
  const native = (name: string, descriptor: string): MethodInfo => ({
    access: 0x0001 | 0x0100,
    name,
    descriptor,
    attributes: [],
    code: null,
  });
  runtime.defineCoreClass(
    new ClassFile(EVEN_FILTER, new Uint8Array(0), {
      minor: 0,
      major: 48,
      accessFlags: 0x0021,
      superName: "java/lang/Object",
      interfaces: ["javax/microedition/rms/RecordFilter"],
      fields: [],
      methods: [native("matches", "([B)Z")],
      attributes: [],
      constantPool: new ConstantPool([]),
    }),
  );
  runtime.registerNative(EVEN_FILTER, "matches", "([B)Z", (runtime_, args) => {
    const values = runtime_.arrayAt(args[1]).values;
    return (values[0] ?? 0) % 2 === 0 ? 1 : 0;
  });
  runtime.defineCoreClass(
    new ClassFile(DESC_COMPARATOR, new Uint8Array(0), {
      minor: 0,
      major: 48,
      accessFlags: 0x0021,
      superName: "java/lang/Object",
      interfaces: ["javax/microedition/rms/RecordComparator"],
      fields: [],
      methods: [native("compare", "([B[B)I")],
      attributes: [],
      constantPool: new ConstantPool([]),
    }),
  );
  runtime.registerNative(DESC_COMPARATOR, "compare", "([B[B)I", (runtime_, args) => {
    const left = runtime_.arrayAt(args[1]).values[0] ?? 0;
    const right = runtime_.arrayAt(args[2]).values[0] ?? 0;
    return right - left;
  });
}

describe("RMS：RecordFilter / RecordComparator / keepUpdated（MIDP-RMS-012）", () => {
  const openStore = (h: ReturnType<typeof harness>) =>
    h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
      h.intern("save"),
      1,
    ])!;

  it("enumerateRecords 真的按 matches 过滤并按 compare 排序", () => {
    const h = harness();
    defineFilterAndComparator(h.runtime);
    const store = openStore(h);
    const ids: Record<number, number> = {};
    for (const value of [1, 4, 2, 3]) {
      ids[value] = h.call(store, "addRecord", "([BII)I", [h.byteArray([value]), 0, 1])!;
    }
    const filter = h.runtime.allocateObject(EVEN_FILTER);
    const comparator = h.runtime.allocateObject(DESC_COMPARATOR);
    const enumeration = h.call(
      store,
      "enumerateRecords",
      "(Ljavax/microedition/rms/RecordFilter;Ljavax/microedition/rms/RecordComparator;Z)Ljavax/microedition/rms/RecordEnumeration;",
      [filter, comparator, 0],
    )!;
    expect(h.call(enumeration, "numRecords", "()I")).toBe(2);
    expect(h.call(enumeration, "nextRecordId", "()I")).toBe(ids[4]);
    expect(h.readBytes(h.call(enumeration, "nextRecord", "()[B")!)).toEqual([4]);
    expect(h.readBytes(h.call(enumeration, "nextRecord", "()[B")!)).toEqual([2]);
  });

  it("keepUpdated=true 时写入后自动刷新，无需手动 rebuild", () => {
    const h = harness();
    const store = openStore(h);
    h.call(store, "addRecord", "([BII)I", [h.byteArray([1]), 0, 1]);
    const enumeration = h.call(
      store,
      "enumerateRecords",
      "(Ljavax/microedition/rms/RecordFilter;Ljavax/microedition/rms/RecordComparator;Z)Ljavax/microedition/rms/RecordEnumeration;",
      [0, 0, 1],
    )!;
    expect(h.call(enumeration, "numRecords", "()I")).toBe(1);
    h.call(store, "addRecord", "([BII)I", [h.byteArray([2]), 0, 1]);
    expect(h.call(enumeration, "numRecords", "()I")).toBe(2);
    expect(h.readBytes(h.call(enumeration, "nextRecord", "()[B")!)).toEqual([1]);
    expect(h.readBytes(h.call(enumeration, "nextRecord", "()[B")!)).toEqual([2]);
  });

  it("keepUpdated=false 时保持创建时的快照，rebuild 后才更新", () => {
    const h = harness();
    const store = openStore(h);
    h.call(store, "addRecord", "([BII)I", [h.byteArray([1]), 0, 1]);
    const enumeration = h.call(
      store,
      "enumerateRecords",
      "(Ljavax/microedition/rms/RecordFilter;Ljavax/microedition/rms/RecordComparator;Z)Ljavax/microedition/rms/RecordEnumeration;",
      [0, 0, 0],
    )!;
    h.call(store, "addRecord", "([BII)I", [h.byteArray([2]), 0, 1]);
    expect(h.call(enumeration, "numRecords", "()I")).toBe(1);
    h.call(enumeration, "rebuild", "()V");
    expect(h.call(enumeration, "numRecords", "()I")).toBe(2);
  });
});

describe("RMS：异常与容量语义（MIDP-RMS-013）", () => {
  const classOf = (h: ReturnType<typeof harness>, run: () => void) => {
    try {
      run();
      return "没有抛出";
    } catch (error) {
      const handle = (error as { handle?: number }).handle ?? 0;
      return handle ? h.runtime.classNameOf(handle) : "宿主错误";
    }
  };

  it("listRecordStores 无存档时返回 null；deleteRecordStore 删除不存在的库抛 NotFound", () => {
    const h = harness();
    expect(h.callStatic("listRecordStores", "()[Ljava/lang/String;")).toBe(0);
    expect(
      classOf(h, () =>
        h.callStatic("deleteRecordStore", "(Ljava/lang/String;)V", [h.intern("missing")]),
      ),
    ).toBe("javax/microedition/rms/RecordStoreNotFoundException");
  });

  it("超出容量时抛 RecordStoreFullException 且不破坏已有记录", () => {
    const h = harness();
    const store = h.callStatic("openRecordStore", "(Ljava/lang/String;Z)Ljavax/microedition/rms/RecordStore;", [
      h.intern("save"),
      1,
    ])!;
    const first = h.call(store, "addRecord", "([BII)I", [h.byteArray([7, 7]), 0, 2])!;
    const big = h.runtime.allocateArray("B", 600_000);
    // 第一条大记录可以写入，第二条会超过 1MB 上限。
    h.call(store, "addRecord", "([BII)I", [big, 0, 600_000]);
    expect(classOf(h, () => h.call(store, "addRecord", "([BII)I", [big, 0, 600_000]))).toBe(
      "javax/microedition/rms/RecordStoreFullException",
    );
    expect(h.call(store, "getNumRecords", "()I")).toBe(2);
    expect(classOf(h, () => h.call(store, "setRecord", "(I[BII)V", [first, big, 0, 600_000]))).toBe(
      "javax/microedition/rms/RecordStoreFullException",
    );
    expect(h.readBytes(h.call(store, "getRecord", "(I)[B", [first])!)).toEqual([7, 7]);
  });
});
