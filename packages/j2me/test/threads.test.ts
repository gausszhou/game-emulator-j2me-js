import { describe, expect, it } from "vitest";
import { createRuntime, ClassFile, Interpreter } from "../src/index.ts";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

describe("协作调度（Thread.start）", () => {
  it("start 后 run 在 runSlice 中执行", () => {
    const testThread = buildClassWithMethods({
      name: "TestThread",
      superClass: "java/lang/Thread",
      fields: [{ name: "flag", descriptor: "I", access: 0x0009 }],
      methods: [
        {
          name: "run",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ fieldRef }) => [
            0x04,
            0xb3, 0x00, fieldRef("flag", "I"),
            0xb1,
          ],
        },
      ],
    });

    const main = buildClassWithMethods({
      name: "Main",
      methods: [
        {
          name: "go",
          descriptor: "()V",
          maxStack: 2,
          maxLocals: 1,
          code: ({ classIndex, methodRefTo }) => [
            0xbb, 0x00, classIndex("TestThread"),
            0x59,
            0xb7, 0x00, methodRefTo("java/lang/Thread", "<init>", "()V"),
            0xb6, 0x00, methodRefTo("java/lang/Thread", "start", "()V"),
            0xb1,
          ],
        },
      ],
    });

    const runtime = createRuntime();
    runtime.defineClass(ClassFile.parse(testThread.bytes));
    runtime.defineClass(ClassFile.parse(main.bytes));
    const interpreter = new Interpreter(runtime);
    const flagKey = runtime.staticKey("TestThread", "flag", "I");

    interpreter.invokeStatic("Main", "go", "()V");
    expect(runtime.getStatic(flagKey)).toBe(0);
    expect(interpreter.threadCount).toBe(2);

    interpreter.runSlice(1000);
    expect(runtime.getStatic(flagKey)).toBe(1);
    expect(interpreter.callDepth).toBe(0);
  });
});

describe("线程状态", () => {
  function buildSuite() {
    const testThread = buildClassWithMethods({
      name: "TestThread",
      superClass: "java/lang/Thread",
      fields: [{ name: "flag", descriptor: "I", access: 0x0009 }],
      methods: [
        {
          name: "run",
          descriptor: "()V",
          maxStack: 2,
          maxLocals: 1,
          code: ({ fieldRef, methodRefTo }) => [
            0x10, 0x05, // bipush 5
            0x85, // i2l
            0xb8, 0x00, methodRefTo("java/lang/Thread", "sleep", "(J)V"),
            0x04,
            0xb3, 0x00, fieldRef("flag", "I"),
            0xb1,
          ],
        },
      ],
    });

    const main = buildClassWithMethods({
      name: "Main",
      fields: [{ name: "t", descriptor: "Ljava/lang/Thread;", access: 0x0009 }],
      methods: [
        {
          name: "go",
          descriptor: "()V",
          maxStack: 3,
          maxLocals: 0,
          code: ({ classIndex, fieldRefTo, methodRefTo }) => [
            0xbb, 0x00, classIndex("TestThread"),
            0x59,
            0xb7, 0x00, methodRefTo("java/lang/Thread", "<init>", "()V"),
            0x59,
            0xb3, 0x00, fieldRefTo("Main", "t", "Ljava/lang/Thread;"),
            0xb6, 0x00, methodRefTo("java/lang/Thread", "start", "()V"),
            0xb1,
          ],
        },
        {
          name: "alive",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ fieldRefTo, methodRefTo }) => [
            0xb2, 0x00, fieldRefTo("Main", "t", "Ljava/lang/Thread;"),
            0xb6, 0x00, methodRefTo("java/lang/Thread", "isAlive", "()Z"),
            0xac,
          ],
        },
      ],
    });

    const runtime = createRuntime();
    runtime.defineClass(ClassFile.parse(testThread.bytes));
    runtime.defineClass(ClassFile.parse(main.bytes));
    return { runtime, interpreter: new Interpreter(runtime) };
  }

  it("sleep 期间让出，唤醒后继续执行", async () => {
    const { runtime, interpreter } = buildSuite();
    const flagKey = runtime.staticKey("TestThread", "flag", "I");
    interpreter.invokeStatic("Main", "go", "()V");
    interpreter.runSlice(1000);
    expect(runtime.getStatic(flagKey)).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    interpreter.runSlice(1000);
    expect(runtime.getStatic(flagKey)).toBe(1);
  });

  it("isAlive 在 run 结束后返回 false", async () => {
    const { interpreter } = buildSuite();
    interpreter.invokeStatic("Main", "go", "()V");
    expect(interpreter.invokeStatic("Main", "alive", "()I")).toBe(1);
    interpreter.runSlice(1000);
    await new Promise((resolve) => setTimeout(resolve, 20));
    interpreter.runSlice(1000);
    expect(interpreter.invokeStatic("Main", "alive", "()I")).toBe(0);
  });
});

