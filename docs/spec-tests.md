# 规范用例

除了按功能组织的单测，各 JSR 都有**按规范条目逐条对照**的用例：

| 规范 | 位置 | 说明 |
|---|---|---|
| CLDC 1.1（JSR-139，基线 JSR-30） | [`packages/cldc/test/spec/`](../packages/cldc/test/spec/SPEC-cldc11.md) | 53 条，含 1.1 相对 1.0 的增补项（浮点、`WeakReference`、`Math` 扩充） |
| MIDP 2.0（JSR-118） | [`packages/midp/test/spec/`](../packages/midp/test/spec/SPEC-canvas-display.md) | Canvas / Display / Alert 的行为与时机 |
| MIDP 2.0 · Graphics 与游戏 API | [`graphics.test.ts`](../packages/midp/test/graphics.test.ts)、[`graphics-extended.test.ts`](../packages/midp/test/graphics-extended.test.ts)、[`graphics-game-extra.test.ts`](../packages/midp/test/graphics-game-extra.test.ts)、[`graphics-alpha-list.test.ts`](../packages/midp/test/graphics-alpha-list.test.ts)、[`font.test.ts`](../packages/midp/test/font.test.ts)、[`canvas-paint-state.test.ts`](../packages/midp/test/canvas-paint-state.test.ts)、[`game-full.test.ts`](../packages/midp/test/game-full.test.ts)、[`gamecanvas.test.ts`](../packages/midp/test/gamecanvas.test.ts)、[`drawregion.test.ts`](../packages/midp/test/drawregion.test.ts) | 绘制、颜色/灰度、裁剪、描边、锚点、`drawRegion`、Sprite/TiledLayer 等语义与边界 |
| MIDP 2.0 · LCDUI 高层组件 | [`lcdui-highlevel-api.test.ts`](../packages/midp/test/lcdui-highlevel-api.test.ts)、[`lcdui-components.test.ts`](../packages/midp/test/lcdui-components.test.ts)、[`lcdui-robustness.test.ts`](../packages/midp/test/lcdui-robustness.test.ts)、[`highlevel.test.ts`](../packages/midp/test/highlevel.test.ts)、[`form-item-listener.test.ts`](../packages/midp/test/form-item-listener.test.ts)、[`compat-exceptions.test.ts`](../packages/midp/test/compat-exceptions.test.ts) | Form/List/Alert/TextBox/Item 等构造、常量、约束与异常语义 |
| MIDP 2.0 · RMS | [`rms-full.test.ts`](../packages/midp/test/rms-full.test.ts)、[`rms.test.ts`](../packages/midp/test/rms.test.ts) | 记录语义、枚举/过滤/排序、区间校验、关闭与容量异常（`MIDP-RMS-010..013`） |
| MMAPI（JSR-135） | [`media.test.ts`](../packages/midp/test/media.test.ts)、[`media-host.test.ts`](../packages/midp/test/media-host.test.ts)、[`midi.test.ts`](../packages/midp/test/midi.test.ts)、[`host-services.test.ts`](../packages/midp/test/host-services.test.ts) | 播放器状态机、控制器、PlayerListener 事件队列、TTL/WAV/MIDI、定位器与 Video/Record（`MIDP-MEDIA-001..007`、`MIDP-MIDI-001`） |
| M3G（JSR-184） | [`m3g.test.ts`](../packages/midp/test/m3g.test.ts)、[`m3g-render.test.ts`](../packages/midp/test/m3g-render.test.ts)、[`m3g-animation.test.ts`](../packages/midp/test/m3g-animation.test.ts)、[`m3g-lighting.test.ts`](../packages/midp/test/m3g-lighting.test.ts)、[`m3g-mesh.test.ts`](../packages/midp/test/m3g-mesh.test.ts)、[`m3g-picking.test.ts`](../packages/midp/test/m3g-picking.test.ts)、[`m3g-sprite.test.ts`](../packages/midp/test/m3g-sprite.test.ts)、[`m3g-loader.test.ts`](../packages/midp/test/m3g-loader.test.ts)、[`m3g-scene.test.ts`](../packages/midp/test/m3g-scene.test.ts)、[`m3g-golden.test.ts`](../packages/midp/test/m3g-golden.test.ts) | 类形状、软件光栅器、动画/蒙皮、光照、拾取、Loader 与 golden 比对 |
| JSR-75 FileConnection / PIM | [`jsr75.test.ts`](../packages/midp/test/jsr75.test.ts)、[`pim-values.test.ts`](../packages/midp/test/pim-values.test.ts)、[`pim-calendar.test.ts`](../packages/midp/test/pim-calendar.test.ts)、[`file-storage.test.ts`](../packages/midp/test/file-storage.test.ts)、[`pim-storage.test.ts`](../packages/midp/test/pim-storage.test.ts) | 虚拟盘、目录元数据、PIM 联系人/事件/待办与 vCard/vCalendar、宿主存储持久化 |
| JSR-82 蓝牙 / JSR-256 传感器 | [`jsr75.test.ts`](../packages/midp/test/jsr75.test.ts)、[`host-services.test.ts`](../packages/midp/test/host-services.test.ts) | 无硬件降级、PAL `BluetoothBackend`/`SensorProvider` 注入与事件队列 |
| JSR-120/205 WMA | [`wma.test.ts`](../packages/midp/test/wma.test.ts)、[`jsr75.test.ts`](../packages/midp/test/jsr75.test.ts)、[`host-services.test.ts`](../packages/midp/test/host-services.test.ts) | `sms://`/`mms://`/`cbs://`、地址/端口路由、分片、MultipartMessage 与 `MessagingGateway` |

写法约定：用例是对规范要求的**改写**（不引用原文），只断言规范明确要求的行为；
「实现自由」的部分（随机分布、垃圾回收时机、线程调度顺序）不断言，单列在文档里。

这套用例抓出过多个真实缺陷，例如 `System.arraycopy` 抛宿主 `Error`（MIDlet 的
`catch` 接不住）、`Timer.schedule` 的 long 参数只取高 32 位导致**周期任务永不重复**、
`Random` 的 long 种子恒按 0 初始化。
