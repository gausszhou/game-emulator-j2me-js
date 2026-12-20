# MIDP 速查

MIDP 2.0（JSR 118）中与「跑游戏」直接相关的 API 范围，作为类库实现的清单。
权威定义见 [MIDP 2.0 API 文档](https://docs.oracle.com/javame/config/cldc/ref-impl/midp2.0/jsr118/index.html)。

## 生命周期

`javax.microedition.midlet.MIDlet`

- 构造 → `startApp()` → `pauseApp()` / `destroyApp(boolean)` → `notifyDestroyed()`
- `getAppProperty(String)`：读 JAD / manifest 属性
- 未捕获异常 → 打印栈、退出

## 显示

`javax.microedition.lcdui`

| 类 | 要点 |
|---|---|
| `Display` | 每个 MIDlet 一个；`setCurrent(Displayable)` / `getCurrent()`；`callSerially` / `serviceRepaints`；`vibrate` / `flashBacklight` |
| `Displayable` | 尺寸、`repaint`、`addCommand`、`setCommandListener`、`Ticker` |
| `Canvas` | `paint(Graphics)`、`keyPressed/Released/Repeated`、`pointer*`、`getGameAction`、`hasPointerEvents` |
| `Screen` 家族 | `Form` / `List` / `TextBox` / `Alert`（M3，P1；首批目标不用） |
| `Graphics` | 见下 |
| `Image` | 可变/不可变、`createImage`（字节 / InputStream / 资源路径；PNG/GIF/JPEG 解码超集）、`getRGB`、`drawRegion` 的源 |
| `Font` | 三种 face × 三种 size × bold/italic/underlined；`stringWidth` / `charWidth` / `getBaselinePosition` |

### Graphics

`setColor` / `setStrokeStyle`、`fillRect` / `drawRect` / `drawLine` / `drawArc` / `fillArc` / `fillTriangle`、
`drawImage` / `drawRegion`（7 种变换）、`drawRGB`、`drawChar` / `drawChars` / `drawString` / `drawSubstring`、
`setFont`、`translate`、`clipRect` / `setClip`、`getClipX/Y/Width/Height`。

颜色是 `0xRRGGBB`，alpha 只来自 PNG；绘制结果写进 `Surface`（ADR-0005）。

## 游戏 API

`javax.microedition.lcdui.game`（M4）

- `GameCanvas`：`getKeyStates()`、`flushGraphics()`、`setFullScreenMode()`；
- `LayerManager` / `Layer` / `Sprite` / `TiledLayer`：帧动画、参考像素、7 种变换、像素级碰撞、动画 tile。

首批三个目标都**不使用**这个包（纯 `Canvas` 自绘），所以它不阻塞 M3。

## 持久化

`javax.microedition.rms`

- `RecordStore.openRecordStore` / `closeRecordStore`、`addRecord` / `getRecord` / `setRecord` / `deleteRecord`、
  `getNumRecords` / `getSize` / `getSizeAvailable` / `getLastModified`、`listRecordStores`、`deleteRecordStore`
- `RecordEnumeration` / `RecordFilter` / `RecordComparator` / `RecordListener`
- 语义：record id 从 1 起、不复用；过滤/排序回调实际执行，`keepUpdated` 自动刷新；
  关闭后操作抛 `RecordStoreException`，缺失抛 `RecordStoreNotFoundException` /
  `InvalidRecordIDException`，超出 1MB 容量抛 `RecordStoreFullException`
- 持久化：宿主 `RecordStorage` 适配器（浏览器 localStorage / IndexedDB，Node 内存或文件）

## 音频

`javax.microedition.media`（M5）

- `Manager.createPlayer(InputStream, String)`、`Player` 状态机（`UNREALIZED` → `REALIZED` → `PREFETCHED` → `STARTED`）；
- `PlayerListener` 事件走宿主事件队列（不重入）：`STARTED` / `STOPPED` / `END_OF_MEDIA` /
  `VOLUME_CHANGED` / `ERROR` / `CLOSED`，关闭后生命周期操作抛 `IllegalStateException`；
- `setLoopCount` 有限/无限循环按每次到达结尾发 `END_OF_MEDIA` 与重新 `STARTED`；视频时长可经
  `MediaBackend.videoDurationMs` 提供，`VideoControl` 直接视频帧由宿主 `MediaBackend.videoFrame` 绘制；
- 控制器：`ToneControl`（TTL 音序）、`VolumeControl`、`TempoControl`、`PitchControl`、
  `RateControl`、`MIDIControl`（音色库查询/通道音量/短消息状态）；
- 支持格式：`audio/x-tone-seq`、`audio/x-wav` / `audio/wav`（8/16/24/32-bit PCM、
  32/64-bit float、G.711 A-law/μ-law、IMA ADPCM、WAVE_FORMAT_EXTENSIBLE，多声道下混）、
  `audio/midi`（SMF format 0/1）、以及交给宿主 `decodeAudioData` 的
  `audio/mpeg` / `audio/aac` / `audio/mp4` / `audio/ogg` / `audio/flac` / `audio/amr` 等；
  文件头识别优先于声明 MIME，宿主不支持某个编码格式时记录诊断并静默降级；
- Nokia `com.nokia.mid.sound.Sound`：`FORMAT_TONE` / `FORMAT_WAV`、循环、增益与状态。

## 网络

`javax.microedition.io.Connector`

- 已实现 MIDP 2.0 GCF 接口、`HttpConnection` / `HttpsConnection` 状态机、HTTP 方法/状态码常量、
  请求/响应头、整包缓冲的输入输出流、超时与异常映射；传输经 PAL `HostServices.network`
  （`NetworkBackend`）注入，联网检查在 `Connector.open` 的等待阶段完成，默认不注入；
  Web 宿主默认允许所有应用联网（ADR-0056）。
- 未注入后端时 `Connector.open` 对 http/https 仍抛 `ConnectionNotFoundException`，首批目标
  走「网络失败」分支而不是挂起事件线程。
- 后续阶段：流式请求/响应与 `HttpsConnection.getSecurityInfo`
  的真实证书信息；执行基础见 ADR-0047，范围与安全边界见 ADR-0048。

## 首批目标实际用到的 API

| 包/类 | 彩虹城堡 1–3 |
|---|---|
| `Canvas` / `Display` / `Graphics` / `Image` / `Font` | ✅ 必用 |
| `MIDlet`（`engine.GameMIDlet`） | ✅ |
| `RecordStore` | ✅ 存档 |
| `Manager` / `Player` / `VolumeControl` | ✅ 音乐 |
| `Connector` / `HttpConnection` | 2/3 号引用（联网功能） |
| `Form` / `List` / `GameCanvas` / `Sprite` | ❌ 不用 |
| 厂商 API（Nokia / SE） | ❌ 不用 |
