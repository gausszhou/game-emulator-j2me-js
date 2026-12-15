/**
 * 解析 `public/` 下的静态资源地址。
 *
 * 本地开发与普通构建的 `BASE_URL` 是 `/`，GitHub Pages 构建（`build:pages`）
 * 是 `/game-emulator-j2me-js/`。这里不能写死 `/xxx`，否则子路径部署时资源
 * 会跑到站点域名根目录下，得到 404。
 */
export function publicUrl(path: string): string {
  return `${import.meta.env.BASE_URL}${path.replace(/^\/+/, "")}`;
}
