import { describe, expect, it } from "vitest";
import { DisplayHost, Runtime, createRuntime, installLcdui } from "../src/index.ts";

describe("MIDP 装配契约", () => {
  it("安装 MIDP 前必须先安装 CLDC", () => {
    const bare = new Runtime([]);
    expect(() => installLcdui(bare, new DisplayHost(16, 16))).toThrow(/CLDC/);

    const runtime = createRuntime();
    expect(() => installLcdui(runtime, new DisplayHost(16, 16))).not.toThrow();
  });
});
