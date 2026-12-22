"use client";

import { useMemo, useState } from "react";
import { Checkbox, DatePicker, Switch } from "antd";
import { Table } from "@/components/Table";
import type { ColumnsType } from "antd/es/table";
import dayjs from "dayjs";
import { GeoSelect } from "@/components/GeoSelect";
import { useDebounced } from "@/hooks/useDebounced";
import { useOceanOffers } from "@/hooks/useOceanTariffs";
import { businessToday, formatDate } from "@/lib/date";
import { fmtMoney } from "@/lib/money";
import { equipmentLabel, oceanVersionHref } from "@/app/tariffs/_lib/oceanTariffs";
import { offerPorts, oceanAllIn, oceanOffersRequest, oceanRouteOf, oceanRouteProblem, type OceanOffer, type OceanRoute } from "../../../_lib/oceanQuote";
import { rankOffers, viaTerminals, type ToQuoteCurrency } from "../../../_lib/tariffQuote";
import type { SalesQuoteData } from "../../../_lib/types";
import { TariffDirectionField, TariffDrawerField } from "./TariffDrawerField";
import { TariffOffersDrawer } from "./TariffOffersDrawer";
import { TariffViaFilter } from "./TariffViaFilter";
import { pickColumn, rankColumn, tariffColumn } from "./tariffOfferColumns";

interface OceanTariffsDrawerProps {
  open: boolean;
  quote: SalesQuoteData;
  /** The quote's currency, which the all-in totals are ranked and shown in */
  quoteCurrency: string;
  toQuoteCurrency: ToQuoteCurrency;
  /** The quote's Valid until (YYYY-MM-DD): an offer valid for less is marked. Null while it has none. */
  validUntil?: string | null;
  /** Puts the offer on the line the drawer was opened from. */
  onPick: (offer: OceanOffer, route: OceanRoute) => void;
  onClose: () => void;
}

