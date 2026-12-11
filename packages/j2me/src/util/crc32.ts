/** CRC-32（ZIP 与 PNG 都用它）。表在首次使用时生成。 */
let table: Uint32Array | null = null;

function getTable(): Uint32Array {
  if (table) return table;
  const result = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    result[n] = c >>> 0;
  }
  table = result;
  return result;
}

export function crc32(bytes: Uint8Array, previous = 0): number {
  const lookup = getTable();
  let crc = (previous ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = lookup[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
