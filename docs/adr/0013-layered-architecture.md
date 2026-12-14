# ADR-0013：按依赖断裂点划分包边界（参考 L0–L6，不做 1:1 对齐）

- 状态：**提议**
- 日期：2026-12-14
- 关联：ADR-0012（`jvm` 拆分的具体步骤）、ADR-0001（范围）、ADR-0011（Vue 宿主）

## 背景

评审时提出了一套分层参考：L0 宿主 / L1 PAL / L2 JVM / L3 类库 / L4 可选包与厂商 /
L5 应用容器 / L6 工具调试。

它是**功能分类**——按「这块东西是干什么的」组织。这种分法便于沟通，
但直接映射成 7 个包会与本仓库的实际情况冲突。本 ADR 记录参考后的取舍，
以及最终采用的划分判据。

## 判据

> **只有同时满足三条，才值得为它拆一个包：**
> 1. 两个模块之间存在需要**强制约束**的依赖方向；
> 2. 违反它**已经或必然**产生真实缺陷；
> 3. 有测试能守住这条边界。

功能分类不满足第 2 条：把 `Jar` 放进 L5 并不会制造 bug，只是位置不美观。
按这把尺子，L0–L6 里大部分条目**不值得拆包**，只有三处值得。

## 必须拆的三个边界

### 1. `packages/jvm` —— JVM 核心

**根因**：`Runtime` 构造函数硬编码 import 8 组 CLDC 类库与 9 组原生方法
（拆分前的 `Runtime.ts` 第 2–18 行）。

**已造成的缺陷**：解释器无法脱离 CLDC 存在。想跑纯字节码、或写只含最小桩类的
单测都做不到——一 `new Runtime()` 就拖着整个 `java.io` / `java.util`。

### 2. `packages/cldc` —— CLDC 类库

**根因**：`java.*` 的原生实现与字节码语义混在同一包。

**已造成的缺陷**：`midp` 只用到 4 个符号（`ClassFile`、`ConstantPool`、
`diagnostics`、`JavaException`），却被迫依赖整个 `j2me` 包（含全部类库实现）。
依赖面与实际需求严重不匹配，替换类库时会牵连上层。

### 3. `packages/pal` —— 平台抽象

**根因**：`AudioOutput`、`RmsStorage` 两个平台接口定义在 L3（`midp/src/Media.ts`、
`Rms.ts`）里，由 L0（`apps/web`）实现。

**已造成的缺陷**：宿主想在 Node 里提供音频/存储，必须依赖整个 `@gausszhou/midp`
才能拿到接口类型。平台契约被类库层持有。

渲染契约已经是对的，本 ADR 把它正式确认：核心与宿主之间用 **RGBA 像素数组**
（`Surface`）传递画面，不把绘制调用回调给宿主。取舍是零拷贝、宿主可自选
Canvas2D / WebGL，代价是宿主拿不到矢量语义。

## 明确不拆的条目

| 参考分层 | 处置 | 理由 |
| --- | --- | --- |
| **L5 应用容器** | 移入 `jvm/src/zip/`、`jvm/src/manifest/` 子目录，**不建包** | `Jar`(225 行)、`Attributes`、`Suite` 是纯数据解析，无状态、只依赖 `util` 与 `ClassFile`。而 `MIDlet` 生命周期属 `javax.microedition.midlet`，本就在 `midp`。拆成独立包会让 `startApp()` 的调用跨两个包，制造新耦合 |
| **L4 可选包与厂商** | `midp/src/vendor/` 子目录，**不建包** | 目前只有 `Vendor.ts` 一个文件。单独成包是空包摆拍，颗粒度不足 |
| **L6 工具与调试** | 不建包，**也不算一层** | 反汇编/性能/崩溃恢复是开发期旁路，不参与运行时依赖链。把它画进层次图会让「tools 依赖谁」失去约束力。诊断留 `Diagnostics.ts`，验收脚手架留 `scripts/` |
| L1 内的 Network / Timer 细分 | 不拆子目录 | PAL 一个包放接口即可，约 150 行；Network 按 ADR-0001 不在范围，只留形状 |

## 新的分层总览：5 层

