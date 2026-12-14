#!/usr/bin/env node
/**
 * 规范 API 缺口扫描：把 JSR-139 / JSR-118 的类方法清单，与我们的 `coreClass` 声明做差集。
 *
 *   node scripts/api-spec-gap.mjs [--spec cldc|midp] [--refresh] [--class java/util/Vector]
 *
 * 和 `api-gap.mjs` 的区别：
 *
 *   - `api-gap.mjs` 扫描**样本游戏实际调用的** API —— 只能发现「游戏用了但我们没有」；
 *   - 本脚本对着**规范文档**扫 —— 能发现「规范里有、游戏没调用、我们也没实现」的方法。
 *
 * 后者不是纸上谈兵：`Integer.toHexString`、`Vector.firstElement`、
 * `java.util.NoSuchElementException` 都是这么找出来的，它们平时不响，
 * 一旦某款游戏用到就是「找不到方法」。
 *
 * Javadoc 页面缓存到 `.tmp/api-spec/`，离线时可复用；`--refresh` 强制重下。
 * 下载走 `curl`，因此会读取 `http_proxy` / `https_proxy` 环境变量。
 *
 * **没有接进 CI**：它依赖 docs.oracle.com 的可用性，网络抖动会让流水线无故变红。
 * 要当守卫用也很简单——把 `pnpm api:spec-gap` 加进 CI 即可，退出码已经分好：
 * 0 = 无缺口、1 = 有缺口、2 = 文档没抓到（结论不完整）。
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const CACHE = join(ROOT, ".tmp", "api-spec");

const BASES = {
  cldc: "https://docs.oracle.com/javame/config/cldc/ref-impl/cldc1.1/jsr139/",
  midp: "https://docs.oracle.com/javame/config/cldc/ref-impl/midp2.0/jsr118/",
};

/** 关注度高的类；`--class` 可单独指定。 */
const CLDC_CLASSES = [
  "java/lang/String", "java/lang/StringBuffer", "java/lang/Integer", "java/lang/Long",
  "java/lang/Math", "java/lang/Thread", "java/lang/System", "java/lang/Character",
  "java/lang/Class", "java/lang/Throwable", "java/lang/Runtime",
  "java/util/Vector", "java/util/Hashtable", "java/util/Stack", "java/util/Random",
  "java/util/Calendar", "java/util/Date", "java/util/TimeZone",
  "java/io/DataInputStream", "java/io/DataOutputStream", "java/io/ByteArrayOutputStream",
  "java/io/InputStream", "java/io/OutputStream", "java/io/PrintStream",
];

/** MIDP 2.0 里游戏最常碰的类。 */
const MIDP_CLASSES = [
  "javax/microedition/lcdui/Canvas", "javax/microedition/lcdui/Graphics",
  "javax/microedition/lcdui/Display", "javax/microedition/lcdui/Displayable",
  "javax/microedition/lcdui/Image", "javax/microedition/lcdui/Font",
  "javax/microedition/lcdui/List", "javax/microedition/lcdui/TextBox",
  "javax/microedition/lcdui/Form", "javax/microedition/lcdui/Alert",
  "javax/microedition/lcdui/Command", "javax/microedition/lcdui/Ticker",
  "javax/microedition/rms/RecordStore",
  "javax/microedition/media/Player", "javax/microedition/media/Manager",
  "javax/microedition/io/Connector",
  "javax/microedition/midlet/MIDlet",
  // MIDP 2.0 的游戏包
  "javax/microedition/lcdui/game/GameCanvas",
  "javax/microedition/lcdui/game/Layer",
  "javax/microedition/lcdui/game/Sprite",
  "javax/microedition/lcdui/game/TiledLayer",
  "javax/microedition/lcdui/game/LayerManager",
];

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const spec = option("spec", "cldc");
const refresh = args.includes("--refresh");
const only = option("class", "");

/** 这些方法从父类继承，类自己的方法表里没有是正常的。 */
const INHERITED = new Set([
  "getClass", "equals", "hashCode", "toString", "notify", "notifyAll", "wait", "clone", "finalize",
]);

