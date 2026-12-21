import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

/** 浏览器内画布探针：统计非黑像素数与不同颜色数。 */
export const BRIGHTNESS_PROBE = `(() => {
  const canvas = document.querySelector("canvas");
  const frame = window.__j2meFrame?.snapshot?.();
  const data = frame?.pixels ?? canvas?.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
  if (!data) return { bright: 0, total: 0, colors: 0 };
  let bright = 0;
  const colors = new Set();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 24 || data[i + 1] > 24 || data[i + 2] > 24) bright += 1;
    colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
  }
  return { bright, total: data.length / 4, colors: colors.size };
})()`;

/** Node 侧像素缓冲颜色统计。 */
export function colorStats(pixels) {
  const colors = new Set();
  let bright = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    const r = pixels[index];
    const g = pixels[index + 1];
    const b = pixels[index + 2];
    if (r > 24 || g > 24 || b > 24) bright += 1;
    colors.add(((r << 16) | (g << 8) | b) >>> 0);
  }
  return { bright, colors: colors.size, total: pixels.length / 4 };
}

/** 截取页面 canvas 区域并保存为 PNG。 */
export async function captureCanvasPng(client, outDir, name, { scale = 2, useDataUrl = false } = {}) {
  if (useDataUrl) {
    const dataUrl = await client.evaluate(`(() => {
      const el = document.querySelector("canvas");
      return el ? el.toDataURL("image/png") : null;
    })()`);
    if (!dataUrl) throw new Error("找不到 canvas，无法截图");
    await writeFile(resolve(outDir, `${name}.png`), Buffer.from(dataUrl.split(",")[1] ?? "", "base64"));
    return `${name}.png`;
  }
  const rect = await client.evaluate(`(() => {
    const el = document.querySelector("canvas");
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  })()`);
  if (!rect || rect.width < 1 || rect.height < 1) throw new Error("找不到 canvas，无法截图");
  const shot = await client.send("Page.captureScreenshot", {
    format: "png",
    clip: { ...rect, scale },
  });
  await writeFile(resolve(outDir, `${name}.png`), Buffer.from(shot.data, "base64"));
  return `${name}.png`;
}

/** 通过隐藏 file input 装载本地 JAR。 */
export async function loadJarViaFileInput(client, jarPath) {
  const { root } = await client.send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await client.send("DOM.querySelector", {
    nodeId: root.nodeId,
    selector: 'input[type="file"]',
  });
  if (!nodeId) throw new Error("页面上没有 file input");
  await client.send("DOM.setFileInputFiles", { files: [resolve(jarPath)], nodeId });
}
