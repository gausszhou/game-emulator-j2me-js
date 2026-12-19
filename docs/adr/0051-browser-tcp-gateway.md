# ADR-0051：浏览器 TCP 支持采用独立 WebSocket 网关（`j2me-socket.v1`）

- 状态：被 [ADR-0052](./0052-drop-tcp-network-games.md) 取代（放弃 TCP/UDP 类网游，网关代码已移除）
- 日期：2026-12-20
- 关联：延续 [ADR-0048](./0048-network-transport-and-authorization.md) 的网络边界与
  [ADR-0047](./0047-async-native-wait-and-resume.md) 的原生等待约束；
  与 [ADR-0049](./0049-browser-network-adapter-and-grants.md) / [ADR-0050](./0050-proxy-target-header.md)
  的 HTTP 代理分开部署。

## 背景

J2ME 网络游戏常直接使用 `socket://host:port`（部分为 `ssl://`）做二进制协议通信。浏览器页面
没有创建原始 TCP 连接的 API：现有 `NetworkBackend` 只提供 HTTP 请求/响应，HTTP 的
`X-Proxy-Target` 代理也无法转发任意 TCP 字节流。Node/桌面上可以原生开 socket，但 Web 宿主
不能绕过浏览器沙箱。

因此浏览器端需要服务端把 WebSocket 转成目标 TCP/TLS。这个网关必须避免成为开放 TCP 中继；
`Origin` 校验、目标白名单、私网限制、资源上限和 TLS 校验都必须由部署方显式配置。

模拟器侧也还没有 `socket://` 实现：`Connector.open` 对其他 GCF 协议仍抛
`ConnectionNotFoundException`；即使网关就绪，MIDP `SocketConnection`、PAL socket 抽象和
阻塞流等待仍然是后续阶段。本 ADR 只落地独立的网关服务，默认不部署。

## 决策

### 1. 独立网关服务

- 新增 `apps/gateway`（Node，使用 `ws` 实现的 WebSocket 服务端）；它不属于无头核心的依赖链，
  核心包不依赖 `ws`。
- 服务默认监听 `127.0.0.1:1649`，生产部署由 nginx 终止 TLS 并转发 `/__socket` 的 WebSocket
  upgrade 到网关；带 `wss://` 才能在公网使用。
- 默认**不部署/不配置网关**：模拟器侧在没有显式配置网关地址时仍保持 `socket://` 失败，和
  HTTP 侧默认直连的取向一致。

### 2. 协议 `j2me-socket.v1`

- 客户端打开 `ws(s)://<网关>/__socket`，请求子协议 `j2me-socket.v1`；网关拒绝缺少该子协议、
  `Origin` 缺失/不在白名单、连接数已满的升级请求。
- 首条客户端消息必须是 JSON 文本：
  `{"type":"connect","host":"game.example.com","port":12345,"tls":false,"token":"可选"}`。
  - `host` 归一为小写、去掉 IPv6 方括号/末尾点；`port` 为 1–65535 的整数；`tls` 默认 `false`。
  - 配置了 `GATEWAY_TOKEN` / `authToken` 时必须匹配（常量时间比较），不写入日志。
- 网关校验顺序：令牌 → 目标白名单（精确 `host + port + tls`）→ DNS 解析 → 私网/保留地址检查
  → 连接 TCP/TLS。
  - 白名单不支持通配符；DNS 解析后直接用已校验的 IP 建立连接（优先 IPv4），避免解析后再由
    系统重新解析。
  - `allowPrivate` 默认关闭；即使目标在白名单中，回环/私网/链路本地/保留地址仍被拒绝，只有
    部署方显式打开时才放行。
  - `tls: true` 时网关做 TLS 握手，`rejectUnauthorized` 恒为 true，按目标主机（或 IP SAN）
    校验证书；`upstreamTls.ca` / `caFile` 可配置内部 CA。
- 网关返回文本控制消息：
  - `{"type":"connected","host":...,"port":...,"tls":...}`；
  - `{"type":"error","code":"denied|timeout|network|tls|too-large|unsupported","message":"..."}`；
  - 目标正常结束后返回 `{"type":"closed"}`，随后 WebSocket 以 1000 关闭。
