# AGENTS.md

本文件写给在此仓库工作的编码代理。动手前先看 [CONTEXT.md](./CONTEXT.md) 的术语与 [README.md](./README.md) 的包结构。

## 项目概览

用 TypeScript 从零实现的 J2ME 模拟器（CLDC 1.1 + MIDP 2.0），pnpm workspace：

- 无头核心：`packages/pal`（平台接口，零依赖）、`packages/jvm`（零依赖）、`packages/cldc`、`packages/midp`
- 装配与 OS 层：`packages/j2me`、`packages/symbian`、`packages/symbian-ui`
- 浏览器宿主：`apps/web`（Vue 3 + Vite + zrender）
- 独立 TCP/TLS 网关：`apps/gateway`（Node + `ws`，WebSocket 到游戏服务器的受控桥接；不依赖模拟器核心，默认不部署）

包依赖是严格单向的，由 `packages/jvm/test/layering.test.ts` 连同 `package.json` 一起断言：

```text
symbian-ui ──▶ symbian ──▶ j2me ──▶ midp ──┬─▶ cldc ──▶ jvm
                                           └─▶ pal
apps/web ──▶ { j2me, symbian, symbian-ui }
pal / jvm ──▶ 零依赖
```

硬边界：

- `pal`、`jvm` 零依赖；`jvm` 不认识任何 `java.*` 类、JAR 或 Suite。
- `midp` 只依赖 `cldc` 与 `pal`，不依赖具体宿主，不直接依赖 `jvm`。
- `symbian` 只依赖 `j2me`，不依赖 DOM/zrender；`symbian-ui` 是唯一使用 zrender 的包。
- 无头核心（`j2me` / `midp` / `cldc` / `jvm` / `symbian`）不能依赖 DOM。
- 平台能力（屏幕、音频、存储、时钟、PIM、FileStorage、HostServices 等）一律通过 `pal` 接口注入，核心不内置宿主实现。
- `apps/gateway` 不参与核心依赖链；核心包不得依赖 `ws` 或网关代码。

## 常用命令

```bash
pnpm install --frozen-lockfile
pnpm typecheck          # 所有 workspace 项目
pnpm test               # Vitest 全量测试
pnpm bench              # 解释器基准，同时校验返回值
pnpm e2e               # 一键跑全部 e2e（先不带 ROM，再带 ROM）
pnpm e2e:no-rom        # 不带 ROM 的 e2e（自动 build、起服务与无头 Chrome）
pnpm e2e:rom           # 带本地 .tmp/roms ROM 的 e2e（缺 ROM 会跳过，--strict 视为失败）
pnpm e2e:save-load     # 仅存档/读档跨进程验收（不依赖商业 ROM 的快捷别名）
pnpm --filter @gausszhou/j2me-gateway build   # 构建独立 TCP/TLS 网关
pnpm build              # 各库类型产物 + web 静态站点
pnpm dev                # 浏览器宿主 http://localhost:1648
pnpm build:pages        # GitHub Pages 构建
pnpm goldens            # 重新生成 hello-canvas golden
pnpm inspect            # 检视 .tmp/roms 里的 JAR（不执行字节码）
pnpm api:spec-gap       # 对照 CLDC/MIDP Javadoc 查 API 缺口（需联网）
```

单包/单测：

```bash
pnpm --filter @gausszhou/j2me-midp typecheck
pnpm --filter @gausszhou/j2me-midp build
pnpm vitest run packages/midp
pnpm vitest run packages/midp/test/font.test.ts
```

依赖版本统一写在 `pnpm-workspace.yaml` 的 `catalog:`，包内用 `"catalog:"` 引用，不要写死版本。除非确有必要，不要改动 `pnpm-lock.yaml`。

## CI 必过项

`.github/workflows/ci.yml` 依次执行：

1. `pnpm install --frozen-lockfile`
2. `pnpm typecheck`
3. `pnpm test`
4. `pnpm bench`
5. `pnpm build`
6. `pnpm e2e:no-rom -- --skip-build`

