import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "./helpers/classfile.ts";

/**
 * `synchronized` 方法（ACC_SYNCHRONIZED）必须和 monitorenter 一样持有对象监视器。
 *
 * 旧实现只处理了字节码里的 monitorenter/monitorexit，完全忽略了方法访问标志；
 * 两个线程同时进入同一个 synchronized 方法会交错执行，读写共享状态时出现
 * 真机上不可能发生的竞态。这里验证实例方法与静态方法都互斥，并且工作线程
 * 因未捕获异常终止时会释放它持有的监视器。
 */
function defineObject(runtime: Runtime): void {
  const object = buildClassWithMethods({
    name: "java/lang/Object",
    methods: [
      {
        name: "<init>",
        access: 0x0001,
        descriptor: "()V",
        maxStack: 0,
        maxLocals: 1,
        code: () => [0xb1],
      },
    ],
  });
  const objectClass = ClassFile.parse(object.bytes) as unknown as { superName: string };
  objectClass.superName = "";
  runtime.defineClass(objectClass as never);
}

function defineThread(runtime: Runtime): void {
  const thread = buildClassWithMethods({
    name: "java/lang/Thread",
    superClass: "java/lang/Object",
    methods: [
      {
        name: "<init>",
        access: 0x0001,
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 1,
        code: ({ methodRefTo }) => [
          0x2a,
          0xb7, ...u2(methodRefTo("java/lang/Object", "<init>", "()V")),
          0xb1,
        ],
      },
      {
        name: "start",
        access: 0x0101,
        descriptor: "()V",
        maxStack: 0,
        maxLocals: 1,
        code: () => [0xb1],
      },
      {
        name: "sleep",
        access: 0x0109,
        descriptor: "(J)V",
        maxStack: 0,
        maxLocals: 2,
        code: () => [0xb1],
      },
    ],
  });
  runtime.defineClass(ClassFile.parse(thread.bytes));
  runtime.registerNative("java/lang/Thread", "start", "()V", (runtime_, args) => {
    runtime_.requestThreadStart(args[0]);
    return undefined;
  });
}

/** 常量池索引在指令里是两个字节。 */
function u2(index: number): [number, number] {
  return [(index >>> 8) & 0xff, index & 0xff];
}

/** 生成共享目标类；`work` 是 synchronized 实例方法或静态方法。 */
function buildTarget(name: string, access: number) {
  const fieldRef = (ctx: { fieldRefTo(owner: string, field: string, desc: string): number }, field: string) =>
    ctx.fieldRefTo(name, field, "I");
  // 共享计数放在静态字段里，无论方法本身是实例还是静态 synchronized 都能读写。
  const getOp = 0xb2;
  const putOp = 0xb3;

  return buildClassWithMethods({
    name,
    superClass: "java/lang/Object",
    fields: [
      { name: "inside", descriptor: "I", access: 0x0009 },
      { name: "overlaps", descriptor: "I", access: 0x0009 },
      { name: "done", descriptor: "I", access: 0x0009 },
    ],
    methods: [
      {
        name: "<init>",
        access: 0x0001,
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 1,
        code: ({ methodRefTo }) => [
          0x2a,
          0xb7, ...u2(methodRefTo("java/lang/Object", "<init>", "()V")),
          0xb1,
        ],
      },
      {
        name: "work",
        access, // public synchronized / public static synchronized
        descriptor: "()V",
        maxStack: 4,
        maxLocals: 1,
        code: (ctx) => {
          const get = (field: string) => [getOp, ...u2(fieldRef(ctx, field))] as number[];
          const put = (field: string) => [putOp, ...u2(fieldRef(ctx, field))] as number[];
          const addOne = (field: string): number[] => [
            ...get(field), 0x04, 0x60, ...put(field),
          ];
          const body: number[] = [];
          // inside = inside + 1
          body.push(...addOne("inside"));
          // if (inside != 1) overlaps = 1
          const overlapAssign = [...get("overlaps"), 0x04, 0x60, ...put("overlaps")];
          body.push(...get("inside"), 0x04);
          body.push(0x9f, ((overlapAssign.length + 3) >>> 8) & 0xff, (overlapAssign.length + 3) & 0xff); // if_icmpeq skip
          body.push(...overlapAssign);
          // Thread.sleep(10L)
          body.push(0x10, 0x0a, 0x85);
          body.push(0xb8, ...u2(ctx.methodRefTo("java/lang/Thread", "sleep", "(J)V")));
          // inside = inside - 1
          body.push(...get("inside"), 0x04, 0x64, ...put("inside"));
          // done = done + 1
          body.push(...addOne("done"));
          body.push(0xb1);
          return body;
        },
      },
    ],
  });
}

