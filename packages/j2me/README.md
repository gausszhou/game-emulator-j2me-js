# @gausszhou/j2me

J2ME 模拟器的**装配层**：把 JAR 拆成套件、把 manifest / JAD 归一成属性、把类名解析成
class 文件、提供设备档案，并沿 `j2me → midp → cldc → jvm` 主链把下层**透传成单一入口**。

宿主只依赖这一个包。各层按依赖链分工，本包不重复实现它们：

```
apps/web / 脚本
     │  只 import @gausszhou/j2me
     ▼
  @gausszhou/j2me      装配：Jar / Suite / ClassPath / Attributes / DeviceProfile
     │  export * 透传 MIDP（MIDP 再逐级透传 CLDC / JVM / PAL）
     ▼
  @gausszhou/j2me-midp ──┬──▶ @gausszhou/j2me-cldc ──▶ @gausszhou/j2me-jvm
                         └──▶ @gausszhou/j2me-pal
```

（依赖取自各包 `package.json`：`jvm` 与 `pal` 无依赖，`cldc → jvm`，
`midp → cldc + pal`，本包只直接依赖 `midp`。）

## 能力

| 模块 | 内容 |
|---|---|
| 容器 | `Jar`：ZIP（stored / deflate）、CRC32、raw inflate、条目名与大小、`readText`；不支持加密与 ZIP64 |
| 套件 | `Suite`：读 `META-INF/MANIFEST.MF`，**JAD 覆盖 manifest**，解析 `MIDlet-N` 列表与图标；`Suite` 实现内核的 `ProgramSource` |
| 属性 | `Attributes`：大小写不敏感，支持 `Key: Value` 与 `Key: Value` 续行 |
| 类路径 | `ClassPath`：JVM 内部名 → `ClassFile`，带缓存，缺类抛 `ClassNotFoundException` |
| 设备档案 | `DEVICE_PROFILES` / `DEFAULT_DEVICE_PROFILE` / `findDeviceProfile` / `findDeviceProfileBySize`：Sony Ericsson S700（240×320，默认）/ Nokia 6600（176×220，ADR-0026 / ADR-0054）；`applyDeviceProfile` 写入平台串、屏幕、左右软键、键码表与三档 `fontSet` 系统属性，分辨率由档案决定 |
| 帧调度 | `DEFAULT_LOGIC_FPS` / `FRAME_MS` / `MAX_STEPS_PER_FRAME` / `MAX_FRAME_DELTA_MS` / `FRAME_RUN_BUDGET_MS` / `MAX_FRAME_SLICES`、`logicFrameMs` / `planLogicSteps` 与 `runFrameSlices`：逻辑帧率档位对应的单步虚拟时间、按真实时间与倍速的节拍规划，以及直接模式与 OS 会话共用的单帧 8ms/32 切片预算（ADR-0040 / ADR-0045 / ADR-0046） |
| 透传 | `export *` 自 `midp`；`midp` 再导出 `cldc` / PAL，`cldc` 再导出 `jvm` 公共接口，因此 `j2me` 单一入口仍能看到全部下层符号 |

解释器、`Runtime`、线程调度、`float` / `long` 语义都在 [`@gausszhou/j2me-jvm`](../jvm/README.md)；
CLDC 与 MIDP 类库分别在 [`cldc`](../cldc/README.md) / [`midp`](../midp/README.md)。

## 快速使用

```ts
import { Interpreter, Jar, Suite, createRuntime } from "@gausszhou/j2me";

const suite = Suite.fromJar(new Jar(jarBytes), jadText); // jadText 可省略
const runtime = createRuntime();                         // 已装好 CLDC 类库
runtime.loadSuite(suite);                                // 注册 JAR 里的所有类

const vm = new Interpreter(runtime);
const midlet = vm.newInstance(suite.midlets[0].className, "()V");
vm.invokeVirtual(midlet, "startApp", "()V");
```

接入 MIDP 的完整流程（`DisplayHost` + `installLcdui`）见
[`@gausszhou/j2me-midp`](../midp/README.md)；浏览器宿主的编排见
[`apps/web/README.md`](../../apps/web/README.md)。

