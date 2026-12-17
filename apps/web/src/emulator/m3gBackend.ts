import {
  prepareM3gBackendDraw,
  type M3gRenderBackend,
  type M3gRenderFrame,
  type Surface,
} from "@gausszhou/j2me";
import type { FramePresenter, GpuTextureFrame } from "./presenter.ts";
import type { RendererMode } from "./rendererMode.ts";
import { createGlProgram } from "./glShaders.ts";

export type M3gBackendPreference = "auto" | "webgl" | "software";

export function resolveM3gBackendPreference(
  raw: string | null | undefined,
): M3gBackendPreference {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "software" || value === "off" || value === "none") return "software";
  if (value === "webgl" || value === "webgl2" || value === "gpu" || value === "on") return "webgl";
  return "auto";
}

export function readM3gBackendPreference(): M3gBackendPreference {
  if (typeof window === "undefined") return "auto";
  return resolveM3gBackendPreference(new URLSearchParams(window.location.search).get("m3g"));
}

interface TextureCacheEntry {
  readonly texture: WebGLTexture;
  width: number;
  height: number;
  revision: number;
}

const VERTEX_SHADER = `#version 300 es
layout(location = 0) in vec4 aClip;
layout(location = 1) in vec4 aColor;
layout(location = 2) in vec2 aUv0;
layout(location = 3) in vec2 aUv1;
uniform vec4 uViewport;
uniform vec2 uTargetSize;
uniform vec2 uDepth;
out vec4 vColor;
out vec2 vUv0;
out vec2 vUv1;
out float vDistance;
void main() {
  float w = aClip.w;
  float ax = 2.0 * (uViewport.x + 0.5 * uViewport.z) / uTargetSize.x - 1.0;
  float bx = uViewport.z / uTargetSize.x;
  float ay = 2.0 * (uViewport.y + 0.5 * uViewport.w) / uTargetSize.y - 1.0;
  float by = -uViewport.w / uTargetSize.y;
  float az = uDepth.x + uDepth.y - 1.0;
  float bz = uDepth.y - uDepth.x;
  gl_Position = vec4(ax * w + bx * aClip.x, ay * w + by * aClip.y, az * w + bz * aClip.z, w);
  vColor = aColor;
  vUv0 = aUv0;
  vUv1 = aUv1;
  // 透视正确插值后，w 的插值结果等于软件光栅器的 1/interpolated(1/w)。
  vDistance = w;
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec4 vColor;
in vec2 vUv0;
in vec2 vUv1;
in float vDistance;
uniform sampler2D uTex0;
uniform sampler2D uTex1;
uniform int uHasTex0;
uniform int uHasTex1;
uniform mat3 uTexMatrix0;
uniform mat3 uTexMatrix1;
uniform int uTexBlend0;
uniform int uTexBlend1;
uniform int uTexFormat0;
uniform int uTexFormat1;
uniform vec3 uTexColor0;
uniform vec3 uTexColor1;
uniform float uAlphaFactor;
uniform float uAlphaThreshold;
uniform int uFogMode;
uniform vec3 uFogColor;
uniform vec2 uFogNearFar;
uniform float uFogDensity;
out vec4 outColor;

vec4 sampleTexture(sampler2D tex, vec2 uv, mat3 matrix, int format) {
  vec3 coord = matrix * vec3(uv, 1.0);
  vec2 st = abs(coord.z) > 1e-12 ? coord.xy / coord.z : coord.xy;
  vec4 p = texture(tex, st);
  if (format == 96) return vec4(0.0, 0.0, 0.0, p.a);
  if (format == 97) return vec4(p.r, p.r, p.r, 1.0);
  if (format == 98) return vec4(p.r, p.r, p.r, p.a);
  if (format == 99) return vec4(p.rgb, 1.0);
  return p;
}

vec4 combineTexture(vec4 base, vec4 tex, int format, int mode, vec3 blendColor) {
  float fr = base.r;
  float fg = base.g;
  float fb = base.b;
  float fa = base.a;
  float cr = tex.r;
  float cg = tex.g;
  float cb = tex.b;
  float ta = tex.a;
  if (mode == 228) { // FUNC_REPLACE
    if (format == 96) {
      fa = ta;
    } else if (format == 97) {
      fr = cr; fg = cg; fb = cb;
    } else if (format == 98) {
      fr = cr; fg = cg; fb = cb; fa = ta;
    } else if (format == 99) {
      fr = cr; fg = cg; fb = cb;
    } else {
      fr = cr; fg = cg; fb = cb; fa = ta;
    }
  } else if (mode == 227) { // FUNC_MODULATE
    if (format == 96) {
      fa = fa * ta;
    } else if (format == 97 || format == 98) {
      fr = fr * cr; fg = fg * cg; fb = fb * cb;
      if (format == 98) fa = fa * ta;
    } else if (format == 99) {
      fr = fr * cr; fg = fg * cg; fb = fb * cb;
    } else {
      fr = fr * cr; fg = fg * cg; fb = fb * cb;
      fa = fa * ta;
    }
  } else if (mode == 226) { // FUNC_DECAL
    if (format == 99) {
      fr = cr; fg = cg; fb = cb;
    } else if (format != 96 && format != 97 && format != 98) {
      fr = fr * (1.0 - ta) + cr * ta;
      fg = fg * (1.0 - ta) + cg * ta;
      fb = fb * (1.0 - ta) + cb * ta;
    }
  } else if (mode == 225) { // FUNC_BLEND
    if (format == 96) {
      fa = fa * ta;
    } else if (format == 97 || format == 99) {
      fr = fr * (1.0 - cr) + blendColor.r * cr;
      fg = fg * (1.0 - cg) + blendColor.g * cg;
      fb = fb * (1.0 - cb) + blendColor.b * cb;
    } else {
      fr = fr * (1.0 - cr) + blendColor.r * cr;
      fg = fg * (1.0 - cg) + blendColor.g * cg;
      fb = fb * (1.0 - cb) + blendColor.b * cb;
      if (format == 98 || (format != 97 && format != 99)) fa = fa * ta;
    }
  } else if (mode == 224) { // FUNC_ADD
    if (format == 96) {
      fa = fa * ta;
    } else if (format == 97 || format == 99) {
      fr = min(1.0, fr + blendColor.r);
      fg = min(1.0, fg + blendColor.g);
      fb = min(1.0, fb + blendColor.b);
    } else {
      fr = min(1.0, fr + blendColor.r);
      fg = min(1.0, fg + blendColor.g);
      fb = min(1.0, fb + blendColor.b);
      if (format == 98 || (format != 97 && format != 99)) fa = fa * ta;
    }
  }
  return clamp(vec4(fr, fg, fb, fa), 0.0, 1.0);
}

void main() {
  vec4 color = vColor;
  if (uHasTex0 == 1) {
    vec4 t = sampleTexture(uTex0, vUv0, uTexMatrix0, uTexFormat0);
    color = combineTexture(color, t, uTexFormat0, uTexBlend0, uTexColor0);
  }
  if (uHasTex1 == 1) {
    vec4 t = sampleTexture(uTex1, vUv1, uTexMatrix1, uTexFormat1);
    color = combineTexture(color, t, uTexFormat1, uTexBlend1, uTexColor1);
  }
  if (uFogMode != 0 && vDistance > 1e-12) {
    float factor;
    if (uFogMode == 1) {
      factor = clamp((uFogNearFar.y - vDistance) / max(1e-9, uFogNearFar.y - uFogNearFar.x), 0.0, 1.0);
    } else {
      factor = exp(-uFogDensity * vDistance);
    }
    color.rgb = color.rgb * factor + uFogColor * (1.0 - factor);
  }
  color.a *= uAlphaFactor;
  if (uAlphaThreshold > 0.0 && color.a < uAlphaThreshold) discard;
  outColor = color;
}`;

