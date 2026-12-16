# ADR-0012：从 `j2me` 拆出独立的 `jvm` 包，并反转类库装配方向

> 修订：包依赖主方向已由 [ADR-0018](./0018-layer-chain-midp-cldc.md) 统一为
> `j2me → midp → cldc → jvm`（`midp → pal` 为旁路），本文目标依赖图中的旧表述不再作为当前实现依据。

- 状态：**提议**（部分被 ADR-0018 修订）
- 日期：2026-12-14
- 关联：ADR-0002（自研 TS 解释器 + 原生类库）、ADR-0003（显式栈 + 协作调度）、ADR-0018

## 背景

`packages/j2me` 目前同时承担两件事：

| 职责 | 主要文件 | 行数（约） |
| --- | --- | --- |
| **JVM 机制**：类文件解析、字节码解释、堆与栈、线程调度 | `Interpreter.ts`(2284)、`ClassFile.ts`(557)、`Runtime.ts`(429)、`Diagnostics.ts`(103) | ~3400 |
| **CLDC 类库**：`java.lang` / `java.io` / `java.util` / `java.lang.String` 等原生实现 | `core/*.ts` | ~2600 |

这带来三个具体问题：

1. **`Runtime` 反向认识类库。** `Runtime` 的构造函数硬编码装配
   `createCoreClasses()` / `createIoClasses()` / `createUtilClasses()` … 共 8 组类与 9 组原生方法。
   JVM 层因此无法脱离具体类库存在，也就无法拿它跑非 CLDC 的字节码
   （例如纯算法字节码、未来的 MIDP 3.0 类库、或单测里的最小桩类）。

2. **分层边界无法表达。** 现在「JVM 语义」与「Java 标准库语义」混在一个包里，
   修改 `java.io` 的行为与修改字节码语义在同一个变更面上，评审时难以区分
   「这是解释器缺陷」还是「这是类库缺陷」。

3. **ADR-0002 的表述已经不准确。** 它说的是「自研 TS 解释器 + TS 原生类库」，
   但没说这两者的依赖方向；实际实现选择了「解释器认识类库」，
   与通常的「类库注册进解释器」相反。

## 决策

### 1. 新增 `packages/jvm`

只保留与「执行任意 JVM 字节码」有关的能力，**不认识任何 `java.*` 具体类**：

```
packages/jvm/src/
├── ClassFile.ts      类文件解析、常量池、属性
├── ConstantPool.ts   从 ClassFile 拆出的常量池结构（若拆分成本低）
├── Interpreter.ts    字节码执行、帧栈、异常表、让出与恢复
├── Runtime.ts        堆、静态区、对象/数组分配、原生方法注册表
├── Jar.ts            ZIP 解包（纯容器格式，与 CLDC 无关）
├── Diagnostics.ts    结构化诊断
├── DeviceProfile.ts  屏幕/能力档案（纯数据）
└── ClassPath.ts      类查找接口
```

### 2. `Runtime` 改为「接受类库注入」

删除构造函数里 8 组 `create*Classes()` 与 9 组 `register*Natives()` 的硬编码，
改由调用方装配：

```ts
// packages/jvm/src/Runtime.ts
export interface ClassLibrary {
  /** 该库提供的核心类（只读）。 */
  classes(): readonly ClassFile[];
  /** 把原生方法注册进 runtime。 */
  install(runtime: Runtime): void;
}

export class Runtime {
  constructor(libraries: readonly ClassLibrary[] = []) {
    for (const library of libraries) {
      for (const classFile of library.classes()) this.defineCoreClass(classFile);
    }
    for (const library of libraries) library.install(this);
  }
}
```

### 3. 新增 `packages/cldc`（CLDC 1.1 类库）

`core/*` 整体迁入，对外只暴露一个 `classLibrary` 对象：

```ts
// packages/cldc/src/index.ts
export const cldc11: ClassLibrary = {
  classes: () => [
    ...createCoreClasses(), ...createExceptionClasses(), ...createIoClasses(),
    ...createUtilClasses(), ...createThreadClasses(), ...createBoxedClasses(),
    ...createPrintClasses(), ...createTextClasses(),
  ],
  install: (runtime) => {
    registerCoreNatives(runtime); registerStringNatives(runtime);
    registerExceptionNatives(runtime); registerIoNatives(runtime);
    registerUtilNatives(runtime); registerThreadNatives(runtime);
    registerBoxedNatives(runtime); registerPrintNatives(runtime);
    registerTextNatives(runtime);
  },
};
```

