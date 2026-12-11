import {
  type ClassFile,
  type ExceptionHandler,
  type MethodInfo,
} from "./ClassFile.ts";
import type { HeapArray, Runtime } from "./Runtime.ts";

/**
 * 单帧字节码预算：调度器每拍最多让解释器执行这么多条字节码。
 * 预算耗尽即挂起当前线程、让出给宿主或其他线程（ADR-0003 / ADR-0004）。
 */
export const INSTRUCTION_BUDGET = 10_000;

/** 单次 `invokeStatic` 的步数上限，防止测试里的死循环卡死进程。 */
const MAX_STEPS = 1_000_000;

interface Frame {
  readonly classFile: ClassFile;
  readonly method: MethodInfo;
  readonly code: Uint8Array;
  readonly view: DataView;
  readonly locals: number[];
  readonly stack: number[];
  /** 调用方 invoke 指令的 pc；异常向上传播时用来在调用方查异常表。 */
  readonly callerPc: number | undefined;
  pc: number;
}

/**
 * 字节码解释器（M1.3 起步版）。
 *
 * 只实现首批目标所需的整数子集：常量、局部变量、整数算术、分支/switch、
 * 静态字段与 `invokestatic`。Java 方法调用不递归进 JS 栈——每次调用压入
 * 一个新的显式帧（ADR-0003），`return` 只负责弹帧。
 *
 * 对象、数组、异常、虚分派、`jsr/ret` 都还没有；遇到时抛错并指出方法。
 */
export class Interpreter {
  readonly runtime: Runtime;
  private readonly frames: Frame[] = [];
  private readonly initialized = new Set<string>();
  private lastReturn: number | undefined;

  constructor(runtime: Runtime) {
    this.runtime = runtime;
  }

  /** 当前显式调用栈深度（测试与调度器用）。 */
  get callDepth(): number {
    return this.frames.length;
  }

  /**
   * 从静态方法入口开始执行，直到调用栈清空；返回 `int` / 引用返回值。
   * 这是给测试与「单帧跑完」场景用的同步入口；宿主调度会用 `step()`。
   */
  invokeStatic(
    className: string,
    methodName: string,
    descriptor: string,
    args: readonly number[] = [],
  ): number | undefined {
    if (this.frames.length !== 0) {
      throw new Error("invokeStatic 只能在调用栈为空时使用");
    }

    const classFile = this.runtime.requireClass(className);
    this.ensureInitialized(classFile);

    const method = findMethod(classFile, methodName, descriptor);
    const expected = argumentSlots(descriptor);
    if (args.length !== expected) {
      throw new Error(
        `参数个数不符：${className}.${methodName}${descriptor} 需要 ${expected}，收到 ${args.length}`,
      );
    }

    this.lastReturn = undefined;
    this.pushFrame(classFile, method, args);
    this.runToDepth(0);
    return this.lastReturn;
  }

  /**
   * 从某个对象的实例方法入口开始执行（宿主调 MIDlet/Canvas 的入口）。
   * 与 `invokeStatic` 一样要求调用栈为空。
   */
  invokeVirtual(
    handle: number,
    methodName: string,
    descriptor: string,
    args: readonly number[] = [],
  ): number | undefined {
    if (this.frames.length !== 0) {
      throw new Error("invokeVirtual 只能在调用栈为空时使用");
    }

    const classFile = this.runtime.requireClass(this.runtime.classNameOf(handle));
    const target = this.findVirtual(classFile, methodName, descriptor);
    const expected = argumentSlots(descriptor);
    if (args.length !== expected) {
      throw new Error(
        `参数个数不符：${classFile.name}.${methodName}${descriptor} 需要 ${expected}，收到 ${args.length}`,
      );
    }

    this.lastReturn = undefined;
    this.pushFrame(target.classFile, target.method, [handle, ...args], 0);
    this.runToDepth(0);
    return this.lastReturn;
  }

