import { createRuntime, Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import {
  type FileStorage,
  type PersistedFileSystem,
} from "@gausszhou/j2me-pal";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

const CONNECTOR = "javax/microedition/io/Connector";

function memoryFileStorage(): FileStorage & { data: Map<string, PersistedFileSystem> } {
  const data = new Map<string, PersistedFileSystem>();
  return {
    data,
    load: (name) => {
      const value = data.get(name);
      return value ? structuredClone(value) : undefined;
    },
    save: (name, snapshot) => {
      data.set(name, structuredClone(snapshot));
    },
    remove: (name) => {
      data.delete(name);
    },
  };
}

function setup(storage: FileStorage, namespace: string) {
  const runtime: Runtime = createRuntime();
  const host = new DisplayHost(
    240,
    320,
    undefined,
    undefined,
    undefined,
    storage,
    namespace,
  );
  installLcdui(runtime, host);
  const interpreter = new Interpreter(runtime);
  const openFile = (url: string, mode = 3) => {
    return interpreter.invokeStatic(
      CONNECTOR,
      "open",
      "(Ljava/lang/String;I)Ljavax/microedition/io/Connection;",
      [runtime.internString(url), mode],
    )!;
  };
  return { runtime, openFile };
}

function bytes(runtime: Runtime, values: number[]): number {
  const handle = runtime.allocateArray("B", values.length);
  runtime.arrayAt(handle).values.splice(0, values.length, ...values);
  return handle;
}

describe("JSR-75 虚拟盘宿主存储适配器", () => {
  it("同一命名空间跨 Runtime 恢复文件内容、目录与元数据", () => {
    const storage = memoryFileStorage();
    {
      const { runtime, openFile } = setup(storage, "app-a");
      const dir = openFile("file:///docs", 3);
      runtime.callVirtual(dir, "mkdir", "()V");
      const file = openFile("file:///docs/demo.bin", 3);
      runtime.callVirtual(file, "create", "()V");
      const out = runtime.callVirtual(file, "openOutputStream", "()Ljava/io/OutputStream;")!;
      runtime.callVirtual(out, "write", "([BII)V", [bytes(runtime, [1, 2, 3, 4]), 0, 4]);
      runtime.callVirtual(out, "flush", "()V");
      runtime.callVirtual(out, "close", "()V");
      runtime.callVirtual(file, "setReadOnly", "()V");
      runtime.callVirtual(file, "setHidden", "(Z)V", [1]);
    }
    expect(storage.data.has("app-a")).toBe(true);
    expect(storage.data.get("app-a")!.files[0]?.bytes).toEqual([1, 2, 3, 4]);

    {
      const { runtime, openFile } = setup(storage, "app-a");
      const file = openFile("file:///docs/demo.bin", 3);
      expect(runtime.callVirtual(file, "exists", "()Z")).toBe(1);
      expect(runtime.callVirtual(file, "fileSize", "()J")).toBe(4);
      expect(runtime.callVirtual(file, "isHidden", "()Z")).toBe(1);
      expect(runtime.callVirtual(file, "canWrite", "()Z")).toBe(0);
      const input = runtime.callVirtual(file, "openInputStream", "()Ljava/io/InputStream;")!;
      expect(runtime.callVirtualValue(input, "read", "()I")).toBe(1);
      expect(runtime.callVirtualValue(input, "read", "()I")).toBe(2);
      expect(runtime.callVirtualValue(input, "read", "()I")).toBe(3);
      expect(runtime.callVirtualValue(input, "read", "()I")).toBe(4);

      // 重新开启写权限后删除，下一次恢复时文件不再存在。
      runtime.callVirtual(file, "setWritable", "()V");
      runtime.callVirtual(file, "delete", "()V");
    }

    {
      const { runtime, openFile } = setup(storage, "app-a");
      const file = openFile("file:///docs/demo.bin", 1);
      expect(runtime.callVirtual(file, "exists", "()Z")).toBe(0);
    }
  });

  it("不同命名空间互相隔离，未接存储时保持纯内存行为", () => {
    const storage = memoryFileStorage();
    {
      const { runtime, openFile } = setup(storage, "app-a");
      const file = openFile("file:///only-a.txt", 3);
      runtime.callVirtual(file, "create", "()V");
    }
    {
      const { runtime, openFile } = setup(storage, "app-b");
      const file = openFile("file:///only-a.txt", 1);
      expect(runtime.callVirtual(file, "exists", "()Z")).toBe(0);
    }
    const runtime = createRuntime();
    const host = new DisplayHost(240, 320);
    installLcdui(runtime, host);
    const file = new Interpreter(runtime).invokeStatic(
      CONNECTOR,
      "open",
      "(Ljava/lang/String;I)Ljavax/microedition/io/Connection;",
      [runtime.internString("file:///memory.txt"), 3],
    )!;
    runtime.callVirtual(file, "create", "()V");
    expect(runtime.callVirtual(file, "exists", "()Z")).toBe(1);
  });

  it("目录隐藏/只读元数据随快照保存并在新 Runtime 恢复（兼容旧快照）", () => {
    const storage = memoryFileStorage();
    {
      const { runtime, openFile } = setup(storage, "app-dir");
      const dir = openFile("file:///docs", 3);
      runtime.callVirtual(dir, "mkdir", "()V");
      runtime.callVirtual(dir, "setHidden", "(Z)V", [1]);
      runtime.callVirtual(dir, "setReadOnly", "()V");
    }
    expect(storage.data.get("app-dir")?.dirMetadata).toEqual([
      { path: "/", lastModified: expect.any(Number), hidden: false, readOnly: false },
      { path: "/docs", lastModified: expect.any(Number), hidden: true, readOnly: true },
    ]);
    {
      const { runtime, openFile } = setup(storage, "app-dir");
      const dir = openFile("file:///docs", 3);
      expect(runtime.callVirtual(dir, "exists", "()Z")).toBe(1);
      expect(runtime.callVirtual(dir, "isHidden", "()Z")).toBe(1);
      expect(runtime.callVirtual(dir, "canWrite", "()Z")).toBe(0);
      runtime.callVirtual(dir, "setWritable", "()V");
      runtime.callVirtual(dir, "setHidden", "(Z)V", [0]);
      expect(runtime.callVirtual(dir, "canWrite", "()Z")).toBe(1);
    }
    // 旧快照没有 dirMetadata 字段时仍能恢复目录并按默认元数据补齐。
    {
      storage.data.set("legacy", { version: 1, dirs: ["/", "/old"], files: [] });
      const { runtime, openFile } = setup(storage, "legacy");
      const dir = openFile("file:///old", 3);
      expect(runtime.callVirtual(dir, "exists", "()Z")).toBe(1);
      expect(runtime.callVirtual(dir, "isHidden", "()Z")).toBe(0);
      expect(runtime.callVirtual(dir, "canWrite", "()Z")).toBe(1);
    }
  });
});
