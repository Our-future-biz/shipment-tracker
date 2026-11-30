// A manager replaces a consignment's POD with a corrected file, with a reason (the server's
// truckingDocument.service replacePod holds the same rules). Tested in podReplace.test.ts.

/** Whether "Replace POD…" is offered on a document of the list: only the POD on file, only to a manager. */
export const replacePodOffered = (doc: { kind: string }, manager: boolean): boolean => manager && doc.kind === "POD";

/**
 * Whether the dialog offers to check the new file in the same step: only once POD received is stamped (the server
 * writes the check then, and otherwise leaves the POD to be checked when it is stamped), never on a cancelled consignment.
 */
export const replacePodCheckOffered = (c: { podReceivedAt: string | null; status: string }): boolean => !!c.podReceivedAt && c.status !== "CANCELLED";

/** What still stops the replacement, or null. `checkProblem`: the check's own problem, when the manager checks the new file now. */
export function replacePodProblem(f: { file: boolean; fileProblem: string | null; reason: string; checkProblem: string | null }): string | null {
  if (!f.file) return "Choose the corrected file";
  if (f.fileProblem) return f.fileProblem;
  const n = f.reason.trim().length;
  if (n < 3) return "Say why the POD is replaced (at least 3 characters)";
  if (n > 500) return "Keep the reason to 500 characters";
  return f.checkProblem;
}
