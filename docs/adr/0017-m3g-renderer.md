# ADR-0017：M3G（JSR-184）渲染架构与分档实现

- 状态：接受
- 日期：2026-12-15
- 关联：ADR-0014（可选包范围）· ADR-0013（内核 + 插件）· ADR-0002（TS 解释器 + 原生类库）· ADR-0005（RGBA surface）

## 背景

ADR-0014 把 M3G（JSR-184）纳入 v1.1 范围，但当时只承诺「三档独立放行」，
没有确定渲染器放在哪一层、以什么后端为基准、以及每档的 API 边界。

同时需要澄清两个容易混淆的事实：

1. **JSR-184 的最终 API 是 M3G 1.1**，公开包是 `javax.microedition.m3g.*`。
   它包含 30 个类（`Object3D`/`Transformable`/`Node`/`Group`/`World`/`Camera`/
   `Mesh`/`MorphingMesh`/`SkinnedMesh`/`Sprite3D`/`VertexBuffer`/`VertexArray`/
   `IndexBuffer`/`TriangleStripArray`/`Appearance`/`Material`/`PolygonMode`/
   `Texture2D`/`Image2D`/`CompositingMode`/`Fog`/`Background`/`Light`/
   `KeyframeSequence`/`AnimationTrack`/`AnimationController`/`Transform`/
   `Loader`/`Graphics3D`/`RayIntersection`）。
   M3G 2.0（JSR-297）的增补类不在本 ADR 范围内。
2. 某些真实 3D 游戏使用的是 `com.mascotcapsule.micro3d.v3.*`（M3D，例如
   `.tmp/roms/浴火银河.jar`），**不是 M3G**。M3D 将来是共享 3D 核心上的另一个
   API 前端，不能混进 M3G 的实现或验收。

## 决策

### 一、包归属与运行环境

- 全部实现放在 `packages/midp/src/m3g/`，不新建包。
- 保持 DOM-free：核心只操作 `Surface`（RGBA 像素数组）与现有 `Graphics` /
  可变 `Image`，不允许 `midp` import WebGL、`document` 或浏览器类型。
- Node 与浏览器走同一套渲染路径；渲染结果不依赖宿主。

建议模块划分：

```text
packages/midp/src/m3g/
├── index.ts          installM3g 与对外导出
├── classes.ts        JSR-184 类形状、常量表与方法描述符
├── state.ts          场景图与原生对象状态
├── math.ts           矩阵/向量/四元数/投影/裁剪
├── rasterizer.ts     软件光栅器（z-buffer、扫描线、纹理、混合）
├── loader.ts         .m3g 二进制解析
├── animation.ts      关键帧、插值、蒙皮
└── target.ts         Graphics / Image / Surface 渲染目标适配
```

接入方式：`installLcdui` 内部调用 `installM3g(runtime)`，使浏览器、Symbian OS
外壳、Node 测试与 `api-surface` 自动获得 M3G 类。

### 二、渲染后端：软件光栅器为基准，WebGL 仅作可选加速

- **基准实现**是 `packages/midp` 内的软件光栅器，直接写 PAL `Surface`。
  Node 宿主与浏览器都使用它，golden 与像素断言也只对软件光栅器做。
- 浏览器性能不足时，可在 `packages/pal` 增加**可选**的 `RenderBackend` 接口，
  由 Web 宿主注入 WebGL2 后端；`midp` 只依赖接口，不依赖具体实现。
- 软件光栅器始终保留，不因 WebGL 接入而删除。
- 滤镜与 3D 的衔接遵循此前方案 B-1：在 3D 尚未迁移到 WebGL 时，滤镜仍作用于
  显示层的 240×320 屏幕像素；如果将来启用 WebGL 后端，再按方案 C 把同一套
  滤镜系数（默认无滤镜 / LCD 2×2）翻译成 shader，视觉语义不变。

### 三、三档交付与放行标准

| 档位 | 内容 | 放行标准 |
| --- | --- | --- |
| **M3G-1 优雅失败** | 注册 JSR-184 M3G 1.1 全部 30 个公共类、常量与方法描述符；任意方法调用抛可读的 `java/lang/UnsupportedOperationException`（消息含「当前版本暂不支持 M3G (JSR-184) 3D」），并记录 `m3g` 诊断事件 | 依赖 M3G 的 MIDlet 得到明确提示而非白屏、`NoClassDefFoundError` 或宿主崩溃；类形状/API 面测试通过 |
| **M3G-2 静态场景软件光栅器** | 数学与 `Transform`、场景图、相机、`VertexBuffer`/`VertexArray`/`IndexBuffer`/`TriangleStripArray`、`Mesh`、`Appearance`/`Material`/`PolygonMode`/`Texture2D`/`Image2D`、`Graphics3D.bindTarget`/`clear`/`render`/`releaseTarget`、z-buffer、近平面裁剪、纹理采样与基础混合；`Loader` 解析 `.m3g` 静态场景 | 能加载 `.m3g` 静态场景并在 Node 直接输出 240×320 PNG；新增变换/裁剪/z-buffer/加载 golden；240×320 基准 ≥ **20 FPS** |
| **M3G-3 动画与光照** | `KeyframeSequence`/`AnimationTrack`/`AnimationController` 插值与循环、`SkinnedMesh` 骨骼蒙皮、`MorphingMesh`、`Light`/材质光照、`Fog`、`Background`、`Sprite3D`、完整 alpha 混合与纹理参数 | 插值/蒙皮/光照有确定性单测；**《狂野飙车3-街头规则》**与**《狂野飙车4-亡命都市》**两款真实 M3G 样本可加载、渲染并从菜单进入游戏画面（商业 ROM 只放 `.tmp/roms`） |

