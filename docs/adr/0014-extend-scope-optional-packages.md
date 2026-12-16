# ADR-0014：范围扩展——补全 MMAPI(JSR-135)、Nokia UI、M3G(JSR-184)

- 状态：**接受**（MMAPI 等范围扩展由 ADR-0024 补充）
- 日期：2026-12-14
- 修订：[ADR-0001](./0001-scope-cldc11-midp20.md)（原定「不做 JSR-135 完整能力 / M3G / 厂商 API 完整覆盖」）
- 关联：ADR-0010（media 解码在核心、播放交给宿主）、ADR-0013（内核 + 插件）

## 背景

ADR-0001 把这三项都列为 v1 非目标，理由是「首批三个彩虹城堡用不到，投入产出比低」。
这个判断在当时成立，但现在情况变了：

1. 首批目标已经跑通，继续只盯着它们会让兼容面停在很小的一圈；
2. 排查彩虹城堡时发现大量 2000–2010 年的国产 J2ME 游戏**普遍**依赖
   `com.nokia.mid.ui.DirectGraphics`（直接画像素）与 MMAPI 的 MIDI/WAV；
3. 现有的 `Vendor.ts` 与 `Media.ts` 都只是骨架，边界不清，不补全反而成为
   「看起来支持、实际踩坑」的陷阱。

因此把这三项正式纳入路线图，但**分优先级、分阶段**，并明确各自的可达边界。

## 决策

### 一、三者的性质不同，不能当成同一件事

| 项 | 规范归属 | 本质 | 当前状态 |
| --- | --- | --- | --- |
| **JSR-135 (MMAPI)** | `javax.microedition.media.*` | **不是可选包**：MIDP 2.0 要求一个子集 | 骨架：`Manager`/`Player`/`Control`/`Controllable`/`ToneControl`/`VolumeControl` |
| **Nokia UI API** | `com.nokia.mid.ui.*`、`com.nokia.mid.sound.*` | 厂商 SDK，纯 JS 可实现 | 4 个类：`DirectGraphics`/`DirectUtils`/`FullCanvas`/`UI` |
| **JSR-184 (M3G)** | `javax.microedition.m3g.*` | 独立 3D 引擎：场景图 + 光栅化 | 完全没有 |

关键区别：**MMAPI 是「补完必修课」，Nokia UI 是「补厂商垫片」，M3G 是「再造一套渲染器」。**
三者的工作量差两个数量级，必须分开排期。

### 二、MMAPI 补全（P1，规模 L）

目标不是「通过 TCK」，而是「让 95% 的 2D 游戏声音完整、可控」。

必做：

- `Manager` 的完整面：`createPlayer` 全重载、`playTone`、`getSupportedContentTypes`、
  `getSupportedProtocols`；
- `Player` 状态机严格化：`UNREALIZED→REALIZED→PREFETCHED→STARTED→CLOSED`，
  `realize/prefetch/start/stop/deallocate/close` 的非法状态抛 `IllegalStateException`；
- `PlayerListener` 事件：`STARTED`/`STOPPED`/`END_OF_MEDIA`/`VOLUME_CHANGED`/`ERROR`；
  用 Java 回调（`invokeNested`），不能在原生层静默丢弃；
- 控制器：`MIDIControl`（`setProgram`/`setChannelVolume`/`shortMidiEvent`）、
  `PitchControl`、`TempoControl`、`RateControl`、`RecordControl`、`VideoControl`（见下）；
- 媒体格式：`audio/midi`（已有）、`audio/x-wav`（已有）、`audio/x-tone-seq`（已有）、
  `audio/mpeg`（MP3，宿主 `decodeAudioData` 解码）、`audio/amr`（宿主不支持时明确报错）；
- 数据源：`Manager.createPlayer(InputStream, type)` 之外的 `createPlayer(String locator)`，
  支持 `file://` 与 `resource://`（映射到 JAR 内资源），网络协议按 ADR-0001 仍不做。

明确不做：流式 `DataSource` 自定义实现、`TimeBase` 的跨设备同步、录音（`RecordControl` 只做形状）。

### 三、Nokia UI 补全（P1，规模 M）

价值最高的厂商垫片，纯 JS 即可，且国产游戏命中率极高。

必做：

- `com.nokia.mid.ui.DirectGraphics`：`drawPixels`/`drawImage`/`drawPolygon`/
  `fillPolygon`/`drawTriangle`/`fillTriangle`/`setARGBColor`/`getAlphaComponent`/
  `blend`（`BLEND_SRC_OVER`、`BLEND_SRC`）——直接在 RGBA surface 上做像素运算；
- `com.nokia.mid.ui.DirectUtils`：`createImage`、`getDirectGraphics`；
- `com.nokia.mid.ui.FullCanvas`：等价于全屏模式（已有雏形）；
- `com.nokia.mid.ui.DeviceControl`：`setLights`、`flashLights`、`startVibra`、
  `stopVibra`、`getBatteryLevel` —— 映射到 PAL 的可选 `VibrationSink`，
  宿主不支持时静默降级（这些不影响游戏可玩性）；
- `com.nokia.mid.sound.Sound`：`Sound(byte[] data, int type)` + `play`/`stop`/`release`，
  格式 `FORMAT_TONE` 与 `FORMAT_WAV` 复用现有解码；
