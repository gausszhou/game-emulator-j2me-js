# Changelog 更新日志

本项目所有重要变更都记录在此文件。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased] 未发布

### Added 新增

- **Web 宿主 Service Worker 离线应用外壳（ADR-0059）**：生产构建由 Vite 插件生成
  `dist/sw.js`，预缓存 HTML、JS/CSS、点阵字体、商店清单/图标等全部非 sourcemap 产物；
  首次在线访问后断网仍可打开页面并运行已安装/导入到 IndexedDB 的游戏，远程示例 JAR
  仍需联网。新版本进入 waiting 后页面底部提示「刷新后生效」，游戏运行时暂缓显示，
  用户确认后才激活新版本；缓存保留当前与上一版，`?sw=0` 可注销并清理外壳缓存。
- **手机模型位置切换**：设置面板「画面设置」新增「机身位置」选项，可在「居上 / 居中 / 居下」
  之间切换，默认居上；工具栏留在页面顶部，手机模型在剩余高度内定位，选择持久化到
  `localStorage` 的 `j2me:device-position`。
- **数字键盘显示开关**：设置面板「按键显示」新增「显示数字键盘」开关，默认开启；
  关闭后隐藏机身的 3×4 数字键盘，方向键与功能键仍保留，选择持久化到
  `localStorage` 的 `j2me:show-keypad`。
- **NES / GBA 音频风格**：设置面板「音效设置 → 音频风格」新增 `NES` 与 `GBA` 两档，
  与现有现代 / 复古 / 8Bit 一样作用于 MIDI 配器、音效波形与 PCM 重采样/量化，
  选择持久化到 `localStorage` 的 `j2me:audio-style`。
- **vConsole 调试面板**：设置面板新增「调试设置 → vConsole 调试面板」开关，默认关闭；开启时按需加载
  `vconsole` 并在页面内显示日志 / 网络 / 元素面板，关闭后隐藏面板与悬浮按钮，选择持久化到
  `localStorage` 的 `j2me:show-vconsole`（亦可用 `?vconsole` 临时开启）。
- **浏览器网络适配器与默认联网（ADR-0048/0049/0056）**：
  Web 宿主默认接入 `NetworkBackend`，所有应用的 `http`/`https` 请求默认放行，不弹授权询问；
  可通过 `?netProxy=` 或 `VITE_NETWORK_PROXY` 配置受控 CORS 代理；
  默认禁止回环/私网目标（可由宿主选项或 `VITE_NETWORK_ALLOW_PRIVATE` 显式放行），
  响应 8 MiB / 请求体 1 MiB / 每套件并发 4 / 全局并发 16 / 30s 超时，超并发 FIFO 排队；
  会话销毁会取消在途请求。代理契约与部署要求见 `docs/network-proxy.md`。
- **可取消的网络授权接口与会话关闭钩子**：`NetworkBackend.authorize` 返回可取消的授权操作，
  `NetworkBackend` 增加可选 `close()`；`DisplayHost` 在 `shutdown` 与 MIDlet 自毁时通知网络后端
  取消在途请求（浏览器后端默认放行，ADR-0049 / ADR-0056）。

### Fixed 修复

- **解释器支持旧式子程序（`jsr` / `jsr_w` / `ret` / `wide ret`）**：未预验证或由老 `javac`
  生成、未内联 `finally` / `synchronized` 子程序的 MIDlet 不再在启动时因
  「不支持子程序调用（jsr/ret）」退出；按 JVM 语义压入返回地址、跳转并在 `ret` 时返回，
  并校验 `ret` 目标地址（ADR-0058，修订 ADR-0004 的 `jsr`/`ret` 边界）。
- **Java 1.3 / 1.4 老字节码兼容补齐**：解释器支持数组的隐式 `clone()`（字节码
  `invokevirtual [I.clone`），`invokespecial` 按 `ACC_SUPER` 从直接父类开始查找；
  class 文件常量池按 modified UTF-8 解码，支持 `\u0000` 与代理对/增补平面字符。
- **设置面板无法选中文字**：`@contextmenu.prevent` 与 `@selectstart.prevent` 从根 `<main>` 收窄到 `.device`，
  只继续禁止机身按键/屏幕的长按选词与系统菜单，设置面板、错误报告等界面恢复文本选择。
- **隐藏 Canvas2D 回读告警**：浏览器宿主的主隐藏 canvas 仍关闭 `willReadFrequently` 走 GPU 路径，
  像素回读改为先 `drawImage` 到带 `willReadFrequently` 的软件暂存 canvas 再 `getImageData`；
  `Canvas2DSurface` 新增可选 `readImageData` 宿主钩子，`syncPixelsFromCanvas` 与重叠 `copyArea` 统一走该回读路径。
- **解释器热路径与游戏帧率**：
  `Interpreter.runSliceInner` 只在 `sleepUntil !== 0` 时读 `Date.now()`（到期清零），不再每条字节码调用时钟；
  按 `ClassFile` + 常量池下标缓存字段/方法引用解析（声明类、静态/实例槽位键、参数槽数、调用目标）与虚方法查找结果；
  `Runtime.normalize` 对已是 `/` 分隔的内部类名跳过正则替换；
  Web 直接模式与 `RuntimeSession.step()` 改为单帧 8ms CPU 预算内连续切片（上限 32 次），线程不可运行或 `serviceRepaints` 忙等让出即停，并暴露 `Interpreter.lastSliceYielded`。
  真实套件（狂野飙车 3/4）实测解释器占用与加载/动画帧率明显改善（ADR-0040）。
- **同步回调步数上限误判正常渲染**：将 `Interpreter` 单次同步回调（`paint` / `<init>` / `<clinit>`）的步数上限从 8M 提高到 64M。
  狂野飙车 4 在加载界面单次 `paint` 会逐像素生成 154 张精灵图（约 2200 万条字节码），旧上限会把它误判为死循环并关闭应用；新上限保留死循环保护，同时容纳这类真实长计算。

### Changed 变更

- **息屏与音量改为机身侧键**：顶部工具栏移除息屏与音量按钮，改为手机模型右侧的电源键
  与音量加减键（参考 `game-emulator-mrp-js` 的侧键样式）；电源键切换屏幕点亮/熄灭，
  音量键在 0 / 20 / 40 / 60 / 80 / 100 档位间逐档增减，到边界后保持不动。
- **点阵字体由 Ark Pixel 切换为 GameHanFont（ADR-0057）**：随包字体改为 GameHanFont v0.2.10 的
  10 / 12 / 14 / 16px WOFF2（由上游 TTF 转换），覆盖 GB2312 全部汉字、符号与 ASCII；
  14px 应用档改用原生 14px 黑体，不再由 12px 字体缩放二值化；Symbian 外壳字体栈、
  设备字体集标识（`j2me.font.set` → `gamehanfont`）与授权文件同步更新。
