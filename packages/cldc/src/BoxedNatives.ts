import type { Runtime } from "@gausszhou/j2me-jvm";
import { throwJava } from "./errors.ts";
import { javaDoubleString, javaFloatString } from "./format.ts";

const LONG_BASE = 4294967296;

const FLOAT_BYTES = new DataView(new ArrayBuffer(4));

/** `Float.floatToIntBits`：NaN 归一化成规范位型，其余保留原始 32 位。 */
function floatToBits(value: number): number {
  if (Number.isNaN(value)) return 0x7fc00000;
  FLOAT_BYTES.setFloat32(0, Math.fround(value), false);
  return FLOAT_BYTES.getInt32(0, false);
}

function bitsToFloat(bits: number): number {
  FLOAT_BYTES.setInt32(0, bits | 0, false);
  return FLOAT_BYTES.getFloat32(0, false);
}

/**
 * `Float.parseFloat`：允许首尾空白与结尾的 `f`/`F`/`d`/`D`，非法输入抛
 * `NumberFormatException`（不是返回 0 或 NaN）。
 */
function parseJavaFloat(runtime: Runtime, text: string): number {
  let source = text.trim();
  const end = source.charCodeAt(source.length - 1);
  if (end === 0x66 || end === 0x46 || end === 0x64 || end === 0x44) {
    source = source.slice(0, -1);
  }
  if (source.length === 0) {
    throwJava(runtime, "java/lang/NumberFormatException", `不是合法浮点数：“${text}”`);
  }
  const value = Number(source);
  if (Number.isNaN(value) && source !== "NaN") {
    throwJava(runtime, "java/lang/NumberFormatException", `不是合法浮点数：“${text}”`);
  }
  return Math.fround(value);
}

const DOUBLE_BYTES = new DataView(new ArrayBuffer(8));

/** double → 规范位型（NaN 归一化为 0x7ff8000000000000）。 */
function doubleBits(value: number): [number, number] {
  if (Number.isNaN(value)) return [0x7ff80000 | 0, 0];
  DOUBLE_BYTES.setFloat64(0, value, false);
  return [DOUBLE_BYTES.getUint32(0, false) | 0, DOUBLE_BYTES.getUint32(4, false) | 0];
}

function bitsToDouble(high: number, low: number): number {
  DOUBLE_BYTES.setUint32(0, high >>> 0, false);
  DOUBLE_BYTES.setUint32(4, low >>> 0, false);
  return DOUBLE_BYTES.getFloat64(0, false);
}

/** `Double.parseDouble`：允许首尾空白与结尾的 d/D/f/F，非法输入抛 NumberFormatException。 */
function parseJavaDouble(runtime: Runtime, text: string): number {
  let source = text.trim();
  const end = source.charCodeAt(source.length - 1);
  if (end === 0x66 || end === 0x46 || end === 0x64 || end === 0x44) {
    source = source.slice(0, -1);
  }
  if (source.length === 0) {
    throwJava(runtime, "java/lang/NumberFormatException", `不是合法浮点数：“${text}”`);
  }
  const value = Number(source);
  if (Number.isNaN(value) && source !== "NaN") {
    throwJava(runtime, "java/lang/NumberFormatException", `不是合法浮点数：“${text}”`);
  }
  return value;
}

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
/**
 * `Character.digit` 的子集：ASCII 数字/字母，外加全角与阿拉伯-印度数字。
 *
 * Java 的 `parseInt` 走 `Character.digit`，因此这些 Unicode 数字也是合法的。
 * 返回 -1 表示不是数字。
 */
function digitOf(code: number): number {
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  if (code >= 0x61 && code <= 0x7a) return code - 0x57;
  if (code >= 0x41 && code <= 0x5a) return code - 0x37;
  if (code >= 0xff10 && code <= 0xff19) return code - 0xff10; // 全角 ０-９
  if (code >= 0x0660 && code <= 0x0669) return code - 0x0660; // 阿拉伯-印度数字
  return -1;
}

