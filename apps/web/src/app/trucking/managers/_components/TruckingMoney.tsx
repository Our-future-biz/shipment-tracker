"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { ColumnsType } from "antd/es/table";
import { CockpitCard, CockpitDialog, cockpitCards, type CockpitCardKey } from "@/components/cockpit/CockpitCard";
import { CockpitFigure, CockpitLine, CockpitNote, NOTE_TONES } from "@/components/cockpit/CockpitLine";
import { PRAGUE_TIME, SignalChip, SignalTile, TileGroup, tagList } from "@/components/cockpit/CockpitSignals";
import { CockpitTiles, tileValue } from "@/components/cockpit/CockpitTiles";
import { CARD_TAG_LIMIT, notKnownText } from "@/components/cockpit/signals";
import { useTruckingManagersMoney, type TruckingMoneyRow, type TruckingMoneySignal } from "@/hooks/useTruckingManagersMoney";
import { formatAmount } from "@/lib/money";
import { LINK, REF } from "@/styles/ui";
import { dash } from "../../_lib/format";
import { cardShown, managersHref } from "../_lib/cockpit";
import { BILLING_HREF, figureText, moneyFigures, moneySignalOf, moneySignals, monthFigures, monthLabel, vatOf, vatText, type MoneyFamily } from "../_lib/money";

// Trucking → Managers, the Money tab (Council Outlay 16, step 5): the money only Trucking knows about. Nothing is changed
// from here: a row opens its invoice, consignment, trip or month. Work not yet invoiced to customers is judged on
// Shipments → Managers → Money, with its Road filter: linked, not worked out twice.

const CARDS = cockpitCards("money items", "Nothing urgent about Trucking's money.", undefined, {
  urgent: "act today",
  attention: "this week",
  nothingToWatch: "Nothing to watch about Trucking's money.",
});
const THING = "row";

const refLink = (r: TruckingMoneyRow) => (
  <Link href={r.href} className={`${REF} font-semibold ${LINK}`}>
    {r.ref || "Open"}
  </Link>
);
const amount = (r: TruckingMoneyRow) => (r.amount ? <span className="whitespace-nowrap tabular-nums">{formatAmount(r.amount.amount, r.amount.currency)} <span className="text-[11px] text-slate-500">{vatText(r.withVat)}</span></span> : null);

const cardColumns = (signal: MoneyFamily | null): ColumnsType<TruckingMoneyRow> => [
  {
    title: "Record",
    key: "ref",
    width: 190,
    render: (_: unknown, r) => (
      <div className="flex flex-col items-start gap-1 min-w-0">
        {refLink(r)}
        <span className="text-[12px] text-slate-600">{amount(r)}</span>
      </div>
    ),
  },
  {
    title: "Signals",
    key: "tags",
    render: (_: unknown, r) => (
      <div className="flex flex-col gap-1 min-w-0">
        {tagList(r, signal, CARD_TAG_LIMIT)}
        <div className="text-[12px] text-slate-500 line-clamp-2" title={r.note || undefined}>
          {[r.who, r.note].filter(Boolean).join(" · ")}
        </div>
      </div>
    ),
  },
];

const dialogColumns = (signal: MoneyFamily | null): ColumnsType<TruckingMoneyRow> => [
  { title: "Record", key: "ref", width: 150, render: (_: unknown, r) => refLink(r) },
  { title: "Haulier or customer", dataIndex: "who", width: 170, render: (v: string) => v || dash },
  { title: "Amount", key: "amount", width: 170, align: "right", render: (_: unknown, r) => amount(r) ?? dash },
  { title: "Signals", key: "tags", width: 340, render: (_: unknown, r) => tagList(r, signal) },
  { title: "More", dataIndex: "note", width: 320, render: (v: string) => v || dash },
];

export function TruckingMoney() {
  const router = useRouter();
  const asked = moneySignalOf(useSearchParams().get("signal"));
  const go = (next: TruckingMoneySignal | null) => router.replace(managersHref({ tab: "money", scope: null, signal: next }), { scroll: false });
  const { money, cardsLoading, isLoading, isError } = useTruckingManagersMoney(asked?.key ?? null);
  const signal = moneySignalOf(asked?.key ?? null, money?.limits);
  const [openCard, setOpenCard] = useState<CockpitCardKey | null>(null);
  const state = { isLoading, isError };

  // The number is a link too, so the keyboard reaches the row; a link in the row keeps its own click.
  const onRow = (r: TruckingMoneyRow) => ({
    onClick: (e: React.MouseEvent) => {
      if (!(e.target as HTMLElement).closest("a, button")) router.push(r.href);
    },
  });
  const shown = (key: CockpitCardKey) => (money && !cardsLoading ? money[key] : undefined);
  const cardOf = (key: CockpitCardKey) => cardShown(CARDS[key], key, signal, THING);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3 flex-wrap text-xs text-slate-500">
        <span>Amounts per currency, never added together: what we pay hauliers with VAT, costs and what is owed back without. Work ready to bill to customers is on{" "}
          <Link href={BILLING_HREF} className={LINK}>
            Shipments → Managers → Money, Road
          </Link>
        </span>
        {money && <span>Updated {PRAGUE_TIME.format(new Date(money.asOf))} · Prague time</span>}
      </div>

      <div className="flex flex-col gap-2">
        {money && (
          <TileGroup wide label="All of it" title="Everything, whether it needs someone now or not">
            <CockpitTiles tiles={moneyFigures(money)} />
          </TileGroup>
        )}
        <TileGroup wide label="Needs someone now" title="Each narrows the two cards to what it counts">
          <div className="flex items-center gap-2 flex-wrap">
            {moneySignals(money?.limits).map((f) => (
              <SignalTile
                key={f.key}
                family={f}
                thing={THING}
                value={tileValue(money, state, (m) => figureText(m.signals[f.key], vatOf(f.key)))}
                notKnown={money && !money.signals[f.key] ? "Could not be read right now" : undefined}
                hot={!!money?.signals[f.key]?.count}
                on={signal?.key === f.key}
                onToggle={() => go(signal?.key === f.key ? null : f.key)}
              />
            ))}
          </div>
        </TileGroup>
      </div>

      {signal && <SignalChip signal={signal} thing={THING} onClear={() => go(null)} />}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {(["urgent", "attention"] as const).map((key) => (
          <CockpitCard<TruckingMoneyRow>
            key={key}
            card={cardOf(key)}
            list={shown(key)}
            isLoading={isLoading || cardsLoading}
            isError={isError}
            loadFailed="Could not load Trucking's money."
            onShowAll={() => setOpenCard(key)}
            columns={cardColumns(signal)}
            rowKey={(r) => r.id}
            rowClassName="cursor-pointer"
            onRow={onRow}
          />
        ))}
      </div>

      {money && (
        <div className="flex flex-col gap-2">
          <CockpitLine label={`This month · ${monthLabel(money.thisMonth.month)}`}>
            {monthFigures(money).map((f) => (
              <CockpitFigure key={f.label} label={f.label} value={f.value} />
            ))}
          </CockpitLine>
          {money.notKnown.length > 0 && <CockpitNote tone={NOTE_TONES.amber}>Not known right now: {notKnownText(money.notKnown)}</CockpitNote>}
        </div>
      )}

      <CockpitDialog<TruckingMoneyRow>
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
