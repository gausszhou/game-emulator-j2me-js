# @gausszhou/j2me-gateway

J2ME 模拟器的独立 TCP/TLS 网关：浏览器用 WebSocket 连到这里，网关按部署方白名单把
字节流转发到游戏服务器。协议 `j2me-socket.v1`，默认**不部署、不启用**。

> 当前状态：只实现了独立网关服务与测试；模拟器的 `socket://` / `ssl://` 接入
> （PAL socket、MIDP `SocketConnection`、阻塞流等待改造）还在后续阶段。没有显式配置
> 网关时模拟器的 TCP 连接仍然打不开。

## 快速开始

```bash
pnpm install
cp apps/gateway/gateway.config.example.json apps/gateway/gateway.config.json
# 编辑 allowedOrigins / targets；不要提交真实配置
pnpm --filter @gausszhou/j2me-gateway build
node apps/gateway/dist/main.js --config apps/gateway/gateway.config.json
```

验证进程就绪（不暴露目标信息）：

```bash
curl -s http://127.0.0.1:1649/healthz
# {"ok":true}
```

配置路径也可以用 `GATEWAY_CONFIG` 环境变量指定；默认读当前目录的 `gateway.config.json`。
`authToken` 可以用 `GATEWAY_TOKEN` 环境变量覆盖（避免把令牌写进配置文件）。日志为 JSON 行，
可通过 `SIGINT` / `SIGTERM` 停止。

测试：

```bash
pnpm vitest run apps/gateway/test
```

## 配置

```json
{
  "listen": { "host": "127.0.0.1", "port": 1649 },
  "path": "/__socket",
  "allowedOrigins": ["http://localhost:1648", "https://emulator.example"],
  "targets": [
    { "host": "game.example.com", "port": 12345, "tls": false },
    { "host": "secure.example.com", "port": 443, "tls": true }
  ],
  "allowPrivate": false,
  "authToken": "",
  "upstreamTls": { "caFile": "" },
  "limits": {
    "maxConnections": 32,
    "maxConnectionsPerOrigin": 8,
    "maxFrameBytes": 262144,
    "maxBufferedBytes": 2097152,
    "connectTimeoutMs": 10000,
    "handshakeTimeoutMs": 10000,
    "idleTimeoutMs": 0,
    "pingIntervalMs": 30000
  }
}
```

- `allowedOrigins`：浏览器页面 Origin 白名单，必须非空；缺 Origin 或不在表内的升级请求返回
  403。浏览器 `WebSocket` 会发送 Origin，但非浏览器客户端可以伪造它，所以还需要目标白名单。
- `targets`：精确的 `host + port + tls` 白名单，不支持通配符；不在表内的目标返回 `denied`。
  同一主机不同端口/TLS 需要分别列出。
- `allowPrivate`：默认 `false`。即使目标在白名单中，DNS 解析结果或 IP 字面量落在回环、私网、
  链路本地、CGNAT、保留/组播段时仍拒绝；只有确需内网服务时才显式打开。DNS 解析后直接用
  已校验的地址连接（优先 IPv4），不做二次解析。
- `upstreamTls.caFile`：可选的内网/自签 CA PEM 文件（相对路径按配置文件所在目录解析）；
  也可用内联 `upstreamTls.ca`。未设置时使用 Node 默认 CA。`tls: true` 的目标始终校验证书和
  主机名/IP SAN。
- `limits`：见上表；`idleTimeoutMs=0` 关闭数据空闲超时（仍有 ping/pong 存活检查），
  `pingIntervalMs=0` 关闭服务端 ping。`maxFrameBytes` 同时是入站 WebSocket 消息上限。
- `authToken` / `GATEWAY_TOKEN`：可选共享令牌；客户端在握手 JSON 里带 `token`，常量时间比较，
  不写日志。

## 协议 `j2me-socket.v1`

1. 客户端连接 `ws(s)://<网关><path>`，请求子协议 `j2me-socket.v1`；网关拒绝缺少该子协议的
   升级请求。
