"use client";

import { useMemo, useState } from "react";
import { Checkbox, Input, Select } from "antd";
import { Table } from "@/components/Table";
import type { ColumnsType } from "antd/es/table";
import { useDebounced } from "@/hooks/useDebounced";
import { useRailOffers } from "@/hooks/useRailTariffs";
import type { interfaces } from "@/lib/api/client";
import { businessToday, formatDate } from "@/lib/date";
import { fmtMoney } from "@/lib/money";
import { formatPostcode } from "@/lib/postcode";
import { railVersionHref } from "@/app/tariffs/_lib/railTariffs";
import { TARIFF_PORTS } from "@/lib/tariffPorts";
import { railInQuoteCurrency, railOffersRequest, railPortLabel, railRouteOf, railRouteProblem, type RailOffer, type RailRoute } from "../../../_lib/railQuote";
import { rankOffers, viaTerminals, type ToQuoteCurrency } from "../../../_lib/tariffQuote";
import type { SalesQuoteData } from "../../../_lib/types";
import { TariffDayField, TariffDirectionField, TariffDrawerField } from "./TariffDrawerField";
import { TariffOffersDrawer } from "./TariffOffersDrawer";
import { TariffViaFilter } from "./TariffViaFilter";
import { pickColumn, rankColumn, tariffColumn, totalColumn } from "./tariffOfferColumns";

const PORT_OPTIONS = TARIFF_PORTS.map((p) => ({ value: p.code, label: `${p.name} (${p.code})` }));

// To the kilogram, as the weight bands go by it: 14,001 kg is over 14 t.
const tonnes = (kg: number) => `${(kg / 1000).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 3 })} t`;

// "2 × 20' DC · 12,0 t cargo + 2,3 t tare = 14,3 t gross"
function containerText(c: interfaces.RailPricedContainer): string {
  const head = `${c.qty} × ${c.type}`;
  if (c.cargoKg === null) return `${head} · no cargo weight`;
  if (c.tareKg === null || c.grossKg === null) return `${head} · ${tonnes(c.cargoKg)} cargo, tare unknown`;
  return `${head} · ${tonnes(c.cargoKg)} cargo + ${tonnes(c.tareKg)} tare = ${tonnes(c.grossKg)} gross`;
}

interface RailTariffsDrawerProps {
  open: boolean;
  quote: SalesQuoteData;
  /** The quote's currency, which offers in other currencies are ranked and shown in */
  quoteCurrency: string;
  toQuoteCurrency: ToQuoteCurrency;
  /** The quote's Valid until (YYYY-MM-DD): an offer valid for less is marked. Null while it has none. */
  validUntil?: string | null;
  /** Puts the offer on the line the drawer was opened from. */
  onPick: (offer: RailOffer, route: RailRoute) => void;
  onClose: () => void;
}