describe("Runnable 线程", () => {
  it("new Thread(runnable).start 执行 runnable.run", () => {
    const runnable = buildClassWithMethods({
      name: "MyRunnable",
      superClass: "java/lang/Object",
      fields: [{ name: "flag", descriptor: "I", access: 0x0009 }],
      methods: [
        {
          name: "<init>",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ methodRefTo }) => [
            0x2a,
            0xb7, 0x00, methodRefTo("java/lang/Object", "<init>", "()V"),
            0xb1,
          ],
        },
        {
          name: "run",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ fieldRef }) => [0x04, 0xb3, 0x00, fieldRef("flag", "I"), 0xb1],
        },
      ],
    });

    const main = buildClassWithMethods({
      name: "Main",
      methods: [
        {
          name: "go",
          descriptor: "()V",
          maxStack: 3,
          maxLocals: 0,
          code: ({ classIndex, methodRefTo }) => [
            0xbb, 0x00, classIndex("java/lang/Thread"),
            0x59,
            0xbb, 0x00, classIndex("MyRunnable"),
            0x59,
            0xb7, 0x00, methodRefTo("MyRunnable", "<init>", "()V"),
            0xb7, 0x00, methodRefTo("java/lang/Thread", "<init>", "(Ljava/lang/Runnable;)V"),
            0xb6, 0x00, methodRefTo("java/lang/Thread", "start", "()V"),
            0xb1,
          ],
        },
      ],
    });

    const runtime = createRuntime();
    runtime.defineClass(ClassFile.parse(runnable.bytes));
    runtime.defineClass(ClassFile.parse(main.bytes));
    const interpreter = new Interpreter(runtime);
    interpreter.invokeStatic("Main", "go", "()V");
    interpreter.runSlice(1000);
    expect(runtime.getStatic(runtime.staticKey("MyRunnable", "flag", "I"))).toBe(1);
  });
});

describe("Runnable 线程的 join", () => {
  it("join 等到 Runnable.run 结束，期间让出线程而不是立即返回", async () => {
    const runnable = buildClassWithMethods({
      name: "SleepyRunnable",
      superClass: "java/lang/Object",
      fields: [{ name: "done", descriptor: "I", access: 0x0009 }],
      methods: [
        {
          name: "<init>",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ methodRefTo }) => [
            0x2a,
            0xb7, 0x00, methodRefTo("java/lang/Object", "<init>", "()V"),
            0xb1,
          ],
        },
        {
          name: "run",
          descriptor: "()V",
          maxStack: 2,
          maxLocals: 1,
          code: ({ fieldRef, methodRefTo }) => [
            0x10, 0x14, // bipush 20
            0x85, // i2l
            0xb8, 0x00, methodRefTo("java/lang/Thread", "sleep", "(J)V"),
            0x04,
            0xb3, 0x00, fieldRef("done", "I"),
            0xb1,
          ],
        },
      ],
    });

    const joiner = buildClassWithMethods({
      name: "Joiner",
      superClass: "java/lang/Object",
      fields: [{ name: "joined", descriptor: "I", access: 0x0009 }],
      methods: [
        {
          name: "<init>",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ methodRefTo }) => [
            0x2a,
            0xb7, 0x00, methodRefTo("java/lang/Object", "<init>", "()V"),
            0xb1,
          ],
        },
        {
          name: "run",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ fieldRef, fieldRefTo, methodRefTo }) => [
            0xb2, 0x00, fieldRefTo("Main", "worker", "Ljava/lang/Thread;"),
            0xb6, 0x00, methodRefTo("java/lang/Thread", "join", "()V"),
            0x04,
            0xb3, 0x00, fieldRef("joined", "I"),
            0xb1,
          ],
        },
      ],
    });

    const main = buildClassWithMethods({
      name: "Main",
      fields: [{ name: "worker", descriptor: "Ljava/lang/Thread;", access: 0x0009 }],
      methods: [
        {
          name: "go",
          descriptor: "()V",
          maxStack: 4,
          maxLocals: 0,
          code: ({ classIndex, fieldRefTo, methodRefTo }) => [
            // Main.worker = new Thread(new SleepyRunnable()); worker.start();
            0xbb, 0x00, classIndex("java/lang/Thread"),
            0x59,
            0xbb, 0x00, classIndex("SleepyRunnable"),
            0x59,
            0xb7, 0x00, methodRefTo("SleepyRunnable", "<init>", "()V"),
            0xb7, 0x00, methodRefTo("java/lang/Thread", "<init>", "(Ljava/lang/Runnable;)V"),
            0x59,
            0xb3, 0x00, fieldRefTo("Main", "worker", "Ljava/lang/Thread;"),
            0xb6, 0x00, methodRefTo("java/lang/Thread", "start", "()V"),
            // new Thread(new Joiner()).start();
            0xbb, 0x00, classIndex("java/lang/Thread"),
            0x59,
            0xbb, 0x00, classIndex("Joiner"),
            0x59,
            0xb7, 0x00, methodRefTo("Joiner", "<init>", "()V"),
            0xb7, 0x00, methodRefTo("java/lang/Thread", "<init>", "(Ljava/lang/Runnable;)V"),
            0xb6, 0x00, methodRefTo("java/lang/Thread", "start", "()V"),
            0xb1,
          ],
        },
      ],
    });

    const runtime = createRuntime();
    runtime.defineClass(ClassFile.parse(runnable.bytes));
    runtime.defineClass(ClassFile.parse(joiner.bytes));
    runtime.defineClass(ClassFile.parse(main.bytes));
    const interpreter = new Interpreter(runtime);
    const doneKey = runtime.staticKey("SleepyRunnable", "done", "I");
    const joinedKey = runtime.staticKey("Joiner", "joined", "I");

    interpreter.invokeStatic("Main", "go", "()V");
    interpreter.runSlice(1000);
    // 目标线程仍在 sleep：join 必须保持阻塞，不能立即把 joiner 跑完。
    expect(runtime.getStatic(doneKey)).toBe(0);
    expect(runtime.getStatic(joinedKey)).toBe(0);

    await new Promise((resolve) => setTimeout(resolve, 40));
    interpreter.runSlice(1000);
    expect(runtime.getStatic(doneKey)).toBe(1);
    expect(runtime.getStatic(joinedKey)).toBe(1);
  });
});

