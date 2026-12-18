/** WebGL1 / WebGL2 共用的 shader 编译、program 链接与能力封装。 */
export type AnyGl = WebGLRenderingContext | WebGL2RenderingContext;

export interface GlAttribBinding {
  readonly location: number;
  readonly name: string;
}

export type GlVertexArrayHandle = WebGLVertexArrayObject | WebGLVertexArrayObjectOES;

/** WebGL1/2 差异封装：shader 链接绑定、VAO 回退与 uniform 上限查询。 */
export interface GlCapabilities {
  readonly gl: AnyGl;
  readonly webgl2: boolean;
  /** 颜色纹理/FBO 纹理的内部格式：WebGL2 用 RGBA8，WebGL1 用 RGBA。 */
  readonly colorInternalFormat: number;
  /** 深度 renderbuffer 格式：WebGL2 用 DEPTH_COMPONENT24，WebGL1 用 DEPTH_COMPONENT16。 */
  readonly depthRenderbufferFormat: number;
  /** WebGL2 原生 VAO 或 OES_vertex_array_object；两者都没有时返回 null。 */
  createVertexArray(): GlVertexArrayHandle | null;
  bindVertexArray(vao: GlVertexArrayHandle | null): void;
  deleteVertexArray(vao: GlVertexArrayHandle | null): void;
  /** 查询 MAX_VERTEX_UNIFORM_VECTORS；不可用时返回 WebGL1 规范下限 128。 */
  maxVertexUniformVectors(): number;
  /** 查询 MAX_FRAGMENT_UNIFORM_VECTORS；不可用时返回 WebGL1 规范下限 16。 */
  maxFragmentUniformVectors(): number;
}

/** GLSL ES 1.00 fragment shader 的精度头：有 highp 用 highp，否则回退 mediump。 */
export const GLSL1_FRAGMENT_PRECISION = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif`;

/** 顶点输入声明：WebGL2 用 `layout(location=)`，WebGL1 用 `attribute`。 */
export function glslAttributeDecl(
  webgl2: boolean,
  location: number,
  type: string,
  name: string,
): string {
  return webgl2
    ? `layout(location = ${location}) in ${type} ${name};`
    : `attribute ${type} ${name};`;
}

/** 顶点着色器输出 / 片元着色器输入声明：WebGL2 用 `out`/`in`，WebGL1 用 `varying`。 */
export function glslVaryingDecl(webgl2: boolean, type: string, name: string): string {
  return `${webgl2 ? "out" : "varying"} ${type} ${name};`;
}

/** 片元着色器输入声明。 */
export function glslFragmentInputDecl(webgl2: boolean, type: string, name: string): string {
  return `${webgl2 ? "in" : "varying"} ${type} ${name};`;
}

/** 推断上下文是否为 WebGL2：特性探测，不依赖全局 WebGL2RenderingContext 构造器。 */
export function isWebGL2Context(gl: AnyGl): boolean {
  return typeof (gl as WebGL2RenderingContext).createVertexArray === "function";
}

/**
 * 封装 WebGL1/2 能力差异。
 *
 * `webgl2` 省略时按上下文是否提供 WebGL2 的 `createVertexArray` 探测；
 * 显式传入可支持测试替身与共享呈现器场景。
 */
export function createGlCapabilities(gl: AnyGl, webgl2?: boolean): GlCapabilities {
  const isWebgl2 = webgl2 ?? isWebGL2Context(gl);
  const gl2 = isWebgl2 ? (gl as WebGL2RenderingContext) : null;
  const nativeVao = Boolean(gl2 && typeof gl2.createVertexArray === "function");
  let vaoExtension: OES_vertex_array_object | null = null;
  if (!nativeVao && typeof gl.getExtension === "function") {
    vaoExtension =
      (gl.getExtension("OES_vertex_array_object") as OES_vertex_array_object | null | undefined) ??
      null;
  }
  const colorInternalFormat = gl2 ? gl2.RGBA8 : gl.RGBA;
  const depthRenderbufferFormat = gl2 ? gl2.DEPTH_COMPONENT24 : gl.DEPTH_COMPONENT16;
  return {
    gl,
    webgl2: isWebgl2,
    colorInternalFormat,
    depthRenderbufferFormat,
    createVertexArray() {
      if (nativeVao && gl2) return gl2.createVertexArray();
      if (vaoExtension) return vaoExtension.createVertexArrayOES();
      return null;
    },
    bindVertexArray(vao) {
      if (nativeVao && gl2) {
        gl2.bindVertexArray(vao as WebGLVertexArrayObject | null);
      } else if (vaoExtension) {
        vaoExtension.bindVertexArrayOES(vao as WebGLVertexArrayObjectOES | null);
      }
    },
    deleteVertexArray(vao) {
      if (!vao) return;
      if (nativeVao && gl2) {
        gl2.deleteVertexArray(vao as WebGLVertexArrayObject);
      } else if (vaoExtension) {
        vaoExtension.deleteVertexArrayOES(vao as WebGLVertexArrayObjectOES);
      }
    },
    maxVertexUniformVectors() {
      return uniformLimit(gl, gl.MAX_VERTEX_UNIFORM_VECTORS, 128);
    },
    maxFragmentUniformVectors() {
      return uniformLimit(gl, gl.MAX_FRAGMENT_UNIFORM_VECTORS, 16);
    },
  };
}

function uniformLimit(gl: AnyGl, pname: number, fallback: number): number {
  if (typeof gl.getParameter !== "function") return fallback;
  const value = gl.getParameter(pname) as unknown;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

export function createGlShader(
  gl: AnyGl,
  type: number,
  source: string,
  label = "WebGL",
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error(`${label} 创建 shader 失败`);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? "未知错误";
    gl.deleteShader(shader);
    throw new Error(`${label} shader 编译失败：${log}`);
  }
  return shader;
}

/**
 * 编译并链接 program。
 *
 * 传入 `attribBindings` 时在 link 前调用 `bindAttribLocation`；GLSL ES 1.00
 * 没有 `layout(location=)`，WebGL1 变体依赖这里的绑定保持固定 attribute 位置。
 */
export function createGlProgram(
  gl: AnyGl,
  vertexSource: string,
  fragmentSource: string,
  label = "WebGL",
  attribBindings?: readonly GlAttribBinding[],
): WebGLProgram {
  const vertex = createGlShader(gl, gl.VERTEX_SHADER, vertexSource, label);
  const fragment = createGlShader(gl, gl.FRAGMENT_SHADER, fragmentSource, label);
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    throw new Error(`${label} 创建 program 失败`);
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  if (attribBindings) {
    for (const binding of attribBindings) {
      gl.bindAttribLocation(program, binding.location, binding.name);
    }
  }
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? "未知错误";
    gl.deleteProgram(program);
    throw new Error(`${label} program 链接失败：${log}`);
  }
  return program;
}
