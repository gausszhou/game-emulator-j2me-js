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
| 装载 | 拖放 JAR / 文件选择 / `?jar=` 远程地址 / IndexedDB 游戏库；多 MIDlet 时出选择列表 |
| 运行 | `requestAnimationFrame` 驱动解释器，固定字节码预算，事件在拍间统一派发 |
| 上屏 | 直接模式 RGBA surface → Canvas2D 呈现器（默认，`putImageData`）；可选 WebGL2 / WebGL1 零拷贝纹理上传 + shader LCD 滤镜。OS 模式由 `symbian-ui` + zrender 绘制，应用帧由宿主 Canvas2D/WebGL 呈现器写入后作为 Image 源；设置面板可在 Canvas2D / WebGL1 / WebGL2 间即时切换并持久化，未设置默认 Canvas2D |
| 输入 | 键盘 / 触屏 / Gamepad，映射可编辑并持久化，折算成 MIDP 键码 |
| 音频 | Web Audio（PCM / 音调 / MIDI），首次播放才创建 `AudioContext` |
| 存储 | 普通模式 `localStorage`；OS 模式 IndexedDB 五张表，按应用 uid 隔离 |
| 机型皮肤 | 参考图裁切去底 + SVG 按键命中层，像素级还原 |
| 观测 | FPS 叠在机身左上角，机身下方一行状态（屏幕 · 缩放 · 手柄），另有只读钩子 `window.__j2me`、`window.__j2meDiag` |
| OS 模式 | `?os=1` 切到 S60 外壳：待机屏、应用网格、安装 / 卸载；手机底部「返回 / 主页 / 任务列表」导航键 |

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

## 目录结构

| 路径 | 职责 |
|---|---|
| `src/App.vue` | 页面骨架：工具栏、机身（顶部 FPS、底部导航）、游戏库抽屉、状态行、事件绑定 |
| `src/emulator/useEmulator.ts` | 宿主编排：装载 JAR、驱动运行循环、上屏、输入、音频、存档、截图 |
| `src/emulator/audio.ts` | `AudioOutput` 的 Web Audio 实现（首次播放才创建 `AudioContext`，绕开自动播放限制） |
| `src/emulator/browserServices.ts` | 浏览器默认 `HostServices` 适配器：DeviceMotion/DeviceOrientation 传感器、`getUserMedia` 摄像头采集、Web Bluetooth 已授权设备；不伪造硬件，权限按需/用户手势触发，消息网关需显式注入 |
| `src/emulator/rms.ts` | 普通模式的存档后端：`localStorage` |
| `src/emulator/textPainter.ts` | 文字渲染：默认 Ark Pixel 点阵字体、备选浏览器系统字体；应用字号由设置统一为 12/14/16px 三档（外壳紧凑档 10/12/16px），支持粗体/斜体/下划线/裁剪 |
| `src/emulator/fontRender.ts` | 字体渲染模式选择：browser（默认）/ pixel，持久化到 `localStorage` 的 `j2me:font-render` |
| `src/emulator/renderFilter.ts` | 屏幕滤镜：无滤镜 / LCD 2×2 亮度网格；直接模式作用于整屏，OS 模式只作用于应用帧 |
| `src/emulator/presenter.ts` | 帧呈现器：默认 Canvas2D；显式 `webgl2` / `webgl1` 只探测对应版本，旧版 `webgl` / `auto` 依次尝试 WebGL2 → WebGL1 零拷贝纹理上传 + shader LCD 滤镜，不可用自动回落 2D Canvas；宿主显式传 `2d` 走 Canvas2D |
| `src/emulator/m3gBackend.ts` | M3G 可选 WebGL2 光栅化后端：静态几何 VAO/VBO/IBO 缓存、顶点着色器完成变换与光照（形态键/蒙皮/平直着色等回落 CPU 准备），GPU 做深度/纹理/雾/混合；与 WebGL 呈现器共享上下文时直接把场景纹理交给呈现器与 2D 叠加层合成，兼容路径才回写 Surface；默认 Canvas2D 下不启用，`?m3g=software` 可关闭，软件 GL 自动回落软件；`window.__j2me.m3gStats` 暴露快/慢路径绘制统计 |
| `src/emulator/rendererMode.ts` | 渲染器设置：Canvas2D（默认）/ WebGL1 / WebGL2 选择与持久化（`localStorage` 的 `j2me:renderer`），支持 `?renderer=` 覆盖；旧值 `webgl` 迁移为 `webgl2` |
| `src/emulator/skeleton.ts` | 未加载游戏时的占位画面 |
| `src/os/host.ts` | **OS 模式**（S60 外壳）在浏览器里的驱动器：挂载 zrender 渲染器、转发按键/点击意图、管理任务 |
| `src/os/idb.ts` | OS 模式的存储：IndexedDB 五张表（`packages` / `blobs` / `apps` / `rms` / `settings`） |
| `src/library.ts`、`src/useLibrary.ts` | 游戏库：导入、列出、读取、删除、最近游玩时间 |
| `src/layouts/` | 机型主题（CSS + 皮肤图 + SVG 按键命中层），见 [layouts/README.md](./src/layouts/README.md) |
| `src/keymap.ts` | 键盘 / 手柄到手机动作的映射，可编辑并持久化 |
| `src/input.ts` | 把原始输入折算成 MIDP 键码（`-1`…`-5`），含手柄摇杆阈值 |
| `src/components/` | 设置面板、按键映射编辑器、工具图标 |