  /** 分配对象并调用构造器，返回对象句柄（宿主创建 MIDlet 用）。 */
  newInstance(
    className: string,
    descriptor: string,
    args: readonly number[] = [],
  ): number {
    if (this.frames.length !== 0) {
      throw new Error("newInstance 只能在调用栈为空时使用");
    }

    const classFile = this.runtime.requireClass(className);
    this.ensureInitialized(classFile);
    const method = findMethod(classFile, "<init>", descriptor);
    const expected = argumentSlots(descriptor) + 1;
    if (args.length + 1 !== expected) {
      throw new Error(
        `参数个数不符：${classFile.name}.<init>${descriptor} 需要 ${expected - 1}，收到 ${args.length}`,
      );
    }

    const handle = this.runtime.allocateObject(classFile.name);
    this.pushFrame(classFile, method, [handle, ...args], 0);
    this.runToDepth(0);
    return handle;
  }

  /** 执行最多 `budget` 条字节码，返回实际执行条数。调用栈为空时返回 0。 */
  step(budget: number = INSTRUCTION_BUDGET): number {
    let executed = 0;
    while (this.frames.length > 0 && executed < budget) {
      this.executeOne();
      executed += 1;
    }
    return executed;
  }

  // ---------------------------------------------------------------------------
  // 帧管理
  // ---------------------------------------------------------------------------

  private pushFrame(
    classFile: ClassFile,
    method: MethodInfo,
    args: readonly number[],
    callerPc?: number,
  ): void {
    const codeInfo = method.code;
    if (!codeInfo) {
      throw new Error(`方法没有字节码：${classFile.name}.${method.name}${method.descriptor}`);
    }

    const locals = new Array<number>(Math.max(codeInfo.maxLocals, args.length)).fill(0);
    for (let i = 0; i < args.length; i += 1) {
      locals[i] = args[i] | 0;
    }

    this.frames.push({
      classFile,
      method,
      code: codeInfo.code,
      view: new DataView(
        codeInfo.code.buffer,
        codeInfo.code.byteOffset,
        codeInfo.code.byteLength,
      ),
      locals,
      stack: [],
      callerPc,
      pc: 0,
    });
  }

  private finishFrame(value: number | undefined): void {
    this.frames.pop();
    const caller = this.frames.at(-1);
    if (caller) {
      if (value !== undefined) {
        caller.stack.push(value);
      }
    } else {
      this.lastReturn = value;
    }
  }

  private runToDepth(depth: number): void {
    let steps = 0;
    while (this.frames.length > depth) {
      this.executeOne();
      steps += 1;
      if (steps > MAX_STEPS) {
        throw new Error("执行步数超限：可能存在死循环");
      }
    }
  }

  private ensureInitialized(classFile: ClassFile): void {
    if (this.initialized.has(classFile.name)) return;

    // 先标记，避免 <clinit> 递归初始化自身。
    this.initialized.add(classFile.name);
    const clinit = classFile.methods.find(
      (method) => method.name === "<clinit>" && method.descriptor === "()V",
    );
    if (clinit?.code) {
      const depth = this.frames.length;
      this.pushFrame(classFile, clinit, []);
      this.runToDepth(depth);
    }
  }

  // ---------------------------------------------------------------------------
  // 指令
  // ---------------------------------------------------------------------------