export interface WebM3gRenderBackend extends M3gRenderBackend {
  /** 返回目标 Surface 最近的 GPU 场景纹理；帧呈现器可直接采样合成。 */
  getCompositedFrame(pixels: Uint8ClampedArray): GpuTextureFrame | null;
}

export interface SharedM3gWebGl {
  readonly gl: WebGL2RenderingContext;
}

interface SurfaceGpuFrame {
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

/** 可选的 M3G WebGL2 光栅化后端。 */
class WebGlM3gBackend implements WebM3gRenderBackend {
  readonly kind = "webgl2";
  private readonly ownedCanvas: HTMLCanvasElement | null;
  private readonly sharedGl: WebGL2RenderingContext | null;
  private readonly gl: WebGL2RenderingContext;
  private readonly contextTarget: EventTarget | null;
  private readonly onContextLost: (event: Event) => void;
  private readonly surfaceFrames = new Map<Uint8ClampedArray, SurfaceGpuFrame>();
  /** 处于透明叠加层状态的画面：GPU 场景在其下，CPU 像素记录 2D 覆盖度。 */
  private readonly overlaySurfaces = new Map<Uint8ClampedArray, Surface>();
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly vbo: WebGLBuffer;
  private readonly dummyTexture: WebGLTexture;
  private readonly textureCache = new Map<object, TextureCacheEntry>();
  private readonly uniforms = new Map<string, WebGLUniformLocation | null>();

