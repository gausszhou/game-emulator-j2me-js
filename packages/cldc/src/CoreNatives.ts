import type { Runtime } from "@gausszhou/j2me-jvm";
import { throwJava } from "./errors.ts";
import { javaDoubleString, javaFloatString } from "./format.ts";

/**
 * 核心类库的原生实现。
 *
 * 约定：参数按 JVM 顺序传给函数（实例方法第 0 个参数是 receiver），
 * 返回值是 int/引用句柄；`void` 返回 `undefined`。原生函数是叶子函数，
 * 不回调 Java（ADR-0003）。
 */
export function registerCoreNatives(runtime: Runtime): void {
  /** `Runtime.getRuntime()` 的规范单例，按 Runtime 隔离。 */
  const runtimeInstances = new WeakMap<Runtime, number>();
  runtime.registerNative("java/lang/Object", "<init>", "()V", () => undefined);
  runtime.registerNative(
    "java/lang/Object",
    "getClass",
    "()Ljava/lang/Class;",
    (runtime_, args) => runtime_.allocateNative("java/lang/Class", runtime_.classNameOf(args[0])),
  );
  // Runtime.exit(int)：与 System.exit 一样，没有可退出进程，按规范静默返回
  runtime.registerNative("java/lang/Runtime", "exit", "(I)V", () => undefined);

  runtime.registerNative("java/lang/Class", "getName", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(runtime_.hostAt<string>(args[0]).replace(/\//g, ".")),
  );
  runtime.registerNative("java/lang/Class", "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(runtime_.hostAt<string>(args[0]).replace(/\//g, ".")),
  );

  // ---- Class 的反射方法 ----------------------------------------------------
  const classNameOf = (runtime_: Runtime, handle: number): string => runtime_.hostAt<string>(handle);

  /**
   * `Class.forName`：接受点号名（`java.lang.String`）与数组描述符两种写法。
   *
   * 类没定义时抛 `ClassNotFoundException`——这是规范行为，也是很多资源加载
   * 逻辑的判据（`try { Class.forName(x) } catch (ClassNotFoundException e) {}`）。
   */
  runtime.registerNative(
    "java/lang/Class",
    "forName",
    "(Ljava/lang/String;)Ljava/lang/Class;",
    (runtime_, args) => {
      const requested = runtime_.stringAt(args[0]);
      const internal = requested.startsWith("[") ? requested : requested.replace(/\./g, "/");
      const arrayClass = internal.startsWith("[");
      if (!arrayClass && !runtime_.getClass(internal)) {
        throwJava(runtime_, "java/lang/ClassNotFoundException", `找不到类：${requested}`);
      }
      return runtime_.allocateNative("java/lang/Class", internal);
    },
  );

  runtime.registerNative("java/lang/Class", "isArray", "()Z", (runtime_, args) =>
    classNameOf(runtime_, args[0]).startsWith("[") ? 1 : 0,
  );
  runtime.registerNative("java/lang/Class", "isInterface", "()Z", (runtime_, args) => {
    const classFile = runtime_.getClass(classNameOf(runtime_, args[0]));
    return classFile && (classFile.accessFlags & 0x0200) !== 0 ? 1 : 0;
  });
  runtime.registerNative("java/lang/Class", "isInstance", "(Ljava/lang/Object;)Z", (runtime_, args) => {
    if (args[1] === 0) return 0;
    return runtime_.isAssignable(runtime_.classNameOf(args[1]), classNameOf(runtime_, args[0])) ? 1 : 0;
  });
  runtime.registerNative(
    "java/lang/Class",
    "isAssignableFrom",
    "(Ljava/lang/Class;)Z",
    (runtime_, args) => {
      if (args[1] === 0) return 0;
      // A.isAssignableFrom(B) ⇔ B 可以赋给 A
      return runtime_.isAssignable(classNameOf(runtime_, args[1]), classNameOf(runtime_, args[0]))
        ? 1
        : 0;
    },
  );
  runtime.registerNative("java/lang/Class", "newInstance", "()Ljava/lang/Object;", (runtime_, args) => {
    const name = classNameOf(runtime_, args[0]);
    if (name.startsWith("[")) {
      throwJava(runtime_, "java/lang/InstantiationException", "数组类不能 newInstance");
    }
    const classFile = runtime_.getClass(name);
    if (!classFile) throwJava(runtime_, "java/lang/InstantiationException", `找不到类：${name}`);
    const instance = runtime_.allocateObject(name);
    const initializer = classFile.methods.find(
      (method) => method.name === "<init>" && method.descriptor === "()V",
    );
    if (!initializer) {
      throwJava(runtime_, "java/lang/InstantiationException", `${name} 没有无参构造器`);
    }
    runtime_.callVirtual(instance, "<init>", "()V");
    return instance;
  });
  runtime.registerNative(
    "java/lang/Class",
    "getResourceAsStream",
    "(Ljava/lang/String;)Ljava/io/InputStream;",
    (runtime_, args) => {
      const className = runtime_.hostAt<string>(args[0]);
      const requested = runtime_.stringAt(args[1]);
      const prefix = className.replace(/\./g, "/").split("/").slice(0, -1).join("/");
      const resolved = requested.startsWith("/")
        ? requested.slice(1)
        : prefix === ""
          ? requested
          : `${prefix}/${requested}`;
      const bytes = runtime_.readResource(resolved);
      if (bytes === undefined) return 0;
      const handle = runtime_.allocateObject("java/io/ByteArrayInputStream");
      const array = runtime_.allocateArray("B", bytes.length);
      const values = runtime_.arrayAt(array).values;
      for (let i = 0; i < bytes.length; i += 1) values[i] = bytes[i] ?? 0;
      runtime_.setField(handle, "__bytes", array);
      runtime_.setField(handle, "__offset", 0);
      runtime_.setField(handle, "__count", bytes.length);
      runtime_.setField(handle, "__position", 0);
      return handle;
    },
  );
  runtime.registerNative("java/util/Timer", "<init>", "()V", () => undefined);
  // 注意参数槽位：实例方法的 args[0] 是接收者（Timer 对象），long 占两个槽。
  // 之前的实现把「delay 的高 32 位」当成 task、周期直接传 0，
  // 结果是周期任务永远不重复、单次任务的触发对象也错了。
  const longFrom = (args: readonly number[], index: number): number =>
    (args[index] ?? 0) * 4294967296 + ((args[index + 1] ?? 0) >>> 0);
  runtime.registerNative("java/util/Timer", "schedule", "(Ljava/util/TimerTask;J)V", (runtime_, args) => {
    runtime_.scheduleTimer(args[0], args[1], longFrom(args, 2), 0);
    return undefined;
  });
  runtime.registerNative("java/util/Timer", "schedule", "(Ljava/util/TimerTask;JJ)V", (runtime_, args) => {
    runtime_.scheduleTimer(args[0], args[1], longFrom(args, 2), longFrom(args, 4));
    return undefined;
  });
  runtime.registerNative("java/util/Timer", "cancel", "()V", (runtime_, args) => {
    runtime_.cancelTimer(args[0]);
    return undefined;
  });
  runtime.registerNative("java/lang/Object", "hashCode", "()I", (_runtime, args) => args[0] | 0);
  runtime.registerNative(
    "java/lang/Object",
    "equals",
    "(Ljava/lang/Object;)Z",
    (_runtime, args) => (args[0] === args[1] ? 1 : 0),
  );
  // wait/notify 在单线程协作模型下不阻塞；保留可调用语义，避免缺原生方法崩溃。
  for (const [name, descriptor] of [
    ["notify", "()V"],
    ["notifyAll", "()V"],
    ["wait", "()V"],
    ["wait", "(J)V"],
    ["wait", "(JI)V"],
  ] as const) {
    runtime.registerNative("java/lang/Object", name, descriptor, () => undefined);
  }

  runtime.registerNative(
    "java/lang/System",
    "arraycopy",
    "(Ljava/lang/Object;ILjava/lang/Object;II)V",
    (runtime_, args) => {
      const [source, sourcePosition, destination, destinationPosition, length] = args;
      // 规范要求：null 数组抛 NullPointerException，越界抛 ArrayIndexOutOfBoundsException。
      // 抛 JS Error 的话 MIDlet 的 catch 接不住，表现为「游戏莫名中断」。
      if (source === 0 || destination === 0) {
        throwJava(runtime_, "java/lang/NullPointerException", "System.arraycopy：数组为 null");
      }
      const fromType = runtime_.arrayElementTypeOf(source);
      const toType = runtime_.arrayElementTypeOf(destination);
      if (fromType === undefined || toType === undefined) {
        throwJava(runtime_, "java/lang/ArrayStoreException", "System.arraycopy：参数不是数组");
      }
      // 元素类型必须兼容：基本类型要完全相同；引用类型按协变规则判断。
      // 规范的错误类型是 ArrayStoreException——不检查的话，把 Object[] 拷进
      // String[] 会静默写进非法元素，直到后面某次 checkcast 才炸。
      const fromKind = descriptorKind(fromType);
      const toKind = descriptorKind(toType);
      if (fromKind === "primitive" || toKind === "primitive") {
        if (fromType !== toType) {
          throwJava(
            runtime_,
            "java/lang/ArrayStoreException",
            `System.arraycopy：${fromType} 与 ${toType} 不是同一基本类型`,
          );
        }
      } else if (!runtime_.isAssignable(`[${fromType}`, `[${toType}`)) {
        throwJava(
          runtime_,
          "java/lang/ArrayStoreException",
          `System.arraycopy：${fromType} 不能赋给 ${toType}`,
        );
      }

      const from = runtime_.arrayAt(source);
      const to = runtime_.arrayAt(destination);

      if (
        sourcePosition < 0 ||
        destinationPosition < 0 ||
        length < 0 ||
        sourcePosition + length > from.values.length ||
        destinationPosition + length > to.values.length
      ) {
        throwJava(
          runtime_,
          "java/lang/ArrayIndexOutOfBoundsException",
          `System.arraycopy 越界：src[${sourcePosition}+${length}] dst[${destinationPosition}+${length}]`,
        );
      }

      // slice 先复制出一份，因此源与目标重叠时等价于 memmove（规范要求的行为）。
      to.values.splice(destinationPosition, length, ...from.values.slice(sourcePosition, sourcePosition + length));
      return undefined;
    },
  );

  // identityHashCode：与 Object.hashCode 一致（句柄），不受子类重写影响
  runtime.registerNative("java/lang/System", "identityHashCode", "(Ljava/lang/Object;)I", (_runtime, args) =>
    args[0] | 0,
  );
  runtime.registerNative("java/lang/System", "exit", "(I)V", () => undefined);
  runtime.registerNative("java/lang/System", "currentTimeMillis", "()J", () => Date.now());
  runtime.registerNative("java/lang/System", "gc", "()V", () => undefined);
  runtime.registerNative("java/lang/Runtime", "getRuntime", "()Ljava/lang/Runtime;", (runtime_) => {
    let handle = runtimeInstances.get(runtime_);
    if (handle === undefined) {
      handle = runtime_.allocateNative("java/lang/Runtime", {});
      runtimeInstances.set(runtime_, handle);
    }
    return handle;
  });
  runtime.registerNative("java/lang/Runtime", "gc", "()V", () => undefined);
  runtime.registerNative("java/lang/Runtime", "freeMemory", "()J", () => 4 * 1024 * 1024);
  runtime.registerNative("java/lang/Runtime", "totalMemory", "()J", () => 8 * 1024 * 1024);
  runtime.registerNative("java/lang/Runtime", "maxMemory", "()J", () => 16 * 1024 * 1024);

  // 末尾的 `| 0` 不能省：Integer.MIN_VALUE 取绝对值在 int 里会回绕成自身，
  // 不转回 int32 会得到 2147483648（超出 int 范围）。
  runtime.registerNative("java/lang/Math", "abs", "(I)I", (_runtime, args) => Math.abs(args[0] | 0) | 0);
  runtime.registerNative("java/lang/Math", "max", "(II)I", (_runtime, args) =>
    Math.max(args[0] | 0, args[1] | 0),
  );
  runtime.registerNative("java/lang/Math", "min", "(II)I", (_runtime, args) =>
    Math.min(args[0] | 0, args[1] | 0),
  );

  const bits = new DataView(new ArrayBuffer(8));
  const setStaticDouble = (key: string, value: number): void => {
    bits.setFloat64(0, value);
    runtime.setStatic(key, bits.getUint32(0) | 0);
    runtime.setStatic(`${key}$lo`, bits.getUint32(4) | 0);
  };
  setStaticDouble(runtime.staticKey("java/lang/Math", "E", "D"), Math.E);
  setStaticDouble(runtime.staticKey("java/lang/Math", "PI", "D"), Math.PI);
  const doubleAt = (args: readonly number[], index: number): number => {
    bits.setUint32(0, args[index] >>> 0);
    bits.setUint32(4, args[index + 1] >>> 0);
    return bits.getFloat64(0);
  };
  const longAt = (args: readonly number[], index: number): number =>
    args[index] * 4294967296 + (args[index + 1] >>> 0);

  runtime.registerNative("java/lang/Math", "abs", "(J)J", (_runtime, args) =>
    Math.abs(longAt(args, 0)),
  );
  runtime.registerNative("java/lang/Math", "abs", "(F)F", (_runtime, args) =>
    Math.abs(args[0]),
  );
  runtime.registerNative("java/lang/Math", "abs", "(D)D", (_runtime, args) =>
    Math.abs(doubleAt(args, 0)),
  );
  runtime.registerNative("java/lang/Math", "max", "(JJ)J", (_runtime, args) =>
    Math.max(longAt(args, 0), longAt(args, 2)),
  );
  runtime.registerNative("java/lang/Math", "max", "(FF)F", (_runtime, args) =>
    Math.max(args[0], args[1]),
  );
  runtime.registerNative("java/lang/Math", "max", "(DD)D", (_runtime, args) =>
    Math.max(doubleAt(args, 0), doubleAt(args, 2)),
  );
  runtime.registerNative("java/lang/Math", "min", "(JJ)J", (_runtime, args) =>
    Math.min(longAt(args, 0), longAt(args, 2)),
  );
  runtime.registerNative("java/lang/Math", "min", "(FF)F", (_runtime, args) =>
    Math.min(args[0], args[1]),
  );
  runtime.registerNative("java/lang/Math", "min", "(DD)D", (_runtime, args) =>
    Math.min(doubleAt(args, 0), doubleAt(args, 2)),
  );

  const unaryDouble = (name: string, fn: (value: number) => number): void => {
    runtime.registerNative("java/lang/Math", name, "(D)D", (_runtime, args) =>
      fn(doubleAt(args, 0)),
    );
  };
  unaryDouble("sqrt", Math.sqrt);
  unaryDouble("ceil", Math.ceil);
  unaryDouble("floor", Math.floor);
  unaryDouble("sin", Math.sin);
  unaryDouble("cos", Math.cos);
  unaryDouble("tan", Math.tan);
  unaryDouble("asin", Math.asin);
  unaryDouble("acos", Math.acos);
  unaryDouble("atan", Math.atan);
  unaryDouble("toRadians", (value) => (value * Math.PI) / 180);
  unaryDouble("toDegrees", (value) => (value * 180) / Math.PI);
  runtime.registerNative("java/lang/Math", "atan2", "(DD)D", (_runtime, args) =>
    Math.atan2(doubleAt(args, 0), doubleAt(args, 2)),
  );
  runtime.registerNative("java/lang/Math", "random", "()D", () => Math.random());

  // `round` 的规范语义是 floor(x + 0.5)，不是「四舍六入五成双」：
  // round(-1.5) 是 -1，round(-1.6) 是 -2，round(-0.5) 是 0（不是 -0）。
  // JS 的 Math.round 在 -0.5 上返回 -0，所以统一用 floor(x+0.5) 再归一。
  runtime.registerNative("java/lang/Math", "round", "(F)I", (_runtime, args) => {
    const value = args[0];
    if (Number.isNaN(value)) return 0;
    const rounded = Math.floor(value + 0.5);
    if (rounded >= 2147483647) return 2147483647;
    if (rounded <= -2147483648) return -2147483648;
    return rounded | 0;
  });
  runtime.registerNative("java/lang/Math", "round", "(D)J", (_runtime, args) => {
    const value = doubleAt(args, 0);
    if (Number.isNaN(value)) return 0;
    const rounded = Math.floor(value + 0.5) + 0; // +0 把 -0 归一成 0
    // 超出 long 范围时按规范饱和。JS number 只有 53 位精度，
    // 极值处的低位不准确；这是表示层限制，记在 SPEC 的实现相关条目里。
    if (rounded >= 9223372036854775807) return 9223372036854775807;
    if (rounded <= -9223372036854775808) return -9223372036854775808;
    return rounded;
  });
}

/** 元素描述符的种类：基本类型还是引用类型。 */
function descriptorKind(descriptor: string): "primitive" | "reference" {
  return descriptor.length === 1 && "ZBSCIJFD".includes(descriptor) ? "primitive" : "reference";
}

/** Java `String.trim()` 的语义：去掉首尾 ≤ U+0020 的字符。 */
function trimJava(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) <= 0x20) start += 1;
  while (end > start && value.charCodeAt(end - 1) <= 0x20) end -= 1;
  return value.slice(start, end);
}

