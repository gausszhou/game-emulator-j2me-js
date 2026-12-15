import { describe, expect, it } from "vitest";
import fontUrl from "../public/fonts/ark-pixel-12px.woff2?url";
import license from "../public/fonts/ark-pixel-12px-OFL.txt?raw";
import painter from "../src/emulator/textPainter.ts?raw";

/**
 * 字体是「还原度」的一部分，不是可选装饰：没有它，12px 中文会糊成色块，
 * 和 KEmulator 一比立刻看得出差距。
 *
 * 这里守住四条：字体文件能被打包器解析、绘制器注入了 `@font-face`、
 * 字体排在回落字体之前、许可证随分发包一起走（OFL-1.1 的要求）。
 */
describe("12px 点阵字体（WEB-FONT-001）", () => {
  it("字体文件存在并能被解析成资源 URL", () => {
    expect(fontUrl).toBeTruthy();
    expect(fontUrl).toContain("ark-pixel-12px");
  });

  it("OFL 许可证随包分发", () => {
    expect(license).toContain("SIL OPEN FONT LICENSE");
    expect(license).toContain("Version 1.1");
  });

  it("绘制器注入 @font-face，并指向随包分发的文件", () => {
    expect(painter).toContain("@font-face");
    // 路径必须经 publicUrl() 拼上 BASE_URL，否则 Pages 子路径部署会 404。
    expect(painter).toContain('publicUrl("fonts/ark-pixel-12px.woff2")');
    // 声明与「加载完清缓存」必须在同一处，避免改一个忘一个
    expect(painter).toContain("ensurePixelFont()");
    expect(painter).toContain("cache.clear()");
  });

  it("点阵字体排在回落字体之前", () => {
    expect(painter).toContain(`const PIXEL_FAMILY = '"Ark Pixel 12px"'`);
    // 字体栈里 PIXEL_FAMILY 必须出现在系统字体之前
    const stack = /\$\{PIXEL_FAMILY\},\s*"Noto Sans CJK SC"/.test(painter);
    expect(stack).toBe(true);
  });
});
