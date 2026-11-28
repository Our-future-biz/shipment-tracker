"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useShipments } from "@/hooks/useShipments";
import { ShipmentsTable, type ShipmentsTableProps } from "@/app/shipments/_components/ShipmentsTable";
import { useDebounced } from "@/hooks/useDebounced";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useWarehouseMode } from "@/hooks/useWarehouseMode";
import { switchedBannerText } from "../_lib/switchedBanner";
import { WAREHOUSE_DEFAULT_COLUMNS, WAREHOUSE_LEAD_COLUMN, WAREHOUSE_RULES, WAREHOUSE_SECTIONS, type WarehouseSection } from "./warehouseRules";

// A Warehouse page (In / Out Warehouse, Stock) as a view of the shipments: the Shipments
// table itself over the same live rows. Nothing is copied, so an edit made here is an edit
// of the shipment. Shipments are not created or grouped into master jobs from here.
// The server lists the shipments at the section's step; the same rule (warehouseRules) is
// applied to the cached rows too, so a shipment just moved leaves the page at once.
// A reference opens the shipment's warehouse view (/warehouse/<id>), not the shipment itself.
export function WarehouseShipmentsView({
  section,
  selectionActions,
}: {
  section: WarehouseSection;
  /** The page's own buttons above the table, acting on the ticked shipments. */
  selectionActions?: ShipmentsTableProps["selectionActions"];
}) {
  const searchParams = useSearchParams();
  const search = useDebounced(searchParams.get("q") ?? "", 300);
  const statusBucket = searchParams.get("status") ?? "all";
  // The search looks only in the columns the table shows.
  const [searchColumns, setSearchColumns] = useState<string[]>();
  const { shipments: all, total, isLoading, isError } = useShipments({ search, searchColumns, statusBucket, warehouse: section });
  const shipments = useMemo(() => all.filter(WAREHOUSE_RULES[section]), [all, section]);
  // Once the company works in Warehouse Concept the page says so, and which of its jobs were not
  // brought in there (Test Council S4-Q3). Asked only for a switched company; nobody else sees or asks anything.
  const { switched, cutoverDay } = useWarehouseMode();
  // Cargo already released (Out Warehouse) has nothing left to bring in.
  const waiting = useMemo(() => (section === "out" ? [] : shipments), [section, shipments]);
  const ids = useMemo(() => waiting.map((s) => s.id).sort(), [waiting]);
  const inConcept = useQuery({
    queryKey: ["warehouse-switched-jobs", ids],
    queryFn: async () => (await api.warehouse.warehouseSwitchedJobs({ shipmentIds: ids })).shipmentIds,
    enabled: switched && ids.length > 0,
    staleTime: 60_000,
  });
  const banner = switched && !isLoading ? switchedBannerText(cutoverDay, waiting, ids.length === 0 ? [] : (inConcept.data ?? null)) : null;

  return (
    <div className="bg-slate-50 min-h-full px-8 py-6">
      <div className="max-w-[1400px] mx-auto">
        {banner && (
          <div role="status" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-900">
            <div className="font-semibold">{banner.head}</div>
            <div className="break-words">{banner.detail}</div>
          </div>
        )}
        <ShipmentsTable shipments={shipments} cap={{ shown: all.length, total }} isLoading={isLoading} isError={isError} onVisibleColumnsChange={setSearchColumns} view={{ key: `warehouse-${section}`, title: WAREHOUSE_SECTIONS[section], detailHref: `/warehouse/${section}/:id`, defaultColumns: WAREHOUSE_DEFAULT_COLUMNS, leadColumn: WAREHOUSE_LEAD_COLUMN[section] }} selectionActions={selectionActions} />
      </div>
    </div>
  );
}
