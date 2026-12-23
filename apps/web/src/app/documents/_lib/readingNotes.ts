import type { interfaces } from "@/lib/api/client";

/**
 * What a reading says a person must know: a value left out, and a document not read to its end. An unclear
 * value still in the reading is not named here: the review itself holds it until it is corrected (checkReview).
 */
export function readingNotes(read: Pick<interfaces.ExtractionResult, "extracted" | "warnings" | "textCut">): string[] {
  return [
    ...(read.textCut ? ["The document is longer than one reading takes: its end was not read. Check what it says there."] : []),
    ...(read.warnings ?? []).filter((w) => !(w.field in read.extracted)).map((w) => w.text),
  ];
}
