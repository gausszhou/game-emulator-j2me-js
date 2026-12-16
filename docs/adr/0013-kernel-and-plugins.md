# ADR-0013：内核 + 三类插件 + 组装根（不是分层栈）

> 修订：[ADR-0018](./0018-layer-chain-midp-cldc.md) 明确了类库层内部的依赖方向：
> `midp` 依赖 `cldc`，包依赖主链为 `j2me → midp → cldc → jvm`（`midp → pal` 旁路）。
> 本文「CLDC 与 MIDP 平级、互不知道」以及「包边界不是分层栈」的表述不再适用；
> 内核 / 类源 / 平台端口 / 组装根之间仍是插件关系，运行时控制流不由栈图描述。

- 状态：**提议**（部分被 ADR-0018 修订）
- 日期：2026-12-14
- 关联：ADR-0012（`jvm` 拆分的具体步骤）、ADR-0001（范围）、ADR-0011（Vue 宿主）、ADR-0018

## 结论

这个项目**不是「栈」**。用「上层依赖下层」的层次模型描述它，一定会出现说不通的边。
真实形态是：**一个内核（字节码机）+ 三个可插拔点 + 一个组装根**。

包边界就按这三个插拔点切，而不是按功能分类切。

## 为什么分层栈描述不了这个项目

三条来自代码的事实，每一条都违背「上层只能依赖下层」：

| 事实 | 出处 | 违背后果 |
| --- | --- | --- |
| **类库同时要核心与宿主**：`installLcdui(runtime: Runtime, host: DisplayHost)` | `packages/midp/src/Lcdui.ts:842` | 类库既往核心注册原生方法，又要用宿主的像素/音频/存储。若把类库放「上层」、宿主放「底层」，这条边就是反向的 |
| **宿主反向驱动 VM**：`host.dispatchEvents(interpreter)`、`host.interpreter = appInterpreter` | `apps/web/src/emulator/useEmulator.ts` | 宿主拥有帧循环（rAF），它决定什么时候给 VM 一个时间片。宿主不是被动的底层，它是**驱动器** |
| **宿主靠构造注入端口**：`new DisplayHost(w, h, localStorageRms, new BrowserAudio())` | 同上 | 存储与音频不是「下层被调用」，而是「上层塞进来的实现」 |

再加上两个事实：

- **类源喂核心**：`runtime.loadSuite(suite)`、`runtime.defineClass(classFile)`。
  JAR 不是「在 VM 之上」，它**喂给** VM。
- **类库注册进核心**：`runtime.registerNative(...)`。`java.lang` 不是「VM 的上层」，
  它是一组注册进 VM 的原生函数。

所以「CLDC 在上、JVM 在下」这种画法，恰好把方向画反了。

## 真实形态

```
                    ┌──────────────────────────────────────┐
                    │  组装根  apps/web                     │
                    │  接线：谁装谁、谁驱动谁                │
                    └───┬───────────┬───────────┬──────────┘
                        │           │           │
         ┌──────────────▼──┐  ┌─────▼──────┐  ┌─▼─────────────────┐
         │ 类源（可插拔）   │  │ 类库(可插拔)│  │ 平台端口(可插拔)   │
         │ JAR/ZIP + 清单   │  │ cldc       │  │ 屏幕/音频/存储/时钟 │
         │ 目录 / 内存桩     │  │ midp       │  │ 宿主实现这些接口    │
         └──────────┬──────┘  └─────┬──────┘  └─┬─────────────────┘
                    │               │            │
                    │  提供 ClassFile│ 注册原生   │ 被类库调用
                    │               │  方法      │
                    └───────────────▼────────────┘
                       ┌──────────────────────────┐
                       │  内核 packages/vm        │
                       │  字节码解释 · 对象堆      │
                       │  异常 · 线程与让出        │
                       │  两个注册表：类 / 原生方法 │
                       └──────────────────────────┘
```

内核只做三件事：**执行字节码、持有对象、提供注册表**。
它不认识 `java.*`、不认识 JAR、不认识 DOM。

三个插拔点各自独立，互不知道对方存在：

| 插拔点 | 决定什么 | 换了它会怎样 | 当前实现 |
| --- | --- | --- | --- |
| **类源** | 类字节从哪来 | 换目录/内存桩/网络，内核不动 | `Jar` + `Manifest` + `Suite` + `ClassPath` |
| **类库** | `java.*` / `javax.*` 的语义 | 只装 CLDC、装 CLDC+MIDP、将来换别的库，内核不动 | `cldc`、`midp` |
| **平台端口** | 外部世界长什么样 | 换浏览器/Node/Electron，类库与内核都不动 | `ports` 接口 + `apps/web` 实现 |

## 依赖规则（用「能依赖谁」表述）

```
kernel(vm)  ──依赖──▶ ports          （只依赖接口，且只需要时钟与诊断）
class src   ──依赖──▶ vm
class lib   ──依赖──▶ vm, ports
host        ──依赖──▶ 全部（它是组装根）
```

禁止：

- `vm` 不得依赖任何类库、任何类源实现、任何宿主 API；
- `ports` 不依赖任何其它包（纯接口）；
- 类库不得依赖具体宿主，只能依赖 `ports` 里的接口；
- 类源不得依赖类库。

