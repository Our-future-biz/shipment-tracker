import { apiErrorMessage, ErrCode, isAPIError } from "@/lib/api";
import { loadPreviewSource } from "@/hooks/useFilePreview";
import { fileToBase64 } from "@/lib/files";
import { sameAsOnFile } from "./extraction";

// A write whose answer was lost may be saved all the same: what is there is read again and said, never that
// nothing was written.

const UNCLEAR_CODES: ReadonlySet<string> = new Set([ErrCode.Unknown, ErrCode.Internal, ErrCode.DeadlineExceeded, ErrCode.Canceled]);

/** Whether a write failed without the server refusing it: it may have been saved. */
export const answerLost = (err: unknown): boolean => !isAPIError(err) || UNCLEAR_CODES.has(err.code);

/** A write nobody can say was saved; its message is the whole sentence to show. */
export class WriteUnclearError extends Error {}

/** Writes, and gives the record as it is after it. With the answer lost it is read again, and stands when `landed` finds the write on it. */
export async function writeOrReadAgain<T>(
  { what, on }: { what: string; on: string },
  steps: { write: () => Promise<T>; read: () => Promise<T>; landed: (now: T) => boolean },
): Promise<T> {
  try {
    return await steps.write();
  } catch (err) {
    if (!answerLost(err)) throw err;
    const now = await steps.read().catch(() => {
      throw new WriteUnclearError(`It is not known whether ${what} were written to ${on}: ${apiErrorMessage(err)}.`);
    });
    if (steps.landed(now)) return now;
    throw new WriteUnclearError(`${on} was read again and does not show ${what}: ${apiErrorMessage(err)}.`);
  }
}

/** Creates a record; with the answer lost, `advice` says what to do before it is created again. */
export async function createOrSay<T>(create: () => Promise<T>, what: string, advice: string): Promise<T> {
  try {
    return await create();
  } catch (err) {
    if (!answerLost(err)) throw err;
    throw new WriteUnclearError(`It is not known whether ${what} was created: ${apiErrorMessage(err)}. ${advice}`);
  }
}

/** Whether a record shows the values written: one it did not have before, or all of them. */
export function showsWrite(values: Record<string, string>, before: (label: string) => string, now: (label: string) => string): boolean {
  const shown = Object.entries(values).filter(([label, value]) => sameAsOnFile(label, value, now(label)));
  return shown.length === Object.keys(values).length || shown.some(([label, value]) => !sameAsOnFile(label, value, before(label)));
}

// ─── The document read, filed once ─────────────────────────────────

/** A document as a shipment or a master job lists it. */
interface FiledDocument {
  id: string;
  fileName: string;
  fileSize: number;
  documentType: string;
  contentUrl: string;
  customsStatus?: string;
}

interface ReadDocument {
  name: string;
  size: number;
  documentType: string;
  base64: string;
}

/**
 * The very same file among the documents there: its name, type and size, and then its bytes. One customs declined
 * is none, as the file may be meant to be looked at again. Throws when a likely one could not be opened.
 */
export async function sameFiled<T extends FiledDocument>(documents: T[], doc: ReadDocument): Promise<T | null> {
  let unopened: unknown = null;
  for (const d of documents) {
    if (d.fileName !== doc.name || d.documentType !== doc.documentType || d.fileSize !== doc.size || d.customsStatus === "declined") continue;
    try {
      if ((await fileToBase64(await loadPreviewSource({ fileName: d.fileName, contentUrl: d.contentUrl }))) === doc.base64) return d;
    } catch (err) {
      unopened = err;
    }
  }
  if (unopened) throw unopened;
  return null;
}

/** Files a document, unless the very same file is there already. When that can't be told it is filed: none is ever lost. */
export async function fileOnce<T extends FiledDocument>(
  doc: ReadDocument,
  steps: { list: () => Promise<T[]>; create: () => Promise<T> },
): Promise<{ document: T; already: boolean }> {
  const find = async () => sameFiled(await steps.list(), doc);
  const there = await find().catch(() => null);
  if (there) return { document: there, already: true };
  try {
    return { document: await steps.create(), already: false };
  } catch (err) {
    if (!answerLost(err)) throw err;
    const saved = await find().catch(() => {
      throw new WriteUnclearError(`it is not known whether it was saved (${apiErrorMessage(err)})`);
    });
    // Not there yet is not "not saved": the server may still be storing the file.
    if (!saved) throw new WriteUnclearError(`it is not known whether it was saved, it may still arrive (${apiErrorMessage(err)})`);
    return { document: saved, already: false };
  }
}
