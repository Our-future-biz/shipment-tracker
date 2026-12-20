import type { ReactNode } from "react";
import Link from "next/link";
import { CockpitLine, CockpitNote, NOTE_TONES } from "@/components/cockpit/CockpitLine";
import { plural } from "@/components/cockpit/CockpitCard";
import { notKnownText } from "@/components/cockpit/signals";
import type { TruckingCockpitScope, TruckingManagersCockpit, TruckingStuckJob } from "@/hooks/useTruckingManagersCockpit";
import { consignmentHref } from "@/lib/truckingLinks";
import { LINK, REF } from "@/styles/ui";
import { managersHref, stuckJobText } from "../_lib/cockpit";
import { AuditLine } from "./AuditLine";
import { ResultLine } from "./ResultLine";

// The quiet lines under the cards: the hauliers, who is not screened, what Trucking owes the jobs and what
// the setup still needs, what managers overrode lately, and what could not be read. A part that was not read has no line: the last one says so.

/** A figure that leads somewhere while it counts something. */
const Figure = ({ label, value, href, hot, title }: { label: string; value: number; href?: string; hot?: boolean; title?: string }) => {
  const figure = (
    <>
      {label} <b className={`tabular-nums ${hot && value > 0 ? "text-red-600" : "text-slate-900"}`}>{value}</b>
    </>
  );
  return href && value > 0 ? (
    <Link href={href} title={title} className={LINK}>
      {figure}
    </Link>
  ) : (
    <span title={title}>{figure}</span>
  );
};

const hauliersHref = (view: string) => `/trucking?tab=hauliers&view=${view}`;

function HauliersLine({ hauliers: h, expiringDays, both }: { hauliers: NonNullable<TruckingManagersCockpit["hauliers"]>; expiringDays: number; both: string }) {
  return (
    <CockpitLine label={`Hauliers${both}`}>
      <Figure label="Waiting for approval" value={h.waitingApproval} href={managersHref({ tab: "approvals", scope: null, signal: null })} hot title="What a manager can answer now on the Approvals tab: a profile, a change to one, or a new company" />
      {h.notReady > 0 && <Figure label="Not ready to approve" value={h.notReady} href={hauliersHref("waiting")} title="A paper or the sanctions screening is missing: nothing for a manager to answer yet" />}
      <Figure label="Blocked by a manager" value={h.blocked} href={hauliersHref("blocked")} title="Takes no new trip or order until a manager unblocks it" />
      {h.blockedOpenTrips > 0 && (
        <Link href={managersHref({ tab: "hauliers", scope: null, signal: "blocked" })} className="text-red-600 hover:underline">
          {plural(h.blockedOpenTrips, "open job")} still with a blocked haulier
        </Link>
      )}
      <Figure label={`Insurance or licence ending within ${expiringDays} days`} value={h.expiring} href={hauliersHref("expiring")} hot />
    </CockpitLine>
  );
}

/** Who is away with nobody covering: the Team tab names them. */
function AwayLine({ away, both }: { away: NonNullable<TruckingManagersCockpit["away"]>; both: string }) {
  if (!away.jobs) return null;
  return (
    <CockpitNote tone={NOTE_TONES.amber}>
      <span>
        {away.people === 1 ? "1 person is" : `${away.people} people are`} away, or will be within two working days, with nobody covering {plural(away.jobs, "job")}
        {both}.{" "}
        <Link href={managersHref({ tab: "team", scope: null, signal: null })} className={LINK}>
          Open the Team tab
        </Link>
      </span>
    </CockpitNote>
  );
}

function ComplianceLine({ screening: s, coverUnchecked }: { screening: TruckingManagersCockpit["screening"]; coverUnchecked: number }) {
  return (
    <CockpitLine label="Compliance">
      {s && (
        <>
          <span>Not screened against the sanctions lists, or not lately, before a pick-up:</span>
          <Figure label="Customers" value={s.customers} />
          <Figure label="Hauliers" value={s.hauliers} />
          <span className="text-slate-500">Screened in the Customer Database, on the company&apos;s card</span>
        </>
      )}
      <Figure label="Haulier's cover not checked" value={coverUnchecked} title="Ordered or on their way with no goods value, also where the customer gave none" />
    </CockpitLine>
  );
}