- **「显示 FPS」迁入「调试设置」分组**：设置面板「显示 FPS」开关及说明从「画面设置」移到「调试设置」分组，
  与 vConsole 调试面板并列。
- **默认允许所有应用联网（ADR-0056）**：移除按套件/按 origin 授权弹窗、
  `NetworkPermissionController`、`localStorage` 的 `j2me:network-grants` 持久授权与设置面板
  「网络」分组；浏览器 `NetworkBackend` 在协议、回环/私网与代理配置检查通过后直接放行请求，
  保留大小/并发/超时/取消限制与 `VITE_NETWORK_ALLOW_PRIVATE`。
- **数字键盘 0 键图标间距收紧**：0 键右侧地球图标底部横线向上收拢，缩小上下间隔，
  并将图标整体下移、与按键内容垂直居中。
- **逻辑帧率移除 20 Hz 与 50 Hz 档位（ADR-0055）**：设置面板可选档位收窄为
  `10 / 15 / 30 / 60 Hz`（默认 60 Hz），旧 `j2me:logic-fps` 值 `20` / `50` 回落默认值。
- **手机外壳布局微调**：机身边框到屏幕的留白由 31.5px 收紧到 22px（机身宽 315px→296px）；
  方向键外圈由 75px 放大到 80px，确认键中心响应区由 39×39 缩小到 36×36；
  底部三键导航与数字键盘的间距收紧（导航高度 46px→42px、上边距 8px→2px）。
- **设备档案移除 Nokia N-Gage（ADR-0054）**：用户可选设备档案仅保留 Sony Ericsson S700
  （240×320，默认）与 Nokia 6600（176×220）；旧 `?device=nokia-ngage` 与持久化值回落默认
  S700，低层 176×208 屏幕尺寸能力仍保留供 Shell 与测试使用。
- **缩放档位移除 0.5×**：设置面板缩放按钮组与 `?zoom=` 合法值收窄为
  `1 / 1.25 / 1.5 / 2`，旧链接中的 `?zoom=0.5` 回落到默认 `1×`。
- **设置面板新增「游戏设置」分组**：位于「运行模式」与「音效设置」之间，收纳原有的「游戏速度」
  与「逻辑帧率」按钮组及其说明，不再混在「画面设置」中。
- **移除设置面板的代理地址配置（ADR-0053）**：设置面板「网络」不再提供代理地址输入与
  保存/清除按钮，只保留持久联网授权管理；删除 `localStorage` 的 `j2me:network-proxy`
  读写（`setProxyUrl`），代理地址仅来自 URL 参数 `?netProxy=` 或构建时
  `VITE_NETWORK_PROXY`，旧版本保存的代理值不再生效。
- **放弃浏览器 TCP/UDP 类网游支持（ADR-0052）**：移除独立网关 `apps/gateway` 与 `ws` 依赖，
  `socket://`/`ssl://`/`datagram://` 等不在支持范围；TCP/UDP 类网游改用 PC 端模拟器，
  现有 HTTP/HTTPS 网络能力不变。
- **浏览器代理目标传递方式（ADR-0050）**：目标 URL 改由 `X-Proxy-Target` 请求头发送，不再注入
  `<proxy>?url=` 查询参数；标准 nginx 的 `$arg_*` 不做百分号解码，现有基于变量的
  `proxy_pass` 配置改用请求头即可直接工作。部署示例与检查清单见 `docs/network-proxy.md`。
- **端到端测试统一入口**：`tests/e2e/` 目录整合原 `scripts/e2e-*.mjs`、`os-shell-e2e.mjs`、`direct-mode-e2e.mjs`，
  抽出共享的 CDP、Chrome 生命周期、静态 Web 服务、Node VM 事件泵、像素探针与统一报告模块；
  新增 `pnpm e2e` / `pnpm e2e:no-rom` / `pnpm e2e:rom`，CI 改跑 `pnpm e2e:no-rom -- --skip-build`，
  报告与截图汇总到 `.tmp/e2e/`；诊断脚本移到 `tests/e2e/diagnostics/`。
- **OS 任务列表按键调整**：左软键由「清空」改为「关闭」当前选中的任务（结束该会话并留在任务列表），任务列表页的主页键改为清空全部任务；应用内的主页键仍挂起当前任务回主菜单。
- **Micro3D WebGL2 零分配批次准备与单次 VBO 上传（ADR-0044 阶段 3）**：
  顶点数据直接写入可扩容 `Float32Array`，批次状态比较原地复用 `BatchState` 不按图元分配；
  一帧全部批次顶点只做一次 VBO 上传（容量内 `bufferSubData`），各批次按区间 `drawArrays`
  并保持原绘制顺序/混合语义；片元 shader 按纹理/球面/colorkey/裁剪/跳边组合懒编译缓存；
  共享上下文每帧复位纹理绑定/状态缓存，程序按需首次使用时设置帧级 uniform 并去重。
  `createDrawFrame(..., true)` 用 `peekPixels()` 不触发隐藏 Canvas2D 回读，直接把懒同步
  回调交给后端，仅直接合成首帧或合入 CPU 叠加层需要背景像素时才 `syncPixels`。
- **M3G WebGL2 热路径矩阵合并与 uniform/纹理状态缓存（ADR-0044 阶段 2）**：
  fast 顶点着色器改为每帧合并的 `uViewProjection * uModelMatrix`，每 draw 只上传模型矩阵；
  按 program 按值缓存 uniform（帧级 uniform、alpha/fog/纹理元数据/矩阵/混合色、模型与材质矩阵、
  光照 uniform 数组），未变化不再调用 GL；共享上下文每帧复位纹理单元/绑定缓存并跳过重复
  `activeTexture`/`bindTexture`；`prepareM3gBackendTextures` 支持复用纹理单元描述符避免每 draw 分配。
- **WebGL2 呈现器 overlay 跳过与不可变纹理（ADR-0044 阶段 1）**：
  `Surface` 新增 `overlayRevision` / `overlayEmpty`，GPU 直接合成清空叠加层、`Graphics`
  overlay 2D 绘制与 `GameCanvas.flushGraphics` 迁移 GPU 帧时同步更新；`WebGlFramePresenter`
  在合成路径 overlay 为空时跳过纹理上传并用 `uHasOverlay=0` 分支只采样场景底图，修订号
  未变时复用已有 overlay 纹理；WebGL2 纹理改用 `texStorage2D` 不可变 `RGBA8` 分配、
  尺寸变化才重建。