- `com.nokia.mid.ui.SoftkeyCodes` 常量。

明确不做：`CanvasItem`（含 `CanvasItemEditor` 系）、`com.nokia.mid.ui.gestures`、
`com.nokia.mid.ui.frameanimator`（触摸/加速度计时代的东西，游戏用不到）。

### 四、M3G（P2，规模 XL，独立 ADR 再细化）

> 渲染架构、API 边界与分档验收已由 [ADR-0017](./0017-m3g-renderer.md) 细化。

这是唯一需要新渲染子系统的项，**不在本 ADR 里承诺完整实现**。

分三步，每步都可独立交付：

| 步 | 内容 | 目标 |
| --- | --- | --- |
| **M3G-1 优雅失败** | 类形状齐全（`Graphics3D`/`World`/`Camera`/`Mesh`/`Node`/`Transform`/`IndexBuffer`/`Appearance`/`Loader` 等），调用即抛可读的 `UnsupportedOperationException`，并记录诊断 | 依赖 3D 的游戏给出**明确提示**而不是白屏或崩溃 |
| **M3G-2 软件光栅器子集** | `Graphics3D` + `Transform` + `VertexBuffer`/`IndexBuffer` + `Mesh`（静态、无蒙皮）+ 透视相机 + z-buffer + 单纹理 | 能画出静态 3D 场景（菜单里转的模型） |
| **M3G-3 动画与光照** | 关键帧动画（`KeyframeSequence`）、`skinned mesh` 的骨骼变换、平行光/环境光、雾、alpha 混合 | 简单 3D 游戏可玩 |

技术选型：**软件光栅器优先，WebGL 后端作为可选加速**。

理由：
- 软件光栅器在 `Surface`（RGBA 数组）上实现，与现有渲染路径一致，
  不需要为 M3G 单独建立一套 GL 生命周期，也不需要宿主实现新的 PAL 接口；
- WebGL 后端能快一个数量级，但会引入「宿主必须提供 GL 上下文」的约束，
  与「Node 也能跑」的目标冲突（Node 无 WebGL）。

因此：**软件光栅器是基准实现，WebGL 是可选的 `RenderBackend` 实现**，
通过 PAL 接口注入（`packages/pal` 新增 `RenderBackend?`），与音频/存储同一模式。

放行标准（M3G 何时算「支持」）：能加载 `.m3g` 文件并渲染静态场景、
帧率在 240×320 下不低于 20 FPS、依赖 3D 的真实样本至少 2 个可通过验收。

## 依赖与包归属

三者都属于 `packages/midp`（它们就是 `javax.microedition.*` 与 `com.nokia.*` 类库），
不需要新包：

```
packages/midp/src/
├── Media.ts            MMAPI 主体（补全）
├── media/              MIDI 解析、WAV、MP3（宿主解码）、控制器
├── Vendor.ts           Nokia UI 主体（补全）
├── vendor/             DirectGraphics 像素运算、Sound、DeviceControl
└── m3g/                M3G：场景图 + 光栅器（M3G-2 起）
```

`m3g/` 的光栅器如果需要宿主加速，通过 `packages/pal` 的可选 `RenderBackend` 接口，
**不允许** `midp` 直接 import WebGL 或 `document`。

## 后果

**收益**

- 覆盖面上一个台阶：MMAPI 补全后绝大多数 2D 游戏声音完整；
  Nokia UI 补全后国产游戏的黑屏/花屏类问题大幅减少。
- M3G 即使只做到 M3G-1，「依赖 3D 的游戏」也从「莫名崩溃」变成「明确不支持」。

**代价与风险**

| 风险 | 应对 |
| --- | --- |
| M3G 是第二个渲染引擎，可能长期半成品 | 分三步交付，M3G-1 先落地；M3G-2/3 各自有独立放行标准，不达标就不宣布支持 |
| 软件光栅器性能不达标 | 先做基准测量（`pnpm bench`），240×320 下 20 FPS 是硬指标；不达标才启用 WebGL 后端 |
| MP3/AMR 依赖宿主解码能力 | 宿主不支持时抛 `MediaException` 并记录诊断，不静默静音 |
| Nokia `DeviceControl` 在浏览器里无对应能力 | 映射为可选 PAL 能力，缺失时降级为 no-op |
| 范围扩张导致主线失焦 | 三项都排在现有 M0–M7 之后，标为 M8/M9/M10，不阻塞 v1 发布 |

## 被否决的备选

1. **继续不做，只登记在「已知偏差」。** 否决：现在 `Vendor.ts`/`Media.ts` 是骨架，
   「部分支持」比「明确不支持」更容易误导使用者——类能实例化但行为不对，
   排查成本比直接抛异常高得多。
2. **一次性做到 M3G 完整规范（含 `Loader` 全格式、蒙皮、morph、雾、多纹理）。**
   否决：工作量等于再造一个引擎，且真实样本覆盖率低；分步交付更可控。
3. **M3G 只做 WebGL 后端。** 否决：Node 宿主没有 WebGL，
   与「浏览器与 Node 都能运行」的目标直接冲突。
4. **Nokia UI 只做 `DirectGraphics`。** 否决：`Sound` 与 `DeviceControl` 成本极低，
   而 `Sound` 在不少游戏里替代了 MMAPI（更简单的双音播放）。