  private executeOne(): void {
    const frame = this.frames.at(-1);
    if (!frame) throw new Error("没有可执行帧");

    const { code, view, stack, locals } = frame;
    const pc = frame.pc;
    const opcode = code[pc];

    switch (opcode) {
      case 0x00: // nop
        frame.pc = pc + 1;
        return;

      case 0x01: // aconst_null
        stack.push(0);
        frame.pc = pc + 1;
        return;

      case 0x02:
      case 0x03:
      case 0x04:
      case 0x05:
      case 0x06:
      case 0x07:
      case 0x08: // iconst_m1..5
        stack.push(opcode - 0x03);
        frame.pc = pc + 1;
        return;

      case 0x10: // bipush
        stack.push((code[pc + 1] << 24) >> 24);
        frame.pc = pc + 2;
        return;

      case 0x11: // sipush
        stack.push(view.getInt16(pc + 1));
        frame.pc = pc + 3;
        return;

      case 0x12: { // ldc
        stack.push(this.loadConstant(frame, code[pc + 1]));
        frame.pc = pc + 2;
        return;
      }

      case 0x13: { // ldc_w
        stack.push(this.loadConstant(frame, (code[pc + 1] << 8) | code[pc + 2]));
        frame.pc = pc + 3;
        return;
      }

      case 0x15: // iload
        stack.push(locals[code[pc + 1]]);
        frame.pc = pc + 2;
        return;

      case 0x19: // aload（引用在我们的模型里也是数字句柄）
        stack.push(locals[code[pc + 1]]);
        frame.pc = pc + 2;
        return;

      case 0x1a:
      case 0x1b:
      case 0x1c:
      case 0x1d: // iload_0..3
        stack.push(locals[opcode - 0x1a]);
        frame.pc = pc + 1;
        return;

      case 0x2a:
      case 0x2b:
      case 0x2c:
      case 0x2d: // aload_0..3
        stack.push(locals[opcode - 0x2a]);
        frame.pc = pc + 1;
        return;

      case 0x36: // istore
        locals[code[pc + 1]] = stack.pop() ?? 0;
        frame.pc = pc + 2;
        return;

      case 0x3a: // astore
        locals[code[pc + 1]] = stack.pop() ?? 0;
        frame.pc = pc + 2;
        return;

      case 0x3b:
      case 0x3c:
      case 0x3d:
      case 0x3e: // istore_0..3
        locals[opcode - 0x3b] = stack.pop() ?? 0;
        frame.pc = pc + 1;
        return;

      case 0x4b:
      case 0x4c:
      case 0x4d:
      case 0x4e: // astore_0..3
        locals[opcode - 0x4b] = stack.pop() ?? 0;
        frame.pc = pc + 1;
        return;

      case 0x57: // pop
        stack.pop();
        frame.pc = pc + 1;
        return;

      case 0x58: // pop2（本模型里 int 都是单槽；按单槽处理）
        stack.pop();
        stack.pop();
        frame.pc = pc + 1;
        return;

      case 0x59: // dup
        stack.push(stack[stack.length - 1]);
        frame.pc = pc + 1;
        return;

      case 0x60: { // iadd
        const b = stack.pop() ?? 0;
        const a = stack.pop() ?? 0;
        stack.push((a + b) | 0);
        frame.pc = pc + 1;
        return;
      }

      case 0x64: { // isub
        const b = stack.pop() ?? 0;
        const a = stack.pop() ?? 0;
        stack.push((a - b) | 0);
        frame.pc = pc + 1;
        return;
      }

      case 0x68: { // imul
        const b = stack.pop() ?? 0;
        const a = stack.pop() ?? 0;
        stack.push(Math.imul(a, b));
        frame.pc = pc + 1;
        return;
      }

      case 0x6c: { // idiv
        const b = stack.pop() ?? 0;
        const a = stack.pop() ?? 0;
        if (b === 0) throw new Error(this.context(frame, "算术异常：除数为 0"));
        stack.push((a / b) | 0);
        frame.pc = pc + 1;
        return;
      }

      case 0x70: { // irem
        const b = stack.pop() ?? 0;
        const a = stack.pop() ?? 0;
        if (b === 0) throw new Error(this.context(frame, "算术异常：除数为 0"));
        stack.push((a % b) | 0);
        frame.pc = pc + 1;
        return;
      }

      case 0x74: { // ineg
        const value = stack.pop() ?? 0;
        stack.push((-value) | 0);
        frame.pc = pc + 1;
        return;
      }

      case 0x84: { // iinc
        const index = code[pc + 1];
        const delta = (code[pc + 2] << 24) >> 24;
        locals[index] = (locals[index] + delta) | 0;
        frame.pc = pc + 3;
        return;
      }

      case 0x99:
      case 0x9a:
      case 0x9b:
      case 0x9c:
      case 0x9d:
      case 0x9e: { // ifeq..ifle
        const value = stack.pop() ?? 0;
        const offset = view.getInt16(pc + 1);
        frame.pc = this.testIf(opcode, value) ? pc + offset : pc + 3;
        return;
      }

      case 0x9f:
      case 0xa0:
      case 0xa1:
      case 0xa2:
      case 0xa3:
      case 0xa4: { // if_icmpeq..if_icmple
        const b = stack.pop() ?? 0;
        const a = stack.pop() ?? 0;
        const offset = view.getInt16(pc + 1);
        frame.pc = this.testIfInt(opcode, a, b) ? pc + offset : pc + 3;
        return;
      }

      case 0xa5:
      case 0xa6: { // if_acmpeq / if_acmpne
        const b = stack.pop() ?? 0;
        const a = stack.pop() ?? 0;
        const offset = view.getInt16(pc + 1);
        const equal = a === b;
        frame.pc = (opcode === 0xa5 ? equal : !equal) ? pc + offset : pc + 3;
        return;
      }

      case 0xc6:
      case 0xc7: { // ifnull / ifnonnull
        const reference = stack.pop() ?? 0;
        const offset = view.getInt16(pc + 1);
        const isNull = reference === 0;
        frame.pc = (opcode === 0xc6 ? isNull : !isNull) ? pc + offset : pc + 3;
        return;
      }

      case 0xa7: { // goto
        frame.pc = pc + view.getInt16(pc + 1);
        return;
      }

      case 0xaa: { // tableswitch
        const base = pc + 1 + ((4 - ((pc + 1) % 4)) % 4);
        const defaultOffset = view.getInt32(base);
        const low = view.getInt32(base + 4);
        const high = view.getInt32(base + 8);
        const key = stack.pop() ?? 0;
        const target =
          key >= low && key <= high
            ? view.getInt32(base + 12 + (key - low) * 4)
            : defaultOffset;
        frame.pc = pc + target;
        return;
      }

      case 0xab: { // lookupswitch
        const base = pc + 1 + ((4 - ((pc + 1) % 4)) % 4);
        const defaultOffset = view.getInt32(base);
        const pairs = view.getInt32(base + 4);
        const key = stack.pop() ?? 0;
        let target = defaultOffset;
        for (let i = 0; i < pairs; i += 1) {
          const match = view.getInt32(base + 8 + i * 8);
          if (match === key) {
            target = view.getInt32(base + 12 + i * 8);
            break;
          }
        }
        frame.pc = pc + target;
        return;
      }

      case 0xb2: { // getstatic
        const index = (code[pc + 1] << 8) | code[pc + 2];
        const field = this.resolveField(frame, index);
        this.ensureInitialized(this.runtime.requireClass(field.className));
        stack.push(this.runtime.getStatic(field.key));
        frame.pc = pc + 3;
        return;
      }

      case 0xb3: { // putstatic
        const index = (code[pc + 1] << 8) | code[pc + 2];
        const field = this.resolveField(frame, index);
        this.ensureInitialized(this.runtime.requireClass(field.className));
        this.runtime.setStatic(field.key, stack.pop() ?? 0);
        frame.pc = pc + 3;
        return;
      }

      case 0xb4: { // getfield
        const index = (code[pc + 1] << 8) | code[pc + 2];
        const field = this.resolveField(frame, index);
        const receiver = stack.pop() ?? 0;
        if (receiver === 0) {
          throw new Error(this.context(frame, "空指针：getfield"));
        }
        stack.push(this.runtime.getField(receiver, `${field.name}:${field.descriptor}`));
        frame.pc = pc + 3;
        return;
      }

      case 0xb5: { // putfield
        const index = (code[pc + 1] << 8) | code[pc + 2];
        const field = this.resolveField(frame, index);
        const value = stack.pop() ?? 0;
        const receiver = stack.pop() ?? 0;
        if (receiver === 0) {
          throw new Error(this.context(frame, "空指针：putfield"));
        }
        this.runtime.setField(receiver, `${field.name}:${field.descriptor}`, value);
        frame.pc = pc + 3;
        return;
      }

      case 0xb8: { // invokestatic
        const index = (code[pc + 1] << 8) | code[pc + 2];
        const { className, name, descriptor } = this.resolveMethodRef(frame, index);

        const classFile = this.runtime.requireClass(className);
        this.ensureInitialized(classFile);
        const method = findMethod(classFile, name, descriptor);
        if ((method.access & 0x0008) === 0) {
          throw new Error(this.context(frame, `调用非静态方法：${className}.${name}${descriptor}`));
        }

        const slots = argumentSlots(descriptor);
        const args: number[] = [];
        for (let i = 0; i < slots; i += 1) {
          args.push(stack.pop() ?? 0);
        }
        args.reverse();

        frame.pc = pc + 3;
        if (this.runtime.isNative(method)) {
          const result = this.runtime.invokeNative(className, name, descriptor, args);
          if (result !== undefined) stack.push(result);
          return;
        }
        this.pushFrame(classFile, method, args, pc);
        return;
      }

      case 0xb7: { // invokespecial
        const index = (code[pc + 1] << 8) | code[pc + 2];
        const { className, name, descriptor } = this.resolveMethodRef(frame, index);

        const slots = argumentSlots(descriptor);
        const args = new Array<number>(slots + 1).fill(0);
        for (let i = slots; i >= 1; i -= 1) args[i] = stack.pop() ?? 0;
        args[0] = stack.pop() ?? 0;
        frame.pc = pc + 3;

        if (args[0] === 0) {
          throw new Error(this.context(frame, "空指针：invokespecial"));
        }

        const classFile = this.runtime.requireClass(className);
        this.ensureInitialized(classFile);
        const method = findMethod(classFile, name, descriptor);
        if (this.runtime.isNative(method)) {
          const result = this.runtime.invokeNative(className, name, descriptor, args);
          if (result !== undefined) stack.push(result);
          return;
        }
        this.pushFrame(classFile, method, args, pc);
        return;
      }

      case 0xb6: { // invokevirtual
        const index = (code[pc + 1] << 8) | code[pc + 2];
        const { name, descriptor } = this.resolveMethodRef(frame, index);

        const slots = argumentSlots(descriptor);
        const args = new Array<number>(slots + 1).fill(0);
        for (let i = slots; i >= 1; i -= 1) args[i] = stack.pop() ?? 0;
        args[0] = stack.pop() ?? 0;
        frame.pc = pc + 3;

        if (args[0] === 0) {
          throw new Error(this.context(frame, "空指针：invokevirtual"));
        }

        const receiverClass = this.runtime.requireClass(this.runtime.classNameOf(args[0]));
        const target = this.findVirtual(receiverClass, name, descriptor);
        if (this.runtime.isNative(target.method)) {
          const result = this.runtime.invokeNative(
            target.classFile.name,
            name,
            descriptor,
            args,
          );
          if (result !== undefined) stack.push(result);
          return;
        }
        this.pushFrame(target.classFile, target.method, args, pc);
        return;
      }

      case 0xb9: { // invokeinterface
        const index = (code[pc + 1] << 8) | code[pc + 2];
        const { name, descriptor } = this.resolveMethodRef(frame, index);

        const slots = argumentSlots(descriptor);
        const args = new Array<number>(slots + 1).fill(0);
        for (let i = slots; i >= 1; i -= 1) args[i] = stack.pop() ?? 0;
        args[0] = stack.pop() ?? 0;
        frame.pc = pc + 5;

        if (args[0] === 0) {
          throw new Error(this.context(frame, "空指针：invokeinterface"));
        }

        const receiverClass = this.runtime.requireClass(this.runtime.classNameOf(args[0]));
        const target = this.findVirtual(receiverClass, name, descriptor);
        if (this.runtime.isNative(target.method)) {
          const result = this.runtime.invokeNative(
            target.classFile.name,
            name,
            descriptor,
            args,
          );
          if (result !== undefined) stack.push(result);
          return;
        }
        this.pushFrame(target.classFile, target.method, args, pc);
        return;
      }

      case 0xbb: { // new
        const index = (code[pc + 1] << 8) | code[pc + 2];
        const className = frame.classFile.constantPool.className(index);
        const classFile = this.runtime.requireClass(className);
        this.ensureInitialized(classFile);
        stack.push(
          className === "java/lang/String"
            ? this.runtime.allocateString("")
            : this.runtime.allocateObject(className),
        );
        frame.pc = pc + 3;
        return;
      }

      case 0xbc: { // newarray
        const atype = code[pc + 1];
        const length = stack.pop() ?? 0;
        if (length < 0) {
          throw new Error(this.context(frame, `负数数组长度：${length}`));
        }
        stack.push(this.runtime.allocateArray(arrayElementType(atype), length));
        frame.pc = pc + 2;
        return;
      }

      case 0xbd: { // anewarray
        const index = (code[pc + 1] << 8) | code[pc + 2];
        const className = frame.classFile.constantPool.className(index);
        const length = stack.pop() ?? 0;
        if (length < 0) {
          throw new Error(this.context(frame, `负数数组长度：${length}`));
        }
        stack.push(this.runtime.allocateArray(`L${className};`, length));
        frame.pc = pc + 3;
        return;
      }

      case 0xbe: { // arraylength
        const reference = stack.pop() ?? 0;
        if (reference === 0) {
          throw new Error(this.context(frame, "空指针：arraylength"));
        }
        stack.push(this.runtime.arrayAt(reference).values.length);
        frame.pc = pc + 1;
        return;
      }

      case 0x2e: // iaload
      case 0x32: // aaload
      case 0x33: // baload
      case 0x34: // caload
      case 0x35: { // saload
        const index = stack.pop() ?? 0;
        const reference = stack.pop() ?? 0;
        const array = this.arrayElement(frame, reference, index);
        stack.push(array.values[index] ?? 0);
        frame.pc = pc + 1;
        return;
      }

      case 0x4f: // iastore
      case 0x53: // aastore
      case 0x54: // bastore
      case 0x55: // castore
      case 0x56: { // sastore
        const value = stack.pop() ?? 0;
        const index = stack.pop() ?? 0;
        const reference = stack.pop() ?? 0;
        const array = this.arrayElement(frame, reference, index);
        array.values[index] = value | 0;
        frame.pc = pc + 1;
        return;
      }

      case 0xc0: { // checkcast
        const index = (code[pc + 1] << 8) | code[pc + 2];
        const target = frame.classFile.constantPool.className(index);
        const reference = stack.pop() ?? 0;
        if (reference !== 0 && !this.isAssignable(this.runtime.classNameOf(reference), target)) {
          throw new Error(this.context(frame, `类型转换失败：${this.runtime.classNameOf(reference)} → ${target}`));
        }
        stack.push(reference);
        frame.pc = pc + 3;
        return;
      }

      case 0xc1: { // instanceof
        const index = (code[pc + 1] << 8) | code[pc + 2];
        const target = frame.classFile.constantPool.className(index);
        const reference = stack.pop() ?? 0;
        stack.push(
          reference !== 0 && this.isAssignable(this.runtime.classNameOf(reference), target) ? 1 : 0,
        );
        frame.pc = pc + 3;
        return;
      }

      case 0xbf: { // athrow
        const reference = stack.pop() ?? 0;
        if (reference === 0) {
          throw new Error(this.context(frame, "空指针：athrow"));
        }
        this.throwException(reference, frame.pc);
        return;
      }

      case 0xac: // ireturn
      case 0xb0: { // areturn
        this.finishFrame(stack.pop() ?? 0);
        return;
      }

      case 0xb1: // return
        this.finishFrame(undefined);
        return;

      case 0xa8: // jsr
      case 0xa9: // ret
      case 0xc9: // jsr_w
        throw new Error(
          this.context(frame, `不支持子程序调用（jsr/ret，操作码 0x${opcode.toString(16)}）`),
        );

      default:
        throw new Error(
          this.context(frame, `不支持的操作码 0x${opcode.toString(16)}`),
        );
    }
  }

