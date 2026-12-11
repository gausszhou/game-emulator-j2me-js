# 架构：自研 TS 解释器 + TS 原生类库

## Status

accepted

## 决策

在 TypeScript 里从零实现：

1. **class 文件解析 + 字节码解释器**（`packages/j2me`）；
2. **CLDC 核心类库的原生实现**（`java.lang` / `java.io` / `java.util` / `java.lang.ref`），
   通过「原生方法注册表」暴露给解释器；
3. **MIDP 层**（`packages/midp`）以原生类库的方式实现，复用同一套对象模型与分派机制。

不采用的两条路：

- **CheerpJ / 浏览器里跑 JVM**（CloudJava、freej2me-web 走的路线）：依赖商业运行时，体积大、不可调试，
  JAR 与宿主之间的边界也不透明；
- **Java → JS 转译**（构建期把 class 文件翻译成 JS 源码）：动态类加载、JAR 内资源、
  预验证产物里的异常表与 finally 语义都更难对齐，且调试信息在转译后基本丢失。

## 理由

- 与 gb-js 的取舍一致：核心可读、可单测、可在 Node 里无头运行；
- 解释器是唯一执行入口，指令预算、线程切换、异常回溯都能在同一个地方控制；
- 类库是「按规范写的」，不依赖 GPL 的 phoneME/J2ME-Loader 代码，许可证干净；
- 不引入 `eval` / `new Function`，满足 CSP，也避免把不可信 JAR 变成可执行宿主代码。

## 后果

- 类库广度就是我们的工作量：CLDC 1.1 全部 + MIDP 2.0 全部；
- 性能优化全部在解释器热路径上做（M2 的基准是硬指标）；
- 语义必须以公开规范为准，遇到「真机行为」，记录进 `COMPATIBILITY.md` 而不是猜。
