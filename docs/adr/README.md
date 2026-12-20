# 架构决策记录（ADR）

一条决策一个文件，先写 ADR 再改代码。已被取代的结论保留原文，在文首注明被哪一条修订。

| 编号 | 决策 | 状态 |
|---|---|---|
| [ADR-0001](./0001-scope-cldc11-midp20.md) | 范围：CLDC 1.1 + MIDP 2.0，不做 M3G | 接受 |
| [ADR-0002](./0002-ts-interpreter-native-classlib.md) | 架构：自研 TS 解释器 + TS 原生类库 | 接受 |
| [ADR-0003](./0003-explicit-stack-cooperative-scheduling.md) | 线程模型：显式调用栈 + 协作调度 | 接受 |
| [ADR-0004](./0004-trust-preverified-structural-check.md) | 校验与安全：信任 preverified，只做结构校验 | 接受（`jsr`/`ret` 边界由 ADR-0058 修订） |
| [ADR-0005](./0005-rgba-surface-bitmap-fonts.md) | 渲染与字体：核心 RGBA surface + 宿主注入字体 | 接受（随包点阵字体选择由 ADR-0057 修订） |
| [ADR-0006](./0006-numeric-semantics.md) | 数值：int 32 位、long 用 BigInt、float 逐运算 fround | 部分被 ADR-0007 / 0008 修订 |
| [ADR-0007](./0007-long-representation-hi-lo.md) | `long` 用 hi/lo 双槽表示 | 接受（修订 0006） |
| [ADR-0008](./0008-float-double-representation.md) | `float` / `double` 的槽位表示 | 接受（修订 0006） |
| [ADR-0009](./0009-rms-persistence.md) | RMS 持久化交给宿主存储适配器 | 接受 |
| [ADR-0010](./0010-media-audio-output.md) | media 解码在核心，播放交给宿主 `AudioOutput` | 接受 |
| [ADR-0011](./0011-vue3-web-host.md) | Web 宿主采用 Vue 3 + TypeScript，核心保持 DOM-free | 接受 |
| [ADR-0012](./0012-split-jvm-package.md) | 从 `j2me` 拆出 `jvm`；`Runtime` 改为接受类库注入，CLDC 类库独立成包 | 部分被 ADR-0018 修订 |
| [ADR-0013](./0013-kernel-and-plugins.md) | 架构形态：内核 + 三类插件（类源/类库/平台端口）+ 组装根，不是分层栈 | 部分被 ADR-0018 修订 |
| [ADR-0014](./0014-extend-scope-optional-packages.md) | 范围扩展：MMAPI(JSR-135) 补全、Nokia UI 补全、M3G(JSR-184) 三档；修订 ADR-0001 | 提议 |
| [ADR-0015](./0015-symbian-shell-and-ams.md) | OS 层作为 DOM-free 包（`packages/symbian`），canvas 合成渲染；外壳与主题解耦、仅 240×320 | 部分被 ADR-0019 / ADR-0028 修订 |
| [ADR-0016](./0016-audio-channels.md) | 音频分成音乐与音效两条独立声道；新增 `stopMusic`/`stopTone`/`playBeep`；MIDI 按整轮排布 | 接受 |
| [ADR-0017](./0017-m3g-renderer.md) | M3G（JSR-184）渲染架构：midp 内 DOM-free 软件光栅器为基准，WebGL 可选；三档交付 | 接受 |
| [ADR-0018](./0018-layer-chain-midp-cldc.md) | 包依赖主链：`j2me → midp → cldc → jvm`；MIDP 运行时依赖 CLDC 并做安装前置检查 | 接受 |
| [ADR-0019](./0019-screen-resolution-profiles.md) | 屏幕分辨率档案：支持 176×208 与 240×320，可切换并持久化（修订 ADR-0015 §4，部分被 ADR-0026 修订） | 接受 |
| [ADR-0020](./0020-device-profiles-and-extended-screens.md) | 设备档案与扩展屏幕尺寸：S700/S700i/W900i 等档案、宿主选择与 `?device=`（尺寸集合由 ADR-0025 修订为五套竖屏，档案集合由 ADR-0026 收敛为三档） | 接受 |
| [ADR-0021](./0021-virtual-file-storage.md) | JSR-75 虚拟盘宿主持久化适配器：PAL `FileStorage`、按命名空间快照落盘 | 接受 |
| [ADR-0022](./0022-pim-contact-storage.md) | JSR-75 PIM：联系人有值存储、类别/枚举/监听器与官方 API 描述符对齐（事件/待办由 ADR-0027 扩展） | 接受 |
| [ADR-0023](./0023-pim-host-persistence.md) | JSR-75 PIM 联系人通过 PAL `PimStorage` 持久化，按命名空间保存快照（事件/待办由 ADR-0027 扩展） | 接受 |
| [ADR-0024](./0024-optional-host-services.md) | 可选包蓝牙/传感器/WMA/MMAPI 通过 PAL `HostServices` 注入，M3D 解析 MBAC/MTRA 与命令列表 | 接受 |
| [ADR-0025](./0025-screen-scope-portrait-240x320.md) | 屏幕档案收敛为最大 240×320 竖屏，移除 320×240/360×640（档案集合由 ADR-0026 进一步收敛） | 接受 |
| [ADR-0026](./0026-profile-resolution-settings-panel.md) | 分辨率由设备档案决定，设备档案收敛为三档，设置面板分组与缩放迁移，截图目标修正 | 接受 |
| [ADR-0027](./0027-pim-calendar-events-todos.md) | JSR-75 PIM 增加 EVENT_LIST / TODO_LIST、vCalendar 串行格式与事件/待办持久化 | 接受 |
| [ADR-0028](./0028-zrender-symbian-ui.md) | Symbian UI 改用 zrender：OS 层只留快照与纯布局，新增浏览器渲染包 `symbian-ui`；OS 界面点击由 zrender 接管，MIDlet 触屏暂缓 | 接受（外壳点阵字体选择由 ADR-0057 修订） |
| [ADR-0029](./0029-browser-host-services-and-service-details.md) | 浏览器默认映射传感器/摄像头/已授权蓝牙；补全 MMAPI 采集与视频生命周期、WMA 端口/MMS/CBS、M3D 光照/材质/裁剪/点精灵 | 接受（修订 ADR-0024） |
| [ADR-0030](./0030-webgl-frame-presenter.md) | Web 宿主可选 WebGL 呈现器：零拷贝上传、shader LCD 滤镜、2D fallback；OS 模式应用帧由宿主注入 | 接受（默认选择由 ADR-0032 修订为 Canvas2D） |
| [ADR-0031](./0031-m3g-optional-webgl-backend.md) | M3G 可选 WebGL2 后端：MIDP 接口 + 浏览器实现，CPU 顶点语义 + GPU 光栅化，失败整帧回落软件 | 接受（默认 Canvas2D 下不启用，见 ADR-0032） |
| [ADR-0032](./0032-default-canvas2d-presenter.md) | Web 宿主默认 Canvas2D 呈现器：设置缺省 2D、presenter 默认不探测 WebGL，WebGL/M3G GPU 显式开启 | 接受 |
| [ADR-0033](./0033-gpu-overlay-and-host-owned-canvas.md) | GPU 透明叠加层标记、M3G 后端热切换槽、context lost 回落与宿主持有 canvas 的 2D 回落 | 接受 |
| [ADR-0034](./0034-webgl-m3g-vertex-shader-and-vbo-cache.md) | M3G WebGL2 顶点着色器变换/光照、静态 VBO/IBO 缓存与几何 revision 失效 | 接受 |
| [ADR-0035](./0035-explicit-webgl1-webgl2-renderer-setting.md) | 渲染器设置区分 WebGL1 / WebGL2，显式版本只探测对应上下文，旧值 `webgl` 兼容映射为 `webgl2` | 接受 |
| [ADR-0036](./0036-browser-2d-hidden-canvas2d-backend.md) | 浏览器 2D 改走隐藏 Canvas2D 后端：按需像素回读/上传、隐藏 canvas 直接上屏与 GameCanvas 复制 | 接受 |
| [ADR-0037](./0037-micro3d-gles2-webgl2-backend.md) | Micro3D 可选 WebGL2（GLES2）后端：CPU 顶点准备 + GPU 光栅/纹理/混合，失败回退软件 | 接受 |
| [ADR-0038](./0038-rendering-pipeline-optimizations.md) | 渲染管线优化：OS 按脏标记上屏、WebGL 直传隐藏 canvas、文本 LRU 缓存、共享源图与 drawRegion 快路径 | 接受 |
| [ADR-0039](./0039-micro3d-shared-context-direct-composite.md) | Micro3D 共享 WebGL2 上下文直接合成：持久 FBO 纹理 + 透明 2D 叠加层，按需回写与 GameCanvas flush 迁移 | 接受 |
| [ADR-0040](./0040-interpreter-hotpath-and-frame-budget.md) | 解释器热路径缓存与宿主帧内多切片：按需读钟、常量池/虚方法解析缓存、8ms 帧内连续切片 | 接受（帧节奏与时钟源由 ADR-0045 修订） |
| [ADR-0041](./0041-interpreter-batch-loop-and-release-sourcemap.md) | 解释器批处理主循环（局部 pc/帧状态、批次计数、DataView 缓存）与发布构建 sourcemap | 接受 |
| [ADR-0042](./0042-canvas-mode-rasterizer-and-canvas2d-sync.md) | Canvas 模式软件光栅器快路径/增量插值/零分配裁剪，隐藏 Canvas2D 整屏清屏跳过回读与无拷贝 ImageData | 接受 |
| [ADR-0043](./0043-webgl1-shared-context-and-pixel-source.md) | WebGL1 共享上下文 GPU 后端（GLSL ES 1.00 变体/打包 uniform/VAO 回退）、直接合成与像素权威源直传，新增只读渲染统计 | 接受 |
| [ADR-0044](./0044-webgl2-rendering-pipeline-optimizations.md) | WebGL2 渲染管线分阶段优化：overlay 跳过/脏标记、`texStorage2D`、M3G 矩阵合并与状态/shader 缓存、Micro3D 单次 VBO 与零分配准备 | 接受 |
| [ADR-0045](./0045-runtime-clock-and-game-speed.md) | 运行时时钟统一注入与 Web 游戏倍速：所有 Java 时间读 `Runtime.now()`，宿主虚拟时钟按逻辑帧推进，直接/OS 共用帧切片，1×/2× 仅靠逻辑帧数缩放 | 接受（修订 ADR-0040 帧节奏） |
| [ADR-0046](./0046-logic-frame-rate-tiers.md) | 逻辑帧率档位与倍速正交：10–60 Hz 档位决定单步虚拟时间，倍速放大每秒逻辑帧数，直接/OS 共用 `planLogicSteps` 节拍规划 | 接受（修订 ADR-0045 固定 1/60 假设） |
| [ADR-0047](./0047-async-native-wait-and-resume.md) | 原生方法的协作式异步等待与恢复：等待描述符、线程挂起/调度器恢复、取消，以及嵌套原生回调不得挂起 | 接受（扩展 ADR-0003） |
| [ADR-0048](./0048-network-transport-and-authorization.md) | 真实 HTTP 经 PAL 注入与按套件授权：默认关闭、`NetworkBackend`、授权界面、整包缓冲与分阶段落地 | 接受（修订 ADR-0001 / ADR-0004 的网络边界） |
| [ADR-0049](./0049-browser-network-adapter-and-grants.md) | 浏览器网络适配器与按套件授权：可取消授权、会话关闭钩子、代理契约、默认限制与授权持久化 | 接受（落实 ADR-0048 阶段 3–4，扩展 ADR-0047 的取消路径） |
| [ADR-0050](./0050-proxy-target-header.md) | 代理目标改用 `X-Proxy-Target` 请求头：标准 nginx 不解码 `$arg_*`，避免 `?url=` 查询参数契约 | 接受（修订 ADR-0049 的代理契约） |
| [ADR-0051](./0051-browser-tcp-gateway.md) | 浏览器 TCP 支持采用独立 WebSocket 网关（`j2me-socket.v1`）：白名单、Origin、私网限制、TLS 校验与资源上限；模拟器 socket 接入后续阶段 | 被 ADR-0052 取代 |
| [ADR-0052](./0052-drop-tcp-network-games.md) | 放弃 TCP/UDP 类网游支持：移除 `apps/gateway`，浏览器网络范围限定为 HTTP/HTTPS，TCP/UDP 类网游改用 PC 端模拟器 | 接受 |
| [ADR-0053](./0053-remove-proxy-setting-panel.md) | 移除设置面板的代理地址配置：代理地址仅来自 `?netProxy=` 与 `VITE_NETWORK_PROXY`，不再读写 `j2me:network-proxy` | 接受（修订 ADR-0049 的代理地址来源） |
| [ADR-0054](./0054-remove-ngage-device-profile.md) | 设备档案移除 Nokia N-Gage：用户可选档案仅保留 S700 与 Nokia 6600，旧值回落默认 S700；低层 176×208 屏幕尺寸保留 | 接受（修订 ADR-0026 的设备档案列表） |
| [ADR-0055](./0055-remove-20hz-50hz-frame-rates.md) | 逻辑帧率档位移除 20 Hz 与 50 Hz：可选档位收窄为 10 / 15 / 30 / 60 Hz，旧值回落默认 60 Hz | 接受（修订 ADR-0046 的档位列表） |
| [ADR-0056](./0056-default-allow-network.md) | 默认允许所有应用联网：移除按套件/按 origin 授权弹窗、`j2me:network-grants` 与设置面板「网络」分组，保留协议/私网/代理/资源限制 | 接受（修订 ADR-0048 的按套件授权与 ADR-0049 的授权界面） |
| [ADR-0057](./0057-pixel-font-gamehanfont.md) | 点阵字体由 Ark Pixel 切换为 GameHanFont 10 / 12 / 14 / 16px：原生 14px、覆盖 GB2312 全量汉字与符号，`j2me.font.set` 改为 `gamehanfont` | 接受（修订 ADR-0005 / ADR-0028 的随包字体选择） |
| [ADR-0058](./0058-support-jsr-ret.md) | 解释器支持旧式子程序 `jsr` / `jsr_w` / `ret` / `wide ret`：按 JVM 语义执行，保留 `hasSubroutines` 标记与结构校验 | 接受（修订 ADR-0004 的 `jsr`/`ret` 边界） |
| [ADR-0059](./0059-service-worker-offline-shell.md) | Web 宿主 Service Worker 离线应用外壳：预缓存非 sourcemap 产物、用户确认后更新、保留两代缓存与 `?sw=0` 应急清理 | 接受 |

## 写作约定

- 文件名：`NNNN-短横线英文.md`，编号递增，不复用；
- 结构：背景、决策、后果（含被否决的备选方案）；
- 代码与测试必须能指向具体 ADR；修改既有决策时新增 ADR，而不是原地重写历史。
