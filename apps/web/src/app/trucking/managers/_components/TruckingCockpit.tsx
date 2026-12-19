"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { ColumnsType } from "antd/es/table";
import { Pill } from "@/components/Pill";
import { PillTabs } from "@/components/SectionCard";
import { CockpitCard, CockpitDialog, cockpitCards, type CockpitCardKey } from "@/components/cockpit/CockpitCard";
import { FilterChip, PRAGUE_TIME, ShowingOnly, SignalTile, TileGroup, tagList } from "@/components/cockpit/CockpitSignals";
import { CockpitTiles, tileValue } from "@/components/cockpit/CockpitTiles";
import { HandOverDialog } from "@/components/cockpit/HandOverDialog";
import { NudgeDialog } from "@/components/cockpit/NudgeDialog";
import { PersonText } from "@/components/cockpit/PeopleParts";
import { CARD_TAG_LIMIT, showingLabel } from "@/components/cockpit/signals";
import { usePeopleNames } from "@/hooks/usePeopleNames";
import { useTruckingManagersCockpit, type TruckingCockpitRow } from "@/hooks/useTruckingManagersCockpit";
import { useTruckingManagersTeam } from "@/hooks/useTruckingManagersTeam";
import type { HandOverResult } from "@/hooks/useShipmentManagerActions";
import { formatDate } from "@/lib/date";
import { handOverToast, nudgeToast, type ActionToast } from "@/lib/managerActions";

import { useToast } from "@/lib/toast";
import { LINK, REF } from "@/styles/ui";
import { TruckingStatusChip } from "../../_components/TruckingStatusChip";
import { CONSIGNMENT_STATUS_CHIP, consignmentHref } from "../../_lib/consignments";
import { dash } from "../../_lib/format";
import { cardShown, listHref, listTiles, managersHref, personOf, scopeOf, signalFamilies, signalFigure, signalOf, customerOf, whoText, type SignalFamily } from "../_lib/cockpit";
import { customerFigures, customerName } from "../_lib/customers";
import { CockpitNotes, HubMissing, StuckJobs } from "./CockpitNotes";
import { CustomerSelect, WorstCustomers } from "./CustomerParts";
import { JobMenu, type RowWithPeople } from "./JobMenu";

// Trucking → Managers, the Cockpit tab (Council Outlay 16, step 2): what Trucking needs from a manager today. Tiles over the
// consignments in work, then those that need someone in two cards, the same anatomy as the Sales, Warehouse
// and Shipments cockpits. The server works it out with the rules of the Consignments list's "Needs
// attention", so the two never disagree. A row opens its consignment; from its menu the job is handed over, or whoever
// handles it nudged, in Shipments (step 8). The Team tab narrows the page to a person.

const CARDS = cockpitCards("consignments", "Nothing urgent in Trucking.", undefined, {
  urgent: "act today",
  attention: "up to the next working day",
  nothingToWatch: "Nothing to watch up to the next working day.",
});

const THING = "consignment";
const SCOPE_TABS = [
  { key: "ALL", label: "All" },
  { key: "FTL", label: "FTL", title: "Full trucks only" },
  { key: "LTL", label: "LTL", title: "Groupage only" },
] as const;

const refLink = (r: TruckingCockpitRow) => (
  <Link href={consignmentHref(r.id)} className={`${REF} font-semibold ${LINK}`}>
    {r.ref}
  </Link>
);

// The row opens the consignment; its job is a small link of its own (D4).
const jobLink = (r: TruckingCockpitRow) => (
  <Link href={`/shipments/${encodeURIComponent(r.shipmentId)}`} title="Open the job" className={`${REF} text-[12px] ${LINK}`}>
    {r.jobNumber || "Job"}
  </Link>
);

const statusChips = (r: TruckingCockpitRow) => (
  <span className="flex flex-wrap items-center gap-1.5">
    <Pill tone="slate">{r.scope}</Pill>
    <TruckingStatusChip chip={CONSIGNMENT_STATUS_CHIP[r.status]} />
  </span>
);

/** A row's "⋯". */
type MenuOf = (r: TruckingCockpitRow) => React.ReactNode;
const MENU_TITLE = <span className="sr-only">Actions</span>;

/** Who handles the job; nothing when the job could not be read. */
const handledBy = (r: TruckingCockpitRow) => (r.handledBy === null ? null : <PersonText value={r.handledBy.trim()} />);

