/**
 * 浮点数转字符串：对齐 `Double.toString` / `Float.toString`。
 *
 * 为什么不能直接用 `String(value)`：JS 与 Java 的格式规则不同，差别很显眼——
 *
 * | 值 | Java | JS |
 * |---|---|---|
 * | 1.0 | `1.0` | `1` |
 * | 1e7 | `1.0E7` | `10000000` |
 * | 1e-4 | `1.0E-4` | `0.0001` |
 * | -0.0 | `-0.0` | `0` |
 * | NaN | `NaN` | `NaN` |
 *
 * 游戏把分数、坐标、属性值显示在界面上时走的就是这条路径
 * （`String.valueOf(float)`、`StringBuffer.append(float)`），
 * 格式不一致会让画面出现「1」而不是「1.0」这种可见差异。
 *
 * Java 的规则：
 * - 十进制写法用于 `1e-3 ≤ |v| < 1e7`，且小数部分至少一位（整数也写成 `1.0`）；
 * - 其余用科学计数法：一位整数 + 至少一位小数 + `E` + 十进制指数（无 `+` 号）；
 * - NaN / Infinity / -Infinity 用字面量；负零保留符号。
 */

/** 把「数字串 + 指数」重排成 Java 的格式。 */
function formatJava(shortest: string, negative: boolean): string {
  const [mantissa, expText] = shortest.split("e");
  const exp = expText ? Number(expText) : 0;
  const [intPart, fracPart = ""] = mantissa!.split(".");
  const combined = `${intPart}${fracPart}`;
  const stripped = combined.replace(/^0+/, "");
  if (stripped === "") return negative ? "-0.0" : "0.0";

  const leadingZeros = combined.length - stripped.length;
  const digits = stripped.replace(/0+$/, "") || "0";
  // 首位有效数字的位权：value = d1.d2…dn × 10^k
  const k = intPart!.length - 1 + exp - leadingZeros;
  const sign = negative ? "-" : "";

  if (k >= -3 && k < 7) {
    if (k >= 0) {
      const head = digits.length <= k + 1 ? digits + "0".repeat(k + 1 - digits.length) : digits.slice(0, k + 1);
      const tail = digits.length <= k + 1 ? "" : digits.slice(k + 1);
      return `${sign}${head}.${tail === "" ? "0" : tail}`;
    }
    return `${sign}0.${"0".repeat(-k - 1)}${digits}`;
  }

  const head = digits.length === 1 ? `${digits}.0` : `${digits[0]}.${digits.slice(1)}`;
  return `${sign}${head}E${k}`;
}

/** `Double.toString`。 */
export function javaDoubleString(value: number): string {
  if (Number.isNaN(value)) return "NaN";
  if (value === Infinity) return "Infinity";
  if (value === -Infinity) return "-Infinity";
  const negative = value < 0 || Object.is(value, -0);
  const abs = Math.abs(value);
  if (abs === 0) return negative ? "-0.0" : "0.0";
  // JS 的 toString 已经是「能往返的最短十进制」，与 Java 的有效数字一致，
  // 差别只在排版，因此直接拿它的数字再按 Java 规则重排。
  return formatJava(abs.toString(), negative);
}

/** 能往返回同一个 float32 的最短十进制。 */
function shortestFloat(value: number): string {
  for (let precision = 1; precision <= 9; precision += 1) {
    const candidate = Number(value.toPrecision(precision));
    if (Math.fround(candidate) === Math.fround(value)) return candidate.toString();
  }
  return value.toString();
}

/** `Float.toString`。 */
export function javaFloatString(value: number): string {
  const single = Math.fround(value);
  if (Number.isNaN(single)) return "NaN";
  if (single === Infinity) return "Infinity";
  if (single === -Infinity) return "-Infinity";
  const negative = single < 0 || Object.is(single, -0);
  const abs = Math.abs(single);
  if (abs === 0) return negative ? "-0.0" : "0.0";
  return formatJava(shortestFloat(abs), negative);
}
