import type { Runtime } from "@gausszhou/jvm";
import { throwJava } from "./errors.ts";

const LONG_BASE = 4294967296;

function longValueOf(runtime: Runtime, handle: number): number {
  return (
    runtime.getField(handle, "__valueHi") * LONG_BASE +
    (runtime.getField(handle, "__value") >>> 0)
  );
}

/**
 * 严格解析整数：整串必须完整合法。
 *
 * `Number.parseInt("12x")` 会返回 12——它遇到非法字符就停，不报错。
 * 规范要求抛 `NumberFormatException`，否则存档里一个损坏字段会被静默截断，
 * 变成看起来正常但错误的数值。抛的必须是 **Java 异常**，否则 MIDlet 接不住。
 */
function parseInteger(runtime: Runtime, text: string, radix: number): number {
  const trimmed = text.trim();
  const invalid = () =>
    throwJava(runtime, "java/lang/NumberFormatException", `不是合法整数：“${text}”（进制 ${radix}）`);
  if (trimmed.length === 0) invalid();
  if (radix < 2 || radix > 36) invalid();
  const value = Number.parseInt(trimmed, radix);
  if (Number.isNaN(value)) invalid();
  // 回环校验：拼回去必须与输入等价，否则说明有被忽略的字符。
  if (value.toString(radix) !== trimmed.toLowerCase().replace(/^\+/, "")) {
    // 允许前导零，例如 "007"
    if (Number.parseInt(trimmed, radix).toString(radix) !== trimmed.replace(/^0+(?=\d)/, "")) {
      invalid();
    }
  }
  return value;
}


/**
 * 装箱类的 `equals` / `hashCode`。
 *
 * 必须按规范实现，不能退化成「对象身份」：CLDC 没有 HashMap，游戏把 Integer
 * 之类的装箱对象当 Hashtable 的键是常见写法；身份语义会让查表查不到。
 * 返回 `null` 表示「不相等」，`undefined` 表示不支持（不该发生）。
 */
function boxedValueOf(runtime: Runtime, handle: number): number {
  return runtime.getField(handle, "__value") | 0;
}

function sameClass(runtime: Runtime, handle: number, className: string): boolean {
  return handle !== 0 && runtime.classNameOf(handle) === className;
}