  // ---------------------------------------------------------------------------
  // 辅助
  // ---------------------------------------------------------------------------

  private loadConstant(frame: Frame, index: number): number {
    const entry = frame.classFile.constantPool.entry(index);
    if (entry.tag === 3 && entry.value !== undefined) {
      return entry.value | 0;
    }
    if (entry.tag === 8 && entry.stringIndex !== undefined) {
      return this.runtime.internString(frame.classFile.constantPool.utf8(entry.stringIndex));
    }
    if (entry.tag === 5 || entry.tag === 6) {
      throw new Error(this.context(frame, "M1 暂不支持 long / double 常量"));
    }
    throw new Error(
      this.context(frame, `ldc 暂不支持常量池 tag ${entry.tag}`),
    );
  }

  private resolveField(
    frame: Frame,
    index: number,
  ): { className: string; name: string; descriptor: string; key: string } {
    const pool = frame.classFile.constantPool;
    const entry = pool.entry(index);
    if (entry.tag !== 9 || entry.classIndex === undefined || entry.nameAndTypeIndex === undefined) {
      throw new Error(this.context(frame, `常量池 ${index} 不是 Fieldref`));
    }
    const className = pool.className(entry.classIndex);
    const nameAndType = pool.entry(entry.nameAndTypeIndex);
    const name = pool.utf8(nameAndType.nameIndex ?? 0);
    const descriptor = pool.utf8(nameAndType.nameAndTypeIndex ?? 0);
    return {
      className,
      name,
      descriptor,
      key: this.runtime.staticKey(className, name, descriptor),
    };
  }