  private framebuffer: WebGLFramebuffer | null = null;
  private colorTexture: WebGLTexture | null = null;
  private depthBuffer: WebGLRenderbuffer | null = null;
  private targetWidth = 0;
  private targetHeight = 0;
  private readback = new Uint8Array(0);
  private disposed = false;
  private failed = false;

  constructor(
    ownedCanvas: HTMLCanvasElement | null,
    sharedGl: WebGL2RenderingContext | null,
    gl: WebGL2RenderingContext,
    program: WebGLProgram,
  ) {
    this.ownedCanvas = ownedCanvas;
    this.sharedGl = sharedGl;
    this.gl = gl;
    this.program = program;
    this.onContextLost = (event: Event) => {
      event.preventDefault();
      // 场景纹理/program/FBO 随上下文丢失失效，残留的叠加层标记也一并清掉；
      // 后端保持 failed，后续帧走软件光栅器，避免采样失效对象。
      this.failed = true;
      this.surfaceFrames.clear();
      this.clearOverlayFlags();
    };
    const contextCanvas = gl.canvas as unknown as EventTarget | null;
    this.contextTarget =
      contextCanvas && typeof contextCanvas.addEventListener === "function"
        ? contextCanvas
        : null;
    this.contextTarget?.addEventListener("webglcontextlost", this.onContextLost);
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) throw new Error("M3G WebGL 创建 VAO/VBO 失败");
    this.vao = vao;
    this.vbo = vbo;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    const stride = 12 * Float32Array.BYTES_PER_ELEMENT;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 16);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 32);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, stride, 40);
    gl.bindVertexArray(null);

    const dummy = gl.createTexture();
    if (!dummy) throw new Error("M3G WebGL 创建占位纹理失败");
    this.dummyTexture = dummy;
    gl.bindTexture(gl.TEXTURE_2D, dummy);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  private uniform(name: string): WebGLUniformLocation | null {
    if (!this.uniforms.has(name)) {
      this.uniforms.set(name, this.gl.getUniformLocation(this.program, name));
    }
    return this.uniforms.get(name) ?? null;
  }

  private ensureTarget(width: number, height: number): void {
    if (this.framebuffer && this.targetWidth === width && this.targetHeight === height) return;
    const gl = this.gl;
    this.deleteTarget();
    const texture = gl.createTexture();
    const framebuffer = gl.createFramebuffer();
    const depth = gl.createRenderbuffer();
    if (!texture || !framebuffer || !depth) throw new Error("M3G WebGL 创建离屏目标失败");
    this.colorTexture = texture;
    this.framebuffer = framebuffer;
    this.depthBuffer = depth;
    this.targetWidth = width;
    this.targetHeight = height;

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error(`M3G WebGL FBO 不完整：0x${status.toString(16)}`);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
  }

  private deleteTarget(): void {
    const gl = this.gl;
    if (this.framebuffer) gl.deleteFramebuffer(this.framebuffer);
    if (this.colorTexture) gl.deleteTexture(this.colorTexture);
    if (this.depthBuffer) gl.deleteRenderbuffer(this.depthBuffer);
    this.framebuffer = null;
    this.colorTexture = null;
    this.depthBuffer = null;
    this.targetWidth = 0;
    this.targetHeight = 0;
    this.surfaceFrames.clear();
  }

  private clearOverlayFlags(): void {
    for (const surface of this.overlaySurfaces.values()) surface.overlay = false;
    this.overlaySurfaces.clear();
  }

  private clearOverlayFor(pixels: Uint8ClampedArray): void {
    const surface = this.overlaySurfaces.get(pixels);
    if (!surface) return;
    surface.overlay = false;
    this.overlaySurfaces.delete(pixels);
  }

  private uploadTexture(image: {
    pixels: Uint8ClampedArray;
    width: number;
    height: number;
    revision: number;
  }): WebGLTexture {
    const gl = this.gl;
    let entry = this.textureCache.get(image);
    if (!entry) {
      const texture = gl.createTexture();
      if (!texture) throw new Error("M3G WebGL 创建纹理失败");
      entry = { texture, width: 0, height: 0, revision: -1 };
      this.textureCache.set(image, entry);
    }
    if (entry.width !== image.width || entry.height !== image.height || entry.revision !== image.revision) {
      gl.bindTexture(gl.TEXTURE_2D, entry.texture);
      const view = new Uint8Array(image.pixels.buffer, image.pixels.byteOffset, image.pixels.byteLength);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, image.width, image.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, view);
      entry.width = image.width;
      entry.height = image.height;
      entry.revision = image.revision;
    }
    return entry.texture;
  }

  renderFrame(frame: M3gRenderFrame): boolean {
    if (this.disposed || this.failed) return false;
    try {
      return this.renderFrameInternal(frame);
    } catch (error) {
      this.failed = true;
      console.warn("[m3g] WebGL2 后端失败，后续回落软件光栅器", error);
      return false;
    }
  }

  private renderFrameInternal(frame: M3gRenderFrame): boolean {
    if (!frame.clear) return false;
    if (frame.sprites.length > 0) return false;
    if (frame.clear.hasBackgroundImage) return false;
    if (frame.target.depthEnabled && !frame.clear.depthClear) return false;
    if (frame.view.depthNear !== 0 || frame.view.depthFar !== 1) return false;
    const { target, view } = frame;
    if (target.width <= 0 || target.height <= 0) return false;
    const gl = this.gl;
    if (gl.isContextLost()) return false;
    const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    if (target.width > maxSize || target.height > maxSize) return false;
    for (const draw of frame.draws) {
      if (draw.appearance.compositingMode?.blending === 67) return false; // MODULATE_X2
    }

    this.ensureTarget(target.width, target.height);
    const width = target.width;
    const height = target.height;
    const framebuffer = this.framebuffer!;
    const colorTexture = this.colorTexture!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, width, height);

    // 裁剪矩形使用与 framebuffer 行号一致的 top-down 坐标。
    const vp = view.viewport;
    const fullClear =
      frame.clear.colorClear &&
      vp.clipX === 0 &&
      vp.clipY === 0 &&
      vp.clipWidth === width &&
      vp.clipHeight === height;
    const directCompose = Boolean(
      this.sharedGl && target.gpuComposable === true && fullClear && target.surface,
    );
    this.surfaceFrames.delete(target.pixels);
    this.clearOverlayFor(target.pixels);

    // 先把目标已有像素作为底图上传，保留视口外的内容；整屏清屏时可以跳过。
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    if (!fullClear) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, colorTexture);
      const targetView = new Uint8Array(
        target.pixels.buffer,
        target.pixels.byteOffset,
        target.pixels.byteLength,
      );
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, targetView);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(vp.clipX, vp.clipY, vp.clipWidth, vp.clipHeight);

    const clear = frame.clear;
    if (clear.colorClear || (clear.depthClear && target.depthEnabled)) {
      gl.colorMask(true, true, true, true);
      gl.depthMask(true);
      gl.clearColor(
        ((clear.argb >>> 16) & 0xff) / 255,
        ((clear.argb >>> 8) & 0xff) / 255,
        (clear.argb & 0xff) / 255,
        ((clear.argb >>> 24) & 0xff) / 255,
      );
      gl.clearDepth(1);
      let bits = 0;
      if (clear.colorClear) bits |= gl.COLOR_BUFFER_BIT;
      if (clear.depthClear && target.depthEnabled) bits |= gl.DEPTH_BUFFER_BIT;
      if (bits !== 0) gl.clear(bits);
    }

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.uniform4f(this.uniform("uViewport"), vp.x, vp.y, vp.width, vp.height);
    gl.uniform2f(this.uniform("uTargetSize"), width, height);
    gl.uniform2f(this.uniform("uDepth"), view.depthNear, view.depthFar);

    for (const draw of frame.draws) {
      const prepared = prepareM3gBackendDraw(view, draw);
      if (prepared.vertexCount === 0) continue;
      const appearance = draw.appearance;
      const polygon = appearance.polygonMode;
      const culling = polygon?.culling ?? 160;
      const winding = polygon?.winding ?? 168;
      if (culling === 162) {
        gl.disable(gl.CULL_FACE);
      } else {
        gl.enable(gl.CULL_FACE);
        gl.cullFace(culling === 160 ? gl.BACK : gl.FRONT);
        gl.frontFace(winding === 169 ? gl.CCW : gl.CW);
      }

      const composite = appearance.compositingMode;
      const blending = composite?.blending ?? 68;
      const depthTest = target.depthEnabled && (composite?.depthTest ?? true);
      const depthWrite = target.depthEnabled && (composite?.depthWrite ?? true);
      if (depthTest) {
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LESS);
      } else {
        gl.disable(gl.DEPTH_TEST);
      }
      gl.depthMask(depthWrite);
      gl.colorMask(
        composite?.colorWrite ?? true,
        composite?.colorWrite ?? true,
        composite?.colorWrite ?? true,
        composite?.alphaWrite ?? true,
      );
      if (blending === 68) {
        gl.disable(gl.BLEND);
      } else {
        gl.enable(gl.BLEND);
        gl.blendEquation(gl.FUNC_ADD);
        if (blending === 64) {
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        } else if (blending === 65) {
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE);
        } else if (blending === 66) {
          gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.DST_ALPHA, gl.ZERO);
        } else {
          return false;
        }
      }

      gl.uniform1f(this.uniform("uAlphaFactor"), draw.alphaFactor);
      gl.uniform1f(this.uniform("uAlphaThreshold"), composite?.alphaThreshold ?? 0);

      const fog = appearance.fog;
      if (fog) {
        const fogMode = fog.mode === 81 ? 1 : 2;
        gl.uniform1i(this.uniform("uFogMode"), fogMode);
        gl.uniform3f(
          this.uniform("uFogColor"),
          ((fog.color >>> 16) & 0xff) / 255,
          ((fog.color >>> 8) & 0xff) / 255,
          (fog.color & 0xff) / 255,
        );
        gl.uniform2f(this.uniform("uFogNearFar"), fog.near, fog.far);
        gl.uniform1f(this.uniform("uFogDensity"), fog.density);
      } else {
        gl.uniform1i(this.uniform("uFogMode"), 0);
      }

      for (let unit = 0; unit < 2; unit += 1) {
        const info = prepared.textures[unit];
        const has = info ? 1 : 0;
        gl.uniform1i(this.uniform(unit === 0 ? "uHasTex0" : "uHasTex1"), has);
        if (!info) {
          gl.activeTexture(unit === 0 ? gl.TEXTURE0 : gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, this.dummyTexture);
          continue;
        }
        const texture = this.uploadTexture(info.image);
        const state = info.state;
        gl.activeTexture(unit === 0 ? gl.TEXTURE0 : gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        const filter = state.imageFilter === 210 ? gl.NEAREST : gl.LINEAR;
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(
          gl.TEXTURE_2D,
          gl.TEXTURE_WRAP_S,
          info.wrapS === 241 ? gl.REPEAT : gl.CLAMP_TO_EDGE,
        );
        gl.texParameteri(
          gl.TEXTURE_2D,
          gl.TEXTURE_WRAP_T,
          info.wrapT === 241 ? gl.REPEAT : gl.CLAMP_TO_EDGE,
        );
        const m = info.matrix;
        gl.uniformMatrix3fv(this.uniform(unit === 0 ? "uTexMatrix0" : "uTexMatrix1"), false, [
          m[0]!,
          m[4]!,
          m[12]!,
          m[1]!,
          m[5]!,
          m[13]!,
          m[3]!,
          m[7]!,
          m[15]!,
        ]);
        gl.uniform1i(
          this.uniform(unit === 0 ? "uTexBlend0" : "uTexBlend1"),
          info.blend,
        );
        gl.uniform1i(
          this.uniform(unit === 0 ? "uTexFormat0" : "uTexFormat1"),
          info.format,
        );
        gl.uniform3f(
          this.uniform(unit === 0 ? "uTexColor0" : "uTexColor1"),
          info.blendR,
          info.blendG,
          info.blendB,
        );
      }
      gl.uniform1i(this.uniform("uTex0"), 0);
      gl.uniform1i(this.uniform("uTex1"), 1);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, prepared.vertices, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, prepared.vertexCount);
    }

    gl.bindVertexArray(null);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (directCompose) {
      // 场景留在 GPU 纹理里；CPU Surface 只保存 releaseTarget 之后的 2D 叠加层。
      target.pixels.fill(0);
      const surface = target.surface;
      if (surface) {
        surface.overlay = true;
        this.overlaySurfaces.set(target.pixels, surface);
      }
      this.surfaceFrames.set(target.pixels, {
        texture: colorTexture,
        width,
        height,
      });
      return true;
    }

    // 读回整帧到核心 Surface（rgba8 / top-down 行序）。
    const bytes = width * height * 4;
    if (this.readback.length !== bytes) this.readback = new Uint8Array(bytes);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, this.readback);
    target.pixels.set(this.readback);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return true;
  }

  getCompositedFrame(pixels: Uint8ClampedArray): GpuTextureFrame | null {
    if (this.disposed || this.failed || !this.sharedGl) return null;
    const frame = this.surfaceFrames.get(pixels);
    if (!frame) return null;
    return {
      gl: this.sharedGl,
      texture: frame.texture,
      width: frame.width,
      height: frame.height,
    };
  }

  transferGpuFrame(
    sourcePixels: Uint8ClampedArray,
    targetPixels: Uint8ClampedArray,
    targetSurface?: Surface,
  ): void {
    if (this.disposed) return;
    const frame = this.surfaceFrames.get(sourcePixels);
    if (frame) {
      this.surfaceFrames.set(targetPixels, frame);
      const sourceSurface = this.overlaySurfaces.get(sourcePixels);
      if (sourceSurface) {
        sourceSurface.overlay = false;
        this.overlaySurfaces.delete(sourcePixels);
      }
      if (targetSurface) {
        this.clearOverlayFor(targetPixels);
        targetSurface.overlay = true;
        this.overlaySurfaces.set(targetPixels, targetSurface);
      }
      return;
    }
    this.surfaceFrames.delete(targetPixels);
    this.clearOverlayFor(targetPixels);
    this.clearOverlayFor(sourcePixels);
  }

  invalidateGpuFrame(pixels: Uint8ClampedArray): void {
    this.surfaceFrames.delete(pixels);
    this.clearOverlayFor(pixels);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    this.contextTarget?.removeEventListener("webglcontextlost", this.onContextLost);
    this.clearOverlayFlags();
    this.deleteTarget();
    for (const entry of this.textureCache.values()) gl.deleteTexture(entry.texture);
    this.textureCache.clear();
    gl.deleteTexture(this.dummyTexture);
    gl.deleteBuffer(this.vbo);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
    if (this.ownedCanvas) {
      this.ownedCanvas.width = 0;
      this.ownedCanvas.height = 0;
    }
  }
}