function Failed({ health: h, both }: { health: NonNullable<TruckingManagersCockpit["health"]>; both: string }) {
  return (
    <span className="text-red-700">
      {plural(h.failed, "update")} to the jobs failed{both}: send again on{" "}
      {h.failedOn.map((c, i) => (
        <span key={c.id}>
          {i > 0 && ", "}
          <Link href={consignmentHref(c.id)} className={`${REF} font-semibold ${LINK}`}>
            {c.ref}
          </Link>
        </span>
      ))}
      {h.failedConsignments > h.failedOn.length && ` and ${plural(h.failedConsignments - h.failedOn.length, "more consignment")}`}
    </span>
  );
}

function HealthLine({ health, setupToDo, both }: Pick<TruckingManagersCockpit, "health" | "setupToDo"> & { both: string }) {
  const parts: ReactNode[] = [];
  if (health?.failed) parts.push(<Failed key="failed" health={health} both={both} />);
  if (health?.waiting) {
    parts.push(
      <span key="waiting">
        {plural(health.waiting, "update")} to the jobs waiting longer than {health.staleMinutes} minutes{both}
      </span>,
    );
  }
  if (setupToDo?.length) {
    parts.push(
      <span key="setup">
        <Link href="/trucking/settings" className={LINK}>
          Setup checklist: {setupToDo.length} to do
        </Link>{" "}
        ({setupToDo.join(", ")})
      </span>,
    );
  }
  // "Everything went through" only where everything was read.
  if (!parts.length) return health && setupToDo ? <CockpitNote>Every update to the jobs went through, and the setup checklist has nothing to do.</CockpitNote> : null;
  return <CockpitNote tone={health?.failed ? NOTE_TONES.red : NOTE_TONES.amber}>{parts}</CockpitNote>;
}

/** Above the tiles: a scheduled job that stopped does its work for nobody, and nobody would notice (Owl Council 4, K35). */
export function StuckJobs({ jobs }: { jobs: readonly TruckingStuckJob[] }) {
  return (
    <CockpitNote tone={NOTE_TONES.red}>
      <ul className="m-0 list-none p-0">
        {jobs.map((j) => (
          <li key={j.key}>{stuckJobText(j)}</li>
        ))}
      </ul>
      <span>Tell whoever looks after the app.</span>
    </CockpitNote>
  );
}

/**
 * Above the tiles: without our warehouse's address no groupage run can be planned at all. `waiting`: of the consignments
 * the Cockpit shows - a person's or a customer's own when it is narrowed, as every other figure of theirs.
 */
export function HubMissing({ waiting }: { waiting: number }) {
  return (
    <CockpitNote tone={NOTE_TONES.red}>
      <span>
        {plural(waiting, "LTL consignment")} cannot be planned: our warehouse&apos;s address is not set.{" "}
        <Link href="/trucking/settings" className={LINK}>
          Set it in Trucking settings
        </Link>
      </span>
    </CockpitNote>
  );
}

export function CockpitNotes({ cockpit, scope, narrowed }: { cockpit: TruckingManagersCockpit; scope: TruckingCockpitScope | null; narrowed: boolean }) {
  // The hauliers and the updates are the whole company's: said where the page is narrowed.
  const all = [scope && "FTL and LTL", narrowed && "everyone's"].filter(Boolean).join(", ");
  // Who is away is counted on the consignments of the one scope.
  const ofScope = [scope && `${scope} only`, narrowed && "everyone's"].filter(Boolean).join(", ");
  const both = all ? ` (${all})` : "";
  return (
    <div className="flex flex-col gap-2">
      {cockpit.away && <AwayLine away={cockpit.away} both={ofScope ? ` (${ofScope})` : ""} />}
      {cockpit.hauliers && <HauliersLine hauliers={cockpit.hauliers} expiringDays={cockpit.limits.expiringDays} both={both} />}
      {(cockpit.screening || cockpit.coverUnchecked > 0) && <ComplianceLine screening={cockpit.screening} coverUnchecked={cockpit.coverUnchecked} />}
      <HealthLine health={cockpit.health} setupToDo={cockpit.setupToDo} both={both} />
      <ResultLine both={both} />
      {cockpit.audit && <AuditLine audit={cockpit.audit} both={both} />}
      {cockpit.notKnown.length > 0 && <CockpitNote tone={NOTE_TONES.amber}>Not known right now: {notKnownText(cockpit.notKnown)}</CockpitNote>}
    </div>
  );
}