export function registerBoxedNatives(runtime: Runtime): void {
  // Boolean ---------------------------------------------------------------
  runtime.registerNative("java/lang/Boolean", "<init>", "(Z)V", (runtime_, args) => {
    runtime_.setField(args[0], "__value", args[1] !== 0 ? 1 : 0);
    return undefined;
  });
  runtime.registerNative("java/lang/Boolean", "booleanValue", "()Z", (runtime_, args) =>
    runtime_.getField(args[0], "__value") !== 0 ? 1 : 0,
  );
  runtime.registerNative("java/lang/Boolean", "valueOf", "(Z)Ljava/lang/Boolean;", (runtime_, args) => {
    const handle = runtime_.allocateObject("java/lang/Boolean");
    runtime_.setField(handle, "__value", args[0] !== 0 ? 1 : 0);
    return handle;
  });
  runtime.registerNative("java/lang/Boolean", "parseBoolean", "(Ljava/lang/String;)Z", (runtime_, args) =>
    runtime_.stringAt(args[0]).trim().toLowerCase() === "true" ? 1 : 0,
  );
  runtime.registerNative("java/lang/Boolean", "toString", "(Z)Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(args[0] !== 0 ? "true" : "false"),
  );
  runtime.registerNative("java/lang/Boolean", "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(runtime_.getField(args[0], "__value") !== 0 ? "true" : "false"),
  );

  // Character -------------------------------------------------------------
  runtime.registerNative("java/lang/Character", "<init>", "(C)V", (runtime_, args) => {
    runtime_.setField(args[0], "__value", args[1]);
    return undefined;
  });
  runtime.registerNative("java/lang/Character", "charValue", "()C", (runtime_, args) =>
    runtime_.getField(args[0], "__value"),
  );
  const charCheck = (name: string, test: (code: number) => boolean): void => {
    runtime.registerNative("java/lang/Character", name, "(C)Z", (_runtime, args) =>
      test(args[0]) ? 1 : 0,
    );
  };
  charCheck("isDigit", (code) => code >= 0x30 && code <= 0x39);
  charCheck("isLetter", (code) =>
    (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a),
  );
  charCheck("isUpperCase", (code) => code >= 0x41 && code <= 0x5a);
  charCheck("isLowerCase", (code) => code >= 0x61 && code <= 0x7a);
  runtime.registerNative("java/lang/Character", "toUpperCase", "(C)C", (_runtime, args) =>
    args[0] >= 0x61 && args[0] <= 0x7a ? args[0] - 0x20 : args[0],
  );
  runtime.registerNative("java/lang/Character", "toLowerCase", "(C)C", (_runtime, args) =>
    args[0] >= 0x41 && args[0] <= 0x5a ? args[0] + 0x20 : args[0],
  );
  runtime.registerNative("java/lang/Character", "digit", "(CI)I", (_runtime, args) => {
    const code = args[0];
    const radix = args[1];
    const value = code >= 0x30 && code <= 0x39 ? code - 0x30 : -1;
    return value >= 0 && value < radix ? value : -1;
  });
  runtime.registerNative("java/lang/Character", "toString", "(C)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(String.fromCharCode(args[0])),
  );

  // Byte / Short ----------------------------------------------------------
  runtime.registerNative("java/lang/Byte", "<init>", "(B)V", (runtime_, args) => {
    runtime_.setField(args[0], "__value", (args[1] << 24) >> 24);
    return undefined;
  });
  runtime.registerNative("java/lang/Byte", "byteValue", "()B", (runtime_, args) =>
    (runtime_.getField(args[0], "__value") << 24) >> 24,
  );
  runtime.registerNative("java/lang/Byte", "parseByte", "(Ljava/lang/String;)B", (runtime_, args) =>
    (parseInteger(runtime_, runtime_.stringAt(args[0]), 10) << 24) >> 24,
  );
  runtime.registerNative("java/lang/Byte", "toString", "(B)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(String((args[0] << 24) >> 24)),
  );

  runtime.registerNative("java/lang/Short", "<init>", "(S)V", (runtime_, args) => {
    runtime_.setField(args[0], "__value", (args[1] << 16) >> 16);
    return undefined;
  });
  runtime.registerNative("java/lang/Short", "shortValue", "()S", (runtime_, args) =>
    (runtime_.getField(args[0], "__value") << 16) >> 16,
  );
  runtime.registerNative("java/lang/Short", "parseShort", "(Ljava/lang/String;)S", (runtime_, args) =>
    (parseInteger(runtime_, runtime_.stringAt(args[0]), 10) << 16) >> 16,
  );
  runtime.registerNative("java/lang/Short", "toString", "(S)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(String((args[0] << 16) >> 16)),
  );

  // Long ------------------------------------------------------------------
  runtime.registerNative("java/lang/Long", "<init>", "(J)V", (runtime_, args) => {
    runtime_.setField(args[0], "__valueHi", args[1]);
    runtime_.setField(args[0], "__value", args[2]);
    return undefined;
  });
  runtime.registerNative("java/lang/Long", "longValue", "()J", (runtime_, args) =>
    longValueOf(runtime_, args[0]),
  );
  runtime.registerNative("java/lang/Long", "intValue", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__value"),
  );
  runtime.registerNative("java/lang/Long", "parseLong", "(Ljava/lang/String;)J", (runtime_, args) =>
    parseInteger(runtime_, runtime_.stringAt(args[0]), 10),
  );
  runtime.registerNative("java/lang/Long", "parseLong", "(Ljava/lang/String;I)J", (runtime_, args) =>
    parseInteger(runtime_, runtime_.stringAt(args[0]), args[1]),
  );
  runtime.registerNative("java/lang/Long", "toString", "(J)Ljava/lang/String;", (runtime_, args) => {
    const value = args[0] * LONG_BASE + (args[1] >>> 0);
    return runtime_.allocateString(String(value));
  });
  runtime.registerNative("java/lang/Long", "valueOf", "(J)Ljava/lang/Long;", (runtime_, args) => {
    const handle = runtime_.allocateObject("java/lang/Long");
    runtime_.setField(handle, "__valueHi", args[0]);
    runtime_.setField(handle, "__value", args[1]);
    return handle;
  });

  // Integer ---------------------------------------------------------------
  runtime.registerNative("java/lang/Integer", "<init>", "(I)V", (runtime_, args) => {
    runtime_.setField(args[0], "__value", args[1]);
    return undefined;
  });
  runtime.registerNative("java/lang/Integer", "intValue", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__value"),
  );
  runtime.registerNative("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", (runtime_, args) => {
    const handle = runtime_.allocateObject("java/lang/Integer");
    runtime_.setField(handle, "__value", args[0]);
    return handle;
  });
  runtime.registerNative("java/lang/Integer", "parseInt", "(Ljava/lang/String;)I", (runtime_, args) =>
    parseInteger(runtime_, runtime_.stringAt(args[0]), 10),
  );
  runtime.registerNative("java/lang/Integer", "parseInt", "(Ljava/lang/String;I)I", (runtime_, args) =>
    parseInteger(runtime_, runtime_.stringAt(args[0]), args[1]),
  );
  runtime.registerNative("java/lang/Integer", "toString", "(I)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(String(args[0] | 0)),
  );
  runtime.registerNative("java/lang/Integer", "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(String(runtime_.getField(args[0], "__value") | 0)),
  );

  // ---- 装箱类的 equals / hashCode（Hashtable 的键语义依赖它们） ----------
  const intBoxes: ReadonlyArray<[string, string]> = [
    ["java/lang/Integer", "int"],
    ["java/lang/Short", "short"],
    ["java/lang/Byte", "byte"],
    ["java/lang/Character", "char"],
    ["java/lang/Boolean", "boolean"],
  ];
  for (const [className] of intBoxes) {
    runtime.registerNative(className, "equals", "(Ljava/lang/Object;)Z", (runtime_, args) => {
      const other = args[1];
      if (!sameClass(runtime_, other, className)) return 0;
      return boxedValueOf(runtime_, args[0]) === boxedValueOf(runtime_, other) ? 1 : 0;
    });
    runtime.registerNative(className, "hashCode", "()I", (runtime_, args) => {
      const value = boxedValueOf(runtime_, args[0]);
      // Boolean 的哈希是规范给的固定常数，其余用值本身。
      if (className === "java/lang/Boolean") return value !== 0 ? 1231 : 1237;
      return value;
    });
  }

  runtime.registerNative("java/lang/Long", "equals", "(Ljava/lang/Object;)Z", (runtime_, args) => {
    const other = args[1];
    if (!sameClass(runtime_, other, "java/lang/Long")) return 0;
    return longValueOf(runtime_, args[0]) === longValueOf(runtime_, other) ? 1 : 0;
  });
  runtime.registerNative("java/lang/Long", "hashCode", "()I", (runtime_, args) => {
    const value = longValueOf(runtime_, args[0]);
    // 规范：(int)(v ^ (v >>> 32))
    const high = Math.floor(value / 4294967296) | 0;
    const low = value >>> 0;
    return (high ^ low) | 0;
  });
}