/** Javadoc 的「See Also」链接会把别的类的方法带进来，按类名排除。 */
const FALSE_POSITIVES = new Map([
  // Javadoc 的「See Also」会把别的类的方法带进来
  ["java/lang/String", new Set(["append"])],
  ["java/util/Random", new Set(["currentTimeMillis"])],
  ["java/util/Calendar", new Set(["getDefault"])],
  ["java/lang/System", new Set(["println"])],
  // 监听器接口的方法由应用实现
  ["javax/microedition/lcdui/Command", new Set(["commandAction"])],
  ["javax/microedition/lcdui/Ticker", new Set(["setTicker"])],
  // See Also 把 Display / Font / Class 的方法带进了 Image
  [
    "javax/microedition/lcdui/Image",
    new Set(["getDefaultFont", "getResourceAsStream", "numAlphaLevels"]),
  ],
  // See Also 带进了 Font 的方法
  ["javax/microedition/lcdui/game/GameCanvas", new Set(["getDefaultFont"])],
  // Canvas 的 See Also 带进了 Display / Font 的方法
  [
    "javax/microedition/lcdui/Canvas",
    new Set(["callSerially", "getDefaultFont"]),
  ],
  // Display 的 See Also 带进了 Displayable / Canvas 的生命周期方法
  [
    "javax/microedition/lcdui/Display",
    new Set(["hideNotify", "showNotify", "isShown"]),
  ],
  // ItemStateListener 的方法由应用实现
  ["javax/microedition/lcdui/Form", new Set(["itemStateChanged"])],
  // Graphics 的 See Also 会把 Image / Canvas / Font 的方法带进来
  [
    "javax/microedition/lcdui/Graphics",
    new Set(["getGraphics", "getHeight", "getWidth", "getRGB", "paint", "stringWidth"]),
  ],
  ["java/util/Date", new Set(["currentTimeMillis"])],
  ["java/io/PrintStream", new Set(["valueOf"])],
  ["java/io/DataInputStream", new Set(["intBitsToFloat", "longBitsToDouble"])],
  ["java/io/DataOutputStream", new Set(["doubleToLongBits", "floatToIntBits"])],
  // protected 方法：游戏代码调不到，不必实现
  //   Hashtable.rehash / Calendar.computeFields / Calendar.computeTime
  ["java/util/Hashtable", new Set(["rehash"])],
  ["java/util/Calendar", new Set(["computeFields", "computeTime", "getDefault"])],
]);

/**
 * 解析 `const GRAPHICS = "javax/microedition/lcdui/Graphics"` 这类常量。
 *
 * MIDP 的类用 `classDef(GRAPHICS, …)` 声明，类名放在常量里，
 * 正则直接看 `classDef("…"` 是抓不到的。
 */
function classConstants() {
  const map = new Map();
  const files = [];
  for (const dir of ["packages/cldc/src", "packages/midp/src"]) {
    const full = join(ROOT, dir);
    for (const name of readdirSync(full)) if (name.endsWith(".ts")) files.push(join(full, name));
  }
  for (const file of files) {
    for (const match of readFileSync(file, "utf8").matchAll(
      /const\s+([A-Z][A-Z0-9_]*)\s*=\s*"(javax?\/[^"]+)"/g,
    )) {
      map.set(match[1], match[2]);
    }
  }
  return map;
}

/** 类名 → 方法名 → 我们的重载数量。 */
const overloadCounts = new Map();

