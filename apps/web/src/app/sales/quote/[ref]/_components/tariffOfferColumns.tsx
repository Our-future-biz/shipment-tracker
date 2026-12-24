import type { ReactNode } from "react";
import { Button } from "antd";
import type { ColumnType } from "antd/es/table";
import { LINK_CLASS } from "@/components/linkClass";
import { Pill } from "@/components/Pill";
import { formatDate } from "@/lib/date";
import { fmtMoney } from "@/lib/money";
import { endsBeforeQuote } from "../../../_lib/tariffRecheck";
import { SupplierRatingStars } from "@/app/customers/_components/SupplierRatingStars";

// The columns the "Tariffs available" drawers (rail, collections, ocean) have in common: the rank,
// the supplier and its tariff, the total in the offer's and the quote's currency, and "Use".

/** What every tariff offer names: the supplier and the tariff version it comes from. */
interface TariffOfferSource {
  supplierCustomerId: string;
  supplierName: string;
  versionId: string;
  versionNo: number;
  tariffName: string;
  validTo: string | null;
  /** The supplier's rating, 0–5 stars, null when not rated: shown beside its name; the offers stay cheapest first. */
  supplierRating?: number | null;
}

/**
 * The place of an offer among all of them (`ranked`, also those the terminals chosen leave out), and
 * "Cheapest" on the first - when its price in the quote's currency is known: one without a rate
 * was compared with nothing.
 */
export const rankColumn = <T,>(ranked: readonly T[], inQuoteCurrency: (offer: T) => number | null): ColumnType<T> => ({
  key: "rank",
  width: 86,
  render: (_, o) => {
    const at = ranked.indexOf(o);
    return at === 0 && inQuoteCurrency(o) !== null ? <Pill tone="green">Cheapest</Pill> : <span className="text-slate-400">{at + 1}.</span>;
  },
});

const validUntil = (o: TariffOfferSource) => o.validTo && <div className="text-[12px] text-slate-400">valid until {formatDate(o.validTo)}</div>;

/**
 * The supplier, a link to the tariff version (in a new tab), and below it how long it is valid - or
 * `detail`. An offer that ends before the quote's Valid until (`quoteValidUntil`) says so: said, not
 * hidden (owner's answer Q12).
 */
export const tariffColumn = <T extends TariffOfferSource>(
  title: string,
  versionHref: (offer: T) => string,
  detail: (offer: T) => ReactNode = validUntil,
  quoteValidUntil?: string | null,
): ColumnType<T> => ({
  key: "tariff",
  title,
  render: (_, o) => (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 font-semibold text-slate-900">
        {o.supplierName}
        {o.supplierRating !== undefined && <SupplierRatingStars rating={o.supplierRating} />}
      </div>
      <a href={versionHref(o)} target="_blank" rel="noreferrer" className={`text-[12px] ${LINK_CLASS}`}>
        {o.tariffName} v{o.versionNo}
      </a>
      {detail(o)}
      {endsBeforeQuote(o.validTo, quoteValidUntil) && <div className="text-[12px] text-amber-700">Ends before the quote&apos;s Valid until {formatDate(quoteValidUntil!.slice(0, 10))}</div>}
    </div>
  ),
});

/** The offer's total, and below it the total in the quote's currency when that is another. */
export const totalColumn = <T extends { total: number; currency: string }>(quoteCurrency: string, inQuoteCurrency: (offer: T) => number | null): ColumnType<T> => ({
  key: "total",
  title: "Total",
  align: "right",
  render: (_, o) => {
    const converted = inQuoteCurrency(o);
    return (
      <div className="whitespace-nowrap tabular-nums">
        <div className="font-semibold text-slate-900">{fmtMoney(o.total, o.currency)}</div>
        {o.currency !== quoteCurrency && <div className="text-[12px] text-slate-400">{converted === null ? "no rate" : fmtMoney(converted, quoteCurrency)}</div>}
      </div>
    );
  },
});

/**
 * "Use", which puts the offer on the buying line - not while the offers are being asked again: the
 * ones shown are then still those of the route before, which the line would be described by.
 */
export const pickColumn = <T extends { supplierName: string }>(onPick: (offer: T) => void, isFetching: boolean): ColumnType<T> => ({
  key: "use",
  width: 70,
  render: (_, o, i) => (
    <Button size="small" type={i === 0 ? "primary" : "default"} disabled={isFetching || undefined} aria-label={`Use ${o.supplierName}`} onClick={() => onPick(o)}>
      Use
    </Button>
  ),
});
