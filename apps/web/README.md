# @gausszhou/j2me-web

J2ME 模拟器的浏览器宿主：Vue 3 + Vite，把 DOM-free 的模拟器内核接到
canvas 上屏、键盘 / 触屏 / 手柄输入、Web Audio 与持久化存储上。

这一层**只做适配**，不认识字节码，也不解析 JAR——那些在
[`packages/j2me`](../../packages/j2me) 与它下面的五个包里。
依赖方向是单向的：`apps/web → { j2me, symbian, symbian-ui }`、`symbian-ui → symbian`、
`symbian → j2me`、
`j2me → midp → cldc → jvm`（`midp` 另旁路依赖 `pal`），
由 [`layering.test.ts`](../../packages/jvm/test/layering.test.ts) 守卫。宿主只从 `@gausszhou/j2me` 取平台 API，
`midp` 只是 `j2me` 的下层实现。

## 能力

| 模块 | 内容 |
|---|---|
| 装载 | 拖放 JAR / 工具栏文件选择按钮（直接模式与 OS 模式共用）/ `?jar=` 远程地址 / IndexedDB 游戏库；多 MIDlet 时出选择列表 |
| 运行 | `requestAnimationFrame` 驱动解释器，固定字节码预算，事件在拍间统一派发；设置面板「逻辑帧率」可在 10 / 15 / 30 / 60 Hz 间切换（默认 60 Hz，决定每步虚拟时间，10–15 Hz 接近早期手机节奏），「游戏速度」可在 1×（默认）/ 2× 间切换（放大每秒逻辑帧数，不改变单步时间）；宿主虚拟时钟由逻辑帧推进，`Thread.sleep`/定时器/时间 API 共用该虚拟时钟（直接模式与 OS 模式一致） |
| 上屏 | 浏览器 2D 路径把 LCDUI `Graphics` 绘制到隐藏 Canvas2D（每块 Surface/Image 一块 canvas），可见 canvas 一次 `drawImage` 上屏；OS 模式无滤镜直接复用隐藏 canvas 给 zrender；可选 WebGL2 / WebGL1 零拷贝纹理上传 + shader LCD 滤镜；设置面板可在 Canvas2D / WebGL1 / WebGL2 间即时切换并持久化，未设置默认 Canvas2D |
| 输入 | 键盘 / 触屏 / Gamepad，映射可编辑并持久化，折算成 MIDP 键码；机身 3×4 数字键盘可在设置面板「按键显示 → 显示数字键盘」隐藏（默认开启，选择持久化） |
| 界面 | 设置面板「画面设置 → 机身位置」可切换「居上 / 居中 / 居下」（默认居上，选择持久化），工具栏固定在页面顶部 |
| 音频 | Web Audio（PCM / 音调 / MIDI），首次播放才创建 `AudioContext`；设置面板可选音频风格：现代 / 复古 / 8Bit / NES / GBA |
| 存储 | 普通模式 `localStorage`；OS 模式 IndexedDB 五张表，按应用 uid 隔离 |
| 离线应用外壳 | 生产构建注册 Service Worker，预缓存全部非 sourcemap 产物；已安装/导入到 IndexedDB 的游戏离线可运行，未下载的远程示例 JAR 仍需联网；新版本提示后由用户刷新切换（ADR-0059） |
| 机型皮肤 | 参考图裁切去底 + SVG 按键命中层，像素级还原 |
| 观测 | 设置面板可开启 `FPS` 浮层（默认关闭），开启后在页面左上角只显示模拟器真实绘制帧率（IFPS），机身下方一行状态（屏幕 · 缩放 · 手柄），另有只读钩子 `window.__j2me`、`window.__j2meDiag`；设置面板「调试设置 → vConsole 调试面板」可按需开启 vConsole（默认关闭、动态加载、开关持久化到 `j2me:show-vconsole`） |
| OS 模式 | 默认进入 S60 外壳（设置面板「运行模式」可在 OS 模式 / 直接模式间切换并持久化，切换后重载；`?os=1` 强制进入）：待机屏、应用网格、安装 / 卸载 / 导出 JAR；设置页可切换应用列表布局（列表 / 宫格）与排序（按时间 / 按名称）；手机底部「返回 / 主页 / 任务列表」导航键 |

