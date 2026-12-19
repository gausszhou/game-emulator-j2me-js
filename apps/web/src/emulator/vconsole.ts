import type VConsole from "vconsole";

let desired = false;
let instance: VConsole | null = null;
let loading: Promise<void> | null = null;

/**
 * 按设置开关挂载或隐藏 vConsole。
 * 动态 import 保证未开启时不加载 vConsole 脚本；加载期间再次切换也不会残留实例。
 * 关闭时只隐藏面板与悬浮按钮，不销毁实例：vConsole 销毁时可能还有待执行的日志刷新
 * （requestAnimationFrame），直接 destroy 会在控制台抛出异常。
 */
export function syncVConsole(visible: boolean): void {
  desired = visible;
  if (!visible) {
    instance?.hide();
    instance?.hideSwitch();
    return;
  }
  if (instance) {
    instance.showSwitch();
    return;
  }
  if (loading) return;
  loading = import("vconsole")
    .then(({ default: VConsoleCtor }) => {
      if (!desired) return;
      instance = new VConsoleCtor({ theme: "light" });
    })
    .catch((error: unknown) => {
      console.error("加载 vConsole 失败", error);
    })
    .finally(() => {
      loading = null;
    });
}
