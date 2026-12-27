/** Files picked at once, without the empty ones: the server stores none, so they are named and left out before anything is sent. */
export function withoutEmptyFiles<T extends { size: number }>(picked: readonly T[]): { files: T[]; empty: T[] } {
  return { files: picked.filter((f) => f.size > 0), empty: picked.filter((f) => f.size === 0) };
}

/** Why an empty file is not added, in the server's own words. */
export const EMPTY_FILE = "The file is empty";

/**
 * The largest file the server takes, 37 MB: its requests end at 50 MB (the documents' `bodyLimit`), and a file
 * travels in one as base64, a third longer than it is.
 */
export const MAX_FILE_BYTES = 37 * 1024 * 1024;

/** Why a file is not worth sending, "" when it is. */
export const tooLargeToSend = (file: { size: number }): string =>
  file.size > MAX_FILE_BYTES ? `The file is ${sizeOverLimit(file.size)}; the largest that can be sent is ${formatFileSize(MAX_FILE_BYTES)}. Make it smaller or split it` : "";

/**
 * What is said of the files that could not be added, every one of them named; those with the same reason
 * together: "a.pdf, b.pdf: The file is empty; c.pdf: the server could not be reached".
 */
export function notAddedMessage(failed: readonly { name: string; reason: string }[]): string {
  const namesBy = new Map<string, string[]>();
  for (const { name, reason } of failed) namesBy.set(reason, [...(namesBy.get(reason) ?? []), name]);
  const text = [...namesBy].map(([reason, names]) => `${names.join(", ")}: ${reason}`).join("; ");
  return failed.length > 1 ? `${failed.length} files were not added. ${text}` : text;
}

/** The browser could not read a chosen file: it was moved, deleted or changed on the disk since. */
export class FileUnreadableError extends Error {
  constructor() {
    super("The file could not be read: it was moved, deleted or changed since you chose it. Choose it again.");
    this.name = "FileUnreadableError";
  }
}

// Read a File's (or any Blob's) bytes as base64 (without the `data:...;base64,` prefix).
export function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const base64 = String(reader.result).split(",")[1] ?? "";
      // Some browsers give a deleted file's bytes as none, without an error.
      if (!base64 && file.size > 0) reject(new FileUnreadableError());
      else resolve(base64);
    };
    reader.onerror = () => reject(new FileUnreadableError());
    reader.readAsDataURL(file);
  });
}

// Read a File as a full base64 data URL (`data:<type>;base64,...`).
export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    // Some browsers give a deleted file's bytes as none, without an error.
    reader.onload = () => (file.size > 0 && !String(reader.result).split(",")[1] ? reject(new FileUnreadableError()) : resolve(String(reader.result)));
    reader.onerror = () => reject(new FileUnreadableError());
    reader.readAsDataURL(file);
  });
}

// Save a data URL to the user's disk under the given name.
export function downloadDataUrl(dataUrl: string, fileName: string) {
  // Stored content is untrusted: any other kind of URL would be opened (or run) instead of saved.
  if (!dataUrl.startsWith("data:")) throw new Error("Not a data URL");
  // Handed over as bytes: some browsers do not save what a link to a data: address holds (mock tests of system-29).
  const type = /^data:([^;,]*)/.exec(dataUrl)![1]!;
  saveBlob(dataUrlToBlob(dataUrl, SAVED_AS_IS.test(type) ? type : "application/octet-stream"), fileName);
}

/** The kinds of file kept under their own type. A blob: address is of our own origin, so nothing a browser could run (HTML, SVG, XML) is. */
const SAVED_AS_IS = /^(application\/(pdf|zip|vnd\.(?![\w.+-]*\+xml$)[\w.+-]+)|image\/(png|jpeg|webp|gif)|text\/csv)$/;

/**
 * Hands bytes to the browser as a download under the given name; the page stays where it is. Bytes of no known
 * kind are said to be just that: given no type, the browser guesses one and adds its extension ("NAME.txt").
 */
export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Freed once the browser has taken the download over: freed at once, the file can come out empty.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

// A base64 data URL's bytes as a Blob of the given type. Decoded here, as the app's security policy
// (connect-src in next.config.ts) does not let fetch() read a data: URL.
export function dataUrlToBlob(dataUrl: string, type: string): Blob {
  const match = /^data:[^,]*;base64,(.*)$/.exec(dataUrl);
  if (!match) throw new Error("Not a base64 data URL");
  return base64ToBlob(match[1]!, type);
}

/**
 * Base64 the server sent (a file of up to 100 MB, e.g. a master job's ZIP) as a Blob of the given
 * type, without first making it a data URL: such a long link is slow to build and some browsers
 * refuse to follow it. Decoded into one array, byte by byte.
 */
export function base64ToBlob(base64: string, type: string): Blob {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return new Blob([bytes], { type });
}

// "1.4 MB" style size for file lists.
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The size of a file that is over a limit, rounded up: "10.01 MB", never "10.0 MB" beside "the limit is 10 MB". */
export const sizeOverLimit = (bytes: number): string => `${(Math.ceil((bytes / (1024 * 1024)) * 100) / 100).toFixed(2)} MB`;

/** A file the server sent as base64, as a data URL to save to disk (`fallbackType` when it names none). */
export function fileDataUrl(file: { fileBase64: string; contentType?: string | null }, fallbackType = "application/octet-stream"): string {
  return `data:${file.contentType || fallbackType};base64,${file.fileBase64}`;
}
