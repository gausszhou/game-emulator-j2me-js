# Web 宿主 Service Worker 离线应用外壳

## Status

accepted（2026-12-20）

## 背景

浏览器宿主启动时要拉取 `index.html`、打包后的 JS/CSS、点阵字体、商店清单与图标等资源。
游戏本体、存档和设置已经保存在 IndexedDB / localStorage，但断网时页面本身无法打开，
已安装的游戏也就无法启动。

当前 Web 构建已经为压缩产物生成 sourcemap 以便线上调试；这些 `.map` 文件体积大，
且只在开发者工具打开时请求，不应进入离线预缓存。示例商店的远程 JAR 位于跨域的
`gausszhou.top`，是否下载由用户决定，不应由应用外壳缓存接管。

## 决策

- **范围**：生产构建增加一个应用外壳 Service Worker，使页面与静态资源离线可打开；
  已安装/已导入到 IndexedDB 的游戏、RMS、文件与设置继续由原有存储提供。
  未下载的远程示例 JAR 仍需联网；不缓存 `gausszhou.top` 的 JAR，也不做运行时网络缓存。
- **构建**：在 `apps/web/vite.config.ts` 中增加 Node 侧 Vite 构建插件，在 `closeBundle`
  扫描 `dist`，把除 `.map` 和 `sw.js` 自身以外的所有产物写入预缓存清单，并把版本与清单
  注入 `apps/web/sw/service-worker.js`，输出 `dist/sw.js`。版本号由构建时间戳和清单内容
  哈希组成。清单 URL 相对注册 scope，兼容本地 `/` 与 GitHub Pages 的
  `/game-emulator-j2me-js/`。
- **缓存**：Service Worker 使用 `j2me-shell-<版本>` 缓存；`install` 用 `cache.addAll`
  一次性预缓存，失败则放弃本次安装并保留旧版本；`activate` 只保留当前与上一版缓存，
  删除更早版本。`?sw=0` 只清理 `j2me-shell-` 前缀的缓存。
- **请求处理**：仅处理同源 GET。导航请求（`request.mode === "navigate"`）在 scope 根路径、
  根路径省略尾斜杠和 `index.html` 上返回缓存的 `index.html`，匹配忽略查询参数
  （`?os=`、`?jar=` 等）；预缓存清单内的资源缓存优先；sourcemap、未知路径、跨域请求、
  非 GET 请求和 MIDlet 网络请求全部走网络，不拦截。
- **更新**：Service Worker 不自动 `skipWaiting`。新版本安装后进入 waiting，页面显示持久
  提示条；用户在提示条点击「刷新」后页面发送 `SKIP_WAITING`、等待 `controllerchange`
  并重载。游戏运行时不显示提示，退出游戏回到 OS 菜单或直接模式停止后再出现；用户关闭
  提示仅对本次页面会话生效。
- **注册与应急**：只在 `import.meta.env.PROD` 且浏览器支持 Service Worker 时注册，
  在页面 `load` 后通过 `requestIdleCallback`（不支持则延时）注册，避免和首屏、字体、
  首局游戏争抢带宽。注册 scope 为 `import.meta.env.BASE_URL`，脚本路径通过
  `publicUrl("sw.js")` 解析，`updateViaCache: "none"` 确保更新检查不被 HTTP 缓存拖慢。
  `?sw=0` 注销全部注册、清理外壳缓存且本次不再注册；如果页面仍被旧 controller 控制，
  在 sessionStorage 保护下刷新一次以脱离。
- **验证**：`tests/e2e/suites/no-rom/offline-shell.mjs` 等待 Service Worker 激活并接管页面，
  检查预缓存清单包含外壳/字体/商店资源且不含 `.map` 和 `sw.js`，在 OS 模式安装
  `hello-canvas.jar` 后用 CDP 断网刷新，断言外壳打开、已安装游戏启动且虚拟时钟推进；
  最后验证 `?sw=0` 注销与清缓存。更新提示的 waiting 条件由单元测试覆盖。

## 后果

- 首次在线访问后，后续导航由 Service Worker 提供 `index.html` 和静态资源；断网时页面可打开，
  已安装游戏可启动，存档和设置保持原样；
- 每次构建多一个 `dist/sw.js` 和约 2.9 MB 当前版本缓存；最多保留两代缓存；
- 更新必须由用户确认，避免游戏运行中被自动换版；旧标签页保留上一版缓存以降低懒加载旧
  chunk 404 的风险；
- 不引入 `vite-plugin-pwa` / Workbox 等运行时或构建依赖；由仓库内几十行插件与经典
  Service Worker 维持行为；
- 不做 manifest、应用图标、standalone 安装入口与设置页缓存管理；`?sw=0` 是应急入口。

## 被否决的备选方案

- **引入 `vite-plugin-pwa` / Workbox**：能自动生成清单和常见路由，但会把缓存/更新策略
  交给额外依赖和配置，当前只需要最小应用外壳，且不应增加 Web 运行时依赖。
- **新 Service Worker 自动 `skipWaiting` 并刷新**：用户可能在游戏中，自动刷新会丢失进度；
  因此改为提示后由用户确认。
- **缓存远程示例 JAR 和所有网络响应**：跨域 JAR 体积大、依赖站点 CORS 与授权，
  且用户只要求应用外壳离线；缓存它们会把离线能力扩大到不受本仓库控制的资源。
- **加 manifest / 可安装 PWA**：与离线应用外壳目标独立，图标与安装体验需要另立需求。
