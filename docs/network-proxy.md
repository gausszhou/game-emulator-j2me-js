# 浏览器网络代理部署

浏览器模拟器通过宿主注入的 `NetworkBackend` 访问 `http://` / `https://`。直连时受浏览器
CORS 限制；跨源目标或需要统一白名单时，应部署一个受控的同源/CORS 代理。代理地址属于
宿主部署配置，**不写死在核心或仓库里**，通过以下方式提供（优先级从高到低）：

1. URL 参数 `?netProxy=https%3A%2F%2Fproxy.example%2F__proxy`（本次覆盖；空值表示强制直连）；
2. 设置面板「网络 → 代理地址」保存到 `localStorage` 的 `j2me:network-proxy`；
3. 构建时环境变量 `VITE_NETWORK_PROXY`。

设置页留空并保存会清除第 2 项，之后回落到构建时默认或直连；要阻止某个部署默认代理生效，
应在该次访问使用空的 `?netProxy=` 参数或修改构建配置。

> 配置了但无法解析的代理地址会被拒绝（Java 侧 `ConnectionNotFoundException`），不会回退
> 直连。`VITE_NETWORK_ALLOW_PRIVATE=1` 可在开发构建中显式放行回环/私网目标；生产部署应
> 保持关闭并由代理做目标白名单。

## 请求契约

模拟器以如下形式向代理发请求：

```text
<代理地址>?url=<encodeURIComponent(目标URL)>
```

- 代理地址自带的其它查询参数保留，`url` 参数由模拟器覆盖；
- 目标 URL 保持原样（含路径与查询串），浏览器到代理是一次同源/跨源 `fetch`；
- HTTP 方法（MIDP 默认 GET/HEAD/POST）与可设置的请求头、请求体透传；
- 上游的状态码、状态文本、响应头与响应体原样返回；模拟器把结果交给 Java
  `HttpConnection`，不做自动重定向跟随。

### 必须满足的 CORS 头

代理响应需要允许模拟器页面的 origin（建议按部署域名逐一列出，而不是 `*`）：

```http
Access-Control-Allow-Origin: https://emulator.example
Access-Control-Allow-Methods: GET, HEAD, POST, OPTIONS
Access-Control-Allow-Headers: *
Access-Control-Expose-Headers: *
Vary: Origin
```

`OPTIONS` 预检直接返回 `204`，不要转发到上游。模拟器的浏览器适配器固定使用
`credentials: "omit"`、`cache: "no-store"`、`redirect: "manual"`，因此不需要
`Access-Control-Allow-Credentials`，也不应依赖浏览器 Cookie。

### 代理自身错误的标记

上游的 4xx/5xx 是正常响应，应原样返回。代理自身拒绝请求（目标不在白名单、超时、TLS
失败、请求/响应超限等）时，建议返回可识别标记，让 MIDP 映射到正确的 Java 异常：

```http
X-Proxy-Error: denied | timeout | too-large | tls | network | unsupported
```

- `denied` → `SecurityException`；
- `timeout` → `InterruptedIOException`；
- `unsupported` → `ConnectionNotFoundException`；
- `too-large` / `tls` / `network` → `IOException`。

**代理必须剥离上游返回的同名 `X-Proxy-Error` 头**，否则上游可以伪造拒绝/错误类型。无法
提供该标记时按普通 HTTP 状态码返回也可以接受，只是 Java 侧看到的是普通响应。

## 部署硬性要求

- **禁止开放代理**：目标必须来自部署方白名单（协议、主机、端口，必要时路径/前缀），
  解析域名后再次检查 IP，拒绝回环、私网、链路本地和云元数据地址；
- **方法限制**：默认只允许 `GET` / `HEAD` / `POST`（加 `OPTIONS` 预检），不需要的方法直接
  拒绝；
- **大小限制**：限制请求体、响应体、请求头总大小（模拟器默认 1 MiB / 8 MiB）；
- **超时与并发**：设置上游连接/读取超时、单连接与全局限流，避免被长期连接或突发请求拖垮；
- **不自动跟随重定向**：把 3xx 和 `Location` 原样返回；不要用代理内部的 `error_page` 等
  改写成 200。适配器不跟随 3xx，由 MIDlet 重开新地址并重新授权；
- **头处理**：去掉逐跳头（`Connection`、`Transfer-Encoding`、`Upgrade` 等）以及浏览器
  不应携带的凭据类头（`Cookie`、`Referer`、`Origin` 等）；只向上游转发应用显式设置的
  头，不要透传代理自身的 Cookie/Authorization；
- **缓存与日志**：不缓存响应；日志只记方法、主机、状态码、字节数与耗时，不记查询串、
  请求头、请求体或响应体；
- **TLS**：代理到上游使用有效证书并校验主机名；模拟器侧使用 HTTPS 代理可避免混合内容。

## 最小示例（OpenResty / ngx_lua）

下面只是示意，**不是生产可直接复制的配置**；部署方需补上真实域名、白名单、TLS 与限制。
代理不能把任意 URL 直接传给 `proxy_pass`，也不应跟随重定向。

```nginx
location = /__proxy {
    # 预检
    if ($request_method = OPTIONS) {
        add_header Access-Control-Allow-Origin "https://emulator.example" always;
        add_header Access-Control-Allow-Methods "GET, HEAD, POST, OPTIONS" always;
        add_header Access-Control-Allow-Headers "*" always;
        add_header Access-Control-Max-Age 600 always;
        return 204;
    }

    content_by_lua_block {
        -- 1) 读取并校验 ngx.var.arg_url：仅允许白名单中的 scheme/host/port；
        -- 2) 解析域名并再次拒绝回环/私网地址；
        -- 3) 用 ngx.location.capture 或 resty.http 转发，设置超时与大小上限；
        -- 4) 原样返回上游状态/头/体，剥离上游 X-Proxy-Error；
        -- 5) 代理自身错误返回 X-Proxy-Error 标记；
        -- 6) 添加 Access-Control-* 响应头。
    }
}
```

如果不使用 OpenResty/ngx_lua，也可以用 njs、独立的 Node/Python 小服务或现有网关实现同一
契约；模拟器只依赖 `?url=` 与 CORS/错误标记行为。部署完成后可在设置页确认当前生效的代理
地址与来源，并用「设置 → 网络」撤销授权验证清理行为。

## 浏览器限制

- 浏览器禁止设置的头（`Host`、`Cookie`、`Origin`、`Referer`、`Content-Length`、
  `User-Agent`、`proxy-*`、`sec-*` 等）不会送到代理，模拟器会主动过滤；
- 直连时非 safelisted 响应头（包括 `Content-Length`、`Location` 等）可能被浏览器隐藏，
  代理需通过 `Access-Control-Expose-Headers` 暴露；
- 响应头顺序不保证与上游一致；
- 跨源重定向在 `redirect: "manual"` 下是不可读的 `opaqueredirect`，直连会报网络错误，
  需配置代理或让 MIDlet 请求最终地址；
- 浏览器拿不到 TLS 证书信息，`HttpsConnection.getSecurityInfo()` 暂无有效内容；
- 当前为整包缓冲，不支持流式响应/请求、双向长连接与 cookie jar。

## 相关 ADR

- [ADR-0047](./adr/0047-async-native-wait-and-resume.md)：原生异步等待、取消与恢复；
- [ADR-0048](./adr/0048-network-transport-and-authorization.md)：网络传输与按套件授权的总体方案；
- [ADR-0049](./adr/0049-browser-network-adapter-and-grants.md)：浏览器适配器、代理契约、授权记录与限制。
