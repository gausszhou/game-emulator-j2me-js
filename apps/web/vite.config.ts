import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";

/**
 * GitHub Pages 的站点地址是 `https://<user>.github.io/<repo>/`，
 * 资源必须带上仓库前缀；本地开发仍然走根路径。
 *
 * 用 `vite build --mode pages` 触发（见 package.json 的 `build:pages`）。
 */
const PAGES_BASE = "/game-emulator-j2me-js/";

/** 开发服务器端口（与其它模拟器错开，默认 1648）。 */
const DEV_PORT = 1648;

const SW_TEMPLATE = fileURLToPath(new URL("./sw/service-worker.js", import.meta.url));

async function collectFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const absolute = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(absolute)));
    } else if (entry.isFile()) {
      files.push(absolute);
    }
  }
  return files;
}

/**
 * 构建完成后生成 `dist/sw.js`。
 *
 * 预缓存清单来自实际产物，而不是手写列表：所有非 sourcemap 文件都进清单，
 * `sw.js` 自身除外。版本号由构建时间戳和清单内容哈希组成，缓存名带时间戳，
 * 这样 activate 时按名字排序就能稳定保留当前和上一版缓存。
 */
function serviceWorkerPlugin(): Plugin {
  let outDir = "";
  return {
    name: "j2me-service-worker",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      const files = await collectFiles(outDir);
      const entries = files
        .map((absolute) => ({
          absolute,
          path: relative(outDir, absolute).split(sep).join("/"),
        }))
        .filter(({ path }) => !path.endsWith(".map") && path !== "sw.js")
        .sort((left, right) => left.path.localeCompare(right.path));

      const hash = createHash("sha256");
      const urls: string[] = [];
      for (const entry of entries) {
        hash.update(entry.path);
        hash.update("\0");
        hash.update(await readFile(entry.absolute));
        urls.push(encodeURI(entry.path));
      }

      const buildId = `${Date.now()}-${hash.digest("hex").slice(0, 12)}`;
      const template = await readFile(SW_TEMPLATE, "utf8");
      const source = template
        .replaceAll("__BUILD_ID__", buildId)
        .replaceAll("__PRECACHE_URLS__", JSON.stringify(urls));
      await writeFile(join(outDir, "sw.js"), source);
    },
  };
}

export default defineConfig(({ mode }) => ({
  base: mode === "pages" ? PAGES_BASE : "/",
  plugins: [vue(), serviceWorkerPlugin()],
  server: {
    port: DEV_PORT,
  },
  preview: {
    port: DEV_PORT,
  },
  build: {
    outDir: "dist",
    /**
     * 发布构建保留外部 sourcemap：Chrome Performance 里能直接定位到
     * 各 packages 的 src 与 apps/web/src 的原始函数/行号，避免只能在压缩产物
     *（如 core-jvm-xxxx.js:6:714）上猜测热点。`.map` 与产物一起部署。
     */
    sourcemap: true,
    rollupOptions: {
      output: {
        /**
         * 把体积最大且变化频率不同的依赖拆成可缓存块：
         * zrender 只被 OS 渲染器使用，Vue 是宿主框架，模拟器核心按
         * @gausszhou 的包拆开（否则 j2me/midp/cldc/jvm 合并后会超过 500 kB）。
         * OS 宿主本身由 App.vue 按需 import，直接运行模式不会加载 zrender。
         */
        manualChunks(id) {
          if (/[\\/]node_modules[\\/](?:\.pnpm[\\/]zrender@|zrender[\\/])/.test(id)) {
            return "vendor-zrender";
          }
          if (
            /[\\/]node_modules[\\/](?:\.pnpm[\\/](?:vue@|@vue\+)|vue[\\/]|@vue[\\/])/.test(id)
          ) {
            return "vendor-vue";
          }
          const core = /[\\/]packages[\\/](j2me|midp|cldc|jvm|pal)[\\/]/.exec(id);
          if (core) {
            return `core-${core[1]}`;
          }
          if (/[\\/]packages[\\/]symbian[\\/]/.test(id)) return "symbian";
          if (/[\\/]packages[\\/]symbian-ui[\\/]/.test(id)) return "symbian-ui";
          return undefined;
        },
      },
    },
  },
}));