- **WebGL1 共享上下文 GPU 渲染与像素权威源直传（ADR-0043）**：
  `glShaders.ts` 新增 WebGL1/WebGL2 能力封装（`bindAttribLocation`、
  `OES_vertex_array_object` VAO 回退、uniform 上限查询、`RGBA`/`DEPTH_COMPONENT16`
  格式）；呈现器合成 shader、M3G 与 Micro3D 后端生成 GLSL ES 1.00 变体，
  M3G 片元 uniform 打包到 15 个向量以内，Micro3D WebGL1 用 `texture2D` 最近邻
  归一化坐标替代 `texelFetch`。`FramePresenter` 暴露共享 `gl`/`webgl2`，
  `syncM3gBackend` / `syncM3dBackend` 在 WebGL1 模式下共享呈现器上下文并直接
  合成 GPU 纹理，不再创建隐藏 WebGL2 上下文或每帧 `readPixels`，失败回落软件。
  `Canvas2DGraphics` 新增 `canvas2dCurrentCanvasOf()`，呈现器与 OS 宿主在像素被
  M3G/Micro3D 软件光栅器或外部直接写入时直接上传原始 RGBA 缓冲，避免
  `prepareCanvas()` 的整帧 `putImageData` 往返。`window.__j2me.rendererStats`
  与 `m3gStats`/`m3dStats` 新增 `readPixelsCalls` / `readPixelsBytes` /
  `textureUploads` / `textureUploadBytes` 只读统计（Chrome headless 实测
  WebGL1 JBenchmark3D 3D 场景 `readPixelsCalls=0`，WebGL1/WebGL2 均正常渲染）。
- **Canvas 模式 3D 渲染与 Canvas2D 像素同步优化（ADR-0042）**：
  M3G 软件光栅器拆出平滑单纹理/无纹理/不透明 RGBA MODULATE 快路径并按扫描线增量插值，
  单纹理状态外提、重复坐标取模与字节归一化查表；裁剪/投影/ClipVertex/ScreenVertex 改为池化复用，
  完全在近远裁剪面内的三角形跳过裁剪与拷贝。Canvas2D 模式下 `Graphics3D.bindTarget` 改用
  `peekPixels()`，整屏着色清屏的渲染跳过隐藏 canvas `getImageData` 回读，非全覆盖/无清屏才同步；
  `Canvas2DSurface` 提供可选 `imageDataFromPixels` 宿主钩子，浏览器端直接以原始 RGBA 缓冲构造
  `ImageData`，上传像素不再每帧 `createImageData` + 复制。`pnpm bench:m3g` 从约 212 FPS 提升到约 298 FPS，
  既有 golden 逐像素一致。
- **解释器批处理主循环与发布 sourcemap（ADR-0041）**：
  `Interpreter.runBatch` 合并 `runToDepth` / `step` / `runSliceInner` 的执行循环，帧内连续分派时把
  `code/view/stack/locals/pc` 留在局部变量，只在换帧、异常、invoke、return、监视器让出或调度边界同步回 `Frame`；
  `instructionsExecuted` 按批次累加，死循环步数改为批次局部计数并由 `noteYield` 的 `yieldEpoch` 清零；
  方法字节码的只读 `DataView` 按 `Uint8Array` 缓存复用；`pnpm bench` 中整数循环、数组、虚调用等吞吐显著提升。
  `apps/web` 发布构建（含 GitHub Pages）启用外部 sourcemap，浏览器 Performance 可直接定位到 TS 源文件行号。
- **渲染管线优化（ADR-0038）**：
  OS 模式改为按脏标记上屏：`RuntimeSession.paintedLastStep` 只在 `step()` 实际触发应用重绘时为真，
  `OsHost` 只在此前有壳状态变化、应用重绘或状态栏分钟变化时调用 `SymbianUi.render()`，静态菜单/待机/暂停应用不再 60fps 全量刷新 zrender；
  WebGL 呈现器在非 overlay 且存在隐藏 Canvas2D 时直接把隐藏 canvas 作为 `texImage2D`/`texSubImage2D` 源，不再读取 `surface.pixels` 触发 `getImageData` 整帧回读；
  `textPainter` 字形与着色 canvas 缓存改为按条目数（256）+ 像素预算（1,000,000）淘汰的 LRU；
  不可变 `Image` 的隐藏源 canvas 跨目标 Surface 共享（`setCanvas2DFactory` 重置、`markPixelBufferDirty` 失效），
  `drawRegion` 恒等变换走直接 `drawImage` 快路径；`Surface.peekPixels()` 供 M3G GPU 帧关联查找避免热路径回读
- **Web 默认渲染器改为 Canvas2D**：`rendererMode` 缺失/非法时默认 `canvas2d`，
  `createFramePresenter` / `createOffscreenPresenter` 缺省走 2D，`?renderer=` 缺失/未知也回落 2D；
  WebGL 呈现器与 M3G WebGL2 后端仅在用户显式选择 WebGL（或 `?renderer=webgl1` / `?renderer=webgl2`）时启用；
  渲染器设置区分 WebGL1 与 WebGL2，显式选项只创建对应版本上下文；呈现器 API 显式传入
  `auto` 或旧版 `webgl` 时仍按 WebGL2 → WebGL1 → 2D 探测（ADR-0032 / ADR-0035）
- **长按不触发文本选择**：Web UI 禁用按钮/手机外壳的文本选择与长按系统菜单，
  子元素补齐 `user-select` / `-webkit-touch-callout`，导航键取消 `touch-action` pan 手势
- **字体**：移除 `packages/midp` 内置的 5×7 点阵字形数据（`classic5x7.ts`、`Font.glyph`/`glyphHeight`
  与 `Graphics` 点阵降级路径），核心不再内置字形；Web 端统一由宿主 `TextPainter` 提供
  GameHanFont / 系统字体字形。未注入绘制器时保留占位度量，文字绘制为空操作；单测与 goldens 使用
  6×8 占位块绘制器。

### Added 新增

- **MIDP 网络执行基础与 HTTP/HTTPS（ADR-0047/0048 阶段 1–2）**：`Runtime.suspend` 支持原生方法
  经线程挂起、调度器恢复等待宿主异步操作，拒绝原生回调内部的嵌套等待并支持中断/关闭取消；
  PAL 新增 `NetworkBackend` / `NetworkRequest` / `NetworkResponse` / `NetworkError`，
  `HostServices.network` 可按应用注入；MIDP 实现 `HttpConnection` / `HttpsConnection` 三态、
  GET/POST/HEAD、请求/响应头、整包缓冲输入/输出流与超时映射。未注入后端时行为不变，
  浏览器适配器、授权界面与真实证书信息待阶段 3。
