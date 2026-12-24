import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { drawablePng } from "../drawablePng";
import { chunk, packed, png } from "./pngSample";

describe("a PNG ready for pdf-lib (drawablePng)", () => {
  it("is whole, in one piece or several", async () => {
    expect(await drawablePng(png([packed]))).not.toBeNull();
    expect(await drawablePng(png([packed.subarray(0, 50), packed.subarray(50)]))).not.toBeNull();
  });

  it("is not whole when cut anywhere in the picture", async () => {
    const whole = png([packed]);
    for (const part of [0.1, 0.4, 0.7, 0.95]) expect(await drawablePng(whole.slice(0, Math.floor(whole.length * part)))).toBeNull();
  });

  it("is not whole when its pieces are complete but the picture in them is not, or is smaller than it says", async () => {
    expect(await drawablePng(png([packed.subarray(0, 200)]))).toBeNull();
    expect(await drawablePng(png([packed], [40, 300]))).toBeNull();
  });

  it("is no picture without pixels, too large, or no PNG at all", async () => {
    expect(await drawablePng(png([]))).toBeNull();
    expect(await drawablePng(png([packed], [60000, 60000]))).toBeNull();
    // All its pixels are there, only too many of them.
    const wide = 8000, high = 5001;
    expect(await drawablePng(png([deflateSync(Buffer.alloc(high * (1 + wide * 3)))], [wide, high]))).toBeNull();
    expect(await drawablePng(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it("keeps only what is drawn: a malformed text with no end after it goes, and pdf-lib draws the rest", { timeout: 3000 }, async () => {
    const whole = Buffer.from(png([packed]));
    const odd = Buffer.concat([whole.subarray(0, whole.length - 12), chunk("iTXt", Buffer.from("no end to this text"))]);
    const drawn = await drawablePng(new Uint8Array(odd));
    expect(drawn).toEqual(new Uint8Array(whole));
    expect(await (await PDFDocument.create()).embedPng(drawn!)).toMatchObject({ width: 40, height: 30 });
  });
});
