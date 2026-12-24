// Requests to a manager that end by themselves: a document deleted, or an office changed, while the request about it
// waited. Whoever asked reads the answer as any other, but no manager decided it, so it is not counted among the
// managers' decisions (Shipments → Managers, the audit line). The stored comment starts with a mark nobody sees and
// nobody can type or paste (typedComment takes it out), so what a person writes is never taken for such an answer.

/** Starts the stored comment of every request that ended by itself: U+2063, an invisible separator. */
export const SELF_CLOSED_MARK = "\u2063";

/** The comment of an answer the app gives by itself, as it is stored. */
export const selfClosedComment = (text: string): string => SELF_CLOSED_MARK + text;

/** A comment as it is shown, and as a person's is stored: without the mark. */
export const withoutMark = (comment: string): string => comment.replaceAll(SELF_CLOSED_MARK, "");

/** What a manager typed, as it is stored: never with the mark, wherever it was copied from. */
export const typedComment = (comment: string | undefined): string => withoutMark(comment ?? "").trim();