/** 可在运行时替换底层实现的后端槽，让已安装 M3G 的会话跟随渲染器设置切换。 */
export interface WebM3gBackendSlot extends WebM3gRenderBackend {
  readonly kind: string;
  readonly active: WebM3gRenderBackend | null;
  set(backend: WebM3gRenderBackend | null): void;
}

export function createM3gBackendSlot(): WebM3gBackendSlot {
  let current: WebM3gRenderBackend | null = null;
  let disposed = false;
  return {
    get kind() {
      return current?.kind ?? "none";
    },
    get active() {
      return current;
    },
    set(backend) {
      if (disposed) {
        backend?.dispose();
        return;
      }
      const previous = current;
      current = backend;
      previous?.dispose();
    },
    renderFrame(frame) {
      return current?.renderFrame(frame) ?? false;
    },
    transferGpuFrame(source, target, targetSurface) {
      current?.transferGpuFrame?.(source, target, targetSurface);
    },
    invalidateGpuFrame(pixels) {
      current?.invalidateGpuFrame?.(pixels);
    },
    getCompositedFrame(pixels) {
      return current?.getCompositedFrame(pixels) ?? null;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const previous = current;
      current = null;
      previous?.dispose();
    },
  };
}

/**
 * 按渲染器设置把 M3G 后端同步到槽里。
 *
 * Canvas2D 默认不创建 GPU 后端；用户切到 WebGL 后才按 `?m3g=` 启动，
 * 已装有槽的后端会话无需重建运行时就立即生效。
 */
