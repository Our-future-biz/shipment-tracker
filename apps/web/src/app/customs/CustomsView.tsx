"use client";

import { useMemo, useState } from "react";
import { Spin } from "antd";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useShipments } from "@/hooks/useShipments";
import { useShipment } from "@/hooks/useShipment";
import { useDebounced } from "@/hooks/useDebounced";
import { confirmLeave } from "@/lib/confirmLeave";
import { replaceSearchParams } from "@/lib/urlParams";
import { BackLink } from "@/components/BackLink";
import { CancelledNotice } from "@/components/CancelledNotice";
import { CountToggleButton } from "@/components/CountToggleButton";
import { LoadFailed } from "@/components/LoadFailed";
import { RecordTabs } from "@/components/RecordTabs";
import { CARD } from "@/styles/ui";
import { ShipmentsTable } from "@/app/shipments/_components/ShipmentsTable";
import { CustomsInvoicesNotSearched } from "@/components/CustomsInvoicesNotSearched";
import { CustomsFacts, CustomsShipmentInfo } from "./CustomsOverview";
import { CustomsTab } from "@/app/shipments/[jobNumber]/tabs/CustomsTab";
import { CustomsInvoicing } from "./CustomsInvoicing";

// The columns Customs starts from (CUSTOMS_GRID in the approved mockup); from there the
// user shows, hides and reorders them like in Shipments.
const CUSTOMS_DEFAULT_COLUMNS = [
  "jobNumber",
  "customsStatus",
  "customsPriority",
  "customsDeadline",
  "customsProcedure",
  "mrn",
  "csRecvInvoice",
  "csRecvPacking",
  "typeOfPackages",
  "pcs",
  "cargoDescription",
  "hsCode",
  "totalWeightTons",
  "totalVolumeCbm",
  "containerNumber",
  "sealNumber",
  "containerTypeSummary",
  "commercialInvoice",
  "commercialInvoiceValue",
];

// Invoice Value is what the cargo lines add up to, so it is not typed in here.
const CUSTOMS_READONLY_COLUMNS = ["commercialInvoiceValue"];

// Customs filters its list by priority where Shipments has the shipment status.
const CUSTOMS_QUICK_FILTER = { column: "customsPriority", allLabel: "All Priorities" };

// "Urgents in next 24hrs" moves with the clock, so what depends on it is refreshed this often.
const URGENT_REFRESH_MS = 60_000;

// Tabs of a shipment opened in Customs.
const CUSTOMS_DETAIL_TABS = [
  { key: "details", label: "Shipment Details" },
  { key: "documents", label: "Documents" },
  { key: "invoicing", label: "Invoicing" },
] as const;

