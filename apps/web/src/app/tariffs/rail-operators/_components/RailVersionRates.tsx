"use client";

import { useCallback, useMemo, useState } from "react";
import { Input, Select, type TableColumnsType } from "antd";
import { Table } from "@/components/Table";
import { SearchOutlined } from "@ant-design/icons";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { LoadFailed } from "@/components/LoadFailed";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useDebounced } from "@/hooks/useDebounced";
import { useTariffReread } from "@/hooks/useTariffReread";
import { railTariffKeys, useRailRates, type RailRate, type RailTariffVersionDetail } from "@/hooks/useRailTariffs";
import { apiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/date";
import { formatNumber, formatQty } from "@/lib/number";
import { bandText } from "../../_lib/railTariffs";
import { emptyRowsText } from "../../_lib/ratesPage";
import { useRatesPaging } from "../../_components/useRatesPaging";

const PAGE_SIZE = 50;
const SEARCH_DELAY_MS = 300;
// The server takes 200 bytes, and a letter with an accent is two.
const SEARCH_MAX_LENGTH = 100;

const textOr = (value: string) => value || EMPTY_CELL;

interface RailVersionRatesProps {
  version: Pick<RailTariffVersionDetail, "id" | "currency" | "layout" | "bandCodes" | "rowCount">;
}

// A version's rows as the code read them: one per inland place, a price per band. Paged on the
// server; searched by place, postcode, region or note, and filtered by the terminal they run via.
export const RailVersionRates = ({ version }: RailVersionRatesProps) => {
  const [search, setSearch] = useState("");
  const [via, setVia] = useState("");
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebounced(search.trim(), SEARCH_DELAY_MS);
  const filter = useMemo(() => ({ search: debouncedSearch, via, offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE }), [debouncedSearch, via, page]);
  const { page: result, isLoading, isFetching, error } = useRailRates(version.id, filter);
  const rates = result?.rates ?? [];
  const filtered = !!debouncedSearch || !!via;
  // Whether rows have dates of their own is the file's matter, not of the page shown.
  const hasDates = !!(version.layout.columns.validFrom || version.layout.columns.validTo);

  // A terminal the file read again no longer names would filter every row out.
  if (via && result && !isFetching && !result.vias.includes(via)) setVia("");

  const reread = useTariffReread();
  const handleReread = useCallback(() => reread([...railTariffKeys.all, "rates", version.id], railTariffKeys.version(version.id)), [reread, version.id]);
  const pagination = useRatesPaging({
    version,
    result,
    isFetching,
    filtered,
    fits: ({ rates: read }) => read.every((r) => Object.keys(r.prices).every((code) => version.bandCodes.includes(code))),
    onReread: handleReread,
    page,
    onPage: setPage,
    pageSize: PAGE_SIZE,
  });

  const columns = useMemo<TableColumnsType<RailRate>>(() => {
    const bands: TableColumnsType<RailRate> = version.layout.bands.map((band, i) => {
      const code = version.bandCodes[i] ?? "";
      const reads = bandText(band);
      return {
        key: `band-${band.column}`,
        title: (
          <div className="leading-tight text-right">
            <div>{band.label}</div>
            {reads !== band.label.trim() && <div className="text-[10px] font-normal normal-case text-slate-400 whitespace-nowrap">{reads}</div>}
          </div>
        ),
        align: "right",
        render: (_, r) => (r.prices[code] != null ? <span className="tabular-nums">{formatQty(r.prices[code]!)}</span> : EMPTY_CELL),
      };
    });
    return [
      { key: "row", title: "Row", width: 64, render: (_, r) => <span className="text-slate-400 tabular-nums">{r.rowNo}</span> },
      { key: "country", title: "Country", render: (_, r) => r.country },
      {
        key: "postcode",
        title: "Postcode",
        render: (_, r) => {
          const range = r.postcodeFrom && r.postcodeTo ? (r.postcodeFrom === r.postcodeTo ? r.postcodeFrom : `${r.postcodeFrom}–${r.postcodeTo}`) : null;
          return (
            <span className="whitespace-nowrap tabular-nums">
              {textOr(r.postcode)}
              {range && range !== r.postcode && <span className="ml-1.5 text-xs text-slate-400">{range}</span>}
            </span>
          );
        },
      },
      {
        key: "place",
        title: "Place",
        // Stays in view when the table is moved sideways: the prices are of this place.
        fixed: "left",
        render: (_, r) => <span className="block max-w-[140px] sm:max-w-[260px] [overflow-wrap:anywhere] font-medium text-slate-900">{r.place}</span>,
      },
      { key: "region", title: "Region", render: (_, r) => textOr(r.region) },
      { key: "via", title: "Via", render: (_, r) => textOr(r.via) },
      { key: "depot", title: "Empty depot", render: (_, r) => textOr(r.emptyDepot) },
      ...bands,
      { key: "note", title: "Note", render: (_, r) => (r.note ? <span className="block max-w-[360px] [overflow-wrap:anywhere] text-xs text-slate-500">{r.note}</span> : EMPTY_CELL) },
      ...(hasDates
        ? ([
            { key: "from", title: "Valid from", render: (_, r) => (r.validFrom ? formatDate(r.validFrom) : EMPTY_CELL) },
            { key: "to", title: "Valid to", render: (_, r) => (r.validTo ? formatDate(r.validTo) : EMPTY_CELL) },
          ] satisfies TableColumnsType<RailRate>)
        : []),
    ];
  }, [version.layout.bands, version.bandCodes, hasDates]);

  return (
    <SectionCard
      title={`Prices (${version.currency})`}
      extra={<CountChip count={result && filtered ? `${formatNumber(result.total)} of ${formatNumber(version.rowCount)}` : formatNumber(version.rowCount)} />}
      bodyClassName="p-0"
    >
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-slate-100">
        <Input
          allowClear
          prefix={<SearchOutlined className="text-slate-400" />}
          placeholder="Search place, postcode, region, note…"
          aria-label="Search prices"
          value={search}
          maxLength={SEARCH_MAX_LENGTH}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          className="!w-80 max-w-full"
        />
        <Select
          allowClear
          placeholder="Every terminal"
          aria-label="Via terminal"
          value={via || undefined}
          options={(result?.vias ?? []).map((v) => ({ value: v, label: `via ${v}` }))}
          onChange={(v: string | undefined) => {
            setVia(v ?? "");
            setPage(1);
          }}
          className="w-44"
        />
        {error && <LoadFailed what="the prices" error={apiErrorMessage(error)} onRetry={handleReread} />}
      </div>
      <Table<RailRate>
        size="small"
        rowKey="id"
        columns={columns}
        dataSource={rates}
        loading={isLoading || isFetching}
        scroll={{ x: "max-content" }}
        locale={{ emptyText: emptyRowsText({ read: !!result, failed: !!error, filtered }, "prices") }}
        pagination={pagination}
      />
    </SectionCard>
  );
};
