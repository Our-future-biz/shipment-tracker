"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button, Drawer, Input, Modal, Segmented, Select, Spin, Tabs, Tooltip, type GetRef } from "antd";
import { PlusOutlined, DeleteOutlined, MobileOutlined, PrinterOutlined, QuestionCircleOutlined } from "@ant-design/icons";
import { AppGrid, type AppGridColumn } from "@/components/AppGrid";
import { useCopyJobSearch, useCopyQuotes, useCreatePosition, useWarehouse } from "@/hooks/useWarehouse";
import { useDebounced } from "@/hooks/useDebounced";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { useUsers } from "@/hooks/useUsers";
import { userByEmail, type PickableUser } from "@/lib/people";
import { useGateLog, type GateMovement } from "@/hooks/useGateLog";
import { useStockLines } from "@/hooks/useWarehouseRecords";
import { useToast } from "@/lib/toast";
import { formatDate } from "@/lib/date";
import { loadTypeLabel } from "@/lib/enums";
import { compareJobNumbers } from "@/lib/jobNumber";
import { toSalesQuote } from "@/app/sales/_lib/salesQuote";
import type { SalesQuoteData } from "@/app/sales/_lib/types";
import type { controllers, interfaces } from "@/lib/api/client";
import { useAuth } from "@/lib/auth/AuthContext";
import { asGateCustomsStatus, Badge, CUSTOMS_STATUSES, errorMessage, hasAnyStamp, isFcl, isLcl, isManager, nf } from "../gate-log/_lib/gate";
import { GateLogView } from "../gate-log/_components/GateLogView";
import { shipmentOwnerOf } from "../gate-log/_lib/owner";
import { OwnerCell } from "../gate-log/_components/OwnerCell";
import { PrintLabelsModal } from "../gate-log/_components/PrintLabelsModal";
import { DIRECTIONS, RELEASE_GATES_VALUES, TERMS, directionOf, releaseGatesText } from "../_lib/glossary";
import { CHIPS, CHIP_IDS, exceptionText, isOnHold, pragueToday, type ChipId } from "../_lib/worklist";
import { freeTimeSort, freeTimeText, freeTimeTone, storageHint } from "../_lib/storageText";
import { customsChipText, customsClockSort, movementCustomsClock } from "../_lib/customsClock";
import { CustomsDeadlineChip } from "../_lib/customsDeadline";
import { confirmLeave } from "../_lib/useUnsavedGuard";
import { carryPositionsLayoutHere, POSITIONS_STORAGE_KEY } from "../_lib/positionsLayout";
import { copiedFromJob } from "../_lib/copiedFromJob";
import { ContainersTab } from "./tabs/ContainersTab";
import { StockTab } from "./tabs/StockTab";
import { DockYardTab } from "./tabs/DockYardTab";
import { ReportsTab } from "./tabs/ReportsTab";
import { ReadmeTab } from "./tabs/ReadmeTab";
import { DueInList } from "./DueInList";
import { ImportOutcomeTag, ShipmentImportPicker, type ImportMode } from "./ShipmentImportPicker";
import { RemeasurementTab } from "./tabs/RemeasurementTab";
import { SettingsLink } from "../settings/_components/SettingsLink";
import { positionRemeasurementHref } from "@/lib/warehouseLinks";
import { reportBulk, runBulk } from "./tabs/shared";
import { LifecycleChip } from "./LifecycleStrip";
import { LIFECYCLE_VALUES, lifecycleText, stageOrder } from "../_lib/lifecycle";
import { BTN, BTN_PRIMARY, BTN_SM, CHIP, CHIP_ON, EMPTY, HINT, KPI_VALUE, LABEL_TEXT, LINK, PAGE_TITLE, REF } from "@/styles/ui";

// The Warehouse module works with its own data: a position (WCZ reference) and the record
// on its gate movement. "Create new" either copies job or quote values in once (a position
// of its own), or imports shipments as positions linked to them; for those the Gate Log
// writes the warehouse dates back to the shipment.

type WarehouseTask = interfaces.WarehouseTaskItem;
type PositionRow = { task: WarehouseTask; m: GateMovement | undefined };
type LoadFilter = "fcl" | "lcl";

const dim = (v: string | undefined) => (v ? <span className="text-slate-700">{v}</span> : <span className={EMPTY}>—</span>);
const mono = (v: string | undefined) => (v ? <span className={`text-slate-700 ${REF}`}>{v}</span> : <span className={EMPTY}>—</span>);
const numCell = (v: string) => (v ? <span className="text-slate-700 tabular-nums">{v}</span> : <span className={EMPTY}>—</span>);
const textCol = (key: keyof GateMovement & string, title: string, width: number, extra: Partial<AppGridColumn<PositionRow>> = {}): AppGridColumn<PositionRow> => ({
  key,
  title,
  width,
  text: (r) => String(r.m?.[key] ?? ""),
  render: (_, r) => dim(String(r.m?.[key] ?? "")),
  ...extra,
});

// Sort helpers: text and numbers of the position's gate record; rows without one sort last.
const byText = (get: (r: PositionRow) => string) => (a: PositionRow, b: PositionRow) => get(a).localeCompare(get(b));
const byNum = (get: (m: GateMovement) => number) => (a: PositionRow, b: PositionRow) =>
  (a.m ? get(a.m) : Number.MAX_SAFE_INTEGER) - (b.m ? get(b.m) : Number.MAX_SAFE_INTEGER);
const storageOf = (r: PositionRow) => (r.m?.storage.started ? r.m.storage : null);
// The position's one page is its Gate Log job; a position without one gets a short note.
const positionHref = (r: PositionRow) => (r.m ? `/warehouse/gate-log/${r.m.id}` : `/warehouse/${r.task.id}`);

/** The Positions columns added after layouts were first saved without the list of known columns (AppGrid addedLater). */
const POSITIONS_ADDED_LATER: readonly string[] = ["etaWarehouse"];

