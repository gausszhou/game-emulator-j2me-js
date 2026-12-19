# 浏览器网络代理部署

浏览器模拟器通过宿主注入的 `NetworkBackend` 访问 `http://` / `https://`。直连时受浏览器
CORS 限制；跨源目标或需要统一白名单时，应部署一个受控的同源/CORS 代理。代理地址属于
宿主部署配置，**不写死在核心或仓库里**，通过以下方式提供（优先级从高到低）：

**默认不走代理**：本仓库不设置默认代理，未显式配置时模拟器直接 `fetch` 目标，跨域由
游戏服务端通过 CORS 处理。只有显式配置了下面任一入口才走代理转发；如果之前保存过代理，
可在设置页「网络」留空保存清除，或使用空的 `?netProxy=` 本次强制直连。

1. URL 参数 `?netProxy=https%3A%2F%2Fproxy.example%2F__proxy`（本次覆盖；空值表示强制直连）；
2. 设置面板「网络 → 代理地址」保存到 `localStorage` 的 `j2me:network-proxy`；
3. 构建时环境变量 `VITE_NETWORK_PROXY`。

设置页留空并保存会清除第 2 项，之后回落到构建时默认或直连；要阻止某个部署默认代理生效，
应在该次访问使用空的 `?netProxy=` 参数或修改构建配置。

> 配置了但无法解析的代理地址会被拒绝（Java 侧 `ConnectionNotFoundException`），不会回退
> 直连。`VITE_NETWORK_ALLOW_PRIVATE=1` 可在开发构建中显式放行回环/私网目标；生产部署应
> 保持关闭并由代理做目标白名单。

## 请求契约

模拟器向代理发请求时：

- `fetch` 的地址就是配置的**代理地址本身**（保留代理地址自带的查询参数）；
- 目标 URL 放在请求头 **`X-Proxy-Target`**，值为绝对 URL（经 `URL.toString()` 归一为 ASCII，
  无路径时补 `/`，不带 `#ref` 片段）；
- HTTP 方法（MIDP 默认 GET/HEAD/POST）、应用设置的请求头与请求体透传；
- 上游的状态码、状态文本、响应头与响应体原样返回；模拟器把结果交给 Java
  `HttpConnection`，不做自动重定向跟随。

为什么不把目标放在查询参数？标准 nginx 的 `$arg_*` 返回请求行里的原始值，**不会做百分号
解码**，`<proxy>?url=<encoded>` 交给纯 nginx 变量转发会得到 `http%3A%2F%2F...`，白名单和
`proxy_pass` 都会失败；解码需要 njs/Lua 等额外模块。详见
[ADR-0050](./adr/0050-proxy-target-header.md)。

代理转发前必须删除或覆盖 `X-Proxy-Target`，不要把它传给上游；模拟器也会过滤 MIDP 应用
自己设置的同名头，代理模式下以适配器写入的值为准。

### 必须满足的 CORS 头

代理响应需要允许模拟器页面的 origin（建议按部署域名逐一列出，不要用 `*` 回显 Origin）：

```http
Access-Control-Allow-Origin: https://emulator.example
Access-Control-Allow-Methods: GET, HEAD, POST, OPTIONS
Access-Control-Allow-Headers: *
Access-Control-Expose-Headers: *
Vary: Origin
```

`OPTIONS` 预检直接返回 `204`，不要转发到上游。模拟器固定使用 `credentials: "omit"`、
`cache: "no-store"`、`redirect: "manual"`、`referrerPolicy: "no-referrer"`，因此不需要
`Access-Control-Allow-Credentials`，也不应依赖浏览器 Cookie。因为 `X-Proxy-Target` 是自定义
请求头，**每次跨源请求都会先预检**；`Access-Control-Allow-Headers: *` 对无凭据请求即可覆盖，
老浏览器或兼容性要求高时可直接回显 `$http_access_control_request_headers`。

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

**代理必须剥离上游返回的同名 `X-Proxy-Error` 头**（nginx 用 `proxy_hide_header X-Proxy-Error;`），
否则上游可以伪造拒绝/错误类型。无法提供该标记时按普通 HTTP 状态码返回也可以接受，只是
Java 侧看到的是普通响应（例如白名单拒绝返回 403）。

## 部署硬性要求

- **禁止开放代理**：目标必须来自部署方白名单（协议、主机、端口，必要时路径/前缀），
  解析域名后再次检查 IP，拒绝回环、私网、链路本地和云元数据地址（确需内网服务时显式列入）；
- **方法限制**：默认只允许 `GET` / `HEAD` / `POST`（加 `OPTIONS` 预检），不需要的方法直接
  拒绝；
