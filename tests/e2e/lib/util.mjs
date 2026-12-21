import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export { delay };

/** 让系统分配一个本地空闲端口。 */
export function freePort(host = "127.0.0.1") {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, host, () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}

/** 运行子进程并把输出透传到当前终端；失败时抛出带退出码的错误。 */
export function runCommand(command, args, { cwd = ROOT, env = process.env, quiet = false } = {}) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: quiet ? "ignore" : "inherit",
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolveRun();
      else {
        reject(
          new Error(
            `${command} ${args.join(" ")} 失败（${signal ? `signal=${signal}` : `code=${code}`}）`,
          ),
        );
      }
    });
  });
}
