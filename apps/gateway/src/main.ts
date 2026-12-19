/**
 * 命令行入口：加载 JSON 配置并启动网关。
 *
 * 用法：node dist/main.js [--config path/to/gateway.config.json]
 * 也支持 GATEWAY_CONFIG 环境变量；authToken 可由 GATEWAY_TOKEN 覆盖。
 */

import { resolve } from "node:path";
import { loadGatewayConfig } from "./config.ts";
import { startGateway, type GatewayLogger } from "./gateway.ts";

function configPathFromArgv(argv: readonly string[]): string {
  const index = argv.indexOf("--config");
  if (index >= 0) {
    const value = argv[index + 1];
    if (value !== undefined && value !== "") return value;
  }
  const env = process.env.GATEWAY_CONFIG;
  if (env !== undefined && env !== "") return env;
  return resolve(process.cwd(), "gateway.config.json");
}

const logger: GatewayLogger = (event) => {
  const line = JSON.stringify({
    time: new Date().toISOString(),
    level: event.level,
    event: event.event,
    ...(event.data ?? {}),
  });
  if (event.level === "error") console.error(line);
  else if (event.level === "warn") console.warn(line);
  else console.log(line);
};

async function main(): Promise<void> {
  const path = resolve(configPathFromArgv(process.argv.slice(2)));
  const config = loadGatewayConfig(path);
  const handle = await startGateway(config, { log: logger });
  const shutdown = (signal: string): void => {
    logger({ level: "info", event: "signal_received", data: { signal } });
    void handle
      .close()
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        logger({
          level: "error",
          event: "shutdown_failed",
          data: { message: error instanceof Error ? error.message : String(error) },
        });
        process.exit(1);
      });
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  logger({ level: "error", event: "startup_failed", data: { message } });
  process.exitCode = 1;
});