// "Tariffs available": what every rail tariff asks for the quote's containers on its route, from
// the most economic to the most expensive. The route starts as the quote has it - the port,
// direction, inland place and containers - and can be corrected here, but for the direction: that
// is the quote's Trade Direction, which a tariff must be for; picking an offer puts it on
// the buying line. The options can be narrowed to the terminals the user wants the train to run
// via; that choice stays while the quote is open. With several container lines, the user ticks the
// ones to price: the others are left out of the request, so the offers and the buying lines a pick
// makes are for the ticked ones only (the rest can be priced from another tariff on another line).
export const RailTariffsDrawer = ({ open, quote, quoteCurrency, toQuoteCurrency, validUntil, onPick, onClose }: RailTariffsDrawerProps) => {
  const [route, setRoute] = useState<RailRoute>(() => railRouteOf(quote, businessToday()));
  // The container lines (their place in the route's list) the user does not want priced.
  const [leftOut, setLeftOut] = useState<number[]>([]);
  // Each opening starts again from the quote as it is now.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setRoute(railRouteOf(quote, businessToday()));
      setLeftOut([]);
    }
  }
  // The terminals the user wants; none chosen shows them all.
  const [terminals, setTerminals] = useState<string[]>([]);
  const chosen = useMemo(() => route.containers.flatMap((c, i) => (leftOut.includes(i) ? [] : [c])), [route.containers, leftOut]);
  const requested = useMemo<RailRoute>(() => ({ ...route, containers: chosen, cargoLines: route.cargoLines?.filter((_, i) => !leftOut.includes(i)) }), [route, chosen, leftOut]);
  const asked = useDebounced(requested, 350);
  const nothingTicked = route.containers.length > 0 && chosen.length === 0;
  const problem = nothingTicked ? "Tick at least one container to price" : railRouteProblem(requested);
  const { result, isLoading, isFetching, error } = useRailOffers(open ? railOffersRequest(asked) : null);
  // The offers shown are for what was asked: until a change has been asked for and answered, none is picked.
  const answering = isFetching || asked !== requested;
  const set = (patch: Partial<RailRoute>) => setRoute((r) => ({ ...r, ...patch }));

  const inQuoteCurrency = (o: RailOffer) => railInQuoteCurrency(o, quoteCurrency, toQuoteCurrency);
  const ranked = rankOffers(result?.offers ?? [], inQuoteCurrency);
  const offers = viaTerminals(ranked, terminals);
  const narrowed = offers.length < ranked.length;

  const columns: ColumnsType<RailOffer> = [
    rankColumn(ranked, inQuoteCurrency),
    tariffColumn("Operator / tariff", (o) => railVersionHref(o.supplierCustomerId, o.versionId), undefined, validUntil),
    {
      key: "place",
      title: "Place",
      render: (_, o) => (
        <div>
          {o.place} <span className="text-slate-400 whitespace-nowrap">{formatPostcode(o.postcode)}</span>
          {o.note && <div className="text-[12px] text-slate-400">{o.note}</div>}
        </div>
      ),
    },
    {
      key: "via",
      title: "Via terminal",
      render: (_, o) => (
        <div>
          {o.via || "—"}
          {o.emptyDepot && o.emptyDepot !== o.via && <div className="text-[12px] text-slate-400">empty: {o.emptyDepot}</div>}
        </div>
      ),
    },
    {
      key: "prices",
      title: "Per container",
      render: (_, o) => (
        <div className="flex flex-col gap-0.5 text-[13px] tabular-nums">
          {o.lines.map((l) => (
            <span key={`${l.type}-${l.bandCode}`} className="whitespace-nowrap">
              {l.qty} × {l.type}: {fmtMoney(l.price, o.currency)} <span className="text-slate-400">({l.bandLabel})</span>
            </span>
          ))}
        </div>
      ),
    },
    totalColumn(quoteCurrency, inQuoteCurrency),
    pickColumn((o) => onPick(o, asked), answering),
  ];

  // The port is named by the direction, as the quote gives it.
  const portLabel = railPortLabel(route.direction);

  const summary = offers.length
    ? `${narrowed ? `${offers.length} of ${ranked.length} options, via ${terminals.filter((t) => offers.some((o) => o.via === t)).join(", ")},` : `${offers.length} ${offers.length === 1 ? "option" : "options"}`} from the most economic to the most expensive; "Use" puts it on the buying line.`
    : result?.notes.length
      ? `No rail tariff prices these containers on this route: see why above. If that is not it, check the ${portLabel}, the place, the country and the day the prices are to be valid on.`
      : result?.matchedBy === "place"
        ? `No rail tariff valid on ${formatDate(asked.date)} has "${asked.place.trim()}" (${asked.country}) for this ${portLabel} and direction. Places are found by their exact name; try the postcode.`
        : `No rail tariff valid on ${formatDate(asked.date)} prices this route: check the ${portLabel}, the direction, the postcode, the country (${asked.country}) and the day.`;

  const form = (
    <>
      <div className="grid grid-cols-2 md:grid-cols-[auto_1fr_1.2fr_64px_150px] gap-3 items-end">
        <TariffDirectionField direction={route.direction} chosen={route.directionChosen !== false} />
        <TariffDrawerField label={portLabel}>
          <Select aria-label={portLabel} placeholder={portLabel} value={route.port} options={PORT_OPTIONS} onChange={(port: interfaces.TariffPortCode) => set({ port })} />
        </TariffDrawerField>
        <TariffDrawerField label="Inland place or postcode">
          <Input aria-label="Inland place or postcode" placeholder="602 00, or Brno" value={route.place} maxLength={300} allowClear onChange={(e) => set({ place: e.target.value })} />
        </TariffDrawerField>
        <TariffDrawerField label="Country">
          <Input aria-label="Country" value={route.country} maxLength={2} onChange={(e) => set({ country: e.target.value.toUpperCase() })} />
        </TariffDrawerField>
        <TariffDayField label="Prices valid on" date={route.date} onChange={(date) => set({ date })} />
      </div>

      <div className="text-[13px] text-slate-700 flex flex-col gap-0.5">
        {/* The quote's container lines, in their order (two can be alike); with several, each can be ticked or not. */}
        {route.containers.map((c, i) => {
          const ticked = !leftOut.includes(i);
          const text = ticked && !answering && result?.containers.length === chosen.length ? containerText(result.containers[chosen.indexOf(c)]!) : `${c.qty} × ${c.type}`;
          if (route.containers.length < 2) return <span key={i}>{text}</span>;
          return (
            <Checkbox key={i} checked={ticked} onChange={(e) => setLeftOut((l) => (e.target.checked ? l.filter((x) => x !== i) : [...l, i]))} className={ticked ? "" : "!text-slate-400"}>
              {text}
            </Checkbox>
          );
        })}
        <span className="text-[12px] text-slate-400">
          Tariffs price by gross weight: the cargo per container from Cargo details plus the container&apos;s tare. A 45&apos; is
          priced by the tariff&apos;s own 45&apos; price, or as a 40&apos; where it has none.
        </span>
      </div>
    </>
  );

  return (
    <TariffOffersDrawer
      open={open}
      onClose={onClose}
      width={1040}
      form={form}
      problem={problem}
      error={error}
      notes={result?.notes}
      isLoading={isLoading}
      isFetching={isFetching}
      answered={!!result}
      filter={ranked.length > 0 && <TariffViaFilter label="Terminal" placeholder="All terminals" noneLabel="—" offers={ranked} chosen={terminals} onChange={setTerminals} />}
      summary={summary}
    >
      {offers.length > 0 && <Table<RailOffer> size="small" rowKey="rateId" columns={columns} dataSource={offers} pagination={false} scroll={{ x: 900 }} />}
    </TariffOffersDrawer>
  );
};
