import { expect, it } from "vitest";
import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { buildClassWithMethods } from "./helpers/classfile.ts";

/**
 * 多维数组与「元素本身是数组」的 anewarray。
 *
 * 旧实现把 multianewarray 每一层的元素类型都写成 `L<完整描述符>;`，
 * 于是 `new byte[7][16]` 的每一行被记成 `L[[B;` 而不是 `[B`。
 * 这种数组交给 `System.arraycopy(row, 0, target, ...)` 时会误判
 * 「元素类型不兼容」并抛 ArrayStoreException；狂野飙车 3 的存档读取
 * 正好在 catch 里把这个异常当成加载失败，表现为卡在进度条。
 */
function setup(methods: Parameters<typeof buildClassWithMethods>[0]["methods"]): Interpreter {
  const runtime = new Runtime([]);
  runtime.defineClass(
    ClassFile.parse(buildClassWithMethods({ name: "java/lang/Object", methods: [] }).bytes),
  );
  runtime.defineClass(ClassFile.parse(buildClassWithMethods({ name: "Arrays", methods }).bytes));
  return new Interpreter(runtime);
}

it("multianewarray 每一层使用去掉一维后的元素类型", () => {
  const vm = setup([
    {
      name: "bytes",
      descriptor: "()[[B",
      maxStack: 2,
      maxLocals: 1,
      code: ({ classIndex }) => [
        0x05, // iconst_2
        0x06, // iconst_3
        0xc5,
        0x00,
        classIndex("[[B"),
        0x02, // dimensions
        0xb0, // areturn
      ],
    },
  ]);
  const runtime = vm.runtime;
  const outer = vm.invokeStatic("Arrays", "bytes", "()[[B")!;
  expect(runtime.arrayElementTypeOf(outer)).toBe("[B");
  expect(runtime.arrayAt(outer).values).toHaveLength(2);
  const row = runtime.arrayAt(outer).values[0]!;
  expect(runtime.arrayElementTypeOf(row)).toBe("B");
  expect(runtime.arrayAt(row).values).toHaveLength(3);
});

it("anewarray 的元素类名已经是数组描述符时不再加 L...;", () => {
  const vm = setup([
    {
      name: "ints",
      descriptor: "()[[I",
      maxStack: 1,
      maxLocals: 1,
      code: ({ classIndex }) => [
        0x05, // iconst_2
        0xbd,
        0x00,
        classIndex("[I"),
        0xb0, // areturn
      ],
    },
  ]);
  const result = vm.invokeStatic("Arrays", "ints", "()[[I")!;
  expect(vm.runtime.arrayElementTypeOf(result)).toBe("[I");
});