/** 从源码里统计每个类声明了哪些方法。 */
function declaredMethods() {
  const map = new Map();
  const files = [];
  for (const dir of ["packages/cldc/src", "packages/midp/src"]) {
    const full = join(ROOT, dir);
    for (const name of readdirSync(full)) if (name.endsWith(".ts")) files.push(join(full, name));
  }
  const constants = classConstants();
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const declarations = [
      ...text.matchAll(/coreClass\(\s*"([^"]+)"/g),
      ...[...text.matchAll(/new ClassFile\(\s*([A-Z][A-Z0-9_]*)\s*,/g)]
        .filter((match) => constants.has(match[1]))
        .map((match) => {
          const className = constants.get(match[1]);
          // new ClassFile(…) 里第一个数组是 interfaces，方法表在 methods: 之后
          return { 0: match[0], 1: className, index: match.index, raw: true };
        }),
      ...[...text.matchAll(/classDef\(\s*([A-Z][A-Z0-9_]*)\s*,/g)]
        .filter((match) => constants.has(match[1]))
        .map((match) => {
          const className = constants.get(match[1]);
          return { 0: match[0], 1: className, index: match.index };
        }),
    ];
    for (const match of declarations) {
      const className = match[1];
      // 方法表是 coreClass 的第一个数组参数。扫描时要跳过字符串字面量，
      // 否则描述符里的 "([B)V" 会被当成数组开始。
      let depth = 0;
      let i = match.index + match[0].length;
      if (match.raw) {
        const methodsAt = text.indexOf("methods:", i);
        if (methodsAt >= 0) i = methodsAt;
      }
      let start = -1;
      let end = -1;
      let inString = false;
      let quote = "";
      for (; i < text.length; i += 1) {
        const ch = text[i];
        if (inString) {
          if (ch === "\\") { i += 1; continue; }
          if (ch === quote) inString = false;
          continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") { inString = true; quote = ch; continue; }
        if (ch === "[") { if (depth === 0) start = i; depth += 1; }
        else if (ch === "]") { depth -= 1; if (depth === 0) { end = i; break; } }
      }
      if (start < 0 || end < 0) continue;
      const block = text.slice(start, end);
      // abstractMethod 是**留给游戏实现**的（Canvas.paint、MIDlet.startApp、
      // CommandListener.commandAction…），规范里有、我们不实现是正常的。
      const names = new Set([
        ...[...block.matchAll(/nativeMethod\(\s*"([^"]+)"/g)].map((m) => m[1]),
        ...[...block.matchAll(/abstractMethod\(\s*"([^"]+)"/g)].map((m) => m[1]),
        // 有些类（Connector）直接构造 MethodInfo 对象，用 `name: "open"` 的写法
        ...[...block.matchAll(/name:\s*"([a-zA-Z_][a-zA-Z0-9_]*)"/g)].map((m) => m[1]),
      ]);
      // 同名方法的重载数量：`String.valueOf` 少一个 `char[]` 版本时，
      // 只比方法名的检查会完全看不见。
      const overloads = new Map();
      for (const name of names) {
        const nativeish = block.matchAll(new RegExp(`(?:nativeMethod|abstractMethod)\\(\\s*"${name}"`, "g"));
        const rawish = block.matchAll(new RegExp(`name:\\s*"${name}"`, "g"));
        const count = [...nativeish].length + [...rawish].length;
        overloads.set(name, Math.max(1, count));
      }
      if (!overloadCounts.has(className)) overloadCounts.set(className, new Map());
      const merged = overloadCounts.get(className);
      for (const [name, count] of overloads) {
        merged.set(name, Math.max(merged.get(name) ?? 0, count));
      }
      if (!map.has(className)) map.set(className, new Set());
      for (const name of names) map.get(className).add(name);
    }
  }
  return map;
}

/** 类名 → 父类名，用于把继承来的方法算作「已有」。 */
function superClasses() {
  const map = new Map();
  const files = [];
  for (const dir of ["packages/cldc/src", "packages/midp/src"]) {
    const full = join(ROOT, dir);
    for (const name of readdirSync(full)) if (name.endsWith(".ts")) files.push(join(full, name));
  }
  const constants = classConstants();
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/coreClass\(\s*"([^"]+)",\s*(?:"([^"]+)"|null)/g)) {
      map.set(match[1], match[2] ?? null);
    }
    // MIDP 用 classDef(常量, 父类常量或字面量, …)：父类也可能是个常量
    // 第二个参数可能是字面量、常量，也可能是 `canvasClass.name` 这类表达式，
    // 所以先粗匹配到逗号，再分类解析。
    for (const match of text.matchAll(/classDef\(\s*([A-Z][A-Z0-9_]*)\s*,\s*([^,)]+?)\s*,/g)) {
      const className = constants.get(match[1]);
      if (!className) continue;
      const raw = (match[2] ?? "").trim();
      const literal = /^"([^"]+)"$/.exec(raw)?.[1];
      let superName = literal ?? (raw === "null" ? null : (constants.get(raw) ?? null));
      if (!superName) {
        // 父类写成表达式（例如 GameCanvas 的 `canvasClass.name`）时，
        // 允许源码用 `// super: 类名` 注释说明，避免扫描器把它当成「无父类」。
        // 注解既可写在 classDef 之前（更常见），也可写在之后
        const around = text.slice(Math.max(0, match.index - 240), match.index + 240);
        const annotated = /\/\/\s*super:\s*([a-z][\w/]+)/.exec(around);
        if (annotated) superName = annotated[1] ?? null;
      }
      map.set(className, superName);
    }
  }
  return map;
}

/** 这类方法由父类继承而来，子类方法表里没有是正常的。 */
function inheritedMethods(className, declared, supers) {
  const out = new Set();
  let current = supers.get(className);
  while (current) {
    for (const name of declared.get(current) ?? []) out.add(name);
    current = supers.get(current);
  }
  return out;
}

/** `javax/*` 查 MIDP 文档，其余查 CLDC。缓存按来源分目录，避免拿 404 页当答案。 */
function sourceOf(className) {
  return className.startsWith("javax/") ? "midp" : "cldc";
}

function specPage(className) {
  const source = sourceOf(className);
  const cached = join(CACHE, `${source}_${className.replace(/\//g, "_")}.html`);
  if (existsSync(cached) && !refresh) return readFileSync(cached, "utf8");
  mkdirSync(CACHE, { recursive: true });
  // 代理偶尔抽风（curl 退出码 56），重试一次再放弃；抓不到就跳过这个类，
  // 不要因为一次网络抖动让整份报告失败。
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      execFileSync("curl", [
        "-s", "--max-time", "40", "--retry", "1",
        `${BASES[source]}${className}.html`,
        "-o", cached,
      ]);
      if (existsSync(cached)) {
        const html = readFileSync(cached, "utf8");
        // 抓不到时 curl 仍会留下一个空/错误页；当成「没有缺口」是最糟的结果——
        // 必须显式区分「页面确实没有方法」与「页面根本没抓到」。
        if (html.length > 2000 && /<html/i.test(html)) return html;
      }
    } catch {
      // 落到下一轮重试
    }
  }
  return "";
}