参考的 L0–L6 是 7 层。收敛成 5 层，合并的依据是「这两层之间是否存在需要约束的依赖方向」：
原 L5 应用容器的**类装载**部分并入 L2（装载套件是装载类的前置，`ClassPath` 消费它），
生命周期部分并入 L4；原 L6 工具调试**不占层**（旁路，见下）。

```
┌──────────────────────────────────────────────────────────────────┐
│ L4 应用与生命周期层                                                │
│    MIDlet 生命周期 · 启动/暂停/销毁编排 · 套件选择                  │
│    落点：packages/midp（javax.microedition.midlet）+ apps/web 编排  │
├──────────────────────────────────────────────────────────────────┤
│ L3 Java 类库层                                                     │
│    packages/cldc              packages/midp                        │
│    java.lang / io / util      javax.microedition.*（lcdui/rms/…）  │
│    （厂商垫片放 midp/src/vendor/，不另立层）                        │
├──────────────────────────────────────────────────────────────────┤
│ L2 虚拟机核心层                                                    │
│    字节码解释 · 对象模型 · 异常 · 线程调度 · 原生方法注册           │
│    类装载：ClassPath · JAR/ZIP 解包 · Manifest · Suite             │
│    落点：packages/jvm                                              │
├──────────────────────────────────────────────────────────────────┤
│ L1 平台抽象层 PAL                                                  │
│    Graphics / Audio / Storage / Timer / Device 接口                │
│    画面契约：RGBA 像素数组（Surface），不做逐绘制调用回调           │
│    落点：packages/pal                                              │
├──────────────────────────────────────────────────────────────────┤
│ L0 宿主平台层                                                      │
│    Canvas2D / WebGL · WebAudio · IndexedDB · fetch                │
│    落点：apps/web（未来 node/electron 同层替换）                    │
└──────────────────────────────────────────────────────────────────┘

旁路（不占层，不参与运行时依赖链）：
    诊断 Diagnostics · 反汇编 · 性能基准 · 兼容性验收脚本
```

### 依赖方向

```
L4 ──▶ L3 ──▶ L2 ──▶ L1 ◀── L0（实现 L1 的接口）
        └──▶ L2
```

- 上层只能依赖下层，**不允许反向**；
- `L0` 不依赖 `L2/L3/L4`，它只实现 `L1` 的接口；
- L3 内部有单向依赖 `midp → cldc`，用包边界表达。

### 各层现状

| 层 | 包 | 状态 |
| --- | --- | --- |
| L4 应用与生命周期 | `midp` 的 MIDlet 原生方法 + `apps/web` 编排 | ⚠️ 存在但散落，未抽成独立 AMS |
| L3 类库 | `cldc`（待建）+ `midp` | ⚠️ `cldc` 现在还在 `j2me/src/core/` |
| L2 虚拟机 | `jvm`（待建） | ⚠️ 现在在 `j2me`，且混杂类库装配 |
| L1 PAL | `pal`（待建） | ❌ 接口散落在 `midp/src/Media.ts`、`Rms.ts` |
| L0 宿主 | `apps/web` | ✅ |

## 目标：5 个包

```
apps/web  ──▶ midp ──▶ cldc ──▶ jvm
                │                 ▲
                └──▶ pal ─────────┘
```

约束（由守卫测试强制）：

- `jvm` 不得依赖 `cldc` / `midp` / `apps/web`；
- `cldc` 不得依赖 `midp` / `apps/web`；
- `pal` 不依赖任何其它包；
- `midp` 不持有 PAL 接口的定义（只引用）。

### 与 L0–L6 的对应关系（术语保留，包不做 1:1）

| 参考层 | 落点 |
| --- | --- |
| L0 宿主 | `apps/web` |
| L1 PAL | `packages/pal`（仅接口） |
| L2 JVM | `packages/jvm` |
| L3 类库 | `packages/cldc` + `packages/midp` |
| L4 厂商 | `midp/src/vendor/` |
| L5 容器 | `jvm/src/zip/`、`jvm/src/manifest/` + `midp` 的 MIDlet |
| L6 工具 | 旁路，不建包 |

## 参考分层里「写了但不存在」的能力

分层图容易让人以为这些已经实现。明确标注：

