import {
  ClassFile,
  ConstantPool,
  JavaException,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import {
  NetworkError,
  type NetworkBackend,
  type NetworkRequest,
  type NetworkHeader,
  type NetworkOperation,
  type NetworkResponse,
} from "@gausszhou/j2me-pal";

/**
 * MIDP 2.0 `HttpConnection` / `HttpsConnection` 的宿主网络实现。
 *
 * 真实传输由 PAL `NetworkBackend` 完成；本文件只做 URL 解析、连接三态、
 * 请求头/响应头语义与 Java 流包装。第一版按 ADR-0048 把响应体整包缓冲，
 * 因此等待只发生在顶层 HTTP 方法的原生调用点，不会穿过 `InputStream` 的
 * 原生包装回调。
 */

const PUBLIC = 0x0001;
const STATIC = 0x0008;
const NATIVE = 0x0100;

const HTTP_CONNECTION = "javax/microedition/io/HttpConnection";
const HTTPS_CONNECTION = "javax/microedition/io/HttpsConnection";
const HTTP_CONNECTION_IMPL = "javax/microedition/io/HttpConnectionImpl";
const HTTPS_CONNECTION_IMPL = "javax/microedition/io/HttpsConnectionImpl";
const HTTP_OUTPUT = "javax/microedition/io/HttpOutputStream";

const CONNECTION_NOT_FOUND = "javax/microedition/io/ConnectionNotFoundException";
const HTTP_TIMEOUT_MS = 30_000;

const READ = 1;
const WRITE = 2;

type Protocol = "http" | "https";

interface ParsedHttpUrl {
  readonly url: string;
  readonly protocol: Protocol;
  readonly host: string;
  readonly port: number;
  readonly file?: string;
  readonly query?: string;
  readonly ref?: string;
}

interface HttpResponseData {
  readonly status: number;
  readonly statusText: string;
  readonly headers: readonly NetworkHeader[];
  readonly body: Uint8Array;
  readonly url: string;
}

interface HttpConnectionState {
  readonly runtime: Runtime;
  readonly backend: NetworkBackend;
  readonly parsed: ParsedHttpUrl;
  readonly mode: number;
  readonly timeouts: boolean;
  method: string;
  readonly requestHeaders: Map<string, NetworkHeader>;
  requestStarted: boolean;
  outputOpened: boolean;
  outputClosed: boolean;
  readonly outputBytes: number[];
  response?: HttpResponseData;
  closed: boolean;
  operation?: NetworkOperation;
  requestPromise?: Promise<HttpResponseData>;
}

interface HttpOutputStreamState {
  readonly connection: HttpConnectionState;
  closed: boolean;
}

function nativeMethod(name: string, descriptor: string, isStatic = false): MethodInfo {
  return {
    access: PUBLIC | NATIVE | (isStatic ? STATIC : 0),
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

function classDef(
  name: string,
  superName: string,
  methods: MethodInfo[],
  options: { interfaces?: string[]; access?: number } = {},
): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: options.access ?? PUBLIC,
    superName,
    interfaces: options.interfaces ?? [],
    fields: [],
    methods,
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

function throwJava(runtime: Runtime, className: string, message: string): never {
  const handle = runtime.allocateObject(className);
  runtime.setField(handle, "__message", runtime.internString(message));
  throw new JavaException(handle);
}

function javaException(runtime: Runtime, className: string, message: string): JavaException {
  const handle = runtime.allocateObject(className);
  runtime.setField(handle, "__message", runtime.internString(message));
  return new JavaException(handle);
}

/** 按 ADR-0048 的网络失败分类映射 Java 异常。 */
function mapNetworkError(runtime: Runtime, error: unknown): JavaException {
  if (error instanceof JavaException) return error;
  if (error instanceof NetworkError) {
    switch (error.kind) {
      case "denied":
        return javaException(runtime, "java/lang/SecurityException", error.message);
      case "timeout":
        return javaException(runtime, "java/io/InterruptedIOException", error.message);
      case "unsupported":
        return javaException(runtime, CONNECTION_NOT_FOUND, error.message);
      case "network":
      case "tls":
      case "too-large":
        return javaException(runtime, "java/io/IOException", error.message);
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  return javaException(runtime, "java/io/IOException", message);
}

function parseHttpUrl(runtime: Runtime, url: string): ParsedHttpUrl {
  const match = /^(https?):\/\/([^/?#]+)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i.exec(url);
  if (!match) {
    throwJava(runtime, "java/lang/IllegalArgumentException", `非法的 HTTP URL：${url}`);
  }
  const protocol = match[1]!.toLowerCase() as Protocol;
  const authority = match[2]!;
  const hostMatch = /^(\[[^\]]+]|[^:]+)(?::(\d+))?$/.exec(authority);
  if (!hostMatch) {
    throwJava(runtime, "java/lang/IllegalArgumentException", `非法的 HTTP 主机：${url}`);
  }
  const host = hostMatch[1]!;
  const port = hostMatch[2] === undefined ? (protocol === "https" ? 443 : 80) : Number(hostMatch[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throwJava(runtime, "java/lang/IllegalArgumentException", `非法的 HTTP 端口：${url}`);
  }
  const rawPath = match[3] ?? "";
  const rawQuery = match[4];
  const rawRef = match[5];
  return {
    url,
    protocol,
    host,
    port,
    file: rawPath.length > 0 ? rawPath : undefined,
    query: rawQuery !== undefined && rawQuery.length > 0 ? rawQuery : undefined,
    ref: rawRef !== undefined && rawRef.length > 0 ? rawRef : undefined,
  };
}

function headerNameMatches(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function headerValue(headers: readonly NetworkHeader[], name: string): string | undefined {
  for (const [key, value] of headers) {
    if (headerNameMatches(key, name)) return value;
  }
  return undefined;
}

function headerAt(headers: readonly NetworkHeader[], index: number): NetworkHeader | undefined {
  if (!Number.isInteger(index) || index < 0) return undefined;
  return headers[index];
}

function parseDate(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function makeByteArrayStream(runtime: Runtime, bytes: Uint8Array): number {
  const array = runtime.allocateArray("B", bytes.length);
  const values = runtime.arrayAt(array).values;
  for (let i = 0; i < bytes.length; i += 1) values[i] = bytes[i] & 0xff;
  const handle = runtime.allocateObject("java/io/ByteArrayInputStream");
  runtime.setField(handle, "__bytes", array);
  runtime.setField(handle, "__offset", 0);
  runtime.setField(handle, "__count", bytes.length);
  runtime.setField(handle, "__position", 0);
  return handle;
}

function makeDataInputStream(runtime: Runtime, stream: number): number {
  const handle = runtime.allocateObject("java/io/DataInputStream");
  runtime.setField(handle, "__in", stream);
  return handle;
}

function makeDataOutputStream(runtime: Runtime, stream: number): number {
  const handle = runtime.allocateObject("java/io/DataOutputStream");
  runtime.setField(handle, "__out", stream);
  return handle;
}

function createConnection(
  runtime: Runtime,
  url: string,
  mode: number,
  timeouts: boolean,
  backend: NetworkBackend,
): { state: HttpConnectionState; handle: number } {
  const parsed = parseHttpUrl(runtime, url);
  const state: HttpConnectionState = {
    runtime,
    backend,
    parsed,
    mode,
    timeouts,
    method: "GET",
    requestHeaders: new Map(),
    requestStarted: false,
    outputOpened: false,
    outputClosed: false,
    outputBytes: [],
    closed: false,
  };
  const handle = runtime.allocateNative(
    parsed.protocol === "https" ? HTTPS_CONNECTION_IMPL : HTTP_CONNECTION_IMPL,
    state,
  );
  return { state, handle };
}

function normalizeResponse(response: NetworkResponse): HttpResponseData {
  return {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
    body: response.body,
    url: response.url,
  };
}

function startRequest(state: HttpConnectionState): Promise<HttpResponseData> {
  if (state.requestPromise) return state.requestPromise;
  if (state.closed) {
    const rejected = Promise.reject(
      new NetworkError("network", "HTTP 连接已关闭"),
    );
    rejected.catch(() => undefined);
    state.requestPromise = rejected;
    return rejected;
  }
  state.requestStarted = true;
  const headers = [...state.requestHeaders.values()].map(
    ([name, value]) => [name, value] as const,
  );
  const request: NetworkRequest = {
    url: state.parsed.url,
    method: state.method,
    headers,
    ...(state.outputOpened || state.outputBytes.length > 0
      ? { body: Uint8Array.from(state.outputBytes) }
      : {}),
    ...(state.timeouts ? { timeoutMs: HTTP_TIMEOUT_MS } : {}),
  };
  let operation: NetworkOperation;
  try {
    operation = state.backend.request(request);
  } catch (error) {
    const rejected = Promise.reject(error);
    rejected.catch(() => undefined);
    state.requestPromise = rejected;
    return rejected;
  }
  state.operation = operation;
  const promise = operation.response.then(
    (response) => {
      state.operation = undefined;
      const normalized = normalizeResponse(response);
      state.response = normalized;
      return normalized;
    },
    (error: unknown) => {
      state.operation = undefined;
      throw error;
    },
  );
  promise.catch(() => undefined);
  state.requestPromise = promise;
  return promise;
}

function ensureWritable(state: HttpConnectionState, runtime: Runtime): void {
  if (state.closed) throwJava(runtime, "java/io/IOException", "HTTP 连接已关闭");
  if ((state.mode & WRITE) === 0) {
    throwJava(runtime, "java/io/IOException", "HTTP 连接没有写权限");
  }
  if (state.requestStarted) {
    throwJava(runtime, "java/io/IOException", "请求已经发送，不能再写入请求体");
  }
  if (state.outputOpened) {
    throwJava(runtime, "java/io/IOException", "HTTP 输出流已经打开");
  }
}

function openOutputStreamHandle(runtime: Runtime, state: HttpConnectionState): number {
  ensureWritable(state, runtime);
  state.outputOpened = true;
  if (state.method === "GET") state.method = "POST";
  const output: HttpOutputStreamState = { connection: state, closed: false };
  return runtime.allocateNative(HTTP_OUTPUT, output);
}

function waitForResponse(
  runtime: Runtime,
  state: HttpConnectionState,
  map: (response: HttpResponseData) => number | undefined,
): number | undefined {
  if (state.response) return map(state.response);
  if (state.closed) throwJava(runtime, "java/io/IOException", "HTTP 连接已关闭");
  const promise = startRequest(state).then(
    (response) => map(response),
    (error: unknown) => {
      throw mapNetworkError(runtime, error);
    },
  );
  return runtime.suspend({
    promise,
    cancel: () => state.operation?.cancel(),
  });
}

export function openHttpConnection(
  runtime: Runtime,
  url: string,
  mode: number,
  timeouts: boolean,
  backend: NetworkBackend,
): number | undefined {
  const { handle } = createConnection(runtime, url, mode, timeouts, backend);
  let authorization: ReturnType<NetworkBackend["authorize"]>;
  try {
    authorization = backend.authorize(url);
  } catch (error) {
    throw mapNetworkError(runtime, error);
  }
  const promise = authorization.decision.then(
    () => handle,
    (error: unknown) => {
      throw mapNetworkError(runtime, error);
    },
  );
  return runtime.suspend({
    promise,
    cancel: () => authorization.cancel(),
  });
}

export function openHttpStream(
  runtime: Runtime,
  url: string,
  mode: number,
  timeouts: boolean,
  backend: NetworkBackend,
  data: boolean,
): number | undefined {
  const { state } = createConnection(runtime, url, mode, timeouts, backend);
  let authorization: ReturnType<NetworkBackend["authorize"]>;
  try {
    authorization = backend.authorize(url);
  } catch (error) {
    throw mapNetworkError(runtime, error);
  }
  // 授权通过后取消要落到实际请求上；授权等待期间则由授权操作自己撤销询问。
  let cancelPending = () => authorization.cancel();
  const promise = authorization.decision.then(
    () => {
      cancelPending = () => state.operation?.cancel();
      if ((mode & READ) !== 0) {
        return startRequest(state).then(
          (response) => {
            const stream = makeByteArrayStream(runtime, response.body);
            return data ? makeDataInputStream(runtime, stream) : stream;
          },
          (error: unknown) => {
            throw mapNetworkError(runtime, error);
          },
        );
      }
      const stream = openOutputStreamHandle(runtime, state);
      return data ? makeDataOutputStream(runtime, stream) : stream;
    },
    (error: unknown) => {
      throw mapNetworkError(runtime, error);
    },
  );
  return runtime.suspend({
    promise,
    cancel: () => cancelPending(),
  });
}

export function installHttp(runtime: Runtime, backend?: NetworkBackend): void {
  if (!backend) return;

  runtime.defineCoreClass(
    classDef(
      HTTP_CONNECTION_IMPL,
      "java/lang/Object",
      [
        nativeMethod("openInputStream", "()Ljava/io/InputStream;"),
        nativeMethod("openDataInputStream", "()Ljava/io/DataInputStream;"),
        nativeMethod("openOutputStream", "()Ljava/io/OutputStream;"),
        nativeMethod("openDataOutputStream", "()Ljava/io/DataOutputStream;"),
        nativeMethod("close", "()V"),
        nativeMethod("getType", "()Ljava/lang/String;"),
        nativeMethod("getEncoding", "()Ljava/lang/String;"),
        nativeMethod("getLength", "()J"),
        nativeMethod("getURL", "()Ljava/lang/String;"),
        nativeMethod("getProtocol", "()Ljava/lang/String;"),
        nativeMethod("getHost", "()Ljava/lang/String;"),
        nativeMethod("getFile", "()Ljava/lang/String;"),
        nativeMethod("getRef", "()Ljava/lang/String;"),
        nativeMethod("getQuery", "()Ljava/lang/String;"),
        nativeMethod("getPort", "()I"),
        nativeMethod("getRequestMethod", "()Ljava/lang/String;"),
        nativeMethod("setRequestMethod", "(Ljava/lang/String;)V"),
        nativeMethod("getRequestProperty", "(Ljava/lang/String;)Ljava/lang/String;"),
        nativeMethod("setRequestProperty", "(Ljava/lang/String;Ljava/lang/String;)V"),
        nativeMethod("getResponseCode", "()I"),
        nativeMethod("getResponseMessage", "()Ljava/lang/String;"),
        nativeMethod("getHeaderField", "(Ljava/lang/String;)Ljava/lang/String;"),
        nativeMethod("getHeaderField", "(I)Ljava/lang/String;"),
        nativeMethod("getHeaderFieldKey", "(I)Ljava/lang/String;"),
        nativeMethod("getHeaderFieldDate", "(Ljava/lang/String;J)J"),
        nativeMethod("getHeaderFieldInt", "(Ljava/lang/String;I)I"),
        nativeMethod("getDate", "()J"),
        nativeMethod("getExpiration", "()J"),
        nativeMethod("getLastModified", "()J"),
      ],
      { interfaces: [HTTP_CONNECTION] },
    ),
  );
  runtime.defineCoreClass(
    classDef(
      HTTPS_CONNECTION_IMPL,
      HTTP_CONNECTION_IMPL,
      [nativeMethod("getSecurityInfo", "()Ljavax/microedition/io/SecurityInfo;")],
      { interfaces: [HTTPS_CONNECTION] },
    ),
  );
  runtime.defineCoreClass(
    classDef(HTTP_OUTPUT, "java/io/OutputStream", [
      nativeMethod("write", "(I)V"),
      nativeMethod("write", "([BII)V"),
      nativeMethod("flush", "()V"),
      nativeMethod("close", "()V"),
    ]),
  );

  const stateOf = (runtime_: Runtime, handle: number): HttpConnectionState =>
    runtime_.hostAt<HttpConnectionState>(handle);
  const outputOf = (runtime_: Runtime, handle: number): HttpOutputStreamState =>
    runtime_.hostAt<HttpOutputStreamState>(handle);

  const withResponse =
    (map: (response: HttpResponseData, runtime_: Runtime) => number | undefined) =>
    (runtime_: Runtime, args: readonly number[]): number | undefined => {
      const state = stateOf(runtime_, args[0]);
      return waitForResponse(runtime_, state, (response) => map(response, runtime_));
    };

  const textAt = (runtime_: Runtime, handle: number): string => runtime_.stringAt(handle);
  const optionalString = (runtime_: Runtime, text: string | undefined): number =>
    text === undefined ? 0 : runtime_.internString(text);

  runtime.registerNative(HTTP_CONNECTION_IMPL, "openInputStream", "()Ljava/io/InputStream;", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    if ((state.mode & READ) === 0) {
      throwJava(runtime_, "java/io/IOException", "HTTP 连接没有读权限");
    }
    return waitForResponse(runtime_, state, (response) => makeByteArrayStream(runtime_, response.body));
  });
  runtime.registerNative(HTTP_CONNECTION_IMPL, "openDataInputStream", "()Ljava/io/DataInputStream;", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    if ((state.mode & READ) === 0) {
      throwJava(runtime_, "java/io/IOException", "HTTP 连接没有读权限");
    }
    return waitForResponse(runtime_, state, (response) =>
      makeDataInputStream(runtime_, makeByteArrayStream(runtime_, response.body)),
    );
  });
  runtime.registerNative(HTTP_CONNECTION_IMPL, "openOutputStream", "()Ljava/io/OutputStream;", (runtime_, args) =>
    openOutputStreamHandle(runtime_, stateOf(runtime_, args[0])),
  );
  runtime.registerNative(HTTP_CONNECTION_IMPL, "openDataOutputStream", "()Ljava/io/DataOutputStream;", (runtime_, args) =>
    makeDataOutputStream(runtime_, openOutputStreamHandle(runtime_, stateOf(runtime_, args[0]))),
  );
  runtime.registerNative(HTTP_CONNECTION_IMPL, "close", "()V", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    if (state.closed) return undefined;
    state.closed = true;
    state.operation?.cancel();
    return undefined;
  });
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getType", "()Ljava/lang/String;", withResponse((response, runtime_) =>
    optionalString(runtime_, headerValue(response.headers, "content-type")),
  ));
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getEncoding", "()Ljava/lang/String;", withResponse((response, runtime_) =>
    optionalString(runtime_, headerValue(response.headers, "content-encoding")),
  ));
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getLength", "()J", withResponse((response) => {
    const value = headerValue(response.headers, "content-length");
    if (value !== undefined) {
      const parsed = Number(value.trim());
      if (Number.isInteger(parsed) && parsed >= 0) return parsed;
    }
    return response.body.length;
  }));
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getURL", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(stateOf(runtime_, args[0]).parsed.url),
  );
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getProtocol", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(stateOf(runtime_, args[0]).parsed.protocol),
  );
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getHost", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(stateOf(runtime_, args[0]).parsed.host),
  );
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getFile", "()Ljava/lang/String;", (runtime_, args) =>
    optionalString(runtime_, stateOf(runtime_, args[0]).parsed.file),
  );
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getRef", "()Ljava/lang/String;", (runtime_, args) =>
    optionalString(runtime_, stateOf(runtime_, args[0]).parsed.ref),
  );
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getQuery", "()Ljava/lang/String;", (runtime_, args) =>
    optionalString(runtime_, stateOf(runtime_, args[0]).parsed.query),
  );
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getPort", "()I", (runtime_, args) =>
    stateOf(runtime_, args[0]).parsed.port,
  );
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getRequestMethod", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(stateOf(runtime_, args[0]).method),
  );
  runtime.registerNative(HTTP_CONNECTION_IMPL, "setRequestMethod", "(Ljava/lang/String;)V", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "HTTP 请求方法为 null");
    if (state.requestStarted) throwJava(runtime_, "java/io/IOException", "请求已经发送");
    const method = textAt(runtime_, args[1]);
    if (method !== "GET" && method !== "POST" && method !== "HEAD") {
      throwJava(runtime_, "java/io/IOException", `不支持的 HTTP 方法：${method}`);
    }
    if (!state.outputOpened) state.method = method;
    return undefined;
  });
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getRequestProperty", "(Ljava/lang/String;)Ljava/lang/String;", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "HTTP 请求头名为 null");
    const found = state.requestHeaders.get(textAt(runtime_, args[1]).toLowerCase());
    return found === undefined ? 0 : runtime_.internString(found[1]);
  });
  runtime.registerNative(HTTP_CONNECTION_IMPL, "setRequestProperty", "(Ljava/lang/String;Ljava/lang/String;)V", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "HTTP 请求头名为 null");
    if (state.requestStarted) throwJava(runtime_, "java/io/IOException", "请求已经发送");
    const name = textAt(runtime_, args[1]);
    if (!state.outputOpened) {
      if (args[2] === 0) state.requestHeaders.delete(name.toLowerCase());
      else state.requestHeaders.set(name.toLowerCase(), [name, textAt(runtime_, args[2])]);
    }
    return undefined;
  });
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getResponseCode", "()I", withResponse((response) => response.status));
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getResponseMessage", "()Ljava/lang/String;", withResponse((response, runtime_) =>
    optionalString(runtime_, response.statusText.length > 0 ? response.statusText : undefined),
  ));
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getHeaderField", "(Ljava/lang/String;)Ljava/lang/String;", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "HTTP 响应头名为 null");
    const name = textAt(runtime_, args[1]);
    return waitForResponse(runtime_, state, (response) =>
      optionalString(runtime_, headerValue(response.headers, name)),
    );
  });
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getHeaderField", "(I)Ljava/lang/String;", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    return waitForResponse(runtime_, state, (response) =>
      optionalString(runtime_, headerAt(response.headers, args[1])?.[1]),
    );
  });
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getHeaderFieldKey", "(I)Ljava/lang/String;", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    return waitForResponse(runtime_, state, (response) => {
      const entry = headerAt(response.headers, args[1]);
      return entry === undefined ? 0 : runtime_.internString(entry[0]);
    });
  });
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getHeaderFieldDate", "(Ljava/lang/String;J)J", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "HTTP 响应头名为 null");
    const name = textAt(runtime_, args[1]);
    const fallback = args[2] * 4294967296 + (args[3] >>> 0);
    return waitForResponse(runtime_, state, (response) => parseDate(headerValue(response.headers, name)) ?? fallback);
  });
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getHeaderFieldInt", "(Ljava/lang/String;I)I", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "HTTP 响应头名为 null");
    const name = textAt(runtime_, args[1]);
    return waitForResponse(runtime_, state, (response) => {
      const value = headerValue(response.headers, name);
      if (value === undefined) return args[2];
      const parsed = Number(value.trim());
      return Number.isInteger(parsed) ? parsed : args[2];
    });
  });
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getDate", "()J", (runtime_, args) =>
    waitForResponse(runtime_, stateOf(runtime_, args[0]), (response) =>
      parseDate(headerValue(response.headers, "date")) ?? 0,
    ),
  );
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getExpiration", "()J", (runtime_, args) =>
    waitForResponse(runtime_, stateOf(runtime_, args[0]), (response) =>
      parseDate(headerValue(response.headers, "expires")) ?? 0,
    ),
  );
  runtime.registerNative(HTTP_CONNECTION_IMPL, "getLastModified", "()J", (runtime_, args) =>
    waitForResponse(runtime_, stateOf(runtime_, args[0]), (response) =>
      parseDate(headerValue(response.headers, "last-modified")) ?? 0,
    ),
  );
  runtime.registerNative(HTTPS_CONNECTION_IMPL, "getSecurityInfo", "()Ljavax/microedition/io/SecurityInfo;", (runtime_, args) => {
    const state = stateOf(runtime_, args[0]);
    throwJava(runtime_, "java/io/IOException", `HTTPS 安全信息暂不可用：${state.parsed.url}`);
  });

  runtime.registerNative(HTTP_OUTPUT, "write", "(I)V", (runtime_, args) => {
    const output = outputOf(runtime_, args[0]);
    const state = output.connection;
    if (output.closed) throwJava(runtime_, "java/io/IOException", "HTTP 输出流已关闭");
    if (state.closed) throwJava(runtime_, "java/io/IOException", "HTTP 连接已关闭");
    if (state.requestStarted) throwJava(runtime_, "java/io/IOException", "请求已经发送");
    state.outputBytes.push(args[1] & 0xff);
    return undefined;
  });
  runtime.registerNative(HTTP_OUTPUT, "write", "([BII)V", (runtime_, args) => {
    const output = outputOf(runtime_, args[0]);
    const state = output.connection;
    if (output.closed) throwJava(runtime_, "java/io/IOException", "HTTP 输出流已关闭");
    if (state.closed) throwJava(runtime_, "java/io/IOException", "HTTP 连接已关闭");
    if (state.requestStarted) throwJava(runtime_, "java/io/IOException", "请求已经发送");
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "HTTP 输出数组为 null");
    const values = runtime_.arrayAt(args[1]).values;
    const offset = args[2];
    const length = args[3];
    if (offset < 0 || length < 0 || offset > values.length - length) {
      throwJava(runtime_, "java/lang/IndexOutOfBoundsException", "HTTP 输出数组越界");
    }
    for (let i = 0; i < length; i += 1) state.outputBytes.push(values[offset + i] & 0xff);
    return undefined;
  });
  runtime.registerNative(HTTP_OUTPUT, "flush", "()V", (runtime_, args) => {
    const output = outputOf(runtime_, args[0]);
    if (output.closed || output.connection.requestStarted || output.connection.closed) return undefined;
    startRequest(output.connection);
    return undefined;
  });
  runtime.registerNative(HTTP_OUTPUT, "close", "()V", (runtime_, args) => {
    const output = outputOf(runtime_, args[0]);
    if (output.closed) return undefined;
    output.closed = true;
    const state = output.connection;
    state.outputClosed = true;
    if (!state.requestStarted && !state.closed) startRequest(state);
    return undefined;
  });
}
