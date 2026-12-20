import { describe, expect, it } from "vitest";
import app from "../src/App.vue?raw";
import painter from "../src/emulator/textPainter.ts?raw";
import helper from "../src/publicUrl.ts?raw";

/**
 * GitHub Pages 部署在 `/game-emulator-j2me-js/` 子路径下。
 * `public/` 下的资源不能写死根路径 `/samples.json` 或 `/fonts/...`，
 * 否则请求会落到站点根目录并 404。
 */
describe("public/ 资源路径（WEB-ASSET-001）", () => {
  it("publicUrl 使用 Vite 注入的 BASE_URL", () => {
    expect(helper).toContain("import.meta.env.BASE_URL");
    expect(helper).toContain('path.replace(/^\\/+/, "")');
  });

  it("应用商店清单走 publicUrl", () => {
    expect(app).toContain('publicUrl("samples.json")');
    expect(app).not.toContain('fetch("/samples.json")');
  });

  it("点阵字体走 publicUrl", () => {
    expect(painter).toContain('publicUrl("fonts/gamehanfont-12px.woff2")');
    expect(painter).not.toContain('"/fonts/gamehanfont-12px.woff2"');
  });
});