describe("Timer 调度（M6）", () => {
  it("按到期时间顺序触发，单次任务移除，周期任务顺延", () => {
    const runtime = createRuntime();
    // 冻结时钟：否则「测试读时间」与「scheduleTimer 内部读时间」之间的
    // 真实时间漂移会让这条用例偶发失败（已在 CI 里复现过）。
    const now = 1_000_000;
    runtime.setClock(() => now);
    runtime.scheduleTimer(1, 10, 0, 0);
    runtime.scheduleTimer(2, 20, 5, 50);
    expect(runtime.dueTimerTasks(now)).toEqual([10]);
    expect(runtime.dueTimerTasks(now + 5)).toEqual([20]);
    expect(runtime.dueTimerTasks(now + 54)).toEqual([]);
    expect(runtime.dueTimerTasks(now + 55)).toEqual([20]);
  });

  it("cancel 移除该 Timer 的全部任务", () => {
    const runtime = createRuntime();
    const now = 1_000_000;
    runtime.setClock(() => now);
    runtime.scheduleTimer(7, 10, 0, 10);
    runtime.cancelTimer(7);
    expect(runtime.dueTimerTasks(now + 1000)).toEqual([]);
  });
});

describe("Thread.currentThread 的身份语义", () => {
  it("同一线程返回同一实例，不同线程返回不同实例", () => {
    // 工作线程把 currentThread() 存到静态字段
    const worker = buildClassWithMethods({
      name: "Worker",
      superClass: "java/lang/Thread",
      fields: [{ name: "self", descriptor: "Ljava/lang/Object;", access: 0x0009 }],
      methods: [
        {
          name: "run",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ fieldRef, methodRefTo }) => [
            0xb8, 0x00, methodRefTo("java/lang/Thread", "currentThread", "()Ljava/lang/Thread;"),
            0xb3, 0x00, fieldRef("self", "Ljava/lang/Object;"),
            0xb1,
          ],
        },
      ],
    });

    // 主线程取两次 currentThread()，一次用来比对、一次用来验证稳定性
    const main = buildClassWithMethods({
      name: "Main",
      fields: [
        { name: "first", descriptor: "Ljava/lang/Object;", access: 0x0009 },
        { name: "second", descriptor: "Ljava/lang/Object;", access: 0x0009 },
      ],
      methods: [
        {
          name: "go",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ fieldRef, classIndex, methodRefTo }) => [
            0xb8, 0x00, methodRefTo("java/lang/Thread", "currentThread", "()Ljava/lang/Thread;"),
            0xb3, 0x00, fieldRef("first", "Ljava/lang/Object;"),
            0xb8, 0x00, methodRefTo("java/lang/Thread", "currentThread", "()Ljava/lang/Thread;"),
            0xb3, 0x00, fieldRef("second", "Ljava/lang/Object;"),
            0xbb, 0x00, classIndex("Worker"),
            0x59,
            0xb7, 0x00, methodRefTo("java/lang/Thread", "<init>", "()V"),
            0xb6, 0x00, methodRefTo("java/lang/Thread", "start", "()V"),
            0xb1,
          ],
        },
      ],
    });

    const runtime = createRuntime();
    runtime.defineClass(ClassFile.parse(worker.bytes));
    runtime.defineClass(ClassFile.parse(main.bytes));
    const interpreter = new Interpreter(runtime);

    interpreter.invokeStatic("Main", "go", "()V");
    interpreter.runSlice(2000);

    const first = runtime.getStatic(runtime.staticKey("Main", "first", "Ljava/lang/Object;"));
    const second = runtime.getStatic(runtime.staticKey("Main", "second", "Ljava/lang/Object;"));
    const workerSelf = runtime.getStatic(runtime.staticKey("Worker", "self", "Ljava/lang/Object;"));

    expect(first).toBeGreaterThan(0);
    // 同一线程内必须稳定
    expect(second).toBe(first);
    // 不同线程必须是不同的 Thread 对象
    expect(workerSelf).toBeGreaterThan(0);
    expect(workerSelf).not.toBe(first);
  });
});
