import { shortDay } from "@/components/cockpit/people";
import type { TruckingTeamPerson } from "@/hooks/useTruckingManagersTeam";
import { HAND_OVER_MAX_JOBS, handOverChanging, handOverPreview, type HandOverJob, type HandOverTarget } from "@/lib/managerActions";
import { NO_NAMES, emailBehind, personName, type PeopleNames } from "@/lib/personNames";
import { managersHref } from "./cockpit";
import { limitText, type Limits } from "./limits";

// The Team tab of Trucking → Managers (Council Outlay 16, step 8): one row per person in Handled By on the road job of a
// consignment in work, in the order the server sends them. It says who carries what; it does not rank anybody. Pure.

/** A person's row, with the words it shows beside the server's figures. */
export interface TeamRow extends TruckingTeamPerson {
  name: string;
  /** The e-mail behind the name, for the hover; "" when the name shown is the e-mail */
  email: string;
  nobody: boolean;
  /** "FTL 8 · LTL 3" */
  scopes: string;
  /** "away until 28.12.", "away from 22.12."; "" when at work, or not known */
  away: string;
  /** "no cover on 3 jobs"; "" when covered */
  notCovered: string;
  /** The Cockpit narrowed to the person; null for a Holiday Cover only, who has nothing of their own there */
  href: string | null;
}

const jobs = (n: number) => `${n} job${n === 1 ? "" : "s"}`;

/** The "high load" pill's hint, with the server's factor (lib/cockpitPeopleRules HIGH_LOAD_FACTOR). */
export const highLoadHint = (limits: Limits | null | undefined): string =>
  limitText({ soon: "More consignments in work than the team's median, by far", text: (l) => `More consignments in work than ${l.highLoadFactor} times the team's median` }, limits);

/** Something of their own in work, or still on a card of the Cockpit. */
export const hasOwn = (p: TruckingTeamPerson): boolean => p.consignments > 0 || p.urgent > 0 || p.attention > 0;

export function teamRows(people: readonly TruckingTeamPerson[], names: PeopleNames = NO_NAMES): TeamRow[] {
  return people.map((p) => {
    const until = shortDay(p.awayUntil);
    const from = shortDay(p.awayFrom);
    return {
      ...p,
      name: personName(p.handledBy, names),
      email: emailBehind(p.handledBy, names),
      nobody: !p.handledBy,
      scopes: [p.ftl && `FTL ${p.ftl}`, p.ltl && `LTL ${p.ltl}`].filter(Boolean).join(" · "),
      away: until ? `away until ${until}` : from ? `away from ${from}` : "",
      notCovered: p.uncovered > 0 ? `no cover on ${jobs(p.uncovered)}` : "",
      href: hasOwn(p) ? managersHref({ scope: null, signal: null, person: p.key }) : null,
    };
  });
}

/** Who is away, or soon is, with nobody covering: the line over the table; "" for none. */
export function uncoveredText(rows: readonly TeamRow[]): string {
  return rows
    .filter((r) => r.uncovered > 0)
    .map((r) => `${r.name} ${r.away}, ${r.notCovered}`)
    .join("; ");
}

export const handOverLabel = (count: number): string => (count === 1 ? "Hand over the 1 job…" : `Hand over all ${count} jobs…`);

/** The jobs one hand-over takes. Once its people are chosen, only those it changes: the rest of a long list is reached by doing it again. */
export function handOverJobs(all: readonly HandOverJob[], target: HandOverTarget | null): { jobs: HandOverJob[]; total: number } {
  if (all.length <= HAND_OVER_MAX_JOBS) return { jobs: [...all], total: all.length };
  const changing = target ? all.filter((job) => handOverChanging(handOverPreview([job], target)).length > 0) : all;
  return { jobs: changing.slice(0, HAND_OVER_MAX_JOBS), total: changing.length };
}

/** Which jobs the hand-over of a row lists. */
export function handOverNote(row: Pick<TeamRow, "name" | "nobody">, listed: { jobs: readonly HandOverJob[]; total: number }): string {
  const whose = row.nobody ? "with nobody in Handled By" : `${row.name} handles`;
  const what = `The jobs ${whose} that have a consignment in work; other jobs are handed over on Shipments → Managers.`;
  return listed.total > listed.jobs.length ? `${what} The first ${HAND_OVER_MAX_JOBS} of ${listed.total}, the earliest pick-up first: hand over the rest the same way once these are done.` : what;
}
