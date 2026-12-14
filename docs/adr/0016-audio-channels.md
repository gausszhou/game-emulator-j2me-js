# ADR-0016：音频分成「音乐」与「音效」两条独立声道

- 状态：接受
- 日期：2026-12-14
- 关联：ADR-0002（TS 解释器 + 原生类库）· ADR-0011（Vue 3 Web 宿主）

## 背景

宿主把 PAL 的 `AudioSink` 当成单一通道实现：`playPcm` / `playTone` / `playMidi`
每个方法开头都调 `stop()`，`Media` 层在播放器 `stop` / `deallocate` / `close` 时
也统一调 `output.stop()`。

后果是**声音一顿一顿的**：

- 游戏每按一次键、每次攻击播放音效 → 音效先 `stop()` 掉正在放的 BGM；
- 停掉一个音效播放器（`Player.stop()`）→ 同样把 BGM 掐了；
- 开始放 BGM → 把还没放完的音效切掉。

此外 `Manager.playTone(note, duration, volume)` 把「频率 + 音量」两个字节
直接当作 TTL 序列喂给 `playTone`，解码器把它们当命令解析，实际发声是杂音或无声。

## 决策

1. **PAL 的 `AudioSink` 增加可选的两个按声道停止方法**：`stopMusic()`、`stopTone()`；
   没实现的宿主退化为 `stop()`，接口保持向后兼容。
2. **`Media` 按播放器类型停对应声道**：tone-sequence 播放器 → `stopTone()`，
   MIDI/WAV → `stopMusic()`。
3. **`BrowserAudio` 内部把两条声道分开**：音乐声道同一时刻只放一首（新的替换旧的），
   音效声道可以与音乐叠加，并限制同时存在的音效数量（超过丢弃最老的）。
4. **新增可选单音接口 `playBeep(frequency, durationMs, volume)`**，
   `Manager.playTone` 走它；没实现的宿主退回「拼一条最短 TTL」。
5. **MIDI 循环改成按整轮排布**：每轮的所有音符一次排到固定时间轴上，
   下一轮在上一轮结束前整轮排好。旧实现只排「未来 2 秒内」的音符，
   窗口外的音符永远排不到，循环时随机丢音。

## 后果

- 音乐与音效互不打断，BGM 可以跨场景连续播放；
- `Manager.playTone` 能发出正确频率的单音；
- 循环 BGM 不再丢音符，时间轴锚定在 `startTime + n × duration`，不会累积漂移；
- 协议层面多两个可选方法，第三方宿主不实现也不会坏。

## 验证方式

- `apps/web/test/audio.test.ts`：用假 `AudioContext` 记录节点操作，断言
  「音效不停音乐」「音乐替换不影响音效」「`stopMusic` / `stopTone` 各管一条」，
  以及循环 MIDI 两轮的音符数 = 2 × 单轮音符数。
- `packages/midp/test/media.test.ts`：用假 `AudioSink` 断言播放器 `stop` 只触达
  自己那条声道、`Manager.playTone` 走 `playBeep` 且频率为 440Hz。
- 两条用例都做过**变异验证**：把实现退回「一律 `stop()`」后立刻失败。
