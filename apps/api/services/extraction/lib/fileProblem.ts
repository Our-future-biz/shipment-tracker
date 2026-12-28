import { AI_PICTURE_TOO_LARGE_REASON, isTooLargeForAi } from "../../../lib/aiPicture";
import { sniffFileType } from "../../../lib/fileType";

/** What an uploaded file is by its own bytes, or why it can't be read: a wrong name or a broken file is told, not sent to the AI. */
export function fileProblem(fileBase64: string, named: string): { mediaType: string } | { reason: string } {
  if (named === "application/octet-stream") return { reason: "it is not a PDF, JPG or PNG file" };
  // A PDF is judged by opening it: some have other bytes before their header.
  if (named === "application/pdf") return { mediaType: named };
  const real = sniffFileType(Buffer.from(fileBase64.slice(0, 64), "base64"));
  if (real === "application/pdf") return { reason: "it is a PDF, not a picture - rename it to .pdf" };
  if (real === "image/heic") return { reason: "it is a HEIC picture - save it as JPG" };
  // The AI would refuse it only once it has been sent and counted.
  if (real?.startsWith("image/") && isTooLargeForAi(fileBase64)) return { reason: AI_PICTURE_TOO_LARGE_REASON };
  return real ? { mediaType: real } : { reason: "the file is damaged and can't be opened" };
}

/** Whether a file named .pdf is a picture. */
export const isPicture = (fileBase64: string): boolean => !!sniffFileType(Buffer.from(fileBase64.slice(0, 64), "base64"))?.startsWith("image/");

/** Why a file named .pdf could not be opened. */
export const pdfProblem = (fileBase64: string): string =>
  isPicture(fileBase64) ? "it is a picture, not a PDF - rename it to .jpg or .png" : "the PDF is damaged and can't be opened";

/** Whether a PNG was cut off on the way: a whole one ends with a chunk of its own. */
export const isCutOffPng = (fileBase64: string): boolean => {
  const bytes = Buffer.from(fileBase64, "base64");
  return sniffFileType(bytes) === "image/png" && !bytes.includes("IEND", 0, "latin1");
};
