/**
 * 浏览器网络适配器的 URL 与目标策略辅助。
 *
 * 只做 http/https 解析、origin 归一和「明显回环/私网」字面量检查。DNS 解析后
 * 落到私网的域名无法在浏览器里判断，由部署侧代理的白名单/DNS 复查负责。
 */

export interface ParsedHttpTarget {
  readonly raw: string;
  readonly url: URL;
  readonly origin: string;
  /** 用于诊断日志的主机（含非默认端口），不含路径与查询串。 */
  readonly host: string;
}

export function parseHttpTarget(value: string): ParsedHttpTarget | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  return { raw: value, url, origin: url.origin, host: url.host };
}

/** 把 URL 归一成 origin；非 http/https 返回 undefined。 */
export function normalizeOrigin(value: string): string | undefined {
  return parseHttpTarget(value)?.origin;
}

/** 把目标 URL 编码进代理的 `url` 查询参数，保留代理地址自带的其它参数。 */
export function proxyRequestUrl(proxyUrl: string, targetUrl: string): string {
  const proxy = new URL(proxyUrl);
  proxy.searchParams.set("url", targetUrl);
  return proxy.toString();
}

/** 明显属于回环/私网/链路本地的 IPv4 字面量。 */
function isBlockedIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  if (octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return false;
  const [a, b] = octets as [number, number, number, number];
  if (a === 0 || a === 127 || a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

/**
 * 判断 URL 主机名是否落在默认禁止的回环/私网范围。
 *
 * 覆盖 localhost、127/8、10/8、172.16/12、192.168/16、169.254/16、0/8、
 * ::1、::、fc00::/7、fe80::/10 及 IPv4-mapped IPv6；域名解析后的私网地址
 * 需要部署侧代理复查，这里不做 DNS 查询。
 */
export function isBlockedNetworkHost(hostname: string): boolean {
  let host = hostname.toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (host === "") return false;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "::" || host === "::1") return true;
  const firstHextet = host.split(":")[0] ?? "";
  if (/^f[cd][0-9a-f]{0,2}$/.test(firstHextet)) return true;
  if (/^fe[89ab][0-9a-f]?$/.test(firstHextet)) return true;
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (mapped) {
    const high = Number.parseInt(mapped[1]!, 16);
    const low = Number.parseInt(mapped[2]!, 16);
    return isBlockedIpv4(`${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`);
  }
  return isBlockedIpv4(host);
}