- **设置面板运行模式切换**：新增「运行模式」分组，可在「OS 模式」（默认）与「直接模式」间切换；选择持久化到 `localStorage` 的 `j2me:mode`，点击当前模式也会保存为默认，真正切换时移除 URL 的 `os` / `jar` 覆盖并替换历史记录后重新加载以重建宿主；URL `?os=1` / `?os=0` 仍可强制覆盖。
- **Web 游戏速度 1× / 2×**：设置面板「画面设置」新增「游戏速度」按钮组（默认 1×，可切 2×，持久化到 `localStorage` 的 `j2me:game-speed`）；宿主每个逻辑帧推进固定虚拟时间并按倍速提高每秒逻辑帧数，Java `Thread.sleep` / 定时器 / `System.currentTimeMillis` / `Date`、LCDUI Alert 超时与媒体计时都读运行时注入时钟；直接模式与 OS 模式共用帧内切片策略（ADR-0045）。
- **Web 逻辑帧率档位**：设置面板新增「逻辑帧率」按钮组（10 / 15 / 20 / 30 / 50 / 60 Hz，默认 60 Hz，持久化到 `localStorage` 的 `j2me:logic-fps`）；档位决定每个逻辑帧推进的虚拟时间（`1000 / Hz`），与倍速正交（倍速只放大每秒逻辑帧数），直接模式与 OS 模式共用 `@gausszhou/j2me` 的 `planLogicSteps` 节拍规划（ADR-0046）。
- **OS 设置页应用排序**：设置页新增「应用排序」，可在「按时间」（最近启动优先，默认）与「按名称」（中文按拼音、英文忽略大小写）之间切换并持久化到 OS 存储；切换后主菜单列表/宫格立即按新顺序刷新。
- **Web 可选 FPS 浮层**：设置面板新增「显示 FPS」开关（默认关闭，持久化到 `localStorage`），开启后在页面左上角只显示模拟器实际绘制帧率（IFPS），不再显示宿主刷新率（FPS）。
- **OS 主菜单导出应用**：主菜单应用选项页新增「导出应用」，选择后把该应用所属套件的 JAR 以 `<应用名>.jar` 下载到本地文件；商店选项页保持原有条目不变。
- **IFPS 真实帧率显示**：机身左上角在原有 `FPS`（宿主 rAF 刷新率）旁新增 `IFPS`（每秒实际发生渲染/应用重绘的游戏帧数），直接模式与 OS 模式均统计；`window.__j2me.ifps` 同步暴露，暂停或静态画面时 IFPS 会自然降到 0。
- **运行错误弹窗（移动端可复制）**：直接模式与 OS 模式运行期异常/启动失败统一弹出错误提示，展示摘要、错误详情与最近诊断；主按钮复制完整错误报告（优先 Clipboard API，失败回退 `execCommand("copy")`），移动端支持长按文本手动复制/选择，弹窗打开时屏蔽游戏键盘输入并支持 Esc/关闭按钮关闭；报告包含时间、场景、页面、UA、堆栈与诊断日志尾部并带长度上限
- **显式 JAR 文件选择入口**：顶部工具栏新增「选择 JAR 文件」按钮与 file 图标，直接模式（含运行中）与 OS 模式都可打开系统文件选择器；直接模式未运行时点击屏幕的快捷入口保留，运行中不再抢占游戏点击；隐藏 input 接受 `.jar,application/java-archive` 并在每次选择后清空值以便重复选择同一文件
- **Micro3D 共享 WebGL2 上下文直接合成（ADR-0039）**：Web 宿主新增 `WebM3dBackendSlot`，按呈现器在共享 WebGL2 / 独立回读上下文间同步；共享 WebGL2 时 Micro3D 渲染到持久 FBO 纹理，不再每帧 `readPixels` 回写，CPU 2D 使用透明叠加层（`Surface.overlayDirty`），下次 3D 绘制前按 source-over 合入 GPU 底图；呈现器合成支持 `GpuTextureFrame.flipY` 翻转 FBO 行序；软件回退/dispose/渲染器切换通过 `releaseGpuFrame` 按需回写，`GameCanvas.flushGraphics` 迁移 GPU 帧关联；独立上下文路径保持原回读实现
- **M3G 可选 WebGL2 渲染后端（Phase 3）**：MIDP 新增 `M3gRenderBackend` 接口与
  `DisplayHost` / `RuntimeSession` 注入通道，Web 宿主实现 `apps/web/src/emulator/m3gBackend.ts`，
  CPU 完成变换/蒙皮/形态键/光照，WebGL2 完成裁剪、深度、双纹理单元混合与雾并回写 RGBA Surface；
  后端不支持或失败时整帧回落软件光栅器，支持 `?m3g=webgl` / `?m3g=software`，软件 GL 环境自动保持软件路径（ADR-0031）；
  与 WebGL 呈现器共享上下文时，M3G 场景纹理直接交给呈现器与透明的 2D 叠加层（HUD/GameCanvas flush）合成，
  热路径不再整帧 `readPixels`；半透明叠加层保持直通 alpha（ADR-0033）
- **Web 可读性**：页面与设备外壳字体栈统一为
  `system-ui, -apple-system, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif`
- **Micro3D 可选 WebGL2（GLES2）后端**：`packages/midp/src/m3d/backend.ts` 新增 `M3dRenderBackend` 接口与图元提交帧，核心保留 CPU 骨骼动画/变换/投影/光照，
  把三角形/线段/点交给宿主；`apps/web/src/emulator/m3dBackend.ts` 实现 WebGL2 光栅化、深度测试、`texelFetch` 纹理/球面贴图、colorkey 与替换/平均/加/减混合，
  并回写 Surface 像素；支持 `?m3d=software|webgl`（默认 auto，软件 GL 自动回退），失败自动回落软件光栅器，`window.__j2me.m3dRenderer/m3dStats` 可观测（ADR-0037）
- **Web 2D 渲染改用隐藏 Canvas2D**：浏览器宿主安装 `Canvas2DFactory`，LCDUI `Graphics` 的 2D 绘制直接落到每块 `Surface`/`Image` 对应的隐藏 `<canvas>`（Canvas2D/Skia），
  可见 canvas 只需一次 `drawImage` 上屏；OS 模式无滤镜时直接把隐藏 canvas 作为 zrender 图像源，`GameCanvas.flushGraphics` 两端都有 Canvas2D 后端时直接 `drawImage` 复制；
  `Surface.pixels` / `Image.pixels` 按需 `getImageData` 回读，M3G 软件光栅器、视频覆盖层、DirectGraphics 等外部写像素后标记脏并在下次绘制前重新上传；
  Node/无工厂环境继续走原有逐像素路径，goldens 与 Node 语义基线不变（ADR-0036）
