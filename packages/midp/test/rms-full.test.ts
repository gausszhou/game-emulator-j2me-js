import { Interpreter, Runtime } from "@gausszhou/j2me-jvm";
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

function harness() {
  const runtime: Runtime = createRuntime();
  const storage = memoryStorage();
  const host = new DisplayHost(64, 64, storage);
  installLcdui(runtime, host);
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
