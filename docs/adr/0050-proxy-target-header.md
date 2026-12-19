# ADR-0050：代理目标改用 `X-Proxy-Target` 请求头

- 状态：接受
- 日期：2026-12-20
- 关联：修订 [ADR-0049](./0049-browser-network-adapter-and-grants.md) 第 2 节中
  `<proxy>?url=<encodeURIComponent(目标URL)>` 的代理契约；授权、限制、重定向、诊断与身份决策不变。

## 背景

ADR-0049 选择把目标 URL 编码进 `<proxy>?url=` 查询参数。实际部署的代理是标准 nginx
（不是 OpenResty/njs）里的 `location = /__proxy`：

- nginx 的 `$arg_*` 变量返回请求行里的**原始**参数值，不做百分号解码；`$arg_url` 看到的是
  `http%3A%2F%2F...`，白名单 `map`、Host 解析和 variable `proxy_pass` 都会失败；
- 要解码需要额外安装 OpenResty Lua、njs 或 `set_unescape_uri` 之类模块；
- 现有部署已经用 `X-Proxy-Target` 请求头传目标 URL，并配置了白名单、预检、Host 重写、
  清除 Cookie/Origin/Referer 与上游 TLS 校验。

请求头值可以放原始（经 `URL.toString()` 归一成 ASCII 的）绝对 URL，不经过查询参数解码，
标准 nginx 即可处理。自定义请求头会触发 CORS 预检；代理已有 `OPTIONS` 处理，且适配器
使用 `credentials: "omit"`，预检可以用 `Access-Control-Allow-Headers: *` 覆盖。

## 决策

- 浏览器适配器在代理模式下：
  - `fetch` 的地址就是配置的代理地址本身（保留代理地址自带的查询参数），不再注入 `url` 查询参数；
  - 把目标的绝对 URL 序列化（`URL.toString()`）后放入 `X-Proxy-Target` 请求头；无路径时序列化
    会补 `/`，非 ASCII 被百分号编码；片段（`#ref`）被去掉；
  - 过滤应用自带的 `X-Proxy-Target`，代理模式下再写入适配器自己的值，MIDP 应用不能伪造目标。
- 代理必须：
  - 用 `$http_x_proxy_target` 做 scheme/host/port（必要时路径）白名单与私网地址检查；
  - 转发前删除或重写 `X-Proxy-Target`，不把它传给上游；
  - CORS 预检允许 `X-Proxy-Target`（非凭据请求可用 `*`，或回显
    `Access-Control-Request-Headers`），并按 `Origin` 白名单回显；
  - 原样返回上游状态/头/体与 3xx + `Location`，不自动跟随重定向；
  - 剥离上游的 `X-Proxy-Error`，代理自身错误可选使用该标记。
- 其余 ADR-0049 决策（按套件授权、持久化、资源限制、并发、重定向向 Java 透传、脱敏诊断、
  身份）保持不变。

## 后果

- 标准 nginx 不需要 njs/Lua 即可实现代理；当前部署配置只需加固白名单、允许无路径目标、
  解析 Host，并剥离上游 `X-Proxy-Error`。
- 每次代理请求都因自定义头触发 CORS 预检；浏览器按 `Access-Control-Max-Age` 缓存，预检失败
  表现为 fetch 网络错误。
- 目标 URL 必须能放进 HTTP 请求头，序列化后的长度受上游/浏览器头大小限制（常见 8 KiB 级别）；
  超长查询串可能失败。
- 直接请求（未配置代理）不受影响。

### 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| 继续用 `?url=` 并在 nginx 里用 njs/Lua 解码 | 需要额外模块或运行时，超出“标准 nginx 变量转发”的部署前提 |
| 查询参数里存未编码的目标 URL | 目标自身的 `&`/`#` 会截断参数，无法可靠地区分目标与代理参数 |
| 同时发送 `X-Proxy-Target` 与 `?url=` | 会让只支持 `?url=` 的代理也必须放行自定义头并预检，语义重复且更容易配错 |
| 用 base64 查询参数 | 标准 nginx 同样没有内置 base64 解码，仍然需要额外模块 |
