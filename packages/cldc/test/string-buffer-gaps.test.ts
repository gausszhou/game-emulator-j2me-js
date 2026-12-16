import { Interpreter, type Runtime } from "@gausszhou/j2me-jvm";
import { describe, expect, it } from "vitest";
import { createRuntime } from "../src/index.ts";

/**
 * `String.getChars` / `StringBuffer.getChars` 的下标与目标容量检查，以及
 * `StringBuffer.insert(int, String)` 的 null 语义。
 *
 * 这两类原生方法以前靠 JS `slice`/数组越界赋值「碰巧工作」：
 * 源区间非法时静默不拷贝，目标数组不够大时被 JS 自动撑长，传 null 则直接
 * 抛宿主 Error（MIDlet 无法 catch）。这类问题不会在正常流程暴露，只能由
 * 规范用例固定住。
 */
function harness() {
  const runtime: Runtime = createRuntime();
  const interpreter = new Interpreter(runtime);
  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeVirtual(handle, name, descriptor, args);
  const errorClass = (run: () => unknown): string => {
    try {
      run();
      return "";
    } catch (error) {
      const handle = (error as { handle?: number }).handle;
      return handle === undefined ? String(error) : runtime.classNameOf(handle);
    }
  };
  return { runtime, interpreter, call, errorClass };
}

function charsOf(runtime: Runtime, handle: number): number[] {
  return runtime.arrayAt(handle).values.slice();
}

describe("CLDC String.getChars / StringBuffer.getChars", () => {
  it("按指定区间拷入目标数组的 dstBegin，保留其他槽位", () => {
    const h = harness();
    const text = h.runtime.allocateString("a中bc");
    const dest = h.runtime.allocateArray("C", 5);
    h.runtime.arrayAt(dest).values.splice(0, 5, 0x78, 0, 0, 0, 0x79);
    h.call(text, "getChars", "(II[CI)V", [1, 3, dest, 1]);
    expect(charsOf(h.runtime, dest)).toEqual([0x78, "中".charCodeAt(0), 0x62, 0, 0x79]);

    const buffer = h.runtime.allocateObject("java/lang/StringBuffer");
    h.call(buffer, "<init>", "()V");
    h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [
      h.runtime.allocateString("xyz"),
    ]);
    h.call(buffer, "getChars", "(II[CI)V", [0, 2, dest, 3]);
    expect(charsOf(h.runtime, dest)).toEqual([0x78, "中".charCodeAt(0), 0x62, 0x78, 0x79]);
  });

  it("源区间非法时抛 StringIndexOutOfBoundsException 且不修改目标", () => {
    const h = harness();
    const text = h.runtime.allocateString("abc");
    const dest = h.runtime.allocateArray("C", 5);
    h.runtime.arrayAt(dest).values.splice(0, 5, 1, 2, 3, 4, 5);
    for (const [begin, end] of [[-1, 2], [0, 4], [2, 1]] as const) {
      expect(
        h.errorClass(() => h.call(text, "getChars", "(II[CI)V", [begin, end, dest, 0])),
        `getChars(${begin},${end})`,
      ).toBe("java/lang/StringIndexOutOfBoundsException");
    }
    expect(charsOf(h.runtime, dest)).toEqual([1, 2, 3, 4, 5]);

    const buffer = h.runtime.allocateObject("java/lang/StringBuffer");
    h.call(buffer, "<init>", "()V");
    expect(
      h.errorClass(() => h.call(buffer, "getChars", "(II[CI)V", [0, 1, dest, 0])),
    ).toBe("java/lang/StringIndexOutOfBoundsException");
  });

  it("目标容量不足、dstBegin 为负或目标为 null 时抛 Java 异常", () => {
    const h = harness();
    const text = h.runtime.allocateString("abc");
    const dest = h.runtime.allocateArray("C", 2);
    expect(h.errorClass(() => h.call(text, "getChars", "(II[CI)V", [0, 3, dest, 0]))).toBe(
      "java/lang/StringIndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(text, "getChars", "(II[CI)V", [0, 1, dest, -1]))).toBe(
      "java/lang/StringIndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(text, "getChars", "(II[CI)V", [0, 1, dest, 2]))).toBe(
      "java/lang/StringIndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(text, "getChars", "(II[CI)V", [0, 1, 0, 0]))).toBe(
      "java/lang/NullPointerException",
    );
  });
});

describe("CLDC StringBuffer.insert 的 null 语义", () => {
  it("insert(int, (String) null) 插入字面量 null", () => {
    const h = harness();
    const buffer = h.runtime.allocateObject("java/lang/StringBuffer");
    h.call(buffer, "<init>", "()V");
    h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [
      h.runtime.allocateString("ab"),
    ]);
    h.call(buffer, "insert", "(ILjava/lang/String;)Ljava/lang/StringBuffer;", [1, 0]);
    const result = h.runtime.stringAt(
      h.call(buffer, "toString", "()Ljava/lang/String;")!,
    );
    expect(result).toBe("anullb");
  });

  it("insert(int, Object) null 同样插入 null，且越界插入不改变原串", () => {
    const h = harness();
    const buffer = h.runtime.allocateObject("java/lang/StringBuffer");
    h.call(buffer, "<init>", "()V");
    h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [
      h.runtime.allocateString("[]"),
    ]);
    h.call(buffer, "insert", "(ILjava/lang/Object;)Ljava/lang/StringBuffer;", [1, 0]);
    expect(h.runtime.stringAt(h.call(buffer, "toString", "()Ljava/lang/String;")!)).toBe("[null]");
    expect(
      h.errorClass(() => h.call(buffer, "insert", "(ILjava/lang/String;)Ljava/lang/StringBuffer;", [9, 0])),
    ).toBe("java/lang/StringIndexOutOfBoundsException");
    expect(h.runtime.stringAt(h.call(buffer, "toString", "()Ljava/lang/String;")!)).toBe("[null]");
  });
});
