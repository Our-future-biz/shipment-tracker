import { apiErrorMessage } from "@/lib/api";
import { loadPreviewSource } from "@/hooks/useFilePreview";
import { fileToBase64 } from "@/lib/files";
import { answerLost } from "@/lib/masterJobLink";

// A document added to a shipment or a master job whose answer was lost may be saved all the same: the list is looked
// at before anything is said of it, and before it is sent again.

/** A write nobody can say was saved; its message is the whole sentence to show. */
export class WriteUnclearError extends Error {}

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

interface FilingSteps<T> {
  list: () => Promise<T[]>;
  create: () => Promise<T>;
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

/** Files a document; with the answer lost, gives the one saved when the list has it. */
export async function fileOrFind<T extends FiledDocument>(doc: ReadDocument, { list, create }: FilingSteps<T>): Promise<T> {
  try {
    return await create();
  } catch (err) {
    if (!answerLost(err)) throw err;
    const saved = await list()
      .then((documents) => sameFiled(documents, doc))
      .catch(() => {
        throw new WriteUnclearError(`it is not known whether it was saved (${apiErrorMessage(err)})`);
      });
    // Not there yet is not "not saved": the server may still be storing the file.
    if (!saved) throw new WriteUnclearError(`it is not known whether it was saved, it may still arrive (${apiErrorMessage(err)})`);
    return saved;
  }
}

/** Files a document, unless the very same file is there already. When that can't be told it is filed: none is ever lost. */
export async function fileOnce<T extends FiledDocument>(doc: ReadDocument, steps: FilingSteps<T>): Promise<{ document: T; already: boolean }> {
  const there = await steps
    .list()
    .then((documents) => sameFiled(documents, doc))
    .catch(() => null);
  return there ? { document: there, already: true } : { document: await fileOrFind(doc, steps), already: false };
}