  private resolveMethodRef(
    frame: Frame,
    index: number,
  ): { className: string; name: string; descriptor: string } {
    const pool = frame.classFile.constantPool;
    const entry = pool.entry(index);
    if (
      (entry.tag !== 10 && entry.tag !== 11) ||
      entry.classIndex === undefined ||
      entry.nameAndTypeIndex === undefined
    ) {
      throw new Error(this.context(frame, `常量池 ${index} 不是方法引用`));
    }
    const className = pool.className(entry.classIndex);
    const nameAndType = pool.entry(entry.nameAndTypeIndex);
    const name = pool.utf8(nameAndType.nameIndex ?? 0);
    const descriptor = pool.utf8(nameAndType.nameAndTypeIndex ?? 0);
    return { className, name, descriptor };
  }

  private throwException(reference: number, pc: number): void {
    const exceptionClass = this.runtime.classNameOf(reference);

    let searchFrame: Frame | undefined = this.frames.at(-1);
    let searchPc = pc;

    while (searchFrame) {
      const handler = this.findHandler(searchFrame, searchPc, exceptionClass);
      if (handler) {
        searchFrame.stack.length = 0;
        searchFrame.stack.push(reference);
        searchFrame.pc = handler.handlerPc;
        return;
      }

      const callerPc = searchFrame.callerPc;
      this.frames.pop();
      searchFrame = this.frames.at(-1);
      if (searchFrame) {
        searchPc = callerPc ?? searchFrame.pc;
      }
    }

    throw new Error(`未捕获异常：${exceptionClass}`);
  }