- **大小限制**：限制请求体、响应体、请求头总大小（模拟器默认 1 MiB / 8 MiB）；
- **超时与并发**：设置上游连接/读取超时、单连接与全局限流；
- **不自动跟随重定向**：把 3xx 和 `Location` 原样返回；不要用代理内部的 `error_page` 等
  改写成 200；
- **头处理**：去掉逐跳头（`Connection`、`Transfer-Encoding`、`Upgrade` 等）、
  `X-Proxy-Target` 以及浏览器不应携带的凭据类头（`Cookie`、`Referer`、`Origin` 等）；只向上游
  转发应用显式设置的头，不要透传代理自身的 Cookie/Authorization；剥离上游的
  `Access-Control-*` 与 `Set-Cookie`；
- **缓存与日志**：不缓存响应；日志只记方法、主机、状态码、字节数与耗时，不记查询串、
  请求头、请求体或响应体；
- **TLS**：代理到上游使用有效证书并校验主机名；模拟器侧使用 HTTPS 代理可避免混合内容。

## nginx 配置示例

下面是标准 nginx（不需要 Lua/njs）的参考配置，需按部署替换域名、证书路径、白名单与
上游 DNS：

```nginx
# 变量 proxy_pass 需要解析上游域名；内网目标请换成内网 DNS
resolver 1.1.1.1 8.8.8.8 valid=300s ipv6=off;
resolver_timeout 5s;

# 允许调用代理的页面 Origin；同源部署也要把页面 origin 加进来
map $http_origin $cors_allowed {
    default 0;
    "" 1;
    "https://emulator.example" 1;
    "http://localhost:1648" 1;
}

map $http_origin $cors_origin {
    default "";
    "https://emulator.example" "https://emulator.example";
    "http://localhost:1648" "http://localhost:1648";
}

# 允许代理的目标主机；不要写成 ^https?:// 之类的通配，否则就是开放代理。
# 注意 (/.*)? 与 ([?#].*)?：MIDlet 的目标可能没有路径或只有查询串。
map $http_x_proxy_target $proxy_target_allowed {
    default 0;
    ~*^https?://(api\.example\.com|cdn\.example\.com)([/?#].*)?$ 1;
    ~*^http://10\.0\.0\.172:80([/?#].*)?$ 1;
    ~*^https://httpbin\.org([/?#].*)?$ 1;
    ~*^https?://www\.baidu\.com([/?#].*)?$ 1;
}

server {
    listen 443 ssl http2;
    server_name proxy.example.com;

    ssl_certificate     /etc/nginx/ssl/fullchain.pem;
    ssl_certificate_key /etc/nginx/ssl/privkey.pem;

    location = /__proxy {
        # 只允许白名单页面发起；无 Origin 的 curl 靠目标白名单与网络边界限制
        if ($cors_allowed = 0) {
            return 403;
        }

        # 跨源预检：浏览器不会在 OPTIONS 里带 X-Proxy-Target
        if ($request_method = OPTIONS) {
            add_header Access-Control-Allow-Origin  $cors_origin always;
            add_header Access-Control-Allow-Methods "GET, HEAD, POST, OPTIONS" always;
            add_header Access-Control-Allow-Headers "*" always;
            add_header Access-Control-Max-Age 600 always;
            add_header Vary "Origin" always;
            return 204;
        }

        if ($request_method !~ ^(GET|HEAD|POST)$) {
            return 405;
        }

        if ($proxy_target_allowed = 0) {
            # 可选：带可识别标记，让 Java 侧得到 SecurityException
            add_header Access-Control-Allow-Origin  $cors_origin always;
            add_header Access-Control-Expose-Headers "*" always;
            add_header X-Proxy-Error "denied" always;
            return 403;
        }

        set $target $http_x_proxy_target;
        set $target_authority "";

        # 取 host[:port]，用于上游 Host 头；允许目标没有路径
        if ($target ~* "^https?://([^/?#]+)") {
            set $target_authority $1;
        }

        add_header Access-Control-Allow-Origin  $cors_origin always;
        add_header Access-Control-Expose-Headers "*" always;
        add_header Vary "Origin" always;

        # 去掉上游自己的 CORS 头，避免和这里的重复冲突
        proxy_hide_header Access-Control-Allow-Origin;
        proxy_hide_header Access-Control-Allow-Credentials;
        proxy_hide_header Access-Control-Allow-Headers;
        proxy_hide_header Access-Control-Allow-Methods;
        proxy_hide_header Access-Control-Expose-Headers;
        proxy_hide_header Access-Control-Max-Age;

        # 不把上游 cookie 写到代理/模拟器站点
        proxy_hide_header Set-Cookie;
        # 不让上游伪造代理错误标记
        proxy_hide_header X-Proxy-Error;

        # 真正转发。变量 proxy_pass 下不能用默认 proxy_redirect，先关掉
        proxy_pass $target;
        proxy_redirect off;

        proxy_http_version 1.1;
        proxy_set_header Host              $target_authority;
        proxy_set_header Connection        "";
        proxy_set_header X-Proxy-Target    "";
        proxy_set_header Cookie            "";
        proxy_set_header Origin            "";
        proxy_set_header Referer           "";
        proxy_set_header Accept-Encoding   "identity";

        # HTTPS 上游：SNI + 校验证书；CA 路径按发行版调整：
        #   Debian / Ubuntu / Alpine: /etc/ssl/certs/ca-certificates.crt
        #   RHEL / CentOS / Rocky / Alma: /etc/pki/tls/certs/ca-bundle.crt
        #     （或 /etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem）
        # 可用 `openssl version -d` 查看 OPENSSLDIR，再检查对应目录下的 CA 文件
        proxy_ssl_server_name on;
        proxy_ssl_verify on;
        proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;

        proxy_connect_timeout 10s;
        proxy_read_timeout    60s;
        proxy_send_timeout    60s;

        proxy_buffering off;
        proxy_request_buffering off;
        client_max_body_size 16m;
    }
}
```

