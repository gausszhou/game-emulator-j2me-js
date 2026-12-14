# @gausszhou/j2me

J2ME 模拟器的**无头核心**：ZIP/JAR 解析、class 文件解析、字节码解释器、核心类库与协作调度。
不依赖 DOM，可以在 Node、Worker 或浏览器里直接实例化；渲染与宿主交互全部留给上层。

## 能力

| 模块 | 内容 |
|---|---|
| 容器 | ZIP（stored / deflate）、CRC32、raw inflate、manifest 属性（大小写不敏感） |
| class 文件 | 版本 45–52、常量池、字段/方法/异常表、`StackMapTable`；不信任 StackMap 内容 |
| 解释器 | 显式帧栈；整数 / long（hi/lo 双槽）算术与位运算、数组、对象、字段、虚分派/接口、`athrow` 异常表、原生方法抛 Java 异常 |
| 线程 | `Thread.start` 进入独立帧栈，`runSlice(budget)` 轮转；`sleep` / `join` / `isAlive` / `interrupt` 基本语义 |
| 核心类库 | `Object` / `Class` / `System`（含 `out`、`getProperty`）/ `Math` / `String` / `StringBuffer` / 装箱类 / `Throwable` 家族 / `java.io` 字节流 / `Vector` / `Stack` / `Random` / `Thread` |

## 快速使用

```ts
import { Interpreter, Jar, Runtime, Suite } from "@gausszhou/j2me";

const suite = Suite.fromJar(new Jar(jarBytes));
const runtime = new Runtime();
runtime.loadSuite(suite);          // 注册 JAR 里的所有类
runtime.setOutputHandler(console.log); // 可选：System.out

const vm = new Interpreter(runtime);
const midlet = vm.newInstance(suite.midlets[0].className, "()V");
vm.invokeVirtual(midlet, "startApp", "()V");
```

没有 MIDP 层时，`MIDlet` / `Canvas` 等父类不存在；纯核心场景（工具类、算法）可以直接
`defineClass` 后 `invokeStatic`。MIDP 绑定见 [`@gausszhou/midp`](../midp/README.md)。

## 目录

```
src/
├── Jar.ts / util/inflate.ts / util/crc32.ts   # ZIP 与压缩
├── ClassFile.ts / ClassPath.ts                # class 解析与套件类路径
├── Runtime.ts                                 # 类注册表、堆、原生方法、静态字段
├── Interpreter.ts                             # 字节码解释器与线程帧栈
├── Scheduler.ts                               # 宿主节拍骨架（线程调度在 Interpreter 内）
├── midlet/Suite.ts                            # manifest / MIDlet 描述
└── core/                                      # java.lang / java.io / java.util 原生实现
```

## 开发

```bash
pnpm --filter @gausszhou/j2me typecheck
pnpm --filter @gausszhou/j2me build
pnpm test            # 根目录，跑全部包的 Vitest
pnpm bench           # 五类解释器基准（数字见根 README）
```

## 设计约束

- 不递归进 JS 栈：每次 Java 调用压入显式帧（[ADR-0003](../../docs/adr/0003-explicit-stack-cooperative-scheduling.md)）；
- 原生方法是叶子函数，不回调 Java；需要抛异常时用 `JavaException`；
- `long` 用 hi/lo 双槽，保留 JVM 布局，精度边界见 [ADR-0007](../../docs/adr/0007-long-representation-hi-lo.md)；
- 预校验 class 只信任结构，不信任 `StackMap`（[ADR-0004](../../docs/adr/0004-trust-preverified-structural-check.md)）。

## 已知限制

- 未实现 `float` / `double` 语义、`jsr` / `ret`、`invokedynamic`；
- `long` 超过 2⁵³ 的乘法和超大常量会损失精度；
- 类库按首批目标裁剪，`java.util.Hashtable`、`java.io.Reader/Writer` 等仍缺失；
- 线程调度是协作式单线程，没有真正的抢占与监视器。
