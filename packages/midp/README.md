# @gausszhou/j2me-midp

J2ME 模拟器的 **MIDP 层**：MIDlet 生命周期、LCDUI（`Display` / `Canvas` / `Graphics` /
`Image` / `Font` / `Command`）、PNG/GIF/JPEG 图像解码、RMS、media 与厂商垫片。和核心包一样不依赖 DOM，
渲染只写一块 RGBA `Surface`，输入、缩放和音频由浏览器宿主负责。

## 能力

| 模块 | 内容 |
|---|---|
| MIDlet | `MIDlet` 生命周期、`Display.getDisplay` / `setCurrent`、`notifyDestroyed`、JAD/manifest 属性 |
| LCDUI | `Displayable`、`Canvas`（`paint` / 按键 / `showNotify` / `hideNotify` / 全屏切换）、`Graphics`（矩形、线、三角形、文字、图片、裁剪、alpha、`drawRegion` 八种变换）、`Font`（由宿主 `TextPainter` 提供字形与度量）、`Image`（可变 / PNG/GIF/JPEG / 离屏 `getGraphics`）、`Command` 与软键；高级界面 `Form` / `List` / `TextBox` / `Alert`（含超时）/ `ChoiceGroup` / `Gauge` / `DateField` / `Ticker` / 各类 `Item` |
| lcdui.game | `GameCanvas`（按键状态、`flushGraphics` 含区域重载）、`Layer`、`Sprite`（帧序列、变换、碰撞）、`TiledLayer`、`LayerManager` |
| PNG / GIF / JPEG | PNG 8 位非隔行颜色类型 0/2/3/4/6（zlib + Adler-32、滤波 0–4，附编码用于 golden）；GIF 多帧解码；JPEG 基线顺序模式（1/3 分量、4:4:4/4:2:2/4:2:0、重启间隔；渐进式暂不支持） |
| RMS | `RecordStore` 全 API、持久化适配器、RecordEnumeration / 过滤器 / 排序器 / RecordListener |
| Media | `Manager` / `Player` 状态机、PlayerListener 事件队列、WAV/MIDI/SP-MIDI/TTL、音频控制器、编码音频经宿主解码；`capture://` 采集定位器、协议/类型查询；Video/Record 支持 PAL `MediaBackend` 帧/截图/生命周期/跳转/录制与输出流/虚拟盘写入 |
| JSR-75 / 82 / 120 / 256 | FileConnection 虚拟盘 + `FileStorage`、PIM 联系人/事件/待办字段、vCard/vCalendar 与 `PimStorage`、蓝牙/传感器/WMA 本地回环或 PAL `HostServices` 注入；WMA 支持 `sms://`/`mms://`/`cbs://` 地址端口路由、MMS 仅 multipart、CBS 只收与编码感知分片 |
| M3G / M3D | JSR-184 M3G 软件光栅器三档 + 可选 `M3gRenderBackend`；M3D 独立模块（MBAC/MTRA 解析、骨骼动画、光照/卡通着色、材质 colorkey/blend、sphere map 近似、裁剪、线段/点/点精灵与软件光栅化）+ 可选 `M3dRenderBackend`（Web 宿主提供 WebGL2 实现；共享呈现器上下文时直接合成，不逐帧回读） |
| 事件 | `Display.callSerially`、媒体事件队列与 `DisplayHost` 指针事件入口；`keyPressed` / `keyReleased` 由宿主注入 |
| 浏览器 Canvas2D | 宿主可安装 `Canvas2DGraphics` 隐藏 canvas 后端（`setCanvas2DFactory`）：`Graphics` 原语直接走 Canvas2D，`Surface.pixels` 按需回读，`paintCanvas` 让文字/图像复用同一后端；不可变源图缓存跨目标共享并支持 `drawRegion` 恒等快路径（ADR-0036 / ADR-0038） |

## 快速使用

