import type { interfaces } from "@/lib/api/client";
import { money } from "@/lib/money";
import type { SplitWeightWords } from "@/lib/splitWeight";

/** How a master job's invoice is split over its ticked shipments: by W/M (an air one's by chargeable weight), or equally. */
export type SplitMethod = interfaces.InvoiceLinesSplitMethod;

export const splitMethodOptions = (words: SplitWeightWords): { value: SplitMethod; label: string }[] => [
  { value: "wm", label: words.choice },
  { value: "shipment", label: "Per shipment (equal parts)" },
];

/** One shipment of the master job, as the split needs it. */
export interface MasterInvoiceRow {
  shipmentId: string;
  jobNumber: string;
  freightTon: number;
}

/**
 * The shipments ticked: as the user chose (`chosen`), and before that all but the cancelled ones and those not in the
 * master job's box (Short-shipped: owner's decision, 31 Dec 2026), which can still be ticked.
 */
export const tickedShipments = (rows: readonly { shipmentId: string; cancelled: boolean; leftBehind?: boolean }[], chosen: ReadonlyMap<string, boolean>): Set<string> =>
  new Set(rows.filter((r) => chosen.get(r.shipmentId) ?? !(r.cancelled || r.leftBehind)).map((r) => r.shipmentId));

/** Every shipment of the master job is cancelled: none shares an invoice for the whole of it, so its cost stays on the master job. */
export const onlyCancelled = (rows: readonly { cancelled: boolean }[]): boolean => rows.length > 0 && rows.every((r) => r.cancelled);

/**
 * The shipments an invoice for the whole master job takes out of its line: the unticked ones. Not a cancelled or a
 * Short-shipped one, which gets no part anyway: taken out, it would stay out once it is back in the box.
 */
export const takenOut = (rows: readonly { shipmentId: string; cancelled: boolean; leftBehind?: boolean }[], ticked: ReadonlySet<string>): string[] =>
  rows.filter((r) => !r.cancelled && !r.leftBehind && !ticked.has(r.shipmentId)).map((r) => r.shipmentId);

/**
 * The lines to split the invoice over: only the ticked shipments, each weighted by its
 * freight tons (W/M) or, per shipment, all the same.
 */
export function splitLines(rows: MasterInvoiceRow[], ticked: ReadonlySet<string>, method: SplitMethod) {
  return rows
    .filter((r) => ticked.has(r.shipmentId))
    .map((r) => ({ shipmentId: r.shipmentId, weight: method === "wm" ? r.freightTon : 1 }));
}

/** Ticked shipments that a W/M split can't give a part: no weight or volume. Per shipment needs none. */
export function missingWm(rows: MasterInvoiceRow[], ticked: ReadonlySet<string>, method: SplitMethod): MasterInvoiceRow[] {
  return method === "wm" ? rows.filter((r) => ticked.has(r.shipmentId) && r.freightTon <= 0) : [];
}

// An invoice for the whole master job goes onto one of the master job's own cost lines (Council Outlay 17, R1); the
// shipments get their parts with "Process the split". What the review says of it, pure so the words have their test.

type Line = interfaces.MasterJobInvoiceLine;
type Result = Pick<interfaces.MasterJobInvoiceResult, "lines" | "ontoLineId" | "choose" | "parts">;
type Parts = readonly interfaces.MasterJobInvoicePart[];

/** The value of "a new line" in the choice of where the invoice goes. */
export const NEW_LINE = "";

const sum = (amount: string, currency: string) => `${money(Number(amount))} ${currency}`;

/** The lines the invoice may go onto, told apart by what they say and cost, and a new one last. */
export const ontoOptions = (lines: readonly Line[]): { value: string; label: string }[] => [
  ...lines.map((l) => ({
    value: l.id,
    label: [
      l.description || l.vendor || "Line without a description",
      l.real !== null ? `real cost ${sum(l.real, l.realCurrency)}, no invoice number` : l.est !== null ? `estimate ${sum(l.est, l.estCurrency)}` : "no amount yet",
    ].join(" · "),
  })),
  { value: NEW_LINE, label: "A new line" },
];

