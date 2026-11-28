// The company switch's words (Owl Council 3, T6 · D5). Pure, so it is tested without React.

const day = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : d);

/** What a switch setting means, in one sentence. */
export function switchMeaning(s: { mode: string; cutoverDay: string; open: boolean; pilot: readonly { name: string }[] }): string {
  if (s.mode !== "on") return "Trucking is off for this company: only superadmins see it (the prototype, and getting ready for the go).";
  const who = s.pilot.length ? `its pilot people (${s.pilot.map((p) => p.name).join(", ")})` : "all its admins, managers and users";
  if (s.open) return `This company works in Trucking${s.cutoverDay ? ` since ${day(s.cutoverDay)}` : ""}: ${who} see it.`;
  return `This company starts in Trucking on ${day(s.cutoverDay)}: from then ${who} see it. Until then only superadmins do (to set up the hauliers, tariffs and service levels).`;
}

/** One change of the switch, in words. */
export function switchEventText(e: { mode: string; cutoverDay: string; people: readonly string[]; finance?: readonly string[]; note: string }): string {
  const what = e.mode === "on" ? `On from ${e.cutoverDay ? day(e.cutoverDay) : "that day"}, for ${e.people.length ? e.people.join(", ") : "all the company's people"}` : "Off";
  const finance = e.mode === "on" && e.finance?.length ? `; finance: ${e.finance.join(", ")}` : "";
  return `${what}${finance}${e.note ? ` — ${e.note}` : ""}`;
}

/** The finance work of the pilot (Test Council X-Q2): Trucking's own pages, open to pilot people only. */
export const FINANCE_WORK = "entering haulier invoices, approving above 50,000 CZK, Mark paid and the Pohoda export";

/** Who is named for the finance work, in a line; says so when nobody is while the company is switched on. */
export function financeLine(s: { mode: string; finance: readonly { name: string }[] }): string | null {
  if (s.mode !== "on") return null;
  return s.finance.length ? `Finance: ${s.finance.map((p) => p.name).join(", ")}.` : `Nobody is named for the finance work (${FINANCE_WORK}).`;
}

/** The finance people a save sends: those ticked who are still pilot people (everybody is one when none is named). */
export const financeOnPilot = (finance: readonly string[], pilot: readonly string[]): string[] => (pilot.length ? finance.filter((id) => pilot.includes(id)) : [...finance]);

/** The roles that can be pilot people (the server's PILOT_ROLES). */
export const PILOT_ROLES: readonly string[] = ["admin", "manager", "user"];
