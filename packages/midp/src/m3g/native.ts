import { JavaException, type Runtime } from "@gausszhou/j2me-cldc";
import { M3G_PACKAGE } from "./spec.ts";

/** 一个 M3G 原生方法实现；args 与 Runtime.invokeNative 一致（实例方法首项为 this）。 */
export type M3gHandler = (runtime: Runtime, args: readonly number[]) => number | undefined;
export type HandlerMap = Map<string, M3gHandler>;

export function setHandler(
  map: HandlerMap,
  className: string,
  method: string,
  descriptor: string,
  handler: M3gHandler,
): void {
  map.set(`${M3G_PACKAGE}/${className}.${method}${descriptor}`, handler);
}

/** 所有 M3G 对象的最大纹理单元数（实现选择 2，满足 JSR-184 最小要求）。 */
export const MAX_TEXTURE_UNITS = 2;

export function throwJava(runtime: Runtime, className: string, message: string): never {
  const handle = runtime.allocateObject(className);
  runtime.setField(handle, "__message", runtime.internString(message));
  throw new JavaException(handle);
}

export function hostOf<T>(runtime: Runtime, handle: number, what: string): T {
  if (!handle) throwJava(runtime, "java/lang/NullPointerException", `${what} 不能为空`);
  return runtime.hostAt<T>(handle);
}

export function floatArrayValues(
  runtime: Runtime,
  handle: number,
  minLength: number,
  what: string,
): number[] {
  if (!handle) throwJava(runtime, "java/lang/NullPointerException", `${what} 数组为空`);
  const values = runtime.arrayAt(handle).values;
  if (values.length < minLength) {
    throwJava(runtime, "java/lang/IllegalArgumentException", `${what} 数组长度不足：${values.length} < ${minLength}`);
  }
  return values;
}

export function intArrayValues(runtime: Runtime, handle: number, minLength: number, what: string): number[] {
  if (!handle) throwJava(runtime, "java/lang/NullPointerException", `${what} 数组为空`);
  const values = runtime.arrayAt(handle).values;
  if (values.length < minLength) {
    throwJava(runtime, "java/lang/IllegalArgumentException", `${what} 数组长度不足：${values.length} < ${minLength}`);
  }
  return values;
}

export function byteArrayValues(runtime: Runtime, handle: number, minLength: number, what: string): number[] {
  if (!handle) throwJava(runtime, "java/lang/NullPointerException", `${what} 数组为空`);
  const values = runtime.arrayAt(handle).values;
  if (values.length < minLength) {
    throwJava(runtime, "java/lang/IllegalArgumentException", `${what} 数组长度不足：${values.length} < ${minLength}`);
  }
  return values;
}

export function shortArrayValues(runtime: Runtime, handle: number, minLength: number, what: string): number[] {
  if (!handle) throwJava(runtime, "java/lang/NullPointerException", `${what} 数组为空`);
  const values = runtime.arrayAt(handle).values;
  if (values.length < minLength) {
    throwJava(runtime, "java/lang/IllegalArgumentException", `${what} 数组长度不足：${values.length} < ${minLength}`);
  }
  return values;
}

/** 向 Java 数组写入 float（按 IEEE 单精度取整）。 */
export function writeFloats(target: number[], offset: number, source: ArrayLike<number>): void {
  for (let i = 0; i < source.length; i += 1) {
    target[offset + i] = Math.fround(source[i] ?? 0);
  }
}

export function bytesFromJava(values: readonly number[], offset = 0, length = values.length - offset): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) out[i] = (values[offset + i] ?? 0) & 0xff;
  return out;
}

export function signedByte(value: number): number {
  return (value << 24) >> 24;
}

export function signedShort(value: number): number {
  return (value << 16) >> 16;
}
