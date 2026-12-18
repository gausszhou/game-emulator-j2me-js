/** 下载进度快照：`total` 缺失表示服务端没有给出 Content-Length。 */
export interface DownloadProgress {
  readonly loaded: number;
  readonly total?: number;
}

/**
 * 从 fetch Response 读出全部字节，并尽量在流式读取时回报进度。
 *
 * 有些环境（测试/旧浏览器）没有 `response.body.getReader`，此时退化成
 * `arrayBuffer()` 并在完成后回报一次；有流时每块都回报，方便界面刷新进度条。
 */
export async function readResponseBytes(
  response: Response,
  onProgress?: (progress: DownloadProgress) => void,
): Promise<Uint8Array> {
  const rawLength = response.headers?.get?.("content-length");
  const parsed = rawLength ? Number(rawLength) : Number.NaN;
  const total = Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;

  const body = response.body;
  if (!body || typeof body.getReader !== "function") {
    const bytes = new Uint8Array(await response.arrayBuffer());
    onProgress?.({ loaded: bytes.length, total: total ?? bytes.length });
    return bytes;
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  onProgress?.({ loaded: 0, total });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.length === 0) continue;
      chunks.push(value);
      loaded += value.length;
      onProgress?.({ loaded, total });
    }
  } finally {
    reader.releaseLock?.();
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  onProgress?.({ loaded, total: total ?? loaded });
  return bytes;
}

/** 生成安全的 JAR 下载文件名：清理路径非法字符并确保 `.jar` 后缀。 */
export function jarFilename(name: string): string {
  const base =
    name
      .trim()
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
      .replace(/[. ]+$/g, "") || "app";
  return base.toLowerCase().endsWith(".jar") ? base : `${base}.jar`;
}

/** 用 Blob URL + `<a download>` 把 JAR 字节导出到本地文件。 */
export function downloadJarFile(name: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(
    new Blob([bytes.slice().buffer], { type: "application/java-archive" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = jarFilename(name);
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/** 把字节数格式化成便于展示的 KB/MB 文案。 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}