const simpleClassNameCheck = "class"; // 占位，实际判断在循环里用类名
const ours = declaredMethods();
const supers = superClasses();
const classes = only ? [only] : [...CLDC_CLASSES, ...MIDP_CLASSES];
const rows = [];

for (const className of classes) {
  const html = specPage(className);
  if (!html) { rows.push([className, null, []]); continue; }
  if (!html.includes(simpleClassNameCheck)) { rows.push([className, null, []]); continue; }
  const simple = className.split("/").pop();
  const specMethods = new Set();
  // 老版 javadoc（MIDP 2.0）用大写的 <A HREF="…#name(int)">，新版是小写 href
  /** 锚点是否指向本类（排除 Character.toLowerCase(char) 这类跨类 See Also）。 */
  // href 已经去掉了 `#方法名` 部分，这里只比较文件名
  const ownAnchor = (href) => {
    if (href === "" || href.startsWith("#")) return true;
    const file = href.slice(href.lastIndexOf("/") + 1);
    return file === `${simple}.html`;
  };

  for (const match of html.matchAll(/href="([^"]*)#([a-zA-Z_][a-zA-Z0-9_]*)\(/gi)) {
    const [, href, name] = match;
    if (!ownAnchor(href)) continue;
    if (name === simple || INHERITED.has(name)) continue;
    if (FALSE_POSITIVES.get(className)?.has(name)) continue;
    specMethods.add(name);
  }
  const mine = ours.get(className) ?? new Set();
  const inherited = inheritedMethods(className, ours, supers);
  const available = new Set([...mine, ...inherited]);
  const missing = [...specMethods].filter((name) => !available.has(name)).sort();

  // 规范里的重载数 vs 我们的重载数
  const specOverloads = new Map();
  for (const match of html.matchAll(/href="([^"]*)#([a-zA-Z_][a-zA-Z0-9_]*)\(([^)]*)\)/gi)) {
    const [, href, name, params] = match;
    if (!ownAnchor(href)) continue;
    if (INHERITED.has(name) || FALSE_POSITIVES.get(className)?.has(name)) continue;
    if (!specOverloads.has(name)) specOverloads.set(name, new Set());
    specOverloads.get(name).add(params);
  }
  const oursCounts = overloadCounts.get(className) ?? new Map();
  if (process.env.DEBUG_OVERLOAD) {
    console.error(`[debug] ${className}: spec 重载组=${specOverloads.size} 我方=${JSON.stringify([...oursCounts].slice(0, 4))}`);
  }
  const fewOverloads = [];
  for (const [name, signatures] of specOverloads) {
    if (!available.has(name)) continue; // 整个方法都缺，上面已经报过
    // 继承来的方法不归这个类管，别拿子类的 0 去比规范的 1
    if (!mine.has(name)) continue;
    const expected = signatures.size;
    const actual = oursCounts.get(name) ?? 0;
    if (process.env.DEBUG_OVERLOAD === "2") {
      console.error(`  [cmp] ${className}.${name}: spec=${expected} ${JSON.stringify([...signatures])} ours=${actual}`);
    }
    if (expected > actual) fewOverloads.push(`${name}（规范 ${expected} 个重载，我们 ${actual} 个）`);
  }

  rows.push([className, specMethods, missing, fewOverloads.sort()]);
}

let total = 0;
let failures = 0;
for (const [className, specMethods, missing, fewOverloads] of rows) {
  if (specMethods === null) {
    failures += 1;
    console.log(`${className}: 抓取失败（检查代理或用 --refresh）`);
    continue;
  }
  if (missing.length === 0 && (fewOverloads?.length ?? 0) === 0) continue;
  total += missing.length;
  if (missing.length > 0) {
    console.log(`${className}（规范 ${specMethods.size} 个方法，缺 ${missing.length}）`);
    console.log(`  ${missing.join(", ")}`);
  }
  for (const line of fewOverloads ?? []) {
    total += 1;
    console.log(`${className}：⚠ 重载不足 — ${line}`);
  }
}
if (failures > 0) {
  console.log(`\n${failures} 个类没抓到文档，结论不完整`);
  process.exit(2);
}
console.log(total === 0 ? "\n✅ 关注的类没有缺口" : `\n合计缺失 ${total} 个方法`);
process.exit(total === 0 ? 0 : 1);