const POSITION_COLUMNS: AppGridColumn<PositionRow>[] = [
  {
    key: "taskId",
    title: TERMS.warehouseRef,
    width: 150,
    text: (r) => r.task.taskId,
    sorter: byText((r) => r.task.taskId),
    // A real link to what the row opens: the bold blue reference read as one and did nothing when
    // clicked (user council W15); it also opens in a new tab.
    render: (_, r) => (
      <Link href={positionHref(r)} onClick={(e) => e.stopPropagation()} className={`${REF} font-bold !text-indigo-600 hover:underline`}>
        {r.task.taskId}
      </Link>
    ),
  },
  // Every position — imported or stand-alone — opens its Remeasurement / Release.
  {
    key: "jobNumber",
    title: TERMS.jobNo,
    width: 170,
    text: (r) => r.m?.jobNumber ?? "",
    // By number, whatever the letters (CZFCL00000023 next to CZ00000024); a position without one last.
    sorter: (a, b) => compareJobNumbers(a.m?.jobNumber ?? "", b.m?.jobNumber ?? ""),
    render: (_, r) => (
      <Link
        href={positionRemeasurementHref(r.task.id)}
        onClick={(e) => e.stopPropagation()}
        className={r.m?.jobNumber ? `${LINK} ${REF} font-semibold` : `${LINK} text-[12px]`}
        title="Open Remeasurement / Release"
      >
        {r.m?.jobNumber || "Remeasure"}
      </Link>
    ),
  },
  textCol("customer", "Customer", 200),
  textCol("customerRef", "Customer Reference", 160),
  // Direction follows the visit (příjem / výdej), which the gate stamps and release rules use.
  {
    key: "handling",
    title: TERMS.direction,
    width: 120,
    text: (r) => (r.m ? directionOf(r.m) : ""),
    filterOptions: [...DIRECTIONS],
    render: (_, r) => dim(r.m ? directionOf(r.m) : ""),
  },
  textCol("freightMode", "Freight Mode", 130),
  // By air a Full Load reads "Single Shipment" (lib/enums); the filter and export follow what is shown.
  textCol("loadType", "Load Type", 140, {
    text: (r) => loadTypeLabel(r.m?.loadType, r.m?.freightMode),
    render: (_, r) => dim(loadTypeLabel(r.m?.loadType, r.m?.freightMode)),
  }),
  textCol("status", TERMS.warehouseStatus, 150),
  // Where the position is in its in-and-out lifecycle (from its stamps, the tally and the stuffing).
  {
    key: "lifecycle",
    title: TERMS.lifecycle,
    width: 150,
    text: (r) => lifecycleText(r.m?.lifecycle),
    filterOptions: LIFECYCLE_VALUES,
    sorter: (a, b) => (a.m?.lifecycle ? stageOrder(a.m.lifecycle.stage) : 99) - (b.m?.lifecycle ? stageOrder(b.m.lifecycle.stage) : 99),
    render: (_, r) => (r.m ? <LifecycleChip l={r.m.lifecycle} /> : dim("")),
  },
  // The container the position is a house of (stuffing plan / stripping tally).
  {
    key: "container",
    title: "Container",
    width: 150,
    text: (r) => r.m?.container?.number ?? "",
    sorter: byText((r) => r.m?.container?.number || "~"),
    render: (_, r) =>
      r.m?.container ? (
        <Link
          href={`/warehouse/containers/${r.m.container.id}`}
          onClick={(e) => e.stopPropagation()}
          className={`${LINK} ${REF} font-semibold`}
          title={`${r.m.container.status}${r.m.container.stuffedAt ? " · stuffed" : r.m.container.tallyOutcome ? ` · ${r.m.container.tallyOutcome.replace("_", " ")}` : ""}`}
        >
          {r.m.container.number}
        </Link>
      ) : (
        dim("")
      ),
  },
  // The storage clock (one calculation, made by the server): received, days in the warehouse,
  // free time left and the estimated storage charge.
  {
    key: "received",
    title: "Received",
    width: 110,
    text: (r) => storageOf(r)?.startDate ?? "",
    sorter: byText((r) => storageOf(r)?.startDate ?? "9999"),
    render: (_, r) => dim(formatDate(storageOf(r)?.startDate)),
  },
  {
    key: "daysInWarehouse",
    title: "Days in WH",
    width: 100,
    align: "right",
    text: (r) => (storageOf(r) ? String(storageOf(r)!.daysInWarehouse) : ""),
    sorter: (a, b) => (storageOf(a)?.daysInWarehouse ?? -1) - (storageOf(b)?.daysInWarehouse ?? -1),
    render: (_, r) => numCell(storageOf(r) ? String(storageOf(r)!.daysInWarehouse) : ""),
  },
  {
    key: "freeTimeLeft",
    title: "Free time left",
    width: 150,
    text: (r) => (r.m ? freeTimeText(r.m.storage) : ""),
    sorter: (a, b) => (a.m ? freeTimeSort(a.m.storage) : Number.MAX_SAFE_INTEGER) - (b.m ? freeTimeSort(b.m.storage) : Number.MAX_SAFE_INTEGER),
    // A position whose clock has not started has no time left to sort by: last, whichever way it is sorted (group run 9 Dec, WC-0841).
    sortEmpty: (r) => !r.m?.storage.started,
    render: (_, r) =>
      r.m?.storage.started ? (
        <span className={`font-medium ${freeTimeTone(r.m.storage)}`} title={storageHint(r.m.storage)}>
          {freeTimeText(r.m.storage)}
        </span>
      ) : (
        dim("")
      ),
  },
  {
    key: "storageCzk",
    title: "Est. storage CZK",
    width: 130,
    align: "right",
    text: (r) => (r.m?.storage.estimatedCzk ? String(r.m.storage.estimatedCzk) : ""),
    sorter: byNum((m) => m.storage.estimatedCzk),
    render: (_, r) => (r.m?.storage.estimatedCzk ? <span className="text-red-600 tabular-nums">{nf(r.m.storage.estimatedCzk)}</span> : dim("")),
  },
  // Goods under customs control (T1 / temporary storage / customs warehouse): days since the receipt
  // and the 90-day deadline (UCC art. 149); amber with 10 days left or fewer, red overdue.
  {
    key: "customsDeadline",
    title: "Customs deadline",
    width: 140,
    text: (r) => (r.m ? customsChipText(movementCustomsClock(r.m)) : ""),
    sorter: (a, b) => (a.m ? customsClockSort(movementCustomsClock(a.m)) : Number.MAX_SAFE_INTEGER) - (b.m ? customsClockSort(movementCustomsClock(b.m)) : Number.MAX_SAFE_INTEGER),
    render: (_, r) => (r.m ? <CustomsDeadlineChip clock={movementCustomsClock(r.m)} empty="" /> : dim("")),
  },
  {
    key: "release",
    title: TERMS.releaseGates,
    width: 130,
    text: (r) => (r.m ? releaseGatesText(r.m) : ""),
    filterOptions: RELEASE_GATES_VALUES,
    sorter: byText((r) => (r.m ? releaseGatesText(r.m) : "~")),
    render: (_, r) => dim(r.m ? releaseGatesText(r.m) : ""),
  },
  {
    key: "exceptions",
    title: "Exceptions",
    width: 120,
    text: (r) => (r.m ? exceptionText(r.m) : ""),
    sorter: byNum((m) => -m.openExceptions),
    render: (_, r) => (r.m?.openExceptions ? <Badge tone={isOnHold(r.m) ? "r" : "a"}>{exceptionText(r.m)}</Badge> : dim("")),
  },
  textCol("customsStatus", "Customs Status", 230, { filterOptions: [...CUSTOMS_STATUSES] }),
  textCol("pol", "Port of Loading", 150),
  textCol("pod", "Port of Discharge", 150),
  { key: "etd", title: "ETD", width: 110, text: (r) => formatDate(r.m?.etd), sorter: byText((r) => r.m?.etd || "9999"), render: (_, r) => dim(formatDate(r.m?.etd)) },
  { key: "eta", title: "ETA", width: 110, text: (r) => formatDate(r.m?.eta), sorter: byText((r) => r.m?.eta || "9999"), render: (_, r) => dim(formatDate(r.m?.eta)) },
  // The shipment's ETA Warehouse/HUB, kept up to date with the shipment and its master job.
  {
    key: "etaWarehouse",
    title: "ETA Warehouse/HUB",
    width: 150,
    text: (r) => formatDate(r.m?.etaWarehouse),
    sorter: byText((r) => r.m?.etaWarehouse || "9999"),
    render: (_, r) => dim(formatDate(r.m?.etaWarehouse)),
  },
  {
    key: "colli",
    title: TERMS.pieces,
    width: 90,
    align: "right",
    text: (r) => (r.m?.colli ? String(r.m.colli) : ""),
    sorter: byNum((m) => m.colli),
    render: (_, r) => numCell(r.m?.colli ? nf(r.m.colli) : ""),
  },
  textCol("packing", "Type Of Packages", 150),
  {
    key: "weightKg",
    title: TERMS.weightKg,
    width: 110,
    align: "right",
    text: (r) => (r.m?.weightKg ? String(r.m.weightKg) : ""),
    sorter: byNum((m) => m.weightKg),
    render: (_, r) => numCell(r.m?.weightKg ? nf(r.m.weightKg) : ""),
  },
  {
    key: "measureCbm",
    title: TERMS.volumeCbm,
    width: 110,
    align: "right",
    text: (r) => (r.m?.measureCbm ? String(r.m.measureCbm) : ""),
    sorter: byNum((m) => m.measureCbm),
    render: (_, r) => numCell(r.m?.measureCbm ? nf(r.m.measureCbm, 2) : ""),
  },
  textCol("commodity", "Commodity", 200),
  textCol("shipmentOwner", "Handled By", 180, {
    text: (r) => shipmentOwnerOf(r.m?.shipmentOwner),
    render: (_, r) => <OwnerCell value={r.m?.shipmentOwner} />,
  }),
  textCol("containerNumber", "Container Number", 150, { defaultVisible: false, render: (_, r) => mono(r.m?.containerNumber) }),
  textCol("bookingNumber", "Booking Number", 150, { defaultVisible: false, render: (_, r) => mono(r.m?.bookingNumber) }),
  textCol("vessel", "Vessel", 150, { defaultVisible: false }),
  {
    key: "createdAt",
    title: "Created",
    width: 110,
    text: (r) => formatDate(r.task.createdAt),
    sorter: byText((r) => r.task.createdAt),
    render: (_, r) => dim(formatDate(r.task.createdAt)),
  },
];

