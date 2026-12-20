/*
 * 应用外壳的 Service Worker。
 *
 * 这个文件是模板：Vite 构建插件会把下面的版本号和预缓存清单占位符替换成
 * 真实值，再写到 `dist/sw.js`。不要在运行时直接引用它。
 *
 * 只负责缓存应用外壳和预缓存资源，不拦截跨域请求、非 GET 请求、sourcemap
 * 或其它未列入清单的同源请求；游戏数据仍然保存在 IndexedDB / localStorage。
 */

const BUILD_ID = "__BUILD_ID__";
const PRECACHE_URLS = __PRECACHE_URLS__;

const CACHE_PREFIX = "j2me-shell-";
const CACHE_NAME = `${CACHE_PREFIX}${BUILD_ID}`;
const SCOPE_URL = new URL(self.registration.scope);
const INDEX_URL = new URL("index.html", SCOPE_URL).href;
const SCOPE_PATH = SCOPE_URL.pathname;
const BARE_SCOPE_PATH =
  SCOPE_PATH.length > 1 ? SCOPE_PATH.replace(/\/+$/, "") : SCOPE_PATH;
const INDEX_PATH = new URL(INDEX_URL).pathname;
const PRECACHE_ABSOLUTE_URLS = PRECACHE_URLS.map((url) => new URL(url, SCOPE_URL).href);
const PRECACHE_PATHS = new Set(PRECACHE_ABSOLUTE_URLS.map((url) => new URL(url).pathname));

/** 安装：把构建清单一次性放进本版本缓存；缺任何一个资源都放弃本次安装。 */
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        await cache.addAll(PRECACHE_ABSOLUTE_URLS);
      } catch (error) {
        await caches.delete(CACHE_NAME);
        throw error;
      }
    })(),
  );
});

/** 激活：保留当前版本和上一版本缓存，删除更早的版本。 */
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = (await caches.keys()).filter((name) => name.startsWith(CACHE_PREFIX));
      names.sort().reverse();
      const keep = new Set([CACHE_NAME]);
      for (const name of names) {
        if (name === CACHE_NAME) continue;
        if (keep.size >= 2) break;
        keep.add(name);
      }
      await Promise.all(
        names.filter((name) => !keep.has(name)).map((name) => caches.delete(name)),
      );
    })(),
  );
});

/** 更新由页面在用户确认后触发；这里不自动抢占控制权。 */
self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

function isShellNavigation(url) {
  return (
    url.pathname === SCOPE_PATH ||
    url.pathname === BARE_SCOPE_PATH ||
    url.pathname === INDEX_PATH
  );
}

async function serveIndex(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(INDEX_URL);
  if (cached) return cached;
  return fetch(request);
}

async function servePrecached(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;
  return fetch(request);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== SCOPE_URL.origin) return;

  if (request.mode === "navigate" && isShellNavigation(url)) {
    event.respondWith(serveIndex(request));
    return;
  }

  // 只接管预缓存清单里的资源；sourcemap、未知路径和其它请求直接走网络。
  if (PRECACHE_PATHS.has(url.pathname)) {
    event.respondWith(servePrecached(request));
  }
});
