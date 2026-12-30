import { apiErrorMessage, ErrCode, isAPIError } from "@/lib/api";
import { WriteUnclearError } from "@/lib/fileOnce";
import { sameAsOnFile } from "./extraction";

export { fileOnce, WriteUnclearError } from "@/lib/fileOnce";

// A write whose answer was lost may be saved all the same: what is there is read again and said, never that
// nothing was written.

const UNCLEAR_CODES: ReadonlySet<string> = new Set([ErrCode.Unknown, ErrCode.Internal, ErrCode.DeadlineExceeded, ErrCode.Canceled]);

/** Whether a write failed without the server refusing it: it may have been saved. */
export const answerLost = (err: unknown): boolean => !isAPIError(err) || UNCLEAR_CODES.has(err.code);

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