## 快速开始

```bash
pnpm install
pnpm dev          # 开发服务器 → http://localhost:1648
pnpm build        # 静态站点（dist/）
pnpm preview      # 预览构建产物，端口同样是 1648
pnpm build:pages  # GitHub Pages 版本（base = /game-emulator-j2me-js/）
pnpm typecheck    # vue-tsc
```

端口 **1648** 是刻意与其它模拟器错开的（见 [`vite.config.ts`](./vite.config.ts)）。
发布构建开启外部 sourcemap（`dist/assets/*.map` 与 `sourceMappingURL` 一起部署），
浏览器 Performance 里可直接把压缩后的 `core-*` 热点映射回 TS 源文件行号（ADR-0041）。

## 离线外壳（Service Worker）

生产构建会在 `dist/sw.js` 生成应用外壳 Service Worker，预缓存所有非 `.map` 产物
（HTML、JS/CSS、点阵字体、`samples.json`、商店图标、`hello-canvas.jar` 与许可证文本）。
开发服务器（`pnpm dev`）不注册 Service Worker；验证离线时请用 `pnpm build && pnpm preview`，
或直接运行 `pnpm e2e:no-rom -- --suite offline-shell`。

- 首次在线访问在首屏空闲后注册并完成预缓存；之后导航由 Service Worker 返回缓存的
  `index.html`，静态资源缓存优先；
- 断网后可打开页面，并运行已安装/导入到 IndexedDB 的游戏；RMS、设置与存档沿用原有存储；
- `gausszhou.top` 的示例 JAR 不缓存，未下载的示例仍需联网；sourcemap 不进入预缓存，
  在线调试时仍从网络请求；
- 新版本安装后进入 waiting，页面底部显示「有新版本，刷新后生效」；游戏运行时暂不显示，
  退出游戏后再提示。用户点击刷新后才会激活新版本并重载；缓存保留当前与上一版；
- 应急开关：`?sw=0` 会注销 Service Worker、清理 `j2me-shell-*` 缓存，并让本次页面
  不再注册；若当前页仍被旧 controller 控制会刷新一次脱离。

缓存策略与边界见 [ADR-0059](../../docs/adr/0059-service-worker-offline-shell.md)。

## 目录结构

