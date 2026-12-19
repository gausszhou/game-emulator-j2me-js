# @gausszhou/j2me-pal

J2ME 模拟器的 **平台抽象层（PAL）**：宿主必须实现的最小能力集。

这一层只回答一个问题：**换一个宿主（浏览器 / Node / Electron），需要改哪些代码？**
答案应该是「实现这几个接口，核心一行都不用碰」。

**零依赖**——只有接口和一块 RGBA 像素缓冲，连 `@gausszhou/j2me-jvm` 都不引用。

## 能力

| 接口 | 用途 | 不实现时 |
|---|---|---|
| `RgbaSurface` | 渲染目标：`width` / `height` / `pixels`（每像素 4 字节，行优先） | 必须实现 |
| `Clock` | 平台时钟，`now(): number` | 用 `Date.now` |
| `AudioSink` | PCM / TTL 音调 / 单音 `playBeep?` / MIDI / 编码音频 `playEncoded?`，以及 `stop`、`stopMusic?`、`stopTone?`、`suspend?` / `resume?` 声道与生命周期控制，**都必须非阻塞** | 静音 |
| `DeviceSink` | 可选设备能力：振动、闪灯/背光、电量查询（`setLights?` / `flashLights?` / `startVibra?` / `stopVibra?` / `getBatteryLevel?`） | 静默 no-op |
| `RecordStorage` | RMS 持久化：`load` / `save` / `remove` / `list` | 内存存档，刷新即丢 |
| `FileStorage` | JSR-75 虚拟盘持久化：`load` / `save` / `remove`（按命名空间保存 `PersistedFileSystem` 快照，含目录元数据） | 内存虚拟盘，刷新即丢 |
| `PimStorage` | JSR-75 PIM 持久化：`load` / `save` / `remove`（一个命名空间内的联系人 / 事件 / 待办快照） | 内存 PIM 库，刷新即丢 |
| `HostServices` | 可选硬件/服务注入：`bluetooth?`（`BluetoothBackend`）、`sensor?`（`SensorProvider`）、`messaging?`（`MessagingGateway`，含 Multipart parts / 协议与端口）、`media?`（`MediaBackend`，视频帧/截图/生命周期/采集/录制）、`network?`（`NetworkBackend`，完整 HTTP 请求 + 可取消授权 + 会话关闭钩子） | 离线安全降级（无蓝牙/传感器、WMA 本地回环、录制回退源数据、`http`/`https` 打开立即失败） |
| `LogSink` | 诊断日志去处 | 打到 console |
| `Platform` | 核心必需项的聚合：`screen` 加上可选的 `clock` / `audio` / `storage` / `log` | — |

另附一块现成的 `Surface` 实现（纯内存 RGBA 缓冲，带 `fill` / `clear`、隐藏 Canvas2D 按需回读挂接 `setPixelSync`、无回读读取 `peekPixels`，以及 `overlay` / `overlayDirty` 透明叠加层标记）。

## 快速使用

宿主侧只需要实现 `Platform`：

```ts
import { Surface, type Platform } from "@gausszhou/j2me-pal";

const platform: Platform = {
  screen: new Surface(240, 320),
  clock: { now: () => Date.now() },
  audio: { playPcm() {}, playTone() {}, stop() {} },
  storage: myRecordStorage,           // 可选
  log: { write: (level, message) => console.log(level, message) },
};
```

只做渲染的宿主可以省掉 `audio` / `storage`，MIDP 会退化为静音与内存存档。

## 目录

```
src/
├── index.ts     # 接口定义 + 重新导出 Surface
└── Surface.ts   # RGBA 缓冲实现
```

## 设计约束

三条硬规则，由 `packages/jvm/test/layering.test.ts` 强制：

1. `pal` **不依赖任何其它包**（纯接口 + 纯数据结构）；
2. `midp` 只依赖 `pal` 的接口（以及 `midp → cldc → jvm` 类库主链），不认识任何具体宿主；
3. 宿主（`apps/web`、未来的 `apps/node`）只实现 `pal`，不被类库反向依赖。

