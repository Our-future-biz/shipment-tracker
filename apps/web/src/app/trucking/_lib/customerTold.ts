import type { ConsignmentDetail } from "@/hooks/useTruckingConsignments";
import { businessDateTime } from "@/lib/date";

// "Customer told" (Owl Council 4, K17): what the customer is to be told is the server's to say (apps/api
// trucking/lib/customerToTell). It has a line and a button of its own, so Needs attention does not say it twice.

/** How Needs attention starts it (apps/api trucking/lib/consignmentSignals CUSTOMER_NOT_TOLD). */
export const CUSTOMER_NOT_TOLD_PREFIX = "Customer not told: ";

/** "Late, promised Mon 16.11. · Damage (2)": all the customer is to be told, each once. */
export const toTellText = (tell: readonly { text: string }[]): string =>
  [...new Set(tell.map((t) => t.text))]
    .map((text) => {
      const n = tell.filter((t) => t.text === text).length;
      return n > 1 ? `${text} (${n})` : text;
    })
    .join(" · ");

/** "Customer told 19.12.2026 14:05 by Jana" / "Customer not told yet" of an exception; null for one nobody asks about. */
export function exceptionTold(c: Pick<ConsignmentDetail, "customerToTell" | "customerTold">, exceptionId: string): { told: boolean; text: string } | null {
  const key = `exception:${exceptionId}`;
  const told = c.customerTold.find((t) => t.key === key);
  if (told) return { told: true, text: toldText(told) };
  return c.customerToTell.some((t) => t.key === key) ? { told: false, text: "Customer not told yet" } : null;
}

const toldText = (t: { at: string; by: string }) => `Customer told ${businessDateTime(t.at)}${t.by ? ` by ${t.by}` : ""}`;

/** The late deliveries the customer was told of, for the Route card. */
export const lateTold = (c: Pick<ConsignmentDetail, "customerTold">): { key: string; text: string }[] =>
  c.customerTold.filter((t) => t.key.startsWith("late:")).map((t) => ({ key: t.key, text: `${t.text} — ${toldText(t)}` }));
