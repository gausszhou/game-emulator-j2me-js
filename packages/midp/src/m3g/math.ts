/**
 * M3G 用的 4×4 矩阵与四元数工具。
 *
 * 约定与 JSR-184 一致：16 个元素按**行主序**存储，平移在第 4 列；
 * 列向量做 `p' = M * p`，连续变换从右向左作用。
 */
export type Mat4 = number[];
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export function identity(): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

export function matMul(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16);
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      out[row * 4 + col] =
        (a[row * 4] ?? 0) * (b[col] ?? 0) +
        (a[row * 4 + 1] ?? 0) * (b[4 + col] ?? 0) +
        (a[row * 4 + 2] ?? 0) * (b[8 + col] ?? 0) +
        (a[row * 4 + 3] ?? 0) * (b[12 + col] ?? 0);
    }
  }
  return out;
}

/** 4×4 矩阵乘 4 维向量。 */
export function matApply4(m: Mat4, x: number, y: number, z: number, w: number): [number, number, number, number] {
  return [
    (m[0] ?? 0) * x + (m[1] ?? 0) * y + (m[2] ?? 0) * z + (m[3] ?? 0) * w,
    (m[4] ?? 0) * x + (m[5] ?? 0) * y + (m[6] ?? 0) * z + (m[7] ?? 0) * w,
    (m[8] ?? 0) * x + (m[9] ?? 0) * y + (m[10] ?? 0) * z + (m[11] ?? 0) * w,
    (m[12] ?? 0) * x + (m[13] ?? 0) * y + (m[14] ?? 0) * z + (m[15] ?? 0) * w,
  ];
}

export function matTranspose(m: Mat4): Mat4 {
  const out = new Array<number>(16);
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      out[col * 4 + row] = m[row * 4 + col] ?? 0;
    }
  }
  return out;
}

/** 返回逆矩阵；奇异矩阵返回 null。 */
export function matInvert(m: Mat4): Mat4 | null {
  const a = new Array<number>(32);
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 4; col += 1) a[row * 8 + col] = m[row * 4 + col] ?? 0;
    for (let col = 0; col < 4; col += 1) a[row * 8 + 4 + col] = row === col ? 1 : 0;
  }
  for (let col = 0; col < 4; col += 1) {
    let pivot = col;
    let best = Math.abs(a[pivot * 8 + col] ?? 0);
    for (let row = col + 1; row < 4; row += 1) {
      const value = Math.abs(a[row * 8 + col] ?? 0);
      if (value > best) {
        best = value;
        pivot = row;
      }
    }
    if (best < 1e-12) return null;
    if (pivot !== col) {
      for (let k = 0; k < 8; k += 1) {
        const tmp = a[col * 8 + k] ?? 0;
        a[col * 8 + k] = a[pivot * 8 + k] ?? 0;
        a[pivot * 8 + k] = tmp;
      }
    }
    const divisor = a[col * 8 + col] ?? 1;
    for (let k = 0; k < 8; k += 1) a[col * 8 + k] = (a[col * 8 + k] ?? 0) / divisor;
    for (let row = 0; row < 4; row += 1) {
      if (row === col) continue;
      const factor = a[row * 8 + col] ?? 0;
      if (factor === 0) continue;
      for (let k = 0; k < 8; k += 1) {
        a[row * 8 + k] = (a[row * 8 + k] ?? 0) - factor * (a[col * 8 + k] ?? 0);
      }
    }
  }
  const out = new Array<number>(16);
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 4; col += 1) out[row * 4 + col] = a[row * 8 + 4 + col] ?? 0;
  }
  return out;
}

export function matTranslate(tx: number, ty: number, tz: number): Mat4 {
  return [1, 0, 0, tx, 0, 1, 0, ty, 0, 0, 1, tz, 0, 0, 0, 1];
}

export function matScale(sx: number, sy: number, sz: number): Mat4 {
  return [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, 0, 0, 0, 1];
}

