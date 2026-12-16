# ADR-0018：包依赖主链调整为 `j2me → midp → cldc → jvm`

- 状态：**接受**
- 日期：2026-12-16
- 修订：ADR-0012（包拆分后的目标依赖方向）、ADR-0013（类库插件的平级表述）
- 关联：ADR-0001（范围：CLDC 1.1 + MIDP 2.0）

## 背景

ADR-0013 把 `cldc` 与 `midp` 描述为两个互不知道、平级可插拔的类库插件，
因此 `packages/midp/package.json` 的运行时依赖只有 `jvm` 与 `pal`，
对 `cldc` 只在 `devDependencies` 里声明。

但按规范，MIDP 是 **CLDC 之上的 profile**：

- MIDP 的类继承 `java/lang/Object`，抛 `java/lang/Exception` / `java/io/IOException` 等 CLDC 类型；
- MIDP 使用 `String`、`Vector` 等 CLDC 核心类语义；
- 没有 CLDC 的 `Runtime` 根本无法运行 MIDP 类库。

实现上 `midp` 源码通过字符串类名向 `Runtime` 注册类，所以不直接 `import` CLDC 的源码模块；
但这只是实现细节，不能让包依赖图假装 `midp` 不依赖 `cldc`。
同时 `j2me` 之前直接依赖四个下层包、`apps/web` 直接依赖 `midp`，
也削弱了 `j2me` 作为单一入口的边界。

## 决策

包依赖主链固定为：

```
symbian ──▶ j2me ──▶ midp ──┬─▶ cldc ──▶ jvm
                            └─▶ pal
apps/web ──▶ { j2me, symbian }
```

1. **`midp` 的运行时依赖是 `cldc` 与 `pal`**，不再直接依赖 `jvm`。
   `midp` 需要内核 API（`Runtime` / `ClassFile` / `JavaException` 等）时从 `cldc` 引入。
2. **`cldc` 再导出 `jvm` 的公共 API**，作为 MIDP 访问内核的唯一入口；
   `midp` 再导出 `cldc`（含其再导出的 `jvm` API）与 `pal` 的公共 API。
3. **`j2me` 只直接依赖 `midp`**，通过 `export * from "@gausszhou/j2me-midp"` 透传全部下层符号；
   其自身 `Jar` / `ClassPath` 需要的基础工具也从 `midp` 再导出链取得。
4. **`apps/web` 只依赖 `j2me` 与 `symbian`**，不再直接依赖 `midp`。
5. **`midp` 增加运行时前置检查**：`installLcdui()` 在安装前检查
   `java/lang/Object`、`java/lang/String`、`java/lang/Throwable`、`java/io/InputStream`
   是否存在，缺失时给出「先安装 CLDC」的明确错误，而不是运行到一半才报找不到类。
6. **守卫测试** `packages/jvm/test/layering.test.ts` 改为断言链式依赖，
   并检查 `midp` 对 `cldc` 的依赖必须在 `dependencies` 而非 `devDependencies`。

`pal` 仍然是不参与类库主链的旁路端口依赖：`midp` 依赖它的接口，`pal` 自身零依赖。

## 后果

- 包图与规范分层一致：MIDP 明确建立在 CLDC 之上，CLDC 仍不认识 MIDP；
- `j2me`/宿主不再跨层直接引用 `jvm`/`cldc`/`midp`，下层实现可以沿链替换；
- MIDP 安装失败变成启动期的明确错误，方便排查装配顺序问题；
- 代价是下层 API 需要通过中间包逐级再导出；这是保持严格相邻依赖的必要成本。

## 被否决的备选

1. **只在文档里画 `midp → cldc`，`package.json` 仍只在测试依赖里引用 `cldc`。**
   否决：包依赖必须能表达运行时能力要求，隐藏这条边会让装配错误延后暴露。
2. **让 `midp` 保持直接依赖 `jvm`，只额外加上 `cldc`。**
   否决：与「`j2me → midp → cldc → jvm`」的单一主链不一致；内核 API 应经
   基础类库层向上暴露，避免上层同时绑定多个邻接/非邻接包。
3. **删除 `midp → pal`，把平台接口塞进 `midp`。**
   否决：会破坏「类库不依赖具体宿主」以及 Node/浏览器共用同一套 MIDP 实现的边界。