function setup(staticMethod: boolean) {
  const runtime = new Runtime([]);
  defineObject(runtime);
  defineThread(runtime);
  const targetName = "SyncTarget";
  runtime.defineClass(ClassFile.parse(buildTarget(targetName, staticMethod ? 0x0029 : 0x0021).bytes));

  const worker = buildClassWithMethods({
    name: "Worker",
    superClass: "java/lang/Thread",
    fields: [{ name: "target", descriptor: `L${targetName};` }],
    methods: [
      {
        name: "<init>",
        access: 0x0001,
        descriptor: `(L${targetName};)V`,
        maxStack: 2,
        maxLocals: 2,
        code: ({ methodRefTo, fieldRef }) => [
          0x2a,
          0xb7, ...u2(methodRefTo("java/lang/Thread", "<init>", "()V")),
          0x2a,
          0x1b,
          0xb5, ...u2(fieldRef("target", `L${targetName};`)),
          0xb1,
        ],
      },
      {
        name: "run",
        access: 0x0001,
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 1,
        code: ({ fieldRef, methodRefTo }) => [
          0x2a,
          0xb4, ...u2(fieldRef("target", `L${targetName};`)),
          0xb6, ...u2(methodRefTo(targetName, "work", "()V")),
          0xb1,
        ],
      },
    ],
  });
  runtime.defineClass(ClassFile.parse(worker.bytes));

  const main = buildClassWithMethods({
    name: "Main",
    superClass: "java/lang/Object",
    methods: [
      {
        name: "startWorkers",
        access: 0x0009,
        descriptor: "()V",
        maxStack: 4,
        maxLocals: 2,
        code: ({ classIndex, methodRefTo }) => [
          0xbb, ...u2(classIndex(targetName)),
          0x59,
          0xb7, ...u2(methodRefTo(targetName, "<init>", "()V")),
          0x4c,
          0xbb, ...u2(classIndex("Worker")),
          0x59,
          0x2b,
          0xb7, ...u2(methodRefTo("Worker", "<init>", `(L${targetName};)V`)),
          0xb6, ...u2(methodRefTo("java/lang/Thread", "start", "()V")),
          0xbb, ...u2(classIndex("Worker")),
          0x59,
          0x2b,
          0xb7, ...u2(methodRefTo("Worker", "<init>", `(L${targetName};)V`)),
          0xb6, ...u2(methodRefTo("java/lang/Thread", "start", "()V")),
          0xb1,
        ],
      },
    ],
  });
  runtime.defineClass(ClassFile.parse(main.bytes));
  const interpreter = new Interpreter(runtime);
  interpreter.invokeStatic("Main", "startWorkers", "()V");
  return { runtime, interpreter, targetName };
}