| 路径 | 职责 |
|---|---|
| `src/App.vue` | 页面骨架：工具栏、可选页面左上角 FPS、机身（底部导航，垂直位置可调）、游戏库抽屉、状态行、事件绑定 |
| `src/emulator/useEmulator.ts` | 宿主编排：装载 JAR、驱动运行循环、上屏、输入、音频、存档、截图；运行期异常统一上报错误弹窗 |
| `src/emulator/audio.ts` | `AudioOutput` 的 Web Audio 实现（首次播放才创建 `AudioContext`，绕开自动播放限制） |
| `src/emulator/browserServices.ts` | 浏览器默认 `HostServices` 适配器：DeviceMotion/DeviceOrientation 传感器、`getUserMedia` 摄像头采集、Web Bluetooth 已授权设备；不伪造硬件，权限按需/用户手势触发，消息网关需显式注入 |
| `src/emulator/network/` | 浏览器网络：代理配置（`?netProxy=` > `VITE_NETWORK_PROXY`）、默认放行所有应用的联网检查（协议/回环私网/代理校验）、`fetch` 适配器（`credentials: omit`、`cache: no-store`、`redirect: manual`、禁止头过滤、大小/并发/超时与取消）和共享运行时；每个会话按套件身份创建绑定后端，由 `DisplayHost` 销毁时关闭（ADR-0049、ADR-0053、ADR-0056、[docs/network-proxy.md](../../docs/network-proxy.md)） |
| `src/emulator/rms.ts` | 普通模式的存档后端：`localStorage` |
| `src/emulator/textPainter.ts` | 文字渲染：默认 GameHanFont 点阵字体（原生 10/12/14/16px）、备选浏览器系统字体；应用字号由设置统一为 12/14/16px 三档（外壳紧凑档 10/12/16px），支持粗体/斜体/下划线/裁剪；字形与着色 canvas 缓存按条目数与像素预算 LRU 淘汰，避免动态文本无限增长 |
| `src/emulator/fontRender.ts` | 字体渲染模式选择：pixel（默认）/ browser，持久化到 `localStorage` 的 `j2me:font-render`；点阵字体在 OS 外壳/应用首帧渲染前预加载就绪，避免先出现浏览器回落字体再跳变 |
| `src/emulator/emulatorMode.ts` | 运行模式：OS 模式（默认）/ 直接模式，持久化到 `localStorage` 的 `j2me:mode`；点击当前模式也保存为默认，切换时清除 URL `os`/`jar` 覆盖并替换历史记录后重载；URL `?os=1`/`?os=0` 优先，`?jar=` 快速试玩直达直接模式 |
| `src/emulator/renderFilter.ts` | 屏幕滤镜：无滤镜 / LCD 2×2 亮度网格；直接模式作用于整屏，OS 模式只作用于应用帧 |
| `src/emulator/devicePosition.ts` | 机身位置：居上 / 居中 / 居下三档与 `localStorage`（`j2me:device-position`）持久化，默认居上 |
| `src/emulator/presenter.ts` | 帧呈现器：默认 Canvas2D；显式 `webgl2` / `webgl1` 只探测对应版本，旧版 `webgl` / `auto` 依次尝试 WebGL2 → WebGL1；隐藏 Canvas2D 仍是最新权威源时直接作为纹理源（不读 `surface.pixels` 回读），外部写像素后直接上传原始 RGBA 缓冲避免整帧 `putImageData` 往返，否则零拷贝上传像素 + shader LCD 滤镜，不可用自动回落 2D Canvas；WebGL1/WebGL2 都支持共享 GPU 帧按 `GpuTextureFrame.flipY` 合成 M3G/Micro3D 底图与透明叠加层；宿主显式传 `2d` 走 Canvas2D |
| `src/emulator/m3dBackend.ts` | Micro3D 可选 WebGL1/WebGL2（GLES2 语义）后端：CPU 顶点准备 + GPU 三角形/线段/点光栅化、深度、纹理/球面贴图、colorkey 与四种混合模式；WebGL1 使用 GLSL ES 1.00 与 `texture2D` 最近邻坐标、VAO 扩展回退；与 WebGL1/WebGL2 呈现器共享上下文时渲染到持久 FBO 纹理直接合成（不再每帧 `readPixels`，CPU 2D 作为透明叠加层按需合入/回写），GameCanvas flush 迁移 GPU 帧，独立上下文回落回读；默认 auto，`?m3d=software` 关闭，失败回落软件光栅器（ADR-0039 / ADR-0043） |
| `src/emulator/m3gBackend.ts` | M3G 可选 WebGL1/WebGL2 光栅化后端：静态几何 VAO/VBO/IBO 缓存、顶点着色器完成变换与光照（形态键/蒙皮/平直着色等回落 CPU 准备），GPU 做深度/纹理/雾/混合；WebGL1 使用 GLSL ES 1.00、打包片元 uniform、`bindAttribLocation` 与 `RGBA`/`DEPTH_COMPONENT16` FBO；与 WebGL 呈现器共享上下文时直接把场景纹理交给呈现器与 2D 叠加层合成，兼容路径才回写 Surface；默认 Canvas2D 下不启用，`?m3g=software` 可关闭，软件 GL 自动回落软件；`window.__j2me.m3gStats`/`m3dStats`/`rendererStats` 暴露绘制/回读/纹理上传统计 |
| `src/emulator/rendererMode.ts` | 渲染器设置：Canvas2D（默认）/ WebGL1 / WebGL2 选择与持久化（`localStorage` 的 `j2me:renderer`），支持 `?renderer=` 覆盖；旧值 `webgl` 迁移为 `webgl2` |
| `src/emulator/vconsole.ts` | vConsole 调试面板挂载/隐藏：设置开启时才动态 `import("vconsole")`，关闭后隐藏面板与悬浮按钮，再次开启复用实例 |
| `src/emulator/skeleton.ts` | 未加载游戏时的占位画面 |
| `src/os/host.ts` | **OS 模式**（S60 外壳）在浏览器里的驱动器：挂载 zrender 渲染器、转发按键/点击意图、管理任务；按脏标记（应用重绘 / 壳状态 / 状态栏分钟）驱动上屏，静态画面不空转 `present` |
| `src/os/idb.ts` | OS 模式的存储：IndexedDB 五张表（`packages` / `blobs` / `apps` / `rms` / `settings`） |
| `src/library.ts`、`src/useLibrary.ts` | 游戏库：导入、列出、读取、删除、最近游玩时间 |
| `src/layouts/` | 机型主题（CSS + 皮肤图 + SVG 按键命中层），见 [layouts/README.md](./src/layouts/README.md) |
| `src/keymap.ts` | 键盘 / 手柄到手机动作的映射，可编辑并持久化 |
| `src/input.ts` | 把原始输入折算成 MIDP 键码（`-1`…`-5`），含手柄摇杆阈值 |
| `src/components/` | 设置面板、按键映射编辑器、运行错误弹窗（可复制错误报告、移动端可长按选择）、工具图标 |
| `src/serviceWorker.ts` | Service Worker 注册（仅生产构建、首屏空闲后）、更新等待状态、`?sw=0` 注销与缓存清理 |
| `src/components/ServiceWorkerUpdateBar.vue` | 新版本持久提示条（刷新 / 稍后），游戏运行时由 `App.vue` 暂缓显示 |
| `sw/service-worker.js` | 经典 Service Worker 模板；构建时注入版本与预缓存清单，输出 `dist/sw.js` |
| `vite.config.ts` | Vite 配置与 `j2me-service-worker` 构建插件：扫描 `dist`、生成版本与 `sw.js` |

