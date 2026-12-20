# ADR-0049：浏览器网络适配器、按套件授权与代理契约

- 状态：接受（代理目标传递方式由 [ADR-0050](./0050-proxy-target-header.md) 修订为
  `X-Proxy-Target` 请求头；代理地址来源由 [ADR-0053](./0053-remove-proxy-setting-panel.md)
  收窄为 URL 参数与构建时默认；按套件授权、授权弹窗与持久授权管理由
  [ADR-0056](./0056-default-allow-network.md) 移除为默认允许联网）
- 日期：2026-12-20
- 关联：落实 [ADR-0048](./0048-network-transport-and-authorization.md) 的阶段 3–4 加固；
  扩展 [ADR-0047](./0047-async-native-wait-and-resume.md) 的取消路径；
  `NetworkBackend` 增加可取消授权与会话关闭钩子。

## 背景

ADR-0048 的阶段 1–2 已经落地 PAL `NetworkBackend` 与 MIDP HTTP/HTTPS 状态机，但浏览器
宿主还没有适配器与授权界面：`getBrowserHostServices()` 只映射传感器/媒体/蓝牙，网络仍
默认不可用。要把网络接进浏览器，必须先确定几件核心只描述语义、宿主必须决定的事：

- 浏览器受 CORS、混合内容、禁止请求头与响应头暴露限制，需要部署侧的同源/CORS 代理；
- `NetworkBackend.authorize(url)` 原先返回不可取消的 Promise，解释器销毁线程或会话结束时
  无法撤销停留在用户面前的询问；
- `DisplayHost` 的销毁与 MIDlet 自毁路径没有通知网络后端清理在途请求与会话级授权；
- 授权粒度、持久化位置、默认禁止的目标范围、重定向与资源上限都需要显式约定。

## 决策

### 1. 会话级后端与清理钩子

- `NetworkBackend.authorize(url)` 改为返回可取消的 `NetworkAuthorization`
  （`decision: Promise<void>` + `cancel()`）；`NetworkBackend` 增加可选 `close?()`。
  `close()` 必须在会话销毁时取消未决授权与在途请求，且幂等。
- `DisplayHost.shutdown()` 与 `markSelfDestroyed()` 都会调用网络后端的 `close()`；
  应用自毁和宿主销毁两条路径都不能遗留弹窗或在途请求。
- 浏览器宿主为每个 MIDlet 会话创建绑定套件身份的后端：直接模式在 `useEmulator` 启动
  套件时创建，OS 模式在 `OsHost.launchApp` 为每个任务创建。`HostServices.network` 仍可
  由宿主显式注入并优先使用；`network: false` 关闭默认注入。浏览器默认启用网络，但每次
  访问仍需用户按套件授权；未接授权界面时默认拒绝（fail closed）。

### 2. 浏览器传输

- **默认直连**：未显式配置代理时直接请求目标，跨域由游戏服务端通过 CORS 处理；本仓库不设置
  默认代理，只有配置了代理地址（URL 参数、设置页或构建时默认）才经代理转发。
- 请求由 `fetch` 发出，固定 `credentials: "omit"`、`cache: "no-store"`、`mode: "cors"`、
  `redirect: "manual"`、`referrerPolicy: "no-referrer"`，不携带浏览器 Cookie/Referer、
  不共享缓存、不自动跟随重定向。
- 代理地址优先级：URL 参数 `?netProxy=` > 设置页持久化 `localStorage` 的
  `j2me:network-proxy` > 构建时 `VITE_NETWORK_PROXY`。URL 参数显式空值表示本次直连；
  设置页留空清除保存值，回落到构建时默认或直连。配置了但无法解析的代理地址报
  `unsupported`，不回退直连，避免绕过部署方白名单。
- 代理契约（目标传递方式由 [ADR-0050](./0050-proxy-target-header.md) 修订为
  `X-Proxy-Target` 请求头，不再使用 `?url=` 查询参数）：方法与请求头/请求体透传，
  上游响应原样返回；代理可附加 `X-Proxy-Error: denied|timeout|too-large|tls|network|unsupported`
  标记自身错误（必须剥离上游同名头）。具体部署见 `docs/network-proxy.md`。
- 3xx 响应连同 `Location` 原样交给 Java（与 MIDP `HttpConnection` 一致），由 MIDlet
  重开连接时重新授权；浏览器不可读的跨源 `opaqueredirect` 映射为 `NetworkError("network")`。
