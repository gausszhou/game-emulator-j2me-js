import { ref } from "vue";
import { publicUrl } from "./publicUrl.ts";

/** Service Worker 预缓存使用的前缀，`?sw=0` 只清理这一组缓存。 */
export const SERVICE_WORKER_CACHE_PREFIX = "j2me-shell-";

const SW_DISABLED_RELOAD_KEY = "j2me:sw-disabled-reload";

/** 页面级状态：有等待中的新版 Service Worker 时变为 true。 */
export const serviceWorkerUpdateReady = ref(false);

let initialized = false;
let activeRegistration: ServiceWorkerRegistration | null = null;
let waitingWorker: ServiceWorker | null = null;
let dismissedWorker: ServiceWorker | null = null;
let applyingUpdate = false;

/** `?sw=0` 是应急开关：注销 Service Worker 并清理离线外壳缓存。 */
export function isServiceWorkerDisabled(search: string): boolean {
  return new URLSearchParams(search).get("sw") === "0";
}

export function canUseServiceWorker(): boolean {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator;
}

/**
 * 只有“已有 controller 且新版在 waiting”才提示更新。
 * 首次安装时 controller 为空，不能弹“刷新后生效”，否则会误导用户。
 */
export function shouldShowUpdatePrompt(
  hasController: boolean,
  waiting: ServiceWorker | null,
): boolean {
  return hasController && waiting !== null;
}

export async function unregisterServiceWorker(): Promise<void> {
  if (canUseServiceWorker()) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(
      registrations.map((registration) => registration.unregister()),
    );
  }
  if (typeof caches !== "undefined") {
    const names = await caches.keys();
    await Promise.all(
      names
        .filter((name) => name.startsWith(SERVICE_WORKER_CACHE_PREFIX))
        .map((name) => caches.delete(name)),
    );
  }
  serviceWorkerUpdateReady.value = false;
  activeRegistration = null;
  waitingWorker = null;
  dismissedWorker = null;
}

export function dismissServiceWorkerUpdate(): void {
  dismissedWorker = waitingWorker;
  serviceWorkerUpdateReady.value = false;
}

function markWaiting(worker: ServiceWorker): void {
  if (!shouldShowUpdatePrompt(Boolean(navigator.serviceWorker.controller), worker)) return;
  waitingWorker = worker;
  if (worker !== dismissedWorker) serviceWorkerUpdateReady.value = true;
}

/** 用户确认后让 waiting 的 Service Worker 接管，并刷新当前页面。 */
export function applyServiceWorkerUpdate(): void {
  if (applyingUpdate) return;
  const waiting = activeRegistration?.waiting ?? waitingWorker;
  if (!waiting) {
    window.location.reload();
    return;
  }

  applyingUpdate = true;
  let reloaded = false;
  const reload = (): void => {
    if (reloaded) return;
    reloaded = true;
    window.location.reload();
  };

  navigator.serviceWorker.addEventListener("controllerchange", reload, { once: true });
  waiting.postMessage({ type: "SKIP_WAITING" });
  // controllerchange 在极少数情况下不会到达（例如页面正在被替换），兜底刷新。
  window.setTimeout(reload, 1500);
}

async function register(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker.register(publicUrl("sw.js"), {
      scope: import.meta.env.BASE_URL,
      updateViaCache: "none",
    });
    activeRegistration = registration;
    try {
      sessionStorage.removeItem(SW_DISABLED_RELOAD_KEY);
    } catch {
      /* 无痕模式等场景可能禁用 sessionStorage */
    }

    if (registration.waiting) markWaiting(registration.waiting);
    registration.addEventListener("updatefound", () => {
      const installing = registration.installing;
      if (!installing) return;
      installing.addEventListener("statechange", () => {
        if (installing.state === "installed") markWaiting(installing);
      });
    });

    // 浏览器会在导航时检查更新；页面从后台回到前台时再主动检查一次，
    // 让长时间开着的页面也能看到新版本提示。
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        void registration.update().catch(() => {
          /* 离线或网络失败时保持当前版本 */
        });
      }
    });
  } catch (error) {
    // Service Worker 不可用（旧浏览器、无痕模式、存储被禁用等）不应影响在线使用。
    console.warn("Service Worker 注册失败；离线缓存不可用：", error);
  }
}

function scheduleIdle(task: () => void): void {
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(() => task(), { timeout: 3000 });
  } else {
    window.setTimeout(task, 1200);
  }
}

function scheduleRegistration(): void {
  const run = (): void => {
    scheduleIdle(() => {
      void register();
    });
  };
  if (document.readyState === "complete") {
    run();
  } else {
    window.addEventListener("load", run, { once: true });
  }
}

async function disableFromQuery(): Promise<void> {
  try {
    const hadController = canUseServiceWorker() && Boolean(navigator.serviceWorker.controller);
    await unregisterServiceWorker();
    if (!hadController) return;

    // 注销不会立刻解除当前页面的旧 controller；只在本次会话刷新一次。
    // sessionStorage 不可用时宁可不刷新，避免在旧 controller 下循环。
    let shouldReload = false;
    try {
      if (!sessionStorage.getItem(SW_DISABLED_RELOAD_KEY)) {
        sessionStorage.setItem(SW_DISABLED_RELOAD_KEY, "1");
        shouldReload = true;
      }
    } catch {
      shouldReload = false;
    }
    if (shouldReload) window.location.reload();
  } catch (error) {
    console.warn("清理 Service Worker 失败：", error);
  }
}

/** 应用启动后调用一次：`?sw=0` 清理，生产构建首屏空闲后注册。 */
export function initServiceWorker(): void {
  if (initialized) return;
  initialized = true;

  if (isServiceWorkerDisabled(window.location.search)) {
    void disableFromQuery();
    return;
  }
  if (!import.meta.env.PROD || !canUseServiceWorker()) return;
  scheduleRegistration();
}
