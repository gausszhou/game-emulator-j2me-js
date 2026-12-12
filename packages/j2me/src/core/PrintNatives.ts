import type { Runtime } from "../Runtime.ts";

function charsOf(runtime: Runtime, handle: number): string {
  return runtime
    .arrayAt(handle)
    .values.map((value) => String.fromCharCode(value & 0xffff))
    .join("");
}

export function registerPrintNatives(runtime: Runtime): void {
  runtime.registerNative("java/io/PrintStream", "<init>", "()V", () => undefined);

  const print = (runtime_: Runtime, text: string): void => runtime_.writeOut(text);

  runtime.registerNative("java/io/PrintStream", "println", "()V", (runtime_) => {
    print(runtime_, "\n");
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "println", "(Ljava/lang/String;)V", (runtime_, args) => {
    print(runtime_, `${runtime_.stringAt(args[1])}\n`);
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "println", "(I)V", (runtime_, args) => {
    print(runtime_, `${args[1] | 0}\n`);
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "println", "(C)V", (runtime_, args) => {
    print(runtime_, `${String.fromCharCode(args[1])}\n`);
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "println", "(Z)V", (runtime_, args) => {
    print(runtime_, `${args[1] !== 0 ? "true" : "false"}\n`);
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "println", "([C)V", (runtime_, args) => {
    print(runtime_, `${charsOf(runtime_, args[1])}\n`);
    return undefined;
  });

  runtime.registerNative("java/io/PrintStream", "print", "(Ljava/lang/String;)V", (runtime_, args) => {
    print(runtime_, runtime_.stringAt(args[1]));
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "print", "(I)V", (runtime_, args) => {
    print(runtime_, `${args[1] | 0}`);
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "print", "(C)V", (runtime_, args) => {
    print(runtime_, String.fromCharCode(args[1]));
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "print", "(Z)V", (runtime_, args) => {
    print(runtime_, args[1] !== 0 ? "true" : "false");
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "print", "([C)V", (runtime_, args) => {
    print(runtime_, charsOf(runtime_, args[1]));
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "flush", "()V", () => undefined);
  runtime.registerNative("java/io/PrintStream", "close", "()V", () => undefined);

  runtime.registerNative(
    "java/lang/System",
    "getProperty",
    "(Ljava/lang/String;)Ljava/lang/String;",
    (runtime_, args) => {
      const value = runtime_.systemProperty(runtime_.stringAt(args[0]));
      return value === undefined ? 0 : runtime_.internString(value);
    },
  );

  const out = runtime.allocateObject("java/io/PrintStream");
  runtime.setStatic(
    runtime.staticKey("java/lang/System", "out", "Ljava/io/PrintStream;"),
    out,
  );
}
