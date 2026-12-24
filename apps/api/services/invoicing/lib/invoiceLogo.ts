import { PDFDocument, type PDFImage } from "pdf-lib";
import { sniffFileType } from "../../../lib/fileType";
import { drawablePng } from "../../../lib/drawablePng";

// The issuer's logo, kept as a data URL. What the picture is, is read from its own bytes: a PNG saved with the
// extension .jpg calls itself a JPEG, and was then left off the invoice without a word.

/** The picture's bytes and what they really are; null when it is neither a PNG nor a JPEG. */
function readLogo(dataUrl: string): { type: "image/png" | "image/jpeg"; bytes: Uint8Array } | null {
  const m = /^data:image\/[a-z+.-]+;base64,(.+)$/i.exec(dataUrl);
  if (!m) return null;
  const buffer = Buffer.from(m[1]!, "base64");
  const type = sniffFileType(buffer);
  if (type !== "image/png" && type !== "image/jpeg") return null;
  // A copy of its own: a small Buffer is a window into Node's shared memory, and pdf-lib reads a JPEG from the
  // start of that memory, so small logos were taken for broken ones.
  return { type, bytes: new Uint8Array(buffer) };
}

/** A JPEG ends with its end marker; one cut off on the way does not. */
const jpegIsWhole = (b: Uint8Array): boolean => {
  for (let i = b.length - 2; i > 1; i--) if (b[i] === 0xff && b[i + 1] === 0xd9) return true;
  return false;
};

/** Puts the logo into the document; null when there is none or it can't be read (it never stops the document). */
export async function embedLogo(doc: PDFDocument, dataUrl: string): Promise<PDFImage | null> {
  const logo = readLogo(dataUrl);
  if (!logo) return null;
  try {
    if (logo.type === "image/jpeg") return await doc.embedJpg(logo.bytes);
    // A PNG cut short would hold the whole API while it is drawn.
    const png = await drawablePng(logo.bytes);
    return png && (await doc.embedPng(png));
  } catch {
    return null;
  }
}

/**
 * The logo as it is stored: with the type its bytes have, when it can be printed; else why it can't. "" stays "".
 */
export async function checkedLogo(dataUrl: string): Promise<{ logo: string } | { problem: string }> {
  if (!dataUrl) return { logo: "" };
  const read = readLogo(dataUrl);
  if (!read) return { problem: "Logo must be a PNG or JPEG image" };
  const whole = read.type === "image/png" || jpegIsWhole(read.bytes);
  if (!whole || !(await embedLogo(await PDFDocument.create(), dataUrl))) {
    return { problem: "The logo file can't be printed on an invoice, it is damaged or has too many pixels: choose another file" };
  }
  return { logo: `data:${read.type};base64,${Buffer.from(read.bytes).toString("base64")}` };
}
