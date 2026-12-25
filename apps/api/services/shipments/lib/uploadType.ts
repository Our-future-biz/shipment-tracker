import { APIError } from "encore.dev/api";

/**
 * The content type a file is stored under: the one its browser named, or plain bytes when it named none. It is sent
 * to the storage as a header, which takes printable ASCII only: a line break in it was a server error (MJ30-3337).
 */
export function uploadType(fileType: string): string {
  if (/[^\x20-\x7e]/.test(fileType)) throw APIError.invalidArgument("The file's type holds a character it can't have, such as a line break: it was not saved");
  return fileType || "application/octet-stream";
}
