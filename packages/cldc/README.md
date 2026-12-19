# @gausszhou/j2me-cldc

J2ME 模拟器的 **CLDC 1.1 类库**：`java.lang` / `java.io` / `java.util` 的 TypeScript 原生实现。

规范依据是 **JSR-139**（CLDC 1.1），基线是 JSR-30（CLDC 1.0）。
只依赖 `@gausszhou/j2me-jvm`，不认识 MIDP，也不认识屏幕；MIDP 位于本层之上
（依赖链：`j2me → midp → cldc → jvm`）。

## 能力

| 包 | 内容 |
|---|---|
| `java.lang` | `Object`、`String`（含 `regionMatches`、编码转换）、`StringBuffer` / `StringBuilder`、`Math`（含 `round`）、`System`（`arraycopy` / `currentTimeMillis`（读运行时注入时钟）/ `getProperty` / 数组类型检查）、`Runtime`、`Class`（`forName` / 反射查询 / `newInstance`）、`Throwable` 家族与栈轨迹 |
| 装箱类 | `Boolean` `Byte` `Short` `Character` `Integer` `Long`，含 `parseXxx` / `valueOf` / `equals` / `hashCode` / 进制转换与数值转换 |
| `java.io` | `InputStream` / `OutputStream` 及 `ByteArray*` / `Data*Stream`；CLDC 1.1 的字符流 `Reader` / `Writer` / `InputStreamReader` / `OutputStreamWriter`；`PrintStream`；修改版 UTF-8 `readUTF` / `writeUTF` |
| `java.util` | `Hashtable`（按 `equals`/`hashCode` 语义）、`Vector`（边界检查与相等语义）、`Stack`、`Enumeration`、`Random`（与 Java 序列逐位一致）、`Date`、`Calendar`、`TimeZone`、`Timer` / `TimerTask` |
| `java.lang.ref` | `Reference` / `WeakReference`（CLDC 1.1 增补） |
| 线程 | `Thread`（`start` / `run` / `sleep`（按运行时注入时钟等待）/ `join` / `yield` / `interrupt` / `currentThread` / 优先级 / `activeCount` / `exit`）、`Runnable` |
| 编码转换 | `String(byte[], String)` / `getBytes(String)`：支持 `UTF-8`、`ISO-8859-1`（含常见别名）与 `US-ASCII`；未知编码抛 `UnsupportedEncodingException` |

## 快速使用

通常不直接用它，而是用组装好的运行时：

```ts
import { createRuntime } from "@gausszhou/j2me-cldc";

const runtime = createRuntime();   // 等价于 new Runtime([cldc11])
```

要自己组装（例如换成裁剪过的类库）：

```ts
import { Runtime } from "@gausszhou/j2me-jvm";
import { cldc11 } from "@gausszhou/j2me-cldc";

const runtime = new Runtime([cldc11]);
```

## 目录

```
src/
├── CoreClasses.ts / CoreNatives.ts        # Object / String / StringBuffer / Math / System
├── BoxedClasses.ts / BoxedNatives.ts      # 六个装箱类
├── ExceptionClasses.ts / ExceptionNatives.ts
├── IoClasses.ts / IoNatives.ts            # 字节流与 Data 流
├── TextClasses.ts / TextNatives.ts        # CLDC 1.1 的 Reader / Writer
├── UtilClasses.ts / UtilNatives.ts        # Hashtable / Vector / Stack / Random / Date / Calendar / Timer
├── ThreadClasses.ts / ThreadNatives.ts
├── RefClasses.ts / RefNatives.ts          # Reference / WeakReference
├── PrintClasses.ts / PrintNatives.ts      # System.out / System.err
├── format.ts                              # Java 风格数值/字符串格式化
├── errors.ts                              # 抛 Java 异常的统一入口
└── index.ts                               # cldc11 类库装配 + createRuntime
```

类定义与原生实现**成对命名**：`XxxClasses.ts` 声明方法（标 `ACC_NATIVE`），
`XxxNatives.ts` 提供 TS 实现。两边不一致时最容易出现「方法找不到字节码」——
新增方法时记得同时改两处。

## 规范用例

`test/spec/SPEC-cldc11.md` 按 JSR-139 条目列了用例表（含各轮补充与 API 审计记录），
`test/spec/cldc11.test.ts` 逐条落地（当前 120+ 条）。写用例时遵守两条约定：

1. 用例是对规范要求的**改写**，不引用原文；
2. 只断言规范明确要求的行为，实现自由的（`random` 分布、`WeakReference` 回收时机、
   线程调度顺序）不断言。

这套用例与 `scripts/api-spec-gap.mjs` / `api-descriptor-gap.mjs` 的规范扫描一起，
抓出并修复了多批真实缺陷，例如：
- `System.arraycopy` 越界抛的是宿主 `Error`，MIDlet 的 `catch` 接不住；并补上数组协变类型检查；
- `Timer.schedule` 的 long 参数只取高 32 位、周期恒为 0 → **周期任务永不重复**；
- `WeakReference` 完全缺失（CLDC 1.1 增补项）；
- `Integer/Long.parseXxx` 的 trim、前导 `+` 与范围校验偏差；
- 字符串编码参数被忽略、`readUTF` 不校验畸形字节，以及 `StringBuffer` / `Vector` 越界静默夹取；
- `Hashtable` / `Vector` / `Stack` / `Integer` 比较走对象身份而不是 `equals()`。

## 一个必须守住的约定：抛 Java 异常，不是宿主 Error

原生实现出错时**不能** `throw new Error(...)`。JS 错误不会进入 Java 异常表，
`try { ... } catch (IOException e) { ... }` 完全接不住，线上表现是「游戏莫名中断」。
统一用 `errors.ts` 的 `throwJava(runtime, "java/io/EOFException", "...")`。

## 开发

```bash
pnpm --filter @gausszhou/j2me-cldc typecheck
pnpm --filter @gausszhou/j2me-cldc build
pnpm vitest run packages/cldc
```

## 已知限制

- 没有垃圾回收，`WeakReference` 是「强引用 + 显式 `clear()`」（规范允许实现自由决定清除时机）；
- 没有 `java.util.Collections` 框架（CLDC 本来就没有）；
- `Calendar` 只做本地时区的基本字段换算，夏令时依赖宿主时区库；
- `Math.round(double)` 在超出 `long` 范围时只保证饱和方向，低位受 JS 双精度限制；
- `long` 的内部算术用 JS `number`，超过 2⁵³ 的值会损失低位精度；`parseLong` / `Long.toString` 等解析与格式化路径使用 BigInt 保证精确；
- 编码只支持 `UTF-8`、`ISO-8859-1` / `US-ASCII`，默认编码为 `UTF-8`（规范允许平台默认由实现决定）；
  其他编码（如 `GBK`）抛 `UnsupportedEncodingException`；
- `RecordStore` 不在本包（属于 MIDP 的 RMS）。

## 相关文档

- [SPEC-cldc11.md](test/spec/SPEC-cldc11.md)：CLDC 1.1 规范用例表
- [ADR-0007](../../docs/adr/0007-long-representation-hi-lo.md)：long 的 hi/lo 双槽表示
- [ADR-0008](../../docs/adr/0008-float-double-representation.md)：float / double 的位模式表示
- [ADR-0012](../../docs/adr/0012-split-jvm-package.md)：类库与内核的拆分
- [ADR-0018](../../docs/adr/0018-layer-chain-midp-cldc.md)：`j2me → midp → cldc → jvm` 依赖主链
