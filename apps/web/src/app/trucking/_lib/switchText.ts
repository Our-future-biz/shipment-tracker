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

/** Fewest characters of the reason a switch Off takes (the server's lib/switchOff). */
export const SWITCH_OFF_REASON_MIN = 5;

/** The roles that can be pilot people (the server's PILOT_ROLES). */
export const PILOT_ROLES: readonly string[] = ["admin", "manager", "user"];

/**
 * The people the switch card offers as pilot and finance people: the company's users who can work in Trucking, and
 * each person still on the switch who is not one of them by name. Such a person is said to be no longer able to
 * work in Trucking only once the users are read (`loaded`): an empty list before that, or after a failed read, says
 * nothing about anybody.
 */
export function switchPeopleOptions(
  users: readonly { id: string; role: string; displayName?: string | null; email: string }[],
  onSwitch: readonly { id: string; name: string }[],
  loaded: boolean,
): { value: string; label: string }[] {
  const working = users.filter((u) => PILOT_ROLES.includes(u.role)).map((u) => ({ value: u.id.toLowerCase(), label: `${u.displayName || u.email} (${u.role})` }));
  const known = new Set(working.map((o) => o.value));
  const kept = onSwitch
    .filter((p) => !known.has(p.id.toLowerCase()) && known.add(p.id.toLowerCase()))
    .map((p) => ({ value: p.id.toLowerCase(), label: loaded ? `${p.name} (no longer can work in Trucking)` : p.name }));
  return [...working, ...kept].sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * What the switch card says before a save that would surprise (Test Council S13-02), or null: On with nobody
 * named opens Trucking to the whole company - it has to be ticked; a cut-over day moved later turns the jobs
 * opened since the first day into "old" jobs, which take no more consignments.
 */
export function switchSaveWarning(
  current: { mode: string; cutoverDay: string },
  next: { mode: string; cutoverDay: string; pilot: readonly string[]; everyone: boolean; note?: string },
): { text: string; blocks: boolean } | null {
  // Off with the company set to On (Test Council X-Q1 c): said before it is saved, and it takes a reason.
  if (current.mode === "on" && next.mode === "off") {
    return {
      text: `Switching off closes Trucking to the pilot people within 30 seconds. Open consignments and trips stay as they are, for superadmins only; haulier links and the portal keep working, and what is on its way to the jobs still arrives. Say why in the note (at least ${SWITCH_OFF_REASON_MIN} characters).`,
      blocks: (next.note ?? "").trim().length < SWITCH_OFF_REASON_MIN,
    };
  }
  if (next.mode !== "on") return null;
  if (!next.pilot.length && !next.everyone) return { text: "Name the pilot people, or tick “Everyone in the company”: an empty list would open Trucking to every admin, manager and user.", blocks: true };
  if (current.cutoverDay && next.cutoverDay && next.cutoverDay > current.cutoverDay) {
    return {
      text: `The cut-over day moves from ${day(current.cutoverDay)} to ${day(next.cutoverDay)}: jobs opened in between, also ones already booked in Trucking, will count as old jobs and take no more consignments.`,
      blocks: false,
    };
  }
  return null;
}