## 运行链路

一条数据从文件到画面经过这些步骤（都在 `useEmulator.ts` 里）：

```
File / URL / IndexedDB
   → Jar → Suite（读 MANIFEST 与 MIDlet 列表）
   → createRuntime() + installLcdui()
   → Interpreter.beginVirtual(midlet, "startApp")
   → requestAnimationFrame 循环：runSlice → dispatchEvents → 上屏
   → FramePresenter：默认 Canvas2D `putImageData`（可选 WebGL RGBA surface 上传纹理）→ <canvas>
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
- **默认 Canvas2D，WebGL 只是宿主呈现加速（可选）**：核心仍写 RGBA `Surface`，默认走
  Canvas2D 的逐像素基线路径；显式选择 WebGL 时才用 WebGL2/WebGL1 上传纹理并在 shader
  中做 LCD 滤镜，不可用时回落 2D Canvas，滤镜在两条路径保持逐像素一致（ADR-0030 / ADR-0032）；
- 帧率、线程、诊断通过只读钩子暴露（`window.__j2me`、`window.__j2meDiag`），
  端到端脚本靠它们取证，界面里不塞测试专用逻辑；界面上只有一行状态文字。

## URL 参数

| 参数 | 作用 |
|---|---|
| `?jar=<https://…>` | 直接加载远程套件（需允许 CORS） |
| `?theme=nokia216` / `?theme=ngage` | 指定机型主题；N-Gage 暂时不在下拉里，但可直达 |
| `?zoom=1.25` | 初始缩放；合法值 `0.5 / 1 / 1.25 / 1.5 / 2` |
| `?os=1` | 进入 OS 模式（S60 外壳：待机屏、应用网格、安装/卸载） |
| `?settings` / `?keymap` | 打开设置面板（`?keymap` 为旧参数，兼容保留） |
| `?capture` | 隐藏工具栏（带任意值即可），配合无头浏览器截图做布局验收 |
| `?renderer=2d` / `?renderer=webgl1` / `?renderer=webgl2` | 强制 Canvas2D / WebGL1 / WebGL2 呈现器（默认 Canvas2D，`webgl1`/`webgl2` 不可用时回落 2D；旧参数 `?renderer=webgl` 按 WebGL2 处理） |
| `?m3g=webgl` / `?m3g=software` | 强制 M3G WebGL2 后端 / 软件光栅器（默认 Canvas2D 下使用软件路径；WebGL 呈现器下硬件 GPU 才自动启用，软件 GL 自动回落软件） |

## 两套存储，别搞混

| 模式 | 后端 | 位置 |
|---|---|---|
| 普通模式 | `localStorage`，键前缀 `j2me:rms:` | `src/emulator/rms.ts` |
| OS 模式（`?os=1`） | IndexedDB `symbian-fs`，五张表，**按应用 uid 隔离** | `src/os/idb.ts` |

普通模式只有一个「当前应用」的概念，所以存档直接挂在站点下；
OS 模式要支持多个已安装应用，存档按键隔离到每个 `uid`，卸载应用时一并清掉。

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

端到端验收在仓库根目录：`pnpm e2e:save-load`（存档 / 读档，不需要商业 ROM，
CI 里也跑）、`node scripts/e2e-rbc-acceptance.mjs`（真实游戏进游戏验收）。

## 相关文档

- 架构决策：[ADR-0002 解释器与类库](../../docs/adr/0002-ts-interpreter-native-classlib.md)、
  [ADR-0012 拆包与系统存储](../../docs/adr/0012-split-jvm-package.md)
- 兼容性说明：[COMPATIBILITY.md](../../COMPATIBILITY.md)
- 术语：[CONTEXT.md](../../CONTEXT.md)
