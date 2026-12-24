import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { packed, png } from "../../../lib/tests/pngSample";
import { checkedLogo, embedLogo } from "../lib/invoiceLogo";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
// A 1 x 1 JPEG: small enough to sit in Node's shared buffer memory, where pdf-lib used to miss its start.
const JPEG =
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";
const url = (type: string, data: string) => `data:image/${type};base64,${data}`;

describe("the issuer's logo", () => {
  it("embeds a small JPEG and a PNG", async () => {
    const doc = await PDFDocument.create();
    expect(await embedLogo(doc, url("jpeg", JPEG))).toMatchObject({ width: 1, height: 1 });
    expect(await embedLogo(doc, url("png", PNG))).toMatchObject({ width: 1, height: 1 });
  });

  it("goes by the bytes, not by what the file was called", async () => {
    expect(await embedLogo(await PDFDocument.create(), url("jpeg", PNG))).not.toBeNull();
    expect(await checkedLogo(url("jpeg", PNG))).toEqual({ logo: url("png", PNG) });
  });

  it("refuses a PNG cut short, which would hold the API while it is drawn", { timeout: 3000 }, async () => {
    const whole = Buffer.from(png([packed]));
    const cut = url("png", whole.subarray(0, Math.floor(whole.length * 0.6)).toString("base64"));
    expect(await checkedLogo(cut)).toEqual({ problem: expect.stringMatching(/damaged/) });
    expect(await embedLogo(await PDFDocument.create(), cut)).toBeNull();
    expect(await embedLogo(await PDFDocument.create(), url("png", whole.toString("base64")))).not.toBeNull();
  });

  it("refuses a JPEG cut short although its thumbnail is whole", async () => {
    const photo = Buffer.concat([Buffer.from(JPEG, "base64"), Buffer.from([0xff, 0xd9])]);
    // The thumbnail in an APP1 part: a whole small JPEG, with an end marker of its own.
    const part = Buffer.concat([Buffer.from([0xff, 0xe1, (photo.length + 2) >> 8, (photo.length + 2) & 0xff]), photo]);
    const withThumbnail = Buffer.concat([photo.subarray(0, 2), part, photo.subarray(2)]);
    const whole = url("jpeg", withThumbnail.toString("base64"));
    expect(await checkedLogo(whole)).toEqual({ logo: whole });
    // A few bytes after the end are common and do no harm.
    expect(await checkedLogo(url("jpeg", Buffer.concat([withThumbnail, Buffer.from([0, 0])]).toString("base64")))).toHaveProperty("logo");
    const cut = url("jpeg", withThumbnail.subarray(0, -3).toString("base64"));
    expect(await checkedLogo(cut)).toEqual({ problem: expect.stringMatching(/damaged/) });
  });

  it("refuses a file that is no picture, or a damaged one, and keeps none as none", async () => {
    expect(await checkedLogo("")).toEqual({ logo: "" });
    expect(await checkedLogo(url("png", "AAAA"))).toEqual({ problem: "Logo must be a PNG or JPEG image" });
    expect(await checkedLogo(url("png", PNG.slice(0, 40)))).toEqual({ problem: expect.stringMatching(/damaged/) });
    expect(await embedLogo(await PDFDocument.create(), url("png", PNG.slice(0, 40)))).toBeNull();
  });
});