### 4. `packages/j2me` 保留为**门面（facade）**

`packages/j2me` 不立刻消失：它重新导出 `jvm` + `cldc`，并提供一个
「装好 CLDC 的 `Runtime`」便捷构造，让 `midp` 与 `apps/web` 的 import 路径不必一次性全改。

```ts
// packages/j2me/src/index.ts（门面）
export * from "@gausszhou/j2me-jvm";
export { cldc11 } from "@gausszhou/j2me-cldc";
/** 兼容入口：等价于 new Runtime([cldc11])。 */
export function createRuntime(): Runtime { return new Runtime([cldc11]); }
```

目标依赖方向：

```
apps/web ──▶ packages/midp ──▶ packages/j2me(facade) ──▶ packages/cldc ──▶ packages/jvm
                                                    └──▶ packages/jvm
```

`packages/jvm` **不得**依赖 `cldc` / `midp` / `apps/web`；
`packages/cldc` **不得**依赖 `midp` / `apps/web`。

## 实施步骤（每步都要能独立通过测试）

| 步 | 内容 | 验证 |
| --- | --- | --- |
| J0 | 建 `packages/jvm`，把 `ClassFile`/`Jar`/`Diagnostics`/`DeviceProfile` 平移过去 | `pnpm typecheck` + 全量测试 |
| J1 | 定义 `ClassLibrary` 接口，`Runtime` 构造函数改为接受注入；`j2me` 门面里传 `cldc11` | 全量测试，行为不变 |
| J2 | 建 `packages/cldc`，`core/*` 迁入，导出 `cldc11` | 全量测试 |
| J3 | `Interpreter` 迁入 `jvm`，`j2me` 改为纯门面 re-export | 全量测试 |
| J4 | 加分层守卫测试：`jvm` 的 import 图里不得出现 `cldc`/`midp` 路径 | 新测试 |

### 分层守卫（防止拆完又长回去）

在 `packages/jvm/test/layering.test.ts` 里扫 `src/**/*.ts` 的 import 语句，
断言不出现 `@gausszhou/j2me-cldc`、`@gausszhou/j2me-midp`、`../../midp`、`../../apps` 等字样。
`packages/cldc` 加同样的守卫，禁止指向 `midp`。这比人工评审可靠。

## 后果

**收益**

- JVM 层可以独立存在：跑纯字节码、写最小桩类做单测、将来换 MIDP 3.0 类库都不必动解释器。
- 明确「解释器缺陷」与「类库缺陷」的归属，评审与回归定位更快。
- `midp` 的依赖面本来就小（只用 `ClassFile`、`ConstantPool`、`diagnostics`、`JavaException`），
  门面能让迁移零打扰。

**代价与风险**

- 一次跨 4 个包的搬迁，改动面大但机械；用「保持 `j2me` 门面」把一次性重构拆成
  5 个可独立验证的小步。
- 包数量从 3 个变 5 个，pnpm workspace 与 CI 的构建图变长。
- `Runtime` 构造签名变化是破坏性的；因为 `j2me` 门面提供 `createRuntime()`，
  外部调用点可以逐步迁移，不强制一次性改完。

## 被否决的备选

1. **不拆包，只在 `j2me` 内部用目录分 `jvm/` 与 `cldc/`。**
   否决理由：目录约定挡不住跨目录 import（`Runtime` 已经证明了这一点），
   没有包边界就没有编译期约束，分层会退回去。
2. **一步到位删除 `packages/j2me`，所有调用点直接改 import。**
   否决理由：改动集中在同一个提交里，出问题难以二分定位；门面的成本几乎为零。
3. **把 `core/` 留在 `j2me`，只把 `Interpreter` 拆出去。**
   否决理由：问题不在 `Interpreter`，而在 `Runtime` 认识具体类库；
   只搬 `Interpreter` 不解决反向依赖。

## 待确认

1. `packages/cldc` 这个名字是否符合命名习惯（备选：`packages/classlib`）。
2. `Jar` 是否属于 JVM 层（当前判断：属于，它是容器格式，与 CLDC 无关）。
3. 迁移期间是否允许 `packages/j2me` 同时 re-export 新旧两套入口（本 ADR 建议允许，并标注废弃）。