/**
 * `Integer.parseInt` / `Long.parseLong` 的公共实现。
 *
 * 与 Java 逐条对齐的几个要点（旧实现三处都不对）：
 * 1. **不做 trim**：Java 不接受前后空白，`parseInt(" 42")` 抛 NumberFormatException；
 * 2. **接受前导 `+`**：`parseInt("+42")` 是 42；
 * 3. **严格检查范围**：`2147483648` 对 int 越界、`9223372036854775808` 对 long 越界，
 *    都必须抛异常，不能悄悄回绕或返回一个超范围的数。
 *
 * 累加用 BigInt，范围判断才准确；返回时再转成 number（long 超过 2^53 会丢低位，
 * 这是全局表示限制，已在 SPEC 里登记）。
 */
function parseJavaInteger(runtime: Runtime, text: string, radix: number, bits: 8 | 16 | 32 | 64): bigint {
  const invalid = () =>
    throwJava(runtime, "java/lang/NumberFormatException", `不是合法整数：“${text}”（进制 ${radix}）`);
  if (radix < 2 || radix > 36) invalid();
  if (text.length === 0) invalid();

  let index = 0;
  let negative = false;
  if (text.charCodeAt(0) === 0x2d) {
    negative = true;
    index = 1;
  } else if (text.charCodeAt(0) === 0x2b) {
    index = 1;
  }
  if (index >= text.length) invalid();

  const limit = negative ? 1n << BigInt(bits - 1) : (1n << BigInt(bits - 1)) - 1n;
  const radixBig = BigInt(radix);
  let value = 0n;
  for (; index < text.length; index += 1) {
    const digit = digitOf(text.charCodeAt(index));
    if (digit < 0 || digit >= radix) invalid();
    value = value * radixBig + BigInt(digit);
    // 边累加边判上界，避免畸形输入把 BigInt 撑爆
    if (value > limit) invalid();
  }
  return negative ? -value : value;
}

function parseInteger(runtime: Runtime, text: string, radix: number): number {
  return Number(parseJavaInteger(runtime, text, radix, 32)) | 0;
}

