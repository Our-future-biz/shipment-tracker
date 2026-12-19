"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { ColumnsType } from "antd/es/table";
import { CockpitCard, CockpitDialog, cockpitCards, plural, type CockpitCardKey } from "@/components/cockpit/CockpitCard";
import { CockpitLine, CockpitNote, NOTE_TONES } from "@/components/cockpit/CockpitLine";
import { PRAGUE_TIME, SignalChip, SignalTile, TileGroup, tagList } from "@/components/cockpit/CockpitSignals";
import { tileValue } from "@/components/cockpit/CockpitTiles";
import { CARD_TAG_LIMIT, notKnownText } from "@/components/cockpit/signals";
import { useTruckingManagersHauliers, type TruckingBankHold, type TruckingHaulierDependence, type TruckingHaulierRow, type TruckingHaulierSignal } from "@/hooks/useTruckingManagersHauliers";
import { formatDate } from "@/lib/date";
import { LINK, REF } from "@/styles/ui";
import { TRIP_STATUS_CHIP } from "../../_lib/consignments";
import { dash } from "../../_lib/format";
import { cardShown, managersHref } from "../_lib/cockpit";
import { NOT_SCREENED_HREF, dependenceLabel, haulierFigure, haulierSignalOf, haulierSignals, haulierTripsHref, lanesHint, laneText, type HaulierFamily } from "../_lib/hauliers";
import type { Limits } from "../_lib/limits";

// Trucking → Managers, the Hauliers and prices tab (Council Outlay 16, step 6). Nothing is changed from here: a row opens
// its haulier, buy list or setting. It is no second haulier list: who needs nothing is not on it.

const CARDS = cockpitCards("hauliers and prices", "Nothing urgent about the hauliers or the prices.", undefined, {
  urgent: "act today",
  attention: "this month",
  nothingToWatch: "Nothing to watch about the hauliers or the prices.",
});
const THING = "row";
const CARD_WORK_LIMIT = 3;

const refLink = (r: TruckingHaulierRow) => (
  <Link href={r.href} className={`font-semibold ${LINK}`}>
    {r.ref || "Open"}
  </Link>
);

/** The open trips the signal is about, the soonest first. */
const workLinks = (r: TruckingHaulierRow, limit: number) => {
  if (!r.work.length) return null;
  const shown = r.work.slice(0, limit);
  const more = r.workTotal - shown.length;
  // The Trips list has no partner deliveries.
  const trips = r.work.some((w) => w.status);
  return (
    <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[12px]">
      {shown.map((w) => (
        <Link key={w.href} href={w.href} className={`${REF} ${LINK}`} title={`${w.status ? `${TRIP_STATUS_CHIP[w.status].label}, pick-up` : "Partner delivery, due"} ${formatDate(w.day)}`}>
          {w.ref}
        </Link>
      ))}
      {more > 0 && <span className="text-slate-500">+{more} more</span>}
      {r.haulierId && trips && (
        <Link href={haulierTripsHref(r.haulierId)} className={LINK}>
          All its trips
        </Link>
      )}
    </div>
  );
};

const cardColumns = (signal: HaulierFamily | null): ColumnsType<TruckingHaulierRow> => [
  { title: "Haulier or price", key: "ref", width: 190, render: (_: unknown, r) => <div className="min-w-0 [overflow-wrap:anywhere]">{refLink(r)}</div> },
  {
    title: "Signals",
    key: "tags",
    render: (_: unknown, r) => (
      <div className="flex flex-col gap-1 min-w-0">
        {tagList(r, signal, CARD_TAG_LIMIT)}
        {r.note && (
          <div className="text-[12px] text-slate-500 line-clamp-2" title={r.note}>
            {r.note}
          </div>
        )}
        {workLinks(r, CARD_WORK_LIMIT)}
      </div>
    ),
  },
];

const dialogColumns = (signal: HaulierFamily | null): ColumnsType<TruckingHaulierRow> => [
  { title: "Haulier or price", key: "ref", width: 190, render: (_: unknown, r) => refLink(r) },
  { title: "Signals", key: "tags", width: 360, render: (_: unknown, r) => tagList(r, signal) },
  { title: "Open trips and deliveries", key: "work", width: 260, render: (_: unknown, r) => workLinks(r, Infinity) ?? dash },
  { title: "More", dataIndex: "note", width: 280, render: (v: string) => v || dash },
];

const BANK_SHOWN = 5;

/** The bank accounts changed lately, those with money to pay first: no row to work on, but a payment to look at twice. */
function BankLine({ holds }: { holds: TruckingBankHold[] }) {
  const [all, setAll] = useState(false);
  const more = holds.length - BANK_SHOWN;
  return (
    <CockpitLine label="Bank account changed · a manager approves each payment">
      {(all ? holds : holds.slice(0, BANK_SHOWN)).map((h) => (
        <span key={h.haulierId}>
          <Link href={`/trucking/hauliers/${h.haulierId}`} className={`font-semibold ${LINK}`}>
            {h.name || "Haulier"}
          </Link>{" "}
          {formatDate(h.changedOn)}
          {h.changedBy && ` by ${h.changedBy}`}, until {formatDate(h.until)}
          {h.unpaidInvoices === null ? "" : h.unpaidInvoices ? <b className="text-slate-900"> · {plural(h.unpaidInvoices, "unpaid invoice")}</b> : " · nothing unpaid"}
        </span>
      ))}
      {more > 0 && (
        <button type="button" onClick={() => setAll(!all)} aria-expanded={all} className={LINK}>
          {all ? "Show fewer" : `${more} more`}
        </button>
      )}
    </CockpitLine>
  );
}