  private findHandler(
    frame: Frame,
    pc: number,
    exceptionClass: string,
  ): ExceptionHandler | undefined {
    const exceptionTable = frame.method.code?.exceptionTable ?? [];
    return exceptionTable.find((handler) => {
      if (pc < handler.startPc || pc >= handler.endPc) return false;
      if (handler.catchType === 0) return true;
      const catchClass = frame.classFile.constantPool.className(handler.catchType);
      return this.isAssignable(exceptionClass, catchClass);
    });
  }

  private findVirtual(
    classFile: ClassFile,
    name: string,
    descriptor: string,
  ): { classFile: ClassFile; method: MethodInfo } {
    let current: ClassFile | undefined = classFile;
    while (current) {
      const method = current.methods.find(
        (candidate) => candidate.name === name && candidate.descriptor === descriptor,
      );
      if (method) return { classFile: current, method };
      current = current.superName ? this.runtime.getClass(current.superName) : undefined;
    }
    throw new Error(`找不到虚方法：${classFile.name}.${name}${descriptor}`);
  }

  private arrayElement(frame: Frame, reference: number, index: number): HeapArray {
    if (reference === 0) {
      throw new Error(this.context(frame, "空指针：数组访问"));
    }
    const array = this.runtime.arrayAt(reference);
    if (!Number.isInteger(index) || index < 0 || index >= array.values.length) {
      throw new Error(this.context(frame, `数组越界：${index} / ${array.values.length}`));
    }
    return array;
  }

