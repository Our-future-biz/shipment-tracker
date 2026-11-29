import { conditionNotGood } from "@/app/warehouse-concept/_lib/tallyCondition";
import type { ExceptionPrefill } from "@/app/warehouse-concept/_lib/exceptionPrefill";

// The WH receipt of inbound (export) cargo on the phone (Owl Council 2, W5): what it counted, and what
// the phone says once it is stamped. Pure (tested in exportReceipt.test.ts).

/** What the WH receipt of inbound cargo counted (the stamp's `receipt`). */
export interface ExportReceiptFacts {
  pieces: number;
  condition: string;
  location: string;
}

/**
 * The colli the receipt came short by: the server opens the Short exception for them with the receipt itself
 * (Test Council S3-Q1 - it was only offered here, and "Not now" skipped it). The server's exportReceiptShort.
 */
export const exportReceiptShort = (expected: number, pieces: number): number => (expected > 0 && pieces > 0 && pieces < expected ? expected - pieces : 0);

/** The exception the count or the condition asks for after the receipt; null when neither does. A shortage is not asked: it is opened. */
export function exportReceiptPrefill(expected: number, f: ExportReceiptFacts): ExceptionPrefill | null {
  if (expected > 0 && f.pieces > expected) return { type: "Over", pieces: f.pieces - expected };
  return conditionNotGood(f.condition) ? { type: "Damaged", pieces: 1 } : null;
}

/** What the phone shows after the receipt is stamped (or kept to send). */
export interface ExportReceiptDone {
  facts: ExportReceiptFacts;
  /** Colli short: the Short exception is open (sent) or opens once it is sent (queued). */
  short: number;
  /** The exception to offer recording (Over, Damaged). */
  ask: ExceptionPrefill | null;
  /** The server's own words on the stamp ("" when none, or when it is still on the phone). */
  notice: string;
  /** Kept on the phone: the server has not seen it yet. */
  queued: boolean;
}

/**
 * The post-receipt screen, kept by the position screen from the stamp's own answer (review of
 * system-26: the stamped row reaches the cache - or the queued stamp marks the step done - before the
 * answer, so the receipt screen was gone before it could ask for the exception, and the server's
 * notice was thrown away). `sent`: the server's answer; null when the stamp waits on the phone.
 * Null: nothing to show - and so when the server stamped nothing (another phone's receipt was first:
 * this count does not stand, the caller says so).
 */
export function exportReceiptAfter(expected: number, facts: ExportReceiptFacts, sent: { outcome: string; notice: string } | null): ExportReceiptDone | null {
  if (sent && sent.outcome !== "stamped") return null;
  const short = exportReceiptShort(expected, facts.pieces);
  const ask = exportReceiptPrefill(expected, facts);
  const notice = sent?.notice.trim() ?? "";
  if (!short && !ask && !notice) return null;
  return { facts, short, ask, notice, queued: !sent };
}

/**
 * What a stamp sent from the phone says (toasts): stamped, and the server's notice whenever it has one
 * (an offline time, a count that differs); or what the server found instead.
 */
export function sentStampWords(label: string, outcome: string, notice: string, stampedText = `${label} stamped`): { tone: "success" | "info"; text: string }[] {
  const said = notice.trim();
  if (outcome !== "stamped") return [{ tone: "info", text: said || `${label} was already stamped` }];
  return [{ tone: "success", text: stampedText }, ...(said ? [{ tone: "info" as const, text: said }] : [])];
}