各档独立提交、独立验收；M3G-2 未达 20 FPS 或 M3G-3 未跑通真实样本时，
不对外宣称「支持 M3G」，只描述已完成档位。

**实现快照（M3G-2 / M3G-3 进行中）**

- 静态场景 golden：`node scripts/m3g-golden.mjs` 生成
  `test/goldens/m3g-static.png`，由 `packages/midp/test/m3g-golden.test.ts`
  逐像素比对；覆盖 Loader → 场景图 → 相机 → z-buffer → 纹理/混合整条链路。
- 性能门禁：`pnpm bench:m3g` 渲染 576 个纹理四边形（1152 三角形，240×320），
  低于 20 FPS 时以非零码退出。
- 动画：`KeyframeSequence` / `AnimationTrack` / `AnimationController` 已实现
  LINEAR/STEP/SLERP（SPLINE 为 Catmull-Rom，SQUAD 暂以 SLERP 近似），
  `Object3D.animate` 按规范递归更新可达对象，并实现 `find` / `getReferences`。
- 光照：环境光、平行光、点光、聚光与距离/聚光衰减已接入软件光栅器；
  无灯光时保持材质/顶点颜色，不把「无光照」误判为全黑。
- 网格：`Sprite3D` 屏幕对齐绘制、`MorphingMesh` 顶点混合、`SkinnedMesh`
  骨骼绑定与蒙皮光栅化均已接入。
- 场景图工具：`Group.pick` / `RayIntersection` 射线拾取、`Node.align`
  对齐朝向烘焙、`Object3D.duplicate` 子树复制已实现；M3G 1.1 公共方法
  不再落入 `UnsupportedOperationException` 桩（兜底保留以防未来缺口）。
- 预装 JAR：`apps/web/public/preinstalled.json` 首次启动时自动安装经典
  `JBenchmark`/`JBenchmark2`/`JBenchmark3D`/`JBenchmarkHD`；自编排的
  `text-acid`/`key-test`/`benchmark_2d`/`benchmark_3d` 不再预置。清单走
  `publicUrl`，卸载后不会因刷新被强制装回。


### 四、错误语义与宿主可见性

- M3G-1 阶段所有 M3G 方法都是原生桩，调用即抛 Java
  `UnsupportedOperationException`，确保 MIDlet 自己的 `catch` 能接住并降级。
- 若 MIDlet 未捕获，解释器按既有「未捕获的 Java 异常」路径把错误抛给宿主，
  宿主状态栏展示包含「暂不支持 M3G (JSR-184) 3D」的错误信息。
- 同时写一条 `diagnostics.error("m3g", …)`，带上类名、方法名与描述符，
  便于从诊断导出中定位触发点。
- 静态常量字段必须按规范赋真实值，类继承关系必须正确，避免 MIDlet 在进入
  方法调用前就因缺字段或类层次错误失败。

### 五、M3D 的边界

- `com.mascotcapsule.micro3d.v3.*` 不是 M3G 的一部分。
- 在 M3G-2 的共享数学与软件光栅器稳定后，再以独立模块
  `packages/midp/src/m3d/` 接入同一套 3D 核心；`浴火银河.jar` 作为 M3D 的
  首个真实样本，不计入 M3G 验收。
- 本地样本 API 审计沿用现有规则扫描 `java/` 与 `javax/`；M3D 样本触发的
  通用缺口（如 `TiledLayer.fillCells`、`NoClassDefFoundError`、
  `OutOfMemoryError`）应作为平台类库缺口正常补齐。

## 后果

- M3G 有一个明确的、DOM-free 的落点，浏览器与 Node 不分裂；
- 先落 M3G-1 后，所有引用 `javax.microedition.m3g.*` 的游戏从「缺类/静默失败」
  变为可读的「不支持 3D」提示，而且类形状与常量面已经为 M3G-2 打好地基；
- 软件光栅器作为长期基线，保证测试确定性与 Node 可用；WebGL 只是加速选项；
- 代价是 M3G-2/3 仍需较大的光栅器与 `.m3g` 解析工作量，需按档验收，避免
  「半成品却声称支持」。

## 被否决的备选

1. **只做 WebGL 后端。** 否决：Node 无 WebGL，会破坏浏览器与 Node 共用一套
   渲染语义及 golden 测试的目标。
2. **M3G 继续完全不做，只登记兼容性差异。** 否决：真实 3D 游戏会以缺类或
   未知错误失败，用户无法区分「游戏坏了」与「模拟器还不支持 3D」。
3. **把 M3D 与 M3G 合在一个包里按使用频率混做。** 否决：两者是不同 API 规范，
   混合会让类形状、测试与验收边界失焦；共享的是底层 3D 数学/光栅器而非 API。
4. **M3G-1 只注册空类、不提供方法。** 否决：MIDlet 会在调用 `getInstance`
   或 `Loader.load` 时遇到 `NoSuchMethodError`，无法走 `catch` 降级，也不会得到
   可读的「不支持 M3G」提示。
5. **先重写 WebGL 渲染管线再开始 M3G。** 否决：当前核心渲染与测试都以 RGBA
   surface 为准，先做软件光栅器成本更低，也保留未来可选的 WebGL 接缝。
