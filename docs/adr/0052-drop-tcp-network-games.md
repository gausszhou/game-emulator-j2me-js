# ADR-0052：放弃浏览器 TCP/UDP 类网游支持

- 状态：接受
- 日期：2026-12-20
- 关联：取代 [ADR-0051](./0051-browser-tcp-gateway.md)；延续
  [ADR-0048](./0048-network-transport-and-authorization.md) 的网络范围与
  [ADR-0049](./0049-browser-network-adapter-and-grants.md) 的 HTTP/HTTPS 适配器方案。

## 背景

[ADR-0051](./0051-browser-tcp-gateway.md) 为浏览器 `socket://` / `ssl://` 网游引入了独立
WebSocket 网关 `apps/gateway`，并计划后续实现 PAL socket 抽象、MIDP `SocketConnection`
与阻塞流包装改造。完整链路包括：

- 网关的独立部署、nginx/TLS、Origin/令牌、目标白名单、连接/帧/缓冲限制与日志脱敏；
- 浏览器侧的 socket 适配器、按套件授权与会话生命周期联动；
- 模拟器核心的 PAL socket 端口、`SocketConnection`、`DatagramConnection`，以及
  `DataInputStream` / `InputStreamReader` 等阻塞流包装从原生回调改为可挂起执行。

浏览器没有原始 TCP 接口这一硬限制无法绕过，完整实现与长期维护成本高。另一方面，
J2ME 与 MRP 都有可在本机使用原始 TCP/UDP 的 PC 端模拟器（例如 J2ME 的 FreeJ2ME、
KEmulator，MRP 的 vmrp）；本项目已有的 HTTP/HTTPS 网络能力也覆盖了使用 HTTP 的 MIDlet。
综合考虑收益与成本，决定不再推进浏览器内 TCP/UDP 类网游支持。

## 决策

1. 从仓库移除独立网关 `apps/gateway` 及其依赖（`ws` / `@types/ws`）、配置示例、测试、
   构建配置和部署文档，不在工作区保留未使用的网关包。
2. 不再计划实现 `socket://`、`ssl://`、`datagram://`、`comm:`、`ServerSocketConnection`
   等非 HTTP GCF 协议；不实现对应的 PAL socket/Datagram 端口、MIDP Socket/Datagram
   Connection、浏览器 socket 适配器与按套件 socket 授权，也不改造阻塞流包装来承载它们。
3. 浏览器网络支持范围限定为现有 HTTP/HTTPS（`HttpConnection` / `HttpsConnection`），
   继续使用宿主 `HostServices.network`、按套件/按 origin 授权与可选 CORS 代理
   （见 [docs/network-proxy.md](../network-proxy.md)）。`HttpsConnection.getSecurityInfo`、
   流式传输与其余 HTTP 类 GCF 能力的后续工作按既有 ADR 推进。
4. TCP/UDP 类网游改用 PC 端或 Android 原生模拟器；具体模拟器是否支持某款游戏的网络协议
   需要实测。
5. 未来若重新需要浏览器 TCP/UDP 支持，必须新增 ADR 重新立项；ADR-0051 保留为历史记录，
   但其被移除的实现不直接恢复。

## 后果

### 正面

- 不再维护独立的公网 Node 服务和浏览器 socket 栈，减少依赖、部署、文档与安全面；
- 仓库聚焦于浏览器可承载的单机/本地资源类与 HTTP/HTTPS 类 MIDlet 的兼容性；
- 避免为了未验收的网关投入模拟器核心阻塞流改造与按套件授权联动的长期成本。

### 代价与限制

- 浏览器宿主无法运行依赖原始 TCP/UDP 的网游（`socket://` / `ssl://` / `datagram://`），
  这类 MIDlet 会保持 `ConnectionNotFoundException`；
- 之前提交的网关实现与文档仍可从 git 历史（`2b5a0cb`、`51814d2`）找到，但不再属于当前能力，
  相关评审发现也不再有用户影响；
- 使用 HTTP/HTTPS 的网络游戏、按套件授权与 CORS 代理不受影响。

### 被否决的备选

- **保留网关为可选/实验性服务**：仍需维护依赖、测试与安全修复，且不减少 J2ME 侧 socket
  与阻塞流改造的主要工程量；
- **只为 MRP 浏览器模拟器接入网关**：MRP 同样有 PC 端模拟器，单独维护网关收益有限；
- **做桌面宿主或本地伴侣进程**：虽可绕开浏览器部署层，但仍需实现各模拟器的 socket 抽象，
  且偏离当前纯网页宿主定位。