- **Web 渲染器设置**：设置面板「画面设置」新增渲染器切换（Canvas2D / WebGL1 / WebGL2），即时替换 canvas 并重放当前画面，
  持久化到 `localStorage` 的 `j2me:renderer`；OS 模式同步切换应用帧呈现器；旧值 `webgl` 兼容迁移为 `webgl2`
- **WebGL 帧呈现器**：新增 `apps/web/src/emulator/presenter.ts`，直接模式与 OS 模式应用帧
  在显式选择 WebGL 时走 WebGL2/WebGL1（零拷贝 `texSubImage2D` + shader LCD 滤镜，`NEAREST` 采样），
  WebGL 不可用或初始化/上下文丢失时安全回落 2D Canvas（构造失败且目标 canvas 已占用时改用新 canvas），
  支持 `?renderer=2d` / `?renderer=webgl`；渲染器设置切换会即时同步 M3G 后端槽（ADR-0033）；
  `SymbianUiOptions.presentAppFrame` 让宿主接管应用帧源，去掉 OS 模式的双重复制与 JS 滤镜。
  最终像素与 2D 路径逐像素一致（ADR-0030）
- **M3G WebGL2 顶点快路径与静态几何缓存**：顶点着色器接管模型/视图/投影变换、法线变换与
  平行光/点光/聚光灯及材质颜色计算，静态 VertexBuffer/IndexBuffer 以 VAO/VBO/IBO 按
  revision 缓存复用；纹理参数与 MAX_TEXTURE_SIZE 缓存，快路径/回落路径统计通过
  `window.__j2me.m3gStats` 暴露；帧内 GL 状态去重（cull/depth/blend/mask）并一次性设置
  UNPACK 像素存储状态；蒙皮/形态键/平直着色光照等组合继续 CPU 回落（ADR-0034）
- **核心类库补齐与自检**：CLDC/MIDP 全部 native 方法均有实现（`ByteArrayInputStream.mark/reset/markSupported`、
  `Character/Integer/Long.digit` 完整 2–36 进制、`Long.byteValue/shortValue`、`Thread.activeCount/exit` 与
  优先级常量、`MIDlet.notifyPaused/resumeRequest/platformRequest/checkPermission` 正确签名、
  `MIDletStateChangeException` 构造器、RMS `RecordEnumeration/RecordFilter/RecordComparator/RecordListener`
  接口形状），并加入全量 native 自检守卫
- **JVM 字段解析**：`getstatic/putstatic` 按 JVMS 沿继承链解析到实际声明类并触发其 `<clinit>`，
  修复通过子类名访问父类静态字段时的槽位错位与初始化遗漏
- **LCDUI / MIDP 语义**：`Graphics.drawImage/drawRegion/drawRGB` 统一 Source Over 半透明合成，
  校验 `drawRegion` 变换/锚点/越界/同图绘制与 `drawRGB` 数组越界（`ArrayIndexOutOfBoundsException`）；
  `List` 支持 MULTIPLE 选中标志、图片元素、`setSelectedIndex(int,boolean)` 与参数校验；
  高等级屏幕子类按键分派、Canvas Ticker 渲染与灰度着色补全
- **Web 默认硬件映射**：`browserServices.ts` 将浏览器 DeviceMotion/DeviceOrientation 映射到 JSR-256 传感器，
  `getUserMedia` 映射到 `capture://video` 采集与 `MediaRecorder` 录制，Web Bluetooth 仅暴露已授权设备并支持
  用户手势请求新设备；不伪造硬件、不默认注入消息网关（ADR-0024 修订）
- **MMAPI 宿主媒体链路**：新增 `MediaBackend.videoStart`/`videoStop`/`videoSeek`、
  `captureContentTypes`/`captureContentType`，支持 `capture://` 定位器与 `getSupportedProtocols`/
  `getSupportedContentTypes` 按协议过滤，`setMediaTime` 关闭后抛 `IllegalStateException` 并支持负值跳转结尾
- **WMA 协议补全**：`sms://`/`mms://`/`cbs://` 地址与端口/服务器通配路由、MMS 仅 multipart、CBS 只接收、
  GSM 7-bit/UCS-2/二进制/multipart 分片计数、`MessagingGateway` 透传 protocol/port 与按端口投递/监听
- **M3D 渲染细节**：光照/卡通着色、材质 colorkey/blend、sphere map 近似、命令列表裁剪与线段/点精灵图元
- **Symbian UI 重构为 zrender**：`packages/symbian` 只保留状态机、只读 `ShellSnapshot`
  与纯几何布局；新增浏览器专用的 `packages/symbian-ui` 渲染器，由 zrender 绘制
  待机/菜单/安装/任务/设置/商店/应用视图并接管 OS 界面点击（ADR-0028）。
  MIDlet 触屏列入 ROADMAP 暂缓
- **应用商店** 已安装条目的左软键改为“选项”，打开现有四项目录；确认键直接启动应用
- **Web** FPS 调试浮层从机身右上角移到左上角
- **Web** 构建分包：OS 宿主与 zrender 只在 OS 模式按需加载；Vue、zrender 与
  `@gausszhou` 核心按包拆成缓存块，消除主包超过 500 kB 的告警

- **Web** 主题改为 **SVG 机身 + 真实按键 DOM**：不再使用参考截图贴图，
  所有按键可见、可点、可键盘聚焦；新增 `scripts/compare-boundary.py`
  按轮廓 IoU / 边界 F1 验收布局
- **Web** 页面背景改为白色，工具栏/游戏库/选择器改为浅色配色

- **Web** 宿主迁移到 Vue 3 + Vite：`App.vue`、`useEmulator`、`useLibrary`，核心仍保持 DOM-free（ADR-0011）
- **Web** 布局信息集中到 `src/layouts/`：每主题一个 CSS + `index.ts` 元数据 + 新主题/截图对比说明

- **Web** 主题：N-Gage / 经典（Nokia 216）按参考图做透明贴图 + SVG 按键命中层；精简为两个主题
- **Web** 新增键盘/手柄到手机按键的映射面板，支持逐键捕获、增删绑定、恢复默认并持久化
- **Web** 新增「显示响应区域」与「隐藏机身图片」开关（工具栏可直接切换）；游戏库改为右侧浮层/移动端弹窗，不再移动机身
- **Web** 经典（Nokia 216）改为 SVG 绝对定位按键层，按参考图像素坐标绘制；默认主题改为经典并排在主题列表首位
- **Web** 工具栏移除标题与 FPS，按钮统一 32px、SVG 图标、水平居中；FPS/分辨率/缩放/手柄状态移到机身下方单独一行
- **Web** 缩放改为整体缩放机身贴图与 SVG 响应区；删除 RG Nano 主题
- **Web** 界面精简：工具栏图标化、游戏库折叠、状态只显示 MIDlet 名称

