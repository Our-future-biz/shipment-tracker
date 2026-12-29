/**
 * The ids of a chat message's files in Documents, each uploaded once: `uploaded` keeps those of a message that then
 * failed, so sending it again takes them instead of uploading a second copy. One deleted from Documents in between
 * (`stillThere` lists what is there) is uploaded anew.
 */
export async function chatFileIds(
  files: readonly File[],
  uploaded: Map<File, string>,
  upload: (file: File) => Promise<string>,
  stillThere: () => Promise<readonly string[]>,
): Promise<string[]> {
  const there = files.some((file) => uploaded.has(file)) ? await stillThere() : [];
  const ids: string[] = [];
  for (const file of files) {
    const known = uploaded.get(file);
    const id = known && there.includes(known) ? known : await upload(file);
    uploaded.set(file, id);
    ids.push(id);
  }
  return ids;
}