const cardColumns = (signal: SignalFamily | null, menu: MenuOf): ColumnsType<TruckingCockpitRow> => [
  {
    title: "Consignment",
    key: "ref",
    width: 190,
    render: (_: unknown, r) => (
      <div className="flex flex-col items-start gap-1 min-w-0">
        {refLink(r)}
        {statusChips(r)}
        {jobLink(r)}
      </div>
    ),
  },
  {
    title: "Signals",
    key: "tags",
    render: (_: unknown, r) => (
      <div className="flex flex-col gap-1 min-w-0">
        {tagList(r, signal, CARD_TAG_LIMIT)}
        <div className="text-[12px] text-slate-500 truncate">
          {/* First: the line is cut at the card's edge. Nobody has a tag of its own. */}
          {!!r.handledBy?.trim() && <>{handledBy(r)} · </>}
          {[r.customer, r.haulier, `pick-up ${formatDate(r.pickupDate)}`].filter(Boolean).join(" · ")}
        </div>
      </div>
    ),
  },
  { title: MENU_TITLE, key: "menu", width: 48, align: "right", render: (_: unknown, r) => menu(r) },
];

const dialogColumns = (signal: SignalFamily | null, menu: MenuOf): ColumnsType<TruckingCockpitRow> => [
  {
    title: "Consignment",
    key: "ref",
    width: 140,
    render: (_: unknown, r) => (
      <div className="flex flex-col items-start">
        {refLink(r)}
        {jobLink(r)}
      </div>
    ),
  },
  { title: "Status", key: "status", width: 160, render: (_: unknown, r) => statusChips(r) },
  { title: "Customer", dataIndex: "customer", width: 150, render: (v: string) => v || dash },
  { title: "Handled By", key: "handledBy", width: 140, render: (_: unknown, r) => handledBy(r) ?? dash },
  { title: "Haulier", dataIndex: "haulier", width: 150, render: (v: string) => v || dash },
  { title: "Pick-up", dataIndex: "pickupDate", width: 95, render: (v: string) => formatDate(v) },
  { title: "Promised", dataIndex: "promisedDate", width: 95, render: (v: string | null) => (v ? formatDate(v) : dash) },
  { title: "Signals", key: "tags", width: 340, render: (_: unknown, r) => tagList(r, signal) },
  { title: MENU_TITLE, key: "menu", width: 48, align: "right", render: (_: unknown, r) => menu(r) },
];

/**
 * One job's hand-over. The people come from the Team tab's read, asked only while the dialog is open, so a Handled By
 * who is no longer a user is marked "(not a user)" in the preview as on the Team tab.
 */
function RowHandOver({ row, onClose, onDone }: { row: RowWithPeople; onClose(): void; onDone(result: HandOverResult): void }) {
  const { team } = useTruckingManagersTeam();
  return (
    <HandOverDialog
      open
      jobs={[{ id: row.shipmentId, jobNumber: row.jobNumber, handledBy: row.handledBy, holidayCover: row.holidayCover }]}
      people={team?.people ?? []}
      onClose={onClose}
      onDone={onDone}
    />
  );
}