describe("synchronized 方法的监视器语义", () => {
  for (const [label, staticMethod] of [["实例方法", false], ["静态方法", true]] as const) {
    it(`${label}互斥执行：两个线程不会同时进入临界区`, async () => {
      const { runtime, interpreter, targetName } = setup(staticMethod);
      const doneKey = runtime.staticKey(targetName, "done", "I");
      const overlapKey = runtime.staticKey(targetName, "overlaps", "I");
      const insideKey = runtime.staticKey(targetName, "inside", "I");

      const deadline = Date.now() + 300;
      while (Date.now() < deadline && runtime.getStatic(doneKey) < 2) {
        interpreter.runSlice(2000);
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      expect(runtime.getStatic(doneKey)).toBe(2);
      expect(runtime.getStatic(overlapKey)).toBe(0);
      expect(runtime.getStatic(insideKey)).toBe(0);
    });
  }

  it("工作线程因未捕获异常终止时释放它持有的监视器", () => {
    const runtime = new Runtime([]);
    defineObject(runtime);
    defineThread(runtime);

    const targetName = "FragileTarget";
    const target = buildClassWithMethods({
      name: targetName,
      superClass: "java/lang/Object",
      fields: [{ name: "okRuns", descriptor: "I", access: 0x0009 }],
      methods: [
        {
          name: "<init>",
          access: 0x0001,
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ methodRefTo }) => [
            0x2a,
            0xb7, ...u2(methodRefTo("java/lang/Object", "<init>", "()V")),
            0xb1,
          ],
        },
        {
          name: "crash",
          access: 0x0021, // public synchronized
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: () => [0x01, 0xbf], // aconst_null; athrow -> 未捕获 NPE
        },
        {
          name: "ok",
          access: 0x0021, // 同一把实例锁
          descriptor: "()V",
          maxStack: 2,
          maxLocals: 1,
          code: ({ fieldRef }) => [
            0xb2, ...u2(fieldRef("okRuns", "I")),
            0x04,
            0x60,
            0xb3, ...u2(fieldRef("okRuns", "I")),
            0xb1,
          ],
        },
      ],
    });
    runtime.defineClass(ClassFile.parse(target.bytes));

    const worker = (name: string, targetMethod: string) =>
      buildClassWithMethods({
        name,
        superClass: "java/lang/Thread",
        fields: [{ name: "target", descriptor: `L${targetName};` }],
        methods: [
          {
            name: "<init>",
            access: 0x0001,
            descriptor: `(L${targetName};)V`,
            maxStack: 2,
            maxLocals: 2,
            code: ({ methodRefTo, fieldRef }) => [
              0x2a,
              0xb7, ...u2(methodRefTo("java/lang/Thread", "<init>", "()V")),
              0x2a,
              0x1b,
              0xb5, ...u2(fieldRef("target", `L${targetName};`)),
              0xb1,
            ],
          },
          {
            name: "run",
            access: 0x0001,
            descriptor: "()V",
            maxStack: 1,
            maxLocals: 1,
            code: ({ fieldRef, methodRefTo }) => [
              0x2a,
              0xb4, ...u2(fieldRef("target", `L${targetName};`)),
              0xb6, ...u2(methodRefTo(targetName, targetMethod, "()V")),
              0xb1,
            ],
          },
        ],
      });
    runtime.defineClass(ClassFile.parse(worker("CrashWorker", "crash").bytes));
    runtime.defineClass(ClassFile.parse(worker("OkWorker", "ok").bytes));

    const main = buildClassWithMethods({
      name: "Main",
      superClass: "java/lang/Object",
      methods: [
        {
          name: "startWorkers",
          access: 0x0009,
          descriptor: "()V",
          maxStack: 4,
          maxLocals: 2,
          code: ({ classIndex, methodRefTo }) => [
            0xbb, ...u2(classIndex(targetName)),
            0x59,
            0xb7, ...u2(methodRefTo(targetName, "<init>", "()V")),
            0x4c,
            0xbb, ...u2(classIndex("CrashWorker")),
            0x59,
            0x2b,
            0xb7, ...u2(methodRefTo("CrashWorker", "<init>", `(L${targetName};)V`)),
            0xb6, ...u2(methodRefTo("java/lang/Thread", "start", "()V")),
            0xbb, ...u2(classIndex("OkWorker")),
            0x59,
            0x2b,
            0xb7, ...u2(methodRefTo("OkWorker", "<init>", `(L${targetName};)V`)),
            0xb6, ...u2(methodRefTo("java/lang/Thread", "start", "()V")),
            0xb1,
          ],
        },
      ],
    });
    runtime.defineClass(ClassFile.parse(main.bytes));
    const interpreter = new Interpreter(runtime);
    interpreter.invokeStatic("Main", "startWorkers", "()V");
    // CrashWorker 先进入并因未捕获 NPE 死亡；监视器必须被释放，OkWorker 才能进入。
    interpreter.runSlice(2000);
    interpreter.runSlice(2000);
    expect(runtime.getStatic(runtime.staticKey(targetName, "okRuns", "I"))).toBe(1);
  });
});
