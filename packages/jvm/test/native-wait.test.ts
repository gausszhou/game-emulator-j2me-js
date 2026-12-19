import { describe, expect, it } from "vitest";
import {
  ClassFile,
  ConstantPool,
  Interpreter,
  JavaException,
  Runtime,
} from "../src/index.ts";
import { buildClassWithMethods } from "./helpers/classfile.ts";

function createBareRuntime(): Runtime {
  const runtime = new Runtime([]);
  const objectClass = ClassFile.parse(
    buildClassWithMethods({ name: "java/lang/Object", methods: [] }).bytes,
  );
  (objectClass as unknown as { superName: string }).superName = "";
  runtime.defineClass(objectClass);
  return runtime;
}

function defineNativeClass(
  runtime: Runtime,
  className: string,
  methods: ReadonlyArray<readonly [name: string, descriptor: string]>,
): void {
  runtime.defineClass(
    new ClassFile(className, new Uint8Array(0), {
      minor: 0,
      major: 48,
      accessFlags: 0x0021,
      superName: "java/lang/Object",
      interfaces: [],
      fields: [],
      methods: methods.map(([name, descriptor]) => ({
        access: 0x0109,
        name,
        descriptor,
        attributes: [],
        code: null,
      })),
      attributes: [],
      constantPool: new ConstantPool([]),
    }),
  );
}

function defineClass(
  runtime: Runtime,
  options: Parameters<typeof buildClassWithMethods>[0],
): void {
  runtime.defineClass(ClassFile.parse(buildClassWithMethods(options).bytes));
}

function u2(index: number): number[] {
  return [(index >>> 8) & 0xff, index & 0xff];
}

