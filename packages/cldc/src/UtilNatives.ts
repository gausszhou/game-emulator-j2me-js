import type { Runtime } from "@gausszhou/j2me-jvm";
import { throwJava } from "./errors.ts";

function vectorOf(runtime: Runtime, handle: number): number[] {
  return runtime.hostAt<number[]>(handle);
}

interface RandomState {
  /** 48 位种子（Java 规范），用 BigInt 保存以免丢精度。 */
  seed: bigint;
}

function randomOf(runtime: Runtime, handle: number): RandomState {
  return runtime.hostAt<RandomState>(handle);
}

/** 对象句柄的 Java `toString()` 文本（null → "null"，String 直接取值）。 */
function javaText(runtime: Runtime, handle: number): string {
  if (handle === 0) return "null";
  if (runtime.isStringHandle(handle)) return runtime.stringAt(handle);
  const result = runtime.callVirtualValue(handle, "toString", "()Ljava/lang/String;");
  return result === 0 ? "null" : runtime.stringAt(result);
}

/** Date 对象保存的毫秒值（与 DateNatives 的 __hi/__lo 布局一致）。 */
function dateMillis(runtime: Runtime, handle: number): number {
  return (
    runtime.getField(handle, "__hi") * 4294967296 +
    (runtime.getField(handle, "__lo") >>> 0)
  );
}

/**
 * `java.util.Random` 的规范算法：48 位线性同余。
 *
 * 必须逐位对齐 Java，不能用「随便一个 LCG」：
 * 游戏普遍写 `new Random(seed)` 生成世界/掉落，同一 seed 必须产生同一序列，
 * 否则玩家看到的地图和真机不一样，而且存档里的随机结果会对不上。
 *
 * 另外 `nextInt()` 返回的是**完整 32 位有符号**值（可能是负数）；
 * 早先的实现用 `& 0x7fffffff` 把符号位遮掉，导致 `nextInt()` 永远非负，
 * 与 `Math.abs(nextInt()) % n` 这类写法在真机上的分布也不同。
 */
const RANDOM_MULTIPLIER = 0x5deece66dn;
const RANDOM_ADDEND = 0xbn;
const RANDOM_MASK = (1n << 48n) - 1n;

/** long 参数在栈上占两个槽：高 32 位在前。 */
function longArgAt(args: readonly number[], index: number): number {
  return (args[index] ?? 0) * 4294967296 + ((args[index + 1] ?? 0) >>> 0);
}

function seedOf(runtime: Runtime, handle: number, seed: number): void {
  runtime.setHost(handle, { seed: (BigInt(seed) ^ RANDOM_MULTIPLIER) & RANDOM_MASK } satisfies RandomState);
}

/** `next(bits)`：推进种子并取高 bits 位。 */
function nextBits(state: RandomState, bits: number): number {
  state.seed = (state.seed * RANDOM_MULTIPLIER + RANDOM_ADDEND) & RANDOM_MASK;
  return Number(state.seed >> BigInt(48 - bits));
}

/** Hashtable 的一个桶条目：保留 Java 键句柄，比较时回调 equals。 */
interface HashEntry {
  readonly key: number;
  value: number;
}

/**
 * Hashtable 的宿主表示。
 *
 * 必须按 Java 的 `hashCode()` / `equals()` 语义查表：
 * CLDC 没有 HashMap，游戏普遍拿 Hashtable 当「对象 → 对象」的索引
 * （音效表、图元缓存、角色表）。若用对象身份当键，「另一个内容相同的实例」
 * 就会查不到值、返回 null——而日志里没有任何异常，极难排查。
 */
interface HashTable {
  readonly buckets: Map<number, HashEntry[]>;
  size: number;
}

function tableOf(runtime: Runtime, handle: number): HashTable {
  return runtime.hostAt<HashTable>(handle);
}

function newTable(): HashTable {
  return { buckets: new Map(), size: 0 };
}

/** 键的 Java `hashCode()`。 */
function hashOf(runtime: Runtime, key: number): number {
  return runtime.callVirtualValue(key, "hashCode", "()I") | 0;
}

/** 两个键是否等价：先比身份（省一次回调），再用 Java 的 equals。 */
/**
 * 容器里的元素比较。Java 的 `Vector.contains/indexOf/removeElement` 走的是
 * `equals()`，不是引用相等——两个内容相同的 `Integer`/`String` 实例必须能命中。
 * 用 JS 的 `Array.includes` 会退化成身份比较，游戏里「另一个内容相同的实例」
 * 就查不到，而且日志里没有任何异常。
 */
function elementEquals(runtime: Runtime, a: number, b: number): boolean {
  if (a === b) return true;
  if (a === 0 || b === 0) return false;
  return runtime.callVirtualValue(a, "equals", "(Ljava/lang/Object;)Z", [b]) === 1;
}

function sameKey(runtime: Runtime, a: number, b: number): boolean {
  if (a === b) return true;
  return runtime.callVirtualValue(a, "equals", "(Ljava/lang/Object;)Z", [b]) === 1;
}

function findEntry(runtime: Runtime, table: HashTable, key: number): HashEntry | undefined {
  const bucket = table.buckets.get(hashOf(runtime, key));
  if (!bucket) return undefined;
  return bucket.find((entry) => sameKey(runtime, entry.key, key));
}

/** Hashtable 不接受 null 键或 null 值（规范如此，不是防御性编程）。 */
function requireNonNull(runtime: Runtime, handle: number, what: string): void {
  if (handle === 0) {
    throwJava(runtime, "java/lang/NullPointerException", `Hashtable 不接受 null ${what}`);
  }
}

