import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { ROOT, freePort, runCommand } from "./util.mjs";

const MIME = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
  [".ico", "image/x-icon"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
  [".ttf", "font/ttf"],
  [".otf", "font/otf"],
  [".wasm", "application/wasm"],
  [".jar", "application/java-archive"],
  [".map", "application/json; charset=utf-8"],
]);

export async function buildWeb({ root = ROOT, quiet = false } = {}) {
  await runCommand("pnpm", ["--filter", "@gausszhou/j2me-web", "build"], { cwd: root, quiet });
}

/**
 * 启动本地静态服务器托管 `apps/web/dist`，未知路径回落到 index.html
 * （与 Vite preview 行为一致），支持临时挂载额外文件（如测试 JAR）。
 */
export async function startWebServer({
  root = ROOT,
  distDir = join(root, "apps/web/dist"),
  port,
} = {}) {
  if (!existsSync(join(distDir, "index.html"))) {
    throw new Error(`Web 产物不存在：${join(distDir, "index.html")}；请先执行 pnpm build`);
  }
  const actualPort = port ?? (await freePort());
  const distRoot = resolve(distDir);
  const extraFiles = new Map();

  const server = createServer(async (request, response) => {
    try {
      const requestUrl = new URL(request.url ?? "/", `http://127.0.0.1:${actualPort}`);
      const pathname = decodeURIComponent(requestUrl.pathname);
      let data;
      let contentType;
      if (extraFiles.has(pathname)) {
        data = await readFile(extraFiles.get(pathname));
        contentType = MIME.get(extname(pathname)) ?? "application/octet-stream";
      } else {
        const relativePath = normalize(pathname).replace(/^([/\\])+/, "");
        const candidate = resolve(distRoot, relativePath || "index.html");
        if (candidate !== distRoot && !candidate.startsWith(`${distRoot}${sep}`)) {
          response.writeHead(403);
          response.end("Forbidden");
          return;
        }
        try {
          const info = await stat(candidate);
          if (info.isFile()) {
            data = await readFile(candidate);
            contentType = MIME.get(extname(candidate)) ?? "application/octet-stream";
          }
        } catch {
          /* 回落到 SPA index.html */
        }
        if (!data) {
          const indexPath = join(distRoot, "index.html");
          data = await readFile(indexPath);
          contentType = MIME.get(".html");
        }
      }
      response.writeHead(200, {
        "content-type": contentType,
        "content-length": data.length,
        "cache-control": "no-store",
      });
      response.end(request.method === "HEAD" ? undefined : data);
    } catch (error) {
      response.writeHead(500);
      response.end(error instanceof Error ? error.message : "Internal error");
    }
  });

  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(actualPort, "127.0.0.1", resolveListen);
  });

  return {
    url: `http://127.0.0.1:${actualPort}/`,
    port: actualPort,
    addFile(route, filePath) {
      extraFiles.set(route.startsWith("/") ? route : `/${route}`, resolve(filePath));
    },
    close: () =>
      new Promise((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}
