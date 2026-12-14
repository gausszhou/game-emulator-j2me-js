import { JavaException, type Runtime } from "@gausszhou/j2me-jvm";

/**
 * 原生层抛 Java 异常的统一入口。
 *
 * 为什么不直接 `throw new Error(...)`：JS 的 `Error` **不会进入 Java 异常表**，
 * MIDlet 自己的 `try/catch` 接不住，整个模拟器会被一个本可恢复的错误带崩
 * （彩虹城堡2「一加载就退出」就是这么来的）。
 *
 * 凡是规范要求抛异常的路径（越界、非法数字、空栈），都必须走这里。
 */
export function throwJava(runtime: Runtime, className: string, message: string): never {
  const handle = runtime.allocateObject(className);
  runtime.setField(handle, "__message", runtime.internString(message));
  throw new JavaException(handle);
}
