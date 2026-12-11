# Changelog 更新日志

本项目所有重要变更都记录在此文件。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased] 未发布

### Added 新增

- pnpm workspace：`@gausszhou/j2me`（无头核心）、`@gausszhou/midp`（MIDP 层）与 `@gausszhou/j2me-web`（浏览器宿主），共享依赖走 catalog
- 两个库的 tsconfig 不含 DOM lib：核心一旦引用 `document` / `AudioContext` 即编译失败
- 核心骨架：`Jar` / `ClassFile` / `Runtime` / `Interpreter`（含单帧指令预算）/ `Scheduler`
- MIDP 骨架：`Surface`（RGBA 像素内存）/ `Displayable` / `Canvas` / `Display`
- 浏览器宿主：240×320 surface、最近邻缩放、设备信息状态栏、M0 占位画面
- 架构决策 ADR-0001 ～ ADR-0006：范围、架构、线程模型、校验与安全、渲染与字体、数值语义
- 文档：README、CONTEXT 术语表、COMPATIBILITY、docs/ClassFile.md、docs/MIDP.md、ROADMAP
- `scripts/build-test-jars.mjs`：测试源码编译脚本（JDK 仅在开发机需要，CI 用提交的 fixture）
- CI：typecheck + test + build
- `.gitignore` 忽略 `.tmp/`：测试 JAR 与生成资产不进仓库