/** 注册 String / StringBuffer / Integer 的原生实现。 */
export function registerStringNatives(runtime: Runtime): void {
  const stringAt = (handle: number): string => runtime.stringAt(handle);

  runtime.registerNative("java/lang/String", "<init>", "()V", () => undefined);
  runtime.registerNative(
    "java/lang/String",
    "<init>",
    "(Ljava/lang/String;)V",
    (runtime_, args) => {
      runtime_.setStringValue(args[0], stringAt(args[1]));
      return undefined;
    },
  );
  runtime.registerNative("java/lang/String", "length", "()I", (_runtime, args) =>
    stringAt(args[0]).length,
  );
  runtime.registerNative("java/lang/String", "charAt", "(I)C", (runtime_, args) => {
    const text = stringAt(args[0]);
    const index = args[1];
    if (index < 0 || index >= text.length) {
      throwJava(runtime_, "java/lang/StringIndexOutOfBoundsException", `String.charAt：下标越界 ${index}`);
    }
    return text.charCodeAt(index);
  });
  runtime.registerNative(
    "java/lang/String",
    "equals",
    "(Ljava/lang/Object;)Z",
    (runtime_, args) => {
      if (args[1] === 0 || !runtime_.isStringHandle(args[1])) return 0;
      return stringAt(args[0]) === stringAt(args[1]) ? 1 : 0;
    },
  );
  runtime.registerNative("java/lang/String", "hashCode", "()I", (_runtime, args) => {
    const text = stringAt(args[0]);
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) {
      hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
    }
    return hash;
  });
  runtime.registerNative("java/lang/String", "toString", "()Ljava/lang/String;", (_runtime, args) => args[0]);
  runtime.registerNative("java/lang/String", "indexOf", "(I)I", (_runtime, args) =>
    args[1] < 0 || args[1] > 0xffff
      ? -1
      : stringAt(args[0]).indexOf(String.fromCharCode(args[1])),
  );
  runtime.registerNative(
    "java/lang/String",
    "indexOf",
    "(Ljava/lang/String;)I",
    (_runtime, args) => stringAt(args[0]).indexOf(stringAt(args[1])),
  );
  runtime.registerNative(
    "java/lang/String",
    "substring",
    "(I)Ljava/lang/String;",
    (runtime_, args) => {
      const text = stringAt(args[0]);
      const begin = args[1];
      if (begin < 0 || begin > text.length) {
        throwJava(runtime_, "java/lang/StringIndexOutOfBoundsException", `String.substring：下标越界 ${begin}`);
      }
      return runtime_.allocateString(text.slice(begin));
    },
  );
  runtime.registerNative(
    "java/lang/String",
    "substring",
    "(II)Ljava/lang/String;",
    (runtime_, args) => {
      const text = stringAt(args[0]);
      const begin = args[1];
      const end = args[2];
      if (begin < 0 || end > text.length || begin > end) {
        throwJava(runtime_, "java/lang/StringIndexOutOfBoundsException", `String.substring：范围非法 ${begin}..${end}`);
      }
      return runtime_.allocateString(text.slice(begin, end));
    },
  );
  runtime.registerNative(
    "java/lang/String",
    "concat",
    "(Ljava/lang/String;)Ljava/lang/String;",
    (runtime_, args) => {
      // 规范：参数为 null 抛 NullPointerException（不是拼出 "null"）
      if (args[1] === 0) {
        throwJava(runtime_, "java/lang/NullPointerException", "String.concat 的参数为 null");
      }
      return runtime_.allocateString(stringAt(args[0]) + stringAt(args[1]));
    },
  );
  runtime.registerNative(
    "java/lang/String",
    "compareTo",
    "(Ljava/lang/String;)I",
    (_runtime, args) => {
      const left = stringAt(args[0]);
      const right = stringAt(args[1]);
      const length = Math.min(left.length, right.length);
      for (let i = 0; i < length; i += 1) {
        const difference = left.charCodeAt(i) - right.charCodeAt(i);
        if (difference !== 0) return difference;
      }
      return left.length - right.length;
    },
  );
  runtime.registerNative("java/lang/String", "trim", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(trimJava(stringAt(args[0]))),
  );
  runtime.registerNative(
    "java/lang/String",
    "startsWith",
    "(Ljava/lang/String;)Z",
    (_runtime, args) => (stringAt(args[0]).startsWith(stringAt(args[1])) ? 1 : 0),
  );
  runtime.registerNative(
    "java/lang/String",
    "endsWith",
    "(Ljava/lang/String;)Z",
    (_runtime, args) => (stringAt(args[0]).endsWith(stringAt(args[1])) ? 1 : 0),
  );
  runtime.registerNative(
    "java/lang/String",
    "valueOf",
    "(I)Ljava/lang/String;",
    (runtime_, args) => runtime_.allocateString(String(args[1] | 0)),
  );

  const allocateBytes = (runtime_: Runtime, bytes: readonly number[]): number => {
    const arrayHandle = runtime_.allocateArray("B", bytes.length);
    const array = runtime_.arrayAt(arrayHandle);
    for (let i = 0; i < bytes.length; i += 1) array.values[i] = bytes[i]!;
    return arrayHandle;
  };
  runtime.registerNative("java/lang/String", "getBytes", "()[B", (runtime_, args) =>
    allocateBytes(runtime_, encodeWith(runtime_, stringAt(args[0]))),
  );
  // 旧实现把编码参数整个忽略掉，`getBytes("ISO-8859-1")` 也会输出 UTF-8，
  // 写定长文本记录的游戏会因此算错字节数。
  runtime.registerNative("java/lang/String", "getBytes", "(Ljava/lang/String;)[B", (runtime_, args) =>
    allocateBytes(runtime_, encodeWith(runtime_, stringAt(args[0]), runtime_.stringAt(args[1]))),
  );

  runtime.registerNative("java/lang/StringBuffer", "<init>", "()V", (runtime_, args) => {
    runtime_.setField(args[0], "__value", runtime_.internString(""));
    runtime_.setField(args[0], "__capacity", 16);
    return undefined;
  });
  runtime.registerNative(
    "java/lang/StringBuffer",
    "<init>",
    "(Ljava/lang/String;)V",
    (runtime_, args) => {
      const value = args[1] === 0 ? "" : stringAt(args[1]);
      runtime_.setField(args[0], "__value", runtime_.internString(value));
      runtime_.setField(args[0], "__capacity", value.length + 16);
      return undefined;
    },
  );
  const growBufferCapacity = (runtime_: Runtime, handle: number, needed: number): void => {
    let capacity = runtime_.getField(handle, "__capacity");
    if (capacity < needed) {
      capacity = Math.max(needed, capacity + Math.max(1, capacity));
      runtime_.setField(handle, "__capacity", capacity);
    }
  };
  const appendEarly = (runtime_: Runtime, handle: number, appended: string): number => {
    const current = runtime_.stringAt(runtime_.getField(handle, "__value"));
    const next = current + appended;
    growBufferCapacity(runtime_, handle, next.length);
    runtime_.setField(handle, "__value", runtime_.allocateString(next));
    return handle;
  };
  runtime.registerNative(
    "java/lang/StringBuffer",
    "append",
    "(Ljava/lang/String;)Ljava/lang/StringBuffer;",
    (runtime_, args) => {
      // 规范：append 一个 null 打印 "null"，不是空串、更不能崩
      const appended = args[1] === 0 ? "null" : stringAt(args[1]);
      return appendEarly(runtime_, args[0], appended);
    },
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "append",
    "(I)Ljava/lang/StringBuffer;",
    (runtime_, args) => appendEarly(runtime_, args[0], String(args[1] | 0)),
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "append",
    "(C)Ljava/lang/StringBuffer;",
    (runtime_, args) => appendEarly(runtime_, args[0], String.fromCharCode(args[1])),
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "toString",
    "()Ljava/lang/String;",
    (runtime_, args) => runtime_.getField(args[0], "__value"),
  );
  runtime.registerNative("java/lang/StringBuffer", "length", "()I", (runtime_, args) =>
    runtime_.stringAt(runtime_.getField(args[0], "__value")).length,
  );


  // ---- String：构造、查找、大小写、字符数组、valueOf ----------------------
  /**
   * 按名字取编码器。CLDC 1.1 要求至少支持 `UTF-8`；`ISO-8859-1` 与 `US-ASCII`
   * 是设备上最常见的两种，游戏写定长文本记录时会依赖它们的「一字符一字节」。
   * 名字不区分大小写，别名按 Java 的习惯归一。
   */
  const decodeWith = (runtime_: Runtime, values: readonly number[], encoding: string): string => {
    const name = encoding.trim().toUpperCase().replace(/[_-]/g, "");
    if (name === "" || name === "UTF8") {
      return new TextDecoder().decode(Uint8Array.from(values, (value) => value & 0xff));
    }
    if (name === "ISO88591" || name === "88591" || name === "LATIN1") {
      return values.map((value) => String.fromCharCode(value & 0xff)).join("");
    }
    if (name === "USASCII" || name === "ASCII" || name === "646") {
      // Java 把非 ASCII 字节解码成替换字符
      return values.map((value) => ((value & 0xff) > 0x7f ? "\ufffd" : String.fromCharCode(value & 0xff))).join("");
    }
    if (name === "UTF16BE") return decodeUtf16(values, "be");
    if (name === "UTF16LE") return decodeUtf16(values, "le");
    if (name === "UTF16") {
      // 规范：有 BOM 按 BOM，没有则按大端
      if (values.length >= 2 && values[0] === 0xfe && values[1] === 0xff) {
        return decodeUtf16(values.slice(2), "be");
      }
      if (values.length >= 2 && values[0] === 0xff && values[1] === 0xfe) {
        return decodeUtf16(values.slice(2), "le");
      }
      return decodeUtf16(values, "be");
    }
    throwJava(runtime_, "java/io/UnsupportedEncodingException", `不支持的编码：${encoding}`);
  };

  /**
   * 按名字编码。不传时用平台默认（我们选 UTF-8）。
   *
   * ISO-8859-1 / US-ASCII 无法表示的字符按 Java 的约定变成 `?`（0x3F），
   * 这样「一个字符一个字节」的长度语义才守得住。
   */
  const encodeWith = (runtime_: Runtime, text: string, encoding?: string): number[] => {
    if (encoding === undefined) return [...new TextEncoder().encode(text)];
    const name = encoding.trim().toUpperCase().replace(/[_-]/g, "");
    if (name === "" || name === "UTF8") return [...new TextEncoder().encode(text)];
    if (name === "ISO88591" || name === "88591" || name === "LATIN1") {
      return [...text].map((char) => {
        const code = char.charCodeAt(0);
        return code <= 0xff ? code : 0x3f;
      });
    }
    if (name === "USASCII" || name === "ASCII" || name === "646") {
      return [...text].map((char) => {
        const code = char.charCodeAt(0);
        return code <= 0x7f ? code : 0x3f;
      });
    }
    if (name === "UTF16BE") return encodeUtf16(text, "be");
    if (name === "UTF16LE") return encodeUtf16(text, "le");
    // 规范：UTF-16 编码时带大端 BOM
    if (name === "UTF16") return [0xfe, 0xff, ...encodeUtf16(text, "be")];
    throwJava(runtime_, "java/io/UnsupportedEncodingException", `不支持的编码：${encoding}`);
  };

  /** UTF-16 解码：按双字节还原；落单的尾字节按 Java 的约定变成替换字符。 */
  const decodeUtf16 = (values: readonly number[], order: "be" | "le"): string => {
    let text = "";
    for (let i = 0; i + 1 < values.length; i += 2) {
      const first = values[i]! & 0xff;
      const second = values[i + 1]! & 0xff;
      text += String.fromCharCode(order === "be" ? (first << 8) | second : (second << 8) | first);
    }
    if (values.length % 2 !== 0) text += "\ufffd";
    return text;
  };

  /** UTF-16 编码：逐个代码单元写两个字节。 */
  const encodeUtf16 = (text: string, order: "be" | "le"): number[] => {
    const bytes: number[] = [];
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      const high = (code >> 8) & 0xff;
      const low = code & 0xff;
      bytes.push(order === "be" ? high : low, order === "be" ? low : high);
    }
    return bytes;
  };

  const decodeBytes = (values: readonly number[]): string =>
    new TextDecoder().decode(Uint8Array.from(values, (value) => value & 0xff));
  const charsOf = (runtime_: Runtime, handle: number): string =>
    runtime_.arrayAt(handle).values.map((value) => String.fromCharCode(value & 0xffff)).join("");
  const allocateChars = (runtime_: Runtime, text: string, begin = 0, end = text.length): number => {
    const handle = runtime_.allocateArray("C", end - begin);
    const array = runtime_.arrayAt(handle);
    for (let i = begin; i < end; i += 1) array.values[i - begin] = text.charCodeAt(i);
    return handle;
  };

  runtime.registerNative(
    "java/lang/String",
    "<init>",
    "(Ljava/lang/StringBuffer;)V",
    (runtime_, args) => {
      // 规范：复制 StringBuffer 当前的字符序列；之后 buffer 再改不影响 String。
      const value = runtime_.getField(args[1], "__value");
      runtime_.setStringValue(args[0], value === 0 ? "" : runtime_.stringAt(value));
      return undefined;
    },
  );
  const requireArrayRange = (
    runtime_: Runtime,
    arrayHandle: number,
    offset: number,
    length: number,
    what: string,
    exception: string,
  ): number[] => {
    if (arrayHandle === 0) {
      throwJava(runtime_, "java/lang/NullPointerException", `${what} 的数组为 null`);
    }
    const values = runtime_.arrayAt(arrayHandle).values;
    if (offset < 0 || length < 0 || offset > values.length - length) {
      throwJava(
        runtime_,
        exception,
        `${what} 区间越界：[${offset}, +${length}) / ${values.length}`,
      );
    }
    return values;
  };
  runtime.registerNative("java/lang/String", "<init>", "([B)V", (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "String(byte[]) 的数组为 null");
    const values = runtime_.arrayAt(args[1]).values;
    runtime_.setStringValue(args[0], decodeBytes(values));
    return undefined;
  });
  runtime.registerNative("java/lang/String", "<init>", "([BII)V", (runtime_, args) => {
    const all = requireArrayRange(runtime_, args[1], args[2], args[3], "String(byte[],int,int)", "java/lang/IndexOutOfBoundsException");
    const values = all.slice(args[2], args[2] + args[3]);
    runtime_.setStringValue(args[0], decodeBytes(values));
    return undefined;
  });
  runtime.registerNative(
    "java/lang/String",
    "<init>",
    "([BLjava/lang/String;)V",
    (runtime_, args) => {
      // 编码参数不能丢：按 ISO-8859-1 写入的定长记录用 UTF-8 解会错位
      if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "String(byte[],String) 的数组为 null");
      const values = runtime_.arrayAt(args[1]).values;
      runtime_.setStringValue(
        args[0],
        decodeWith(runtime_, values, runtime_.stringAt(args[2])),
      );
      return undefined;
    },
  );
  runtime.registerNative(
    "java/lang/String",
    "<init>",
    "([BIILjava/lang/String;)V",
    (runtime_, args) => {
      const all = requireArrayRange(
        runtime_,
        args[1],
        args[2],
        args[3],
        "String(byte[],int,int,String)",
        "java/lang/IndexOutOfBoundsException",
      );
      const values = all.slice(args[2], args[2] + args[3]);
      runtime_.setStringValue(args[0], decodeWith(runtime_, values, runtime_.stringAt(args[4])));
      return undefined;
    },
  );
  runtime.registerNative("java/lang/String", "<init>", "([C)V", (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "String(char[]) 的数组为 null");
    runtime_.setStringValue(args[0], charsOf(runtime_, args[1]));
    return undefined;
  });
  runtime.registerNative("java/lang/String", "<init>", "([CII)V", (runtime_, args) => {
    const all = requireArrayRange(
      runtime_,
      args[1],
      args[2],
      args[3],
      "String(char[],int,int)",
      "java/lang/StringIndexOutOfBoundsException",
    );
    const values = all.slice(args[2], args[2] + args[3]);
    runtime_.setStringValue(
      args[0],
      values.map((value) => String.fromCharCode(value & 0xffff)).join(""),
    );
    return undefined;
  });

  runtime.registerNative(
    "java/lang/String",
    "equalsIgnoreCase",
    "(Ljava/lang/String;)Z",
    (_runtime, args) =>
      args[1] !== 0 && stringAt(args[0]).toLowerCase() === stringAt(args[1]).toLowerCase() ? 1 : 0,
  );
  /**
   * `regionMatches`：区间越界一律返回 false（规范如此，不抛异常）。
   * `ignoreCase` 用逐字符大小写折叠比较，不做 locale 相关转换。
   */
  const regionMatches = (
    source: string,
    toffset: number,
    other: string,
    ooffset: number,
    length: number,
    ignoreCase: boolean,
  ): number => {
    if (toffset < 0 || ooffset < 0 || length < 0) return 0;
    if (toffset + length > source.length || ooffset + length > other.length) return 0;
    for (let i = 0; i < length; i += 1) {
      const a = source.charCodeAt(toffset + i);
      const b = other.charCodeAt(ooffset + i);
      if (a === b) continue;
      if (!ignoreCase) return 0;
      const ua = String.fromCharCode(a).toUpperCase().charCodeAt(0);
      const ub = String.fromCharCode(b).toUpperCase().charCodeAt(0);
      if (ua !== ub) return 0;
    }
    return 1;
  };
  runtime.registerNative(
    "java/lang/String",
    "regionMatches",
    "(ILjava/lang/String;II)Z",
    (_runtime, args) =>
      regionMatches(stringAt(args[0]), args[1], stringAt(args[2]), args[3], args[4], false),
  );
  runtime.registerNative(
    "java/lang/String",
    "regionMatches",
    "(ZILjava/lang/String;II)Z",
    (_runtime, args) =>
      regionMatches(stringAt(args[0]), args[2], stringAt(args[3]), args[4], args[5], args[1] !== 0),
  );
  runtime.registerNative("java/lang/String", "intern", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(stringAt(args[0])),
  );
  runtime.registerNative("java/lang/String", "indexOf", "(II)I", (_runtime, args) =>
    args[1] < 0 || args[1] > 0xffff
      ? -1
      : stringAt(args[0]).indexOf(String.fromCharCode(args[1]), Math.max(0, args[2])),
  );
  runtime.registerNative("java/lang/String", "indexOf", "(Ljava/lang/String;I)I", (_runtime, args) =>
    stringAt(args[0]).indexOf(stringAt(args[1]), args[2]),
  );
  /**
   * Java 的 lastIndexOf：fromIndex < 0 必须返回 -1（JS 的 lastIndexOf 会把负起点
   * 钳到 0，从而错误命中开头）；空子串在合法起点下返回 min(fromIndex, length)。
   */
  const javaLastIndexOfString = (text: string, needle: string, fromIndex: number): number => {
    if (fromIndex < 0) return -1;
    const from = Math.min(fromIndex, text.length);
    if (needle.length === 0) return from;
    if (needle.length > text.length) return -1;
    const lastStart = Math.min(from, text.length - needle.length);
    for (let i = lastStart; i >= 0; i -= 1) {
      if (text.startsWith(needle, i)) return i;
    }
    return -1;
  };
  const javaLastIndexOfChar = (text: string, code: number, fromIndex: number): number => {
    if (fromIndex < 0) return -1;
    const needle = String.fromCharCode(code & 0xffff);
    return javaLastIndexOfString(text, needle, fromIndex);
  };
  runtime.registerNative("java/lang/String", "lastIndexOf", "(I)I", (_runtime, args) =>
    javaLastIndexOfChar(stringAt(args[0]), args[1], stringAt(args[0]).length),
  );
  runtime.registerNative("java/lang/String", "lastIndexOf", "(Ljava/lang/String;)I", (_runtime, args) =>
    javaLastIndexOfString(stringAt(args[0]), stringAt(args[1]), stringAt(args[0]).length),
  );
  runtime.registerNative("java/lang/String", "lastIndexOf", "(II)I", (_runtime, args) =>
    javaLastIndexOfChar(stringAt(args[0]), args[1], args[2]),
  );
  runtime.registerNative("java/lang/String", "lastIndexOf", "(Ljava/lang/String;I)I", (_runtime, args) =>
    javaLastIndexOfString(stringAt(args[0]), stringAt(args[1]), args[2]),
  );
  runtime.registerNative(
    "java/lang/String",
    "replace",
    "(CC)Ljava/lang/String;",
    (runtime_, args) => {
      const from = String.fromCharCode(args[1]);
      const to = String.fromCharCode(args[2]);
      return runtime_.allocateString(stringAt(args[0]).split(from).join(to));
    },
  );
  runtime.registerNative("java/lang/String", "toLowerCase", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(stringAt(args[0]).toLowerCase()),
  );
  runtime.registerNative("java/lang/String", "toUpperCase", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(stringAt(args[0]).toUpperCase()),
  );
  runtime.registerNative("java/lang/String", "toCharArray", "()[C", (runtime_, args) =>
    allocateChars(runtime_, stringAt(args[0])),
  );
  const copyChars = (
    runtime_: Runtime,
    text: string,
    srcBegin: number,
    srcEnd: number,
    destinationHandle: number,
    dstBegin: number,
    what: string,
  ): void => {
    if (srcBegin < 0 || srcEnd > text.length || srcBegin > srcEnd || dstBegin < 0) {
      throwJava(
        runtime_,
        "java/lang/StringIndexOutOfBoundsException",
        `${what}：源区间或目标下标越界 [${srcBegin}, ${srcEnd}) / ${text.length}，dstBegin=${dstBegin}`,
      );
    }
    if (destinationHandle === 0) {
      throwJava(runtime_, "java/lang/NullPointerException", `${what} 的目标数组为 null`);
    }
    const destination = runtime_.arrayAt(destinationHandle);
    const count = srcEnd - srcBegin;
    if (dstBegin + count > destination.values.length) {
      throwJava(
        runtime_,
        "java/lang/StringIndexOutOfBoundsException",
        `${what}：目标数组容量不足 ${dstBegin}+${count} / ${destination.values.length}`,
      );
    }
    for (let i = 0; i < count; i += 1) {
      destination.values[dstBegin + i] = text.charCodeAt(srcBegin + i);
    }
  };
  runtime.registerNative("java/lang/String", "getChars", "(II[CI)V", (runtime_, args) => {
    copyChars(runtime_, stringAt(args[0]), args[1], args[2], args[3], args[4], "String.getChars");
    return undefined;
  });
  runtime.registerNative("java/lang/StringBuffer", "getChars", "(II[CI)V", (runtime_, args) => {
    copyChars(
      runtime_,
      bufferText(runtime_, args[0]),
      args[1],
      args[2],
      args[3],
      args[4],
      "StringBuffer.getChars",
    );
    return undefined;
  });
  runtime.registerNative(
    "java/lang/String",
    "startsWith",
    "(Ljava/lang/String;I)Z",
    (_runtime, args) => {
      // 规范：toffset < 0 直接返回 false；JS 的 startsWith 会把负偏移钳成 0，
      // 于是 "abc".startsWith("ab", -1) 会错误地返回 true。
      const offset = args[2];
      if (offset < 0) return 0;
      return stringAt(args[0]).startsWith(stringAt(args[1]), offset) ? 1 : 0;
    },
  );
  const longText = (high: number, low: number): string =>
    ((BigInt(high | 0) << 32n) + BigInt(low >>> 0)).toString();
  runtime.registerNative(
    "java/lang/String",
    "valueOf",
    "(J)Ljava/lang/String;",
    (runtime_, args) =>
      runtime_.allocateString(longText(args[0], args[1])),
  );
  /**
   * 把一个对象转成文本：`null` → `"null"`，字符串原样，其余**调用它的 `toString()`**。
   *
   * 旧实现直接返回混淆后的类名（例如 `af`），于是自定义了 `toString()` 的对象
   * 一旦经过 `String.valueOf(obj)` 或 `StringBuffer.append(obj)` 就暴露成类名。
   *
   * 这里会回调 Java 方法，正是 `nestedBoundary` 保护的路径。
   */
  const objectText = (runtime_: Runtime, handle: number): string => {
    if (handle === 0) return "null";
    if (runtime_.isStringHandle(handle)) return stringAt(handle);
    const text = runtime_.callVirtualValue(handle, "toString", "()Ljava/lang/String;");
    return text === 0 ? "null" : runtime_.stringAt(text);
  };
  runtime.registerNative("java/lang/Object", "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(`${runtime_.classNameOf(args[0]).replace(/\//g, ".")}@${(args[0] >>> 0).toString(16)}`),
  );

  runtime.registerNative("java/lang/String", "valueOf", "(I)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(String(args[0])),
  );
  runtime.registerNative("java/lang/String", "valueOf", "(C)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(String.fromCharCode(args[0])),
  );
  runtime.registerNative("java/lang/String", "valueOf", "(Z)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(args[0] !== 0 ? "true" : "false"),
  );
  runtime.registerNative("java/lang/String", "valueOf", "(F)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(javaFloatString(args[0])),
  );
  runtime.registerNative("java/lang/String", "valueOf", "(D)Ljava/lang/String;", (runtime_, args) => {
    const buffer = new DataView(new ArrayBuffer(8));
    buffer.setUint32(0, args[0] >>> 0);
    buffer.setUint32(4, args[1] >>> 0);
    return runtime_.allocateString(javaDoubleString(buffer.getFloat64(0)));
  });
  runtime.registerNative(
    "java/lang/String",
    "valueOf",
    "(Ljava/lang/Object;)Ljava/lang/String;",
    (runtime_, args) => runtime_.allocateString(objectText(runtime_, args[0])),
  );

  // valueOf(char[])：整段转字符串；带 offset/count 的版本只取一段。
  // 这两个重载原先缺失，扫描器只比方法名所以没发现。
  runtime.registerNative("java/lang/String", "valueOf", "([C)Ljava/lang/String;", (runtime_, args) => {
    if (args[0] === 0) throwJava(runtime_, "java/lang/NullPointerException", "String.valueOf(char[]) 的数组为 null");
    return runtime_.allocateString(charsOf(runtime_, args[0]));
  });
  runtime.registerNative("java/lang/String", "valueOf", "([CII)Ljava/lang/String;", (runtime_, args) => {
    const text = charsOf(runtime_, args[0]);
    const offset = args[1];
    const count = args[2];
    if (offset < 0 || count < 0 || offset + count > text.length) {
      throwJava(
        runtime_,
        "java/lang/StringIndexOutOfBoundsException",
        `String.valueOf(char[],${offset},${count}) 越界 / ${text.length}`,
      );
    }
    return runtime_.allocateString(text.slice(offset, offset + count));
  });

  // ---- StringBuffer：容量、插入、删除、反转 ---------------------------------
  const bufferText = (runtime_: Runtime, handle: number): string =>
    runtime_.stringAt(runtime_.getField(handle, "__value"));
  const setBufferText = (runtime_: Runtime, handle: number, text: string): void => {
    runtime_.setField(handle, "__value", runtime_.allocateString(text));
  };

  runtime.registerNative("java/lang/StringBuffer", "<init>", "(I)V", (runtime_, args) => {
    if (args[1] < 0) {
      throwJava(runtime_, "java/lang/NegativeArraySizeException", `StringBuffer 容量为负：${args[1]}`);
    }
    runtime_.setField(args[0], "__value", runtime_.internString(""));
    runtime_.setField(args[0], "__capacity", args[1]);
    return undefined;
  });
  const ensureBufferCapacity = (runtime_: Runtime, handle: number, needed: number): void => {
    let capacity = runtime_.getField(handle, "__capacity");
    if (capacity < needed) {
      capacity = Math.max(needed, capacity + Math.max(1, capacity));
      runtime_.setField(handle, "__capacity", capacity);
    }
  };
  const appendText = (runtime_: Runtime, handle: number, text: string): number => {
    const next = bufferText(runtime_, handle) + text;
    ensureBufferCapacity(runtime_, handle, next.length);
    setBufferText(runtime_, handle, next);
    return handle;
  };
  runtime.registerNative(
    "java/lang/StringBuffer",
    "append",
    "(J)Ljava/lang/StringBuffer;",
    (runtime_, args) =>
      appendText(runtime_, args[0], longText(args[1], args[2])),
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "append",
    "(F)Ljava/lang/StringBuffer;",
    (runtime_, args) => appendText(runtime_, args[0], javaFloatString(args[1])),
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "append",
    "(D)Ljava/lang/StringBuffer;",
    (runtime_, args) => {
      const buffer = new DataView(new ArrayBuffer(8));
      buffer.setUint32(0, args[1] >>> 0);
      buffer.setUint32(4, args[2] >>> 0);
      return appendText(runtime_, args[0], javaDoubleString(buffer.getFloat64(0)));
    },
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "append",
    "(Z)Ljava/lang/StringBuffer;",
    (runtime_, args) => appendText(runtime_, args[0], args[1] !== 0 ? "true" : "false"),
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "append",
    "(Ljava/lang/Object;)Ljava/lang/StringBuffer;",
    (runtime_, args) => appendText(runtime_, args[0], objectText(runtime_, args[1])),
  );
  const sbText = (runtime_: Runtime, handle: number): string => bufferText(runtime_, handle);
  runtime.registerNative("java/lang/StringBuilder", "<init>", "()V", (runtime_, args) => {
    setBufferText(runtime_, args[0], "");
    return undefined;
  });
  const sbAppend = (runtime_: Runtime, args: readonly number[], text: string): number =>
    appendText(runtime_, args[0], text);
  runtime.registerNative(
    "java/lang/StringBuilder",
    "append",
    "(Ljava/lang/String;)Ljava/lang/StringBuilder;",
    (runtime_, args) => sbAppend(runtime_, args, args[1] === 0 ? "null" : runtime_.stringAt(args[1])),
  );
  runtime.registerNative("java/lang/StringBuilder", "append", "(I)Ljava/lang/StringBuilder;", (runtime_, args) =>
    sbAppend(runtime_, args, String(args[1])),
  );
  runtime.registerNative("java/lang/StringBuilder", "append", "(C)Ljava/lang/StringBuilder;", (runtime_, args) =>
    sbAppend(runtime_, args, String.fromCharCode(args[1])),
  );
  runtime.registerNative(
    "java/lang/StringBuilder",
    "append",
    "(J)Ljava/lang/StringBuilder;",
    (runtime_, args) => sbAppend(runtime_, args, longText(args[1], args[2])),
  );
  runtime.registerNative("java/lang/StringBuilder", "append", "(F)Ljava/lang/StringBuilder;", (runtime_, args) =>
    sbAppend(runtime_, args, javaFloatString(args[1])),
  );
  runtime.registerNative("java/lang/StringBuilder", "append", "(D)Ljava/lang/StringBuilder;", (runtime_, args) => {
    const buffer = new DataView(new ArrayBuffer(8));
    buffer.setUint32(0, args[1] >>> 0);
    buffer.setUint32(4, args[2] >>> 0);
    return sbAppend(runtime_, args, String(buffer.getFloat64(0)));
  });
  runtime.registerNative("java/lang/StringBuilder", "append", "(Z)Ljava/lang/StringBuilder;", (runtime_, args) =>
    sbAppend(runtime_, args, args[1] !== 0 ? "true" : "false"),
  );
  runtime.registerNative(
    "java/lang/StringBuilder",
    "append",
    "(Ljava/lang/Object;)Ljava/lang/StringBuilder;",
    (runtime_, args) => {
      const value = args[1];
      if (value === 0) return sbAppend(runtime_, args, "null");
      if (runtime_.isStringHandle(value)) return sbAppend(runtime_, args, stringAt(value));
      return sbAppend(runtime_, args, runtime_.classNameOf(value));
    },
  );
  runtime.registerNative("java/lang/StringBuilder", "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(sbText(runtime_, args[0])),
  );
  runtime.registerNative("java/lang/StringBuilder", "length", "()I", (runtime_, args) =>
    sbText(runtime_, args[0]).length,
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "append",
    "([C)Ljava/lang/StringBuffer;",
    (runtime_, args) => appendText(runtime_, args[0], charsOf(runtime_, args[1])),
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "append",
    "([CII)Ljava/lang/StringBuffer;",
    (runtime_, args) => {
      const text = charsOf(runtime_, args[1]);
      const offset = args[2];
      const count = args[3];
      if (offset < 0 || count < 0 || offset + count > text.length) {
        throwJava(
          runtime_,
          "java/lang/StringIndexOutOfBoundsException",
          `StringBuffer.append(char[],${offset},${count}) 越界 / ${text.length}`,
        );
      }
      return appendText(runtime_, args[0], text.slice(offset, offset + count));
    },
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "insert",
    "(ILjava/lang/String;)Ljava/lang/StringBuffer;",
    (runtime_, args) => {
      const text = bufferText(runtime_, args[0]);
      // 规范：offset 必须在 [0, length] 之间
      requireBufferIndex(runtime_, text, args[1], text.length, "StringBuffer.insert");
      // 规范：insert(int, String) 的 null 按 "null" 插入（与 append(String) 一致）。
      const inserted = args[2] === 0 ? "null" : stringAt(args[2]);
      setBufferText(
        runtime_,
        args[0],
        text.slice(0, args[1]) + inserted + text.slice(args[1]),
      );
      return args[0];
    },
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "insert",
    "(IC)Ljava/lang/StringBuffer;",
    (runtime_, args) => {
      const text = bufferText(runtime_, args[0]);
      requireBufferIndex(runtime_, text, args[1], text.length, "StringBuffer.insert");
      const value = String.fromCharCode(args[2]);
      setBufferText(
        runtime_,
        args[0],
        text.slice(0, args[1]) + value + text.slice(args[1]),
      );
      return args[0];
    },
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "deleteCharAt",
    "(I)Ljava/lang/StringBuffer;",
    (runtime_, args) => {
      const text = bufferText(runtime_, args[0]);
      requireBufferIndex(runtime_, text, args[1], text.length - 1, "StringBuffer.deleteCharAt");
      setBufferText(runtime_, args[0], text.slice(0, args[1]) + text.slice(args[1] + 1));
      return args[0];
    },
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "delete",
    "(II)Ljava/lang/StringBuffer;",
    (runtime_, args) => {
      const text = bufferText(runtime_, args[0]);
      const start = args[1];
      const end = args[2];
      // 规范：start >= 0、start <= end、end <= length
      if (start < 0 || start > end || end > text.length) {
        throwJava(
          runtime_,
          "java/lang/StringIndexOutOfBoundsException",
          `StringBuffer.delete：区间非法 [${start}, ${end}) / ${text.length}`,
        );
      }
      setBufferText(runtime_, args[0], text.slice(0, start) + text.slice(end));
      return args[0];
    },
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "reverse",
    "()Ljava/lang/StringBuffer;",
    (runtime_, args) => {
      setBufferText(runtime_, args[0], bufferText(runtime_, args[0]).split("").reverse().join(""));
      return args[0];
    },
  );
  /**
   * `StringBuffer` 的下标检查。
   *
   * 旧实现一律用 `Math.max/min` 夹取：`deleteCharAt(-1)` 会删掉最后一个字符、
   * `delete(-1, 2)` 会静默变形、`insert` 越界被钳到末尾。真机抛
   * `StringIndexOutOfBoundsException`——**静默变形比直接报错难查得多**。
   */
  const requireBufferIndex = (
    runtime_: Runtime,
    buffer: string,
    index: number,
    limit: number,
    what: string,
  ): void => {
    if (index < 0 || index > limit) {
      throwJava(
        runtime_,
        "java/lang/StringIndexOutOfBoundsException",
        `${what}：下标越界 ${index} / ${buffer.length}`,
      );
    }
  };
  /** double 参数占两个槽（IEEE-754 高低字），这里还原成 JS number。 */
  const doubleArgumentAt = (args: readonly number[], index: number): number => {
    const view = new DataView(new ArrayBuffer(8));
    view.setUint32(0, args[index] >>> 0);
    view.setUint32(4, args[index + 1] >>> 0);
    return view.getFloat64(0);
  };

  // insert 的其余重载：把值转成文本后走同一条插入路径
  const insertText = (
    runtime_: Runtime,
    handle: number,
    offset: number,
    value: string,
  ): number => {
    const text = bufferText(runtime_, handle);
    if (offset < 0 || offset > text.length) {
      throwJava(
        runtime_,
        "java/lang/StringIndexOutOfBoundsException",
        `StringBuffer.insert：下标越界 ${offset} / ${text.length}`,
      );
    }
    const next = text.slice(0, offset) + value + text.slice(offset);
    ensureBufferCapacity(runtime_, handle, next.length);
    setBufferText(runtime_, handle, next);
    return handle;
  };
  runtime.registerNative(
    "java/lang/StringBuffer",
    "insert",
    "(ILjava/lang/Object;)Ljava/lang/StringBuffer;",
    (runtime_, args) =>
      insertText(runtime_, args[0], args[1], objectText(runtime_, args[2])),
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "insert",
    "(I[C)Ljava/lang/StringBuffer;",
    (runtime_, args) => insertText(runtime_, args[0], args[1], charsOf(runtime_, args[2])),
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "insert",
    "(I[CII)Ljava/lang/StringBuffer;",
    (runtime_, args) => {
      const text = charsOf(runtime_, args[2]);
      const offset = args[3];
      const count = args[4];
      if (offset < 0 || count < 0 || offset + count > text.length) {
        throwJava(
          runtime_,
          "java/lang/StringIndexOutOfBoundsException",
          `StringBuffer.insert(char[],${offset},${count}) 越界 / ${text.length}`,
        );
      }
      return insertText(runtime_, args[0], args[1], text.slice(offset, offset + count));
    },
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "insert",
    "(IZ)Ljava/lang/StringBuffer;",
    (runtime_, args) => insertText(runtime_, args[0], args[1], args[2] !== 0 ? "true" : "false"),
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "insert",
    "(II)Ljava/lang/StringBuffer;",
    (runtime_, args) => insertText(runtime_, args[0], args[1], String(args[2] | 0)),
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "insert",
    "(IJ)Ljava/lang/StringBuffer;",
    (runtime_, args) =>
      insertText(runtime_, args[0], args[1], longText(args[2], args[3])),
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "insert",
    "(IF)Ljava/lang/StringBuffer;",
    (runtime_, args) => insertText(runtime_, args[0], args[1], javaFloatString(args[2])),
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "insert",
    "(ID)Ljava/lang/StringBuffer;",
    (runtime_, args) => insertText(runtime_, args[0], args[1], javaDoubleString(doubleArgumentAt(args, 2))),
  );

  runtime.registerNative("java/lang/StringBuffer", "charAt", "(I)C", (runtime_, args) => {
    const text = bufferText(runtime_, args[0]);
    requireBufferIndex(runtime_, text, args[1], text.length - 1, "StringBuffer.charAt");
    return text.charCodeAt(args[1]);
  });
  runtime.registerNative("java/lang/StringBuffer", "setCharAt", "(IC)V", (runtime_, args) => {
    const text = bufferText(runtime_, args[0]);
    requireBufferIndex(runtime_, text, args[1], text.length - 1, "StringBuffer.setCharAt");
    const index = args[1];
    setBufferText(
      runtime_,
      args[0],
      text.slice(0, index) + String.fromCharCode(args[2]) + text.slice(index + 1),
    );
    return undefined;
  });
  runtime.registerNative("java/lang/StringBuffer", "setLength", "(I)V", (runtime_, args) => {
    if (args[1] < 0) {
      throwJava(
        runtime_,
        "java/lang/StringIndexOutOfBoundsException",
        `StringBuffer.setLength 的值为负：${args[1]}`,
      );
    }
    const text = bufferText(runtime_, args[0]);
    const length = args[1];
    ensureBufferCapacity(runtime_, args[0], length);
    // Java 的加长用 NUL（\u0000）填充，不是空格。
    setBufferText(runtime_, args[0], text.slice(0, length) + "\u0000".repeat(Math.max(0, length - text.length)));
    return undefined;
  });
  runtime.registerNative("java/lang/StringBuffer", "capacity", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__capacity"),
  );
  runtime.registerNative("java/lang/StringBuffer", "ensureCapacity", "(I)V", (runtime_, args) => {
    ensureBufferCapacity(runtime_, args[0], args[1]);
    return undefined;
  });

}