export function TruckingCockpit() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();
  const names = usePeopleNames();
  // FTL / LTL, the signal and the person live in the address: they survive a reload, and the way back from a consignment.
  const scope = scopeOf(searchParams.get("scope"));
  const signal = signalOf(searchParams.get("signal"));
  const person = personOf(searchParams.get("person"));
  const customer = customerOf(searchParams.get("customer"));
  const go = (next: Partial<Parameters<typeof managersHref>[0]>) => router.replace(managersHref({ scope, signal: signal?.key ?? null, person, customer, ...next }), { scroll: false });
  const { cockpit, cardsLoading, isLoading, isError } = useTruckingManagersCockpit(scope, signal?.key ?? null, person, customer);
  const who = whoText(person, cockpit, names);
  const customers = cockpit?.customers ?? [];
  const chosen = customers.find((c) => c.id === customer);
  const customerLabel = customer && (cockpit ? customerName(customers, customer) : "one customer");
  // The Consignments list cannot be narrowed so: it would show more than the figure.
  const only = [who && (who === "Nobody" ? "of the jobs nobody handles" : `of ${who}`), customerLabel && `for ${customerLabel}`].filter(Boolean).join(", ");
  const [openCard, setOpenCard] = useState<CockpitCardKey | null>(null);
  const [action, setAction] = useState<{ kind: "handOver" | "nudge"; row: RowWithPeople } | null>(null);
  const state = { isLoading, isError };
  const menu: MenuOf = (r) => <JobMenu row={r} onHandOver={(row) => setAction({ kind: "handOver", row })} onNudge={(row) => setAction({ kind: "nudge", row })} />;
  const say = (said: ActionToast) => toast[said.tone](said.text);

  // The number is a link too, so the keyboard reaches the row; a link in the row keeps its own click.
  const onRow = (r: TruckingCockpitRow) => ({
    onClick: (e: React.MouseEvent) => {
      if (!(e.target as HTMLElement).closest("a, button, .ant-dropdown")) router.push(consignmentHref(r.id));
    },
  });
  const shown = (key: CockpitCardKey) => (cockpit && !cardsLoading ? cockpit[key] : undefined);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex min-w-0 items-center gap-3 flex-wrap">
          <div role="group" aria-label="FTL or LTL">
            <PillTabs tabs={SCOPE_TABS} active={scope ?? "ALL"} onChange={(key) => go({ scope: key === "ALL" ? null : key })} />
          </div>
          <CustomerSelect customers={customers} value={customer} onChange={(id) => go({ customer: id })} />
        </div>
        {cockpit && <span className="text-xs text-slate-500">Updated {PRAGUE_TIME.format(new Date(cockpit.asOf))} · Prague time</span>}
      </div>

      {!!cockpit?.stuckJobs?.length && <StuckJobs jobs={cockpit.stuckJobs} />}
      {!!cockpit?.ltlWithoutHub && <HubMissing waiting={cockpit.ltlWithoutHub} narrowed={!!only} />}

      <div className="flex flex-col gap-2">
        <TileGroup label="Lists" title="Each opens the Consignments list at what it counts">
          <CockpitTiles
            tiles={listTiles(cockpit?.limits).map((t) => ({
              key: t.key,
              label: t.label,
              value: tileValue(cockpit, state, (c) => String(c.lists[t.key])),
              href: only ? undefined : listHref(t.key, scope),
              hint: only ? `${t.hint}. Only ${only}` : t.hint,
            }))}
          />
        </TileGroup>
        <TileGroup label="Signals" title="Each narrows the two cards to the consignments it counts">
          <div className="flex items-center gap-2 flex-wrap">
            {signalFamilies(cockpit?.limits).map((f) => (
              <SignalTile
                key={f.key}
                family={f}
                thing={THING}
                value={tileValue(cockpit, state, (c) => signalFigure(f.key, c).value)}
                notKnown={cockpit ? signalFigure(f.key, cockpit).notKnown : undefined}
                hot={!!cockpit && cockpit.signals[f.key] > 0}
                on={signal?.key === f.key}
                onToggle={() => go({ signal: signal?.key === f.key ? null : f.key })}
              />
            ))}
          </div>
        </TileGroup>
      </div>

      {!customer && <WorstCustomers customers={customers} onPick={(id) => go({ customer: id })} />}

      {(signal || who || customerLabel) && (
        <ShowingOnly label="What the page is narrowed to">
          {who && <FilterChip label={`Handled By: ${who}`} thing={THING} onClear={() => go({ person: null })} />}
          {customerLabel && <FilterChip label={`Customer: ${customerLabel}${chosen ? ` (${customerFigures(chosen)})` : ""}`} thing={THING} onClear={() => go({ customer: null })} />}
          {signal && <FilterChip label={showingLabel(signal)} thing={THING} onClear={() => go({ signal: null })} />}
        </ShowingOnly>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {(["urgent", "attention"] as const).map((key) => (
          <CockpitCard<TruckingCockpitRow>
            key={key}
            card={cardShown(CARDS[key], key, signal, THING, who, customerLabel)}
            list={shown(key)}
            isLoading={isLoading || cardsLoading}
            isError={isError}
            loadFailed="Could not load Trucking."
            onShowAll={() => setOpenCard(key)}
            columns={cardColumns(signal, menu)}
            rowKey={(r) => r.id}
            rowClassName="cursor-pointer"
            onRow={onRow}
          />
        ))}
      </div>

      {cockpit && <CockpitNotes cockpit={cockpit} scope={scope} narrowed={!!only} />}

      <CockpitDialog<TruckingCockpitRow>
        card={openCard ? cardShown(CARDS[openCard], openCard, signal, THING, who, customerLabel) : null}
        list={openCard ? shown(openCard) : undefined}
        onClose={() => setOpenCard(null)}
        columns={dialogColumns(signal, menu)}
        rowKey={(r) => r.id}
        rowClassName="cursor-pointer"
        onRow={onRow}
      />

      {action?.kind === "handOver" && (
        <RowHandOver row={action.row} onClose={() => setAction(null)} onDone={(result) => say(handOverToast(result))} />
      )}
      {action?.kind === "nudge" && (
        <NudgeDialog
          open
          job={{ id: action.row.shipmentId, jobNumber: action.row.jobNumber, handledBy: action.row.handledBy }}
          onClose={() => setAction(null)}
          onDone={(result) => say(nudgeToast(action.row.jobNumber, result))}
        />
      )}
    </div>
  );
}