// Customs as a view of the shipments: the Shipments table itself over the same live rows,
// with its own columns, filters and their templates. A reference opens the shipment inside
// Customs (?open=<id>) — the same interface as the Customs tab in the shipment detail.
export function CustomsView() {
  const searchParams = useSearchParams();
  const search = useDebounced(searchParams.get("q") ?? "", 300);
  const openId = searchParams.get("open");
  // Clicking the count narrows the list to those shipments (?urgent=1); clicking again clears it.
  // The filter runs on the server over every shipment: an Urgent one with a Prague deadline
  // within the next 24 hours or passed, not yet released by customs.
  const urgentOnly = searchParams.get("urgent") === "1";
  // The search looks only in the columns the table shows.
  const [searchColumns, setSearchColumns] = useState<string[]>();
  const { shipments, total, isLoading, isSearching, isError, customsInvoicesNotRead, refetch, updateField } = useShipments({
    search,
    searchColumns,
    customs: urgentOnly ? "urgent" : undefined,
    refetchInterval: urgentOnly ? URGENT_REFRESH_MS : undefined,
    // Read again on coming back to the window, as the documents are: both then say the same (a colleague's upload).
    // With a shipment open the list is not on screen: only the shipment is read again, the list on going back to it.
    fresh: true,
    enabled: !openId,
  });

  // The opened shipment is read on its own, the list's copy shown until then.
  const listed = openId ? shipments.find((x) => x.id === openId) : undefined;
  const fetched = useShipment(openId ?? undefined);
  const openShipment = fetched.notFound ? null : (fetched.shipment ?? listed ?? null);
  // The tab is kept in the address (?tab=), so a reload or a link sent to a colleague opens it. A shipment
  // opened from the list or by a notice carries none, and opens on the first one.
  const tabParam = searchParams.get("tab");
  const detailTab = CUSTOMS_DETAIL_TABS.find((t) => t.key === tabParam)?.key ?? "details";
  const setDetailTab = (tab: string) => {
    // What the Invoicing tab could not save would go with it: asked first.
    if (tab !== detailTab && !confirmLeave()) return;
    replaceSearchParams("/customs", { tab: tab === "details" ? null : tab });
  };

  // The count of those shipments, over all of them whatever the list is searched by. Kept under
  // ["shipments"] so every shipment write refreshes it, re-counted as the clock moves, and read again whenever
  // the list is, so the button and the list say the same.
  const urgentCount = useQuery({
    queryKey: ["shipments", "customs-urgent-count"],
    queryFn: () => api.shipments.shipmentList({ customs: "urgent", limit: 1 }),
    refetchInterval: URGENT_REFRESH_MS,
    staleTime: 0,
    refetchOnWindowFocus: true,
    enabled: !openId,
  });
  // Undefined until counted, and when the count could not be read: never shown as a zero.
  const urgentSoon = urgentCount.data?.pagination.total;

  const toggleUrgentOnly = () => replaceSearchParams("/customs", { urgent: urgentOnly ? null : "1" });

  // Back to the list as it was left: its search and filters stay, only the opened shipment and its tab go.
  const listParams = new URLSearchParams(searchParams.toString());
  listParams.delete("open");
  listParams.delete("tab");
  const listQs = listParams.toString();
  const listHref = listQs ? `/customs?${listQs}` : "/customs";

  // Invoice Value shows the per-currency total of the cargo lines whenever they
  // carry values (the same rule as the Customs tab); the shipment's own field is the fallback.
  const rows = useMemo(
    () => shipments.map((s) => (s.civByCurrency ? { ...s, commercialInvoiceValue: s.civByCurrency } : s)),
    [shipments],
  );

  return (
    <div className="bg-slate-50 min-h-full px-4 md:px-8 py-6">
      <div className="max-w-[1400px] mx-auto">
        {openId ? (
          <div className="flex flex-col gap-5">
            <div>
              {/* The way back, then the shipment at a glance - its job number first - above the tabs, on every tab. */}
              <div className="mb-4">
                <BackLink href={listHref}>Customs</BackLink>
                {openShipment && (
                  <div className={`${CARD} mt-3 px-5 pt-3 pb-2.5`}>
                    <CustomsFacts shipment={openShipment} />
                  </div>
                )}
              </div>
              {openShipment && <CancelledNotice shipment={openShipment} />}
              {openShipment && (
                <RecordTabs
                  label="Shipment sections"
                  tabs={CUSTOMS_DETAIL_TABS}
                  active={detailTab}
                  onChange={setDetailTab}
                  className="mb-4 border-b border-slate-200"
                />
              )}
              {openShipment && detailTab === "invoicing" ? (
                <CustomsInvoicing key={openShipment.id} shipment={openShipment} />
              ) : openShipment ? (
                <div className="flex flex-col gap-3">
                  <CustomsTab
                    canReview
                    section={detailTab === "documents" ? "documents" : "details"}
                    shipment={openShipment}
                    onCommit={(fieldKey, value, links, saw) => updateField(openShipment.id, fieldKey, value, openShipment, links, saw)}
                  />
                  {detailTab === "details" && <CustomsShipmentInfo shipment={openShipment} />}
                </div>
              ) : isLoading || fetched.isLoading ? (
                <div className="flex items-center justify-center py-20">
                  <Spin />
                </div>
              ) : (
                <div className="px-3 py-7 text-center text-[13px] text-slate-500">
                  {/* "Not found" is said only when the server said so (as on the shipment's own page). */}
                  {fetched.notFound ? "Shipment not found." : <LoadFailed what="the shipment" error={fetched.error} onRetry={() => void fetched.reload()} />}
                </div>
              )}
            </div>
          </div>
        ) : (
          <ShipmentsTable
            shipments={rows}
            cap={{ shown: shipments.length, total }}
            isLoading={isLoading || (isSearching && shipments.length === 0)}
            isError={isError}
            onVisibleColumnsChange={setSearchColumns}
            notice={<CustomsInvoicesNotSearched show={customsInvoicesNotRead} onRetry={() => void refetch()} />}
            toolbarLead={
              <CountToggleButton
                label="Urgents in next 24hrs"
                count={urgentSoon}
                active={urgentOnly}
                onToggle={toggleUrgentOnly}
                title={urgentOnly ? "Show all shipments" : "Show only these shipments"}
              />
            }
            view={{ key: "customs", title: "Customs", detailHref: "/customs?open=:id", defaultColumns: CUSTOMS_DEFAULT_COLUMNS, readonlyColumns: CUSTOMS_READONLY_COLUMNS, quickFilter: CUSTOMS_QUICK_FILTER }}
          />
        )}
      </div>
    </div>
  );
}
