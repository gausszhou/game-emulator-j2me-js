# J2ME Emulator (TypeScript)

用 TypeScript + Vite 从零手写的 J2ME（CLDC + MIDP）模拟器，组织为 pnpm workspace。

> 当前进度：**M1 完成**——JAR/class 解析、字节码解释器、核心类库、LCDUI 绑定与 PNG 解码已就位；
> long 双槽（ADR-0007）、`currentTimeMillis`、资源加载、离屏 Image、内存版 RMS 可用。
> 真实 JAR 已能启动并渲染标题画面（240×320）；页面默认加载内置 `hello-canvas`，
> 支持拖放 JAR、多 MIDlet 选择、方向键/回车与 F1/F2 软键。
> 路线图与剩余项见 [ROADMAP.md](./ROADMAP.md)。

本仓库不附带任何商业 JAR。测试用的 JAR 放在 `.tmp/roms/`（已 gitignore），由使用者自行提供。

## 包结构

| 包 | 路径 | 职责 |
|---|---|---|
| `@gausszhou/j2me` | `packages/j2me` | 无头核心：ZIP/JAR、class 文件、字节码解释器、核心类库、线程与调度。**零 DOM 依赖**，可在 Node 中直接实例化 |
| `@gausszhou/midp` | `packages/midp` | MIDP 层：MIDlet 生命周期、LCDUI、`lcdui.game`、RMS、`media`。同样零 DOM，渲染只写 RGBA surface |
| `@gausszhou/j2me-web` | `apps/web` | 浏览器宿主：JAR 拖放、Canvas 缩放、键盘/触屏映射、Web Audio、IndexedDB 持久化 |

依赖方向只能是 `apps/web → packages/midp → packages/j2me`。

各包的详细说明与 API 示例：

- [`packages/j2me/README.md`](./packages/j2me/README.md)：JAR/class、解释器、核心类库、线程
- [`packages/midp/README.md`](./packages/midp/README.md)：MIDlet、LCDUI、PNG、RMS

推送到 `main` 后，[`deploy.yml`](./.github/workflows/deploy.yml) 会自动把 `apps/web`
发布到 GitHub Pages（`https://<user>.github.io/game-emulator-j2me-js/`）。
两个库的 tsconfig **不含 DOM lib**：`document` / `window` / `AudioContext` 一旦出现在库里，`pnpm typecheck` 会直接报错——这条边界由编译器保证，不靠约定。

## 快速开始

```bash
pnpm install

pnpm dev         # 开发服务器（apps/web）→ http://localhost:1648
pnpm typecheck   # 三个包的类型检查
pnpm test        # 单元测试（Vitest）
pnpm bench       # 解释器基准（五类负载）
pnpm inspect     # 检视 .tmp/roms 里的 JAR（不启动 VM）
pnpm build       # 两个库的类型产物 + web 静态站点
pnpm preview     # 预览 web 构建产物（端口同为 1648）
pnpm build:pages # 构建 GitHub Pages 版本（base = /game-emulator-j2me-js/）
```

开发服务器端口是 **1648**（默认值，可在 `apps/web/vite.config.ts` 修改），两个仓库可以同时开。

把测试 JAR 放进 `.tmp/roms/`（已 gitignore）后，可以用 `pnpm inspect` 查看套件属性、
MIDlet 列表、类版本、StackMap 覆盖率与资源构成——它只解析、不执行字节码。

## 目录结构

```
apps/web/                # @gausszhou/j2me-web —— 浏览器宿主
├── index.html
├── public/
└── src/
    ├── main.ts          # 入口：加载 JAR、启动 MIDlet、渲染与键盘映射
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
│   ├── Graphics.ts      # 绘图原语：颜色/裁剪/平移/矩形/直线/三角形/文本/图片
│   ├── Font.ts          # 内置 5×7 点阵字体
│   ├── Image.ts         # 可变图像与 PNG 入口
│   ├── png.ts           # PNG 基线解码（zlib/Adler-32/filter/调色板）
│   ├── Lcdui.ts         # LCDUI 类定义与原生方法绑定（DisplayHost）
│   └── Display.ts       # 宿主显示状态骨架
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

## 性能基线

`pnpm bench` 现场生成字节码并测量五类负载（Node 24 / 单线程，数字随机器浮动）：

| 负载 | 吞吐 |
|---|---|
| 整数循环（约 9 条指令/轮） | ≈ 7.0×10⁶ 轮/秒 |
| 对象字段自增（虚方法调用） | ≈ 8.6×10⁵ 次/秒 |
| 数组写入 + 求和 | ≈ 2.9×10⁶ 次/秒 |
| `StringBuffer` 拼接 | ≈ 8.5×10⁵ 次/秒 |
| 异常抛出 / 捕获 | ≈ 6.6×10⁵ 次/秒 |

超过 M2 的 5×10⁶ 条简单字节码/秒目标；脚本同时校验基准代码的返回值。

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
