import type { interfaces } from "@/lib/api/client";
import { amountEdited, normaliseAmount } from "@/lib/money";

// What is typed on the Customs Invoicing tab and not saved yet, field by field: each is saved on its own,
// with what the page showed when the typing began, so a save never carries another field's old value and is
// refused when someone else changed this one meanwhile.

export type CustomsLinePart = "category" | "currency" | "value";

export interface CustomsDraft {
  /** The line's field, or the shipment's Issued Invoice Number. */
  field: { lineId: string; part: CustomsLinePart } | "number";
  text: string;
  /** What the field showed when the typing began. */
  seen: string;
  /** The field was left and this could not be saved: it waits for the person. */
  left?: boolean;
}

export type CustomsDrafts = Record<string, CustomsDraft>;

export const draftKey = (field: CustomsDraft["field"]): string => (field === "number" ? "number" : `${field.lineId}/${field.part}`);

/** What the field holds as saved; undefined when its line is no longer there. */
export function savedText(saved: interfaces.CustomsInvoicingItem | undefined, field: CustomsDraft["field"]): string | undefined {
  if (!saved) return undefined;
  if (field === "number") return saved.issuedInvoiceNumber;
  const line = saved.lines.find((l) => l.id === field.lineId);
  return line && (line[field.part] ?? "");
}

const isValue = (field: CustomsDraft["field"]) => field !== "number" && field.part === "value";

// An amount is compared as one, not as its text: "1250,50" is the stored 1250.50.
const same = (field: CustomsDraft["field"], typed: string, saved: string) =>
  isValue(field) ? !amountEdited(typed, saved) : typed.trim() === saved.trim();

/**
 * What to do with a draft, given what is saved now: nothing ("same"), correct it ("unreadable"), choose between it and
 * what someone else saved since the typing began ("changed"), or save it ("ready").
 */
export function draftState({ field, text, seen }: CustomsDraft, now: string): "same" | "unreadable" | "changed" | "ready" {
  if (same(field, text, now)) return "same";
  if (isValue(field) && normaliseAmount(text) === null) return "unreadable";
  return same(field, seen, now) ? "ready" : "changed";
}

/** The drafts without those of a line, or without one field's. */
export const withoutDrafts = (drafts: CustomsDrafts, gone: (d: CustomsDraft) => boolean): CustomsDrafts =>
  Object.fromEntries(Object.entries(drafts).filter(([, d]) => !gone(d)));