要点：

- `map` 与 `Host` 解析都针对 `$http_x_proxy_target`（即 `X-Proxy-Target` 请求头），
  不是 `$arg_url`；
- 白名单正则用 `([/?#].*)?$` 允许无路径或纯查询串目标；`Host` 正则用 `([^/?#]+)` 取 authority；
- `proxy_hide_header X-Proxy-Error` 与 `proxy_set_header X-Proxy-Target ""` 分别防止上游伪造
  错误标记、防止目标头泄漏到上游；
- 如果上游域名需要内网解析，把 `resolver` 换成内网 DNS，并把对应主机加入白名单；
- `proxy_ssl_trusted_certificate` 必须指向实际存在的系统 CA bundle；找不到时先用
  `ls -l /etc/ssl/certs/ca-certificates.crt /etc/pki/tls/certs/ca-bundle.crt` 或
  `openssl version -d` 确认，再 `nginx -t` 检查配置。缺少 CA 包时安装 `ca-certificates`
  （Debian/Ubuntu: `apt-get install ca-certificates`；RHEL 系: `dnf install ca-certificates`）；
- 403 分支里的 `X-Proxy-Error` 是可选增强；不加时适配器把 403 当普通 HTTP 响应交给 Java。

## 浏览器限制

- 浏览器禁止设置的头（`Host`、`Cookie`、`Origin`、`Referer`、`Content-Length`、
  `User-Agent`、`proxy-*`、`sec-*` 等）不会送到代理，模拟器会主动过滤；
- 目标 URL 放在 `X-Proxy-Target` 请求头里，超长 URL 受浏览器/代理头大小限制（常见约 8 KiB）；
- 直连时非 safelisted 响应头（包括 `Content-Length`、`Location` 等）可能被浏览器隐藏，
  代理需通过 `Access-Control-Expose-Headers` 暴露；
- 响应头顺序不保证与上游一致；
- 跨源重定向在 `redirect: "manual"` 下是不可读的 `opaqueredirect`，直连会报网络错误，
  需配置代理或让 MIDlet 请求最终地址；
- 自定义头会触发 CORS 预检；预检失败会表现为 fetch 网络错误，请先检查 Origin/Allow-Headers；
- 浏览器拿不到 TLS 证书信息，`HttpsConnection.getSecurityInfo()` 暂无有效内容；
- 当前为整包缓冲，不支持流式响应/请求、双向长连接与 cookie jar。

## 相关 ADR

- [ADR-0047](./adr/0047-async-native-wait-and-resume.md)：原生异步等待、取消与恢复；
- [ADR-0048](./adr/0048-network-transport-and-authorization.md)：网络传输与按套件授权的总体方案；
- [ADR-0049](./adr/0049-browser-network-adapter-and-grants.md)：浏览器适配器、授权记录与限制；
- [ADR-0050](./adr/0050-proxy-target-header.md)：代理目标改用 `X-Proxy-Target` 请求头。
- [ADR-0051](./adr/0051-browser-tcp-gateway.md) 与 [`apps/gateway/README.md`](../apps/gateway/README.md)：
  `socket://`/`ssl://` 所需的独立 TCP/TLS 网关（WebSocket `j2me-socket.v1`；当前只实现网关服务，
  模拟器侧接入尚未完成）。