// Warehouse module tabs, in work order; the Read me is in the "?" help drawer.
const MODULE_TABS = [
  { key: "positions", label: "Positions" },
  { key: "remeasurement", label: "Remeasurement / Release" },
  { key: "gatelog", label: "Gate Log" },
  { key: "containers", label: "Containers" },
  { key: "dock", label: "Dock & Yard" },
  { key: "stock", label: "Stock" },
  { key: "reports", label: "Reports" },
] as const;
type ModuleTab = (typeof MODULE_TABS)[number]["key"];

// Real tabs (keyboard: Tab to the bar, arrow keys between tabs), used as the tab bar only —
// each tab's content renders below it.
function ModuleTabs({
  active,
  counts,
  onChange,
  onHelp,
}: {
  active: ModuleTab;
  counts: Partial<Record<ModuleTab, number>>;
  onChange: (tab: ModuleTab) => void;
  onHelp: () => void;
}) {
  return (
    <Tabs
      activeKey={active}
      onChange={(k) => onChange(k as ModuleTab)}
      className="mt-3 [&>.ant-tabs-nav]:!mb-0"
      tabBarExtraContent={{
        right: (
          <span className="flex items-center gap-1">
            {/* Phones and handheld scanners at the gate and in the warehouse. */}
            <Tooltip title="Floor mode — for phones and handheld scanners: scan, stamp, survey and photos, also offline">
              <Link
                href="/warehouse/floor"
                // "!" on the text colour: antd colours every <a> in unlayered CSS.
                className={`${BTN} ${BTN_SM} !text-slate-700 hover:!text-slate-900`}
              >
                <MobileOutlined /> Floor mode
              </Link>
            </Tooltip>
            <SettingsLink />
            <Tooltip title="Read me — how the Warehouse module works">
              <Button type="text" shape="circle" aria-label="Help" icon={<QuestionCircleOutlined />} onClick={onHelp} />
            </Tooltip>
          </span>
        ),
      }}
      items={MODULE_TABS.map((t) => {
        const count = counts[t.key];
        const on = active === t.key;
        return {
          key: t.key,
          label: (
            <span className="whitespace-nowrap">
              {t.label}
              {count != null && (
                <span className={`ml-1.5 rounded-full px-1.5 py-px text-[11px] font-semibold ${on ? "bg-indigo-50 text-indigo-600" : "bg-slate-100 text-slate-500"}`}>
                  {count}
                </span>
              )}
            </span>
          ),
        };
      })}
    />
  );
}

