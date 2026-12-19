"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { ColumnsType } from "antd/es/table";
import { PageHeader } from "@/components/PageHeader";
import { Pill } from "@/components/Pill";
import { PillTabs } from "@/components/SectionCard";
import { SectionBackLink } from "@/components/SectionBackLink";
import { CockpitCard, CockpitDialog, cockpitCards, type CockpitCardKey } from "@/components/cockpit/CockpitCard";
import { PRAGUE_TIME, SignalChip, SignalTile, TileGroup, tagList } from "@/components/cockpit/CockpitSignals";
import { CockpitTiles, tileValue } from "@/components/cockpit/CockpitTiles";
import { CARD_TAG_LIMIT } from "@/components/cockpit/signals";
import { useTruckingManagersCockpit, type TruckingCockpitRow } from "@/hooks/useTruckingManagersCockpit";
import { formatDate } from "@/lib/date";
import { LINK, REF } from "@/styles/ui";
import { TruckingStatusChip } from "../../_components/TruckingStatusChip";
import { CONSIGNMENT_STATUS_CHIP, consignmentHref } from "../../_lib/consignments";
import { dash } from "../../_lib/format";
import { LIST_TILES, SIGNAL_FAMILIES, cardShown, listHref, managersHref, scopeOf, signalFigure, signalOf, type SignalFamily } from "../_lib/cockpit";
import { CockpitNotes, HubMissing } from "./CockpitNotes";

// Trucking → Managers (Council Outlay 16, step 2): what Trucking needs from a manager today. Tiles over the
// consignments in work, then those that need someone in two cards, the same anatomy as the Sales, Warehouse
// and Shipments cockpits. The server works it out with the rules of the Consignments list's "Needs
// attention", so the two never disagree. Nothing is changed from here: a row opens its consignment.

const CARDS = cockpitCards("consignments", "Nothing urgent in Trucking.", undefined, {
  urgent: "today or passed",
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

const cardColumns = (signal: SignalFamily | null): ColumnsType<TruckingCockpitRow> => [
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
          {[r.customer, r.haulier, `pick-up ${formatDate(r.pickupDate)}`].filter(Boolean).join(" · ")}
        </div>
      </div>
    ),
  },
];

const dialogColumns = (signal: SignalFamily | null): ColumnsType<TruckingCockpitRow> => [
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
  { title: "Haulier", dataIndex: "haulier", width: 150, render: (v: string) => v || dash },
  { title: "Pick-up", dataIndex: "pickupDate", width: 95, render: (v: string) => formatDate(v) },
  { title: "Promised", dataIndex: "promisedDate", width: 95, render: (v: string | null) => (v ? formatDate(v) : dash) },
  { title: "Signals", key: "tags", width: 340, render: (_: unknown, r) => tagList(r, signal) },
];

export function TruckingManagers() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // FTL / LTL and the signal live in the address: they survive a reload, and the way back from a consignment.
  const scope = scopeOf(searchParams.get("scope"));
  const signal = signalOf(searchParams.get("signal"));
  const go = (next: Partial<Parameters<typeof managersHref>[0]>) => router.replace(managersHref({ scope, signal: signal?.key ?? null, ...next }), { scroll: false });
  const { cockpit, cardsLoading, isLoading, isError } = useTruckingManagersCockpit(scope, signal?.key ?? null);
  const [openCard, setOpenCard] = useState<CockpitCardKey | null>(null);
  const state = { isLoading, isError };

  // The number is a link too, so the keyboard reaches the row; a link in the row keeps its own click.
  const onRow = (r: TruckingCockpitRow) => ({
    onClick: (e: React.MouseEvent) => {
      if (!(e.target as HTMLElement).closest("a, button")) router.push(consignmentHref(r.id));
    },
  });
  const shown = (key: CockpitCardKey) => (cockpit && !cardsLoading ? cockpit[key] : undefined);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <SectionBackLink className="mb-1" />
        <PageHeader title="Managers" extra={cockpit && <span className="text-xs text-slate-500">Updated {PRAGUE_TIME.format(new Date(cockpit.asOf))} · Prague time</span>} />
        <div role="group" aria-label="FTL or LTL">
          <PillTabs tabs={SCOPE_TABS} active={scope ?? "ALL"} onChange={(key) => go({ scope: key === "ALL" ? null : key })} />
        </div>
      </div>

      {!!cockpit?.ltlWithoutHub && <HubMissing waiting={cockpit.ltlWithoutHub} />}

      <div className="flex flex-col gap-2">
        <TileGroup label="Lists" title="Each opens the Consignments list at what it counts">
          <CockpitTiles
            tiles={LIST_TILES.map((t) => ({
              key: t.key,
              label: t.label,
              value: tileValue(cockpit, state, (c) => String(c.lists[t.key])),
              href: listHref(t.key, scope),
              hint: t.hint,
            }))}
          />
        </TileGroup>
        <TileGroup label="Signals" title="Each narrows the two cards to the consignments it counts">
          <div className="flex items-center gap-2 flex-wrap">
            {SIGNAL_FAMILIES.map((f) => (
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

      {signal && <SignalChip signal={signal} thing={THING} onClear={() => go({ signal: null })} />}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {(["urgent", "attention"] as const).map((key) => (
          <CockpitCard<TruckingCockpitRow>
            key={key}
            card={cardShown(CARDS[key], key, signal)}
            list={shown(key)}
            isLoading={isLoading || cardsLoading}
            isError={isError}
            loadFailed="Could not load Trucking."
            onShowAll={() => setOpenCard(key)}
            columns={cardColumns(signal)}
            rowKey={(r) => r.id}
            rowClassName="cursor-pointer"
            onRow={onRow}
          />
        ))}
      </div>

      {cockpit && <CockpitNotes cockpit={cockpit} scope={scope} />}

      <CockpitDialog<TruckingCockpitRow>
        card={openCard ? cardShown(CARDS[openCard], openCard, signal) : null}
        list={openCard ? shown(openCard) : undefined}
        onClose={() => setOpenCard(null)}
        columns={dialogColumns(signal)}
        rowKey={(r) => r.id}
        rowClassName="cursor-pointer"
        onRow={onRow}
      />
    </div>
  );
}
