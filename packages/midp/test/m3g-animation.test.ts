import { Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

const P = "javax/microedition/m3g";
const GROUP = `${P}/Group`;
const WORLD = `${P}/World`;
const KEYFRAME = `${P}/KeyframeSequence`;
const TRACK = `${P}/AnimationTrack`;
const CONTROLLER = `${P}/AnimationController`;

function harness() {
  const runtime: Runtime = createRuntime();
  installLcdui(runtime, new DisplayHost(16, 16));
  const vm = new Interpreter(runtime);
  const make = (className: string, descriptor = "()V", args: number[] = []) => {
    const handle = runtime.allocateObject(className);
    vm.invokeVirtual(handle, "<init>", descriptor, args);
    return handle;
  };
  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    vm.invokeVirtual(handle, name, descriptor, args);
  const floatArray = (values: number[]) => {
    const handle = runtime.allocateArray("F", values.length);
    runtime.arrayAt(handle).values.splice(0, values.length, ...values);
    return handle;
  };
  const readFloats = (handle: number, count: number) => {
    const out = floatArray(new Array(count).fill(0));
    call(handle, "getTranslation", "([F)V", [out]);
    return runtime.arrayAt(out).values.slice(0, count);
  };
  return { runtime, vm, make, call, floatArray, readFloats };
}

/** 构造一个绑定到 TRANSLATION 的线性序列：0ms→(0,0,0)，1000ms→(10,20,30)。 */
function translationTrack(h: ReturnType<typeof harness>, duration = 1000) {
  const sequence = h.make(KEYFRAME, "(III)V", [2, 3, 176]);
  h.call(sequence, "setDuration", "(I)V", [duration]);
  h.call(sequence, "setKeyframe", "(II[F)V", [0, 0, h.floatArray([0, 0, 0])]);
  h.call(sequence, "setKeyframe", "(II[F)V", [1, duration, h.floatArray([10, 20, 30])]);
  const controller = h.make(CONTROLLER);
  const track = h.make(TRACK, `(L${KEYFRAME};I)V`, [sequence, 275]);
  h.call(track, "setController", `(L${CONTROLLER};)V`, [controller]);
  return { sequence, controller, track };
}

describe("M3G-3 关键帧动画", () => {
  it("LINEAR 插值 + 控制器时间映射 + 递归 animate", () => {
    const h = harness();
    const world = h.make(WORLD);
    const group = h.make(GROUP);
    h.call(world, "addChild", `(L${P}/Node;)V`, [group]);
    const { track } = translationTrack(h);
    h.call(group, "addAnimationTrack", `(L${TRACK};)V`, [track]);

    expect(h.call(world, "animate", "(I)I", [500])).toBe(1);
    expect(h.readFloats(group, 3).map(Math.round)).toEqual([5, 10, 15]);
    h.call(world, "animate", "(I)I", [1000]);
    expect(h.readFloats(group, 3).map(Math.round)).toEqual([10, 20, 30]);
  });

  it("STEP 保持前一个关键帧，SLERP 对四元数球面插值", () => {
    const h = harness();
    const group = h.make(GROUP);
    const step = h.make(KEYFRAME, "(III)V", [2, 1, 180]);
    h.call(step, "setDuration", "(I)V", [100]);
    h.call(step, "setKeyframe", "(II[F)V", [0, 0, h.floatArray([1])]);
    h.call(step, "setKeyframe", "(II[F)V", [1, 100, h.floatArray([9])]);
    const stepController = h.make(CONTROLLER);
    const stepTrack = h.make(TRACK, `(L${KEYFRAME};I)V`, [step, 256]);
    h.call(stepTrack, "setController", `(L${CONTROLLER};)V`, [stepController]);
    h.call(group, "addAnimationTrack", `(L${TRACK};)V`, [stepTrack]);
    h.call(group, "animate", "(I)I", [50]);
    expect(h.call(group, "getAlphaFactor", "()F")).toBe(1);

    const sequence = h.make(KEYFRAME, "(III)V", [2, 4, 177]);
    h.call(sequence, "setDuration", "(I)V", [100]);
    // 0° 与 180° 绕 Z 轴的四元数
    h.call(sequence, "setKeyframe", "(II[F)V", [0, 0, h.floatArray([0, 0, 0, 1])]);
    h.call(sequence, "setKeyframe", "(II[F)V", [1, 100, h.floatArray([0, 0, 1, 0])]);
    const controller = h.make(CONTROLLER);
    const track = h.make(TRACK, `(L${KEYFRAME};I)V`, [sequence, 268]);
    h.call(track, "setController", `(L${CONTROLLER};)V`, [controller]);
    const rotated = h.make(GROUP);
    h.call(rotated, "addAnimationTrack", `(L${TRACK};)V`, [track]);
    h.call(rotated, "animate", "(I)I", [50]);
    const orientation = h.floatArray([0, 0, 0, 0]);
    h.call(rotated, "getOrientation", "([F)V", [orientation]);
    const q = h.runtime.arrayAt(orientation).values;
    // getOrientation 返回 (角度, 轴 x, y, z)：一半旋转就是绕 Z 轴 90°。
    expect(q[0]).toBeCloseTo(90, 4);
    expect(q[1]).toBeCloseTo(0, 5);
    expect(q[2]).toBeCloseTo(0, 5);
    expect(q[3]).toBeCloseTo(1, 5);
  });

  it("控制器速度/权重与活动区间", () => {
    const h = harness();
    const { controller } = translationTrack(h);
    const group = h.make(GROUP);
    const track = h.make(TRACK, `(L${KEYFRAME};I)V`, [h.make(KEYFRAME, "(III)V", [2, 3, 176]), 275]);
    const sequence = h.call(track, "getKeyframeSequence", `()L${KEYFRAME};`)!;
    h.call(sequence, "setDuration", "(I)V", [1000]);
    h.call(sequence, "setKeyframe", "(II[F)V", [0, 0, h.floatArray([0, 0, 0])]);
    h.call(sequence, "setKeyframe", "(II[F)V", [1, 1000, h.floatArray([10, 0, 0])]);
    h.call(track, "setController", `(L${CONTROLLER};)V`, [controller]);
    h.call(group, "addAnimationTrack", `(L${TRACK};)V`, [track]);

    // 50% 速度、50% 权重：世界 500ms → 序列 250ms → 目标 2.5，混合后 1.25
    h.call(controller, "setSpeed", "(FI)V", [0.5, 0]);
    h.call(controller, "setWeight", "(F)V", [0.5]);
    h.call(group, "animate", "(I)I", [500]);
    expect(h.readFloats(group, 3)[0]).toBeCloseTo(1.25, 5);

    // 活动区间外不更新
    h.call(controller, "setActiveInterval", "(II)V", [1000, 2000]);
    h.call(group, "animate", "(I)I", [0]);
    expect(h.readFloats(group, 3)[0]).toBeCloseTo(1.25, 5);
  });

  it("find / getReferences 沿场景图可达引用遍历", () => {
    const h = harness();
    const world = h.make(WORLD);
    const group = h.make(GROUP);
    const child = h.make(GROUP);
    h.call(group, "addChild", `(L${P}/Node;)V`, [child]);
    h.call(world, "addChild", `(L${P}/Node;)V`, [group]);
    h.call(child, "setUserID", "(I)V", [42]);
    expect(h.call(world, "find", `(I)L${P}/Object3D;`, [42])).toBe(child);
    expect(h.call(world, "find", `(I)L${P}/Object3D;`, [43])).toBe(0);

    const count = h.call(world, "getReferences", `([L${P}/Object3D;)I`, [0]) as number;
    expect(count).toBe(1);
    const out = h.runtime.allocateArray(`L${P}/Object3D;`, count);
    h.call(world, "getReferences", `([L${P}/Object3D;)I`, [out]);
    expect(h.runtime.arrayAt(out).values[0]).toBe(group);
  });

  it("LOOP 首尾相接并在 duration 处回到起点", () => {
    const h = harness();
    const { sequence, track, controller } = translationTrack(h, 100);
    h.call(sequence, "setRepeatMode", "(I)V", [193]);
    h.call(sequence, "setKeyframe", "(II[F)V", [0, 0, h.floatArray([0, 0, 0])]);
    h.call(sequence, "setKeyframe", "(II[F)V", [1, 50, h.floatArray([10, 0, 0])]);
    h.call(sequence, "setValidRange", "(II)V", [0, 1]);
    void controller;
    const group = h.make(GROUP);
    h.call(group, "addAnimationTrack", `(L${TRACK};)V`, [track]);
    // 75ms：50→100 之间，回到 0 的一半，即 5
    h.call(group, "animate", "(I)I", [75]);
    expect(h.readFloats(group, 3)[0]).toBeCloseTo(5, 5);
    h.call(group, "animate", "(I)I", [100]);
    expect(h.readFloats(group, 3)[0]).toBeCloseTo(0, 5);
  });
});