- 连接成功后双向只传二进制帧，帧内容即目标 TCP 原始字节，不做分帧/长度前缀；消息大小上限
  `maxFrameBytes`。目标关闭时先发 `closed` 文本再关闭 WebSocket；目标出错/超时按错误分类关闭。

### 3. 资源与安全边界

- 连接数上限：全局 `maxConnections`、每个 Origin `maxConnectionsPerOrigin`；超过时升级阶段返回
  503/429。
- 限制：`maxFrameBytes`（同时设置 `ws` 的 `maxPayload`）、`maxBufferedBytes`、握手/连接超时、
  可选数据空闲超时、WebSocket ping/pong 存活检查。
- 目标写入/浏览器发送缓冲超过上限时关闭连接；不把无界内存留给不可信客户端。
- 日志只记录事件、Origin、目标 host/port/tls、字节数、耗时与错误分类；不记录目标数据、
  查询串或令牌。除 `/healthz` 外的 HTTP 请求返回 404，`/healthz` 返回就绪 JSON。
- 网关仍不是按 MIDlet 套件的用户授权层：它只执行部署方白名单与边缘策略。按套件/按 origin
  的授权提示、持久化与撤销需要在模拟器宿主侧接入（后续阶段）。

### 4. 部署

- nginx 在 HTTPS server 中增加 `/__socket` 的 WebSocket upgrade location，转发到
  `127.0.0.1:1649`；不要删除/改写 `Origin`，不要把网关端口直接暴露到公网。
- 配置示例与部署检查清单见 `apps/gateway/README.md` 与 `docs/network-proxy.md`。

## 后果

### 正面

- 浏览器端有了可行的 TCP/TLS 隧道基础；网关可独立部署、独立测试和限流，不污染无头核心。
- 目标白名单/Origin/私网限制/TLS 校验/资源上限都在服务端强制执行，不依赖浏览器可信。
- 协议与 HTTP 代理分离，两个服务可以分别停用或替换部署。

### 代价与限制

- 模拟器侧仍不能打开 `socket://` / `ssl://`：还需要 PAL socket 抽象、MIDP `SocketConnection`
  实现和阻塞流等待改造。当前 `InputStream.read` 的等待可由原生方法承担，但 `DataInputStream`
  `readInt`/`readUTF`、`InputStreamReader` 等原生包装方法内部通过 `Runtime.callVirtual` 调底层
  `read()`，按 ADR-0047 不能在原生回调里挂起；要支持游戏的二进制协议，需要把相关包装类改成
  解释执行的 Java 字节码或设计新的流等待机制。
- 网关增加一个部署进程；`ws` 进入 workspace 依赖。每个 TCP 连接占用一个服务端连接和相应内存。
- 协议暂不支持 UDP (`datagram://`)、服务端监听（`ServerSocketConnection`）、客户端证书、
  多目标地址故障转移；目标只使用解析后的第一个（优先 IPv4）。
- 没有按 MIDlet 套件的授权/持久化（后续由浏览器适配器接入），边缘策略以部署白名单为准。
- 自定义 Origin 校验防不住非浏览器客户端伪造 `Origin`；因此目标白名单、私网限制与限流必须
  同时开启，不能只靠 Origin。

### 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| 用现有 HTTP CORS 代理转发 TCP | HTTP 请求/响应模型不能承载任意长度的双向字节流，也不支持长连接 |
| 在浏览器页面里直接开 TCP | 浏览器没有 API，无法绕过沙箱 |
| 用 WebRTC DataChannel 替代 WebSocket | 仍需信令/网关与目标服务器配合，部署和协议复杂度更高，收益有限 |
| 用一个 nginx stream 模块按客户端目标动态转发 | 需要按连接动态选择上游，标准模块缺少可编程目标解析与授权；且浏览器侧仍需元协议 |
| 开放中继（只校验 Origin、不限制目标） | 会让网关成为 SSRF/开放代理入口；Origin 可被非浏览器伪造 |
| 上半场先做模拟器 socket、网关以后再补 | 无法端到端验证 MIDP 流语义与网关协议，容易返工 |