2. 首条客户端消息为 JSON 文本：

   ```json
   {"type":"connect","host":"game.example.com","port":12345,"tls":false,"token":"可选"}
   ```

3. 网关校验令牌、白名单、DNS 与私网策略后连接目标，返回文本帧：

   ```json
   {"type":"connected","host":"game.example.com","port":12345,"tls":false}
   ```

   失败返回：

   ```json
   {"type":"error","code":"denied","message":"目标不在白名单：game.example.com:12345"}
   ```

   错误码与关闭码：

   | code | 含义 | WebSocket 关闭码 |
   | --- | --- | --- |
   | `denied` | Origin/令牌/白名单/私网策略拒绝 | 1008 |
   | `timeout` | 握手、连接或空闲超时 | 1011 |
   | `network` | DNS/TCP 失败或连接异常 | 1011 |
   | `tls` | 上游 TLS 握手/证书校验失败 | 1011 |
   | `too-large` | 握手/帧/缓冲超过上限 | 1009 |
   | `unsupported` | 消息格式或协议错误 | 1003 |

4. 连接成功后双向只传二进制帧，内容就是目标 TCP 原始字节；客户端解析为流数据。连接建立后
   客户端再发文本帧会被视为协议错误。
5. 目标正常关闭时网关先发 `{"type":"closed"}` 文本帧，再以 1000 关闭 WebSocket；目标错误会先
   发 `error` 文本帧。客户端关闭 WebSocket 时网关会关闭目标连接。

## 部署到 nginx

网关只监听 `127.0.0.1`，由已有 HTTPS 站点反向代理：

```nginx
location = /__socket {
    proxy_pass http://127.0.0.1:1649;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    # 不要清空 Origin！网关用它做 Origin 白名单校验
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    proxy_buffering off;
}
```

- 页面使用 `wss://<你的域名>/__socket`；不要直接暴露 `1649` 端口。
- 如果 nginx 已经在 location 里设置 `proxy_set_header`，记得 `Origin` 不要被覆盖/清空。
- `proxy_read_timeout` 要大于游戏空闲时长；网关的 ping 每 30s 保活，但反向代理超时过短仍会
  断开空闲连接，可按需要调大或启用 `idleTimeoutMs` 主动释放。
- 网关的 `allowedOrigins` 要包含页面实际 Origin；`targets` 按实际游戏服务器逐条填写。
- 如果前面还有 Cloudflare 等 CDN，确认它允许 WebSocket Upgrade，且不会改写 `Origin`。

也可以放在现有 HTTP CORS 代理（`/__proxy`）的同一个 server 块里：两者互不影响，分别转发
到各自的后端。

## 安全说明

- 这不是开放中继：目标必须命中精确白名单，私网默认拒绝，Origin 白名单只作为额外一层。
- 部署方要限制 `listen` 只绑定回环地址，并由 nginx/防火墙限制公网入口；不要以 `0.0.0.0`
  直接暴露到公网且不加 TLS。
- 令牌是可选的附加门槛，不能替代白名单；不要把令牌写进日志或仓库。
- 日志只包含事件、Origin、目标 host/port/tls、字节数、耗时与错误分类，不记录目标数据、
  查询串或令牌。

## 已知限制

- 不做 UDP (`datagram://`)、服务端监听（`ServerSocketConnection`）、客户端证书、多地址故障
  转移（只用解析后排序第一的地址，优先 IPv4）。
- 连接建立后不做应用层帧解析；J2ME 游戏自己的协议完全透传。
- 还没有按 MIDlet 套件的授权提示/持久化/撤销；那是模拟器浏览器适配器接入时的工作。
- 模拟器侧 `socket://` / `ssl://` 支持尚未实现，因此当前网关只能被独立客户端/测试使用。
  模拟器侧需要 PAL socket 抽象、MIDP `SocketConnection`，以及把 `DataInputStream` 等阻塞流
  包装从原生回调改为可挂起的解释执行实现（见 ADR-0051）。
