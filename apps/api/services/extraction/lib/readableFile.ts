import { APIError, ErrCode } from "encore.dev/api";
import { fileProblem, isPicture, pdfProblem } from "./fileProblem";
import { detectMediaType, isImageType, isPdfType, unreadablePdf } from "./pdf";
import { chargeReading } from "./readingBudget";

export const asSentence = (reason: string): string => reason.charAt(0).toUpperCase() + reason.slice(1);

const UNREADABLE_TYPE = "This file type cannot be read - only PDF, JPG and PNG files can. Save it as PDF or paste its text.";

export const LOCKED_PDF = "The PDF is locked with a password: save it without one and read it again";

/**
 * What a file read on its own is, by its name and its own bytes. One that can't be read is refused by what it is
 * (another type, a picture named .pdf, a broken picture), never answered as a document with nothing in it.
 */
export function readableMediaType(fileBase64: string, fileName: string): string {
  const named = detectMediaType(fileName);
  if (isImageType(named)) {
    const file = fileProblem(fileBase64, named);
    if ("reason" in file) throw APIError.invalidArgument(asSentence(file.reason));
    return file.mediaType;
  }
  if (!isPdfType(named)) throw APIError.invalidArgument(UNREADABLE_TYPE);
  if (isPicture(fileBase64)) throw APIError.invalidArgument(asSentence(pdfProblem(fileBase64)));
  return named;
}

/**
 * Reads one file for the user: one paid Claude read, counted against the hourly budget. A file that can't be read
 * counts for nothing: it is refused before, or the reading is taken off again when only the AI could tell.
 */
export async function readOneFile<T>(userId: string, file: { fileBase64: string; fileName: string }, read: (fileBase64: string, fileName: string) => Promise<T>): Promise<T> {
  if (isPdfType(readableMediaType(file.fileBase64, file.fileName))) {
    const problem = await unreadablePdf(file.fileBase64);
    if (problem) throw APIError.invalidArgument(problem === "locked" ? LOCKED_PDF : asSentence(pdfProblem(file.fileBase64)));
  }
  const takeOff = chargeReading(userId, 1);
  try {
    return await read(file.fileBase64, file.fileName);
  } catch (err) {
    if (err instanceof APIError && err.code === ErrCode.InvalidArgument) takeOff();
    throw err;
  }
}
