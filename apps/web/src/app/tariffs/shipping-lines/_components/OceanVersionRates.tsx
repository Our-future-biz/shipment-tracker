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
import { oceanTariffKeys, useOceanRates, type OceanRateView, type OceanTariffVersionDetail } from "@/hooks/useOceanTariffs";
import { apiErrorMessage } from "@/lib/api";
import { formatNumber, formatQty } from "@/lib/number";
import { equipmentLabel, equipmentOf } from "../../_lib/oceanTariffs";
import { emptyRowsText } from "../../_lib/ratesPage";
import { useRatesPaging } from "../../_components/useRatesPaging";

const PAGE_SIZE = 100;
const SEARCH_DELAY_MS = 300;
// The server takes 200 bytes, and a letter with an accent is two.
const SEARCH_MAX_LENGTH = 100;

// A port of a rate: its code, or why it has none - a manager left the name out, or it is still to pick.
const Port = ({ name, code, leftOut }: { name: string; code: string | null; leftOut: boolean }) => (
  <span className="whitespace-nowrap">
    <span className="font-medium text-slate-900">{name}</span>
    {code ? <span className="ml-1.5 text-xs text-slate-400 tabular-nums">{code}</span> : leftOut ? <span className="ml-1.5 text-xs text-slate-400">left out</span> : <span className="ml-1.5 text-xs text-amber-600">not matched</span>}
  </span>
);

interface OceanVersionRatesProps {
  version: Pick<OceanTariffVersionDetail, "id" | "layout" | "ports" | "rowCount">;
}

// A version's rates as the code read them: one per port of loading → port of discharge, a price per
// container. Paged on the server; searched by port, transshipment port or port code, and filtered
// by the rate table they come from.
export const OceanVersionRates = ({ version }: OceanVersionRatesProps) => {
  const [search, setSearch] = useState("");
  const [table, setTable] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebounced(search.trim(), SEARCH_DELAY_MS);
  const filter = useMemo(() => ({ search: debouncedSearch, table, offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE }), [debouncedSearch, table, page]);
  const { page: result, isLoading, isFetching, error } = useOceanRates(version.id, filter);
  const rates = result?.rates ?? [];
  const tables = version.layout.tables;
  const filtered = !!debouncedSearch || table !== null;

  // The table chosen may be gone after the file was read again, and with one table left there is no list to undo the choice in.
  if (table !== null && (tables.length < 2 || !tables[table])) setTable(null);

  const reread = useTariffReread();
  const handleReread = useCallback(() => reread([...oceanTariffKeys.all, "rates", version.id], oceanTariffKeys.version(version.id)), [reread, version.id]);
  const equipment = useMemo(() => equipmentOf(tables), [tables]);
  const pagination = useRatesPaging({
    version,
    result,
    isFetching,
    filtered,
    fits: ({ rates: read }) => read.every((r) => r.table < tables.length && Object.keys(r.prices).every((e) => equipment.some((x) => x === e))),
    onReread: handleReread,
    page,
    onPage: setPage,
    pageSize: PAGE_SIZE,
  });

  const columns = useMemo<TableColumnsType<OceanRateView>>(() => {
    const prices: TableColumnsType<OceanRateView> = equipment.map((e) => ({
      key: `price-${e}`,
      title: equipmentLabel(e),
      align: "right",
      render: (_, r) =>
        r.prices[e] != null ? (
          <span className="tabular-nums whitespace-nowrap">
            {formatQty(r.prices[e]!)}
            {/* A price in another currency than its row's says so itself. */}
            {r.currencies?.[e] && r.currencies[e] !== r.currency && <span className="ml-1 font-medium text-slate-900">{r.currencies[e]}</span>}
          </span>
        ) : (
          EMPTY_CELL
        ),
    }));
    const leftOut = new Set(version.ports.filter((p) => p.status === "skipped").map((p) => `${p.side}:${p.name}`));
    return [
      { key: "row", title: "Row", width: 64, render: (_, r) => <span className="text-slate-400 tabular-nums">{r.rowNo}</span> },
      ...(tables.length > 1
        ? ([{ key: "table", title: "Table", render: (_, r) => <span className="text-xs text-slate-500">{tables[r.table]?.label ?? "—"}</span> }] satisfies TableColumnsType<OceanRateView>)
        : []),
      { key: "pol", title: "Port of Loading", render: (_, r) => <Port name={r.polName} code={r.polCode} leftOut={leftOut.has(`pol:${r.polName}`)} /> },
      { key: "pod", title: "Port of Discharge", render: (_, r) => <Port name={r.podName} code={r.podCode} leftOut={leftOut.has(`pod:${r.podName}`)} /> },
      { key: "via", title: "Via", render: (_, r) => r.via || EMPTY_CELL },
      ...prices,
      { key: "currency", title: "Currency", render: (_, r) => r.currency },
      { key: "note", title: "Note", render: (_, r) => (r.note ? <span className="block max-w-[360px] [overflow-wrap:anywhere] text-xs text-slate-500">{r.note}</span> : EMPTY_CELL) },
    ];
  }, [tables, equipment, version.ports]);

  return (
    <SectionCard
      title="Rates"
      extra={<CountChip count={result && filtered ? `${formatNumber(result.total)} of ${formatNumber(version.rowCount)}` : formatNumber(version.rowCount)} />}
      bodyClassName="p-0"
    >
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-slate-100">
        <Input
          allowClear
          prefix={<SearchOutlined className="text-slate-400" />}
          placeholder="Search port, via, port code…"
          aria-label="Search rates"
          value={search}
          maxLength={SEARCH_MAX_LENGTH}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          className="!w-72"
        />
        {tables.length > 1 && (
          <Select
            allowClear
            placeholder="Every table"
            aria-label="Rate table"
            value={table ?? undefined}
            options={tables.map((t, i) => ({ value: i, label: t.label }))}
            popupMatchSelectWidth={false}
            onChange={(v: number | undefined) => {
              setTable(v ?? null);
              setPage(1);
            }}
            className="w-56"
          />
        )}
        {error && <LoadFailed what="the rates" error={apiErrorMessage(error)} onRetry={handleReread} />}
      </div>
      <Table<OceanRateView>
        size="small"
        rowKey="id"
        columns={columns}
        dataSource={rates}
        loading={isLoading || isFetching}
        scroll={{ x: "max-content" }}
        locale={{ emptyText: emptyRowsText({ read: !!result, failed: !!error, filtered }, "rates") }}
        pagination={pagination}
      />
    </SectionCard>
  );
};