  private isAssignable(actual: string, target: string): boolean {
    if (actual === target) return true;
    if (actual.startsWith("[") || target.startsWith("[")) return false;

    let current = this.runtime.getClass(actual);
    while (current?.superName) {
      if (current.superName === target) return true;
      current = this.runtime.getClass(current.superName);
    }
    return false;
  }

  private testIf(opcode: number, value: number): boolean {
    switch (opcode) {
      case 0x99: return value === 0;
      case 0x9a: return value !== 0;
      case 0x9b: return value < 0;
      case 0x9c: return value >= 0;
      case 0x9d: return value > 0;
      default: return value <= 0;
    }
  }

  private testIfInt(opcode: number, a: number, b: number): boolean {
    switch (opcode) {
      case 0x9f: return a === b;
      case 0xa0: return a !== b;
      case 0xa1: return a < b;
      case 0xa2: return a >= b;
      case 0xa3: return a > b;
      default: return a <= b;
    }
  }

  private context(frame: Frame, message: string): string {
    return `${message}（${frame.classFile.name}.${frame.method.name}${frame.method.descriptor} pc=${frame.pc}）`;
  }
}

function findMethod(
  classFile: ClassFile,
  name: string,
  descriptor: string,
): MethodInfo {
  const method = classFile.methods.find(
    (candidate) => candidate.name === name && candidate.descriptor === descriptor,
  );
  if (!method) {
    throw new Error(`找不到方法：${classFile.name}.${name}${descriptor}`);
  }
  return method;
}

