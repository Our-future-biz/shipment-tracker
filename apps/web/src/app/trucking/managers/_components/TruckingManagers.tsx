"use client";

import { Tabs } from "antd";
import { useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/PageHeader";
import { Pill } from "@/components/Pill";
import { SectionBackLink } from "@/components/SectionBackLink";
import { useTruckingApprovals } from "@/hooks/useTruckingApprovals";
import { useTruckingManagersHauliers } from "@/hooks/useTruckingManagersHauliers";
import { useTruckingManagersMoney } from "@/hooks/useTruckingManagersMoney";
import { approvalsBadge, urgentBadge } from "../_lib/approvals";
import { managersHref, managersTabOf, type ManagersTab } from "../_lib/cockpit";
import { TruckingApprovals } from "./TruckingApprovals";
import { TruckingCockpit } from "./TruckingCockpit";
import { TruckingHauliers } from "./TruckingHauliers";
import { TruckingMoney } from "./TruckingMoney";
import { TruckingTeam } from "./TruckingTeam";

const TabName = ({ name, badge, tone, title }: { name: string; badge: string | null; tone: "amber" | "red"; title: string }) => (
  <span className="whitespace-nowrap">
    {name}
    {badge && (
      <Pill tone={tone} title={`${badge} ${title}`} className="ml-1.5 tabular-nums">
        {badge}
      </Pill>
    )}
  </span>
);

// Trucking → Managers (Council Outlay 16): the Cockpit, what waits for a manager's answer, who
// handles how much, the money, and the hauliers and prices. The tab lives in the address (?tab=approvals): a bell line opens it, and it survives a reload and the way back from a record.
export function TruckingManagers() {
  const router = useRouter();
  const tab = managersTabOf(useSearchParams().get("tab"));
  const state = useTruckingApprovals();
  // Counted whatever the tab is narrowed to; asked every 5 minutes, as the tabs themselves do.
  const money = useTruckingManagersMoney(null);
  const hauliers = useTruckingManagersHauliers(null);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <SectionBackLink className="mb-1" />
        <PageHeader title="Managers" />
        <Tabs
          activeKey={tab}
          onChange={(key) => router.replace(managersHref({ tab: key as ManagersTab, scope: null, signal: null }), { scroll: false })}
          className="[&>.ant-tabs-nav]:!mb-0"
          items={[
            { key: "cockpit", label: "Cockpit" },
            {
              key: "approvals",
              label: <TabName name="Approvals" badge={approvalsBadge(state)} tone="amber" title="Waiting for a manager" />,
            },
            { key: "team", label: "Team" },
            { key: "money", label: <TabName name="Money" badge={urgentBadge(money.money, money.isError)} tone="red" title="URGENT" /> },
            { key: "hauliers", label: <TabName name="Hauliers and prices" badge={urgentBadge(hauliers.hauliers, hauliers.isError)} tone="red" title="URGENT" /> },
          ]}
        />
      </div>
      {tab === "approvals" && <TruckingApprovals {...state} />}
      {tab === "team" && <TruckingTeam />}
      {tab === "money" && <TruckingMoney />}
      {tab === "hauliers" && <TruckingHauliers />}
      {tab === "cockpit" && <TruckingCockpit />}
    </div>
  );
}
