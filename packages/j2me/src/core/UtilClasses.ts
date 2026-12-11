import { type ClassFile } from "../ClassFile.ts";
import { coreClass, nativeMethod } from "./CoreClasses.ts";

/** `java.util` 的最小集合（M1.4）：Vector / Stack / Random。 */
export function createUtilClasses(): ClassFile[] {
  return [
    coreClass("java/util/Vector", "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(I)V"),
      nativeMethod("addElement", "(Ljava/lang/Object;)V"),
      nativeMethod("elementAt", "(I)Ljava/lang/Object;"),
      nativeMethod("setElementAt", "(Ljava/lang/Object;I)V"),
      nativeMethod("insertElementAt", "(Ljava/lang/Object;I)V"),
      nativeMethod("removeElementAt", "(I)V"),
      nativeMethod("removeAllElements", "()V"),
      nativeMethod("size", "()I"),
      nativeMethod("isEmpty", "()Z"),
      nativeMethod("contains", "(Ljava/lang/Object;)Z"),
      nativeMethod("indexOf", "(Ljava/lang/Object;)I"),
    ]),
    coreClass("java/util/Stack", "java/util/Vector", [
      nativeMethod("<init>", "()V"),
      nativeMethod("push", "(Ljava/lang/Object;)Ljava/lang/Object;"),
      nativeMethod("pop", "()Ljava/lang/Object;"),
      nativeMethod("peek", "()Ljava/lang/Object;"),
      nativeMethod("empty", "()Z"),
      nativeMethod("search", "(Ljava/lang/Object;)I"),
    ]),
    coreClass("java/util/Random", "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(J)V"),
      nativeMethod("nextInt", "()I"),
      nativeMethod("nextInt", "(I)I"),
      nativeMethod("setSeed", "(J)V"),
    ]),
  ];
}