```ts
import { Interpreter, Suite } from "@gausszhou/j2me";
import { DisplayHost, createRuntime, installLcdui } from "@gausszhou/j2me-midp";

const runtime = createRuntime();        // Runtime + CLDC 1.1（MIDP 依赖 CLDC）
const host = new DisplayHost(240, 320); // 默认 S700 尺寸
installLcdui(runtime, host);            // 注册 MIDP 类与原生方法（会检查 CLDC 已安装）

runtime.loadSuite(Suite.fromJar(jar));
const vm = new Interpreter(runtime);
const midlet = vm.newInstance(suite.midlets[0].className, "()V");
vm.invokeVirtual(midlet, "startApp", "()V");

host.render(vm);                        // 首次 showNotify + paint
host.keyPressed(vm, -5);                // FIRE
host.render(vm);                        // 重绘

// 游戏线程：每帧推进
vm.runSlice();
host.dispatchSerial(vm);
host.render(vm);
```

浏览器宿主在 [`apps/web`](../../apps/web) 里：拖放 JAR、多 MIDlet 选择、键盘/触屏映射、
`requestAnimationFrame` 里 `dispatchSerial → runSlice → render`。

## 目录

```
src/
├── Lcdui.ts / Displayable.ts / Canvas.ts / Display.ts   # MIDP 生命周期与 LCDUI 宿主
├── Graphics.ts / Canvas2DGraphics.ts / Font.ts         # RGBA / Canvas2D 绘制与宿主 TextPainter
├── Image.ts / png.ts / gif.ts / jpeg.ts                # 可变图像与 PNG/GIF/JPEG 编解码
├── Game.ts                                             # lcdui.game（GameCanvas / Sprite / TiledLayer / LayerManager）
├── Rms.ts                                              # RecordStore / 枚举器 / 过滤排序 / 监听器
├── Media.ts / midi.ts                                  # MMAPI 播放器、音频解码、MIDI/TTL 与事件队列
├── FileConnection.ts / FileSystem.ts                   # JSR-75 虚拟文件系统
├── Pim.ts                                              # JSR-75 PIM 联系人 / 事件 / 待办与 vCard/vCalendar
├── Bluetooth.ts / Sensor.ts / WirelessMessaging.ts     # JSR-82 / JSR-256 / WMA
├── Io.ts / LegacyVendor.ts / Vendor.ts                 # 连接器、旧版与 Nokia UI 垫片
├── m3g/                                                # JSR-184 M3G 软件光栅器与可选 GPU 接口
└── m3d/                                                # Mascot Capsule Micro3D 解析、软件光栅化与后端接口
```

（渲染目标 `Surface` 与平台契约定义在 `@gausszhou/j2me-pal`，本包再导出。）

## 设计约束

依赖链是**严格单向**的，由 `packages/jvm/test/layering.test.ts` 守卫：

```
j2me → midp → cldc → jvm
         └─▶ pal（零依赖，只定义接口）
```

具体到本包：`midp` 依赖 `cldc` 与 `pal`，**不认识任何具体宿主**——
平台契约（屏幕、音频、存储、时钟）一律从 `pal` 引入，本包不再重复定义；
由于 MIDP 是 CLDC 之上的 profile，`midp` 的运行时依赖必须包含 `cldc`
（不再只放在测试依赖里），`installLcdui()` 也会在安装前检查 CLDC 类是否已经存在。
类库装配（CLDC + MIDP 一起装进 `Runtime`）由调用方/`@gausszhou/j2me` 负责。

## 开发

```bash
pnpm --filter @gausszhou/j2me-midp typecheck
pnpm --filter @gausszhou/j2me-midp build
pnpm test
pnpm goldens          # 重新生成 hello-canvas golden
pnpm dev              # 浏览器宿主 http://localhost:1648
```

## 已知限制

