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
