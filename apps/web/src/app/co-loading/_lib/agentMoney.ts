import type { interfaces } from "@/lib/api/client";
import { chargeLabel, chargeOptions } from "@/lib/chargeCodes";
import { businessDayOf, formatDayWords } from "@/lib/date";
import { fmtMoney } from "@/lib/money";

// The money between us and a handling agent (Council Outlay 18, step 9; the server's rules: shipments lib/coLoadingAgentCharge). Pure.

type Charge = interfaces.AgentCharge;
type ToDecide = interfaces.AgentCostToDecide;

export const OTHER_CHARGE = "other";
/** So the name, the dash and the note stay within the 200 characters kept. */
export const CHARGE_NOTE_MAX = 120;

/** The list a charge is picked from: a consolidated box is sea LCL. */
export const agentChargeOptions = (current = "") => chargeOptions(current || undefined, "Sea LCL");

/** A charge's name without what stands behind it in brackets: "Ocean freight". */
const plainLabel = (code: string): string => chargeLabel(code).replace(/\s*\([^)]*\)\s*$/, "");
const SEP = " – ";

/** What a picked charge says: its name with the note; "Other" says its note alone. One not picked from the list is the text itself. */
export function chargeText(code: string, note: string): string {
  const said = note.trim();
  if (!code || code === OTHER_CHARGE) return said;
  return said ? `${plainLabel(code)}${SEP}${said}` : plainLabel(code);
}

/** The note back out of what a picked charge says. */
export function chargeNote(code: string | undefined, what: string): string {
  if (!code || code === OTHER_CHARGE) return what;
  const name = plainLabel(code);
  if (what === name) return "";
  return what.startsWith(name + SEP) ? what.slice(name.length + SEP.length) : what;
}

/** Why a picked charge is not complete, or null. */
export function pickedProblem(c: { code: string; note: string; amount: number | null }): string | null {
  if (!c.code) return "Pick the charge from the list.";
  if (c.code === OTHER_CHARGE && !c.note.trim()) return 'Say in the note what "Other" is for.';
  return c.amount !== null && c.amount > 0 ? null : "Give an amount above 0.";
}

const money = (amount: number, currency: string) => fmtMoney(amount, currency, true);

/** What we made of an agreed amount since: "Now 90.00 EUR, changed by us on Mon 4 Jan"; null while it stands as agreed. */
export function changedWords(c: interfaces.AgentMoneyCharge): string | null {
  if (!c.changed) return null;
  const { now, currency, at } = c.changed;
  const day = formatDayWords(businessDayOf(at));
  return now === null ? `Taken off by us on ${day}` : `Now ${money(now, currency)}, changed by us on ${day}`;
}

export const CHARGE_STATUS = { waiting: { tone: "amber", text: "Waiting for our answer" }, accepted: { tone: "green", text: "Accepted" }, refused: { tone: "red", text: "Refused" } } as const;
/** Our answer as the agent reads it; one agreed once the shipment was invoiced asks for its invoice (Council Outlay 19, F2). */
export const chargeStatusText = (c: Pick<interfaces.AgentCostCharge, "status" | "afterInvoicing">): string => (c.status === "accepted" && c.afterInvoicing ? "Agreed, send your invoice" : CHARGE_STATUS[c.status].text);

/** What a charge is for: the shipment's number, or the container of the sailing. */
export const chargePlace = (c: Pick<interfaces.AgentCostCharge, "jobNumber" | "containerNo" | "sailing">): string => (c.containerNo > 0 ? `Container ${c.containerNo} of ${c.sailing.name || "the sailing"}` : c.jobNumber || "(no number yet)");

const KIND: Record<"origin" | "ocean" | "destination", string> = { origin: "origin", ocean: "ocean", destination: "destination" };

export type BoxCostKind = "origin" | "ocean" | "destination";
/** The box's three costs by the names of its Earnings tab. */
export const BOX_COST_LABEL: Record<BoxCostKind, string> = { origin: "Origin Costs", ocean: "Ocean Freight", destination: "Destination Costs" };
export const BOX_COST_KINDS: readonly BoxCostKind[] = ["origin", "ocean", "destination"];