- **Web** 手柄支持：标准布局十字键/左摇杆/A/B/X/Y/L1/R1/Start，边沿触发与摇杆滞回
- **Web** 移动端优化：流体画布、横屏并排布局、安全区、全屏按钮、禁用双击缩放
- **Web** 输入映射抽到 `src/input.ts` 并加 Vitest 覆盖

- **M6** 设备档案：Sony Ericsson S700 / Nokia 6230 / Samsung SGH-E700，`applyDeviceProfile` 写入平台与屏幕属性
- **M6** Nokia UI 垫片：`FullCanvas`、`DirectUtils`、`DirectGraphics`（drawImage/翻转旋转）、`UI`
- **M6** 真实 JAR 冒烟测试：本地存在 `.tmp` 样本时自动加载并跑 200 个切片
- **M6** 触摸方向键长按重复（400ms 后每 100ms 重复）
- **M6** 缓存 `Graphics` 句柄，避免每帧分配导致堆增长

- **M6** List 子类支持方向键移动选中项，FIRE/软键触发对应 `Command`
- **M6** `Image.createImage(Image, x, y, w, h, transform)` 区域截取
- **M6** `Canvas.getKeyName(int)`
- **M6** `LayerManager.insert(Layer, int)` 修正为 MIDP 的参数顺序

- **M6** `DisplayHost.render` 支持 List/Form 的子类（按继承链判断高等级屏幕）
- **M6** `Class.getResourceAsStream` 修默认包路径（不再拼出 `//file`），SudokuJ2ME 可读题面
- **M6** `String.valueOf(int/char/boolean/float/double/Object)` 按静态参数索引，补 `(I)` 重载
- **M6** 字节码描述符中的 `float` 参数按单槽计算
- **M6** 高等级屏幕（List/Form）不派发 `keyPressed/keyReleased`，避免缺虚方法崩溃

- **M6** long/double 字段的 `getstatic/putstatic/getfield/putfield` 按 high/low 两槽读写
- **M6** `GameCanvas.paint` 空实现（子类可只用 `getGraphics()` 绘制）

- **M6** `java.util.Timer/TimerTask` 真实调度：按 `dueTimerTasks` 在 `runSlice` 触发，支持单次/周期任务与 cancel

- **M6** `java/lang/StringBuilder`（Java 8 编译产物拼接字符串必需）：append(String/int/char/long/float/double/boolean/Object)、toString、length

- **M6** 真实 JAR 冒烟（FlappyPlane/MIT）驱动补齐：
  `TiledLayer(IIImageII)`、`Sprite(Sprite)` 构造器，`Graphics.setColor(r,g,b)`，
  `java.util.Timer`/`TimerTask` 最小实现（调度为空实现）
- **M6** 修正 `LayerManager.paint` / `Sprite.paint` / `TiledLayer.paint` 的接收者参数顺序（原先把 `this` 当成了 `Graphics`）

- **M4** `GameCanvas`：补 `(Z)V` 构造器、`getGraphics()` 离屏 surface、`flushGraphics()` 拷贝到宿主画面

- **M6 诊断** `Throwable.printStackTrace` 现在附带 Java 帧（类.方法@pc），真实游戏的静默异常可直接定位调用链

- **M7** 验收：Pages 部署成功（HTTP 200，含游戏库/触控按键），CI 全绿

- **M7** 移动端：虚拟方向键 + FIRE + 软键（Pointer Events），`pointer: coarse` 下显示；
  横屏时屏幕与按键并排；画布 `touch-action: none`

- **M7** 游戏库：IndexedDB 保存导入的 JAR，列表按最近游玩排序，支持点选载入、导出、删除

- **M7** 播放控制：暂停/继续、重置当前 MIDlet、FPS 面板、1×/1.5×/2× 缩放、PNG 截图下载
- **M7** 包体实测：Web 产物 gzip 45.5 KB（远低于 800 KB 预算）

- **M7** 文档刷新：README 里程碑/兼容性摘要/截图/ADR 链接，新增 `docs/adr/README.md` 索引，
  COMPATIBILITY 更新为 M5 现状与三款样本的真实状态

- **M5** `decodeTtl`：按 MMAPI 1.2 扩展 BNF 解码 TTL（tempo/resolution/block/repeat/volume/silence），
  `ToneControl` 常量修正为 VERSION=-2 等规范值；浏览器端按音序调度方波振荡器

- **M5** `RecordEnumeration`：按记录 id 顺序遍历、nextRecord/nextRecordId/hasNextRecord/reset/destroy/rebuild
- `RecordStore.enumerateRecords` 三个重载、add/removeRecordListener（监听暂不回调）

- **M4** `Graphics.drawRGB`：int 数组整块绘制，支持 scanlength 与 processAlpha
- **M4** `LayerManager.paint` 按 `setViewWindow` 设置裁剪区，绘制后恢复

- **M2** 事件线程：`DisplayHost.enableEventThread` + `dispatchEvents`，按键先入队再统一分派，
  Web 端每帧先派发事件再跑解释器；测试覆盖入队/分派顺序

- **M3** `Ticker`：构造/get/setString、`Displayable.setTicker/getTicker`、顶部文本条渲染

- **M3** `DateField`：DATE / TIME / DATE_TIME、get/setDate、ISO 日期渲染

- **M4** `Graphics.drawRegion`：8 种变换的子区域绘制（TRANS_NONE/MIRROR/ROT90/180/270 等）
- **M4** `Sprite.paint`、`TiledLayer.paint`、`LayerManager.paint` 真正按层/帧/tile 绘制

- **M4** `LayerManager`：层增删、viewWindow、查询；
- **M4** `TiledLayer`：单元格、fillCells、动画 tile、尺寸；
- **M4** `Sprite.collidesWith` 包围盒版（Sprite / TiledLayer / Image）

- **M4** `GameCanvas`：`getKeyStates` 位掩码与 `*_PRESSED` 常量、`flushGraphics`
- **M4** `Layer` / `Sprite`：位置、可见性、帧序列、参考点、变换；宿主维护按键位

- **M3** `Gauge`：交互/非交互、get/setValue（按 maxValue 夹取）、get/setMaxValue、进度条渲染

- **M3** `ChoiceGroup`：EXCLUSIVE/MULTIPLE/POPUP、append/insert/delete、选中项与 selected flags，
  Form 内渲染单选/复选标记
- **M2** `Throwable.printStackTrace` 现在把类名与消息写到输出回调，真实游戏的静默异常可见

- **M3** `TextField`：约束常量、密码/只读、最大长度、Form 内焦点切换与字符输入

