"use client";

import { useMemo, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";
import Link from "next/link";
import { Button, Input, Select, Tooltip } from "antd";
import { Table } from "@/components/Table";
import { DeleteOutlined, SearchOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import { ConfirmModal } from "@/components/ConfirmModal";
import { DeletePositionNote } from "@/components/warehouse/DeletePositionNote";
import { LoadFailed } from "@/components/LoadFailed";
import { SectionCard } from "@/components/SectionCard";
import { cappedShipmentsNote, useCustomerShipments } from "@/hooks/useCustomerShipments";
import type { ShipmentItem } from "@/hooks/useCustomerShipments";
import { useCustomer } from "@/hooks/useCustomers";
import { useCustomerShipmentFinancials } from "@/hooks/useCustomerShipmentFinancials";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { useCanDeleteShipments } from "@/lib/auth/AuthContext";
import type { ShipmentFinancials } from "@/hooks/useCustomerShipmentFinancials";
import { apiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/date";
import { isActiveStatus, isCompletedStatus } from "@/lib/enums";
import { StatusBadge } from "@/components/StatusBadge";
import { statusLabel } from "@/lib/shipmentStatus";
import { useToast } from "@/lib/toast";
import { fmtMoney, marginPct } from "../../_lib/customerMoney";
import { CustomerCountChip } from "../_components/CustomerCountChip";
import { CustomerKpiTile, KPI_GRID_CLASS } from "../_components/CustomerKpiTile";
import { placeholderTile } from "../_components/CustomerSnapshotTiles";
import { EMPTY_CELL, pageInRange, TABLE_PAGINATION } from "../../_lib/customerTable";
import { LINK } from "@/styles/ui";

interface ShipmentsTabProps {
  customerId: string;
}

// Status, mode and direction are free text on a shipment ("Billed [IMP]", "Sea Freight"), so the
// filters offer the values the rows actually carry: a fixed list would offer ones no row matches.
function distinctOptions(values: string[]): { value: string; label: string }[] {
  return Array.from(new Set(values.filter(Boolean)))
    .sort((a, b) => a.localeCompare(b))
    .map((value) => ({ value, label: value }));
}

function profitClassName(profit: number): string | undefined {
  if (profit > 0) return "text-emerald-600";
  if (profit < 0) return "text-red-600";
  return undefined;
}

// The one list of a customer's shipments. The tiles here only count the rows that are loaded, and say so when there are more.
export function ShipmentsTab({ customerId }: ShipmentsTabProps) {
  const { shipments, total, isLoading, isError, loadError, reload, deleteShipment, isDeleting } = useCustomerShipments(customerId);
  const { customer } = useCustomer(customerId);
  const toast = useToast();
  const narrow = useNarrowWindow();
  const canDelete = useCanDeleteShipments();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<string>();
  const [mode, setMode] = useState<string>();
  const [direction, setDirection] = useState<string>();
  const [page, setPage] = useState(1);
  // In place of a count while the list is on its way or could not be read: never a 0.
  const notCounted = placeholderTile(isLoading, isError)?.value;
  const [deleteTarget, setDeleteTarget] = useState<ShipmentItem | null>(null);

  const cappedNote = cappedShipmentsNote(shipments.length, total);

  const currency = customer?.currency || undefined;
  const completedCount = useMemo(() => shipments.filter((s) => isCompletedStatus(s.status)).length, [shipments]);
  // Neither billed nor cancelled, as the Overview tile counts them.
  const activeCount = useMemo(() => shipments.filter((s) => isActiveStatus(s.status)).length, [shipments]);

  const statusOptions = useMemo(() => distinctOptions(shipments.map((s) => statusLabel(s.status))), [shipments]);
  const modeOptions = useMemo(() => distinctOptions(shipments.map((s) => s.freightMode)), [shipments]);
  const directionOptions = useMemo(() => distinctOptions(shipments.map((s) => s.tradeDirection)), [shipments]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return shipments.filter((s) => {
      if (query && !`${s.jobNumber} ${s.pol} ${s.pod}`.toLowerCase().includes(query)) return false;
      if (status && statusLabel(s.status) !== status) return false;
      if (mode && s.freightMode !== mode) return false;
      if (direction && s.tradeDirection !== direction) return false;
      return true;
    });
  }, [shipments, search, status, mode, direction]);

  // Revenue, cost and profit come from each job's Costs (Invoicing), worked out on the server as its Costs
  // Breakdown tab does — one request for the rows on the page, not one per job.
  // A page past the end (its last row deleted) is shown as the last one, so its rows' figures are asked for (CDB#11).
  const shownPage = pageInRange(page, filtered.length);
  const pageRows = filtered.slice((shownPage - 1) * TABLE_PAGINATION.pageSize, shownPage * TABLE_PAGINATION.pageSize);
  const pageIds = useMemo(() => pageRows.map((s) => s.id), [pageRows]);
  const costs = useCustomerShipmentFinancials(customerId, pageIds, currency ?? "CZK");
  // Still loading shows "…" (also while another page's figures stand in for this one's, CDB#10);
  // a failed request "!" with a tooltip; a missing rate a dash.
  const money = (id: string, pick: (f: ShipmentFinancials) => number | null) => {
    const item = costs.byShipment.get(id);
    const value = item ? pick(item) : null;
    if (value !== null) return fmtMoney(value, currency);
    if (costs.isLoading) return "…";
    if (costs.isError) {
      return (
        <Tooltip title="Could not load the figures">
          <span className="text-red-500">!</span>
        </Tooltip>
      );
    }
    return item?.missingCurrencies.length ? <Tooltip title={`No ČNB rate for ${item.missingCurrencies.join(", ")}`}>{EMPTY_CELL}</Tooltip> : EMPTY_CELL;
  };

  // antd keeps the current page when the rows change, so a narrowed list would open on a later
  // page with its first matches hidden. Every filter change therefore returns to page 1.
  const handleSearchChange = (e: ChangeEvent<HTMLInputElement>) => {
    setSearch(e.target.value);
    setPage(1);
  };

  const handleStatusChange = (value?: string) => {
    setStatus(value);
    setPage(1);
  };

  const handleModeChange = (value?: string) => {
    setMode(value);
    setPage(1);
  };

  const handleDirectionChange = (value?: string) => {
    setDirection(value);
    setPage(1);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteShipment(deleteTarget.id);
      toast.success("Shipment deleted");
      setDeleteTarget(null);
    } catch (e) {
      toast.error(`Failed to delete shipment: ${apiErrorMessage(e)}`);
    }
  };

  let emptyText: ReactNode = "No shipments for this customer yet";
  if (shipments.length > 0) emptyText = "No shipments match the filters";
  if (isError) emptyText = <LoadFailed what="the shipments" error={loadError} onRetry={reload} />;

  // Statuses are long, so on a narrow screen the table scrolls sideways; the money columns
  // are pinned to the right so they stay in view while it does. On a phone they are wider together than
  // the table and would cover every other column, so there they scroll with the rest.
  const moneyFixed = narrow ? undefined : "right";
  const columns: ColumnsType<ShipmentItem> = [
    {
      title: "Job #",
      dataIndex: "jobNumber",
      // Fits the longest reference, CZPROJECT00000023, as the Shipments grid does.
      width: 170,
      // The shipment page is addressed by the shipment ID, not by the job number.
      render: (v: string, r) => (
        <Link href={`/shipments/${r.id}`} className={`tabular-nums font-semibold ${LINK}`}>
          {v}
        </Link>
      ),
    },
    { title: "Mode", dataIndex: "freightMode", width: 110, render: (v: string) => v || EMPTY_CELL },
    { title: "Direction", dataIndex: "tradeDirection", width: 90, render: (v: string) => v || EMPTY_CELL },
    {
      title: "Route",
      key: "route",
      width: 180,
      render: (_: unknown, r) => {
        if (!r.pol && !r.pod) return EMPTY_CELL;
        return (
          <span className="text-slate-700">
            {r.pol || "—"} <span className="text-slate-300">→</span> {r.pod || "—"}
          </span>
        );
      },
    },
    {
      title: "Status",
      dataIndex: "status",
      width: 140,
      render: (v: string) =>
        v ? (
          <StatusBadge status={v} />
        ) : (
          EMPTY_CELL
        ),
    },
    { title: "ETD", dataIndex: "estimatedDeparture", width: 100, render: (v: string | null) => formatDate(v) || EMPTY_CELL },
    { title: "ETA", dataIndex: "estimatedArrival", width: 100, render: (v: string | null) => formatDate(v) || EMPTY_CELL },
    {
      title: "Revenue",
      key: "revenue",
      width: 110,
      fixed: moneyFixed,
      align: "right",
      className: "tabular-nums",
      render: (_: unknown, r) => money(r.id, (t) => t.revenue),
    },
    {
      title: "Cost",
      key: "cost",
      width: 110,
      fixed: moneyFixed,
      align: "right",
      className: "tabular-nums",
      render: (_: unknown, r) => money(r.id, (t) => t.cost),
    },
    {
      title: "Profit",
      key: "profit",
      width: 110,
      fixed: moneyFixed,
      align: "right",
      className: "tabular-nums",
      render: (_: unknown, r) => {
        const profit = costs.byShipment.get(r.id)?.profit ?? null;
        if (profit === null) return money(r.id, (f) => f.profit);
        return <span className={profitClassName(profit)}>{fmtMoney(profit, currency)}</span>;
      },
    },
    {
      title: "Margin %",
      key: "margin",
      width: 90,
      fixed: moneyFixed,
      align: "right",
      className: "tabular-nums",
      render: (_: unknown, r) => {
        const item = costs.byShipment.get(r.id);
        // Without revenue there is nothing to take a percentage of.
        if (!item || item.revenue === null || item.profit === null || !item.revenue) return item || !costs.isLoading ? EMPTY_CELL : "…";
        return `${marginPct(item.revenue, item.profit)}%`;
      },
    },
  ];
  // Deleting is for managers and up (the server enforces the same).
  if (canDelete) {
    columns.push({
      title: "",
      key: "actions",
      width: 48,
      fixed: "right",
      render: (_: unknown, r) => (
        <div className="flex justify-end gap-1">
          <Button
            type="text"
            size="small"
            danger
            icon={<DeleteOutlined />}
            aria-label={`Delete shipment ${r.jobNumber}`}
            onClick={() => setDeleteTarget(r)}
          />
        </div>
      ),
    });
  }

  return (
    <div className="space-y-5">
      <div className={KPI_GRID_CLASS}>
        <CustomerKpiTile label="Active" value={notCounted ?? activeCount} hint={cappedNote} />
        <CustomerKpiTile label="Completed" value={notCounted ?? completedCount} hint={cappedNote} />
      </div>

      <SectionCard title="Shipments" bodyClassName="p-2" extra={notCounted === undefined && <CustomerCountChip count={Math.max(total, shipments.length).toLocaleString("en-US")} />}>
        <div className="flex flex-wrap items-center gap-3 px-2 pb-3">
          <Input
            allowClear
            prefix={<SearchOutlined className="text-slate-400" />}
            placeholder="Search job #, Port of Loading, Port of Discharge"
            aria-label="Search shipments"
            value={search}
            onChange={handleSearchChange}
            // antd sets the input to width: 100% outside Tailwind's cascade layers, so the width needs the important flag.
            // Wide enough for the whole placeholder; the filters wrap below it on a narrow screen.
            className="!w-96 !max-w-full"
          />
          {/* Statuses are long, so the dropdown may be wider than the field. */}
          <Select
            allowClear
            placeholder="All statuses"
            aria-label="Filter by status"
            value={status}
            onChange={handleStatusChange}
            options={statusOptions}
            popupMatchSelectWidth={false}
            className="w-44"
          />
          <Select
            allowClear
            placeholder="All modes"
            aria-label="Filter by mode"
            value={mode}
            onChange={handleModeChange}
            options={modeOptions}
            className="w-44"
          />
          <Select
            allowClear
            placeholder="All directions"
            aria-label="Filter by direction"
            value={direction}
            onChange={handleDirectionChange}
            options={directionOptions}
            className="w-44"
          />
          <span className="ml-auto text-xs text-slate-500 tabular-nums">
            {notCounted ?? `${filtered.length} of ${cappedNote ? `the newest ${shipments.length.toLocaleString("en-US")}` : shipments.length}`}
          </span>
        </div>

        <Table<ShipmentItem>
          size="small"
          rowKey="id"
          loading={isLoading}
          dataSource={filtered}
          columns={columns}
          scroll={{ x: "max-content" }}
          pagination={{ ...TABLE_PAGINATION, current: shownPage, onChange: setPage }}
          locale={{ emptyText }}
        />

        {cappedNote && (
          <div className="px-2 pt-2 text-xs text-slate-500">
            Showing the newest {shipments.length.toLocaleString("en-US")} of {total.toLocaleString("en-US")} shipments. The filters and the tiles cover only these.
          </div>
        )}
      </SectionCard>

      <ConfirmModal
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Delete shipment"
        description={`Delete shipment ${deleteTarget?.jobNumber ?? ""}? This deletes the shipment for the whole company, not only on this customer's page. It will be archived with all its details (not erased), its reference can never be reused, and the action is recorded against your account.`}
        confirmLabel="Delete"
        danger
        loading={isDeleting}
      >
        {deleteTarget && <DeletePositionNote shipmentId={deleteTarget.id} />}
      </ConfirmModal>
    </div>
  );
}
