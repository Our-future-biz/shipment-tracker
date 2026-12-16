// The pick-up advice (Owl Council 2, S8): the text Operations send the haulier with a pick-up PIN -
// the PIN, the job's reference, when the warehouse is open and what the driver brings. Copied to the
// clipboard; nothing is sent from here. The warehouse's address is not stored in the app yet, so the
// text says where to add it rather than guess one.

const DAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "Mon–Fri 07:00–15:30" from the dock settings; "" when none are set. */
export function openingHours(hours: { opensAt: string; closesAt: string; workingDays: number[] } | null | undefined): string {
  if (!hours?.opensAt || !hours.closesAt) return "";
  const days = [...new Set(hours.workingDays ?? [])].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
  const runs: string[] = [];
  for (let i = 0; i < days.length; ) {
    let j = i;
    while (j + 1 < days.length && days[j + 1] === days[j]! + 1) j++;
    runs.push(j > i ? `${DAYS[days[i]!]}–${DAYS[days[j]!]}` : DAYS[days[i]!]!);
    i = j + 1;
  }
  return `${runs.length ? `${runs.join(", ")} ` : ""}${hours.opensAt}–${hours.closesAt}`;
}

export interface PickupAdviceInput {
  pin: string;
  reference: string;
  hours?: { opensAt: string; closesAt: string; workingDays: number[] } | null;
  /** The pick-up rows: who is announced to collect. */
  rows?: { haulier?: string; licensePlate?: string; driver?: string }[];
}

export function pickupAdvice(input: PickupAdviceInput): string {
  const announced = (input.rows ?? [])
    .map((r) => [r.haulier, r.licensePlate, r.driver].map((v) => (v ?? "").trim()).filter(Boolean).join(", "))
    .filter(Boolean);
  const hours = openingHours(input.hours);
  return [
    "Pick-up advice",
    input.reference.trim() ? `Reference: ${input.reference.trim()}` : "",
    `Pick-up PIN: ${input.pin}`,
    "The driver gives this PIN at the warehouse gate. Without it the cargo is not released; after three wrong tries the PIN is locked.",
    hours ? `Warehouse hours: ${hours}` : "",
    "Warehouse address: (add the address)",
    announced.length ? `Announced: ${announced.join("; ")}` : "",
    "The driver brings: this PIN, an ID, and the truck announced above (tell us before the truck comes if the truck or driver changes).",
  ]
    .filter(Boolean)
    .join("\n");
}
