import type { interfaces } from "@/lib/api/client";
import { bookingForm, bookingRequest, cargoProblem, chargeForms, chargeWords, packageWords, type BookingForm } from "./agentBooking";

// A handling agent asks to change or cancel a booking we accepted (the server checks the same: shipments lib/coLoadingAgentChange). Pure.

export type ChangeKind = interfaces.AgentChange["kind"];
type Cargo = interfaces.ChangedCargo;
type ToDecide = interfaces.AgentChangeToDecide;

export const CHANGE_KIND_LABEL: Record<ChangeKind, string> = { change: "Change", cancel: "Cancellation" };
export const CHANGE_STATUS = { waiting: { tone: "amber", text: "Waiting for our answer" }, accepted: { tone: "green", text: "Accepted" }, refused: { tone: "red", text: "Refused" } } as const;

/** The form filled with what is agreed now. Its goods are not asked: they stay as they were booked. */
export function changeForm(start: interfaces.AgentChangeStart | null): BookingForm {
  const blank = bookingForm(null);
  if (!start) return blank;
  const { cargo, bookingKind } = start;
  return {
    ...blank,
    kind: bookingKind,
    colli: cargo.colli,
    weightKg: cargo.weightKg,
    volumeCbm: cargo.volumeCbm,
    packages: cargo.packages.map((p, key) => ({ ...p, key })),
    charges: chargeForms(cargo.charges),
  };
}

export function changedCargo(form: BookingForm): Cargo {
  const { colli, weightKg, volumeCbm, charges, more } = bookingRequest(form);
  return { colli, weightKg, volumeCbm, charges, packages: more?.packages ?? [] };
}

/** Why the change is not sent yet, or null. */
export function changeProblem(kind: ChangeKind, form: BookingForm, was: Cargo, note: string): string | null {
  if (kind === "cancel") return note.trim() ? null : "Say why the booking is cancelled.";
  const wrong = cargoProblem(form);
  if (wrong) return wrong;
  return changeLines(was, changedCargo(form)).length === 0 ? "Nothing is different: change a figure or an amount first." : null;
}

/** The bookings whose cancellation we accepted. */
export const cancelledOf = (changes: readonly Pick<interfaces.AgentChange, "kind" | "status" | "sourceId">[]): ReadonlySet<string> => new Set(changes.filter((c) => c.kind === "cancel" && c.status === "accepted").map((c) => c.sourceId));

export interface ChangeLine {
  what: string;
  was: string;
  asked: string;
}

/** What is asked to be different, line by line: "Colli", 10, 12. */
export function changeLines(was: Cargo, asked: Cargo): ChangeLine[] {
  const n = (v: number, unit: string) => `${v.toLocaleString("en-US", { maximumFractionDigits: 3 })} ${unit}`.trim();
  const all = <T>(list: readonly T[], words: (x: T) => string) => list.map(words).join("; ") || "none";
  return [
    { what: "Colli", was: n(was.colli, ""), asked: n(asked.colli, "") },
    { what: "Weight", was: n(was.weightKg, "kg"), asked: n(asked.weightKg, "kg") },
    { what: "Volume", was: n(was.volumeCbm, "cbm"), asked: n(asked.volumeCbm, "cbm") },
    { what: "Packages", was: all(was.packages, packageWords), asked: all(asked.packages, packageWords) },
    { what: "Amounts", was: all(was.charges, chargeWords), asked: all(asked.charges, chargeWords) },
  ].filter((l) => l.was !== l.asked);
}

/** What accepting does, before it is done. */
export function acceptChangeWords(c: ToDecide): string[] {
  const job = c.jobNumber || "The shipment";
  if (c.kind === "cancel") return [`${job} is set to Cancelled, with the agent's reason.`, c.sailing ? `It is taken out of ${c.sailing.name}, and off the sailing's Master Job.` : "It leaves the agent's list."];
  const figures = c.asked !== null && changeLines({ ...c.was, charges: [] }, { ...c.asked, charges: [] }).length > 0;
  return [
    ...(figures ? [`The new figures are written into Cargo Details of ${job}.${c.sailing ? ` ${c.sailing.name} counts them at once.` : ""}`] : []),
    ...(c.money ? [`The agent's selling lines on Costs Breakdown of ${job} get the new amounts.`] : []),
  ];
}

/** Why this person cannot accept it now, or null. */
export function noAcceptWhy(c: ToDecide, isManager: boolean): string | null {
  if (c.money && !isManager) return "Only a manager accepts other amounts.";
  if (!c.byHand || !c.asked) return null;
  const { colli, weightKg, volumeCbm } = c.asked;
  return `Cargo Details of ${c.jobNumber || "the shipment"} has lines our people entered. Put the new figures there first (${colli} colli, ${weightKg} kg, ${volumeCbm} cbm), then accept.`;
}
