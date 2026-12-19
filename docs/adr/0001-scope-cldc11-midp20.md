# 范围：CLDC 1.1 + MIDP 2.0，不做 M3G

> **部分被 [ADR-0014](./0014-extend-scope-optional-packages.md) 修订（2026-12-14）**：
> MMAPI(JSR-135) 补全、Nokia UI 补全、M3G(JSR-184) 三档已纳入 v1.1 路线图。
> 本文其余结论（不做网络 / push / 签名 / 蓝牙 / FileConnection / PIM）仍然有效。
> 下面「不做 M3G」的原文按约定保留，作为当时决策的记录。
>
> **网络部分由 [ADR-0048](./0048-network-transport-and-authorization.md) 修订（2026-12-19）**：
> HTTP/HTTPS 改为默认关闭、经 PAL `HostServices.network` 注入并按 MIDlet 套件授权；
> 在实现落地前 `Connector.open` 仍立即失败，本文其余结论不变。

## Status

accepted

## 决策

模拟器实现 **CLDC 1.1（JSR 139）+ MIDP 2.0（JSR 118）**，并向下兼容 MIDP 1.0 MIDlet。
首版明确不做：

- JSR-184（M3G）与 JSR-239（OpenGL ES）；
- JSR-75（FileConnection/PIM）、JSR-82（蓝牙）、JSR-120（WMA）、JSR-135（MMAPI 完整能力）；
- OTA 安装、签名校验、权限域与 push；
- HttpConnection 的真实实现（先按「立即失败」处理）。

## 理由

MIDP 2.0 规范本身就假设 CLDC 1.0，所以越过 1.1 做 2.0 没有必要；
反过来按 1.1 实现即可同时跑 1.0 产物（首批三个目标都是 CLDC-1.0 构建，类版本 45.3 / 48.0）。

M3G 与厂商 3D 是 2005 年后少数 3D 游戏才用，工作量接近再造一套渲染器；
FileConnection、蓝牙、OTA、签名属于设备能力，不是「把 JAR 跑起来」的必要条件。
把这些写进 `COMPATIBILITY.md` 的「不做」清单，比留半成品抽象更诚实。

## 后果

- 类库按 CLDC 1.1 的类清单实现，Java SE 的类（`ArrayList`、`String.split`、`File` 等）一律不提供；
- 网络相关的 `Connector` 只做形状（接口在、调用立即失败），M6 之后再看是否需要宿主 `fetch`；
- 首批目标之外的游戏如果依赖 M3G 或厂商 API，会在启动时抛可读错误，而不是静默出错。
