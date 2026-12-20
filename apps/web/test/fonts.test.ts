import { describe, expect, it } from "vitest";
import font10Url from "../public/fonts/gamehanfont-10px.woff2?url";
import font12Url from "../public/fonts/gamehanfont-12px.woff2?url";
import font14Url from "../public/fonts/gamehanfont-14px.woff2?url";
import font16Url from "../public/fonts/gamehanfont-16px.woff2?url";
import license from "../public/fonts/gamehanfont-OFL.txt?raw";
import fusionLicense from "../public/fonts/gamehanfont-upstream-fusion-pixel.txt?raw";
import notoLicense from "../public/fonts/gamehanfont-upstream-noto-cjk.txt?raw";
import painter from "../src/emulator/textPainter.ts?raw";
import app from "../src/App.vue?raw";

/**
 * 字体是「还原度」的一部分，不是可选装饰：没有它，点阵模式的中文会糊成色块，
 * 和 KEmulator 一比立刻看得出差距。
 *
 * 这里守住：10/12/14/16px 四套字体文件都能被打包器解析、绘制器为每个字号注入
 * `@font-face`、路径经过 `publicUrl`、字体排在回落字体之前、许可证随包分发。
 */
describe("GameHanFont 点阵字体（WEB-FONT-001）", () => {
  it("10/12/14/16px 字体文件存在并能被解析成资源 URL", () => {
    expect(font10Url).toContain("gamehanfont-10px");
    expect(font12Url).toContain("gamehanfont-12px");
    expect(font14Url).toContain("gamehanfont-14px");
    expect(font16Url).toContain("gamehanfont-16px");
  });

  it("OFL 许可证与上游版权声明随包分发", () => {
    expect(license).toContain("SIL OPEN FONT LICENSE");
    expect(license).toContain("Version 1.1");
    expect(fusionLicense).toContain("SIL Open Font License");
    expect(notoLicense).toContain("SIL Open Font License");
  });

  it("绘制器为四档字号注入 @font-face，并指向随包分发的文件", () => {
    expect(painter).toContain("@font-face");
    // 路径必须经 publicUrl() 拼上 BASE_URL，否则 Pages 子路径部署会 404。
    expect(painter).toContain('publicUrl("fonts/gamehanfont-10px.woff2")');
    expect(painter).toContain('publicUrl("fonts/gamehanfont-12px.woff2")');
    expect(painter).toContain('publicUrl("fonts/gamehanfont-14px.woff2")');
    expect(painter).toContain('publicUrl("fonts/gamehanfont-16px.woff2")');
    expect(painter).toContain('"GameHanFont 10px"');
    expect(painter).toContain('"GameHanFont 12px"');
    expect(painter).toContain('"GameHanFont 14px"');
    expect(painter).toContain('"GameHanFont 16px"');
    // 声明与「加载完清缓存」必须在同一处，避免改一个忘一个
    expect(painter).toContain("ensurePixelFont()");
    expect(painter).toContain("cache.clear()");
  });

  it("点阵字体排在回落字体之前", () => {
    // 点阵模式的字体栈里当前字号的 family 必须出现在系统字体之前
    const stack = /\$\{size\}px \$\{family\},\s*"Noto Sans CJK SC"/.test(painter);
    expect(stack).toBe(true);
  });

  it("应用字号统一为 12/14/16px 三档，浏览器与点阵共用", () => {
    expect(painter).toContain("const APP_FONT_STEP = 2;");
    expect(painter).toContain("function applicationFontSize");
    expect(painter).toContain('fontSize: FontSize = DEFAULT_FONT_SIZE');
    expect(painter).not.toContain("BROWSER_SMALL_SIZE");
    expect(painter).not.toContain("PIXEL_MEDIUM_SIZE");
    expect(painter).toContain("const SMALL_SIZE = 10;");
    expect(painter).toContain("const CJK_SIZE = 12;");
    expect(painter).toContain("const LARGE_SIZE = 16;");
  });

  it("默认点阵字体渲染，浏览器字体作为可选模式", () => {
    expect(painter).toContain('mode: FontRenderMode = "pixel"');
    expect(painter).toContain('mode === "pixel"');
    expect(painter).toContain("BROWSER_SANS_STACK");
    expect(painter).toContain("BROWSER_MONO_STACK");
  });

  it("OS 外壳首帧渲染前等待点阵字体就绪，避免先画浏览器字体再跳变", () => {
    expect(painter).toContain("export async function waitForPixelFonts");
    const wait = app.indexOf("await fontReady");
    const construct = app.indexOf("new OsHost(");
    expect(wait).toBeGreaterThan(-1);
    expect(construct).toBeGreaterThan(wait);
    expect(app).toContain("waitForPixelFonts(fontRenderMode.value)");
  });
});