只有工具/算法类、不涉及 MIDP 时，可以跳过 `Suite`，直接
`runtime.defineClass(...)` 后 `invokeStatic`。

## 目录

```
src/
├── Jar.ts                  # ZIP 解析：stored / deflate、CRC32、inflate
├── ClassPath.ts            # 类名 → ClassFile，带缓存
├── manifest/Attributes.ts  # manifest / JAD 属性，大小写不敏感
├── midlet/Suite.ts         # 套件：属性 + MIDlet 列表 + 类路径
├── DeviceProfile.ts        # 设备档案与系统属性注入
├── framePacing.ts          # 逻辑帧间隔与单帧内多切片预算
└── index.ts                # 单一出口：本包 API + 四层透传
```

## 设计约束

- **单向依赖**：`j2me → midp → cldc → jvm`（`midp` 另有 `midp → pal`），
  `pal` / `jvm` 零依赖。由 [`layering.test.ts`](../jvm/test/layering.test.ts) 逐条守卫，
  连 `package.json` 的依赖声明一起断言，避免「代码没引但依赖写着」或跨层依赖；
- **不依赖 DOM**：可在 Node、Worker 或浏览器里直接实例化；
- **单一入口**：直接运行宿主与脚本只 `import @gausszhou/j2me`，不直接依赖下层，这样换实现
  （例如替换 RMS 后端）时不用改宿主；OS 模式由 `symbian` 装配套件，浏览器宿主通过
  `symbian` / `symbian-ui` 间接使用本包；
- **不重复实现**：本包没有解释器、没有 `java.*` 类，只做装配与透传。

## 开发

```bash
pnpm --filter @gausszhou/j2me typecheck
pnpm --filter @gausszhou/j2me build
pnpm test            # 根目录，跑全部包的 Vitest
pnpm bench           # 五类解释器基准（数字见根 README）
```

本包的测试分两类：`manifest` / `classpath` / `device` / `zip` 等针对装配逻辑的单元测试，
以及 `real-jars` / `goldens` / `rms-save-read` 这类**跨层端到端**测试——它们通过本包的
单一入口把「真实 JAR → 解释器 → 类库 → 画面」整条链路跑一遍。

## 已知限制

以下限制属于下层，在这里登记便于检索：

- `invokedynamic` 不支持，遇到时抛错并指出方法；旧式子程序 `jsr` / `jsr_w` / `ret` / `wide ret`
  已支持（解释器在 `jvm`，ADR-0058）；
- 线程是协作式单线程调度，没有真正的抢占；
- `long` 用 hi/lo 双槽，超过 2⁵³ 的数值会损失精度（[ADR-0007](../../docs/adr/0007-long-representation-hi-lo.md)）；
- `Jar` 只支持 stored / deflate，不支持 ZIP64 与加密条目；
- 设备档案（Sony Ericsson S700 / Nokia 6600，ADR-0026 / ADR-0054）已接入 Web 宿主与 Symbian OS 外壳
  （设置面板 / `?device=` 选择，持久化到 localStorage）；分辨率由档案决定，不再单独提供分辨率切换或
  `j2me:screen-size` / `custom:screenSize` 持久化；
  `keymap` / `softkeys` / `fontSet` 已建模并随档案写入运行时系统属性；宿主的全局按键映射与
  字号设置在选择档案时会采用其基线（虚拟键位/字号），之后仍可手动覆盖；
- 预校验 class 只校验结构，不信任 `StackMapTable` 内容（[ADR-0004](../../docs/adr/0004-trust-preverified-structural-check.md)）。

## 相关文档

- [ADR-0004](../../docs/adr/0004-trust-preverified-structural-check.md)：结构校验与信任边界
- [ADR-0018](../../docs/adr/0018-layer-chain-midp-cldc.md)：`j2me → midp → cldc → jvm` 依赖主链
- [ADR-0026](../../docs/adr/0026-profile-resolution-settings-panel.md)：设备档案与分辨率收敛