/** How much goes to one haulier (K32): amber above the limit, else only said. */
function DependenceLine({ d, limits }: { d: TruckingHaulierDependence; limits: Limits }) {
  const [open, setOpen] = useState(false);
  return (
    <CockpitLine label={dependenceLabel(limits)}>
      <span>
        <Link href={`/trucking/hauliers/${d.haulierId}`} className={`font-semibold ${LINK}`}>
          {d.name || "Haulier"}
        </Link>{" "}
        <b className={d.high ? "text-amber-700" : "text-slate-900"}>{d.percent} %</b>
        {d.high && ` · above ${limits.dependencePercent} %`}
      </span>
      {d.lanesTotal > 0 && (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={LINK} title={lanesHint(limits)}>
          {plural(d.lanesTotal, "lane")} with one haulier only
        </button>
      )}
      {open &&
        d.lanes.map((l) => (
          <span key={`${l.scope}:${l.postcode}`}>
            {laneText(l)}{" "}
            <Link href={`/trucking/hauliers/${l.haulierId}`} className={LINK}>
              {l.name || "Haulier"}
            </Link>
          </span>
        ))}
      {open && d.lanesTotal > d.lanes.length && <span className="text-slate-500">+{d.lanesTotal - d.lanes.length} more</span>}
    </CockpitLine>
  );
}

export function TruckingHauliers() {
  const router = useRouter();
  const signal = haulierSignalOf(useSearchParams().get("signal"));
  const go = (next: TruckingHaulierSignal | null) => router.replace(managersHref({ tab: "hauliers", scope: null, signal: next }), { scroll: false });
  const { hauliers, cardsLoading, isLoading, isError } = useTruckingManagersHauliers(signal?.key ?? null);
  const [openCard, setOpenCard] = useState<CockpitCardKey | null>(null);
  const state = { isLoading, isError };

  // The name is a link too, so the keyboard reaches the row; a link in the row keeps its own click.
  const onRow = (r: TruckingHaulierRow) => ({
    onClick: (e: React.MouseEvent) => {
      if (!(e.target as HTMLElement).closest("a, button")) router.push(r.href);
    },
  });
  const shown = (key: CockpitCardKey) => (hauliers && !cardsLoading ? hauliers[key] : undefined);
  const cardOf = (key: CockpitCardKey) => cardShown(CARDS[key], key, signal, THING);

  return (
    <div className="flex flex-col gap-4">
      <TileGroup label="Signals" title="Each narrows the two cards to what it counts">
        <div className="flex items-center gap-2 flex-wrap">
          {haulierSignals(hauliers?.limits).map((f) => (
            <SignalTile
              key={f.key}
              family={f}
              thing={THING}
              value={tileValue(hauliers, state, (h) => haulierFigure(f.key, h))}
              notKnown={hauliers && hauliers.signals[f.key] === null ? "Could not be read right now" : undefined}
              hot={!!hauliers?.signals[f.key]}
              on={signal?.key === f.key}
              onToggle={() => go(signal?.key === f.key ? null : f.key)}
            />
          ))}
        </div>
      </TileGroup>

      <div className="flex items-center justify-between gap-3 flex-wrap text-xs text-slate-500">
        {signal ? <SignalChip signal={signal} thing={THING} onClear={() => go(null)} /> : <span />}
        {hauliers && <span>Updated {PRAGUE_TIME.format(new Date(hauliers.asOf))} · Prague time</span>}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {(["urgent", "attention"] as const).map((key) => (
          <CockpitCard<TruckingHaulierRow>
            key={key}
            card={cardOf(key)}
            list={shown(key)}
            isLoading={isLoading || cardsLoading}
            isError={isError}
            loadFailed="Could not load the hauliers and prices."
            onShowAll={() => setOpenCard(key)}
            columns={cardColumns(signal)}
            rowKey={(r) => r.id}
            rowClassName="cursor-pointer"
            onRow={onRow}
          />
        ))}
      </div>

      {hauliers && (
        <div className="flex flex-col gap-2">
          {!!hauliers.notScreened && (
            <CockpitLine label="Compliance">
              <Link href={NOT_SCREENED_HREF} className={LINK}>
                {plural(hauliers.notScreened, "haulier")} in use not screened against the sanctions lists, or not for a year
              </Link>
              <span className="text-slate-500">Screened in the Customer Database, on the company&apos;s card</span>
            </CockpitLine>
          )}
          {!!hauliers.bankHolds?.length && <BankLine holds={hauliers.bankHolds} />}
          {hauliers.dependence && <DependenceLine d={hauliers.dependence} limits={hauliers.limits} />}
          {hauliers.notKnown.length > 0 && <CockpitNote tone={NOTE_TONES.amber}>Not known right now: {notKnownText(hauliers.notKnown)}</CockpitNote>}
        </div>
      )}

      <CockpitDialog<TruckingHaulierRow>
        card={openCard ? cardOf(openCard) : null}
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
