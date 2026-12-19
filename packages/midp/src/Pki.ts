import {
  ClassFile,
  ConstantPool,
  type FieldInfo,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";

/**
 * MIDP 2.0 `javax.microedition.pki` 的最小形状。
 *
 * 当前只提供 `Certificate` / `CertificateException` 的接口与常量形状，
 * 让 `HttpsConnection`、`SecurityInfo` 等类型完整可解析；真正的 X.509
 * 解析与证书链校验留给后续网络阶段。
 */

const CERTIFICATE = "javax/microedition/pki/Certificate";
const CERTIFICATE_EXCEPTION = "javax/microedition/pki/CertificateException";

const CERT_EXCEPTION_REASONS: ReadonlyArray<readonly [name: string, value: number, message: string]> = [
  ["BAD_EXTENSIONS", 1, "证书包含无法识别的关键扩展"],
  ["CERTIFICATE_CHAIN_TOO_LONG", 2, "证书链超过允许长度"],
  ["EXPIRED", 3, "证书已过期"],
  ["UNAUTHORIZED_INTERMEDIATE_CA", 4, "中间证书没有签发权限"],
  ["MISSING_SIGNATURE", 5, "证书缺少签名"],
  ["NOT_YET_VALID", 6, "证书尚未生效"],
  ["SITENAME_MISMATCH", 7, "证书站点名称不匹配"],
  ["UNRECOGNIZED_ISSUER", 8, "证书签发者无法识别"],
  ["UNSUPPORTED_SIGALG", 9, "证书签名算法不受支持"],
  ["INAPPROPRIATE_KEY_USAGE", 10, "证书密钥用途不适当"],
  ["BROKEN_CHAIN", 11, "证书链中断"],
  ["ROOT_CA_EXPIRED", 12, "根证书已过期"],
  ["UNSUPPORTED_PUBLIC_KEY_TYPE", 13, "证书公钥类型不受支持"],
  ["VERIFICATION_FAILED", 14, "证书校验失败"],
];

function abstractMethod(name: string, descriptor: string): MethodInfo {
  return { access: 0x0401, name, descriptor, attributes: [], code: null };
}

function nativeMethod(name: string, descriptor: string): MethodInfo {
  return { access: 0x0101, name, descriptor, attributes: [], code: null };
}

function constantField(name: string, descriptor: string): FieldInfo {
  return { access: 0x0019, name, descriptor, attributes: [] };
}

function interfaceClass(name: string, methods: ReadonlyArray<[string, string]>): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: 0x0601, // PUBLIC | INTERFACE | ABSTRACT
    superName: "java/lang/Object",
    interfaces: [],
    fields: [],
    methods: methods.map(([methodName, descriptor]) => abstractMethod(methodName, descriptor)),
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

export function installPki(runtime: Runtime): void {
  if (!runtime.getClass(CERTIFICATE)) {
    runtime.defineCoreClass(
      interfaceClass(CERTIFICATE, [
        ["getSubject", "()Ljava/lang/String;"],
        ["getIssuer", "()Ljava/lang/String;"],
        ["getType", "()Ljava/lang/String;"],
        ["getVersion", "()Ljava/lang/String;"],
        ["getSigAlgName", "()Ljava/lang/String;"],
        ["getNotBefore", "()J"],
        ["getNotAfter", "()J"],
        ["getSerialNumber", "()Ljava/lang/String;"],
      ]),
    );
  }

  if (!runtime.getClass(CERTIFICATE_EXCEPTION)) {
    runtime.defineCoreClass(
      new ClassFile(CERTIFICATE_EXCEPTION, new Uint8Array(0), {
        minor: 0,
        major: 48,
        accessFlags: 0x0001, // PUBLIC
        superName: "java/io/IOException",
        interfaces: [],
        fields: CERT_EXCEPTION_REASONS.map(([name]) => constantField(name, "B")),
        methods: [
          nativeMethod("<init>", "(Ljavax/microedition/pki/Certificate;B)V"),
          nativeMethod("<init>", "(Ljava/lang/String;Ljavax/microedition/pki/Certificate;B)V"),
          nativeMethod("getCertificate", "()Ljavax/microedition/pki/Certificate;"),
          nativeMethod("getReason", "()B"),
        ],
        attributes: [],
        constantPool: new ConstantPool([]),
      }),
    );
  }

  for (const [name, value] of CERT_EXCEPTION_REASONS) {
    runtime.setStatic(runtime.staticKey(CERTIFICATE_EXCEPTION, name, "B"), value);
  }

  runtime.registerNative(
    CERTIFICATE_EXCEPTION,
    "<init>",
    "(Ljavax/microedition/pki/Certificate;B)V",
    (runtime_, args) => {
      setExceptionFields(runtime_, args[0], undefined, args[1], args[2]);
      return undefined;
    },
  );
  runtime.registerNative(
    CERTIFICATE_EXCEPTION,
    "<init>",
    "(Ljava/lang/String;Ljavax/microedition/pki/Certificate;B)V",
    (runtime_, args) => {
      setExceptionFields(runtime_, args[0], args[1], args[2], args[3]);
      return undefined;
    },
  );
  runtime.registerNative(
    CERTIFICATE_EXCEPTION,
    "getCertificate",
    "()Ljavax/microedition/pki/Certificate;",
    (runtime_, args) => runtime_.getField(args[0], "__certificate"),
  );
  runtime.registerNative(
    CERTIFICATE_EXCEPTION,
    "getReason",
    "()B",
    (runtime_, args) => runtime_.getField(args[0], "__reason"),
  );
}

function setExceptionFields(
  runtime: Runtime,
  handle: number,
  message: number | undefined,
  certificate: number,
  reason: number,
): void {
  const normalized = reason & 0xff;
  runtime.setField(handle, "__certificate", certificate);
  runtime.setField(handle, "__reason", normalized);
  if (message !== undefined) {
    runtime.setField(handle, "__message", message);
    return;
  }
  const fallback =
    CERT_EXCEPTION_REASONS.find(([, value]) => value === normalized)?.[2] ?? "证书错误";
  runtime.setField(handle, "__message", runtime.internString(fallback));
}
