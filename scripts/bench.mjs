#!/usr/bin/env node
/**
 * 解释器基准（M2 验收）：算术循环、方法调用、数组、字符串拼接、异常路径。
 *
 * 用测试里的 class 构造器现场生成字节码，不依赖 JDK。
 * 单次 invokeStatic 有 1,000,000 步上限，因此按块调用。
 *
 * 运行：pnpm bench
 */
import { performance } from "node:perf_hooks";
import { ClassFile, Interpreter, createRuntime } from "../packages/j2me/src/index.ts";
import { buildClassWithMethods } from "../packages/jvm/test/helpers/classfile.ts";

/**
 * JVM 内核本身不认识任何 `java.*` 类（ADR-0012），所以这里必须用装好 CLDC 的
 * 运行时；`new Runtime()` 得到的是空类库，连 `java/lang/Object` 都没有。
 */
function load(built) {
  const runtime = createRuntime();
  runtime.defineClass(ClassFile.parse(built.bytes));
  return { runtime, vm: new Interpreter(runtime) };
}

const CHUNK = 20_000;

function measure(label, iterations, invoke) {
  const run = (n) => {
    let last;
    for (let done = 0; done < n; done += CHUNK) {
      last = invoke(Math.min(CHUNK, n - done));
    }
    return last;
  };
  run(Math.max(CHUNK, Math.floor(iterations / 10))); // 预热
  const start = performance.now();
  run(iterations);
  const elapsed = performance.now() - start;
  const perSecond = iterations / (elapsed / 1000);
  console.log(
    `${label.padEnd(26)} ${String(iterations).padStart(9)} 次  ` +
      `${elapsed.toFixed(1).padStart(8)} ms  ` +
      `${Math.round(perSecond).toLocaleString("en-US").padStart(12)} 次/秒`,
  );
}

// 1) 整数循环求和
const loop = load(
  buildClassWithMethods({
    name: "Loop",
    methods: [
      {
        name: "sum",
        descriptor: "(I)I",
        maxStack: 2,
        maxLocals: 3,
        code: () => [
          0x03, 0x36, 0x01,
          0x03, 0x36, 0x02,
          0x1c, 0x1a, 0xa2, 0x00, 0x0e,
          0x1b, 0x1c, 0x60, 0x36, 0x01,
          0x84, 0x02, 0x01,
          0xa7, 0xff, 0xf3,
          0x1b, 0xac,
        ],
      },
    ],
  }),
);

// 2) 对象字段自增（虚方法调用）
const counter = load(
  buildClassWithMethods({
    name: "Counter",
    fields: [{ name: "value", descriptor: "I", access: 0x0002 }],
    methods: [
      {
        name: "<init>",
        descriptor: "()V",
        access: 0x0001,
        maxStack: 1,
        maxLocals: 1,
        code: ({ methodRefTo }) => [0x2a, 0xb7, 0x00, methodRefTo("java/lang/Object", "<init>", "()V"), 0xb1],
      },
      {
        name: "inc",
        descriptor: "()V",
        access: 0x0001,
        maxStack: 3,
        maxLocals: 1,
        code: ({ fieldRef }) => [
          0x2a, 0x59,
          0xb4, 0x00, fieldRef("value", "I"),
          0x04, 0x60,
          0xb5, 0x00, fieldRef("value", "I"),
          0xb1,
        ],
      },
      {
        name: "run",
        descriptor: "(I)I",
        access: 0x0001,
        maxStack: 2,
        maxLocals: 3,
        code: ({ fieldRef, methodRefTo }) => [
          0x2a, 0x03, 0xb5, 0x00, fieldRef("value", "I"),
          0x03, 0x36, 0x02,
          0x1c, 0x1b, 0xa2, 0x00, 0x0d,
          0x2a, 0xb6, 0x00, methodRefTo("Counter", "inc", "()V"),
          0x84, 0x02, 0x01,
          0xa7, 0xff, 0xf4,
          0x2a, 0xb4, 0x00, fieldRef("value", "I"), 0xac,
        ],
      },
    ],
  }),
);
const counterInstance = counter.vm.newInstance("Counter", "()V");

