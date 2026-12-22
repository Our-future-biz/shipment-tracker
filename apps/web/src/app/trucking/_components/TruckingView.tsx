"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Drawer } from "antd";
import { useHauliers, useTariffs } from "@/hooks/useTrucking";
import { useConsignments, useTrips } from "@/hooks/useTruckingConsignments";
import { useHaulierInvoices } from "@/hooks/useTruckingMoney";
import { PAGE_TITLE } from "@/styles/ui";
import { TAB_COUNT_LABELS, TAB_QUEUES, TRUCKING_TABS, badgeListRequest, haulierInvoicesWaiting, tabSearch, type TruckingTab } from "../_lib/tabs";
import { TruckingConsignmentsTab } from "./TruckingConsignmentsTab";
import { TruckingHaulierInvoicesTab } from "./TruckingHaulierInvoicesTab";
import { TruckingHauliersTab } from "./TruckingHauliersTab";
import { TruckingInternalBillingTab } from "./TruckingInternalBillingTab";
import { TruckingPlanningTab } from "./TruckingPlanningTab";
import { TruckingRateCalculatorTab } from "./TruckingRateCalculatorTab";
import { TruckingReadme } from "./TruckingReadme";
import { TruckingReportsTab } from "./TruckingReportsTab";
import { TruckingTabs } from "./TruckingTabs";
import { TruckingTariffsTab } from "./TruckingTariffsTab";
import { TruckingTripsTab } from "./TruckingTripsTab";

// The Trucking module: tabs in work order (?tab=, the first tab keeps the address clean), the work
// queues counted on their tabs, and the Read me in the "?" help drawer.
export const TruckingView = () => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const activeTab = TRUCKING_TABS.find((t) => t.key === tabParam) ?? TRUCKING_TABS[0];
  const [helpOpen, setHelpOpen] = useState(false);
  const { hauliers, isLoading: hauliersLoading, loadError: hauliersFailed } = useHauliers();
  const { tariffs, isLoading: tariffsLoading, loadError: tariffsFailed } = useTariffs();
  // Work queues count what waits: consignments that need attention, trips ordered but not confirmed
  // (counted by the server over every trip, not the newest listed).
  const { counts: consignmentCounts } = useConsignments(badgeListRequest(activeTab.key));
  const { counts: tripCounts } = useTrips();
  // Haulier invoices waiting for a manager or blocked (user council T13): the tab's own list read,
  // so the count is the one its status chips show.
  const { counts: invoiceCounts } = useHaulierInvoices();
  const tabCounts: Partial<Record<TruckingTab, number>> = {
    ...(consignmentCounts ? { consignments: consignmentCounts.attention } : {}),
    ...(tripCounts ? { trips: tripCounts.notConfirmed } : {}),
    ...(invoiceCounts ? { haulierInvoices: haulierInvoicesWaiting(invoiceCounts) } : {}),
    ...(hauliersLoading || hauliersFailed ? {} : { hauliers: hauliers.length }),
    ...(tariffsLoading || tariffsFailed ? {} : { tariffs: tariffs.length }),
  };

  const handleTabChange = (tab: TruckingTab) => {
    const qs = tabSearch(searchParams.toString(), tab);
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  return (
    <div className="bg-slate-50 min-h-full px-8 py-6">
      <div className="max-w-[1400px] mx-auto flex flex-col gap-5">
        <div>
          <h1 className={PAGE_TITLE}>Trucking</h1>
          <TruckingTabs
            active={activeTab.key}
            counts={tabCounts}
            queues={TAB_QUEUES}
            labels={TAB_COUNT_LABELS}
            onChange={handleTabChange}
            onHelp={() => setHelpOpen(true)}
          />
        </div>
        {activeTab.key === "consignments" && <TruckingConsignmentsTab />}
        {activeTab.key === "planning" && <TruckingPlanningTab />}
        {activeTab.key === "trips" && <TruckingTripsTab />}
        {activeTab.key === "haulierInvoices" && <TruckingHaulierInvoicesTab />}
        {activeTab.key === "internalBilling" && <TruckingInternalBillingTab />}
        {activeTab.key === "hauliers" && <TruckingHauliersTab />}
        {activeTab.key === "tariffs" && <TruckingTariffsTab />}
        {activeTab.key === "calculator" && <TruckingRateCalculatorTab />}
        {activeTab.key === "reports" && <TruckingReportsTab />}
      </div>
      <Drawer title="Read me" width={760} open={helpOpen} onClose={() => setHelpOpen(false)}>
        <TruckingReadme />
      </Drawer>
    </div>
  );
};
