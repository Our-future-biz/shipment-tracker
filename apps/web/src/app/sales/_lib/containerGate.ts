import { containerType } from "@/lib/cargo";
import { checkContainerWeight } from "./containerWeight";
import { reeferMissing } from "./salesQuote";
import type { SalesQuoteData } from "./types";

const kg = (n: number) => `${n.toLocaleString("en-US")} kg`;

/**
 * Why the containers of a Sea FCL quote hold it back from Ready to Send and Quoted: one loaded over
 * what its type takes at all ("Too heavy for this box"), a reefer without its set-point, or a charge priced
 * for containers since taken off the quote: the offer would go out with it at 0, or without the freight. The
 * server's containerGateMessage is the twin, in the same words (containerGate.test.ts holds them together).
 */
export function containerSendBlock(data: Pick<SalesQuoteData, "serviceType" | "containers" | "reefer" | "buyingLines">): string | null {
  if (data.serviceType !== "Sea FCL") return null;
  for (const line of data.containers ?? []) {
    const check = checkContainerWeight(line.type, line.weight);
    if (check?.level === "tooHeavy") {
      return `${kg(Number(line.weight))} is too heavy for a ${containerType(line.type)}, which takes at most ${kg(check.max)} — split the cargo or choose another container type in Cargo details before the quote goes out`;
    }
  }
  const missing = reeferMissing(data);
  if (missing) return `${missing} in Cargo details before the quote goes out`;
  return leftPriceBlock(data);
}

/** Why a charge priced for containers since taken off a Sea FCL quote holds it back; null when there is none. */
export function leftPriceBlock(data: Pick<SalesQuoteData, "serviceType" | "containers" | "buyingLines">): string | null {
  if (data.serviceType !== "Sea FCL") return null;
  const left = (data.buyingLines ?? []).find(
    (l) =>
      l.basis === "container" && l.containerLines && Number(l.unitPrice) && !(data.containers ?? []).some((c) => c.id && l.containerLines!.includes(c.id) && containerType(c.type) === containerType(l.containerType ?? "") && Number(c.qty) > 0),
  );
  return left ? `${left.type || "A charge"} is priced for ${containerType(left.containerType ?? "")} containers the quote no longer has — remove the line or pick its tariff again in Pricing before the quote goes out` : null;
}
