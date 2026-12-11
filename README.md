# J2ME Emulator (TypeScript)

用 TypeScript + Vite 从零手写的 J2ME（CLDC + MIDP）模拟器，组织为 pnpm workspace。

> 当前进度：**M0 工程骨架已完成**——workspace、两个无头核心包（`@gausszhou/j2me` / `@gausszhou/midp`）
> 与浏览器宿主（`@gausszhou/j2me-web`）、ADR 与文档、CI 都已就位。
> 解释器、class 文件解析与 MIDP 类库从 M1 开始。路线图见 [ROADMAP.md](./ROADMAP.md)。

本仓库不附带任何商业 JAR。测试用的 JAR 放在 `.tmp/roms/`（已 gitignore），由使用者自行提供。

## 包结构

| 包 | 路径 | 职责 |
|---|---|---|
| `@gausszhou/j2me` | `packages/j2me` | 无头核心：ZIP/JAR、class 文件、字节码解释器、核心类库、线程与调度。**零 DOM 依赖**，可在 Node 中直接实例化 |
| `@gausszhou/midp` | `packages/midp` | MIDP 层：MIDlet 生命周期、LCDUI、`lcdui.game`、RMS、`media`。同样零 DOM，渲染只写 RGBA surface |
| `@gausszhou/j2me-web` | `apps/web` | 浏览器宿主：JAR 拖放、Canvas 缩放、键盘/触屏映射、Web Audio、IndexedDB 持久化 |

依赖方向只能是 `apps/web → packages/midp → packages/j2me`。
两个库的 tsconfig **不含 DOM lib**：`document` / `window` / `AudioContext` 一旦出现在库里，`pnpm typecheck` 会直接报错——这条边界由编译器保证，不靠约定。

## 快速开始

```bash
pnpm install

pnpm dev         # 开发服务器（apps/web）→ http://localhost:4292
pnpm typecheck   # 三个包的类型检查
pnpm test        # 单元测试（Vitest）
pnpm inspect     # 检视 .tmp/roms 里的 JAR（不启动 VM）
pnpm build       # 两个库的类型产物 + web 静态站点
pnpm preview     # 预览 web 构建产物（端口同为 4292）
```

开发服务器端口是 **4292**（避开 gb-js 的 4291），两个仓库可以同时开。

把测试 JAR 放进 `.tmp/roms/`（已 gitignore）后，可以用 `pnpm inspect` 查看套件属性、
MIDlet 列表、类版本、StackMap 覆盖率与资源构成——它只解析、不执行字节码。

## 目录结构

```
apps/web/                # @gausszhou/j2me-web —— 浏览器宿主
├── index.html
├── public/
└── src/
    ├── main.ts          # 入口：创建 Surface，绘制占位画面并贴到 canvas
    └── style.css        # 功能机外壳与最近邻缩放

packages/j2me/           # @gausszhou/j2me —— 无头核心
├── src/
│   ├── index.ts         # 公共出口
│   ├── Jar.ts           # ZIP：EOCD/中央目录/本地头、store+deflate
│   ├── ClassPath.ts     # 套件类索引：名字 → ClassFile（懒解析）
│   ├── ClassFile.ts     # class 解析：常量池/方法/Code/分支校验
│   ├── Runtime.ts       # 类注册表与运行期状态
│   ├── Interpreter.ts   # 字节码解释器骨架与单帧预算
│   ├── Scheduler.ts     # 协作调度器骨架
│   ├── manifest/        # manifest / JAD 解析
│   ├── midlet/          # MIDlet 套件模型
│   └── util/            # inflate / CRC32 / 二进制读取
└── test/

packages/midp/           # @gausszhou/midp —— MIDP 层
├── src/
│   ├── Surface.ts       # RGBA 像素内存（宿主只负责缩放）
│   ├── Displayable.ts   # paint(surface) 抽象
│   ├── Canvas.ts        # 低级 UI 画布骨架
│   └── Display.ts       # setCurrent / getCurrent 骨架
└── test/

docs/                    # 规格速查、术语表与 ADR
scripts/                 # 仓库级脚本（测试 JAR 构建）
```

## 设计要点

- **核心与宿主分离**：核心只认字节、类与 surface；宿主只认 DOM。见 [ADR-0002](./docs/adr/0002-ts-interpreter-native-classlib.md)。
- **解释器显式调用栈 + 协作调度**：Java 方法调用不递归进 JS 栈，线程在字节码预算处切换。见 [ADR-0003](./docs/adr/0003-explicit-stack-cooperative-scheduling.md)。
- **信任 preverified**：不做字节码类型校验，只做结构校验；不支持 `jsr` / `ret`。见 [ADR-0004](./docs/adr/0004-trust-preverified-structural-check.md)。
- **RGBA surface + 内置位图字体**：绘制结果逐像素确定，goldens 才能复现。见 [ADR-0005](./docs/adr/0005-rgba-surface-bitmap-fonts.md)。
- **数值语义**：`int` 32 位回绕、`long` 用 `BigInt`、`float` 逐运算 `Math.fround`。见 [ADR-0006](./docs/adr/0006-numeric-semantics.md)。
- **默认设备档案**：SonyEricsson S700（240×320），首批目标由 KEmulator 以该档案运行。

## 文档

- [路线图 ROADMAP](./ROADMAP.md) · [术语表 CONTEXT](./CONTEXT.md) · [兼容性 COMPATIBILITY](./COMPATIBILITY.md) · [更新日志 CHANGELOG](./CHANGELOG.md)
- [class 文件速查](./docs/ClassFile.md) · [MIDP 速查](./docs/MIDP.md)
- 架构决策：[ADR-0001](./docs/adr/0001-scope-cldc11-midp20.md) ～ [ADR-0006](./docs/adr/0006-numeric-semantics.md)

## 参考

- [MIDP 2.0 规范（JSR 118）](https://www.jcp.org/en/jsr/detail?id=118) · [CLDC 1.1（JSR 139）](https://www.jcp.org/en/jsr/detail?id=139)
- [CLDC 1.1 API 文档](https://docs.oracle.com/javame/config/cldc/ref-impl/cldc1.1/jsr139/index.html)
- [CLDC Byte Code Typechecker（preverify / StackMap）](https://docs.oracle.com/javame/8.0/api/cldc/api/doc-files/CLDCtypechecker.html)
- 参考实现（行为对照，不抄代码）：[freej2me](https://github.com/hex007/freej2me)、[KEmulator](https://github.com/shinovon/KEmulator)、
  [J2ME-Loader](https://github.com/nikita36078/J2ME-Loader)、[js2me](https://github.com/szatkus/js2me)、[j2me-web](https://github.com/MyHoldFast/j2me-web)

## License

[Apache-2.0](./LICENSE)。内置的 5×7 点阵字体数据来自 Adafruit GFX Library（BSD-2-Clause），
详见 [NOTICE](./NOTICE)。