function enumerationOf(runtime: Runtime, items: number[]): number {
  return runtime.allocateNative("java/util/Enumeration", { items, index: 0 });
}

export function registerUtilNatives(runtime: Runtime): void {
  runtime.registerNative("java/util/TimerTask", "<init>", "()V", () => undefined);
  runtime.registerNative("java/util/Timer", "<init>", "()V", () => undefined);
  runtime.registerNative("java/util/Timer", "schedule", "(Ljava/util/TimerTask;J)V", (runtime_, args) => {
    const delay = longArgAt(args, 2);
    if (delay < 0) throwJava(runtime_, "java/lang/IllegalArgumentException", `Timer.schedule 延迟为负：${delay}`);
    runtime_.scheduleTimer(args[0], args[1], delay, 0);
    return undefined;
  });
  runtime.registerNative("java/util/Timer", "schedule", "(Ljava/util/TimerTask;JJ)V", (runtime_, args) => {
    const delay = longArgAt(args, 2);
    const period = longArgAt(args, 4);
    if (delay < 0) throwJava(runtime_, "java/lang/IllegalArgumentException", `Timer.schedule 延迟为负：${delay}`);
    if (period <= 0) throwJava(runtime_, "java/lang/IllegalArgumentException", `Timer.schedule 周期必须为正：${period}`);
    runtime_.scheduleTimer(args[0], args[1], delay, period);
    return undefined;
  });
  runtime.registerNative("java/util/Timer", "schedule", "(Ljava/util/TimerTask;Ljava/util/Date;)V", (runtime_, args) => {
    const delay = dateMillis(runtime_, args[2]) - runtime_.now();
    if (delay < 0) throwJava(runtime_, "java/lang/IllegalArgumentException", "Timer.schedule 的 Date 已经过去");
    runtime_.scheduleTimer(args[0], args[1], delay, 0);
    return undefined;
  });
  runtime.registerNative("java/util/Timer", "schedule", "(Ljava/util/TimerTask;Ljava/util/Date;J)V", (runtime_, args) => {
    const delay = dateMillis(runtime_, args[2]) - runtime_.now();
    const period = longArgAt(args, 3);
    if (delay < 0) throwJava(runtime_, "java/lang/IllegalArgumentException", "Timer.schedule 的 Date 已经过去");
    if (period <= 0) throwJava(runtime_, "java/lang/IllegalArgumentException", `Timer.schedule 周期必须为正：${period}`);
    runtime_.scheduleTimer(args[0], args[1], delay, period);
    return undefined;
  });
  runtime.registerNative("java/util/Timer", "scheduleAtFixedRate", "(Ljava/util/TimerTask;JJ)V", (runtime_, args) => {
    const delay = longArgAt(args, 2);
    const period = longArgAt(args, 4);
    if (delay < 0) throwJava(runtime_, "java/lang/IllegalArgumentException", `Timer.scheduleAtFixedRate 延迟为负：${delay}`);
    if (period <= 0) throwJava(runtime_, "java/lang/IllegalArgumentException", `Timer.scheduleAtFixedRate 周期必须为正：${period}`);
    runtime_.scheduleTimer(args[0], args[1], delay, period);
    return undefined;
  });
  runtime.registerNative("java/util/Timer", "scheduleAtFixedRate", "(Ljava/util/TimerTask;Ljava/util/Date;J)V", (runtime_, args) => {
    const delay = dateMillis(runtime_, args[2]) - runtime_.now();
    const period = longArgAt(args, 3);
    if (delay < 0) throwJava(runtime_, "java/lang/IllegalArgumentException", "Timer.scheduleAtFixedRate 的 Date 已经过去");
    if (period <= 0) throwJava(runtime_, "java/lang/IllegalArgumentException", `Timer.scheduleAtFixedRate 周期必须为正：${period}`);
    runtime_.scheduleTimer(args[0], args[1], delay, period);
    return undefined;
  });
  runtime.registerNative("java/util/Timer", "cancel", "()V", (runtime_, args) => {
    runtime_.cancelTimer(args[0]);
    return undefined;
  });
  runtime.registerNative("java/util/TimerTask", "cancel", "()Z", (runtime_, args) =>
    runtime_.cancelTimerTask(args[0]) ? 1 : 0,
  );
  runtime.registerNative("java/util/TimerTask", "scheduledExecutionTime", "()J", (runtime_, args) =>
    runtime_.scheduledExecutionTime(args[0]),
  );
  runtime.registerNative("java/util/Vector", "<init>", "()V", (runtime_, args) => {
    runtime_.setHost(args[0], []);
    runtime_.setField(args[0], "__capacity", 10);
    return undefined;
  });
  runtime.registerNative("java/util/Vector", "<init>", "(I)V", (runtime_, args) => {
    if (args[1] < 0) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `Vector 初始容量为负：${args[1]}`);
    }
    runtime_.setHost(args[0], []);
    runtime_.setField(args[0], "__capacity", args[1]);
    return undefined;
  });
  runtime.registerNative("java/util/Vector", "<init>", "(II)V", (runtime_, args) => {
    if (args[1] < 0) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `Vector 初始容量为负：${args[1]}`);
    }
    runtime_.setHost(args[0], []);
    runtime_.setField(args[0], "__capacity", args[1]);
    runtime_.setField(args[0], "__capacityIncrement", args[2]);
    return undefined;
  });
  const ensureVectorCapacity = (runtime_: Runtime, handle: number, needed: number): void => {
    let capacity = runtime_.getField(handle, "__capacity");
    if (capacity < needed) {
      const increment = runtime_.getField(handle, "__capacityIncrement");
      let next = capacity + (increment > 0 ? increment : Math.max(1, capacity));
      if (next < needed) next = needed;
      runtime_.setField(handle, "__capacity", next);
    }
  };
  runtime.registerNative("java/util/Vector", "addElement", "(Ljava/lang/Object;)V", (runtime_, args) => {
    const vector = vectorOf(runtime_, args[0]);
    ensureVectorCapacity(runtime_, args[0], vector.length + 1);
    vector.push(args[1]);
    return undefined;
  });
  runtime.registerNative("java/util/Vector", "elementAt", "(I)Ljava/lang/Object;", (runtime_, args) => {
    const vector = vectorOf(runtime_, args[0]);
    const index = args[1];
    // 规范要求越界抛 ArrayIndexOutOfBoundsException；返回 0 会让游戏拿到 null
    // 却不报错，错误被推迟到某个毫不相干的地方才炸。
    if (index < 0 || index >= vector.length) {
      throwJava(runtime_, "java/lang/ArrayIndexOutOfBoundsException", `Vector 下标越界：${index} / ${vector.length}`);
    }
    return vector[index] ?? 0;
  });
  runtime.registerNative("java/util/Vector", "elements", "()Ljava/util/Enumeration;", (runtime_, args) =>
    enumerationOf(runtime_, [...vectorOf(runtime_, args[0])]),
  );
  /** 规范：下标越界抛 ArrayIndexOutOfBoundsException，而不是静默扩容/删除。 */
  const requireIndex = (
    runtime_: Runtime,
    vector: readonly number[],
    index: number,
    limit: number,
    what: string,
  ): void => {
    if (index < 0 || index > limit) {
      throwJava(
        runtime_,
        "java/lang/ArrayIndexOutOfBoundsException",
        `${what} 下标越界：${index} / ${vector.length}`,
      );
    }
  };
  runtime.registerNative("java/util/Vector", "setElementAt", "(Ljava/lang/Object;I)V", (runtime_, args) => {
    const vector = vectorOf(runtime_, args[0]);
    // 注意上界是 size-1：JS 里 `arr[5] = x` 会静默把数组撑长
    requireIndex(runtime_, vector, args[2], vector.length - 1, "Vector.setElementAt");
    vector[args[2]] = args[1];
    return undefined;
  });
  runtime.registerNative("java/util/Vector", "insertElementAt", "(Ljava/lang/Object;I)V", (runtime_, args) => {
    const vector = vectorOf(runtime_, args[0]);
    // 插入允许落在 size（等价 append），再大就越界
    requireIndex(runtime_, vector, args[2], vector.length, "Vector.insertElementAt");
    ensureVectorCapacity(runtime_, args[0], vector.length + 1);
    vector.splice(args[2], 0, args[1]);
    return undefined;
  });
  /** 按 `equals()` 找第一个匹配的下标；找不到返回 -1。 */
  const javaIndexOf = (runtime_: Runtime, vector: readonly number[], target: number, from = 0): number => {
    for (let i = Math.max(0, from); i < vector.length; i += 1) {
      if (elementEquals(runtime_, vector[i] ?? 0, target)) return i;
    }
    return -1;
  };
  runtime.registerNative("java/util/Vector", "removeElement", "(Ljava/lang/Object;)Z", (runtime_, args) => {
    const elements = vectorOf(runtime_, args[0]);
    const index = javaIndexOf(runtime_, elements, args[1] ?? 0);
    if (index < 0) return 0;
    elements.splice(index, 1);
    return 1;
  });
  runtime.registerNative("java/util/Vector", "removeElementAt", "(I)V", (runtime_, args) => {
    const vector = vectorOf(runtime_, args[0]);
    // JS 的 splice(-1) 会删掉最后一个元素，必须自己拦住
    requireIndex(runtime_, vector, args[1], vector.length - 1, "Vector.removeElementAt");
    vector.splice(args[1], 1);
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
    javaIndexOf(runtime_, vectorOf(runtime_, args[0]), args[1] ?? 0) >= 0 ? 1 : 0,
  );
  runtime.registerNative("java/util/Vector", "indexOf", "(Ljava/lang/Object;)I", (runtime_, args) =>
    javaIndexOf(runtime_, vectorOf(runtime_, args[0]), args[1] ?? 0),
  );

  runtime.registerNative("java/util/Stack", "<init>", "()V", (runtime_, args) => {
    runtime_.setHost(args[0], []);
    return undefined;
  });
  /** 规范：空集合上取首/尾元素抛 NoSuchElementException，不是返回 null。 */
  const requireNonEmpty = (runtime_: Runtime, vector: readonly number[], what: string): void => {
    if (vector.length === 0) {
      throwJava(runtime_, "java/util/NoSuchElementException", `Vector 为空时调用了 ${what}`);
    }
  };

  runtime.registerNative("java/util/Vector", "firstElement", "()Ljava/lang/Object;", (runtime_, args) => {
    const vector = vectorOf(runtime_, args[0]);
    requireNonEmpty(runtime_, vector, "firstElement");
    return vector[0] ?? 0;
  });
  runtime.registerNative("java/util/Vector", "lastElement", "()Ljava/lang/Object;", (runtime_, args) => {
    const vector = vectorOf(runtime_, args[0]);
    requireNonEmpty(runtime_, vector, "lastElement");
    return vector[vector.length - 1] ?? 0;
  });
  runtime.registerNative(
    "java/util/Vector",
    "lastIndexOf",
    "(Ljava/lang/Object;)I",
    (runtime_, args) => {
      const vector = vectorOf(runtime_, args[0]);
      for (let i = vector.length - 1; i >= 0; i -= 1) {
        if (elementEquals(runtime_, vector[i] ?? 0, args[1] ?? 0)) return i;
      }
      return -1;
    },
  );
  runtime.registerNative(
    "java/util/Vector",
    "indexOf",
    "(Ljava/lang/Object;I)I",
    (runtime_, args) => {
      // 规范：负的起始下标按 0 处理
      return javaIndexOf(runtime_, vectorOf(runtime_, args[0]), args[1] ?? 0, args[2]);
    },
  );
  runtime.registerNative(
    "java/util/Vector",
    "lastIndexOf",
    "(Ljava/lang/Object;I)I",
    (runtime_, args) => {
      // 规范：从 fromIndex 向前按 equals() 找；fromIndex >= size 从末尾开始，
      // fromIndex < 0 返回 -1。不能交给 JS Array.lastIndexOf——它按身份比较，
      // 内容相同的两个 String/Integer 实例会找不到。
      const vector = vectorOf(runtime_, args[0]);
      let index = Math.min(args[2], vector.length - 1);
      if (index < 0) return -1;
      for (; index >= 0; index -= 1) {
        if (elementEquals(runtime_, vector[index] ?? 0, args[1] ?? 0)) return index;
      }
      return -1;
    },
  );
  runtime.registerNative(
    "java/util/Vector",
    "copyInto",
    "([Ljava/lang/Object;)V",
    (runtime_, args) => {
      const vector = vectorOf(runtime_, args[0]);
      if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "Vector.copyInto 的目标数组为 null");
      const target = runtime_.arrayAt(args[1]);
      if (target.values.length < vector.length) {
        throwJava(
          runtime_,
          "java/lang/ArrayIndexOutOfBoundsException",
          `Vector.copyInto 目标数组过短：${target.values.length} < ${vector.length}`,
        );
      }
      for (let i = 0; i < vector.length; i += 1) target.values[i] = vector[i] ?? 0;
      return undefined;
    },
  );
  runtime.registerNative("java/util/Vector", "capacity", "()I", (_runtime, args) =>
    _runtime.getField(args[0], "__capacity"),
  );
  runtime.registerNative("java/util/Vector", "ensureCapacity", "(I)V", (runtime_, args) => {
    if (args[1] > 0) ensureVectorCapacity(runtime_, args[0], args[1]);
    return undefined;
  });
  runtime.registerNative("java/util/Vector", "trimToSize", "()V", (runtime_, args) => {
    runtime_.setField(args[0], "__capacity", vectorOf(runtime_, args[0]).length);
    return undefined;
  });
  runtime.registerNative("java/util/Vector", "setSize", "(I)V", (runtime_, args) => {
    const vector = vectorOf(runtime_, args[0]);
    const size = args[1];
    if (size < 0) throwJava(runtime_, "java/lang/ArrayIndexOutOfBoundsException", `Vector.setSize：${size}`);
    if (size > vector.length) ensureVectorCapacity(runtime_, args[0], size);
    vector.length = Math.min(vector.length, size);
    while (vector.length < size) vector.push(0);
    return undefined;
  });
  runtime.registerNative("java/util/Vector", "toString", "()Ljava/lang/String;", (runtime_, args) => {
    const items = vectorOf(runtime_, args[0]).map((item) => javaText(runtime_, item));
    return runtime_.allocateString(`[${items.join(", ")}]`);
  });

  runtime.registerNative("java/util/Stack", "push", "(Ljava/lang/Object;)Ljava/lang/Object;", (runtime_, args) => {
    vectorOf(runtime_, args[0]).push(args[1]);
    return args[1];
  });
  runtime.registerNative("java/util/Stack", "pop", "()Ljava/lang/Object;", (runtime_, args) => {
    const stack = vectorOf(runtime_, args[0]);
    if (stack.length === 0) {
      throwJava(runtime_, "java/util/EmptyStackException", "Stack 为空时调用了 pop");
    }
    return stack.pop() ?? 0;
  });
  runtime.registerNative("java/util/Stack", "peek", "()Ljava/lang/Object;", (runtime_, args) => {
    const stack = vectorOf(runtime_, args[0]);
    if (stack.length === 0) {
      throwJava(runtime_, "java/util/EmptyStackException", "Stack 为空时调用了 peek");
    }
    return stack[stack.length - 1] ?? 0;
  });
  runtime.registerNative("java/util/Stack", "empty", "()Z", (runtime_, args) =>
    vectorOf(runtime_, args[0]).length === 0 ? 1 : 0,
  );
  runtime.registerNative("java/util/Stack", "search", "(Ljava/lang/Object;)I", (runtime_, args) => {
    const stack = vectorOf(runtime_, args[0]);
    // 规范：返回「离栈顶的距离」（栈顶为 1），且比较走 equals
    let index = -1;
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (elementEquals(runtime_, stack[i] ?? 0, args[1] ?? 0)) {
        index = i;
        break;
      }
    }
    return index < 0 ? -1 : stack.length - index;
  });


  runtime.registerNative("java/util/Hashtable", "<init>", "()V", (runtime_, args) => {
    runtime_.setHost(args[0], newTable());
    return undefined;
  });
  runtime.registerNative("java/util/Hashtable", "<init>", "(I)V", (runtime_, args) => {
    runtime_.setHost(args[0], newTable());
    return undefined;
  });
  runtime.registerNative(
    "java/util/Hashtable",
    "put",
    "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;",
    (runtime_, args) => {
      const key = args[1];
      const value = args[2];
      requireNonNull(runtime_, key, "键");
      requireNonNull(runtime_, value, "值");

      const table = tableOf(runtime_, args[0]);
      const existing = findEntry(runtime_, table, key);
      if (existing) {
        const previous = existing.value;
        existing.value = value;
        return previous;
      }
      const hash = hashOf(runtime_, key);
      const bucket = table.buckets.get(hash);
      if (bucket) bucket.push({ key, value });
      else table.buckets.set(hash, [{ key, value }]);
      table.size += 1;
      return 0;
    },
  );
  runtime.registerNative("java/util/Hashtable", "get", "(Ljava/lang/Object;)Ljava/lang/Object;", (runtime_, args) => {
    requireNonNull(runtime_, args[1], "键");
    return findEntry(runtime_, tableOf(runtime_, args[0]), args[1])?.value ?? 0;
  });
  runtime.registerNative("java/util/Hashtable", "remove", "(Ljava/lang/Object;)Ljava/lang/Object;", (runtime_, args) => {
    const key = args[1];
    requireNonNull(runtime_, key, "键");
    const table = tableOf(runtime_, args[0]);
    const hash = hashOf(runtime_, key);
    const bucket = table.buckets.get(hash);
    if (!bucket) return 0;
    const index = bucket.findIndex((entry) => sameKey(runtime_, entry.key, key));
    if (index < 0) return 0;
    const [removed] = bucket.splice(index, 1);
    if (bucket.length === 0) table.buckets.delete(hash);
    table.size -= 1;
    return removed?.value ?? 0;
  });
  runtime.registerNative("java/util/Hashtable", "containsKey", "(Ljava/lang/Object;)Z", (runtime_, args) => {
    requireNonNull(runtime_, args[1], "键");
    return findEntry(runtime_, tableOf(runtime_, args[0]), args[1]) ? 1 : 0;
  });
  runtime.registerNative("java/util/Hashtable", "contains", "(Ljava/lang/Object;)Z", (runtime_, args) => {
    const needle = args[1];
    if (needle === 0) {
      throwJava(runtime_, "java/lang/NullPointerException", "Hashtable 不接受 null 值");
    }
    for (const bucket of tableOf(runtime_, args[0]).buckets.values()) {
      for (const entry of bucket) {
        if (entry.value === needle) return 1;
        if (sameKey(runtime_, entry.value, needle)) return 1;
      }
    }
    return 0;
  });
  runtime.registerNative("java/util/Hashtable", "size", "()I", (runtime_, args) => tableOf(runtime_, args[0]).size);
  runtime.registerNative("java/util/Hashtable", "isEmpty", "()Z", (runtime_, args) =>
    tableOf(runtime_, args[0]).size === 0 ? 1 : 0,
  );
  runtime.registerNative("java/util/Hashtable", "clear", "()V", (runtime_, args) => {
    tableOf(runtime_, args[0]).buckets.clear();
    tableOf(runtime_, args[0]).size = 0;
    return undefined;
  });
  runtime.registerNative("java/util/Hashtable", "keys", "()Ljava/util/Enumeration;", (runtime_, args) => {
    const items: number[] = [];
    for (const bucket of tableOf(runtime_, args[0]).buckets.values()) {
      for (const entry of bucket) items.push(entry.key);
    }
    return enumerationOf(runtime_, items);
  });
  runtime.registerNative("java/util/Hashtable", "elements", "()Ljava/util/Enumeration;", (runtime_, args) => {
    const items: number[] = [];
    for (const bucket of tableOf(runtime_, args[0]).buckets.values()) {
      for (const entry of bucket) items.push(entry.value);
    }
    return enumerationOf(runtime_, items);
  });

  runtime.registerNative("java/util/Hashtable", "toString", "()Ljava/lang/String;", (runtime_, args) => {
    const parts: string[] = [];
    for (const bucket of tableOf(runtime_, args[0]).buckets.values()) {
      for (const entry of bucket) {
        parts.push(`${javaText(runtime_, entry.key)}=${javaText(runtime_, entry.value)}`);
      }
    }
    return runtime_.allocateString(`{${parts.join(", ")}}`);
  });
  runtime.registerNative("java/util/Hashtable", "rehash", "()V", () => undefined);

  runtime.registerNative("java/util/Enumeration", "hasMoreElements", "()Z", (runtime_, args) =>
    runtime_.hostAt<{ items: number[]; index: number }>(args[0]).index <
    runtime_.hostAt<{ items: number[] }>(args[0]).items.length
      ? 1
      : 0,
  );
  runtime.registerNative("java/util/Enumeration", "nextElement", "()Ljava/lang/Object;", (runtime_, args) => {
    const enumeration = runtime_.hostAt<{ items: number[]; index: number }>(args[0]);
    if (enumeration.index >= enumeration.items.length) {
      throwJava(runtime_, "java/util/NoSuchElementException", "Enumeration 已耗尽");
    }
    return enumeration.items[enumeration.index++] ?? 0;
  });


  // ---- Date / TimeZone / Calendar -----------------------------------------
  const DAY_MS = 86_400_000;
  const dateTime = (runtime_: Runtime, handle: number): number =>
    runtime_.getField(handle, "__hi") * 4294967296 + (runtime_.getField(handle, "__lo") >>> 0);
  const setDateTime = (runtime_: Runtime, handle: number, value: number): void => {
    runtime_.setField(handle, "__hi", Math.floor(value / 4294967296) | 0);
    runtime_.setField(handle, "__lo", (value % 4294967296) >>> 0);
  };
  const allocateDate = (runtime_: Runtime, value: number): number => {
    const handle = runtime_.allocateObject("java/util/Date");
    setDateTime(runtime_, handle, value);
    return handle;
  };

  runtime.registerNative("java/util/Date", "<init>", "()V", (runtime_, args) => {
    setDateTime(runtime_, args[0], runtime_.now());
    return undefined;
  });
  runtime.registerNative("java/util/Date", "<init>", "(J)V", (runtime_, args) => {
    setDateTime(runtime_, args[0], args[1] * 4294967296 + (args[2] >>> 0));
    return undefined;
  });
  runtime.registerNative("java/util/Date", "getTime", "()J", (runtime_, args) =>
    dateTime(runtime_, args[0]),
  );
  runtime.registerNative("java/util/Date", "setTime", "(J)V", (runtime_, args) => {
    setDateTime(runtime_, args[0], args[1] * 4294967296 + (args[2] >>> 0));
    return undefined;
  });
  runtime.registerNative("java/util/Date", "equals", "(Ljava/lang/Object;)Z", (runtime_, args) =>
    args[1] !== 0 && runtime_.classNameOf(args[1]) === "java/util/Date" &&
    dateTime(runtime_, args[0]) === dateTime(runtime_, args[1])
      ? 1
      : 0,
  );
  runtime.registerNative("java/util/Date", "hashCode", "()I", (runtime_, args) =>
    (dateTime(runtime_, args[0]) ^ Math.floor(dateTime(runtime_, args[0]) / 4294967296)) | 0,
  );
  runtime.registerNative("java/util/Date", "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(new Date(dateTime(runtime_, args[0])).toISOString()),
  );

  interface ZoneState {
    id: string;
    offset: number; // 分钟
  }
  const zoneOf = (runtime_: Runtime, handle: number): ZoneState =>
    runtime_.hostAt<ZoneState>(handle);
  const zoneIds = new Map<string, number>([
    ["UTC", 0],
    ["GMT", 0],
    ["Asia/Shanghai", 480],
    ["Asia/Tokyo", 540],
    ["America/New_York", -300],
    ["Europe/London", 0],
  ]);
  const makeZone = (runtime_: Runtime, id: string): number =>
    runtime_.allocateNative("java/util/TimeZone", {
      id,
      offset: zoneIds.get(id) ?? 0,
    });
  runtime.registerNative("java/util/TimeZone", "getDefault", "()Ljava/util/TimeZone;", (runtime_) =>
    makeZone(runtime_, "UTC"),
  );
  runtime.registerNative(
    "java/util/TimeZone",
    "getTimeZone",
    "(Ljava/lang/String;)Ljava/util/TimeZone;",
    (runtime_, args) => makeZone(runtime_, runtime_.stringAt(args[0])),
  );
  runtime.registerNative("java/util/TimeZone", "getID", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(zoneOf(runtime_, args[0]).id),
  );
  // CLDC 没有夏令时数据，规范允许返回 false
  runtime.registerNative("java/util/TimeZone", "useDaylightTime", "()Z", () => 0);
  runtime.registerNative("java/util/TimeZone", "getAvailableIDs", "()[Ljava/lang/String;", (runtime_) => {
    const ids = [...zoneIds.keys()];
    const array = runtime_.allocateArray("Ljava/lang/String;", ids.length);
    const values = runtime_.arrayAt(array).values;
    for (let i = 0; i < ids.length; i += 1) values[i] = runtime_.internString(ids[i]!);
    return array;
  });

  runtime.registerNative("java/util/TimeZone", "getRawOffset", "()I", (runtime_, args) =>
    zoneOf(runtime_, args[0]).offset * 60_000,
  );
  runtime.registerNative("java/util/TimeZone", "setRawOffset", "(I)V", (runtime_, args) => {
    zoneOf(runtime_, args[0]).offset = Math.trunc(args[1] / 60_000);
    return undefined;
  });
  runtime.registerNative("java/util/TimeZone", "getOffset", "(IIIIII)I", (runtime_, args) =>
    zoneOf(runtime_, args[0]).offset * 60_000,
  );

  for (const [name, value] of [
    ["YEAR", 1], ["MONTH", 2], ["DATE", 5], ["DAY_OF_MONTH", 5], ["DAY_OF_WEEK", 7],
    ["AM_PM", 9], ["HOUR", 10], ["HOUR_OF_DAY", 11], ["MINUTE", 12], ["SECOND", 13],
    ["MILLISECOND", 14], ["SUNDAY", 1], ["MONDAY", 2], ["TUESDAY", 3], ["WEDNESDAY", 4],
    ["THURSDAY", 5], ["FRIDAY", 6], ["SATURDAY", 7], ["JANUARY", 0], ["FEBRUARY", 1],
    ["MARCH", 2], ["APRIL", 3], ["MAY", 4], ["JUNE", 5], ["JULY", 6], ["AUGUST", 7],
    ["SEPTEMBER", 8], ["OCTOBER", 9], ["NOVEMBER", 10], ["DECEMBER", 11], ["AM", 0], ["PM", 1],
  ] as const) {
    runtime.setStatic(runtime.staticKey("java/util/Calendar", name, "I"), value);
  }
  runtime.registerNative("java/util/TimeZone", "<init>", "()V", () => undefined);
  runtime.registerNative("java/util/Calendar", "<init>", "()V", (runtime_, args) => {
    runtime_.setHost(args[0], { time: runtime_.now(), offset: 0 });
    return undefined;
  });
  runtime.registerNative("java/util/Calendar", "computeFields", "()V", () => undefined);
  runtime.registerNative("java/util/Calendar", "computeTime", "()V", () => undefined);

  interface CalendarState {
    time: number;
    offset: number; // 分钟
  }
  const calendarOf = (runtime_: Runtime, handle: number): CalendarState =>
    runtime_.hostAt<CalendarState>(handle);
  const initialCalendar = (runtime_: Runtime, offset: number): number => {
    const handle = runtime_.allocateObject("java/util/Calendar");
    runtime_.setHost(handle, { time: runtime_.now(), offset });
    return handle;
  };
  runtime.registerNative("java/util/Calendar", "getInstance", "()Ljava/util/Calendar;", (runtime_) =>
    initialCalendar(runtime_, 0),
  );
  runtime.registerNative(
    "java/util/Calendar",
    "getInstance",
    "(Ljava/util/TimeZone;)Ljava/util/Calendar;",
    (runtime_, args) => initialCalendar(runtime_, zoneOf(runtime_, args[0]).offset),
  );

  /** 把“墙上时间”的 UTC 字段转成 epoch。 */
  const wallTime = (
    year: number,
    month: number,
    day: number,
    hour: number,
    minute: number,
    second: number,
    ms: number,
    offset: number,
  ): number =>
    Date.UTC(year, month, day, hour, minute, second, ms) - offset * 60_000;

  runtime.registerNative("java/util/Calendar", "get", "(I)I", (runtime_, args) => {
    const state = calendarOf(runtime_, args[0]);
    const d = new Date(state.time + state.offset * 60_000);
    const year = d.getUTCFullYear();
    switch (args[1]) {
      case 0: return 1; // ERA
      case 1: return year;
      case 2: return d.getUTCMonth();
      case 3: {
        const start = Date.UTC(year, 0, 1);
        return Math.floor((Date.UTC(year, d.getUTCMonth(), d.getUTCDate()) - start) / DAY_MS / 7) + 1;
      }
      case 4: return Math.floor((d.getUTCDate() - 1) / 7) + 1;
      case 5: return d.getUTCDate();
      case 6:
        return Math.floor(
          (Date.UTC(year, d.getUTCMonth(), d.getUTCDate()) - Date.UTC(year, 0, 1)) / DAY_MS,
        ) + 1;
      case 7: return d.getUTCDay() + 1;
      case 8: return Math.floor((d.getUTCDate() - 1) / 7) + 1;
      case 9: return d.getUTCHours() < 12 ? 0 : 1;
      case 10: return d.getUTCHours() % 12;
      case 11: return d.getUTCHours();
      case 12: return d.getUTCMinutes();
      case 13: return d.getUTCSeconds();
      case 14: return d.getUTCMilliseconds();
      case 15: return state.offset * 60_000;
      case 16: return 0;
      default: return 0;
    }
  });
  runtime.registerNative("java/util/Calendar", "set", "(II)V", (runtime_, args) => {
    const state = calendarOf(runtime_, args[0]);
    const d = new Date(state.time + state.offset * 60_000);
    let year = d.getUTCFullYear();
    let month = d.getUTCMonth();
    let day = d.getUTCDate();
    let hour = d.getUTCHours();
    let minute = d.getUTCMinutes();
    let second = d.getUTCSeconds();
    let ms = d.getUTCMilliseconds();
    switch (args[1]) {
      case 1: year = args[2]; break;
      case 2: month = args[2]; break;
      case 5: day = args[2]; break;
      case 11: hour = args[2]; break;
      case 12: minute = args[2]; break;
      case 13: second = args[2]; break;
      case 14: ms = args[2]; break;
      default: break;
    }
    state.time = wallTime(year, month, day, hour, minute, second, ms, state.offset);
    return undefined;
  });
  runtime.registerNative("java/util/Calendar", "add", "(II)V", (runtime_, args) => {
    const state = calendarOf(runtime_, args[0]);
    const d = new Date(state.time + state.offset * 60_000);
    switch (args[1]) {
      case 1: d.setUTCFullYear(d.getUTCFullYear() + args[2]); break;
      case 2: d.setUTCMonth(d.getUTCMonth() + args[2]); break;
      case 5:
      case 7: d.setUTCDate(d.getUTCDate() + args[2]); break;
      case 10:
      case 11: d.setUTCHours(d.getUTCHours() + args[2]); break;
      case 12: d.setUTCMinutes(d.getUTCMinutes() + args[2]); break;
      case 13: d.setUTCSeconds(d.getUTCSeconds() + args[2]); break;
      case 14: d.setUTCMilliseconds(d.getUTCMilliseconds() + args[2]); break;
      default: break;
    }
    state.time = d.getTime();
    return undefined;
  });
  runtime.registerNative("java/util/Calendar", "getTime", "()Ljava/util/Date;", (runtime_, args) =>
    allocateDate(runtime_, calendarOf(runtime_, args[0]).time),
  );
  /** 从 Calendar 或 Date 参数取毫秒数（`after`/`before` 的形参类型是 Object）。 */
  const calendarTime = (runtime_: Runtime, handle: number): number =>
    runtime_.classNameOf(handle) === "java/util/Date"
      ? dateTime(runtime_, handle)
      : calendarOf(runtime_, handle).time;

  // 毫秒数直接读写，省掉一轮 Date 对象分配——`Calendar.after/before` 会频繁用到
  runtime.registerNative("java/util/Calendar", "getTimeInMillis", "()J", (_runtime, args) =>
    calendarOf(_runtime, args[0]).time,
  );
  runtime.registerNative("java/util/Calendar", "setTimeInMillis", "(J)V", (runtime_, args) => {
    calendarOf(runtime_, args[0]).time = args[1] * 4294967296 + (args[2] >>> 0);
    return undefined;
  });
  runtime.registerNative("java/util/Calendar", "after", "(Ljava/lang/Object;)Z", (runtime_, args) => {
    const other = calendarTime(runtime_, args[1]);
    return calendarOf(runtime_, args[0]).time > other ? 1 : 0;
  });
  runtime.registerNative("java/util/Calendar", "before", "(Ljava/lang/Object;)Z", (runtime_, args) => {
    const other = calendarTime(runtime_, args[1]);
    return calendarOf(runtime_, args[0]).time < other ? 1 : 0;
  });

  runtime.registerNative("java/util/Calendar", "setTime", "(Ljava/util/Date;)V", (runtime_, args) => {
    calendarOf(runtime_, args[0]).time = dateTime(runtime_, args[1]);
    return undefined;
  });
  runtime.registerNative(
    "java/util/Calendar",
    "getTimeZone",
    "()Ljava/util/TimeZone;",
    (runtime_, args) => {
      const state = calendarOf(runtime_, args[0]);
      return makeZone(runtime_, state.offset === 480 ? "Asia/Shanghai" : "UTC");
    },
  );
  runtime.registerNative("java/util/Calendar", "setTimeZone", "(Ljava/util/TimeZone;)V", (runtime_, args) => {
    calendarOf(runtime_, args[0]).offset = zoneOf(runtime_, args[1]).offset;
    return undefined;
  });
  runtime.registerNative("java/util/Calendar", "equals", "(Ljava/lang/Object;)Z", (runtime_, args) => {
    const other = args[1];
    if (other === 0) return 0;
    if (runtime_.classNameOf(other) !== "java/util/Calendar") return 0;
    return calendarOf(runtime_, args[0]).time === calendarOf(runtime_, other).time ? 1 : 0;
  });

  // 无参构造：规范只要求「与其它 Random 实例区分开」，用时钟与一个递增计数器混合。
  let uniquifier = 0;
  runtime.registerNative("java/util/Random", "<init>", "()V", (runtime_, args) => {
    uniquifier = (uniquifier + 1) % 100000;
    seedOf(runtime_, args[0], Date.now() * 1000 + uniquifier);
    return undefined;
  });
  runtime.registerNative("java/util/Random", "<init>", "(J)V", (runtime_, args) => {
    // long 占两个槽：只读 args[1] 会把种子当成高 32 位（通常是 0），
    // 于是 new Random(42L) 实际种的是 0——序列与真机完全不同。
    seedOf(runtime_, args[0], longArgAt(args, 1));
    return undefined;
  });
  runtime.registerNative("java/util/Random", "setSeed", "(J)V", (runtime_, args) => {
    seedOf(runtime_, args[0], longArgAt(args, 1));
    return undefined;
  });
  runtime.registerNative("java/util/Random", "nextInt", "()I", (runtime_, args) =>
    nextBits(randomOf(runtime_, args[0]), 32) | 0,
  );
  // 规范：next(bits) 是 protected 的，返回高 bits 位；沿用同一条 LCG
  runtime.registerNative("java/util/Random", "next", "(I)I", (runtime_, args) => {
    const bits = args[1];
    if (bits < 1 || bits > 32) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `Random.next 位数越界：${bits}`);
    }
    return nextBits(randomOf(runtime_, args[0]), bits) | 0;
  });
  runtime.registerNative("java/util/Random", "nextLong", "()J", (runtime_, args) => {
    const state = randomOf(runtime_, args[0]);
    // 规范实现：(long)next(32) << 32 + next(32)
    return Number(BigInt(nextBits(state, 32)) << 32n) + nextBits(state, 32);
  });
  runtime.registerNative("java/util/Random", "nextFloat", "()F", (runtime_, args) =>
    // 规范实现：next(24) / 2^24，取值 [0, 1)
    nextBits(randomOf(runtime_, args[0]), 24) / 16777216,
  );
  runtime.registerNative("java/util/Random", "nextDouble", "()D", (runtime_, args) => {
    const state = randomOf(runtime_, args[0]);
    // 规范实现：((next(26) << 27) + next(27)) / 2^53
    const high = BigInt(nextBits(state, 26)) << 27n;
    const low = BigInt(nextBits(state, 27));
    return Number(high + low) / 9007199254740992;
  });

  runtime.registerNative("java/util/Random", "nextInt", "(I)I", (runtime_, args) => {
    const bound = args[1];
    if (bound <= 0) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `Random.nextInt 参数必须为正：${bound}`);
    }
    const state = randomOf(runtime_, args[0]);
    // 2 的幂走规范里的快速路径：((n * next(31)) >> 31)
    if ((bound & -bound) === bound) {
      return Math.floor((bound * nextBits(state, 31)) / 2147483648);
    }
    let bits = 0;
    let value = 0;
    do {
      bits = nextBits(state, 31);
      value = bits % bound;
    } while (bits - value + (bound - 1) > 2147483647);
    return value;
  });
}