- **M2** `String([BII,String)` 构造；`DataInputStream.readFully([BII)` / `readLong` / `readChar`
- **M6** 真实游戏《彩虹城堡 1》从启动崩溃推进到显示工作室 splash 画面

- **M5** 音频：`Manager.createPlayer(InputStream,type)`、`Player` 状态机、
  `VolumeControl`；WAV（8/16-bit PCM、单/双声道）解码为 Float32，
  浏览器端经 Web Audio 播放（ADR-0010）

- **M5** RMS 持久化：`RmsStorage` 适配器接口（load/save/remove/list），
  `DisplayHost` 注入宿主存储；Web 端用 `localStorage`（`j2me:rms:` 前缀），刷新不丢存档；
  快照带 `version` 字段

- **M3** `Form` 与 `Item`：`append(String/Item/Image)`、`insert/delete/deleteAll/get/set/size`；
  `StringItem`（PLAIN/BUTTON/HYPERLINK）、`ImageItem`、`Spacer`，宿主纵向排版与滚动

- **M3** 基础高层 Screen：`TextBox`（文本、最大长度、字符输入/退格）、
  `Alert`（模态显示、FIRE 返回原 Displayable）、`List`（append/insert/delete/选择移动）；
  宿主直接渲染，无需 Java `paint`