// 3) 数组写入 + 求和
const arrays = load(
  buildClassWithMethods({
    name: "ArrayBench",
    methods: [
      {
        name: "run",
        descriptor: "(I)I",
        maxStack: 3,
        maxLocals: 4,
        code: () => [
          0x1a, 0xbc, 0x0a, 0x4c,
          0x03, 0x36, 0x02,
          0x1c, 0x1a, 0xa2, 0x00, 0x0d,
          0x2b, 0x1c, 0x1c, 0x4f,
          0x84, 0x02, 0x01,
          0xa7, 0xff, 0xf4,
          0x03, 0x36, 0x02,
          0x03, 0x36, 0x03,
          0x1c, 0x1a, 0xa2, 0x00, 0x10,
          0x2b, 0x1c, 0x2e, 0x1d, 0x60, 0x36, 0x03,
          0x84, 0x02, 0x01,
          0xa7, 0xff, 0xf1,
          0x1d, 0xac,
        ],
      },
    ],
  }),
);

// 4) 字符串拼接（StringBuffer.append）
const strings = load(
  buildClassWithMethods({
    name: "StringBench",
    methods: [
      {
        name: "run",
        descriptor: "(I)I",
        maxStack: 2,
        maxLocals: 3,
        code: ({ classIndex, methodRefTo }) => [
          0xbb, 0x00, classIndex("java/lang/StringBuffer"),
          0x59,
          0xb7, 0x00, methodRefTo("java/lang/StringBuffer", "<init>", "()V"),
          0x4c,
          0x03, 0x36, 0x02,
          0x1c, 0x1a, 0xa2, 0x00, 0x0f,
          0x2b, 0x1c,
          0xb6, 0x00, methodRefTo("java/lang/StringBuffer", "append", "(I)Ljava/lang/StringBuffer;"),
          0x57,
          0x84, 0x02, 0x01,
          0xa7, 0xff, 0xf2,
          0x2b,
          0xb6, 0x00, methodRefTo("java/lang/StringBuffer", "toString", "()Ljava/lang/String;"),
          0xb6, 0x00, methodRefTo("java/lang/String", "length", "()I"),
          0xac,
        ],
      },
    ],
  }),
);

// 5) 异常路径（每轮 new + athrow + catch）
const exceptions = load(
  buildClassWithMethods({
    name: "ExceptionBench",
    methods: [
      {
        name: "run",
        descriptor: "(I)I",
        maxStack: 2,
        maxLocals: 4,
        exceptions: [
          {
            startPc: 11,
            endPc: 19,
            handlerPc: 19,
            catchType: "java/lang/RuntimeException",
          },
        ],
        code: ({ classIndex, methodRefTo }) => [
          0x03, 0x36, 0x01,
          0x03, 0x36, 0x02,
          0x1b, 0x1a, 0xa2, 0x00, 0x12,
          0xbb, 0x00, classIndex("java/lang/RuntimeException"),
          0x59,
          0xb7, 0x00, methodRefTo("java/lang/RuntimeException", "<init>", "()V"),
          0xbf,
          0x4e,
          0x84, 0x01, 0x01,
          0xa7, 0xff, 0xef,
          0x1b, 0xac,
        ],
      },
    ],
  }),
);

// 先确认基准代码本身语义正确
const check = (label, actual, expected) => {
  if (actual !== expected) throw new Error(`${label} 基准结果错误：${actual} != ${expected}`);
};
check("整数循环", loop.vm.invokeStatic("Loop", "sum", "(I)I", [10]), 45);
check("对象字段自增", counter.vm.invokeVirtual(counterInstance, "run", "(I)I", [10]), 10);
check("数组写 + 求和", arrays.vm.invokeStatic("ArrayBench", "run", "(I)I", [10]), 45);
check("StringBuffer 拼接", strings.vm.invokeStatic("StringBench", "run", "(I)I", [10]), 10);
check("异常抛出/捕获", exceptions.vm.invokeStatic("ExceptionBench", "run", "(I)I", [10]), 10);

console.log(`J2ME 解释器基准（Node ${process.version}）\n`);
measure("整数循环（9 指令/轮）", 2_000_000, (n) => loop.vm.invokeStatic("Loop", "sum", "(I)I", [n]));
measure("对象字段自增（虚调用）", 500_000, (n) =>
  counter.vm.invokeVirtual(counterInstance, "run", "(I)I", [n]),
);
measure("数组写 + 求和", 500_000, (n) => arrays.vm.invokeStatic("ArrayBench", "run", "(I)I", [n]));
measure("StringBuffer 拼接", 20_000, (n) => strings.vm.invokeStatic("StringBench", "run", "(I)I", [n]));
measure("异常抛出/捕获", 100_000, (n) => exceptions.vm.invokeStatic("ExceptionBench", "run", "(I)I", [n]));
