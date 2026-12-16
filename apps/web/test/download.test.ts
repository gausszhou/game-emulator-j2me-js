import { describe, expect, it } from "vitest";
import { formatBytes, readResponseBytes } from "../src/os/download.ts";

describe("商店下载进度", () => {
  it("流式读取时逐块回报 loaded/total，并拼出完整字节", async () => {
    const chunks = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5]), new Uint8Array([6])];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    });
    const response = new Response(stream, { headers: { "content-length": "6" } });
    const updates: Array<{ loaded: number; total?: number }> = [];
    const bytes = await readResponseBytes(response, (progress) => updates.push(progress));
    expect(Array.from(bytes)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(updates[0]).toEqual({ loaded: 0, total: 6 });
    expect(updates.some((item) => item.loaded > 0 && item.loaded < 6 && item.total === 6)).toBe(true);
    expect(updates.at(-1)).toEqual({ loaded: 6, total: 6 });
  });

  it("没有流式 body 时回退到 arrayBuffer 并回报完成进度", async () => {
    const fake = {
      headers: { get: () => null },
      body: null,
      arrayBuffer: async () => Uint8Array.from([9, 8, 7]).buffer,
    } as unknown as Response;
    const updates: Array<{ loaded: number; total?: number }> = [];
    const bytes = await readResponseBytes(fake, (progress) => updates.push(progress));
    expect(Array.from(bytes)).toEqual([9, 8, 7]);
    expect(updates).toEqual([{ loaded: 3, total: 3 }]);
  });

  it("字节数格式化成可读文案", () => {
    expect(formatBytes(512)).toBe("512B");
    expect(formatBytes(2048)).toBe("2KB");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.0MB");
  });
});
