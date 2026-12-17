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
| `AudioSink` | `playPcm` / `playTone` / `playMidi?` / `stop`，**都必须非阻塞** | 静音 |
| `RecordStorage` | RMS 持久化：`load` / `save` / `remove` / `list` | 内存存档，刷新即丢 |
| `FileStorage` | JSR-75 虚拟盘持久化：`load` / `save` / `remove`（按命名空间保存快照） | 内存虚拟盘，刷新即丢 |
| `PimStorage` | JSR-75 PIM 联系人持久化：`load` / `save` / `remove`（按命名空间保存 JSON 快照） | 内存联系人库，刷新即丢 |
| `HostServices` | 可选硬件/服务注入：`BluetoothBackend` / `SensorProvider` / `MessagingGateway`（含 MultipartMessage parts、protocol/port）/ `MediaBackend`（帧/截图/生命周期/采集 `capture://`/录制） | 离线安全降级（无蓝牙/传感器、WMA 本地回环、录制回退源数据） |
| `LogSink` | 诊断日志去处 | 打到 console |
| `Platform` | 上面几项的聚合 | — |

另附一块现成的 `Surface` 实现（纯内存 RGBA 缓冲，带 `fill` / `blit` / 缩放）。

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
  坐标原点在左上角。
- `RecordStorage.save` 之后必须能 `load` 回来同一份数据——这是 RMS 持久化的唯一契约。
- `FileStorage.save` 之后必须能 `load` 回来同一份 `PersistedFileSystem` 快照——这是
  JSR-75 FileConnection 持久化的契约（快照只含 JSON 可序列化字段）。
- `PimStorage.save` 之后必须能 `load` 回来同一份 `PersistedPimStore` 快照——二进制字段在
  快照中表示为字节数组 `number[]`，其余字段保持 JSON 可序列化。

## 开发

```bash
pnpm --filter @gausszhou/j2me-pal typecheck
pnpm --filter @gausszhou/j2me-pal build
```

本包没有测试文件：它是纯接口 + 一块被各层间接覆盖的缓冲实现（`Surface` 的
行为由 MIDP 的渲染用例与 goldens 覆盖）。

## 相关文档

- [ADR-0005](../../docs/adr/0005-rgba-surface-bitmap-fonts.md)：RGBA surface 与字体策略
- [ADR-0012](../../docs/adr/0012-split-jvm-package.md)：内核与类库的拆分
