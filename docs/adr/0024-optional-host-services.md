# ADR-0024：可选包硬件/服务能力通过 PAL 注入

- 状态：接受（浏览器默认映射与细节补全由 [ADR-0029](./0029-browser-host-services-and-service-details.md) 修订）
- 日期：2026-12-16
- 关联：补充 [ADR-0014](./0014-extend-scope-optional-packages.md)、[ADR-0021](./0021-virtual-file-storage.md)

## 背景

离线模拟器没有蓝牙无线电、传感器、运营商网络或摄像机/麦克风。此前 JSR-82、JSR-256
只能永远返回「无硬件」，WMA 只有 Runtime 内本地回环，MMAPI `VideoControl` /
`RecordControl` 只有形状，M3D 动画与命令列表也只保留降级。

## 决策

1. **PAL 新增可选服务接口**（`HostServices` 聚合）：`BluetoothBackend`、
   `SensorProvider`、`MessagingGateway`、`MediaBackend`，全部纯数据/回调接口。
2. **`DisplayHost` 统一注入**：构造时传入 `HostServices`，`installLcdui` 分发给
   `installBluetooth` / `installSensor` / `installIo` / `installMedia`；
   `RuntimeSessionOptions.services` 与 Web `OsHostOptions.services` 原样透传。
3. **具体能力边界**：
   - 蓝牙：本地设备信息、inquiry / service search 事件队列、ServiceRecord 注册、
     `Connector.open("btspp://...")` 内存流；未注入后端保持 `BluetoothStateException`
     与 `ConnectionNotFoundException`；
   - 传感器：`findSensors` / `isSensorUrl` / 描述与通道/测量范围查询；`start` +
     `DataListener` 后由 `DisplayHost.dispatchEvents` 周期采样并回调；
   - WMA：`MessagingGateway.send` 发送、`receive` 轮询入站并通过事件队列投递
     `MessageListener`；未注入时保持 Runtime 本地回环；
   - MMAPI：`MediaBackend.videoFrame` / `videoSnapshot` 支持源尺寸与 PNG/宿主截图，
     `videoDurationMs` 可选提供视频时长，`startRecording` / `stopRecording` 支持录制字节并按 `RecordControl` 写入输出流或
     `file://` 虚拟盘；无后端时录制回退为播放器源数据；
   - M3D：按公开 MBAC/MTRA 格式解析模型与动作表（骨骼链、关键帧插值、缩放/旋转/
     位移），`renderFigure` / `drawFigure` 软件光栅化，`drawCommandList` 解析命令列表
     状态与三角形/四边形/点图元；解析失败保留可读降级。
4. **资源归属**：Web 宿主默认不注入真实硬件，仅保留接口与可选显式注入点；测试通过
   内存假实现覆盖所有注入路径。

## 后果

### 正面

- 真实 MIDlet 的蓝牙/传感器/消息/录像代码路径可被宿主完整驱动与测试，而不引入 DOM
  或真实硬件依赖；
- 未注入任何服务时既有离线降级行为完全不变。

### 负面 / 代价

- M3D 仍是近似软件光栅器：省略部分光照/材质/点精灵/裁剪细节，真实私有/加密资源格式
  未覆盖的字段继续降级；
- Web 宿主尚未提供浏览器设备 API 到这些接口的默认映射，需要后续按产品需要接入。

### 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| 在 midp 中直接访问 Web Bluetooth / Sensor / MediaDevices | 破坏核心 DOM-free、Node 可用与宿主可替换性 |
| 用假数据写死蓝牙设备/传感器 | 只能骗过能力探测，无法形成可验证的真实交互链路 |
