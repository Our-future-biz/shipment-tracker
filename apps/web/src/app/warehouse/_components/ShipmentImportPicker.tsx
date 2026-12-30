"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, Select, Tooltip } from "antd";
import { LoadFailed } from "@/components/LoadFailed";
import { Table } from "@/components/Table";
import { SearchOutlined } from "@ant-design/icons";
import { useImportMasterJobDetails, useImportMasterJobs, useImportShipmentSearch } from "@/hooks/useWarehouseImport";
import { useDebounced } from "@/hooks/useDebounced";
import { apiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/date";
import { isCancelled } from "@/lib/enums";
import type { interfaces } from "@/lib/api/client";
import { TERMS } from "../_lib/glossary";
import { Badge } from "@/components/Badge";
import { EMPTY, LABEL_TEXT } from "@/styles/ui";

// One shipment offered for import, whichever list it came from.
type ImportRow = {
  id: string;
  jobNumber: string;
  customer: string;
  shipper: string;
  /** The customer's reference ("" when the list does not carry it: a master job's houses). */
  customerRef: string;
  /** Pieces as Shipments shows them ("1,353"); "" when none. */
  pieces: string;
  masterJob: string;
  etaWarehouse: string | null;
  /** Cancelled in Shipments: marked, never ticked - the server does not bring it in. */
  cancelled: boolean;
};

export type ImportMode = "shipments" | "masters";
type ImportResult = interfaces.WarehouseImportResult;
type Results = Record<string, ImportResult>;

// Outcome of one shipment in the last import.
export function ImportOutcomeTag({ result }: { result: ImportResult }) {
  if (result.outcome === "created") return <Badge tone="g">Created {result.ref}</Badge>;
  if (result.outcome === "already") return <Badge>Already in warehouse {result.ref}</Badge>;
  return (
    <Tooltip title={result.reason}>
      <Badge tone="r">Failed</Badge>
    </Tooltip>
  );
}

const PAGE = 200;

/**
 * Picks shipments to bring into the warehouse, each becoming its own position linked to the
 * shipment. "shipments": every shipment not in the warehouse yet, searchable. "masters": the
 * shipments of the chosen master jobs, all checked at first; ones already in the warehouse
 * and cancelled ones are shown but locked.
 */
export function ShipmentImportPicker({
  mode,
  inWarehouse,
  selected,
  onChange,
  results,
}: {
  mode: ImportMode;
  /** Shipment ids that already have a warehouse position. */
  inWarehouse: Set<string>;
  selected: string[];
  onChange: (ids: string[]) => void;
  /** Outcome per shipment id of the last import, shown on its row. */
  results?: Results;
}) {
  return mode === "shipments" ? (
    <ShipmentsList inWarehouse={inWarehouse} selected={selected} onChange={onChange} results={results} />
  ) : (
    <MasterJobsList inWarehouse={inWarehouse} selected={selected} onChange={onChange} results={results} />
  );
}

type ListProps = { inWarehouse: Set<string>; selected: string[]; onChange: (ids: string[]) => void; results?: Results };

// The customer's reference and the pieces help tell one job from another (user council W19); a
// master job's houses carry no reference, so that list has no such column.
const columns = (withMaster: boolean, inWarehouse: Set<string>, results?: Results, withRef = false) => [
  {
    title: TERMS.jobNo,
    dataIndex: "jobNumber",
    width: 210,
    render: (v: string, r: ImportRow) => (
      <span className="font-medium">
        {v || <span className={EMPTY}>—</span>}
        {results?.[r.id] ? (
          <span className="ml-2">
            <ImportOutcomeTag result={results[r.id]!} />
          </span>
        ) : (
          inWarehouse.has(r.id) && <Badge className="ml-2">In warehouse</Badge>
        )}
        {r.cancelled && (
          <Badge tone="r" className="ml-2">
            Cancelled
          </Badge>
        )}
      </span>
    ),
  },
  // Parties often carry their full address; one line each keeps the list scannable.
  { title: "Customer", dataIndex: "customer", ellipsis: true },
  ...(withRef ? [{ title: "Customer Reference", dataIndex: "customerRef", width: 150, ellipsis: true, render: (v: string) => v || <span className={EMPTY}>—</span> }] : []),
  { title: "Shipper", dataIndex: "shipper", ellipsis: true },
  { title: TERMS.pieces, dataIndex: "pieces", width: 80, align: "right" as const, render: (v: string) => v || <span className={EMPTY}>—</span> },
  ...(withMaster ? [{ title: "Master Job", dataIndex: "masterJob", width: 140 }] : []),
  { title: "ETA Warehouse/HUB", dataIndex: "etaWarehouse", width: 150, render: (v: string | null) => formatDate(v) },
];

function ShipmentsList({ inWarehouse, selected, onChange, results }: ListProps) {
  const [query, setQuery] = useState("");
  const search = useDebounced(query.trim(), 300);

  const { data, isFetching, hasNextPage, fetchNextPage, isLoadingError, error, refetch } = useImportShipmentSearch(search, PAGE);

  const rows = useMemo<ImportRow[]>(
    () =>
      (data?.pages ?? [])
        .flatMap((p) => p.data)
        .filter((s) => !inWarehouse.has(s.id))
        .map((s) => ({
          id: s.id,
          jobNumber: s.jobNumber,
          customer: s.customer,
          shipper: s.shipper,
          customerRef: s.customerReference ?? "",
          pieces: s.pcs ?? "",
          masterJob: s.masterJobMczNumber ?? "",
          etaWarehouse: s.etaWarehouse,
          cancelled: isCancelled(s.status),
        })),
    [data, inWarehouse],
  );

  return (
    <>
      <Input
        allowClear
        prefix={<SearchOutlined className="text-slate-400" />}
        placeholder="Search by job no., customer, shipper…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="mb-3"
      />
      <Table<ImportRow>
        size="small"
        rowKey="id"
        dataSource={rows}
        columns={columns(true, inWarehouse, results, true)}
        loading={isFetching}
        pagination={false}
        scroll={{ y: 360 }}
        rowSelection={{ selectedRowKeys: selected, onChange: (keys) => onChange(keys as string[]), preserveSelectedRowKeys: true, getCheckboxProps: (r) => ({ disabled: r.cancelled }) }}
        locale={{ emptyText: isLoadingError ? <LoadFailed what="the shipments" error={apiErrorMessage(error)} onRetry={() => void refetch()} /> : "No shipments to import" }}
      />
      {hasNextPage && (
        <div className="flex justify-center mt-2">
          <Button size="small" onClick={() => fetchNextPage()} loading={isFetching}>
            Load more
          </Button>
        </div>
      )}
    </>
  );
}

function MasterJobsList({ inWarehouse, selected, onChange, results }: ListProps) {
  const [masterIds, setMasterIds] = useState<string[]>([]);

  const { data: masters, isFetching: mastersLoading, isLoadingError: mastersFailed, error: mastersError, refetch: readMasters } = useImportMasterJobs();
  const details = useImportMasterJobDetails(masterIds);
  const unread = details.filter((d) => d.isLoadingError);

  const rows = useMemo<ImportRow[]>(() => {
    const seen = new Set<string>();
    return details.flatMap((d) => {
      if (!d.data) return [];
      const { masterJob, shipments } = d.data;
      return shipments
        .filter((s) => !seen.has(s.id) && seen.add(s.id))
        .map((s) => ({
          id: s.id,
          jobNumber: s.jobNumber,
          customer: s.customer,
          shipper: s.shipper,
          customerRef: "",
          pieces: s.pieces,
          masterJob: masterJob.mczNumber,
          etaWarehouse: masterJob.etaWarehouse,
          cancelled: isCancelled(s.status),
        }));
    });
  }, [details]);

  // Shipments of a newly chosen master come in checked; the user unticks what stays out.
  // Each one is checked only the first time it appears, so an untick sticks.
  const offered = useRef(new Set<string>());
  useEffect(() => {
    const fresh = rows.filter((r) => !offered.current.has(r.id) && !inWarehouse.has(r.id) && !r.cancelled).map((r) => r.id);
    rows.forEach((r) => offered.current.add(r.id));
    if (fresh.length) onChange([...new Set([...selected, ...fresh])]);
  }, [rows, inWarehouse, selected, onChange]);

  // Dropping a master drops its shipments from the selection too.
  useEffect(() => {
    const shown = new Set(rows.map((r) => r.id));
    if (selected.some((id) => !shown.has(id)) && details.every((d) => !d.isFetching)) {
      onChange(selected.filter((id) => shown.has(id)));
    }
  }, [rows, details, selected, onChange]);

  const loading = details.some((d) => d.isFetching);

  return (
    <>
      <label className={`block ${LABEL_TEXT} mb-1`}>Master Jobs</label>
      <Select
        mode="multiple"
        allowClear
        className="w-full mb-3"
        placeholder="Choose one or more master jobs…"
        optionFilterProp="label"
        loading={mastersLoading}
        value={masterIds}
        onChange={(ids: string[]) => {
          // A master taken off and chosen again offers its shipments checked again.
          const kept = new Set(ids);
          details.forEach((d, i) => {
            if (!kept.has(masterIds[i]!)) d.data?.shipments.forEach((s) => offered.current.delete(s.id));
          });
          setMasterIds(ids);
        }}
        notFoundContent={mastersFailed ? <LoadFailed what="the master jobs" error={apiErrorMessage(mastersError)} onRetry={() => void readMasters()} /> : undefined}
        options={(masters?.data ?? []).map((m) => ({
          value: m.id,
          label: [m.mczNumber, m.shipper || m.consignee].filter(Boolean).join(" — ") + ` (${m.shipmentCount})`,
        }))}
      />
      {/* Said over the table: the other master jobs' shipments are listed all the same. */}
      {unread.length > 0 && (
        <p className="m-0 mb-3">
          <LoadFailed what={unread.length === 1 ? "one master job's shipments" : `the shipments of ${unread.length} master jobs`} error={apiErrorMessage(unread[0]!.error)} onRetry={() => unread.forEach((d) => void d.refetch())} />
        </p>
      )}
      <Table<ImportRow>
        size="small"
        rowKey="id"
        dataSource={rows}
        columns={columns(masterIds.length > 1, inWarehouse, results)}
        loading={loading}
        pagination={false}
        scroll={{ y: 360 }}
        rowSelection={{
          selectedRowKeys: selected,
          onChange: (keys) => onChange(keys as string[]),
          getCheckboxProps: (r) => ({ disabled: inWarehouse.has(r.id) || r.cancelled }),
        }}
        locale={{ emptyText: unread.length ? " " : masterIds.length ? "These master jobs have no shipments" : "Choose master jobs to see their shipments" }}
      />
    </>
  );
}
