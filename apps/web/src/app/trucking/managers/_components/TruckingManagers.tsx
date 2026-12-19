"use client";

import { Tabs } from "antd";
import { useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/PageHeader";
import { Pill } from "@/components/Pill";
import { SectionBackLink } from "@/components/SectionBackLink";
import { useTruckingApprovals } from "@/hooks/useTruckingApprovals";
import { approvalsBadge } from "../_lib/approvals";
import { managersHref, managersTabOf, type ManagersTab } from "../_lib/cockpit";
import { TruckingApprovals } from "./TruckingApprovals";
import { TruckingCockpit } from "./TruckingCockpit";
import { TruckingHauliers } from "./TruckingHauliers";
import { TruckingMoney } from "./TruckingMoney";
import { TruckingTeam } from "./TruckingTeam";

// Trucking → Managers (Council Outlay 16): the Cockpit, what waits for a manager's answer, who
// handles how much, the money, and the hauliers and prices. The tab lives in the address (?tab=approvals): a bell line opens it, and it survives a reload and the way back from a record.
export function TruckingManagers() {
  const router = useRouter();
  const tab = managersTabOf(useSearchParams().get("tab"));
  const state = useTruckingApprovals();
  const badge = approvalsBadge(state);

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
              label: (
                <span className="whitespace-nowrap">
                  Approvals
                  {badge && (
                    <Pill tone="amber" className="ml-1.5 tabular-nums">
                      {badge}
                    </Pill>
                  )}
                </span>
              ),
            },
            { key: "team", label: "Team" },
            { key: "money", label: "Money" },
            { key: "hauliers", label: "Hauliers and prices" },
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