- **M3** `Canvas.getGameAction(int)`：方向键（-1..-5）与数字键 2/4/6/8/5/7/9/*/# 映射；
  `Canvas.UP` / `DOWN` / `LEFT` / `RIGHT` / `FIRE` / `GAME_A..D` / `KEY_NUM*` 静态常量

- **M3** Command 菜单：底部软键栏显示 `Command` 标签；多于一个时 F1 展开列表，
  方向键移动、回车/FIRE 触发；右软键优先找 `Exit` 命令，找不到才 `destroyApp(true)`

- **M2** `java.util.Date` / `Calendar` / `TimeZone`：epoch 毫秒、字段 get/set/add、
  `getInstance(TimeZone)`、UTC 默认时区与常用时区表

- **M2** 字符流：`Reader` / `Writer` / `InputStreamReader` / `OutputStreamWriter`，
  按 UTF-8 与 `ByteArrayInputStream` / `ByteArrayOutputStream` 互通；`Writer` 的字符串/字符数组重载

- **M2** `String` 补全：字节/字符数组构造、`equalsIgnoreCase`、`indexOf` / `lastIndexOf` 带起点、
  `startsWith(String,int)`、`replace`、大小写转换、`toCharArray` / `getChars`、`intern`、
  `valueOf(long/char/boolean/float/double/Object)`
- **M2** `StringBuffer` 补全：`append` 各重载、`insert`、`deleteCharAt` / `delete`、`reverse`、
  `setCharAt` / `setLength` / `capacity`

- **错误语义** 原生流检测到 null 缓冲区时抛 Java `NullPointerException`（可被 Java catch），
  `ByteArrayInputStream(null)` 构造不再直接中断；真实游戏的缺存档路径因此能正常收尾

- **M2** float/double：常量（`ldc` tag 4 / `ldc2_w` tag 6）、load/store、算术、比较、
  与 int/long 的转换、`freturn` / `dreturn`；`Math` 的 `sqrt` / `ceil` / `floor` /
  三角函数 / `abs` / `max` / `min` / `random`（ADR-0008）

- **M2** `java.util.Hashtable` / `Enumeration`：String 键按内容、其余按句柄；`keys` / `elements`
- **M2** `java.io.ByteArrayOutputStream` / `DataOutputStream`：`writeInt` / `writeUTF` 等，与 `DataInputStream` 互通
- **M2 基准** `scripts/bench.mjs`：整数循环、虚调用、数组、StringBuffer、异常路径五类，附返回值校验与 README 数字

- **M1.1** `Jar`：ZIP EOCD / 中央目录 / 本地头，store 与 deflate，CRC32 校验，拒绝 zip64 与加密条目
- **M1.1** `inflateRaw`：自实现 DEFLATE（stored / 固定 Huffman / 动态 Huffman），不引三方依赖
- **M1.1** `Attributes`：manifest / JAD 的 RFC 822 续行、UTF-8、大小写不敏感键
- **M1.1** `Suite`：套件属性、`MIDlet-1..n`、`MIDlet-Icon` 回退、JAD 覆盖 manifest、`ClassPath` 类索引
- **M1.2** `ClassFile.parse`：常量池全 tag、字段/方法/`Code`/异常表、指令边界与分支目标校验、
  `StackMap` / `jsr` / `ret` 检测、类版本 45–52
- **M1.3（起步）** `Interpreter`：显式调用帧、整数常量 / 局部变量 / 算术 / 分支 / switch、
  `getstatic` / `putstatic`、`invokestatic`（不递归 JS 栈）、`<clinit>` 主动初始化
- **M1.3（对象/数组）** `new` / 字段读写 / `newarray` / `anewarray` / `arraylength` / 数组读写、
  `invokespecial` / `invokevirtual` / `invokeinterface`、`checkcast` / `instanceof`；
  `Runtime` 增加数字句柄堆（对象与数组）
- **M1.3（异常）** `athrow`：当前帧异常表匹配（catch-all 与 catchType），未命中时沿调用帧
  向上展开，使用调用方 invoke 指令的 pc 查表
- **M1.4（起步）** 原生方法注册表 `(类名, 方法名, 描述符) → TS 函数`；核心类
  `java/lang/Object` / `System.arraycopy` / `Math.abs|max|min` 不占 `classCount`，
  `invokestatic` / `invokevirtual` / `invokespecial` 均可分派到原生实现
- **M1.4（字符串）** `ldc` 字符串常量与驻留表；`String` 常用方法、`StringBuffer.append`
  的 String / int / char 重载、`Integer.parseInt` / `toString`；堆里新增字符串句柄
- **M1.5（起步）** midp 侧 `Graphics`：颜色、裁剪、平移、`fillRect` / `drawRect` /
  `drawLine` / `fillTriangle` / `drawString` / `drawChar` / `drawChars`，锚点常量
- **M1.5（起步）** midp 侧 `Font`：内置 5×7 点阵字体（来自 Adafruit GFX，见 NOTICE）、
  `getHeight` / `getBaselinePosition` / `stringWidth` / `charWidth` / `glyph`
- **M1.5（图像）** PNG 解码器（zlib 包装 + Adler-32、filter 0–4、颜色类型 0/2/3/4/6、调色板 tRNS）、
  `Image.createImage` / `Image.fromRgba`、`Graphics.drawImage`（锚点、裁剪、alpha 混合）；
  `real-assets` 测试在三个真实 JAR 的 500 个 PNG 上全部通过（无样本时跳过）
- **M1.5（VM 绑定）** `Runtime` 原生对象堆（`allocateNative` / `hostAt`）与 `Interpreter.invokeVirtual`
  / `newInstance`；`javax.microedition.lcdui` 的 `MIDlet` / `Displayable` / `Canvas` / `Display` /
  `Graphics` / `Image` / `Font` 类签名与原生实现（`installLcdui` / `DisplayHost`）
- **M1.5（宿主）** Web 宿主支持拖放、点击选择、`?jar=` 与默认加载内置 `hello-canvas.jar`；
  键盘 → 键码（方向键与 FIRE）；`pnpm build:demo` 用测试用 class 生成器产出演示 JAR
- **M1.5（验收）** `app.test` 跑通「JAR → 套件 → MIDlet → startApp → paint 第一帧」，
  并验证内置演示的居中文字与按键换色
- **M1.5（Command）** `Command` / `CommandListener` 核心类与 `Displayable.addCommand` /
  `setCommandListener`；左软键触发首个 Command，右软键 `destroyApp(true)` + 退出
- **M1.5（golden）** `encodePng`（deflate stored 块，无 zlib 依赖）与 `pnpm goldens`；
  `tests/goldens/hello-canvas{,-key}.png` 逐像素比对
- **M1.5（宿主）** F1/F2 软键、`?jar=`、多 MIDlet 下拉选择；每个 MIDlet 独立 Runtime
- **M1.4（异常/Class）** `Throwable` 家族（Exception / RuntimeException / NPE / AIOOBE / CCE /
  IAE / ISE / Arithmetic…）、`getMessage` / `toString`；`Object.getClass` + `Class.getName`
- **M1.4（java.io）** `InputStream` / `OutputStream` 抽象、`ByteArrayInputStream`、
  `DataInputStream`（`readInt` / `readShort` / `readByte` / `readBoolean` / `readFully` / `skipBytes`）、`IOException`
- **M1.4（java.util）** `Vector` / `Stack` / `Random`；原生对象可挂宿主实例（`Runtime.setHost`）
- **修复** MIDlet 包名改为 `javax.microedition.midlet.MIDlet`（之前误放在 lcdui 包）；补
  `ifnull` / `ifnonnull` 与 `String.getBytes()`；演示 JAR 与 goldens 已重新生成
- **真实 JAR 冒烟** 三个样本均能进入 `startApp`，分别卡在 `RecordStore` 与 `Image.getGraphics()`
- **M1.5（离屏 Image）** `Graphics` 的绘制目标泛化为 `PixelBuffer`，`Image.getGraphics()` 复用同一
  Graphics 实例，离屏绘制直接写图像像素
- **RMS 起步** 内存版 `RecordStore`（open / add / get / set / delete / size / list / 软删除读取），
  `installLcdui` 一并安装；`COMPATIBILITY.md` 记录宽容行为
- **M2（long）** hi/lo 双槽：`ldc2_w`、`lload`/`lstore`、`ladd`/`lsub`/`lmul`/`ldiv`/`lrem`、
  `lneg`、`land`/`lor`/`lxor`、`lshl`/`lshr`/`lushr`、`lcmp`、`l2i`/`i2l`、`lreturn`；
  `System.currentTimeMillis()`；ADR-0007
- **M2（指令）** `iand`/`ior`/`ixor`、`ishl`/`ishr`/`iushr`、`i2b`/`i2c`/`i2s`、
  `dup2` / `dup_x1` / `dup_x2` / `dup2_x1` / `dup2_x2`、`swap`
- **资源与流** `Class.getResourceAsStream`（绝对/相对路径）、`DataInputStream.read([B)` /
  `read([BII)` / `readUTF`（modified UTF-8）、`Image.createImage(String)`
- **协作调度起步** 解释器按线程拆分帧栈，`Thread.start()` 的 `run()` 由
  `runSlice(budget)` 轮转执行；Web 宿主每个动画帧调用一次
- **原生 Java 异常** 原生方法可抛 `JavaException`（携带堆对象），解释器按异常表跳转；
  RMS 缺失记录库/记录时抛 `RecordStoreNotFoundException` / `InvalidRecordIDException`；
  原生错误信息现在带调用方 `类.方法 pc`
- **Displayable 生命周期** 切换 `current` 时调用 `hideNotify` / `showNotify`；宿主入口
  `invokeVirtual` / `invokeStatic` 也支持原生方法
- **Runnable 线程** `new Thread(Runnable).start()` 会执行 `runnable.run()`；真实游戏的
  游戏线程因此能启动（彩虹城堡 2 已进入线程内的资源读取）
- **Thread 状态** `sleep` 按毫秒挂起并让出、`isAlive` 反映 run 是否结束、`interrupt` 唤醒、
  `join` 在 `runSlice` 内等待目标线程；`System.gc` 与 `java/lang/Runtime` 内存查询占位
- **Thread 占位** `java/lang/Thread` + `Runnable` 的最小方法集
- **真实 JAR 首帧** 彩虹城堡 2 渲染出 240×320 标题画面（纹理 + "RAINBOW CASTLE" + logo）；
  彩虹城堡 3 出首帧；彩虹城堡 1 卡在空配置解析
- **M1.3（起步）** `Runtime.loadSuite`：把套件类全部定义进类注册表；静态字段存储
- **工具** `scripts/inspect.mjs`（`pnpm inspect`）：不启动 VM 检视套件、MIDlet、类版本、StackMap 与资源
- **测试**：zip / inflate / manifest / classfile / classpath 共 39 条

- pnpm workspace：`@gausszhou/j2me`（无头核心）、`@gausszhou/j2me-midp`（MIDP 层）与 `@gausszhou/j2me-web`（浏览器宿主），共享依赖走 catalog
- 两个库的 tsconfig 不含 DOM lib：核心一旦引用 `document` / `AudioContext` 即编译失败
- 核心骨架：`Jar` / `ClassFile` / `Runtime` / `Interpreter`（含单帧指令预算）/ `Scheduler`
- MIDP 骨架：`Surface`（RGBA 像素内存）/ `Displayable` / `Canvas` / `Display`
- 浏览器宿主：240×320 surface、最近邻缩放、设备信息状态栏、M0 占位画面
- 架构决策 ADR-0001 ～ ADR-0006：范围、架构、线程模型、校验与安全、渲染与字体、数值语义
- 文档：README、CONTEXT 术语表、COMPATIBILITY、docs/ClassFile.md、docs/MIDP.md、ROADMAP
- `scripts/build-test-jars.mjs`：测试源码编译脚本（JDK 仅在开发机需要，CI 用提交的 fixture）
- CI：typecheck + test + build
- `.gitignore` 忽略 `.tmp/`：测试 JAR 与生成资产不进仓库