// Filter bubbles above the Positions grid, in the same format as the Shipments overview
// tiles. They read the warehouse's own data on each position (its gate log movement):
// handling (import cargo goes out, export cargo comes in), load type, freight mode, and
// whether the movement is still open.
type BubbleId = "consolImport" | "consolExport" | "shuttle";

const isOpen = (m: GateMovement) => !["Released", "Refused"].includes(m.status);
// The tiles count positions (houses), not containers: the Containers tab lists those (user council W14).
const BUBBLES: { id: BubbleId; label: string; hint: string; match: (m: GateMovement) => boolean }[] = [
  {
    id: "consolImport",
    label: "Open Consol Outbound Positions",
    hint: "Positions · outbound (import) · load type Consolidation · not yet done. Containers are on the Containers tab.",
    match: (m) => isOpen(m) && m.handling === "Import" && m.loadType === "Consolidation",
  },
  {
    id: "consolExport",
    label: "Open Consol Inbound Positions",
    hint: "Positions · inbound (export) · load type Consolidation · not yet done. Containers are on the Containers tab.",
    match: (m) => isOpen(m) && m.handling === "Export" && m.loadType === "Consolidation",
  },
  {
    id: "shuttle",
    label: "Open road positions",
    hint: "Freight mode Road Freight (Trucking's pick-up runs, line hauls and delivery runs) · not yet done",
    match: (m) => isOpen(m) && m.freightMode === "Road Freight",
  },
];

