/** WebGL1 / WebGL2 共用的 shader 编译与 program 链接辅助。 */
export type AnyGl = WebGLRenderingContext | WebGL2RenderingContext;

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

export function createGlProgram(
  gl: AnyGl,
  vertexSource: string,
  fragmentSource: string,
  label = "WebGL",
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
