import { describe, expect, it } from "vitest";
import { isSampleInstalled } from "../src/samples.ts";

function installed(id: string, name: string): { id: string; name: string } {
  return { id, name };
}

describe("应用商店已安装判定", () => {
  it("按 uid 判定：安装一个套件不会连带把同系列其他条目显示为已安装", () => {
    const games = [installed("1c17e4eca9969db4", "彩虹城堡")];
    expect(
      isSampleInstalled(
        { name: "彩虹城堡1-七彩宝石篇", url: "1", uid: "1c17e4eca9969db4" },
        games,
      ),
    ).toBe(true);
    expect(
      isSampleInstalled(
        { name: "彩虹城堡2-魔界双星篇", url: "2", uid: "779c6ed6fc7f5cc0" },
        games,
      ),
    ).toBe(false);
    expect(
      isSampleInstalled(
        { name: "彩虹城堡3-命运的征程", url: "3", uid: "2fb2551c588f9f60" },
        games,
      ),
    ).toBe(false);
  });

  it("没有 uid 的旧条目只按完整同名匹配，不做前缀匹配", () => {
    const games = [installed("uid", "彩虹城堡")];
    expect(isSampleInstalled({ name: "彩虹城堡2-魔界双星篇", url: "2" }, games)).toBe(false);
    expect(isSampleInstalled({ name: "彩虹城堡", url: "x" }, games)).toBe(true);
    expect(isSampleInstalled({ name: "彩虹城堡.jar", url: "x" }, games)).toBe(true);
  });

  it("已经安装的套件按 uid 对应，与显示名无关", () => {
    const games = [installed("abcdef0123456789", "完全不同的显示名")];
    expect(
      isSampleInstalled({ name: "示例.jar", url: "x", uid: "abcdef0123456789" }, games),
    ).toBe(true);
  });
});