/** What the shipments' parts leave of the invoice, in cents: a billed one keeps what it was billed with, Trucking's gets none. */
const leftCents = (total: number, parts: Parts) => Math.round(total * 100) - parts.reduce((n, p) => n + Math.round(Number(p.amount ?? 0) * 100), 0);

/** What posting the invoice changes on the master job, or leaves, that isn't seen from the shipments' parts. */
export function ontoNotes(
  { lines, ontoLineId, choose, parts }: Result,
  asked: { total: number; currency: string; splitMethod: SplitMethod; excluded: ReadonlySet<string>; cancelled: ReadonlySet<string>; words: SplitWeightWords; jobOf: (shipmentId: string) => string },
): string[] {
  if (choose) return [];
  const onto = lines.find((l) => l.id === ontoLineId);
  const notes: string[] = [];
  if (onto?.real != null) notes.push(`Its real cost ${sum(onto.real, onto.realCurrency)}, typed without an invoice number, is replaced by this invoice's.`);
  if (onto && onto.splitMethod !== asked.splitMethod) {
    notes.push(`The line was split ${onto.splitMethod === "wm" ? asked.words.by : "per shipment"}: it is split ${asked.splitMethod === "wm" ? asked.words.by : "per shipment"} from now on.`);
  }
  const nobody = onlyCancelled(parts.map((p) => ({ cancelled: asked.cancelled.has(p.shipmentId) })));
  if (onto?.containerNumber && !nobody) notes.push(`The line is a cost of container ${onto.containerNumber}: only the shipments in it get a part.`);
  // A cancelled or Short-shipped one stays as it is on the line: it gets no part.
  const behind = new Set(parts.filter((p) => p.leftBehind).map((p) => p.shipmentId));
  const backIn = (onto?.excludedShipmentIds ?? []).filter((id) => !asked.excluded.has(id) && !behind.has(id) && !asked.cancelled.has(id));
  if (backIn.length > 0) notes.push(`${backIn.map(asked.jobOf).join(", ")} ${backIn.length === 1 ? "was" : "were"} taken out of the line's split on the master job. Ticked here, ${backIn.length === 1 ? "it gets" : "they get"} a part again.`);
  if (onto && !onto.inSplit) {
    notes.push("The line is out of the split, so the cost stays on the master job and no shipment gets a part. To share it out, tick In split on the master job's Costs.");
  } else {
    const left = leftCents(asked.total, parts);
    // With no shipment on the master job the whole cost waits there, which the page says by itself.
    if (left > 0 && nobody) notes.push(`${sum((left / 100).toFixed(2), asked.currency)} of it stays on the master job: all its shipments are cancelled, and a cancelled one gets no part.`);
    else if (left > 0 && parts.length > 0) notes.push(`${sum((left / 100).toFixed(2), asked.currency)} of it goes to no shipment: a billed shipment keeps what it was billed with, and one with this cost from Trucking gets no part.`);
    if (left < 0) notes.push(`The shipments come to ${sum((-left / 100).toFixed(2), asked.currency)} more than the invoice: the billed ones keep what they were billed with.`);
  }
  const open = lines.filter((l) => l.id !== ontoLineId && l.real === null && l.est !== null);
  if (open.length > 0) {
    notes.push(
      `${open.length === 1 ? "Another estimate" : `${open.length} other estimates`} of this charge ${open.length === 1 ? "stays" : "stay"} on the master job (${open.map((l) => sum(l.est!, l.estCurrency)).join(", ")}) and ${open.length === 1 ? "counts" : "count"} until ${open.length === 1 ? "its" : "their"} own invoice comes. If this invoice covers ${open.length === 1 ? "it" : "them"} too, delete ${open.length === 1 ? "it" : "them"} there.`,
    );
  }
  return notes;
}

/** The ticked shipments that have a real cost of the charge of their own: it stays, beside their part of the invoice. */
export const withOwnCost = (parts: Parts): string[] => parts.filter((p) => p.amount !== null && !p.billed && p.own.length > 0).map((p) => p.shipmentId);

/** Whether processing the split gives a shipment anything: not when every one of them is billed or gets no part. */
export const waitsForSplit = (parts: Parts): boolean => parts.some((p) => p.amount !== null && !p.billed);
