import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { Interpreter } from "@gausszhou/j2me-jvm";
import { createRuntime } from "@gausszhou/j2me-cldc";

/**
 * 异常类的存在性守卫。
 *
 * `throwJava(runtime, "java/io/EOFException", …)` 这类调用只写类名字符串，
 * 编译器查不出拼写错误或「压根没定义这个类」。而 `Runtime.allocateObject`
 * 找不到类时抛的是**宿主错误**——它不会进入 Java 异常表，MIDlet 的
 * `catch (IOException e)` 接不住，故障现场直接跑飞。
 *
 * 更麻烦的是单元测试抓不到：`expect(...).toThrow()` 对两种抛法都成立。
 * 于是出现过 `EOFException` / `ArrayStoreException` /
 * `IllegalMonitorStateException` 三个类被抛了很久却从未定义的情况。
 *
 * 这条守卫扫描源码里的所有异常类名字面量，逐个在真实运行时里确认存在。
 */
const repoRoot = join(import.meta.dirname, "..", "..", "..");

function collectSources(dir: string): string[] {
  const full = join(repoRoot, dir);
  const out: string[] = [];
  for (const entry of readdirSync(full)) {
    const path = join(full, entry);
    if (statSync(path).isDirectory()) out.push(...collectSources(join(dir, entry)));
    else if (entry.endsWith(".ts") && !entry.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

/** 从源码里抽出所有被当作异常类名使用的字符串字面量。 */
function referencedExceptionClasses(files: readonly string[]): Map<string, string> {
  const found = new Map<string, string>();
  // 覆盖带 runtime 参数的 throwJava、以及解释器里的 raiseJava
  const patterns = [
    /throwJava\(\s*\w+\s*,\s*"([^"]+)"/g,
    /raiseJava\(\s*"([^"]+)"/g,
  ];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        const name = match[1]!;
        // 只关心平台异常类；java.* / javax.* 之外的不是这条守卫的范围
        if (!name.startsWith("java/") && !name.startsWith("javax/")) continue;
        if (!found.has(name)) found.set(name, relative(repoRoot, file));
      }
    }
  }
  return found;
}

describe("异常类存在性", () => {
  it("源码里 throwJava / raiseJava 引用的异常类都已定义", () => {
    const files = [...collectSources("packages/cldc/src"), ...collectSources("packages/midp/src")];
    const referenced = referencedExceptionClasses(files);
    expect(referenced.size).toBeGreaterThan(0);

    const runtime = createRuntime();
    const missing: string[] = [];
    for (const [name, file] of referenced) {
      if (!runtime.getClass(name)) missing.push(`${name}（首次出现于 ${file}）`);
    }
    expect(missing).toEqual([]);
  });

  it("Error 分支与 UnsupportedOperationException 已定义且可构造", () => {
    const runtime = createRuntime();
    const expectedParents: Record<string, string> = {
      "java/lang/Error": "java/lang/Throwable",
      "java/lang/LinkageError": "java/lang/Error",
      "java/lang/NoClassDefFoundError": "java/lang/LinkageError",
      "java/lang/IncompatibleClassChangeError": "java/lang/LinkageError",
      "java/lang/NoSuchMethodError": "java/lang/IncompatibleClassChangeError",
      "java/lang/VirtualMachineError": "java/lang/Error",
      "java/lang/OutOfMemoryError": "java/lang/VirtualMachineError",
      "java/lang/StackOverflowError": "java/lang/VirtualMachineError",
      "java/lang/UnsupportedOperationException": "java/lang/RuntimeException",
    };
    for (const [name, parent] of Object.entries(expectedParents)) {
      expect(runtime.getClass(name)?.superName, name).toBe(parent);
    }

    const interpreter = new Interpreter(runtime);
    const exception = runtime.allocateObject("java/lang/UnsupportedOperationException");
    interpreter.invokeVirtual(exception, "<init>", "(Ljava/lang/String;)V", [
      runtime.internString("当前版本暂不支持 M3G (JSR-184) 3D"),
    ]);
    expect(runtime.messageOf(exception)).toBe("当前版本暂不支持 M3G (JSR-184) 3D");
  });

  it("所有 CLDC 异常类都能通过 (String) 构造器携带消息", () => {
    const runtime = createRuntime();
    const interpreter = new Interpreter(runtime);
    const throwables = runtime
      .coreClassNames()
      .filter((name) => runtime.isAssignable(name, "java/lang/Throwable"));
    expect(throwables.length).toBeGreaterThan(20);
    for (const name of throwables) {
      const handle = runtime.allocateObject(name);
      interpreter.invokeVirtual(handle, "<init>", "(Ljava/lang/String;)V", [
        runtime.internString("boom"),
      ]);
      expect(runtime.messageOf(handle), name).toBe("boom");
    }
  });
});