- `Graphics` 没有通用仿射矩阵/任意旋转缩放（MIDP 2.0 本身也没有），但 `drawRegion` 支持规范定义的 8 种 90° 变换/镜像，`Sprite` 与 `TiledLayer` 基于它实现；
- 核心不内置字形数据：宿主需调用 `Font.setTextPainter()` 注入绘制器（Web 端默认使用 GameHanFont 点阵字体，可切换浏览器字体）；未注入时只保留占位度量且不绘制文字；
- RMS 容量上限 1MB；`RecordStore` 按同步 API 语义实现，监听器同步回调；
- `Connector`（网络）已实现 MIDP 2.0 GCF 接口、HTTP/HTTPS 状态机与整包缓冲流，
  经 PAL `HostServices.network` 注入；未注入后端时 `open` 仍立即失败。浏览器宿主已默认
  接入适配器、按套件/按 origin 授权与受控 CORS 代理（ADR-0049），支持授权取消与
  `DisplayHost` 会话关闭清理；`HttpsConnection.getSecurityInfo` 暂无证书信息，流式传输与
  cookie jar 未实现；`socket://`/`ssl://`/`datagram://`/`comm:` 等非 HTTP 协议不在支持范围
  （ADR-0052；TCP/UDP 类网游改用 PC 端模拟器）；
- 视频编解码与真实摄像头/麦克风由宿主 `MediaBackend` 注入，核心不内置编解码器；
- 蓝牙/传感器/WMA 真实硬件能力由宿主 `HostServices` 注入，默认走无硬件/本地回环降级；
- PIM 支持联系人/事件/待办（vCard/vCalendar 与 `PimStorage` 持久化）；完整时区/重复规则、扩展字段与其他串行格式未实现；
- M3D 的 sphere map 等细节为近似，真实样本未公开/加密资源字段仍可读降级；
- M3D 支持宿主注入可选 `M3dRenderBackend`（Web 宿主提供 WebGL1/WebGL2 实现，浏览器可用 `?m3d=webgl` / `?m3d=software` 切换；共享 WebGL1/WebGL2 呈现器时由 FBO 纹理直接合成、CPU 2D 作为透明叠加层，失败/释放时按需回写软件基线；收集模式不主动同步隐藏 Canvas2D，直接合成需要背景时通过 `syncPixels` 懒回读；WebGL2 热路径单次 VBO 上传、批次缓冲复用与 shader 变体缓存，见 ADR-0037 / ADR-0039 / ADR-0043 / ADR-0044）；
  无后端或后端失败时自动回落软件光栅器，Node 与测试仍走软件基线；
- M3G 支持宿主注入可选 `M3gRenderBackend`（Web 宿主提供 WebGL1/WebGL2 实现，浏览器可用 `?m3g=webgl` / `?m3g=software` 切换，见 ADR-0031 / ADR-0034 / ADR-0043 / ADR-0044）；
  核心另导出 `prepareM3gBackendGeometry` / `prepareM3gBackendTextures` / `prepareM3gBackendLighting` 与 `prepareM3gBackendDraw`
  供后端缓存静态几何并在顶点着色器完成变换/光照；WebGL2 fast 路径合并 `uViewProjection`、按值缓存 uniform/纹理状态并懒编译高频片元变体，核心仍保持 DOM-free。
  无后端或后端不支持某帧时自动回落软件光栅器，Node 与测试仍走软件基线。

## 相关文档

- [ROADMAP.md](../../ROADMAP.md)：里程碑与验收标准
- [COMPATIBILITY.md](../../COMPATIBILITY.md)：真实 JAR 兼容性与偏差
- [ADR-0005](../../docs/adr/0005-rgba-surface-bitmap-fonts.md)：RGBA surface 与字体策略
- [ADR-0016](../../docs/adr/0016-audio-channels.md)：音乐/音效双声道
- [ADR-0017](../../docs/adr/0017-m3g-renderer.md) / [ADR-0037](../../docs/adr/0037-micro3d-gles2-webgl2-backend.md)：M3G / M3D 渲染
- [ADR-0021](../../docs/adr/0021-virtual-file-storage.md) / [ADR-0027](../../docs/adr/0027-pim-calendar-events-todos.md)：虚拟盘与 PIM
- [ADR-0029](../../docs/adr/0029-browser-host-services-and-service-details.md)：宿主服务与 MMAPI/WMA 细节
- [ADR-0036](../../docs/adr/0036-browser-2d-hidden-canvas2d-backend.md) / [ADR-0038](../../docs/adr/0038-rendering-pipeline-optimizations.md)：Canvas2D 后端与渲染管线优化
