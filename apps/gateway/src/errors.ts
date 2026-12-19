/** 网关错误分类（与浏览器适配器的 NetworkError.kind 对齐）。 */
export type GatewayErrorCode =
  | "denied"
  | "timeout"
  | "network"
  | "tls"
  | "too-large"
  | "unsupported";

export class GatewayError extends Error {
  readonly code: GatewayErrorCode;

  constructor(code: GatewayErrorCode, message: string) {
    super(message);
    this.name = "GatewayError";
    this.code = code;
  }
}