## 运行链路

一条数据从文件到画面经过这些步骤（都在 `useEmulator.ts` 里）：

```
File / URL / IndexedDB
   → Jar → Suite（读 MANIFEST 与 MIDlet 列表）
   → createRuntime() + installLcdui()
   → Interpreter.beginVirtual(midlet, "startApp")
   → requestAnimationFrame 循环：runSlice → dispatchEvents → 上屏
   → 浏览器隐藏 Canvas2D（Graphics 原生直接绘制；GameCanvas 整块 drawImage）
   → FramePresenter：Canvas2D 直接 drawImage 隐藏 canvas（可选 WebGL 纹理上传）→ <canvas>
```

OS 模式（`?os=1`）的画面链路不同：

```
Shell.snapshot()
   → SymbianUi（packages/symbian-ui，zrender Canvas 场景）
   → 系统界面直接绘制；宿主通过 presentAppFrame 把 MIDlet 应用帧写入 Canvas2D/WebGL canvas，再作为 Image 合成
   → 画布点击 / 软键 → 语义意图 → Shell.activate / perform → 下一帧快照
```

## 构建分包

- `App.vue` 按需 `import("./os/host.ts")`：只有 OS 模式才加载 Symbian 宿主与
  `symbian-ui`/zrender；直接运行模式不下载这部分代码；
- `vite.config.ts` 的 `manualChunks` 把 `zrender`、Vue 和模拟器核心按包拆成稳定块：
  `vendor-vue` / `vendor-zrender` / `core-j2me` / `core-midp` / `core-cldc` /
  `core-jvm` / `core-pal` / `symbian` / `symbian-ui`，避免某个依赖或包变更时整包缓存失效，
  也避免合并后的核心块越过 500 kB 警告线。

关键约定：

- **解释器不递归进 JS 栈**，宿主每一拍给固定预算（`runSlice`），这样帧率稳定、
  长循环也不会卡死页面；
