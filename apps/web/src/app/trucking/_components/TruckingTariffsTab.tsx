"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Tooltip } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import { AppGrid, type AppGridColumn } from "@/components/AppGrid";
import { LoadFailed } from "@/components/LoadFailed";
import { Pill } from "@/components/Pill";
import { PillTabs } from "@/components/SectionCard";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatDate } from "@/lib/date";
import { useTariffs, type TariffListItem, type TariffSide, type TariffVersionSummary } from "@/hooks/useTrucking";
import { BTN_PRIMARY, EMPTY, LINK } from "@/styles/ui";
import { isTruckingManager, managerOnlyReason } from "../_lib/roles";
import { SCOPE_LABELS, TARIFF_SIDES, ZONE_BY_LABELS, modeLabel, ownerLabel, tariffListStatus, validityLabel, versionLabel } from "../_lib/tariffs";
import { TariffCreateModal } from "./TariffCreateModal";
import { LOADING_TEXT, byText } from "../_lib/format";

export const tariffHref = (id: string) => `/trucking/tariffs/${id}`;

const SIDE_PARAM: Record<string, TariffSide> = { buy: "BUY", sell: "SELL", internal: "INTERNAL" };
// Without ?side= the first side that has tariffs: an empty Sell list hid the buy tariffs behind it (Council Outlay 16, F14).
const SIDES_OPENED: readonly TariffSide[] = ["SELL", "BUY", "INTERNAL"];

const VersionCell = ({ version }: { version: TariffVersionSummary | null }) => {
  if (!version) return <span className={EMPTY}>—</span>;
  return (
    <span className="whitespace-nowrap">
      <span className="font-semibold text-slate-900">{versionLabel(version)}</span>
      <span className="ml-1.5 text-[12px] text-slate-500">{validityLabel(version.validFrom, version.validTo)}</span>
    </span>
  );
};

// The Status chip says "Ends soon" by the server's number of days, which comes with the list.
const columnsFor = (endsSoonDays: number): AppGridColumn<TariffListItem>[] => [
  {
    key: "name",
    title: "Tariff",
    text: (t) => t.name,
    sorter: (a, b) => byText(a.name, b.name),
    render: (_, t) => (
      <Link href={tariffHref(t.id)} onClick={(e) => e.stopPropagation()} className={`${LINK} font-semibold`}>
        {t.name}
      </Link>
    ),
  },
  { key: "owner", title: "Owner", text: ownerLabel, sorter: (a, b) => byText(ownerLabel(a), ownerLabel(b)) },
  { key: "scope", title: "Scope", text: (t) => SCOPE_LABELS[t.scope], filterOptions: Object.values(SCOPE_LABELS) },
  { key: "mode", title: "Mode", text: modeLabel },
  { key: "currency", title: "Currency", text: (t) => t.currency, filterOptions: ["CZK", "EUR"] },
  { key: "zoneBy", title: "Zone from", text: (t) => ZONE_BY_LABELS[t.zoneBy], defaultVisible: false },
  {
    key: "active",
    title: "Active version",
    text: (t) => (t.activeVersion ? `${versionLabel(t.activeVersion)} ${validityLabel(t.activeVersion.validFrom, t.activeVersion.validTo)}` : ""),
    render: (_, t) => <VersionCell version={t.activeVersion} />,
  },
  {
    key: "next",
    title: "Next version",
    text: (t) => (t.nextVersion ? `${versionLabel(t.nextVersion)} from ${formatDate(t.nextVersion.validFrom)}` : ""),
    render: (_, t) =>
      t.nextVersion ? (
        <span className="whitespace-nowrap">
          <span className="font-semibold text-slate-900">{versionLabel(t.nextVersion)}</span>
          <span className="ml-1.5 text-[12px] text-slate-500">from {formatDate(t.nextVersion.validFrom)}</span>
        </span>
      ) : (
        <span className={EMPTY}>—</span>
      ),
  },
  {
    key: "drafts",
    title: "Drafts",
    text: (t) => String(t.draftCount),
    sorter: (a, b) => a.draftCount - b.draftCount,
    render: (_, t) => (t.draftCount ? <span className="tabular-nums">{t.draftCount}</span> : <span className="text-slate-500">0</span>),
  },
  {
    key: "status",
    title: "Status",
    text: (t) => tariffListStatus(t, endsSoonDays).label,
    filterOptions: ["Active", "Ends soon", "Follows Standard", "Scheduled", "Draft only", "No valid version"],
    render: (_, t) => {
      const s = tariffListStatus(t, endsSoonDays);
      return (
        <Tooltip title={s.hint} mouseEnterDelay={0.4}>
          <Pill tone={s.tone}>{s.label}</Pill>
        </Tooltip>
      );
    },
  },
];

// The tariffs of one side (?side=buy|sell|internal): who they belong to, how they
// price and which version prices today. A row opens the tariff; a manager creates new ones.
export const TruckingTariffsTab = () => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const createReason = managerOnlyReason(user, "create a tariff");
  const { tariffs, endsSoonDays, isLoading, loadError, reload, create, isCreating } = useTariffs();
  const columns = useMemo(() => columnsFor(endsSoonDays), [endsSoonDays]);
  const [createOpen, setCreateOpen] = useState(false);

  const setSide = (next: TariffSide) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("side", next.toLowerCase());
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const counts = useMemo(() => {
    const out: Record<TariffSide, number> = { BUY: 0, SELL: 0, INTERNAL: 0 };
    for (const t of tariffs) out[t.side] += 1;
    return out;
  }, [tariffs]);
  const side = SIDE_PARAM[searchParams.get("side") ?? ""] ?? SIDES_OPENED.find((s) => counts[s] > 0) ?? "SELL";
  const rows = useMemo(() => tariffs.filter((t) => t.side === side), [tariffs, side]);
  const sideInfo = TARIFF_SIDES.find((s) => s.key === side)!;

  return (
    <>
      <AppGrid<TariffListItem>
        subHeader={
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <PillTabs tabs={TARIFF_SIDES.map((s) => ({ key: s.key, label: `${s.label} · ${counts[s.key]}` }))} active={side} onChange={setSide} />
            <span className="text-[13px] text-slate-500">{sideInfo.hint}.</span>
          </div>
        }
        searchPlaceholder="Search tariff, owner…"
        columns={columns}
        rows={rows}
        rowKey={(t) => t.id}
        loading={isLoading}
        onRowClick={(t) => router.push(tariffHref(t.id))}
        storageKey="trucking:tariffs:v1"
        exportFilePrefix={`tariffs-${side.toLowerCase()}`}
        emptyText={isLoading ? LOADING_TEXT : loadError ? <LoadFailed what="the tariffs" error={loadError} onRetry={reload} /> : `No ${sideInfo.label.toLowerCase()} tariffs yet.${isTruckingManager(user) ? " Create one with “New tariff”." : ""}`}
        resetKey={side}
        actions={
          <Tooltip title={createReason || undefined}>
            <button
              type="button"
              disabled={!!createReason}
              onClick={() => setCreateOpen(true)}
              className={BTN_PRIMARY}
            >
              <PlusOutlined />
              New tariff
            </button>
          </Tooltip>
        }
      />
      <TariffCreateModal
        key={side}
        open={createOpen}
        side={side}
        onClose={() => setCreateOpen(false)}
        create={create}
        isCreating={isCreating}
        onCreated={(id) => {
          setCreateOpen(false);
          router.push(tariffHref(id));
        }}
      />
    </>
  );
};