/**
 * The box cost a container's charge is accepted into (Council Outlay 19, F1): the one the manager picked, else the one
 * its charge code names; null for an extra nobody picked a cost for, and for a shipment's charge.
 */
export function goesToKind(c: Pick<ToDecide, "goesTo" | "boxCost" | "shipmentId">, picked: BoxCostKind | null): BoxCostKind | null {
  if (c.shipmentId) return null;
  if (picked) return picked;
  if (c.goesTo === "extra") return null;
  return c.goesTo ?? c.boxCost?.kind ?? null;
}

/** The charge as it stands against one of the box's costs: what `boxCostWords` and `canAdd` read. An older API gives only the one cost. */
export function againstCost<C extends Pick<ToDecide, "boxCost" | "boxCosts">>(c: C, kind: BoxCostKind | null): C {
  const cost = kind ? (c.boxCosts?.find((b) => b.kind === kind) ?? (c.boxCost?.kind === kind ? c.boxCost : null)) : null;
  return { ...c, boxCost: cost };
}

/** Where its charge code puts a container's charge, said before it is accepted. */
export function goesToWords(c: Pick<ToDecide, "goesTo">): string {
  if (c.goesTo === "extra") return "By its charge code this is an extra - storage, demurrage, an inspection or customs work - which a box's costs never include: refuse it and enter it on the Master Job, or pick the box cost it goes into all the same.";
  return c.goesTo ? `By its charge code it goes to ${BOX_COST_LABEL[c.goesTo]}, where its invoice will be matched. Pick another cost only if the code is wrong.` : "";
}
/** The box cost an accepted charge of a container meets; null where there is none yet, or it is for a shipment. */
export function boxCostWords(c: Pick<ToDecide, "boxCost">): string | null {
  const b = c.boxCost;
  return b && b.amount !== null ? `The ${KIND[b.kind]} box cost there is ${money(b.amount, b.currency)}${b.isDefault ? ", the service's default" : ""}.` : null;
}
/** Whether it can be added to the box cost there: another currency can't be added up. */
export const canAdd = (c: Pick<ToDecide, "boxCost" | "currency">): boolean => c.boxCost?.amount == null || c.boxCost.currency === c.currency;

/** What accepting a charge does. */
export const acceptCostWords = (c: ToDecide): string =>
  c.shipmentId && c.invoiced ? `${c.jobNumber || "The shipment"} is invoiced to the customer already, and that invoice stays as it is: this charge lowers our profit. It waits as a cost after invoicing on Accounts Payable's Expected list, and the agent reads "Agreed, send your invoice".` :
  c.shipmentId ? `It becomes an estimated cost on Costs Breakdown of ${c.jobNumber || "the shipment"}, with the agent as the supplier. The real cost is entered from the agent's invoice.` : c.boxCost ? `It goes into the ${KIND[c.boxCost.kind]} box cost of ${chargePlace(c).replace(/^C/, "c")}.` : "It goes into no box cost until one is picked.";

/** What a booking's amounts come to, one line for each currency. */
export const totalLines = (m: interfaces.RequestMoney): string[] =>
  m.totals.map((t) =>
    [
      `${t.currency}:`,
      [t.revenue > 0 && `revenue ${money(t.revenue, t.currency)}`, t.collectable > 0 && `collectable ${money(t.collectable, t.currency)}`].filter(Boolean).join(", "),
      t.currency === "CZK" ? "" : t.czk === null ? "(no ČNB rate)" : `(about ${money(t.czk, "CZK")})`,
    ]
      .filter(Boolean)
      .join(" "),
  );

/** The warning for a currency the agent is not billed in, or null. */
export const unusualWords = (m: interfaces.RequestMoney): string | null => (m.unusual.length > 0 ? `${m.unusual.join(" and ")} is not a currency we bill this agent in (${m.usual.join(", ")}). Check it with the agent before you accept.` : null);

/** The versions of a booking's amounts worth showing: none while there is only the one it has. */
export const versionsShown = (log: readonly interfaces.AgentChargesLogEntry[] | undefined): interfaces.AgentChargesLogEntry[] => (log && log.length > 1 ? [...log].reverse() : []);

export const versionWords = (charges: readonly Charge[], words: (c: Charge) => string): string => charges.map(words).join("; ") || "no amounts";