export function quatNormalize(q: Quat): Quat | null {
  const length = Math.hypot(q[0], q[1], q[2], q[3]);
  if (!Number.isFinite(length) || length === 0) return null;
  return [q[0] / length, q[1] / length, q[2] / length, q[3] / length];
}

export function quatMultiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function quatFromAxisAngle(angleDegrees: number, ax: number, ay: number, az: number): Quat | null {
  const length = Math.hypot(ax, ay, az);
  if (length === 0) {
    if (angleDegrees === 0) return [0, 0, 0, 1];
    return null;
  }
  const half = ((angleDegrees * Math.PI) / 180) * 0.5;
  const s = Math.sin(half) / length;
  return [ax * s, ay * s, az * s, Math.cos(half)];
}

export function quatToMatrix(q: Quat): Mat4 {
  const [x, y, z, w] = q;
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - z * w),
    2 * (x * z + y * w),
    0,
    2 * (x * y + z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z - x * w),
    0,
    2 * (x * z - y * w),
    2 * (y * z + x * w),
    1 - 2 * (x * x + y * y),
    0,
    0,
    0,
    0,
    1,
  ];
}

/** 四元数 → (角度[度], 单位轴)；角度为 0 时返回 X 轴。 */
export function quatToAxisAngle(q: Quat): { angle: number; axis: Vec3 } {
  const normalized = quatNormalize(q) ?? [0, 0, 0, 1];
  const [x, y, z, w] = normalized;
  const sinHalf = Math.hypot(x, y, z);
  if (sinHalf < 1e-7) {
    const length = Math.hypot(x, y, z);
    if (length < 1e-7) return { angle: 0, axis: [1, 0, 0] };
    return { angle: 0, axis: [x / length, y / length, z / length] };
  }
  const angle = (2 * Math.atan2(sinHalf, w) * 180) / Math.PI;
  return { angle, axis: [x / sinHalf, y / sinHalf, z / sinHalf] };
}

/** 透视投影矩阵（Camera.setPerspective 的规范公式）。 */
export function cameraPerspective(fovy: number, aspectRatio: number, near: number, far: number): Mat4 {
  const d = far - near;
  if (d === 0) return new Array<number>(16).fill(0);
  const h = Math.tan((fovy * Math.PI) / 360);
  const w = aspectRatio * h;
  return [
    1 / w, 0, 0, 0,
    0, 1 / h, 0, 0,
    0, 0, -(near + far) / d, (-2 * near * far) / d,
    0, 0, -1, 0,
  ];
}

/** 平行投影矩阵（Camera.setParallel 的规范公式）。 */
export function cameraParallel(fovy: number, aspectRatio: number, near: number, far: number): Mat4 {
  const d = far - near;
  if (d === 0) return new Array<number>(16).fill(0);
  const h = fovy;
  const w = aspectRatio * h;
  return [
    2 / w, 0, 0, 0,
    0, 2 / h, 0, 0,
    0, 0, -2 / d, -(near + far) / d,
    0, 0, 0, 1,
  ];
}

/** 从平移/四元数朝向/缩放/通用矩阵合成 T * R * S * M。 */
export function composeTransform(
  translation: Vec3,
  orientation: Quat,
  scale: Vec3,
  general: Mat4,
): Mat4 {
  const t = matTranslate(translation[0], translation[1], translation[2]);
  const r = quatToMatrix(orientation);
  const s = matScale(scale[0], scale[1], scale[2]);
  return matMul(matMul(t, r), matMul(s, general));
}

/** 反向/正向组合（用于动画/蒙皮阶段扩展）。 */
export function matFromRows(
  m0: number, m1: number, m2: number, m3: number,
  m4: number, m5: number, m6: number, m7: number,
  m8: number, m9: number, m10: number, m11: number,
  m12: number, m13: number, m14: number, m15: number,
): Mat4 {
  return [m0, m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11, m12, m13, m14, m15];
}
