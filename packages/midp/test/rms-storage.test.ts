import { Interpreter, Runtime } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui, type PersistedStore, type RmsStorage } from "../src/index.ts";

const RECORD_STORE = "javax/microedition/rms/RecordStore";

function memoryStorage(): RmsStorage {
  const saved = new Map<string, PersistedStore>();
  return {
    load: (name) => saved.get(name),
    save: (name, store) => saved.set(name, store),
    remove: (name) => saved.delete(name),
    list: () => [...saved.keys()],
  };
}

function open(runtime: Runtime, name: string, create: boolean): number {
  const interpreter = new Interpreter(runtime);
  return interpreter.invokeStatic(
    RECORD_STORE,
    "openRecordStore",
    `(Ljava/lang/String;Z)L${RECORD_STORE};`,
    [runtime.internString(name), create ? 1 : 0],
  )!;
}

function newRuntime(storage: RmsStorage): Runtime {
  const runtime = createRuntime();
  installLcdui(runtime, new DisplayHost(16, 16, storage));
  return runtime;
}

describe("RMS 持久化（M5）", () => {
  it("写入的记录能在新的 Runtime 里按名字读回", () => {
    const storage = memoryStorage();
    const first = newRuntime(storage);
    const store = open(first, "config", true);
    const bytes = first.allocateArray("B", 3);
    first.arrayAt(bytes).values.splice(0, 3, 1, 2, 3);
    const id = new Interpreter(first).invokeVirtual(store, "addRecord", "([BII)I", [bytes, 0, 3]);
    expect(id).toBe(1);

    const second = newRuntime(storage);
    const reopened = open(second, "config", false);
    const interpreter = new Interpreter(second);
    expect(interpreter.invokeVirtual(reopened, "getNumRecords", "()I")).toBe(1);
    const record = interpreter.invokeVirtual(reopened, "getRecord", "(I)[B", [1]);
    expect(second.arrayAt(record!).values).toEqual([1, 2, 3]);
  });

  it("四参数 openRecordStore 等价于 createIfNecessary", () => {
    const storage = memoryStorage();
    const runtime = newRuntime(storage);
    const interpreter = new Interpreter(runtime);
    const store = interpreter.invokeStatic(
      RECORD_STORE,
      "openRecordStore",
      `(Ljava/lang/String;ZIZ)L${RECORD_STORE};`,
      [runtime.internString("verify"), 1, 0, 1],
    )!;
    const bytes = runtime.allocateArray("B", 4);
    runtime.arrayAt(bytes).values.splice(0, 4, 9, 8, 7, 6);
    expect(interpreter.invokeVirtual(store, "addRecord", "([BII)I", [bytes, 0, 4])).toBe(1);
    expect(interpreter.invokeVirtual(store, "getNumRecords", "()I")).toBe(1);
  });

  it("RecordEnumeration 按 id 顺序遍历记录", () => {
    const runtime = newRuntime(memoryStorage());
    const store = open(runtime, "items", true);
    const interpreter = new Interpreter(runtime);
    for (const value of [7, 8]) {
      const bytes = runtime.allocateArray("B", 1);
      runtime.arrayAt(bytes).values[0] = value;
      interpreter.invokeVirtual(store, "addRecord", "([BII)I", [bytes, 0, 1]);
    }
    const enumeration = interpreter.invokeVirtual(
      store,
      "enumerateRecords",
      "()Ljavax/microedition/rms/RecordEnumeration;",
    )!;
    expect(interpreter.invokeVirtual(enumeration, "numRecords", "()I")).toBe(2);
    expect(interpreter.invokeVirtual(enumeration, "nextRecordId", "()I")).toBe(1);
    expect(runtime.arrayAt(interpreter.invokeVirtual(enumeration, "nextRecord", "()[B")!).values).toEqual([7]);
    expect(interpreter.invokeVirtual(enumeration, "hasNextRecord", "()Z")).toBe(1);
    interpreter.invokeVirtual(enumeration, "reset", "()V");
    expect(interpreter.invokeVirtual(enumeration, "nextRecordId", "()I")).toBe(1);
  });

  it("deleteRecordStore 同时清掉宿主存储", () => {
    const storage = memoryStorage();
    const runtime = newRuntime(storage);
    const store = open(runtime, "temp", true);
    new Interpreter(runtime).invokeVirtual(store, "addRecord", "([BII)I", [
      runtime.allocateArray("B", 1),
      0,
      0,
    ]);
    expect(storage.list()).toEqual(["temp"]);

    new Interpreter(runtime).invokeStatic(
      RECORD_STORE,
      "deleteRecordStore",
      "(Ljava/lang/String;)V",
      [runtime.internString("temp")],
    );
    expect(storage.list()).toEqual([]);
  });
});