- **事件统一入队**，宿主在拍与拍之间 `dispatchEvents`，不在绘制中重入 Java；
- **浏览器默认 2D 走隐藏 Canvas2D，WebGL 仍是可选的呈现/3D 加速**：LCDUI 绘制直接交给隐藏
  Canvas2D，像素 Surface 只在截图/M3G 软件后端等需要时回读；默认 Canvas2D 路径逐帧一次
  `drawImage` 上屏；显式选择 WebGL 时优先直接把隐藏 canvas 作为纹理源上传，无可复用的隐藏 canvas
  （或 M3G 透明 overlay）才读 `surface.pixels`，并在 shader 中做 LCD 滤镜，不可用时回落 2D Canvas，
  两条路径滤镜语义保持逐像素一致；不可变源图隐藏 canvas 跨目标共享，`drawRegion` 恒等变换直接
  `drawImage`（ADR-0030 / ADR-0032 / ADR-0036 / ADR-0038）；
- **OS 模式按脏标记上屏**：`RuntimeSession` 记录最近一拍是否真的渲染了应用帧，`OsHost` 只在
  应用重绘、Shell 状态变化或状态栏分钟变化时刷新 zrender；静态菜单/待机/暂停应用不跑 60fps
  全量重绘（ADR-0038）；
- 帧率、线程、诊断通过只读钩子暴露（`window.__j2me`、`window.__j2meDiag`），
  端到端脚本靠它们取证，界面里不塞测试专用逻辑；界面上只有一行状态文字。

## URL 参数

| 参数 | 作用 |
|---|---|
| `?jar=<https://…>` | 直接加载远程套件（需允许 CORS） |
| `?theme=nokia216` / `?theme=ngage` | 指定机型主题；N-Gage 暂时不在下拉里，但可直达 |
| `?zoom=1.25` | 初始缩放；合法值 `1 / 1.25 / 1.5 / 2` |
| `?os=1` / `?os=0` | 强制进入 OS 模式 / 直接模式，覆盖设置面板保存的运行模式（默认 OS 模式） |
| `?settings` / `?keymap` | 打开设置面板（`?keymap` 为旧参数，兼容保留） |
| `?capture` | 隐藏工具栏（带任意值即可），配合无头浏览器截图做布局验收 |
| `?renderer=2d` / `?renderer=webgl1` / `?renderer=webgl2` | 强制 Canvas2D / WebGL1 / WebGL2 呈现器（默认 Canvas2D，`webgl1`/`webgl2` 不可用时回落 2D；旧参数 `?renderer=webgl` 按 WebGL2 处理） |
| `?m3g=webgl` / `?m3g=software` | 强制 M3G WebGL1/WebGL2 后端（共享当前 WebGL 呈现器上下文）/ 软件光栅器（默认 Canvas2D 下使用软件路径；WebGL 呈现器下硬件 GPU 才自动启用，软件 GL 自动回落软件） |
| `?m3d=webgl` / `?m3d=software` | 强制 Micro3D WebGL1/WebGL2 后端（共享当前 WebGL 呈现器上下文）/ 软件光栅器（默认 auto：WebGL1/WebGL2 可用且非软件 GL 时启用，失败自动回落软件） |
| `?netProxy=<https://…>` | 本次会话强制使用指定 CORS 代理；空值表示强制直连（优先于 `VITE_NETWORK_PROXY`） |
| `?vconsole` | 临时开启 vConsole 调试面板（默认不展示；设置面板开关与 `localStorage` 的 `j2me:show-vconsole` 控制持久选择） |

## 两套存储，别搞混

| 模式 | 后端 | 位置 |
|---|---|---|
| 普通模式 | `localStorage`，键前缀 `j2me:rms:` | `src/emulator/rms.ts` |
| OS 模式（`?os=1`） | IndexedDB `symbian-fs`，五张表，**按应用 uid 隔离** | `src/os/idb.ts` |

普通模式只有一个「当前应用」的概念，所以存档直接挂在站点下；
OS 模式要支持多个已安装应用，存档按键隔离到每个 `uid`，卸载应用时一并清掉。

