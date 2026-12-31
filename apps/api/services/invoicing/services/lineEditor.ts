import { userEmailOf } from "../../../lib/companyUsers";

/** Who writes a cost line, with the e-mail an approval taken back by it is noted under ("" for nobody, or when it can't be read). */
export interface LineEditor {
  companyID: string;
  userID: string;
  email: string;
}

/**
 * Looked up before the write's transaction starts: one that asked auth while it holds the company's supplier-invoice lock
 * would keep every other cost write of the company waiting for the answer. Never throws: the write goes on without the name.
 */
export async function lineEditorOf(companyID: string, userID: string): Promise<LineEditor> {
  try {
    return { companyID, userID, email: userID ? await userEmailOf(userID) : "" };
  } catch {
    return { companyID, userID, email: "" };
  }
}
