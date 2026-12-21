import { setTimeout as delay } from "node:timers/promises";

/**
 * 连接远程调试端口上的页面目标，返回统一 CDP 客户端。
 *
 * 所有浏览器端到端脚本共用这套实现：发送命令、求值、等待条件、收集
 * 未捕获异常/console.error 以及安全关闭 WebSocket。
 */
export async function connectCdp(port, { urlIncludes } = {}) {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page =
    targets.find(
      (target) =>
        target.type === "page" &&
        (!urlIncludes || String(target.url ?? "").includes(urlIncludes)),
    ) ?? targets.find((target) => target.type === "page");
  if (!page) throw new Error(`端口 ${port} 上没有可用的页面目标`);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("CDP WebSocket 连接失败")), {
      once: true,
    });
  });

  let nextId = 1;
  const pending = new Map();
  const runtimeErrors = [];
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params.exceptionDetails;
      runtimeErrors.push(details.exception?.description ?? details.text ?? "未知异常");
      return;
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      runtimeErrors.push(
        message.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" "),
      );
      return;
    }
    const handler = pending.get(message.id);
    if (!handler) return;
    pending.delete(message.id);
    handler(message);
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, (message) => {
        if (message.error) reject(new Error(`${method}: ${message.error.message}`));
        else resolve(message.result);
      });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ??
          result.exceptionDetails.text ??
          "求值失败",
      );
    }
    return result.result?.value;
  };

  const waitFor = async (expression, description, timeoutMs = 10000, intervalMs = 100) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const value = await evaluate(expression);
        if (value) return value;
      } catch {
        // 页面重载切换模式期间执行上下文会短暂不可用，继续等待。
      }
      await delay(intervalMs);
    }
    throw new Error(`等待超时：${description}`);
  };

  const close = () => {
    try {
      ws.close();
    } catch {
      /* 已关闭 */
    }
  };

  return { ws, send, evaluate, waitFor, runtimeErrors, close };
}