export function syncM3gBackend(
  slot: WebM3gBackendSlot,
  rendererMode: RendererMode,
  presenter: FramePresenter | null,
): void {
  if (rendererMode !== "webgl") {
    slot.set(null);
    return;
  }
  const preference = readM3gBackendPreference();
  if (preference === "software") {
    slot.set(null);
    return;
  }
  const sharedGl = presenter?.webgl2Context;
  slot.set(
    createM3gWebGlBackend(preference, sharedGl ? { gl: sharedGl } : undefined),
  );
}

/**
 * 创建可选的 M3G WebGL2 后端；不可用或显式关闭（`?m3g=software`）返回 null。
 */
export function createM3gWebGlBackend(
  preference: M3gBackendPreference = "auto",
  shared?: SharedM3gWebGl,
): WebM3gRenderBackend | null {
  if (preference === "software") return null;
  let ownedCanvas: HTMLCanvasElement | null = null;
  let gl: WebGL2RenderingContext | null = shared?.gl ?? null;
  if (!gl) {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    const attributes: WebGLContextAttributes = {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
    };
    gl = canvas.getContext("webgl2", attributes) as WebGL2RenderingContext | null;
    if (!gl) return null;
    ownedCanvas = canvas;
  }
  try {
    if (preference === "auto") {
      const debug = gl.getExtension("WEBGL_debug_renderer_info");
      const renderer = debug
        ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL))
        : String(gl.getParameter(gl.RENDERER));
      if (/swiftshader|llvmpipe|software/i.test(renderer)) {
        // 共享上下文属于宿主呈现器，不能在这里丢掉它。
        if (ownedCanvas) gl.getExtension("WEBGL_lose_context")?.loseContext();
        return null;
      }
    }
    const program = createGlProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER, "M3G WebGL");
    return new WebGlM3gBackend(
      ownedCanvas,
      shared ? gl : null,
      gl,
      program,
    );
  } catch (error) {
    console.warn("[m3g] 无法初始化 WebGL2 后端，使用软件光栅器", error);
    return null;
  }
}