function FilterBubbles({ active, counts, onSelect }: { active: BubbleId | null; counts: Record<BubbleId, number>; onSelect: (id: BubbleId | null) => void }) {
  return (
    // Same tiles as the Gate Log: full width, the label with its count beside it.
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-4">
      {BUBBLES.map((b) => {
        const on = active === b.id;
        return (
          <Tooltip key={b.id} title={b.hint} mouseEnterDelay={0.4}>
            <button
              type="button"
              aria-pressed={on}
              onClick={() => onSelect(on ? null : b.id)}
              className={[
                "w-full text-left rounded-xl border shadow-sm px-4 py-3 min-w-0 transition-colors cursor-pointer",
                on ? "border-indigo-500 bg-indigo-50" : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50",
              ].join(" ")}
            >
              <div className="flex items-baseline gap-2">
                <span className={`${LABEL_TEXT} ${on ? "!text-indigo-600" : ""}`}>{b.label}:</span>
                <span className={`${KPI_VALUE} ${on ? "!text-indigo-700" : ""}`}>{counts[b.id]}</span>
              </div>
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

// Quick filters for the exception worklist (?view=), with live counts; one at a time, combined
// with the tiles above and FCL / LCL.
function QuickChips({ active, counts, onSelect }: { active: ChipId | null; counts: Record<ChipId, number>; onSelect: (id: ChipId | null) => void }) {
  return (
    <div role="group" aria-label="Quick filters" className="flex flex-wrap gap-2 mt-3">
      {CHIPS.map((c) => {
        const on = active === c.id;
        const n = counts[c.id];
        return (
          <Tooltip key={c.id} title={c.hint} mouseEnterDelay={0.4}>
            <button
              type="button"
              aria-pressed={on}
              onClick={() => onSelect(on ? null : c.id)}
              className={`${CHIP} ${on ? CHIP_ON : ""}`}
            >
              {c.label}
              <span className={`tabular-nums font-semibold ${c.danger && n > 0 ? "text-red-600" : on ? "text-indigo-700" : "text-slate-500"}`}>{n}</span>
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

// Positions grid: every warehouse position with its own data (the gate movement record).
export const WarehouseView = () => {
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const activeTab: ModuleTab = MODULE_TABS.some((t) => t.key === tabParam) ? (tabParam as ModuleTab) : "positions";
  const setParam = (key: string, value: string | null) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(key, value);
    else params.delete(key);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  // The open shipment, sub-tab and Positions filters belong to their tab and do not carry over.
  const setTab = (tab: ModuleTab) => {
    // Unsaved edits (Remeasurement / Release) are not dropped without asking.
    if (!confirmLeave()) return;
    const params = new URLSearchParams(searchParams.toString());
    for (const key of ["shipment", "position", "sub", "bubble", "load", "archived", "view", "day", "yard", "status", "customs", "closed", "waiting"]) params.delete(key);
    if (tab === "positions") params.delete("tab");
    else params.set("tab", tab);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const { tasks, isLoading: tasksLoading, isError: tasksError, deleteTask } = useWarehouse();
  // The positions list shows every position with its gate record, old ones too: it reads all of them (T4).
  const { movements, isLoading: movementsLoading, isError: movementsError } = useGateLog({ all: true });
  const [createOpen, setCreateOpen] = useState(false);
  // The Positions layout moves to its v3 key once, in the first render: before the grid's own effect reads it.
  useState(carryPositionsLayoutHere);
  // Read me lives in a help drawer; an old ?tab=readme link opens it on Positions.
  // Read from the URL on every render, so a ?tab=readme link opens it while the page is mounted too.
  const [helpToggled, setHelpOpen] = useState(false);
  const helpOpen = helpToggled || tabParam === "readme";
  const closeHelp = () => {
    setHelpOpen(false);
    if (tabParam === "readme") setTab("positions");
  };
  const [printRows, setPrintRows] = useState<GateMovement[] | null>(null);

  // Bubble filter is URL-backed (?bubble=).
  const activeBubble = BUBBLES.find((b) => b.id === searchParams.get("bubble")) ?? null;
  const setBubble = (id: BubbleId | null) => setParam("bubble", id);

  const allRows = useMemo<PositionRow[]>(() => {
    const byTask = new Map<string, GateMovement>();
    for (const mv of movements) if (mv.warehouseTaskId && !byTask.has(mv.warehouseTaskId)) byTask.set(mv.warehouseTaskId, mv);
    // Most recently recorded first.
    return tasks.map((task) => ({ task, m: byTask.get(task.id) })).sort((a, b) => b.task.createdAt.localeCompare(a.task.createdAt));
  }, [tasks, movements]);

  // Quick filter chip (?view=), by Prague date.
  const today = pragueToday();
  const viewParam = searchParams.get("view");
  const activeChip = (CHIP_IDS as string[]).includes(viewParam ?? "") ? (viewParam as ChipId) : null;
  const setChip = (id: ChipId | null) => setParam("view", id);
  const chipCounts = useMemo(
    () => Object.fromEntries(CHIPS.map((c) => [c.id, allRows.filter((r) => r.m && c.match(r.m, today)).length])) as Record<ChipId, number>,
    [allRows, today],
  );
  const chip = CHIPS.find((c) => c.id === activeChip) ?? null;

  const bubbleCounts = useMemo(
    () => Object.fromEntries(BUBBLES.map((b) => [b.id, allRows.filter((r) => r.m && b.match(r.m)).length])) as Record<BubbleId, number>,
    [allRows],
  );
  // FCL / LCL switch (?load=fcl|lcl) by the position's operation type; click the active side to clear.
  const loadParam = searchParams.get("load");
  const load: LoadFilter | null = loadParam === "fcl" || loadParam === "lcl" ? loadParam : null;
  const setLoad = (next: LoadFilter | null) => setParam("load", next);

  const rows = useMemo(
    () =>
      allRows.filter(
        (r) =>
          (!activeBubble || (r.m && activeBubble.match(r.m))) &&
          (!chip || (r.m && chip.match(r.m, today))) &&
          (!load || (r.m && (load === "fcl" ? isFcl(r.m.operationType) : isLcl(r.m.operationType)))),
      ),
    [allRows, activeBubble, chip, today, load],
  );

  const { user } = useAuth();
  const manager = isManager(user);
  const [removeRows, setRemoveRows] = useState<{ rows: PositionRow[]; clear: () => void } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeReason, setRemoveReason] = useState("");
  // antd's Modal takes the focus when it opens, after autoFocus, so the reason gets the cursor here.
  const reasonFocus = useFocusOnOpen<GetRef<typeof Input.TextArea>>();
  // Positions whose gate record has stamps: removed only by a manager, with a reason.
  const stampedTasks = useMemo(() => new Set(movements.flatMap((mv) => (mv.warehouseTaskId && hasAnyStamp(mv) ? [mv.warehouseTaskId] : []))), [movements]);
  const removeStamped = removeRows ? removeRows.rows.filter((r) => stampedTasks.has(r.task.id)).length : 0;
  const closeRemove = () => {
    setRemoveRows(null);
    setRemoveReason("");
  };

  const handleRemove = async () => {
    if (!removeRows) return;
    setRemoving(true);
    const reason = removeReason.trim();
    // Row by row: a failure does not stop the rest, and the toast says which ones did not go.
    const result = await runBulk(removeRows.rows, (r) => deleteTask({ id: r.task.id, reason: stampedTasks.has(r.task.id) ? reason : undefined }));
    setRemoving(false);
    reportBulk(toast, result, { verb: "Removed from the warehouse:", nouns: ["position", "positions"], label: (r) => r.task.taskId });
    if (result.failed.length === 0) removeRows.clear();
    closeRemove();
  };

  const { items: stockLines } = useStockLines();
  const moduleTabs = (
    <ModuleTabs
      active={activeTab}
      counts={{ positions: tasks.length, gatelog: movements.length, stock: stockLines.filter((l) => !l.closed).length }}
      onChange={setTab}
      onHelp={() => setHelpOpen(true)}
    />
  );

  // Labels print from the position's gate movement; positions without one are reported.
  const printSelected = (selected: PositionRow[]) => {
    const withMovement = selected.flatMap((r) => (r.m ? [r.m] : []));
    const without = selected.length - withMovement.length;
    if (without) toast.info(`${without} position${without === 1 ? " has" : "s have"} no Gate Log job yet and get${without === 1 ? "s" : ""} no label.`);
    if (withMovement.length) setPrintRows(withMovement);
  };

  const help = (
    <Drawer title="Read me" width={760} open={helpOpen} onClose={closeHelp}>
      <ReadmeTab />
    </Drawer>
  );

  if (activeTab === "gatelog") {
    return (
      <div className="bg-slate-50 min-h-full px-8 py-6">
        <div className="max-w-[1400px] mx-auto">
          <GateLogView embedded header={moduleTabs} />
        </div>
        {help}
      </div>
    );
  }

  if (activeTab !== "positions") {
    return (
      <div className="bg-slate-50 min-h-full px-8 py-6">
        <div className="max-w-[1400px] mx-auto flex flex-col gap-5">
          <div>
            <h1 className={PAGE_TITLE}>Warehouse</h1>
            {moduleTabs}
          </div>
          {activeTab === "remeasurement" && (
            <RemeasurementTab
              shipmentId={searchParams.get("shipment")}
              positionId={searchParams.get("position")}
              // Back to the worklist of this tab (the position closes; unsaved edits ask first).
              onBack={() => {
                if (!confirmLeave()) return;
                const params = new URLSearchParams(searchParams.toString());
                params.delete("shipment");
                params.delete("position");
                // The shipment's Warehouse tab keeps its sub-tab in the URL too.
                params.delete("sub");
                router.replace(`${pathname}?${params.toString()}`, { scroll: false });
              }}
            />
          )}
          {activeTab === "stock" && <StockTab />}
          {activeTab === "containers" && <ContainersTab />}
          {activeTab === "dock" && <DockYardTab />}
          {activeTab === "reports" && <ReportsTab />}
        </div>
        {help}
      </div>
    );
  }

  return (
    <div className="bg-slate-50 min-h-full px-8 py-6">
      <div className="max-w-[1400px] mx-auto">
        <AppGrid<PositionRow>
          title="Warehouse"
          subHeader={
            <>
              {moduleTabs}
              <FilterBubbles active={activeBubble?.id ?? null} counts={bubbleCounts} onSelect={setBubble} />
              <QuickChips active={activeChip} counts={chipCounts} onSelect={setChip} />
              {/* The jobs due in that are no positions yet: under the tiles, above the positions' toolbar. */}
              <DueInList />
            </>
          }
          searchPlaceholder="Search warehouse ref, customer, job no.…"
          columns={POSITION_COLUMNS}
          rows={rows}
          rowKey={(r) => r.task.id}
          loading={tasksLoading || movementsLoading}
          onRowClick={(r) => router.push(positionHref(r))}
          // v2: saved layouts reset once so the Lifecycle and Container columns appear. v3: the layout is carried
          // over without its known columns, so ETA Warehouse/HUB shows once (_lib/positionsLayout).
          storageKey={POSITIONS_STORAGE_KEY}
          // Added after layouts were saved without their known columns: shown once on such a layout (P7).
          addedLater={POSITIONS_ADDED_LATER}
          exportFilePrefix="warehouse"
          emptyText={
            tasksError || movementsError
              ? "Could not load the warehouse — reload the page."
              : tasks.length
                ? "No positions match this filter."
                : "No positions in the warehouse yet."
          }
          resetKey={`${activeBubble?.id ?? ""}|${activeChip ?? ""}|${load ?? ""}`}
          actions={
            <>
              <button type="button" onClick={() => setCreateOpen(true)} className={BTN_PRIMARY}>
                <PlusOutlined />
                Create new
              </button>
              <div role="group" aria-label="Filter by load" className="flex shrink-0 rounded-lg border border-slate-300 overflow-hidden">
                {(["fcl", "lcl"] as const).map((k, i) => {
                  const on = load === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setLoad(on ? null : k)}
                      className={[
                        "px-3 h-8 text-[13px] font-medium transition-colors cursor-pointer",
                        i > 0 ? "border-l border-l-slate-300" : "",
                        on ? "bg-indigo-50 text-indigo-700 font-semibold" : "bg-white text-slate-700 hover:bg-slate-50",
                      ].join(" ")}
                    >
                      {k.toUpperCase()}
                    </button>
                  );
                })}
              </div>
            </>
          }
          bulkActions={(selected, clear) => (
            <>
              <Button size="small" icon={<PrinterOutlined />} onClick={() => printSelected(selected)}>
                Print labels
              </Button>
              <Button size="small" danger icon={<DeleteOutlined />} onClick={() => setRemoveRows({ rows: selected, clear })}>
                Remove from warehouse
              </Button>
            </>
          )}
        />

        {/* Create new: a position of its own, or shipments imported as linked positions. */}
        <NewPositionModal open={createOpen} onClose={() => setCreateOpen(false)} tasks={tasks} />
        <PrintLabelsModal open={!!printRows} movements={printRows ?? []} onClose={() => setPrintRows(null)} />

        <Modal
          open={!!removeRows}
          title="Remove from warehouse"
          okText="Remove"
          okButtonProps={{ danger: true, disabled: manager && removeStamped > 0 && !removeReason.trim() }}
          confirmLoading={removing}
          onCancel={() => !removing && closeRemove()}
          onOk={handleRemove}
          width={460}
          destroyOnHidden
          afterOpenChange={reasonFocus.afterOpenChange}
        >
          <p className="text-[13px] text-slate-700 mt-0">
            Remove {removeRows?.rows.length ?? 0} position{removeRows?.rows.length === 1 ? "" : "s"} from the warehouse? Their warehouse references are retired and
            not reused. Their Gate Log records are archived with them (kept, and a manager can restore them). Shipments are not affected.
          </p>
          {removeStamped > 0 &&
            (manager ? (
              <>
                <p className="text-xs text-amber-700 mb-1.5">
                  {removeStamped} of them {removeStamped === 1 ? "has" : "have"} gate stamps — give a reason; it is logged on the archived record.
                </p>
                <Input.TextArea
                  ref={reasonFocus.ref}
                  autoSize={{ minRows: 2, maxRows: 5 }}
                  placeholder="Reason (required)"
                  value={removeReason}
                  onChange={(e) => setRemoveReason(e.target.value)}
                />
              </>
            ) : (
              <p className="text-xs text-amber-700 mb-0">
                {removeStamped} of them {removeStamped === 1 ? "has" : "have"} gate stamps — only a manager can remove {removeStamped === 1 ? "it" : "them"}; {removeStamped === 1 ? "it stays" : "they stay"}.
              </p>
            ))}
        </Modal>
      </div>
      {help}
    </div>
  );
};

type NewPositionValues = controllers.WarehousePositionCreateRequest;

type Source = "job" | "quote" | "blank" | ImportMode;

// Quote → warehouse value mappings (the same values a job would carry).
const FREIGHT_MODE: Record<string, string> = { Air: "Air Freight", "Sea FCL": "Sea Freight", "Sea LCL": "Sea Freight", "Sea Break Bulk": "Sea Break Bulk", Rail: "Rail Freight", Road: "Road Freight" };
const LOAD_TYPE: Record<string, string> = { "Sea FCL": "Full Load", "Sea LCL": "Consolidation" };
const packageType = (t: string | undefined): string => (t === "Pallets" ? "Pallet(s)" : (t ?? ""));

type ShipmentItem = interfaces.ShipmentItem;

// Values a new position takes over from a shipment job — a copy only, nothing stays linked.
// The person in charge comes along only when it is a user's e-mail (the API takes nothing else).
const fromShipment = (sh: ShipmentItem, users: readonly PickableUser[]): Partial<NewPositionValues> => ({
  customer: sh.customer || undefined,
  customerRef: sh.customerReference || undefined,
  customerContact: sh.customerPic || undefined,
  handling: sh.tradeDirection === "Export" ? "Export" : sh.tradeDirection === "Domestic" ? "Domestic" : "Import",
  freightMode: sh.freightMode || undefined,
  loadType: sh.loadType || undefined,
  commodity: sh.cargoDescription || undefined,
  packing: sh.typeOfPackages || undefined,
  ...copiedFromJob(sh),
  shipmentOwner: userByEmail(sh.personInCharge, users)?.email || undefined,
  customsStatus: asGateCustomsStatus(sh.customsStatus),
  jobNumber: sh.jobNumber || undefined,
  pol: sh.pol || undefined,
  pod: sh.pod || undefined,
  etd: sh.estimatedDeparture || undefined,
  eta: sh.estimatedArrival || undefined,
  vessel: sh.vessel || undefined,
  voyage: sh.voyage || undefined,
  containerNumber: sh.containerNumber || undefined,
  sealNumber: sh.sealNumber || undefined,
  bookingNumber: sh.bookingNumber || undefined,
  hblNumber: sh.houseBolNumber || undefined,
  mblNumber: sh.masterBolNumber || undefined,
});

// Values a new position takes over from a sales quote — a copy only, nothing stays linked.
const fromQuote = (d: SalesQuoteData): Partial<NewPositionValues> => {
  const packages = d.packages ?? [];
  const pieces = packages.reduce((t, p) => t + (Number(p.qty) || 0), 0);
  const lineWeight = packages.reduce((t, p) => t + (Number(p.qty) || 0) * (Number(p.weight) || 0), 0);
  return {
    customer: d.customerName || undefined,
    customerContact: d.customerContact || undefined,
    handling: d.direction === "Export" ? "Export" : "Import",
    freightMode: FREIGHT_MODE[d.serviceType ?? ""],
    loadType: LOAD_TYPE[d.serviceType ?? ""],
    commodity: d.commodity || undefined,
    packing: packageType(packages[0]?.type) || undefined,
    colli: pieces,
    weightKg: Math.round(lineWeight || Number(d.weight) || 0),
    measureCbm: Number(d.cbm) || 0,
  };
};

// "Create new" — a new warehouse position, created straight away (no form to fill in):
// blank, or with values copied from a job or a quote. It gets its own WCZ reference and is
// never paired with Shipments or Sales; everything else is filled in on its detail page.
// "Import from Shipments / Master Jobs" instead makes one position per checked shipment,
// linked to it (an already imported shipment keeps its position).
// Shipments sent per import request (the server takes up to 200).
const IMPORT_CHUNK = 100;
type ImportResult = interfaces.WarehouseImportResult;

const NewPositionModal = ({ open, onClose, tasks }: { open: boolean; onClose: () => void; tasks: WarehouseTask[] }) => {
  const { importShipments: importBatch } = useWarehouse();
  const [results, setResults] = useState<ImportResult[] | null>(null);
  const router = useRouter();
  const toast = useToast();
  const [saving, setSaving] = useState<Source | null>(null);
  // Opens on the import, which links the position to its shipment; a copy stays separate (user council W19).
  const [source, setSource] = useState<Exclude<Source, "blank">>("shipments");
  const [jobId, setJobId] = useState("");
  const [quoteNumber, setQuoteNumber] = useState("");
  const [jobQuery, setJobQuery] = useState("");
  const [importIds, setImportIds] = useState<string[]>([]);
  const inWarehouse = useMemo(() => new Set(tasks.flatMap((t) => (t.shipmentId ? [t.shipmentId] : []))), [tasks]);
  const importing = source === "shipments" || source === "masters";
  const debouncedJobQuery = useDebounced(jobQuery.trim(), 300);

  const { data: jobData, isFetching: jobsLoading } = useCopyJobSearch(debouncedJobQuery, open && source === "job");
  const { data: quoteData, isFetching: quotesLoading } = useCopyQuotes(open && source === "quote");
  const createPosition = useCreatePosition();
  const { users } = useUsers();
  const quotes = useMemo(() => (quoteData?.data ?? []).map(toSalesQuote), [quoteData]);

  useEffect(() => {
    if (!open) return;
    setSource("shipments");
    setJobId("");
    setQuoteNumber("");
    setJobQuery("");
    setImportIds([]);
    setResults(null);
  }, [open]);

  const changeSource = (v: Exclude<Source, "blank">) => {
    setSource(v);
    setImportIds([]);
    setResults(null);
  };

  // One request per chunk: each shipment gets its position and gate record together on the server,
  // and comes back created / already in the warehouse / failed with the reason.
  const importShipments = async () => {
    setSaving(source);
    const ids = [...importIds];
    const all: ImportResult[] = [];
    for (let i = 0; i < ids.length; i += IMPORT_CHUNK) {
      const chunk = ids.slice(i, i + IMPORT_CHUNK);
      try {
        all.push(...(await importBatch(chunk)).results);
      } catch (e) {
        const reason = errorMessage(e, "The import request failed");
        all.push(...chunk.map((shipmentId) => ({ shipmentId, jobNumber: "", outcome: "failed" as const, taskId: null, ref: "", movementId: null, reason })));
      }
    }
    setSaving(null);
    const created = all.filter((r) => r.outcome === "created").length;
    const already = all.filter((r) => r.outcome === "already").length;
    const failed = all.filter((r) => r.outcome === "failed");
    if (!failed.length && !already) {
      toast.success(`${created} shipment${created === 1 ? "" : "s"} imported to the warehouse`);
      onClose();
      return;
    }
    // Show what happened to each one; the failed ones stay ticked to try again.
    setResults(all);
    setImportIds(failed.map((r) => r.shipmentId));
    if (created) toast.success(`${created} shipment${created === 1 ? "" : "s"} imported to the warehouse`);
    if (failed.length) toast.error(`${failed.length} shipment${failed.length === 1 ? "" : "s"} could not be imported — see the list`);
  };

  const create = async (from: Source) => {
    let values: NewPositionValues = {};
    if (from === "job") {
      const sh = jobData?.data.find((x) => x.id === jobId);
      if (sh) values = fromShipment(sh, users);
    } else if (from === "quote") {
      const q = quotes.find((x) => x.quoteNumber === quoteNumber);
      if (q) values = fromQuote(q.data);
    }
    setSaving(from);
    try {
      // Fields left undefined are not sent (JSON drops them).
      const { task, movement } = await createPosition.mutateAsync(values);
      toast.success(`Position ${task.taskId} created`);
      onClose();
      // Straight to the new position's one page, its Gate Log job.
      router.push(`/warehouse/gate-log/${movement.id}`);
    } catch (e) {
      toast.error(errorMessage(e, "Failed to create the position"));
    } finally {
      setSaving(null);
    }
  };

  return (
    <Modal
      open={open}
      title="Create new warehouse position"
      onCancel={onClose}
      width={importing ? 960 : 800}
      destroyOnHidden
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Tooltip title="A position with nothing filled in — not linked to any shipment">
            <Button onClick={() => create("blank")} loading={saving === "blank"} disabled={!!saving && saving !== "blank"}>
              Create blank
            </Button>
          </Tooltip>
          {importing ? (
            <Button
              type="primary"
              loading={saving === source}
              disabled={!importIds.length || (!!saving && saving !== source)}
              onClick={importShipments}
            >
              {importIds.length ? `Import ${importIds.length} shipment${importIds.length === 1 ? "" : "s"}` : "Import"}
            </Button>
          ) : (
            <Button
              type="primary"
              loading={saving === source}
              disabled={(source === "job" ? !jobId : !quoteNumber) || (!!saving && saving !== source)}
              onClick={() => create(source)}
            >
              {source === "job" ? "Create from job" : "Create from quote"}
            </Button>
          )}
        </div>
      }
    >
      <p className={`${HINT} mb-4`}>
        {importing
          ? "Each checked shipment becomes its own warehouse position with a WCZ reference, linked to the shipment: gate-in and release update the shipment's warehouse dates."
          : "Would you like to copy data from a job or a quote? The values are only copied — the new warehouse position gets its own WCZ reference and stays separate from Shipments and Sales."}
      </p>
      <Segmented
        block
        className="mb-4"
        value={source}
        onChange={(v) => changeSource(v as Exclude<Source, "blank">)}
        options={[
          { label: "Import from Shipments", value: "shipments" },
          { label: "Import from Master Jobs", value: "masters" },
          { label: `Copy from ${TERMS.jobNo} (unlinked)`, value: "job" },
          { label: "Copy from quote", value: "quote" },
        ]}
      />
      {importing ? (
        <>
          {results && <ImportResults results={results} />}
          <ShipmentImportPicker
            key={source}
            mode={source}
            inWarehouse={inWarehouse}
            selected={importIds}
            onChange={setImportIds}
            results={results ? Object.fromEntries(results.map((r) => [r.shipmentId, r])) : undefined}
          />
        </>
      ) : source === "job" ? (
        <>
          <label className={`block ${LABEL_TEXT} mb-1`}>Copy from {TERMS.jobNo}</label>
          <Select
            showSearch
            allowClear
            filterOption={false}
            className="w-full"
            placeholder="Search by job no., customer, shipper…"
            value={jobId || undefined}
            onChange={(v) => setJobId(v ?? "")}
            onSearch={setJobQuery}
            notFoundContent={jobsLoading ? <Spin size="small" /> : "No jobs found"}
            options={(jobData?.data ?? []).map((sh) => ({
              value: sh.id,
              label: sh.customer ? `${sh.jobNumber || sh.id} — ${sh.customer}` : sh.jobNumber || sh.id,
            }))}
          />
          {jobId && inWarehouse.has(jobId) && (
            <p className="text-xs text-amber-700 mt-2 mb-0">
              This shipment is already in the warehouse as a linked position. A copy makes a separate position that is not linked to it.
            </p>
          )}
        </>
      ) : (
        <>
          <label className={`block ${LABEL_TEXT} mb-1`}>Copy from Quote Number</label>
          <Select
            showSearch
            allowClear
            className="w-full"
            placeholder="Search or select…"
            optionFilterProp="label"
            value={quoteNumber || undefined}
            onChange={(v) => setQuoteNumber(v ?? "")}
            notFoundContent={quotesLoading ? <Spin size="small" /> : "No quotes found"}
            options={quotes.map((q) => ({
              value: q.quoteNumber,
              label: q.data.customerName ? `${q.quoteNumber} — ${q.data.customerName}` : q.quoteNumber,
            }))}
          />
        </>
      )}
    </Modal>
  );
};

// What happened to each shipment of the last import: created, already in the warehouse, or failed.
function ImportResults({ results }: { results: ImportResult[] }) {
  const count = (o: ImportResult["outcome"]) => results.filter((r) => r.outcome === o).length;
  return (
    <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <div className="text-xs font-semibold text-slate-700 mb-1.5">
        Last import: {count("created")} created · {count("already")} already in the warehouse · {count("failed")} failed
      </div>
      <ul className="m-0 p-0 list-none max-h-[140px] overflow-y-auto">
        {results
          .filter((r) => r.outcome !== "created")
          .map((r) => (
            <li key={r.shipmentId} className="flex items-baseline gap-2 py-0.5 text-xs">
              <ImportOutcomeTag result={r} />
              <span className="font-medium text-slate-900">{r.jobNumber || r.shipmentId}</span>
              {r.outcome === "failed" && <span className="text-red-600 break-words">{r.reason}</span>}
            </li>
          ))}
      </ul>
    </div>
  );
}
