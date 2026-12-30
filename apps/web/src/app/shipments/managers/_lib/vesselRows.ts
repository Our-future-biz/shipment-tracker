import type { OpsCockpitRow } from "@/hooks/useShipmentsManagersCockpit";

// One row per vessel on the cards of Shipments → Managers (Council Outlay 17, D26): the shipments of one vessel and
// voyage - or of one master job, while its vessel or voyage is not typed - stand under one row that unfolds to them,
// so a late vessel with six shipments is one red row and not six. Only the rows are folded: the counts stay shipments.

type Tag = OpsCockpitRow["tags"][number];
type MasterJob = NonNullable<OpsCockpitRow["masterJob"]>;

/** The row of a vessel, over the shipments listed under it: two or more. */
export interface VesselRow {
  kind: "vessel";
  /** Its key among the rows. */
  id: string;
  /** "MSC ANNA 512W"; the master job's number while it stands for itself. */
  title: string;
  /** Their master jobs, each once. */
  masterJobs: MasterJob[];
  /** Their signals, one that several shipments have said once with how many: "Closing missed · 16.11. ×6". */
  tags: Tag[];
  children: OpsCockpitRow[];
}

export type ShownRow = OpsCockpitRow | VesselRow;

export const isVessel = (row: ShownRow): row is VesselRow => row.kind === "vessel";

/** A shipment and a Master Job are numbered apart: the kind keeps their keys apart too. */
export const rowKey = (row: ShownRow): string => `${row.kind}:${row.id}`;

/** The keys of the jobs among ticked rows: a vessel's tick is its shipments' own, so one that comes under it later is not ticked by it. */
export const jobKeys = (keys: readonly string[]): string[] => keys.filter((key) => !key.startsWith("vessel:"));

/** How many of the card's rows a shown one stands for. */
export const rowsIn = (row: ShownRow): number => (isVessel(row) ? row.children.length : 1);

const vesselKey = ({ id, vessel }: MasterJob): string => (vessel ? `v:${vessel.replace(/\s+/g, " ").toLowerCase()}` : `m:${id}`);

function sharedTags(rows: readonly OpsCockpitRow[]): Tag[] {
  const found = new Map<string, { tag: Tag; count: number }>();
  for (const tag of rows.flatMap((r) => r.tags)) {
    const key = `${tag.urgent}|${tag.kind}|${tag.text}`;
    const same = found.get(key);
    if (same) same.count += 1;
    else found.set(key, { tag, count: 1 });
  }
  return [...found.values()]
    .sort((a, b) => Number(b.tag.urgent) - Number(a.tag.urgent) || b.count - a.count)
    // What several have opens no one record: only the words are left.
    .map(({ tag, count }) => (count > 1 ? { kind: tag.kind, urgent: tag.urgent, text: `${tag.text} ×${count}` } : tag));
}

/** The rows as shown: each vessel where its first row stood, so the most pressing stays on top. A vessel with one shipment listed stays that shipment. */
export function foldVessels(rows: readonly OpsCockpitRow[]): ShownRow[] {
  const byVessel = new Map<string, OpsCockpitRow[]>();
  for (const row of rows) {
    const key = row.masterJob ? vesselKey(row.masterJob) : rowKey(row);
    byVessel.set(key, [...(byVessel.get(key) ?? []), row]);
  }
  return [...byVessel].map(([id, children]) => {
    const [first] = children as [OpsCockpitRow];
    if (children.length === 1 || !first.masterJob) return first;
    return {
      kind: "vessel",
      id,
      title: first.masterJob.vessel || first.masterJob.number,
      masterJobs: [...new Map(children.map((r) => [r.masterJob!.id, r.masterJob!])).values()],
      tags: sharedTags(children),
      children,
    };
  });
}

/** What the shipments under a vessel all have: "" when they differ. */
export const sharedBy = (row: VesselRow, field: "mode" | "tradeDirection"): string => (row.children.every((r) => r[field] === row.children[0]![field]) ? row.children[0]![field] : "");

/** Who handles them, each once; "" for nobody. */
export const handledByIn = (row: VesselRow): string[] => [...new Map(row.children.map((r) => [r.handledBy.trim().toLowerCase(), r.handledBy])).values()];

/** Their customers, each once. */
export const customersIn = (row: VesselRow): string[] => [...new Set(row.children.map((r) => r.customer.trim()).filter(Boolean))];
