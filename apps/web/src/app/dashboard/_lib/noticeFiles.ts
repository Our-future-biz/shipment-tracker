/** The largest document a notice takes; the server checks the same (auth, lib/attachmentDataUrl). */
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_NAME = 255;
// Kinds of file that run something when opened; the server refuses the same ones (isProgramFile).
const PROGRAM = /\.(exe|com|scr|pif|bat|cmd|msi|msix|msp|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|cpl|jar|lnk|reg|app|command|dmg|pkg|sh|apk)$/i;

function refusal(file: Pick<File, "name" | "size">, folders: readonly string[]): string | null {
  if (folders.includes(file.name)) return "is a folder: add the files in it";
  if (file.size === 0) return "is empty";
  if (file.size > MAX_FILE_SIZE) return "is larger than 10 MB";
  if (file.name.length > MAX_NAME) return `has a name longer than ${MAX_NAME} characters: rename it`;
  if (PROGRAM.test(file.name.trim())) return "is a program, which can't be sent with a notice";
  return null;
}

/** The picked files a notice can take, and why each of the others is left out ("a.pdf is empty"). */
export function checkFiles<T extends Pick<File, "name" | "size">>(picked: readonly T[], folders: readonly string[] = []): { files: T[]; refused: string[] } {
  const files: T[] = [];
  const refused: string[] = [];
  for (const file of picked) {
    const why = refusal(file, folders);
    if (why) refused.push(`${file.name.length > 60 ? `${file.name.slice(0, 57)}...` : file.name} ${why}`);
    else files.push(file);
  }
  return { files, refused };
}

/** The folders among what was dropped: a browser hands a folder over as a file it can't read. */
export const droppedFolders = (data: DataTransfer): string[] =>
  [...data.items].flatMap((item) => {
    const entry = item.kind === "file" ? item.webkitGetAsEntry() : null;
    return entry?.isDirectory ? [entry.name] : [];
  });