/** 参数占的局部变量槽数（long/double 为 2；本模型只支持 int/引用）。 */
function argumentSlots(descriptor: string): number {
  if (!descriptor.startsWith("(")) {
    throw new Error(`非法方法描述符：${descriptor}`);
  }
  let index = 1;
  let slots = 0;

  while (descriptor[index] !== ")") {
    const type = descriptor[index];
    if (type === undefined) {
      throw new Error(`方法描述符截断：${descriptor}`);
    }
    if (type === "J" || type === "D") {
      slots += 2;
      index += 1;
    } else if (type === "F") {
      throw new Error("M1 暂不支持 float 参数");
    } else if (type === "L") {
      const end = descriptor.indexOf(";", index);
      if (end < 0) throw new Error(`方法描述符截断：${descriptor}`);
      index = end + 1;
      slots += 1;
    } else if (type === "[") {
      index += 1;
      while (descriptor[index] === "[") index += 1;
      if (descriptor[index] === "L") {
        const end = descriptor.indexOf(";", index);
        if (end < 0) throw new Error(`方法描述符截断：${descriptor}`);
        index = end + 1;
      } else {
        index += 1;
      }
      slots += 1;
    } else {
      index += 1;
      slots += 1;
    }
  }

  return slots;
}


function arrayElementType(atype: number): string {
  switch (atype) {
    case 4: return "Z";
    case 5: return "C";
    case 6: return "F";
    case 7: return "D";
    case 8: return "B";
    case 9: return "S";
    case 10: return "I";
    case 11: return "J";
    default: throw new Error(`非法 newarray 类型：${atype}`);
  }
}