function parseLong(runtime: Runtime, text: string, radix: number): number {
  return Number(parseJavaInteger(runtime, text, radix, 64));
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
  const keyOf = (className: string, name: string, descriptor: string) =>
    runtime.staticKey(className, name, descriptor);
  const setDoubleConstant = (className: string, name: string, value: number): void => {
    const [high, low] = doubleBits(value);
    runtime.setStatic(keyOf(className, name, "D"), high);
    runtime.setStatic(`${keyOf(className, name, "D")}$lo`, low);
  };
  const setFloatConstant = (className: string, name: string, value: number): void => {
    runtime.setStaticRaw(keyOf(className, name, "F"), Math.fround(value));
  };
  const setLongConstant = (className: string, name: string, high: number, low: number): void => {
    const key = keyOf(className, name, "J");
    runtime.setStatic(key, high);
    runtime.setStatic(`${key}$lo`, low);
  };

  // 数值类型的公开常量 ------------------------------------------------------
  runtime.setStatic(keyOf("java/lang/Integer", "MIN_VALUE", "I"), -2147483648);
  runtime.setStatic(keyOf("java/lang/Integer", "MAX_VALUE", "I"), 2147483647);
  setLongConstant("java/lang/Long", "MIN_VALUE", -2147483648, 0);
  setLongConstant("java/lang/Long", "MAX_VALUE", 2147483647, 0xffffffff);
  runtime.setStatic(keyOf("java/lang/Byte", "MIN_VALUE", "B"), -128);
  runtime.setStatic(keyOf("java/lang/Byte", "MAX_VALUE", "B"), 127);
  runtime.setStatic(keyOf("java/lang/Short", "MIN_VALUE", "S"), -32768);
  runtime.setStatic(keyOf("java/lang/Short", "MAX_VALUE", "S"), 32767);
  runtime.setStatic(keyOf("java/lang/Character", "MIN_RADIX", "I"), 2);
  runtime.setStatic(keyOf("java/lang/Character", "MAX_RADIX", "I"), 36);
  runtime.setStatic(keyOf("java/lang/Character", "MIN_VALUE", "C"), 0);
  runtime.setStatic(keyOf("java/lang/Character", "MAX_VALUE", "C"), 0xffff);
  setFloatConstant("java/lang/Float", "POSITIVE_INFINITY", Infinity);
  setFloatConstant("java/lang/Float", "NEGATIVE_INFINITY", -Infinity);
  setFloatConstant("java/lang/Float", "NaN", NaN);
  setFloatConstant("java/lang/Float", "MAX_VALUE", 3.4028234663852886e38);
  setFloatConstant("java/lang/Float", "MIN_VALUE", 1.401298464324817e-45);
  setDoubleConstant("java/lang/Double", "POSITIVE_INFINITY", Infinity);
  setDoubleConstant("java/lang/Double", "NEGATIVE_INFINITY", -Infinity);
  setDoubleConstant("java/lang/Double", "NaN", NaN);
  setDoubleConstant("java/lang/Double", "MAX_VALUE", 1.7976931348623157e308);
  setDoubleConstant("java/lang/Double", "MIN_VALUE", 5e-324);

  // Boolean 单例 -------------------------------------------------------------
  const booleanTrue = runtime.allocateObject("java/lang/Boolean");
  runtime.setField(booleanTrue, "__value", 1);
  const booleanFalse = runtime.allocateObject("java/lang/Boolean");
  runtime.setField(booleanFalse, "__value", 0);
  runtime.setStatic(keyOf("java/lang/Boolean", "TRUE", "Ljava/lang/Boolean;"), booleanTrue);
  runtime.setStatic(keyOf("java/lang/Boolean", "FALSE", "Ljava/lang/Boolean;"), booleanFalse);

  // Boolean ---------------------------------------------------------------
  runtime.registerNative("java/lang/Boolean", "<init>", "(Z)V", (runtime_, args) => {
    runtime_.setField(args[0], "__value", args[1] !== 0 ? 1 : 0);
    return undefined;
  });
  runtime.registerNative("java/lang/Boolean", "booleanValue", "()Z", (runtime_, args) =>
    runtime_.getField(args[0], "__value") !== 0 ? 1 : 0,
  );
  runtime.registerNative("java/lang/Boolean", "valueOf", "(Z)Ljava/lang/Boolean;", (_runtime, args) =>
    args[0] !== 0 ? booleanTrue : booleanFalse,
  );
  runtime.registerNative("java/lang/Boolean", "parseBoolean", "(Ljava/lang/String;)Z", (runtime_, args) => {
    // 规范：大小写不敏感地等于 "true" 才为 true；null 返回 false；
    // 不做 trim（" true " 是 false）。
    if (args[0] === 0) return 0;
    return runtime_.stringAt(args[0]).toLowerCase() === "true" ? 1 : 0;
  });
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
  const digitWithRadix = (code: number, radix: number): number => {
    if (radix < 2 || radix > 36) return -1;
    const value = digitOf(code);
    return value >= 0 && value < radix ? value : -1;
  };
  runtime.registerNative("java/lang/Character", "digit", "(CI)I", (_runtime, args) =>
    digitWithRadix(args[0], args[1]),
  );
  runtime.registerNative("java/lang/Character", "toString", "(C)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(String.fromCharCode(args[0])),
  );
  runtime.registerNative("java/lang/Character", "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(String.fromCharCode(runtime_.getField(args[0], "__value"))),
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
    (Number(parseJavaInteger(runtime_, runtime_.stringAt(args[0]), 10, 8)) << 24) >> 24,
  );
  runtime.registerNative("java/lang/Byte", "parseByte", "(Ljava/lang/String;I)B", (runtime_, args) =>
    (Number(parseJavaInteger(runtime_, runtime_.stringAt(args[0]), args[1], 8)) << 24) >> 24,
  );
  runtime.registerNative("java/lang/Byte", "toString", "(B)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(String((args[0] << 24) >> 24)),
  );
  runtime.registerNative("java/lang/Byte", "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(String((runtime_.getField(args[0], "__value") << 24) >> 24)),
  );

  runtime.registerNative("java/lang/Short", "<init>", "(S)V", (runtime_, args) => {
    runtime_.setField(args[0], "__value", (args[1] << 16) >> 16);
    return undefined;
  });
  runtime.registerNative("java/lang/Short", "shortValue", "()S", (runtime_, args) =>
    (runtime_.getField(args[0], "__value") << 16) >> 16,
  );
  runtime.registerNative("java/lang/Short", "parseShort", "(Ljava/lang/String;)S", (runtime_, args) =>
    (Number(parseJavaInteger(runtime_, runtime_.stringAt(args[0]), 10, 16)) << 16) >> 16,
  );
  runtime.registerNative("java/lang/Short", "parseShort", "(Ljava/lang/String;I)S", (runtime_, args) =>
    (Number(parseJavaInteger(runtime_, runtime_.stringAt(args[0]), args[1], 16)) << 16) >> 16,
  );
  runtime.registerNative("java/lang/Short", "toString", "(S)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(String((args[0] << 16) >> 16)),
  );
  runtime.registerNative("java/lang/Short", "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(String((runtime_.getField(args[0], "__value") << 16) >> 16)),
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
  runtime.registerNative("java/lang/Long", "byteValue", "()B", (runtime_, args) =>
    ((runtime_.getField(args[0], "__value") | 0) << 24) >> 24,
  );
  runtime.registerNative("java/lang/Long", "shortValue", "()S", (runtime_, args) => {
    const value = runtime_.getField(args[0], "__value") | 0;
    return (value << 16) >> 16;
  });
  runtime.registerNative("java/lang/Long", "digit", "(CI)I", (_runtime, args) => {
    const radix = args[1];
    if (radix < 2 || radix > 36) return -1;
    const value = digitOf(args[0]);
    return value >= 0 && value < radix ? value : -1;
  });
  runtime.registerNative("java/lang/Long", "parseLong", "(Ljava/lang/String;)J", (runtime_, args) =>
    parseLong(runtime_, runtime_.stringAt(args[0]), 10),
  );
  runtime.registerNative("java/lang/Long", "parseLong", "(Ljava/lang/String;I)J", (runtime_, args) =>
    parseLong(runtime_, runtime_.stringAt(args[0]), args[1]),
  );
  const longBig = (high: number, low: number): bigint =>
    (BigInt(high | 0) << 32n) + BigInt(low >>> 0);
  runtime.registerNative("java/lang/Long", "toString", "(J)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(longBig(args[0], args[1]).toString()),
  );
  /** 把 hi/lo 两个槽拼成精确的 64 位数；超过 2^53 也不会丢低位。 */
  const longOf = (high: number, low: number): bigint =>
    (BigInt(high | 0) << 32n) + BigInt(low >>> 0);

  /** Java 的进制转换：进制不在 2–36 时按 10 处理；负数先取绝对值再拼 "-"。 */
  const withRadix = (value: bigint, radix: number): string => {
    const base = radix >= 2 && radix <= 36 ? radix : 10;
    if (value < 0n) return `-${(-value).toString(base)}`;
    return value.toString(base);
  };

  // ---- 装箱类的数值转换 ----------------------------------------------------
  // CLDC 1.1 里 Integer/Long 各自有 byteValue/shortValue/floatValue/doubleValue，
  // 以及 Integer.digit(char, int)——原先全缺，调用就是「找不到方法」。
  const asByte = (value: number): number => ((value | 0) << 24) >> 24;
  runtime.registerNative("java/lang/Integer", "byteValue", "()B", (runtime_, args) =>
    asByte(runtime_.getField(args[0], "__value")),
  );
  runtime.registerNative("java/lang/Integer", "shortValue", "()S", (runtime_, args) => {
    const value = runtime_.getField(args[0], "__value") | 0;
    return (value << 16) >> 16;
  });
  runtime.registerNative("java/lang/Integer", "longValue", "()J", (runtime_, args) =>
    runtime_.getField(args[0], "__value") | 0,
  );
  runtime.registerNative("java/lang/Integer", "floatValue", "()F", (runtime_, args) =>
    runtime_.getField(args[0], "__value") | 0,
  );
  runtime.registerNative("java/lang/Integer", "doubleValue", "()D", (runtime_, args) =>
    runtime_.getField(args[0], "__value") | 0,
  );

  // Long 的值分两个槽存
  runtime.registerNative("java/lang/Long", "floatValue", "()F", (runtime_, args) =>
    Number(longOf(runtime_.getField(args[0], "__valueHi"), runtime_.getField(args[0], "__value"))),
  );
  runtime.registerNative("java/lang/Long", "doubleValue", "()D", (runtime_, args) =>
    Number(longOf(runtime_.getField(args[0], "__valueHi"), runtime_.getField(args[0], "__value"))),
  );

  /** `Integer.digit(char, int)`：2–36 进制，非法字符与越界进制返回 -1。 */
  runtime.registerNative("java/lang/Integer", "digit", "(CI)I", (_runtime, args) => {
    // 静态方法没有接收者槽：args[0] 就是第一个参数
    const radix = args[1];
    if (radix < 2 || radix > 36) return -1;
    const value = digitOf(args[0]);
    return value >= 0 && value < radix ? value : -1;
  });

  runtime.registerNative("java/lang/Character", "valueOf", "(C)Ljava/lang/Character;", (runtime_, args) => {
    const handle = runtime_.allocateObject("java/lang/Character");
    runtime_.setField(handle, "__value", args[0]);
    return handle;
  });

  // ---- Integer / Long 的进制转换 ------------------------------------------
  // 这几个是 CLDC 1.1 的正式 API，原先完全缺失：调用会得到「找不到方法」。
  runtime.registerNative("java/lang/Integer", "toHexString", "(I)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString((args[0] >>> 0).toString(16)),
  );
  runtime.registerNative("java/lang/Integer", "toOctalString", "(I)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString((args[0] >>> 0).toString(8)),
  );
  runtime.registerNative("java/lang/Integer", "toBinaryString", "(I)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString((args[0] >>> 0).toString(2)),
  );
  runtime.registerNative("java/lang/Integer", "toString", "(II)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(withRadix(BigInt(args[0] | 0), args[1])),
  );
  runtime.registerNative("java/lang/Long", "toHexString", "(J)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(BigInt.asUintN(64, longOf(args[0], args[1])).toString(16)),
  );
  runtime.registerNative("java/lang/Long", "toOctalString", "(J)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(BigInt.asUintN(64, longOf(args[0], args[1])).toString(8)),
  );
  runtime.registerNative("java/lang/Long", "toBinaryString", "(J)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(BigInt.asUintN(64, longOf(args[0], args[1])).toString(2)),
  );
  runtime.registerNative("java/lang/Long", "toString", "(JI)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(withRadix(longOf(args[0], args[1]), args[2])),
  );

  runtime.registerNative(
    "java/lang/Integer",
    "valueOf",
    "(Ljava/lang/String;)Ljava/lang/Integer;",
    (runtime_, args) => {
      // 规范：等价于 parseInt，解析失败抛 NumberFormatException
      const value = parseInteger(runtime_, runtime_.stringAt(args[0]), 10);
      const handle = runtime_.allocateObject("java/lang/Integer");
      runtime_.setField(handle, "__value", value);
      return handle;
    },
  );
  runtime.registerNative(
    "java/lang/Integer",
    "valueOf",
    "(Ljava/lang/String;I)Ljava/lang/Integer;",
    (runtime_, args) => {
      const value = parseInteger(runtime_, runtime_.stringAt(args[0]), args[1]);
      const handle = runtime_.allocateObject("java/lang/Integer");
      runtime_.setField(handle, "__value", value);
      return handle;
    },
  );
  runtime.registerNative("java/lang/Long", "valueOf", "(J)Ljava/lang/Long;", (runtime_, args) => {
    const handle = runtime_.allocateObject("java/lang/Long");
    runtime_.setField(handle, "__valueHi", args[0]);
    runtime_.setField(handle, "__value", args[1]);
    return handle;
  });
  runtime.registerNative("java/lang/Long", "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(
      longBig(
        runtime_.getField(args[0], "__valueHi"),
        runtime_.getField(args[0], "__value"),
      ).toString(),
    ),
  );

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
    // 直接比较 hi/lo 两个字段，避免 JS number 在 2^53 以上丢失低位。
    return runtime_.getField(args[0], "__valueHi") === runtime_.getField(other, "__valueHi") &&
      runtime_.getField(args[0], "__value") === runtime_.getField(other, "__value")
      ? 1
      : 0;
  });
  runtime.registerNative("java/lang/Long", "hashCode", "()I", (runtime_, args) => {
    // 规范：(int)(v ^ (v >>> 32))；同样按原始两个 32 位字计算。
    const high = runtime_.getField(args[0], "__valueHi") | 0;
    const low = runtime_.getField(args[0], "__value") | 0;
    return (high ^ low) | 0;
  });

  // ---- Float --------------------------------------------------------------
  const floatOf = (runtime_: Runtime, handle: number): number =>
    bitsToFloat(runtime_.getField(handle, "__value") | 0);

  runtime.registerNative("java/lang/Float", "<init>", "(F)V", (runtime_, args) => {
    runtime_.setField(args[0], "__value", floatToBits(args[1]));
    return undefined;
  });
  runtime.registerNative("java/lang/Float", "<init>", "(D)V", (runtime_, args) => {
    runtime_.setField(args[0], "__value", floatToBits(bitsToDouble(args[1], args[2])));
    return undefined;
  });
  runtime.registerNative("java/lang/Float", "floatValue", "()F", (runtime_, args) =>
    floatOf(runtime_, args[0]),
  );
  const floatToInt = (value: number): number => {
    // Java 的 float→int 是向零截断；NaN→0，超范围饱和到边界。
    if (Number.isNaN(value)) return 0;
    if (value >= 2147483647) return 2147483647;
    if (value <= -2147483648) return -2147483648;
    return Math.trunc(value) | 0;
  };
  runtime.registerNative("java/lang/Float", "byteValue", "()B", (runtime_, args) =>
    (floatToInt(floatOf(runtime_, args[0])) << 24) >> 24,
  );
  runtime.registerNative("java/lang/Float", "shortValue", "()S", (runtime_, args) =>
    (floatToInt(floatOf(runtime_, args[0])) << 16) >> 16,
  );
  runtime.registerNative("java/lang/Float", "intValue", "()I", (runtime_, args) =>
    floatToInt(floatOf(runtime_, args[0])),
  );
  runtime.registerNative("java/lang/Float", "longValue", "()J", (runtime_, args) => {
    const value = floatOf(runtime_, args[0]);
    if (Number.isNaN(value)) return 0;
    if (value >= 9223372036854775807) return 9223372036854775807;
    if (value <= -9223372036854775808) return -9223372036854775808;
    return Math.trunc(value);
  });
  runtime.registerNative("java/lang/Float", "doubleValue", "()D", (runtime_, args) =>
    floatOf(runtime_, args[0]),
  );
  runtime.registerNative("java/lang/Float", "isNaN", "()Z", (runtime_, args) =>
    Number.isNaN(floatOf(runtime_, args[0])) ? 1 : 0,
  );
  runtime.registerNative("java/lang/Float", "isInfinite", "()Z", (runtime_, args) => {
    const value = floatOf(runtime_, args[0]);
    return value === Infinity || value === -Infinity ? 1 : 0;
  });
  runtime.registerNative("java/lang/Float", "equals", "(Ljava/lang/Object;)Z", (runtime_, args) => {
    const other = args[1];
    if (!sameClass(runtime_, other, "java/lang/Float")) return 0;
    return floatToBits(floatOf(runtime_, args[0])) === floatToBits(floatOf(runtime_, other)) ? 1 : 0;
  });
  runtime.registerNative("java/lang/Float", "hashCode", "()I", (runtime_, args) =>
    floatToBits(floatOf(runtime_, args[0])),
  );
  runtime.registerNative("java/lang/Float", "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(javaFloatString(floatOf(runtime_, args[0]))),
  );
  runtime.registerNative("java/lang/Float", "isNaN", "(F)Z", (_runtime, args) =>
    Number.isNaN(args[0]) ? 1 : 0,
  );
  runtime.registerNative("java/lang/Float", "isInfinite", "(F)Z", (_runtime, args) =>
    args[0] === Infinity || args[0] === -Infinity ? 1 : 0,
  );
  runtime.registerNative("java/lang/Float", "valueOf", "(F)Ljava/lang/Float;", (runtime_, args) => {
    const handle = runtime_.allocateObject("java/lang/Float");
    runtime_.setField(handle, "__value", floatToBits(args[0]));
    return handle;
  });
  runtime.registerNative(
    "java/lang/Float",
    "valueOf",
    "(Ljava/lang/String;)Ljava/lang/Float;",
    (runtime_, args) => {
      const handle = runtime_.allocateObject("java/lang/Float");
      runtime_.setField(handle, "__value", floatToBits(parseJavaFloat(runtime_, runtime_.stringAt(args[0]))));
      return handle;
    },
  );
  runtime.registerNative("java/lang/Float", "parseFloat", "(Ljava/lang/String;)F", (runtime_, args) =>
    parseJavaFloat(runtime_, runtime_.stringAt(args[0])),
  );
  runtime.registerNative("java/lang/Float", "toString", "(F)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(javaFloatString(args[0])),
  );
  runtime.registerNative("java/lang/Float", "floatToIntBits", "(F)I", (_runtime, args) =>
    floatToBits(args[0]),
  );
  runtime.registerNative("java/lang/Float", "intBitsToFloat", "(I)F", (_runtime, args) =>
    bitsToFloat(args[0]),
  );

  // ---- Double -------------------------------------------------------------
  const doubleOf = (runtime_: Runtime, handle: number): number =>
    bitsToDouble(
      runtime_.getField(handle, "__valueHi"),
      runtime_.getField(handle, "__value"),
    );
  const doubleToInt = (value: number): number => {
    if (Number.isNaN(value)) return 0;
    if (value >= 2147483647) return 2147483647;
    if (value <= -2147483648) return -2147483648;
    return Math.trunc(value) | 0;
  };
  runtime.registerNative("java/lang/Double", "<init>", "(D)V", (runtime_, args) => {
    runtime_.setField(args[0], "__valueHi", args[1]);
    runtime_.setField(args[0], "__value", args[2]);
    return undefined;
  });
  runtime.registerNative("java/lang/Double", "doubleValue", "()D", (runtime_, args) =>
    doubleOf(runtime_, args[0]),
  );
  runtime.registerNative("java/lang/Double", "floatValue", "()F", (runtime_, args) =>
    Math.fround(doubleOf(runtime_, args[0])),
  );
  runtime.registerNative("java/lang/Double", "intValue", "()I", (runtime_, args) =>
    doubleToInt(doubleOf(runtime_, args[0])),
  );
  runtime.registerNative("java/lang/Double", "byteValue", "()B", (runtime_, args) =>
    (doubleToInt(doubleOf(runtime_, args[0])) << 24) >> 24,
  );
  runtime.registerNative("java/lang/Double", "shortValue", "()S", (runtime_, args) =>
    (doubleToInt(doubleOf(runtime_, args[0])) << 16) >> 16,
  );
  runtime.registerNative("java/lang/Double", "longValue", "()J", (runtime_, args) => {
    const value = doubleOf(runtime_, args[0]);
    if (Number.isNaN(value)) return 0;
    if (value >= 9223372036854775807) return 9223372036854775807;
    if (value <= -9223372036854775808) return -9223372036854775808;
    return Math.trunc(value);
  });
  runtime.registerNative("java/lang/Double", "isNaN", "()Z", (runtime_, args) =>
    Number.isNaN(doubleOf(runtime_, args[0])) ? 1 : 0,
  );
  runtime.registerNative("java/lang/Double", "isInfinite", "()Z", (runtime_, args) => {
    const value = doubleOf(runtime_, args[0]);
    return value === Infinity || value === -Infinity ? 1 : 0;
  });
  runtime.registerNative("java/lang/Double", "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(javaDoubleString(doubleOf(runtime_, args[0]))),
  );
  runtime.registerNative("java/lang/Double", "hashCode", "()I", (runtime_, args) => {
    const [high, low] = doubleBits(doubleOf(runtime_, args[0]));
    return (high ^ low) | 0;
  });
  runtime.registerNative("java/lang/Double", "equals", "(Ljava/lang/Object;)Z", (runtime_, args) => {
    const other = args[1];
    if (!sameClass(runtime_, other, "java/lang/Double")) return 0;
    const [ah, al] = doubleBits(doubleOf(runtime_, args[0]));
    const [bh, bl] = doubleBits(doubleOf(runtime_, other));
    return ah === bh && al === bl ? 1 : 0;
  });
  runtime.registerNative("java/lang/Double", "isNaN", "(D)Z", (_runtime, args) => {
    const value = bitsToDouble(args[0], args[1]);
    return Number.isNaN(value) ? 1 : 0;
  });
  runtime.registerNative("java/lang/Double", "isInfinite", "(D)Z", (_runtime, args) => {
    const value = bitsToDouble(args[0], args[1]);
    return value === Infinity || value === -Infinity ? 1 : 0;
  });
  runtime.registerNative("java/lang/Double", "valueOf", "(D)Ljava/lang/Double;", (runtime_, args) => {
    const handle = runtime_.allocateObject("java/lang/Double");
    const [high, low] = doubleBits(bitsToDouble(args[0], args[1]));
    runtime_.setField(handle, "__valueHi", high);
    runtime_.setField(handle, "__value", low);
    return handle;
  });
  runtime.registerNative(
    "java/lang/Double",
    "valueOf",
    "(Ljava/lang/String;)Ljava/lang/Double;",
    (runtime_, args) => {
      const handle = runtime_.allocateObject("java/lang/Double");
      const [high, low] = doubleBits(parseJavaDouble(runtime_, runtime_.stringAt(args[0])));
      runtime_.setField(handle, "__valueHi", high);
      runtime_.setField(handle, "__value", low);
      return handle;
    },
  );
  runtime.registerNative("java/lang/Double", "parseDouble", "(Ljava/lang/String;)D", (runtime_, args) =>
    parseJavaDouble(runtime_, runtime_.stringAt(args[0])),
  );
  runtime.registerNative("java/lang/Double", "toString", "(D)Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(javaDoubleString(bitsToDouble(args[0], args[1]))),
  );
  runtime.registerNative("java/lang/Double", "doubleToLongBits", "(D)J", (_runtime, args) => {
    const [high, low] = doubleBits(bitsToDouble(args[0], args[1]));
    return high * 4294967296 + (low >>> 0);
  });
  runtime.registerNative("java/lang/Double", "longBitsToDouble", "(J)D", (_runtime, args) =>
    bitsToDouble(args[0], args[1]),
  );
}