function makeFactory(): {
  promise: Promise<number | undefined>;
  resolve: (value: number | undefined) => void;
  reject: (error: unknown) => void;
} {
  let resolve!: (value: number | undefined) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<number | undefined>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("原生方法异步等待（ADR-0047）", () => {
  it("Promise 结算后只标记可运行，下一次 runSlice 才恢复 Java", async () => {
    const runtime = createBareRuntime();
    const interpreter = new Interpreter(runtime);
    const deferred = makeFactory();
    defineNativeClass(runtime, "NativeBridge", [["waitInt", "()I"]]);
    runtime.registerNative("NativeBridge", "waitInt", "()I", (rt) =>
      rt.suspend({ promise: deferred.promise }),
    );
    defineClass(runtime, {
      name: "WaitTest",
      fields: [{ name: "result", descriptor: "I" }],
      methods: [
        {
          name: "run",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 0,
          code: ({ methodRefTo, fieldRef }) => [
            0xb8,
            ...u2(methodRefTo("NativeBridge", "waitInt", "()I")),
            0xb3,
            ...u2(fieldRef("result", "I")),
            0xb1,
          ],
        },
      ],
    });

    interpreter.invokeStatic("WaitTest", "run", "()V");
    expect(interpreter.describeThreads().join("\n")).toContain("io-wait:pending:NativeBridge.waitInt");
    expect(runtime.getStatic(runtime.staticKey("WaitTest", "result", "I"))).toBe(0);

    deferred.resolve(42);
    await flushPromises();
    expect(runtime.getStatic(runtime.staticKey("WaitTest", "result", "I"))).toBe(0);
    expect(interpreter.describeThreads().join("\n")).toContain("io-wait:ready:NativeBridge.waitInt");

    expect(interpreter.runSlice()).toBeGreaterThan(0);
    expect(runtime.getStatic(runtime.staticKey("WaitTest", "result", "I"))).toBe(42);
    expect(interpreter.describeThreads().join("\n")).not.toContain("io-wait");
  });

  it("宿主入口中的 Java 方法可以挂起并在后续拍继续", async () => {
    const runtime = createBareRuntime();
    const interpreter = new Interpreter(runtime);
    const deferred = makeFactory();
    defineNativeClass(runtime, "NativeBridge", [["waitInt", "()I"]]);
    runtime.registerNative("NativeBridge", "waitInt", "()I", (rt) =>
      rt.suspend({ promise: deferred.promise }),
    );
    defineClass(runtime, {
      name: "HostWait",
      fields: [{ name: "result", descriptor: "I" }],
      methods: [
        {
          name: "run",
          descriptor: "()V",
          access: 0x0001,
          maxStack: 1,
          maxLocals: 1,
          code: ({ methodRefTo, fieldRef }) => [
            0xb8,
            ...u2(methodRefTo("NativeBridge", "waitInt", "()I")),
            0xb3,
            ...u2(fieldRef("result", "I")),
            0xb1,
          ],
        },
      ],
    });

    const instance = runtime.allocateObject("HostWait");
    interpreter.invokeVirtual(instance, "run", "()V");
    expect(runtime.getStatic(runtime.staticKey("HostWait", "result", "I"))).toBe(0);
    deferred.resolve(9);
    await flushPromises();
    expect(runtime.getStatic(runtime.staticKey("HostWait", "result", "I"))).toBe(0);
    interpreter.runSlice();
    expect(runtime.getStatic(runtime.staticKey("HostWait", "result", "I"))).toBe(9);
  });

  it("拒绝的 Promise 以 Java 异常在原调用点恢复", async () => {
    const runtime = createBareRuntime();
    const interpreter = new Interpreter(runtime);
    const deferred = makeFactory();
    defineNativeClass(runtime, "NativeBridge", [["failInt", "()I"]]);
    runtime.registerNative("NativeBridge", "failInt", "()I", (rt) =>
      rt.suspend({ promise: deferred.promise }),
    );
    defineClass(runtime, {
      name: "FailTest",
      fields: [{ name: "result", descriptor: "I" }],
      methods: [
        {
          name: "run",
          descriptor: "()V",
          maxStack: 2,
          maxLocals: 0,
          exceptions: [
            { startPc: 0, endPc: 6, handlerPc: 7, catchType: "java/io/IOException" },
          ],
          code: ({ methodRefTo, fieldRef }) => {
            const call = methodRefTo("NativeBridge", "failInt", "()I");
            const field = fieldRef("result", "I");
            return [
              0xb8,
              ...u2(call),
              0xb3,
              ...u2(field),
              0xb1,
              0x57,
              0x10,
              0x07,
              0xb3,
              ...u2(field),
              0xb1,
            ];
          },
        },
      ],
    });

    interpreter.invokeStatic("FailTest", "run", "()V");
    const handle = runtime.allocateObject("java/io/IOException");
    deferred.reject(new JavaException(handle));
    await flushPromises();
    interpreter.runSlice();
    expect(runtime.getStatic(runtime.staticKey("FailTest", "result", "I"))).toBe(7);
  });

  it("原生回调内部再次等待会被取消并拒绝", () => {
    const runtime = createBareRuntime();
    const interpreter = new Interpreter(runtime);
    const deferred = makeFactory();
    let cancelled = false;
    defineNativeClass(runtime, "NativeBridge", [["outer", "()I"], ["waitInt", "()I"]]);
    runtime.registerNative("NativeBridge", "outer", "()I", (rt) => {
      const callback = rt.allocateObject("Callback");
      return rt.callVirtualValue(callback, "inner", "()I");
    });
    runtime.registerNative("NativeBridge", "waitInt", "()I", (rt) =>
      rt.suspend({
        promise: deferred.promise,
        cancel: () => {
          cancelled = true;
        },
      }),
    );
    defineClass(runtime, {
      name: "Callback",
      methods: [
        {
          name: "inner",
          descriptor: "()I",
          access: 0x0001,
          maxStack: 2,
          maxLocals: 1,
          exceptions: [
            { startPc: 0, endPc: 3, handlerPc: 4, catchType: "java/io/IOException" },
          ],
          code: ({ methodRefTo }) => [
            0xb8,
            ...u2(methodRefTo("NativeBridge", "waitInt", "()I")),
            0xac,
            0x57,
            0x10,
            0x07,
            0xac,
          ],
        },
      ],
    });
    defineClass(runtime, {
      name: "NestedTest",
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ methodRefTo }) => [
            0xb8,
            ...u2(methodRefTo("NativeBridge", "outer", "()I")),
            0xac,
          ],
        },
      ],
    });

    expect(interpreter.invokeStatic("NestedTest", "run", "()I")).toBe(7);
    expect(cancelled).toBe(true);
    expect(interpreter.describeThreads().join("\n")).not.toContain("io-wait");
  });

  it("宿主同步调用原生等待入口时明确失败并取消操作", () => {
    const runtime = createBareRuntime();
    const interpreter = new Interpreter(runtime);
    const deferred = makeFactory();
    let cancelled = false;
    defineNativeClass(runtime, "NativeBridge", [["hostWait", "()I"]]);
    runtime.registerNative("NativeBridge", "hostWait", "()I", (rt) =>
      rt.suspend({
        promise: deferred.promise,
        cancel: () => {
          cancelled = true;
        },
      }),
    );

    expect(() =>
      interpreter.invokeStatic("NativeBridge", "hostWait", "()I"),
    ).toThrow(/宿主同步入口不能等待/);
    expect(cancelled).toBe(true);
  });
});
