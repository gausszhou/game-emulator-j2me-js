/**
 * 复制文本到剪贴板。
 *
 * 优先使用异步 Clipboard API；非安全上下文（如局域网 HTTP）或权限被拒时
 * 退回隐藏 textarea + `execCommand("copy")`，兼顾移动端老浏览器。
 */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 继续尝试传统命令复制
    }
  }
  if (typeof document === "undefined") return false;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.left = "-9999px";
  area.style.top = "0";
  area.style.opacity = "0";
  document.body?.appendChild(area);
  area.focus();
  area.select();
  if (typeof area.setSelectionRange === "function") {
    area.setSelectionRange(0, text.length);
  }
  let copied = false;
  try {
    copied = typeof document.execCommand === "function" && document.execCommand("copy");
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}
