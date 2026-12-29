import type { interfaces } from "@/lib/api/client";

type CoverNotice = interfaces.CoverNotesNotice;

/** A line of the bell's "Shipments you now cover": one shipment, or the many of a hand-over together. */
export interface CoverLine {
  key: string;
  title: string;
  text: string;
  by: string;
  at: string;
  /** Where it leads: the shipment, on Notes To-Do when it has to-dos open, or the user's own jobs. */
  href: string;
  /** Read once it is opened. */
  shipmentIds: string[];
}

/** So many shipments with nothing to do, or more, handed over by one person in one role make one line. */
const TOGETHER_FROM = 4;
const NAMED = 3;

function lineOf(n: CoverNotice): CoverLine {
  const toDo = n.openCount > 0;
  return {
    key: n.shipmentId,
    title: toDo ? `${n.openCount} open to-do${n.openCount === 1 ? "" : "s"} · ${n.jobNumber}` : `Handed over to you · ${n.jobNumber}`,
    text: `You are now its ${n.role}${toDo ? `: ${n.titles.join(" · ")}${n.openCount > n.titles.length ? " · …" : ""}` : ""}`,
    by: n.by,
    at: n.at,
    href: `/shipments/${n.shipmentId}${toDo ? "?tab=notes" : ""}`,
    shipmentIds: [n.shipmentId],
  };
}

/**
 * The lines of these shipments, in their order (the newest first). One with to-dos open keeps its own line; those with
 * none, of a bulk hand-over, go in one, so a hundred of them do not bury the rest of the bell.
 */
export function coverLines(notices: readonly CoverNotice[]): CoverLine[] {
  const handOverOf = (n: CoverNotice) => `${n.role}|${n.by}`;
  const together = new Map<string, CoverNotice[]>();
  for (const n of notices) if (n.openCount === 0) together.set(handOverOf(n), [...(together.get(handOverOf(n)) ?? []), n]);
  return notices.flatMap((n) => {
    const all = n.openCount === 0 ? together.get(handOverOf(n))! : [];
    if (all.length < TOGETHER_FROM) return [lineOf(n)];
    if (all[0] !== n) return [];
    return [
      {
        key: handOverOf(n),
        title: `${all.length} shipments handed over to you`,
        text: `You are now their ${n.role}: ${all.slice(0, NAMED).map((x) => x.jobNumber).join(" · ")} · …`,
        by: n.by,
        at: n.at,
        href: "/shipments?mine=1",
        shipmentIds: all.map((x) => x.shipmentId),
      },
    ];
  });
}
