import { crc32, deflateSync } from "node:zlib";

// Small PNGs made by hand, whole or damaged on purpose.

export const chunk = (type: string, data: Buffer) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const named = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(named));
  return Buffer.concat([length, named, check]);
};
const header = (width: number, height: number) => {
  const b = Buffer.alloc(13);
  b.writeUInt32BE(width, 0);
  b.writeUInt32BE(height, 4);
  b[8] = 8; // bits
  b[9] = 2; // RGB
  return chunk("IHDR", b);
};
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// 40 x 30 of noise, so that it does not pack down to nothing.
const pixels = Buffer.from(Array.from({ length: 30 * (1 + 40 * 3) }, (_, i) => (i % 121 === 0 ? 0 : (i * 7919) % 251)));
export const packed = deflateSync(pixels);
export const png = (idat: Buffer[], size: [number, number] = [40, 30]) => new Uint8Array(Buffer.concat([SIGNATURE, header(...size), ...idat.map((d) => chunk("IDAT", d)), chunk("IEND", Buffer.alloc(0))]));