## 网络

- 默认**直连**：未配置代理时直接请求目标，跨域由游戏服务端通过 CORS 处理；本仓库不预设
  `VITE_NETWORK_PROXY`。只有通过 URL 参数或构建时默认显式配置了代理，才走代理转发。
- Web 宿主默认按会话创建绑定套件身份（OS 为 `app.uid`，直接模式为 `sha1(jar)` 前 8 字节）的
  `NetworkBackend`；所有应用的 `http`/`https` 请求默认放行，不再弹出按套件/按 origin 的
  授权询问，也没有持久授权管理（旧 `j2me:network-grants` 不再读取）。
- 应用自毁与宿主销毁会关闭对应网络后端并取消排队/在途请求；协议、回环/私网与代理校验、
  请求/响应大小、并发与超时限制继续生效。
- 代理地址来自 URL 参数 `?netProxy=` 或构建时 `VITE_NETWORK_PROXY`（设置面板不再提供代理
  配置，旧版本遗留的 `localStorage` 键 `j2me:network-proxy` 不再读取，ADR-0053）；
  `VITE_NETWORK_ALLOW_PRIVATE=1` 可在开发构建中放行回环/私网目标。代理契约、CORS 头与
  部署检查清单见 [docs/network-proxy.md](../../docs/network-proxy.md)。
- 默认限制：响应 8 MiB、请求体 1 MiB、每套件并发 4、全局并发 16、超时 30s；超并发 FIFO 排队，
  全部可由宿主选项覆盖。不携带浏览器 Cookie、不共享缓存、不自动跟随重定向。
- 已知限制：`HttpsConnection.getSecurityInfo` 无证书信息；浏览器禁止/裁剪部分请求与响应头；
  直连跨源重定向不可读；整包缓冲，不支持流式传输与 cookie jar。

## 机型主题

机身是用户提供的参考图裁切去底后的透明 PNG，按键是覆盖在贴图上的真实
`<button>` 命中层。新增主题的步骤、坐标换算与验收方法见
[layouts/README.md](./src/layouts/README.md)。

皮肤图（`*-skin.png`）是实拍照片，仓库里以 256 色调色板 PNG 保存
（652 KB → 200 KB，PSNR 47 dB 上下）。改图后跑一次：

```bash
node scripts/compress-skins.mjs          # 已量化的会跳过（幂等）
node scripts/compress-skins.mjs --check  # 只报告体积
```

## 输入

- 键盘：方向键 / `Enter`（FIRE）/ 数字键 / `Q` `W`（软键），默认映射可改；
- 手柄：Gamepad API，摇杆带死区；
- 触屏：机身按键命中层直接触发，横屏自动并排；
- 映射保存在 `localStorage`，改完即时生效。

按键折算成 MIDP 键码（`-1` 上、`-2` 下、`-3` 左、`-4` 右、`-5` 确认）
后才交给 `Canvas.keyPressed`——游戏侧再经 `getGameAction` 二次映射。
`test/input.test.ts` 守着这套折算与摇杆阈值。

## 测试

```bash
pnpm --filter @gausszhou/j2me-web typecheck
pnpm test                        # 仓库根目录，包含 apps/web/test
```

端到端验收在仓库根目录由 `tests/e2e/cli.mjs` 统一驱动：`pnpm e2e:no-rom`（不依赖商业 ROM，
自动 build、启动静态服务与无头 Chrome，CI 里跑）、`pnpm e2e:rom`（真实 ROM 套件，
缺 `.tmp/roms/` 默认跳过，`--strict` 视为失败）、`pnpm e2e`（全部）。

## 相关文档

- 架构决策：[ADR-0002 解释器与类库](../../docs/adr/0002-ts-interpreter-native-classlib.md)、
  [ADR-0012 拆包与系统存储](../../docs/adr/0012-split-jvm-package.md)
- 兼容性说明：[COMPATIBILITY.md](../../COMPATIBILITY.md)
- 术语：[CONTEXT.md](../../CONTEXT.md)
