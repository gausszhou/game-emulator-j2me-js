import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { expect, it } from "vitest";
import { buildClassWithMethods } from "./helpers/classfile.ts";

/**
 * 数组的类型关系（`instanceof` / `checkcast`）。
 *
 * JVM 规定：
 * - 任何数组都是 `Object`、`Cloneable`、`java.io.Serializable`；
 * - 引用类型数组协变：`String[] <: Object[]`；
 * - 基本类型数组**不**协变：`int[]` 不是 `Object[]`。
 *
 * 旧实现对数组一律「不等于就 false」，于是 `obj instanceof Object[]`
 * 对字符串数组也返回 false，`(Object[]) someStringArray` 会误抛 ClassCastException。
 * 三款样本里没有直接踩到，但容器类、序列化代码里 `instanceof Object[]` 很常见。
 */

/** 把描述符变成一个合法的类名，便于一类型一个探针类。 */
const probeNameOf = (descriptor: string) => `Probe${descriptor.replace(/[^A-Za-z0-9]/g, "")}`;

/**
 * 定义一个最小的类层级：`java/lang/Object` 与 `java/lang/String extends Object`。
 *
 * 裸 Runtime 里没有任何 `java.*` 类，`isAssignable("java/lang/String",
 * "java/lang/Object")` 因为查不到父类链会返回 false——测试必须自带这层关系，
 * 否则测的是「没有类库」而不是数组协变。
 */
function defineBaseClasses(runtime: Runtime): void {
  const object = buildClassWithMethods({ name: "java/lang/Object", methods: [] });
  // helper 默认把 superClass 设成 java/lang/Object，对 Object 自己就变成自引用；
  // 这里显式清空，否则父类链遍历会绕回自身。
  const objectClass = ClassFile.parse(object.bytes) as unknown as { superName: string };
  objectClass.superName = "";
  runtime.defineClass(objectClass as never);
  const stringClass = buildClassWithMethods({
    name: "java/lang/String",
    superClass: "java/lang/Object",
    methods: [],
  });
  runtime.defineClass(ClassFile.parse(stringClass.bytes));
}

function setup(targets: readonly string[]) {
  const runtime = new Runtime([]);
  defineBaseClasses(runtime);
  for (const target of targets) {
    const built = buildClassWithMethods({
      name: probeNameOf(target),
      methods: [
        {
          name: "test",
          descriptor: "(Ljava/lang/Object;)Z",
          maxStack: 1,
          maxLocals: 1,
          code: ({ classIndex }) => [
            0x2a, // aload_0
            0xc1, 0x00, classIndex(target), // instanceof <target>
            0xac, // ireturn
          ],
        },
      ],
    });
    runtime.defineClass(ClassFile.parse(built.bytes));
  }
  const interpreter = new Interpreter(runtime);
  const isInstance = (target: string, handle: number): boolean =>
    interpreter.invokeStatic(probeNameOf(target), "test", "(Ljava/lang/Object;)Z", [handle]) === 1;
  return { runtime, isInstance };
}

const OBJECT_ARRAY = "[Ljava/lang/Object;";
const STRING_ARRAY = "[Ljava/lang/String;";
const OBJECT = "java/lang/Object";
const CLONEABLE = "java/lang/Cloneable";

it("引用类型数组是 Object[]（协变）", () => {
  const { runtime, isInstance } = setup([OBJECT_ARRAY, STRING_ARRAY]);
  const strings = runtime.allocateArray("Ljava/lang/String;", 2);
  const objects = runtime.allocateArray("Ljava/lang/Object;", 2);
  expect(isInstance(OBJECT_ARRAY, strings)).toBe(true);
  // 反过来不成立
  expect(isInstance(STRING_ARRAY, objects)).toBe(false);
});

it("任何数组都是 Object / Cloneable", () => {
  const { runtime, isInstance } = setup([OBJECT, CLONEABLE]);
  const ints = runtime.allocateArray("I", 2);
  const strings = runtime.allocateArray("Ljava/lang/String;", 2);
  for (const target of [OBJECT, CLONEABLE]) {
    expect(isInstance(target, ints), `int[] instanceof ${target}`).toBe(true);
    expect(isInstance(target, strings), `String[] instanceof ${target}`).toBe(true);
  }
});

it("基本类型数组不是 Object[]", () => {
  const { runtime, isInstance } = setup([OBJECT_ARRAY, "[I"]);
  const ints = runtime.allocateArray("I", 2);
  expect(isInstance(OBJECT_ARRAY, ints)).toBe(false);
  // 同一类型仍然成立
  expect(isInstance("[I", ints)).toBe(true);
});

it("嵌套数组按元素类型协变", () => {
  const { runtime, isInstance } = setup(["[[Ljava/lang/Object;", "[[I"]);
  // String[][] 的元素是 String[]
  const nested = runtime.allocateArray("[Ljava/lang/String;", 2);
  expect(isInstance("[[Ljava/lang/Object;", nested)).toBe(true);
  expect(isInstance("[[I", nested)).toBe(false);
});
