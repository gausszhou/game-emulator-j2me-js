# ADR-0029：浏览器默认硬件映射与可选服务细节补全

- 状态：接受
- 日期：2026-12-17
- 关联：修订 [ADR-0024](./0024-optional-host-services.md) 第 4 条与 M3D/MMAPI/WMA 细节边界；
  沿用 [ADR-0014](./0014-extend-scope-optional-packages.md)

## 背景

ADR-0024 把蓝牙、传感器、消息与媒体能力留成了 PAL 注入接口，但留下三点未完成：

1. Web 宿主只保留了 `OsHostOptions.services` 注入点，浏览器默认不接任何设备 API，
   导致真实 MIDlet 在浏览器里永远看到「无硬件」；
2. MMAPI 缺 `capture://` 采集定位器、协议查询与视频播放生命周期回调，浏览器摄像头
   无处安放；
3. WMA 只做了最简 `sms://` 全字符串匹配，缺端口/服务器路由、MMS/CBS 限制与编码感知分片；
   M3D 只做了基础颜色/纹理三角形，光照、材质混合、裁剪、线段与点精灵均未接通。

## 决策

### 1. Web 宿主默认按能力探测注入浏览器适配器

- 新增 `apps/web/src/emulator/browserServices.ts`，提供 `createBrowserHostServices()`
  与共享实例 `getBrowserHostServices()`；`OsHost` 与直接运行模式都默认使用它，
  仍可由调用方传入自定义 `services` 覆盖。
- **传感器**：把 `DeviceMotion` / `DeviceOrientation` 事件映射为
  `acceleration` / `angular_velocity` / `orientation` 三个 `SensorDescriptor`
  （无事件时不产生采样）；iOS 权限通过 `OsHost.requestSensorPermission()` 在用户手势中请求。
- **媒体**：只提供 `capture://video`（`video/3gpp` 内容类型），`getUserMedia` 取得流，
  `videoFrame` 用离屏 canvas 抽 RGBA 帧，`videoStart`/`videoStop`/`videoSeek` 驱动视频元素；
  `MediaRecorder` 做尽力录制。
- **蓝牙**：只暴露 `navigator.bluetooth.getDevices()` 中已授权的设备；地址由设备 id
  派生为稳定 12 位十六进制。`requestDevice()` 必须由用户手势调用
  （`OsHost.requestBluetoothDevice()` 转发）；`openConnection` 通过 GATT 写特征发送数据。
- **消息**：浏览器没有运营商短信 API，默认不注入 `MessagingGateway`，需显式提供。
- 不在页面加载时弹权限框、不伪造设备数据。

### 2. MediaBackend 与 MMAPI 补全

- `MediaBackend` 新增可选回调：`videoStart` / `videoStop` / `videoSeek`，以及
  `captureContentTypes()` / `captureContentType(locator)`。
- `Manager.createPlayer("capture://...")` 由宿主解析内容类型；无匹配能力时抛 `IOException`。
- `Manager.getSupportedProtocols(contentType)` 返回 `device` / `file` / `resource`，
  有采集能力时再加 `capture`；`getSupportedContentTypes(protocol)` 按协议过滤。
- 播放器开始/停止/释放/结束/关闭时通知宿主视频生命周期；`Player.setMediaTime` 通知
  `videoSeek`，支持负值跳到结尾，并在 `CLOSED` 状态抛 `IllegalStateException`。

### 3. WMA 协议、端口与网关字段

- 解析 `sms://`、`mms://`、`cbs://`：支持 `address:port`、服务器监听 `:port` 与通配 `*`；
  端口范围 0–65535，畸形地址/端口抛 `IllegalArgumentException`。
- MMS 连接只允许 `MultipartMessage`；CBS 只接收，`send` 抛 `IOException`，不触发本地回环或网关。
- 每个连接维护自己的队列，按 scheme + 地址/端口匹配投递与派发 `MessageListener`。
- `MessagingGatewayMessage` 增加可选 `protocol` / `port`：发送时填充，接收时优先解析地址并允许
  网关字段覆盖/补充；其余 parts/subject/contentType/header 等字段保持透传。
- `numberOfSegments` 按编码计算：GSM 7-bit 160 字符/段、UCS-2 70 字符/段、二进制 140 字节/段、
  multipart 按 parts 字节合计分段。

### 4. M3D 渲染细节

- 解析 Effect3D 的 Light（方向、方向光/环境光强度）与 NORMAL/TOON 着色、阈值，
  在 `PATTR_LIGHTING` / `ENV_ATTR_LIGHTING` 下按法线计算亮度；命令列表支持
  `COMMAND_AMBIENT_LIGHT` / `COMMAND_DIRECTION_LIGHT` / `COMMAND_THRESHOLD`。
- 支持 `PATTR_COLORKEY`、`PATTR_BLEND_HALF`/`ADD`/`SUB`、基础 sphere map 近似。
- `COMMAND_CLIP` 真正裁剪后续图元；`PRIMITVE_LINES` 按正确顶点数画线段；
  `PRIMITVE_POINT_SPRITES` 解析每命令/每面/每精灵 8 个 int 参数（宽高、角度、纹理坐标、标志）
  并绘制可旋转、像素/局部尺寸的 screen-aligned 精灵。
- 修正 MBAC T4 材质位判断；未公开/加密资源字段继续可读降级。

## 后果

### 正面

- 浏览器宿主可真实驱动传感器、摄像头采集与已授权蓝牙设备，MIDlet 无需知道宿主差异；
- MMAPI 视频生命周期/采集/WMA 端口语义与真实 MIDlet 行为更接近，Node 测试继续覆盖全部路径；
- M3D 真实样本的光照、混合、裁剪与粒子（点精灵）表现可用，渲染仍保持 DOM-free。

### 负面 / 代价

- 浏览器适配器受 Web 平台限制：Web Bluetooth 不暴露本机地址、GATT 通知无法同步回填当前
  `BluetoothStream`；`MediaRecorder` 的 Blob 读取是异步的，`stopRecording` 只能返回已转成字节的分片，
  末尾尚未到达的分片可能缺失；
- M3D sphere map 等细节为近似，未公开/加密 MBAC/MTRA 字段仍降级。

### 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| 伪造本机蓝牙地址/传感器固定采样 | 只能骗过能力探测，无法形成可验证交互 |
| 为摄像头/浏览器录制定一套核心异步 API | 解释器原生方法同步，改动会扩散到 MIDlet 事件模型；先由宿主尽力录制 |
| 把 WMA 端口匹配留给网关字符串 | 多连接/端口 MIDlet 会串消息，无法实现服务器监听语义 |
| 为 M3D 引入 WebGL/浏览器依赖 | 破坏 Node 可运行与 DOM-free 边界 |