**宿主是唯一可以依赖全部的包**——这是组装根的特权，也是「谁驱动谁」的必然结果。

## 包与角色（5 个包，但不是 5 层）

| 包 | 角色 | 说明 |
| --- | --- | --- |
| `packages/vm` | 内核 | `ClassFile`、`Interpreter`、`Runtime`（堆/注册表）、`Scheduler` |
| `packages/pal` | 平台端口 | `RgbaSurface`、`AudioSink`、`RecordStorage`、`Clock`、`LogSink`；**零依赖** |
| `packages/cldc` | 类库 | `java.lang/io/util` |
| `packages/midp` | 类库 | `javax.microedition.*`（lcdui/rms/media/io） |
| `apps/web` | 组装根 | 实现端口、拥有帧循环、接线 |

类源（`Jar`/`Manifest`/`Suite`/`ClassPath`）**放进 `vm`**，理由是：
「怎么找到类的字节」是内核自己的关切，`ClassFile` 与 `ClassPath` 本来就在同一域；
把它独立成包会得到第 6 个包，而它的变化频率与内核一致。

## 这个模型解决了旧模型说不通的三件事

1. **`installLcdui(runtime, host)` 为什么要两个参数？**
   因为类库是插件：既注册进内核，又使用端口。这不是设计瑕疵，是插件模型的定义。

2. **为什么宿主能 `dispatchEvents(interpreter)`？**
   宿主是驱动器与组装根，不是底层。它拥有时间。

3. **为什么 `Runtime` 不该认识 CLDC？**
   因为类库是插件。S1 已经把这处收回成 `ClassLibrary` 注入接缝，
   裸 JVM（`new Runtime([])`）现在真的存在，且有测试守着。

## 什么不拆

| 候选 | 处置 | 理由 |
| --- | --- | --- |
| MIDlet 生命周期 / 套件安装 | 留在 `midp`（`javax.microedition.midlet`）+ 组装根编排 | 它是类库暴露给应用的入口，不是独立域；拆出去会让 `startApp` 跨两个包 |
| 厂商垫片（Nokia UI 等） | `midp/src/vendor/` 子目录 | 只有 1 个文件，单独成包是空包 |
| 诊断 / 反汇编 / 验收脚本 | 保留在 `vm` 的 `Diagnostics` 与 `scripts/` | 开发期旁路，不参与运行时依赖链；它不属于任何插拔点 |
| Level-3 图形（`lcdui.game`） | 留在 `midp` | 它是 MIDP 的一部分 |

## 实施顺序

| 步 | 内容 | 状态 |
| --- | --- | --- |
| **S1** | `Runtime` 接受 `ClassLibrary[]` 注入 | ✅ 已完成（`d304de2`） |
| **S2/S3** | 建 `packages/jvm`（内核）与 `packages/cldc`（`java.*`）；`jvm` 默认裸装，`cldc` 提供 `createRuntime()` | ✅ 已完成 |
| **S4** | 切断 `midp → j2me`：`midp` 只依赖 `jvm`；集成测试上移到 `j2me` | ✅ 已完成 |
| **S5** | 守卫测试 `packages/jvm/test/layering.test.ts`：扫 import 图与 package.json | ✅ 已完成 |
| **S6** | 建 `packages/pal`：`AudioSink`/`RecordStorage`/`RgbaSurface`/`MidiSong` 契约上移，`midp` 改为只依赖接口 | ✅ 已完成 |
| **S7** | `packages/j2me/test/pal-node-host.test.ts`：纯 Node 宿主跑起真实 MIDlet，证明换宿主只需实现 PAL | ✅ 已完成 |


### `packages/j2me` 的归宿：保留，作为平台装配层

早期方案曾计划「拆完即删」，评审后否决：`j2me` 保留有自己的职责——
它持有**类源**（JAR/清单/套件/类路径）与**设备档案**，并负责把
`cldc` + `midp` + `pal` 装配成宿主可用的单一入口。

`createRuntime()`（`Runtime` + `cldc11` 的组合）放在 `cldc`，由 `j2me` 透传——
它是类库侧的便利构造，放进 `jvm` 会让内核反向认识类库，S1 的接缝就白做了。

## 被否决的备选

1. **按功能分 7 层（L0–L6 式的栈）。** 否决：栈模型要求上层只依赖下层，
   而本项目存在「类库依赖宿主」「宿主驱动内核」两条反向边，
   按栈画图必须把这两条边藏起来或扭曲，图就失去约束力。
2. **一层一包。** 否决：全仓约 1 万行，切 8 个包后 `ports` 只有一百多行；
   包管理成本超过边界收益，且会产生空包。
3. **只在 `j2me` 内部按目录分。** 否决：目录约定挡不住 import，
   没有包边界就没有编译期约束（`Runtime` 反向认识 CLDC 已经证明了这一点）。
4. **删除 `j2me` 只留类库。** 否决：`j2me` 承担类源与平台装配，删掉后
   宿主需要自己去拼 `Jar` + `Runtime` + `installLcdui`，装配知识会漏进宿主。