| 条目 | 真实状态 |
| --- | --- |
| L2 ClassLoader | ⚠️ 只有 `Runtime.defineClass` 静态注册 + `ensureInitialized`；无懒加载、无多命名空间 |
| L2 GC | ❌ 不存在。由 JS 引擎托管，`finalize()` 不调用（COMPATIBILITY 第 7 条） |
| L2 监视器与同步 | ⚠️ 最小实现，非完整监视器语义 |
| L4 Nokia UI / JSR-135 | ❌ 未实现 |
| L5 安装卸载 / 权限域 | ❌ 不存在。所有套件按 untrusted 处理（COMPATIBILITY 第 6 条） |
| L1 Network | ❌ 不在范围（ADR-0001），`Connector` 立即失败 |
| L6 反汇编 / 崩溃恢复 | ❌ 不存在。反汇编用外部 `javap` |

## 实施顺序

| 步 | 内容 | 状态 |
| --- | --- | --- |
| **S1** | `Runtime` 接受 `ClassLibrary[]` 注入，默认装 CLDC；新增 `core/index.ts` 导出 `cldc11` | ✅ 已完成 |
| S2 | 建 `packages/jvm`，平移 `ClassFile`/`Interpreter`/`Runtime`/`Scheduler`/`util`/`zip`/`manifest` | 待做 |
| S3 | 建 `packages/cldc`，`core/*` 迁入；`j2me` 降级为纯门面（re-export） | 待做 |
| S4 | 建 `packages/pal`，抽出 `AudioOutput`/`RmsStorage`/`Surface` 契约 | 待做 |
| S5 | 分层守卫测试：扫 import 图禁止反向依赖 | 待做 |
| **S6** | **删除 `packages/j2me`**，`midp` 改依赖 `cldc` + `jvm`，`createRuntime()` 搬到 `cldc` | 待做 |

### `packages/j2me` 的归宿：最终删除

现状是**唯一的实现包**；按本方案它会经历三个阶段：

1. **迁移期（S2–S4）**：内容逐步搬空，只剩 re-export，作为门面让
   `midp` 与 `apps/web` 不必与拆分同步改 import；
2. **过渡期（S5）**：门面保留，但标注废弃，同时加守卫测试防止有人往门面里塞新代码；
3. **删除（S6）**：`midp` 改为直接依赖 `@gausszhou/cldc` + `@gausszhou/jvm`，
   `apps/web` 只依赖 `midp`。门面此时是纯间接层，没有存在价值。

**`createRuntime()` 搬到 `cldc`**：它是「`Runtime` + `cldc11`」的组合，
本质上属于类库侧，不是 JVM 侧。放在 `cldc` 可以避免 `jvm` 反向认识类库
（否则 S1 的接缝等于白做）。

最终仓库里**没有名为 `j2me` 的包**，5 层对应 5 个包：
`apps/web`、`pal`、`jvm`、`cldc`、`midp`。

S1 的验证：`new Runtime([])` 得到一个**裸 JVM**（`classNames()` 为空），
`new Runtime()` 与拆分前行为一致。见 `packages/j2me/test/classlibrary.test.ts`。
这组断言的作用是——一旦有人把类库装配写回 `Runtime`，测试立刻失败。

## 被否决的备选

1. **按 L0–L6 建 7 个包。** 否决：全仓约 1 万行，切成 8 个包后平均每包 1200 行、
   `pal` 只有约 150 行。包管理成本超过边界收益；且 `tools`/`vendor` 会变成空包，
   反而掩盖真实边界。
2. **只在 `j2me` 内部按目录分 `jvm/` 与 `cldc/`。** 否决：目录约定挡不住 import，
   没有包边界就没有编译期约束（`Runtime` 的反向依赖已经证明了这一点）。
3. **一步删除 `packages/j2me`，所有调用点直改 import。** 否决的是「一步」，
   不是「删除」：45 处调用点集中在同一提交里，出问题难以二分。
   本方案的处置是先用门面过渡、再于 S6 删除，见上文「`packages/j2me` 的归宿」。
4. **保留 PAL 接口在 `midp`，只改文档叫它 L1。** 否决：命名不改变依赖方向，
   宿主仍要依赖 L3 才能拿到类型。
