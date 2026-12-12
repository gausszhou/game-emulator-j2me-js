import type { Runtime } from "../Runtime.ts";

function vectorOf(runtime: Runtime, handle: number): number[] {
  return runtime.hostAt<number[]>(handle);
}

function randomOf(runtime: Runtime, handle: number): { state: number } {
  return runtime.hostAt<{ state: number }>(handle);
}

/** 简易 LCG，保证同一 seed 序列稳定；不追求与 java.util.Random 完全一致。 */
function nextState(state: number): number {
  return (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
}

function tableOf(runtime: Runtime, handle: number): Map<string, number> {
  return runtime.hostAt<Map<string, number>>(handle);
}

/** String 键按内容归一，其余按对象句柄（不做 Java equals 回调）。 */
function keyOf(runtime: Runtime, handle: number): string {
  return runtime.isStringHandle(handle) ? `s:${runtime.stringAt(handle)}` : `h:${handle}`;
}

function enumerationOf(runtime: Runtime, items: number[]): number {
  return runtime.allocateNative("java/util/Enumeration", { items, index: 0 });
}

export function registerUtilNatives(runtime: Runtime): void {
  runtime.registerNative("java/util/Vector", "<init>", "()V", (runtime_, args) => {
    runtime_.setHost(args[0], []);
    return undefined;
  });
  runtime.registerNative("java/util/Vector", "<init>", "(I)V", (runtime_, args) => {
    runtime_.setHost(args[0], []);
    return undefined;
  });
  runtime.registerNative("java/util/Vector", "addElement", "(Ljava/lang/Object;)V", (runtime_, args) => {
    vectorOf(runtime_, args[0]).push(args[1]);
    return undefined;
  });
  runtime.registerNative("java/util/Vector", "elementAt", "(I)Ljava/lang/Object;", (runtime_, args) =>
    vectorOf(runtime_, args[0])[args[1]] ?? 0,
  );
  runtime.registerNative("java/util/Vector", "setElementAt", "(Ljava/lang/Object;I)V", (runtime_, args) => {
    vectorOf(runtime_, args[0])[args[2]] = args[1];
    return undefined;
  });
  runtime.registerNative("java/util/Vector", "insertElementAt", "(Ljava/lang/Object;I)V", (runtime_, args) => {
    vectorOf(runtime_, args[0]).splice(args[2], 0, args[1]);
    return undefined;
  });
  runtime.registerNative("java/util/Vector", "removeElementAt", "(I)V", (runtime_, args) => {
    vectorOf(runtime_, args[0]).splice(args[1], 1);
    return undefined;
  });
  runtime.registerNative("java/util/Vector", "removeAllElements", "()V", (runtime_, args) => {
    vectorOf(runtime_, args[0]).length = 0;
    return undefined;
  });
  runtime.registerNative("java/util/Vector", "size", "()I", (runtime_, args) =>
    vectorOf(runtime_, args[0]).length,
  );
  runtime.registerNative("java/util/Vector", "isEmpty", "()Z", (runtime_, args) =>
    vectorOf(runtime_, args[0]).length === 0 ? 1 : 0,
  );
  runtime.registerNative("java/util/Vector", "contains", "(Ljava/lang/Object;)Z", (runtime_, args) =>
    vectorOf(runtime_, args[0]).includes(args[1]) ? 1 : 0,
  );
  runtime.registerNative("java/util/Vector", "indexOf", "(Ljava/lang/Object;)I", (runtime_, args) =>
    vectorOf(runtime_, args[0]).indexOf(args[1]),
  );

  runtime.registerNative("java/util/Stack", "<init>", "()V", (runtime_, args) => {
    runtime_.setHost(args[0], []);
    return undefined;
  });
  runtime.registerNative("java/util/Stack", "push", "(Ljava/lang/Object;)Ljava/lang/Object;", (runtime_, args) => {
    vectorOf(runtime_, args[0]).push(args[1]);
    return args[1];
  });
  runtime.registerNative("java/util/Stack", "pop", "()Ljava/lang/Object;", (runtime_, args) =>
    vectorOf(runtime_, args[0]).pop() ?? 0,
  );
  runtime.registerNative("java/util/Stack", "peek", "()Ljava/lang/Object;", (runtime_, args) => {
    const stack = vectorOf(runtime_, args[0]);
    return stack.length === 0 ? 0 : stack[stack.length - 1];
  });
  runtime.registerNative("java/util/Stack", "empty", "()Z", (runtime_, args) =>
    vectorOf(runtime_, args[0]).length === 0 ? 1 : 0,
  );
  runtime.registerNative("java/util/Stack", "search", "(Ljava/lang/Object;)I", (runtime_, args) => {
    const stack = vectorOf(runtime_, args[0]);
    const index = stack.lastIndexOf(args[1]);
    return index < 0 ? -1 : stack.length - index;
  });

  const seed = (runtime_: Runtime, handle: number, value: number): void => {
    runtime_.setHost(handle, { state: value & 0x7fffffff });
  };
  runtime.registerNative("java/util/Hashtable", "<init>", "()V", (runtime_, args) => {
    runtime_.setHost(args[0], new Map<string, number>());
    return undefined;
  });
  runtime.registerNative("java/util/Hashtable", "<init>", "(I)V", (runtime_, args) => {
    runtime_.setHost(args[0], new Map<string, number>());
    return undefined;
  });
  runtime.registerNative(
    "java/util/Hashtable",
    "put",
    "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;",
    (runtime_, args) => {
      const table = tableOf(runtime_, args[0]);
      const key = keyOf(runtime_, args[1]);
      const previous = table.get(key) ?? 0;
      table.set(key, args[2]);
      return previous;
    },
  );
  runtime.registerNative("java/util/Hashtable", "get", "(Ljava/lang/Object;)Ljava/lang/Object;", (runtime_, args) =>
    tableOf(runtime_, args[0]).get(keyOf(runtime_, args[1])) ?? 0,
  );
  runtime.registerNative("java/util/Hashtable", "remove", "(Ljava/lang/Object;)Ljava/lang/Object;", (runtime_, args) => {
    const table = tableOf(runtime_, args[0]);
    const key = keyOf(runtime_, args[1]);
    const previous = table.get(key) ?? 0;
    table.delete(key);
    return previous;
  });
  runtime.registerNative("java/util/Hashtable", "containsKey", "(Ljava/lang/Object;)Z", (runtime_, args) =>
    tableOf(runtime_, args[0]).has(keyOf(runtime_, args[1])) ? 1 : 0,
  );
  runtime.registerNative("java/util/Hashtable", "contains", "(Ljava/lang/Object;)Z", (runtime_, args) => {
    const needle = args[1];
    for (const value of tableOf(runtime_, args[0]).values()) if (value === needle) return 1;
    return 0;
  });
  runtime.registerNative("java/util/Hashtable", "size", "()I", (runtime_, args) => tableOf(runtime_, args[0]).size);
  runtime.registerNative("java/util/Hashtable", "isEmpty", "()Z", (runtime_, args) =>
    tableOf(runtime_, args[0]).size === 0 ? 1 : 0,
  );
  runtime.registerNative("java/util/Hashtable", "clear", "()V", (runtime_, args) => {
    tableOf(runtime_, args[0]).clear();
    return undefined;
  });
  runtime.registerNative("java/util/Hashtable", "keys", "()Ljava/util/Enumeration;", (runtime_, args) => {
    const items: number[] = [];
    for (const key of tableOf(runtime_, args[0]).keys()) {
      items.push(key.startsWith("s:") ? runtime_.internString(key.slice(2)) : Number(key.slice(2)));
    }
    return enumerationOf(runtime_, items);
  });
  runtime.registerNative("java/util/Hashtable", "elements", "()Ljava/util/Enumeration;", (runtime_, args) =>
    enumerationOf(runtime_, [...tableOf(runtime_, args[0]).values()]),
  );

  runtime.registerNative("java/util/Enumeration", "hasMoreElements", "()Z", (runtime_, args) =>
    runtime_.hostAt<{ items: number[]; index: number }>(args[0]).index <
    runtime_.hostAt<{ items: number[] }>(args[0]).items.length
      ? 1
      : 0,
  );
  runtime.registerNative("java/util/Enumeration", "nextElement", "()Ljava/lang/Object;", (runtime_, args) => {
    const enumeration = runtime_.hostAt<{ items: number[]; index: number }>(args[0]);
    return enumeration.items[enumeration.index++] ?? 0;
  });

  runtime.registerNative("java/util/Random", "<init>", "()V", (runtime_, args) => {
    seed(runtime_, args[0], 0x1234abcd);
    return undefined;
  });
  runtime.registerNative("java/util/Random", "<init>", "(J)V", (runtime_, args) => {
    seed(runtime_, args[0], args[1]);
    return undefined;
  });
  runtime.registerNative("java/util/Random", "nextInt", "()I", (runtime_, args) => {
    const state = randomOf(runtime_, args[0]);
    state.state = nextState(state.state);
    return state.state;
  });
  runtime.registerNative("java/util/Random", "nextInt", "(I)I", (runtime_, args) => {
    if (args[1] <= 0) throw new Error(`Random.nextInt 参数必须为正：${args[1]}`);
    const state = randomOf(runtime_, args[0]);
    state.state = nextState(state.state);
    return state.state % args[1];
  });
  runtime.registerNative("java/util/Random", "setSeed", "(J)V", (runtime_, args) => {
    seed(runtime_, args[0], args[1]);
    return undefined;
  });
}
