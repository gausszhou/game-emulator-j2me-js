import { defineConfig } from "vite";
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

export default defineConfig(({ mode }) => ({
  base: mode === "pages" ? PAGES_BASE : "/",
  plugins: [vue()],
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