对应到实测：`packages/pal/package.json` 的 `dependencies` 为空，
`packages/pal/src` 下没有任何跨包 import。

## 约定

- **音频方法必须非阻塞**：宿主内部排队播放。卡住调用方等于卡住解释器。
- **`RgbaSurface.pixels` 的像素顺序是 R、G、B、A**，取值 0–255，行优先；
  坐标原点在左上角。普通 Surface 的 alpha 是 source-over 合成后的结果；
  只有宿主 GPU 直接合成路径会设置 `overlay = true`，此时像素是未预乘的直通 RGBA
  叠加层，`overlayDirty` 记录叠加层是否被 CPU 2D 绘制改写过，`overlayRevision`
  记录叠加层修订号（CPU 2D 绘制/直接合成清空/迁移时递增），`overlayEmpty` 标记
  叠加层是否确定为全透明，呈现器据此跳过未变化或空 overlay 的纹理上传（ADR-0044）。
- 浏览器容器的隐藏 Canvas2D 后端通过 `Surface.setPixelSync` 注册按需回读：
  读取 `pixels` 前先同步 canvas，`peekPixels()` 跳过回读只取 CPU 原始缓冲；
  热路径上的键查找/纹理关联用 `peekPixels()`，普通读取必须走 `pixels`。
- `RecordStorage.save` 之后必须能 `load` 回来同一份数据——这是 RMS 持久化的唯一契约。
- `FileStorage.save` 之后必须能 `load` 回来同一份 `PersistedFileSystem` 快照——这是
  JSR-75 FileConnection 持久化的契约（快照只含 JSON 可序列化字段）。
- `PimStorage.save` 之后必须能 `load` 回来同一份 `PersistedPimStore` 快照——联系人
  在顶层 `categories` / `items`，事件与待办在可选 `events` / `todos`；二进制字段在
  快照中表示为字节数组 `number[]`，其余字段保持 JSON 可序列化。
- `NetworkBackend.authorize` 返回 `NetworkAuthorization { decision, cancel }`；`cancel()`
  必须让未决授权最终拒绝（ADR-0049）。`NetworkBackend.close?()` 在会话销毁时调用，
  负责取消未决授权与在途请求并清理会话授权，必须幂等；取消后不能把迟到结果交回已结束
  的会话。未注入 `network` 时保持默认关闭。

## 开发

```bash
pnpm --filter @gausszhou/j2me-pal typecheck
pnpm --filter @gausszhou/j2me-pal build
```

本包没有测试文件：它是纯接口 + 一块被各层间接覆盖的缓冲实现（`Surface` 的
行为由 MIDP 的渲染用例与 goldens 覆盖）。

## 相关文档

- [ADR-0005](../../docs/adr/0005-rgba-surface-bitmap-fonts.md)：RGBA surface 与字体策略
- [ADR-0009](../../docs/adr/0009-rms-persistence.md) / [ADR-0021](../../docs/adr/0021-virtual-file-storage.md) / [ADR-0022](../../docs/adr/0022-pim-contact-storage.md) / [ADR-0023](../../docs/adr/0023-pim-host-persistence.md)：存储适配器
- [ADR-0012](../../docs/adr/0012-split-jvm-package.md)：内核与类库的拆分
- [ADR-0047](../../docs/adr/0047-async-native-wait-and-resume.md) / [ADR-0048](../../docs/adr/0048-network-transport-and-authorization.md) / [ADR-0049](../../docs/adr/0049-browser-network-adapter-and-grants.md)：原生异步等待、网络传输与浏览器适配
- [ADR-0024](../../docs/adr/0024-optional-host-services.md) / [ADR-0029](../../docs/adr/0029-browser-host-services-and-service-details.md)：可选宿主服务
- [ADR-0033](../../docs/adr/0033-gpu-overlay-and-host-owned-canvas.md) / [ADR-0036](../../docs/adr/0036-browser-2d-hidden-canvas2d-backend.md) / [ADR-0038](../../docs/adr/0038-rendering-pipeline-optimizations.md)：透明叠加层与隐藏 Canvas2D 按需回读