- 默认禁止明显回环/私网目标（`localhost`、127/8、10/8、172.16/12、192.168/16、
  169.254/16、0/8、`::1`、`::`、fc00::/7、fe80::/10 与 IPv4-mapped IPv6）；
  宿主选项或 `VITE_NETWORK_ALLOW_PRIVATE` 可显式放行。DNS 解析后的私网地址无法在浏览器
  侧判断，由部署代理的白名单与 DNS 复查负责。
- 默认上限：响应体 8 MiB、请求体 1 MiB、每套件并发 4、全局并发 16、超时 30s；超并发按
  FIFO 排队并可取消，超时预算从 `request()` 调用起算（包含排队）。上限均可由宿主选项覆盖。
- 过滤 Fetch 禁止请求头（Cookie、Origin、Referer、Host、Content-Length、User-Agent、
  `proxy-*`、`sec-*` 等）；GET/HEAD 忽略请求体；响应 `url` 填请求目标 URL。
- 诊断日志只记录方法、主机、状态码、请求/响应字节数、耗时与套件 uid；不记录路径、查询串、
  请求头、请求体或响应体。

### 3. 授权模型

- 粒度为 origin（scheme + host + port），按套件身份隔离；同一 JAR 的 OS 安装与直接运行
  身份相同（`sha1(jar)` 前 8 字节），共享授权记录。
- 四个选项：
  - **仅本次**：只放行触发弹窗的那个请求，其余并发请求重新排队询问；
  - **本次运行**：写到该会话的内存授权，会话结束/销毁即失效；
  - **始终允许此主机**：按套件 + origin 持久化到 `localStorage` 的 `j2me:network-grants`；
  - **拒绝**：拒绝共享当前弹窗的请求，不持久化；后续请求可再次询问。
- 弹窗全局串行；同一「套件 + origin」的并发请求共享一次弹窗。选择「始终允许」或
  「本次运行」时放行所有等待中的同 origin 请求。
- 撤销单条授权、清除全部授权或卸载套件时：删除记录、清除会话授权、拒绝排队/未决询问，
  并取消该套件对应 origin 的在途请求。卸载按 `uid` 清除授权。设置页列出持久化授权，
  可逐个撤销或全部清除。
- 授权弹窗与授权管理使用 DOM 模态（直接模式与 OS 模式一致）；展示套件名、厂商和完整
  origin，不展示查询串，不伪造传输层身份。

## 后果

### 正面

- 浏览器端默认具备 HTTP/HTTPS 能力，且首次访问必须由用户按套件、按 origin 决定；默认
  禁止回环/私网、无 Cookie、无缓存，权限可撤销、可随会话和卸载清理。
- 授权等待可被线程中断与会话销毁取消；`close()` 钩子让未来 Node/桌面后端可以复用同一
  生命周期契约。
- 代理地址属于宿主配置而非核心常量；跨源访问能力由部署方白名单、方法与大小限制控制。
- 资源上限、队列、超时和取消路径都可用假 `fetch` 确定性测试，CI 不访问真实网络。

### 代价与限制

- 浏览器 `fetch` 拿不到 TLS 证书信息，`HttpsConnection.getSecurityInfo()` 仍只有形状；
  浏览器禁止设置的头与受 CORS 限制的响应头无法透传，响应头顺序也不保证与上游一致。
- 直连模式下跨源响应受 CORS 限制，跨源重定向在浏览器里不可读；这类目标需要代理。
- DNS 解析到私网的域名无法在浏览器侧阻止，需要代理复查；`timeouts=false` 的请求仍受宿主
  默认安全超时约束。
- 当前仍是整包缓冲，不提供流式请求/响应、双向长连接或 cookie jar。

### 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| 把代理地址或白名单写死在 Web 宿主/核心 | 绑定具体部署，也无法适配自建代理；部署配置应属于宿主 |
| `fetch` 自动跟随重定向后再检查最终 origin | 请求已经发往未授权主机，违背 ADR-0048 的逐跳授权边界 |
| 按完整 URL 授权 | 同一站点每个路径都要重复确认，且 URL 可能含 token |
| 授权只存内存 | 与 ADR-0048 要求「始终允许此主机」及设置页撤销不一致 |
| 在 S60 画布内实现授权弹窗 | 直接模式没有外壳，需要两套实现且可访问性差 |
| 授权询问不可取消 | 线程中断/会话销毁后会遗留弹窗与队列，卸载后仍可能弹出旧询问 |
| 浏览器端按任意代理转发 | 退化成开放代理或绕过部署白名单，必须由部署侧限制目标 |
