import { promisify } from "node:util";
import { inflate } from "node:zlib";

const inflated = promisify(inflate);

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Values per pixel by the PNG's colour type. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** More pixel data than this is no logo and no scanned page. */
const MAX_PIXEL_BYTES = 400 * 1024 * 1024;
/** An A4 page scanned at 600 dpi has 35 million. pdf-lib unpacks every pixel to several bytes, however tightly it is packed. */
const MAX_PIXELS = 40_000_000;

/** The pieces a picture is drawn from: size, palette, transparency, pixels. The rest (texts, dates) is not needed. */
const DRAWN = new Set(["IHDR", "PLTE", "tRNS", "IDAT"]);
const END = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];

/**
 * A PNG ready for pdf-lib: only the pieces it draws, and null when the picture is not all there. Every PNG goes through
 * here first: pdf-lib's decoder never returns from one that was cut short, or that carries a malformed text, and that
 * holds the whole API.
 */
export async function drawablePng(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (SIGNATURE.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let need = 0;
  const data: Uint8Array[] = [];
  const kept: Uint8Array[] = [new Uint8Array(SIGNATURE)];
  for (let at = 8; at + 8 <= bytes.length; ) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const end = at + 8 + length;
    if (type === "IEND") break;
    if (end + 4 > bytes.length) return null;
    if (type === "IHDR") {
      if (length < 13) return null;
      const [width, height] = [view.getUint32(at + 8), view.getUint32(at + 12)];
      const bits = bytes[at + 16]! * (CHANNELS[bytes[at + 17]!] ?? 0);
      // Each row carries one byte more, its filter; an interlaced picture has a little more than this.
      need = height * (1 + Math.ceil((width * bits) / 8));
      if (!width || !height || !bits || width * height > MAX_PIXELS || need > MAX_PIXEL_BYTES) return null;
    }
    if (type === "IDAT") data.push(bytes.subarray(at + 8, end));
    if (DRAWN.has(type)) kept.push(bytes.subarray(at, end + 4));
    at = end + 4;
  }
  if (!need || !data.length) return null;
  try {
    const pixels = await inflated(Buffer.concat(data), { maxOutputLength: need * 2 + 1024 });
    return pixels.length >= need ? new Uint8Array(Buffer.concat([...kept, new Uint8Array(END)])) : null;
  } catch {
    return null;
  }
}
