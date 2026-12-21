import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { Interpreter, Jar, Suite, createRuntime } from "../../../packages/j2me/src/index.ts";
import { DisplayHost, installLcdui } from "../../../packages/midp/src/index.ts";

/** Node 侧无头 MIDlet 会话：复用真实的 VM/DisplayHost 与事件泵。 */
export class HeadlessMidlet {
  constructor({
    jarPath,
    midletIndex = 0,
    width = 240,
    height = 320,
    storage,
    silentOutput = false,
  }) {
    this.jarPath = jarPath;
    this.midletIndex = midletIndex;
    this.suite = Suite.fromJar(new Jar(new Uint8Array(readFileSync(jarPath))));
    this.runtime = createRuntime();
    this.host = storage
      ? new DisplayHost(width, height, storage, {
          playPcm: () => {},
          playTone: () => {},
          playMidi: () => {},
          stop: () => {},
        })
      : new DisplayHost(width, height);
    this.host.enableEventThread();
    installLcdui(this.runtime, this.host);
    for (const [key, value] of this.suite.attributes.entries()) {
      this.host.properties.set(key, value);
    }
    this.runtime.loadSuite(this.suite);
    if (silentOutput) this.runtime.setOutputHandler(() => undefined);

    this.interpreter = new Interpreter(this.runtime);
    this.host.interpreter = this.interpreter;
    this.pumpCount = 0;
    let inPump = false;
    this.host.onServiceRepaints = () => {
      if (inPump) return;
      inPump = true;
      try {
        this.pumpCount += 1;
        this.host.dispatchEvents(this.interpreter);
        if (this.host.repaintRequested) this.host.render(this.interpreter);
      } finally {
        inPump = false;
      }
    };
    this.midlet = undefined;
  }

  get className() {
    return this.suite.midlets[this.midletIndex]?.className ?? "";
  }

  start(midletIndex = this.midletIndex) {
    this.midletIndex = midletIndex;
    const midlet = this.interpreter.newInstance(this.className, "()V");
    this.midlet = midlet;
    this.interpreter.beginVirtual(midlet, "startApp", "()V");
    return midlet;
  }

  runSlice(instructions = 20000) {
    return this.interpreter.runSlice(instructions);
  }

  pumpEvents() {
    this.host.dispatchEvents(this.interpreter);
  }

  render() {
    this.host.render(this.interpreter);
  }

  press(code) {
    this.host.keyPressed(this.interpreter, code);
    this.host.keyReleased(this.interpreter, code);
    this.host.dispatchEvents(this.interpreter);
  }

  /** 运行固定毫秒数；`alwaysRender=true` 每拍渲染，false 仅在请求重绘时渲染。 */
  async runFor(
    ms,
    { instructions = 20000, sleepMs = 1, alwaysRender = true, onEach } = {},
  ) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const stepped = this.interpreter.runSlice(instructions);
      this.host.dispatchEvents(this.interpreter);
      if (alwaysRender) this.host.render(this.interpreter);
      else if (this.host.repaintRequested) this.host.render(this.interpreter);
      onEach?.(stepped);
      await delay(sleepMs);
    }
  }

  describeThreads() {
    return this.interpreter.describeThreads();
  }
}