// "Tariffs available" on the Ocean freight line of a Sea FCL quote: every way the shipping lines'
// approved tariffs take the quote's containers from port to port, with freight and surcharges,
// from the most economic to the most expensive all-in. The route starts as the quote has it and
// can be corrected here (but for the direction: the quote's Trade Direction, which a tariff must be
// for), other ports of loading compared and the transshipment ports narrowed;
// picking an offer puts the freight and its surcharges on the buying lines. With several container
// lines, the user ticks the ones to price: the others are left out of the request, so the offers
// and the lines a pick makes are for the ticked ones only.
export const OceanTariffsDrawer = ({ open, quote, quoteCurrency, toQuoteCurrency, validUntil, onPick, onClose }: OceanTariffsDrawerProps) => {
  const [route, setRoute] = useState<OceanRoute>(() => oceanRouteOf(quote, businessToday()));
  // The container lines (their place in the route's list) the user does not want priced.
  const [leftOut, setLeftOut] = useState<number[]>([]);
  // Each opening starts again from the quote as it is now.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setRoute(oceanRouteOf(quote, businessToday()));
      setLeftOut([]);
    }
  }
  // The transshipment ports the user wants; none chosen shows them all. Kept while the quote is open.
  const [vias, setVias] = useState<string[]>([]);
  const chosen = useMemo(() => route.containers.flatMap((c, i) => (leftOut.includes(i) ? [] : [c])), [route.containers, leftOut]);
  const requested = useMemo<OceanRoute>(() => ({ ...route, containers: chosen, cargoLines: route.cargoLines?.filter((_, i) => !leftOut.includes(i)) }), [route, chosen, leftOut]);
  const asked = useDebounced(requested, 350);
  const nothingTicked = route.containers.length > 0 && chosen.length === 0;
  const problem = nothingTicked ? "Tick at least one container to price" : oceanRouteProblem(requested);
  const { result, isLoading, isFetching, error } = useOceanOffers(open ? oceanOffersRequest(asked) : null);
  // The offers shown are for what was asked: until a change has been asked for and answered, none is picked.
  const answering = isFetching || asked !== requested;
  const set = (patch: Partial<OceanRoute>) => setRoute((r) => ({ ...r, ...patch }));

  const allIn = (o: OceanOffer) => oceanAllIn(o, quoteCurrency, toQuoteCurrency);
  // Ranked by the all-in total in the quote's currency, so freight and surcharges in other
  // currencies are compared fairly; an offer with a currency without a rate goes last.
  const ranked = rankOffers(result?.offers ?? [], allIn);
  const offers = viaTerminals(ranked, vias);
  const narrowed = offers.length < ranked.length;

  const columns: ColumnsType<OceanOffer> = [
    rankColumn(),
    tariffColumn(
      "Shipping line / tariff",
      (o) => oceanVersionHref(o.supplierCustomerId, o.versionId),
      (o) => (
        <div className="text-[12px] text-slate-400">
          {o.tableLabel}
          {o.validTo ? ` · valid until ${formatDate(o.validTo)}` : ""}
        </div>
      ),
      validUntil,
    ),
    {
      key: "route",
      title: "Route",
      render: (_, o) => {
        const [from, to] = offerPorts(o, asked);
        return (
          <div>
            {from} <span className="text-slate-400">{o.polCode}</span> → {to} <span className="text-slate-400">{o.podCode}</span>
            <div className="text-[12px] text-slate-400">{o.via ? `via ${o.via}` : "direct"}</div>
            {o.note && <div className="text-[12px] text-amber-700">{o.note}</div>}
          </div>
        );
      },
    },
    {
      key: "freight",
      title: "Per container",
      render: (_, o) => (
        <div className="flex flex-col gap-0.5 text-[13px] tabular-nums">
          {o.lines.map((l) => (
            <span key={`${l.type}-${l.equipment}`} className="whitespace-nowrap">
              {l.qty} × {l.type}: {fmtMoney(l.price, o.currency)} <span className="text-slate-400">({equipmentLabel(l.equipment)})</span>
            </span>
          ))}
        </div>
      ),
    },
    {
      key: "surcharges",
      title: "Surcharges",
      render: (_, o) =>
        o.surcharges.length ? (
          <div className="flex flex-col gap-0.5 text-[12px] tabular-nums">
            {o.surcharges.map((s) => (
              <span key={`${s.code}-${s.name}`} className="whitespace-nowrap" title={s.name}>
                {s.code} {fmtMoney(s.rate, s.currency)} × {s.units} = {fmtMoney(s.total, s.currency)}
              </span>
            ))}
          </div>
        ) : (
          <span className="text-slate-400">none</span>
        ),
    },
    {
      key: "total",
      title: "All-in",
      align: "right",
      render: (_, o) => {
        const converted = allIn(o);
        const foreign = o.totals.some((t) => t.currency !== quoteCurrency);
        return (
          <div className="whitespace-nowrap tabular-nums">
            {o.totals.map((t) => (
              <div key={t.currency} className="font-semibold text-slate-900">
                {fmtMoney(t.amount, t.currency)}
              </div>
            ))}
            {foreign && <div className="text-[12px] text-slate-400">{converted === null ? "no rate" : `≈ ${fmtMoney(converted, quoteCurrency)}`}</div>}
          </div>
        );
      },
    },
    pickColumn((o) => onPick(o, asked), answering),
  ];

  const summary = offers.length
    ? `${narrowed ? `${offers.length} of ${ranked.length} options` : `${offers.length} ${offers.length === 1 ? "option" : "options"}`} from the most economic to the most expensive all-in; "Use" puts the freight and its surcharges on the buying lines.`
    : route.comparePols
      ? "No shipping line's tariff has a rate to this Port of Discharge for these containers."
      : 'No shipping line\'s tariff has a rate on this route for these containers. Try "Compare other Ports of Loading".';

  const form = (
    <>
      <div className="grid grid-cols-2 md:grid-cols-[auto_1fr_1fr_150px] gap-3 items-end">
        <TariffDirectionField direction={route.direction} exportFirst />
        <TariffDrawerField label="Port of Loading">
          <GeoSelect kind="place" seaports className="w-full" placeholder="Port of Loading" value={route.pol} onChange={(v) => set({ pol: v })} />
        </TariffDrawerField>
        <TariffDrawerField label="Port of Discharge">
          <GeoSelect kind="place" seaports className="w-full" placeholder="Port of Discharge" value={route.pod} onChange={(v) => set({ pod: v })} />
        </TariffDrawerField>
        <TariffDrawerField label="Rates valid on">
          <DatePicker
            aria-label="Rates valid on"
            allowClear={false}
            format="DD.MM.YYYY"
            value={dayjs(route.date)}
            onChange={(d) => d && set({ date: d.format("YYYY-MM-DD") })}
            className="!w-full"
          />
        </TariffDrawerField>
      </div>
      <label className="flex items-center gap-2 text-[13px] text-slate-700 cursor-pointer w-fit">
        <Switch size="small" checked={route.comparePols} onChange={(comparePols) => set({ comparePols })} />
        Compare other Ports of Loading
      </label>

      <div className="text-[13px] text-slate-700">
        {route.containers.length === 0 && "No containers"}
        {/* The quote's container lines, in their order; with several, each can be ticked or not. */}
        {route.containers.length === 1 && `${route.containers[0]!.qty} × ${route.containers[0]!.type}`}
        {route.containers.length > 1 && (
          <div className="flex flex-col gap-0.5">
            {route.containers.map((c, i) => {
              const ticked = !leftOut.includes(i);
              return (
                <Checkbox key={i} checked={ticked} onChange={(e) => setLeftOut((l) => (e.target.checked ? l.filter((x) => x !== i) : [...l, i]))} className={ticked ? "" : "!text-slate-400"}>
                  {`${c.qty} × ${c.type}`}
                </Checkbox>
              );
            })}
          </div>
        )}
        {route.dangerous && <span className="text-amber-700"> · dangerous goods: IMO surcharges apply</span>}
        <div className="text-[12px] text-slate-400">
          Containers from Cargo details. 20&apos; DC, 40&apos; DC, 40&apos; HC, 20&apos; RF and 40&apos; HRF are priced; special equipment is priced individually. Origin
          and destination local charges are not included.
        </div>
      </div>
    </>
  );

  return (
    <TariffOffersDrawer
      open={open}
      onClose={onClose}
      width={1120}
      form={form}
      problem={problem}
      error={error}
      notes={result?.notes}
      isLoading={isLoading}
      isFetching={isFetching}
      answered={!!result}
      filter={ranked.length > 0 && <TariffViaFilter label="Transshipment" placeholder="All, direct too" noneLabel="Direct" offers={ranked} chosen={vias} onChange={setVias} />}
      summary={summary}
    >
      {offers.length > 0 && <Table<OceanOffer> size="small" rowKey="rateId" columns={columns} dataSource={offers} pagination={false} scroll={{ x: 900 }} />}
    </TariffOffersDrawer>
  );
};
