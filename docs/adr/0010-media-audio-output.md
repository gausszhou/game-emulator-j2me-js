# ADR-0010：media 解码在核心，播放交给宿主 `AudioOutput`

## 状态

已接受（2026-12-12）

## 背景

MIDP 的 `Player` 需要同时面对 WAV、TTL、MIDI 等格式，而浏览器只能通过
Web Audio 出声。核心库要保持 DOM-free（ADR-0002），并且测试不能依赖
真实音频设备。

## 决策

1. `packages/midp/src/Media.ts` 负责 `Player` 状态机、`Manager.createPlayer`
   与 **WAV 解码**（8/16-bit PCM，单/双声道；下混为单声道 Float32）。
2. 播放抽象成 `AudioOutput`：`playPcm(samples, sampleRate, loop)`、
   `playTone(sequence)`、`stop()`。宿主不实现时静音，状态机照常工作。
3. 浏览器用 Web Audio 实现 `BrowserAudio`，首次播放时才创建
   `AudioContext`（自动播放策略）；`stop()` 捕获已停止的 `InvalidStateError`。
4. TTL 先保存原始字节，`playTone` 暂不合成；音频合成单独迭代，避免在
   没有音量控制时突然出声。

## 后果

- 音频格式解析可以单测（`decodeWav`），播放行为可注入假实现验证调用。
- 以后接 TTL/MIDI 只需扩展 `AudioOutput` 或解码器，核心类不依赖浏览器。
