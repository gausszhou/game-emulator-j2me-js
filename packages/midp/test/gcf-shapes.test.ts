import { describe, expect, it } from "vitest";
import { Interpreter, createRuntime, installIo } from "../src/index.ts";

const IO = "javax/microedition/io";
const PKI = "javax/microedition/pki";

function hasMethod(runtime: ReturnType<typeof createRuntime>, className: string, name: string, descriptor: string): boolean {
  return runtime.getClass(className)?.methods.some(
    (method) => method.name === name && method.descriptor === descriptor,
  ) === true;
}

function caught(runtime: ReturnType<typeof createRuntime>, run: () => unknown): string {
  try {
    run();
    return "none";
  } catch (error) {
    const handle = (error as { handle?: number }).handle ?? 0;
    return handle ? runtime.classNameOf(handle) : String(error);
  }
}

describe("GCF 接口形状（MIDP 2.0）", () => {
  it("HttpConnection / HttpsConnection 的方法与常量完整", () => {
    const runtime = createRuntime();
    installIo(runtime);
    const http = `${IO}/HttpConnection`;
    const https = `${IO}/HttpsConnection`;

    for (const [name, descriptor] of [
      ["openInputStream", "()Ljava/io/InputStream;"],
      ["openOutputStream", "()Ljava/io/OutputStream;"],
      ["getHeaderFieldDate", "(Ljava/lang/String;J)J"],
      ["getHeaderFieldInt", "(Ljava/lang/String;I)I"],
      ["getHeaderField", "(Ljava/lang/String;)Ljava/lang/String;"],
      ["getHeaderFieldKey", "(I)Ljava/lang/String;"],
      ["setRequestProperty", "(Ljava/lang/String;Ljava/lang/String;)V"],
    ] as const) {
      expect(hasMethod(runtime, http, name, descriptor)).toBe(true);
    }
    expect(hasMethod(runtime, https, "getPort", "()I")).toBe(true);
    expect(hasMethod(runtime, https, "getSecurityInfo", "()Ljavax/microedition/io/SecurityInfo;")).toBe(true);

    expect(runtime.getStatic(runtime.staticKey(http, "HTTP_OK", "I"))).toBe(200);
    expect(runtime.getStatic(runtime.staticKey(http, "HTTP_NOT_FOUND", "I"))).toBe(404);
    expect(runtime.getStatic(runtime.staticKey(http, "HTTP_VERSION", "I"))).toBe(505);
    expect(runtime.stringAt(runtime.getStatic(runtime.staticKey(http, "GET", "Ljava/lang/String;")))).toBe("GET");
    expect(runtime.stringAt(runtime.getStatic(runtime.staticKey(http, "POST", "Ljava/lang/String;")))).toBe("POST");
    expect(runtime.stringAt(runtime.getStatic(runtime.staticKey(http, "HEAD", "Ljava/lang/String;")))).toBe("HEAD");

    expect(runtime.isAssignable(https, http)).toBe(true);
    expect(runtime.isAssignable(http, `${IO}/ContentConnection`)).toBe(true);
    expect(runtime.isAssignable(http, `${IO}/OutputConnection`)).toBe(true);
    expect(runtime.isAssignable(`${IO}/StreamConnection`, `${IO}/OutputConnection`)).toBe(true);
  });

  it("安全连接、套接字、通知器、UDP 与串口接口形状齐全", () => {
    const runtime = createRuntime();
    installIo(runtime);

    expect(hasMethod(runtime, `${IO}/SecurityInfo`, "getServerCertificate", "()Ljavax/microedition/pki/Certificate;")).toBe(true);
    expect(runtime.isAssignable(`${IO}/SecureConnection`, `${IO}/SocketConnection`)).toBe(true);
    expect(hasMethod(runtime, `${IO}/SocketConnection`, "setSocketOption", "(BI)V")).toBe(true);
    expect(hasMethod(runtime, `${IO}/SocketConnection`, "getSocketOption", "(B)I")).toBe(true);
    expect(runtime.getStatic(runtime.staticKey(`${IO}/SocketConnection`, "KEEPALIVE", "B"))).toBe(2);
    expect(runtime.isAssignable(`${IO}/ServerSocketConnection`, `${IO}/StreamConnectionNotifier`)).toBe(true);
    expect(hasMethod(runtime, `${IO}/StreamConnectionNotifier`, "acceptAndOpen", "()Ljavax/microedition/io/StreamConnection;")).toBe(true);
    expect(runtime.isAssignable(`${IO}/UDPDatagramConnection`, `${IO}/DatagramConnection`)).toBe(true);
    expect(hasMethod(runtime, `${IO}/DatagramConnection`, "newDatagram", "([BILjava/lang/String;)Ljavax/microedition/io/Datagram;")).toBe(true);
    expect(hasMethod(runtime, `${IO}/DatagramConnection`, "getMaximumLength", "()I")).toBe(true);
    expect(hasMethod(runtime, `${IO}/Datagram`, "reset", "()V")).toBe(true);
    expect(hasMethod(runtime, `${IO}/Datagram`, "setAddress", "(Ljavax/microedition/io/Datagram;)V")).toBe(true);
    expect(runtime.isAssignable(`${IO}/Datagram`, "java/io/DataInput")).toBe(true);
    expect(runtime.isAssignable(`${IO}/Datagram`, "java/io/DataOutput")).toBe(true);
    expect(hasMethod(runtime, `${IO}/CommConnection`, "setBaudRate", "(I)I")).toBe(true);
  });

  it("pki 的 Certificate 与 CertificateException 可被引用", () => {
    const runtime = createRuntime();
    installIo(runtime);
    const certificate = `${PKI}/Certificate`;
    const exception = `${PKI}/CertificateException`;

    expect(hasMethod(runtime, certificate, "getNotAfter", "()J")).toBe(true);
    expect(hasMethod(runtime, certificate, "getSerialNumber", "()Ljava/lang/String;")).toBe(true);
    expect(runtime.isAssignable(exception, "java/io/IOException")).toBe(true);
    expect(runtime.getStatic(runtime.staticKey(exception, "EXPIRED", "B"))).toBe(3);
    expect(runtime.getStatic(runtime.staticKey(exception, "VERIFICATION_FAILED", "B"))).toBe(14);

    const handle = runtime.allocateObject(exception);
    runtime.invokeNative(exception, "<init>", "(Ljavax/microedition/pki/Certificate;B)V", [handle, 0, 3]);
    expect(runtime.invokeNative(exception, "getReason", "()B", [handle])).toBe(3);
    expect(runtime.invokeNative(exception, "getCertificate", "()Ljavax/microedition/pki/Certificate;", [handle])).toBe(0);
  });

  it("阶段 0 不改变真实网络失败行为", () => {
    const runtime = createRuntime();
    installIo(runtime);
    const interpreter = new Interpreter(runtime);

    for (const url of ["http://example.com/", "https://example.com/"]) {
      const type = caught(runtime, () =>
        interpreter.invokeStatic(
          `${IO}/Connector`,
          "open",
          "(Ljava/lang/String;)Ljavax/microedition/io/Connection;",
          [runtime.internString(url)],
        ),
      );
      expect(type).toBe("javax/microedition/io/ConnectionNotFoundException");
    }
  });
});