`tsconfig.base.json` 开启了 `strict`、`noUnusedLocals`、`noUnusedParameters`、`verbatimModuleSyntax`、`erasableSyntaxOnly`。提交前至少跑 `pnpm typecheck` 和 `pnpm test`；改动涉及交互/构建时再跑 `pnpm e2e:no-rom`、`pnpm build`。

## 实现约定

### 类型与模块

- ESM + `"type": "module"`；内部相对导入必须带 `.ts` 后缀（例如 `../src/index.ts`）。
- 类型导入用 `import type`（`verbatimModuleSyntax`）；不要留下未使用的 import/变量/参数（CI 会因 `noUnusedLocals` 失败）。
- 遵循周边代码风格：已有实现按 `XxxClasses.ts`（声明类与方法，原生标 `ACC_NATIVE`）+ `XxxNatives.ts`（TS 原生实现）成对组织；新增方法时两边同步修改。
- 源码与文档注释以中文为主；导出 API 保持清晰、尽量少用 `any`。

### JVM / CLDC / MIDP

- 解释器使用显式调用栈与协作调度（ADR-0003）；不要用 JS 递归模拟 Java 调用。
- 类库原生方法出错时必须抛 Java 异常（CLDC 用 `errors.ts` 的 `throwJava`），**不能** `throw new Error(...)`，否则 Java 的 `catch` 接不住。
- 原生方法通过 `Runtime.callVirtual` 回调 Java 时，注意 `nestedBoundary` 返回值归属约定（见 `packages/jvm/README.md`）。
- 字节码信任 preverified，只做结构校验；不支持 `jsr`/`ret`/`invokedynamic`（ADR-0004）。
- 数值语义严格：`int` 32 位回绕；`long` 用 hi/lo 双槽（ADR-0007）；`float` 用 `Math.fround`、`double` 用双槽位模式（ADR-0008）。
- 绘制结果由 RGBA `Surface` 逐像素决定；核心包**不内置点阵字体字形**，由宿主注入 `TextPainter`（ADR-0005）。不要重新引入内置字形表。
- 屏幕与设备档案默认以 `packages/j2me/src/DeviceProfile.ts` 为准（ADR-0026）；不要恢复已移除的独立分辨率切换。
- 图像/RMS/media 等状态机优先由 `DisplayHost` / `Runtime` 驱动，输入与 `callSerially` 走事件队列，不在绘制中重入 Java。
- 新增或修改架构决策时写新 ADR（`docs/adr/NNNN-*.md`）并更新 `docs/adr/README.md`，不要原地重写历史 ADR。

### 测试

- 测试位于 `packages/*/test/**/*.test.ts` 与 `apps/*/test/**/*.test.ts`，用 Vitest（Node 环境）。
- 规范用例放在 `packages/cldc/test/spec/` 与 `packages/midp/test/spec/`：是对规范要求的改写而非引用原文，只断言规范明确要求的行为，不断言实现自由项（随机分布、GC 时机、线程调度顺序等）。
- 修复缺陷时补回归测试，尽量覆盖边界值与异常类型。
- `.tmp/roms/` 下的商业 JAR 只用于本地冒烟，已 gitignore；`packages/j2me/test/real-jars.test.ts` 在本地存在对应 JAR 时会启用，在 CI 中自动跳过。不要依赖这些本地 JAR 让测试通过，也不要提交任何商业 JAR。
- 涉及渲染基准时用 `pnpm goldens` 生成并检查 `test/goldens/` 的差异；不要在 CI 中联网抓取资源。

## 文档与提交

- 行为/兼容性变化同步更新相关文档：`README.md`、`COMPATIBILITY.md`、`ROADMAP.md`、`CHANGELOG.md` 及对应包 README。
- 提交信息沿用现有中文 Conventional Commits 风格，例如 `fix(lcdui): ...`、`feat(web): ...`、`docs: ...`。
- 不要提交 `.tmp/`、`dist/`、`node_modules/` 或本地生成的验收产物。
