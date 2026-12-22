"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button, Tooltip } from "antd";
import { LeftOutlined, PlusOutlined, RightOutlined } from "@ant-design/icons";
import { AppGrid, type AppGridColumn } from "@/components/AppGrid";
import { LoadFailed } from "@/components/LoadFailed";
import {
  useDockSlots,
  useEquipment,
  useStaff,
  useWarehouseContainers,
  type DockSlot,
  type Equipment,
  type StaffMember,
  type WarehouseContainer,
} from "@/hooks/useWarehouseRecords";
import { useGateLog, type GateMovement } from "@/hooks/useGateLog";
import { useToast } from "@/lib/toast";
import { useAuth } from "@/lib/auth/AuthContext";
import { isSlimScope, SLIM_HIDDEN_DOCK_SUBS, slimSub, slimTabs } from "@/app/warehouse/_lib/slimScope";
import type { interfaces } from "@/lib/api/client";
import { EQUIPMENT_TYPES } from "@/app/warehouse/_lib/containerPlan";
import { TERMS, directionOf } from "@/app/warehouse/_lib/glossary";
import { useUrlParam } from "@/hooks/useUrlParam";
import { useWarehouseSettings } from "@/hooks/useWarehouseSettings";
import { Card, ExpiryTag, Kpi, RecordFormModal, StatusTag, SubTabs, daysUntil, dim, type FieldDef } from "./shared";
import { addDays, businessToday } from "@/lib/date";
import { dayParamOf } from "@/app/warehouse/_lib/urlDay";
import { dockDayRefusal, dockHolidayName } from "@/app/warehouse/_lib/dockDays";
import type { Tone } from "@/components/Badge";
import { BTN, BTN_PRIMARY, HINT, LINK, REF } from "@/styles/ui";

type Sub = "schedule" | "yard" | "resources";

// Used until Warehouse settings load (the same defaults as the server). The grid then shows the
// docks and opening hours set there, which the dock-utilisation KPI also measures against.
const DEFAULT_DOCKS = ["Dock 1", "Dock 2", "Dock 3", "Dock 4"];
const DEFAULT_OPENS = "06:00";
const DEFAULT_CLOSES = "19:00";
const SLOT_STATUSES = ["Booked", "In progress", "Completed", "Overdue", "Cancelled"];
const SLOT_TONES: Record<string, Tone> = { Completed: "g", "In progress": "a", Booked: "", Overdue: "r", Cancelled: "" };
const SLOT_CELL: Record<string, string> = {
  Completed: "bg-emerald-50 border-emerald-200",
  "In progress": "bg-amber-50 border-amber-200",
  Booked: "bg-indigo-50 border-indigo-200",
  Overdue: "bg-red-50 border-red-200",
};
const YARD_STATUSES = ["On site", "Return due", "Gate-out today", "Overdue return"];
const YARD_TONES: Record<string, Tone> = { "On site": "", "Return due": "a", "Gate-out today": "b", "Overdue return": "r" };
const EQUIPMENT_STATUSES = ["Available", "In use", "Maintenance"];
const EQUIPMENT_TONES: Record<string, Tone> = { Available: "g", "In use": "b", Maintenance: "r" };
const STAFF_TONES: Record<string, Tone> = { "On shift": "g", Booked: "b" };
const DIRECTION_TONES: Record<string, Tone> = { IN: "b", OUT: "i" };
// A toolbar toggle: a plain button, indigo while it is on.
const toggleBtn = (on: boolean) => (on ? `${BTN} !border-indigo-500 !bg-indigo-50 !text-indigo-700` : BTN);

const pad = (n: number) => String(n).padStart(2, "0");
// Slot dates are days on the warehouse's calendar (Prague), not the device's.
const shiftDate = (iso: string, days: number) => addDays(iso, days);
const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

const SUBS = ["schedule", "yard", "resources"] as const satisfies readonly Sub[];

export function DockYardTab() {
  const [chosen, setSub] = useUrlParam<Sub>("sub", SUBS, "schedule");
  // The slim scope (Owl Council 2, M7): a company's own people have no labour and equipment roster.
  const { user } = useAuth();
  const tabs = slimTabs<{ key: Sub; label: string }>(
    [
      { key: "schedule", label: "Dock Schedule" },
      { key: "yard", label: "Yard / Container Park" },
      { key: "resources", label: "Labour & Equipment" },
    ],
    SLIM_HIDDEN_DOCK_SUBS,
    isSlimScope(user),
  );
  const sub = slimSub(chosen, tabs);
  return (
    <div className="flex flex-col gap-5">
      <SubTabs tabs={tabs} active={sub} onChange={setSub} />
      {sub === "schedule" && <DockSchedule />}
      {sub === "yard" && <YardPark />}
      {sub === "resources" && <Resources />}
    </div>
  );
}

// ---------- Dock schedule ----------

const DURATIONS = [30, 60, 90, 120];
const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h! * 60 + m! : NaN;
};

type HourGrid = { hours: string[]; min: number; max: number };

/** The whole hours from opening to closing ("06:00"–"19:00" → 06 … 18). */
function hourGrid(opensAt: string, closesAt: string): HourGrid {
  let open = toMin(opensAt);
  let close = toMin(closesAt);
  if (!Number.isFinite(open) || !Number.isFinite(close) || close <= open) {
    open = toMin(DEFAULT_OPENS);
    close = toMin(DEFAULT_CLOSES);
  }
  const first = Math.floor(open / 60);
  const last = Math.max(first, Math.ceil(close / 60) - 1);
  const hours = Array.from({ length: last - first + 1 }, (_, i) => pad(first + i));
  return { hours, min: first * 60, max: (last + 1) * 60 };
}

type Placed = { slot: DockSlot; col: number; span: number; lane: number };

/**
 * Where each slot of one dock goes on the hour grid: from the hour it starts over every hour it
 * runs into, in lanes so slots sharing an hour (e.g. 08:00–08:30 and 08:30–09:00) sit one under
 * the other. Cancelled slots free the door and are left off the grid (they stay in the list).
 */
function placeSlots(slots: DockSlot[], { min: HOUR_MIN, max: HOUR_MAX }: HourGrid): { placed: Placed[]; lanes: number } {
  const placed: Placed[] = [];
  const laneEnds: number[] = [];
  for (const slot of [...slots].sort((a, b) => a.time.localeCompare(b.time))) {
    const start = toMin(slot.time);
    if (!Number.isFinite(start) || start >= HOUR_MAX) continue;
    const end = Math.min(HOUR_MAX, start + (slot.durationMin || 60));
    if (end <= HOUR_MIN) continue;
    const first = Math.floor((Math.max(start, HOUR_MIN) - HOUR_MIN) / 60);
    const last = Math.ceil((end - HOUR_MIN) / 60) - 1;
    let lane = laneEnds.findIndex((e) => e <= first);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = last + 1;
    placed.push({ slot, col: first, span: Math.max(1, last - first + 1), lane });
  }
  return { placed, lanes: Math.max(1, laneEnds.length) };
}

const slotDirection = (m: GateMovement) => (m.visit === "výdej" ? "OUT" : "IN");
const positionLabel = (m: Pick<GateMovement, "positionRef" | "gateRef" | "customer" | "visit">) =>
  `${m.positionRef || m.gateRef} · ${m.customer || "—"} · ${directionOf(m)}`;

type SlotForm = Omit<interfaces.WarehouseDockSlotInput, "durationMin"> & { durationMin?: string };

function DockSchedule() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const toast = useToast();
  const { items, isLoading, loadError, retry, create, update, remove, isSaving } = useDockSlots();
  const { movements, isLoading: movementsLoading } = useGateLog();
  // The day is in the address (?day=, today left out), so it survives Back and refresh.
  const date = dayParamOf(searchParams.get("day"), businessToday());
  const setDate = (next: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next === businessToday()) params.delete("day");
    else params.set("day", next);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  const [editing, setEditing] = useState<{ slot?: DockSlot; preset?: Partial<interfaces.WarehouseDockSlotInput> } | null>(null);
  const daySlots = useMemo(() => items.filter((s) => s.date === date).sort((a, b) => a.time.localeCompare(b.time)), [items, date]);
  // A Czech public holiday: the docks do not work, so the day offers no booking (the server refuses one).
  const holiday = dockHolidayName(date);
  // The docks and hours from Warehouse settings, and any other door name used on this day.
  const { settings } = useWarehouseSettings();
  const setDocks = settings?.docks.docks.length ? settings.docks.docks : DEFAULT_DOCKS;
  const grid = useMemo(
    () => hourGrid(settings?.docks.opensAt ?? DEFAULT_OPENS, settings?.docks.closesAt ?? DEFAULT_CLOSES),
    [settings?.docks.opensAt, settings?.docks.closesAt],
  );
  const HOURS = grid.hours;
  const docks = useMemo(
    () => [...setDocks, ...[...new Set(daySlots.map((s) => s.dock))].filter((d) => d && !setDocks.includes(d)).sort()],
    [daySlots, setDocks],
  );
  const byId = useMemo(() => new Map(movements.map((m) => [m.id, m])), [movements]);

  const presetFor = useCallback(
    (m: GateMovement, extra: Partial<interfaces.WarehouseDockSlotInput> = {}): Partial<interfaces.WarehouseDockSlotInput> => ({
      movementId: m.id,
      date,
      direction: slotDirection(m),
      reference: m.positionRef || m.gateRef,
      party: m.customer,
      vehicle: m.plate,
      status: "Booked",
      durationMin: 60,
      ...extra,
    }),
    [date],
  );

  // ?book=<movement id> (from the gate job): the booking form for that position.
  const book = searchParams.get("book");
  // Each link is handled once (the URL loses ?book= right after).
  const handledBook = useRef<string | null>(null);
  useEffect(() => {
    if (!book || movementsLoading || handledBook.current === book) return;
    handledBook.current = book;
    const m = byId.get(book);
    if (m) setEditing({ preset: presetFor(m) });
    else toast.warning("That position is not in the Gate Log (archived?) — pick it in the form");
    const params = new URLSearchParams(searchParams.toString());
    params.delete("book");
    router.replace(params.toString() ? `${pathname}?${params}` : pathname, { scroll: false });
  }, [book, movementsLoading, byId, presetFor, toast, searchParams, router, pathname]);

  const legacy = !!editing?.slot && !editing.slot.movementId;
  const positionOptions = useMemo(() => {
    const opts = movements.map((m) => ({ value: m.id, label: positionLabel(m) }));
    // A slot's position that is no longer in the Gate Log (archived) keeps its label. The server finds no
    // position to take the customer from then, so the slot's own party (the position's customer) names it (WHC-1597).
    const s = editing?.slot;
    if (s?.movementId && !byId.has(s.movementId)) opts.unshift({ value: s.movementId, label: `${s.positionRef || s.reference} · ${s.customer || s.party || "—"} · archived` });
    return opts;
  }, [movements, byId, editing]);
  const durationOptions = useMemo(() => {
    const d = editing?.slot?.durationMin;
    return [...new Set([...DURATIONS, ...(d ? [d] : [])])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: `${n} min` }));
  }, [editing]);

  const fields: FieldDef[] = [
    {
      name: "movementId",
      label: "Position",
      type: "select",
      options: positionOptions,
      required: !legacy,
      full: true,
      placeholder: legacy ? "Booked before slots were linked — pick its position" : "WCZ… · customer · direction",
    },
    // A slot already on a holiday keeps its day (it can still be closed); none is booked or moved onto one.
    { name: "date", label: "Date", type: "date", required: true, validate: (v) => (v === editing?.slot?.date ? null : dockDayRefusal(v)) },
    { name: "time", label: "Time", type: "time", required: true },
    { name: "durationMin", label: "Duration", type: "select", options: durationOptions, required: true },
    { name: "dock", label: "Dock", type: "select", options: docks, required: true },
    { name: "direction", label: "Direction", type: "select", options: ["IN", "OUT"], required: true },
    { name: "status", label: "Status", type: "select", options: SLOT_STATUSES },
    { name: "reference", label: "Reference", placeholder: "WCZ… (from the position)" },
    { name: "party", label: "Party", placeholder: "Customer (from the position)" },
    { name: "vehicle", label: "Vehicle", placeholder: TERMS.plate },
    { name: "note", label: "Note", type: "textarea" },
  ];

  // The form works with the duration as text (a select); the API takes minutes.
  const initial = useMemo<Partial<SlotForm> | undefined>(() => {
    const v = editing?.slot ?? editing?.preset;
    if (!v) return undefined;
    return { ...v, movementId: v.movementId ?? undefined, durationMin: v.durationMin ? String(v.durationMin) : "60" };
  }, [editing]);
  const toInput = (v: SlotForm): interfaces.WarehouseDockSlotInput => ({ ...v, movementId: v.movementId || null, durationMin: Number(v.durationMin) || 60 });

  const gateLink = (s: DockSlot) =>
    s.movementId ? (
      <Link href={`/warehouse/gate-log/${s.movementId}`} onClick={(e) => e.stopPropagation()} className={`${LINK} ${REF} font-bold`}>
        {s.positionRef || s.reference || "Position"}
      </Link>
    ) : s.reference ? (
      <span className={`${REF} font-bold text-slate-700`}>{s.reference}</span>
    ) : (
      dim("")
    );

  const columns: AppGridColumn<DockSlot>[] = [
    { key: "time", title: "Time", width: 110, text: (s) => `${s.time}${s.end ? `–${s.end}` : ""}`, render: (_, s) => <span className="tabular-nums text-slate-700">{s.time}{s.end ? `–${s.end}` : ""}</span> },
    { key: "dock", title: "Dock", width: 100, text: (s) => s.dock, filterOptions: docks, render: (_, s) => dim(s.dock) },
    { key: "direction", title: "Direction", width: 100, text: (s) => s.direction, filterOptions: ["IN", "OUT"], render: (_, s) => <StatusTag value={s.direction} tones={DIRECTION_TONES} /> },
    { key: "reference", title: "Position", width: 170, text: (s) => s.positionRef || s.reference, render: (_, s) => gateLink(s) },
    { key: "party", title: "Party", width: 180, text: (s) => s.party, render: (_, s) => dim(s.party) },
    { key: "vehicle", title: "Vehicle", width: 120, text: (s) => s.vehicle, render: (_, s) => dim(s.vehicle) },
    { key: "status", title: "Status", width: 120, text: (s) => s.status, filterOptions: SLOT_STATUSES, render: (_, s) => <StatusTag value={s.status} tones={SLOT_TONES} /> },
  ];

  const gridCols = `80px repeat(${HOURS.length}, minmax(0, 1fr))`;

  return (
    <>
      <Card
        title={longDate(date)}
        extra={
          <>
            <Button size="small" icon={<LeftOutlined />} onClick={() => setDate(shiftDate(date, -1))} aria-label="Previous day" />
            <Button size="small" onClick={() => setDate(businessToday())}>
              Today
            </Button>
            <Button size="small" icon={<RightOutlined />} onClick={() => setDate(shiftDate(date, 1))} aria-label="Next day" />
            <Button
              size="small"
              type="primary"
              icon={<PlusOutlined />}
              disabled={!!holiday}
              onClick={() => setEditing({ preset: { date, direction: "IN", status: "Booked", durationMin: 60 } })}
            >
              Book slot
            </Button>
          </>
        }
      >
        {holiday && <p className={`mt-0 mb-2 ${HINT}`}>{holiday} — a Czech public holiday: the docks do not work, so no slot can be booked.</p>}
        <div className="overflow-x-auto">
          <div className="min-w-[860px]">
            <div className="grid gap-1 mb-1" style={{ gridTemplateColumns: gridCols }}>
              <div />
              {HOURS.map((h) => (
                <div key={h} className="text-[11px] text-slate-500 text-center">
                  {h}:00
                </div>
              ))}
            </div>
            {docks.map((dock) => {
              const { placed, lanes } = placeSlots(daySlots.filter((s) => s.dock === dock && s.status !== "Cancelled"), grid);
              return (
                <div
                  key={dock}
                  className="grid gap-1 mb-1"
                  style={{ gridTemplateColumns: gridCols, gridTemplateRows: `repeat(${lanes}, minmax(36px, auto))` }}
                >
                  <div className="text-xs font-semibold text-slate-700 self-center" style={{ gridRow: `1 / span ${lanes}` }}>
                    {dock}
                  </div>
                  {HOURS.map((h, i) =>
                    holiday ? (
                      <div
                        key={h}
                        aria-hidden
                        style={{ gridColumn: i + 2, gridRow: `1 / span ${lanes}` }}
                        className="rounded-md border border-slate-200 bg-slate-100"
                      />
                    ) : (
                      <button
                        key={h}
                        type="button"
                        aria-label={`Book ${dock} at ${h}:00`}
                        onClick={() => setEditing({ preset: { date, time: `${h}:00`, dock, direction: "IN", status: "Booked", durationMin: 60 } })}
                        style={{ gridColumn: i + 2, gridRow: `1 / span ${lanes}` }}
                        className="rounded-md border border-dashed border-slate-200 bg-slate-50/60 hover:border-indigo-300 hover:bg-indigo-50/40 cursor-pointer"
                      />
                    ),
                  )}
                  {placed.map(({ slot: s, col, span, lane }) => (
                    <Tooltip key={s.id} title={`${s.time}–${s.end || "?"} · ${s.positionRef || s.reference || "—"} · ${s.party || "—"} · ${s.status}`}>
                      <button
                        type="button"
                        onClick={() => setEditing({ slot: s })}
                        style={{ gridColumn: `${col + 2} / span ${span}`, gridRow: lane + 1 }}
                        className={`relative z-[1] text-left border rounded-md px-1.5 py-1 overflow-hidden cursor-pointer ${SLOT_CELL[s.status] ?? SLOT_CELL.Booked}`}
                      >
                        <div className="text-[10px] font-semibold leading-tight text-slate-900 truncate">
                          {s.direction} {s.time}–{s.end}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">{s.positionRef || s.reference || s.party || "—"}</div>
                      </button>
                    </Tooltip>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
        <div className="flex flex-wrap gap-4 mt-3 text-xs text-slate-500">
          {SLOT_STATUSES.filter((s) => SLOT_CELL[s]).map((s) => (
            <span key={s} className="inline-flex items-center gap-1.5">
              <i className={`inline-block w-2.5 h-2.5 rounded-sm border ${SLOT_CELL[s]}`} />
              {s}
            </span>
          ))}
          <span>Cancelled slots free the door and are listed below only.</span>
        </div>
      </Card>

      <AppGrid<DockSlot>
        searchPlaceholder="Search position, party, vehicle…"
        columns={columns}
        rows={daySlots}
        rowKey={(s) => s.id}
        loading={isLoading}
        onRowClick={(s) => setEditing({ slot: s })}
        storageKey="warehouse:dock-slots"
        exportFilePrefix={`dock-slots-${date}`}
        emptyText={loadError ? <LoadFailed what="the dock slots" error={loadError} onRetry={retry} /> : "No slots booked for this day."}
        resetKey={date}
      />

      {editing && (
        <RecordFormModal<SlotForm>
          open
          title={editing.slot ? `Slot ${editing.slot.dock} · ${editing.slot.time}${editing.slot.end ? `–${editing.slot.end}` : ""}` : "Book slot"}
          note="A dock door cannot be booked twice for overlapping times. Direction, reference, party and vehicle come from the position."
          fields={fields}
          initial={initial}
          saving={isSaving}
          onCancel={() => setEditing(null)}
          onValuesChange={(changed, set) => {
            if (!("movementId" in changed)) return;
            const m = changed.movementId ? byId.get(changed.movementId) : undefined;
            if (m) set({ direction: slotDirection(m), reference: m.positionRef || m.gateRef, party: m.customer, vehicle: m.plate });
          }}
          onSubmit={(v) => (editing.slot ? update(editing.slot.id, toInput(v)) : create(toInput(v)))}
          onDelete={editing.slot ? () => remove(editing.slot!.id) : undefined}
          okText={editing.slot ? "Save" : "Book slot"}
        />
      )}
    </>
  );
}

// ---------- Yard / container park ----------

type YardFilter = "risk" | "empties" | "";
const YARD_FILTERS = ["risk", "empties"] as const satisfies readonly YardFilter[];

function YardPark() {
  const router = useRouter();
  const { items, isLoading, loadError, retry, create, update, remove, isSaving } = useWarehouseContainers();
  // Kept in the address (?yard=), so it survives Back and refresh.
  const [filter, setFilter] = useUrlParam<YardFilter>("yard", YARD_FILTERS, "");
  const [editing, setEditing] = useState<{ container?: WarehouseContainer } | null>(null);

  // On the yard = gated in and not yet gated out.
  const onYard = useMemo(() => items.filter((c) => c.gatedIn && !c.gatedOut), [items]);
  const atRisk = (c: WarehouseContainer) => {
    const d = daysUntil(c.detentionExpiry);
    return d != null && d <= 2;
  };
  const isEmpty = (c: WarehouseContainer) => /^empty/i.test(c.yardState);
  const rows = onYard.filter((c) => (filter === "risk" ? atRisk(c) : filter === "empties" ? isEmpty(c) : true));

  // A box whose expiry comes from its job's free time shows the job's day, not the one typed here:
  // it is shown read-only and left out of the form, so saving another field doesn't copy the
  // job's day into the typed fallback.
  const expiryFromJob = !!editing?.container?.detentionFromJob;
  const fields: FieldDef[] = [
    ...(editing?.container ? [] : [{ name: "number", label: "Container number", type: "container", required: true, placeholder: "TGHU2205539" } as FieldDef]),
    { name: "carrier", label: "Carrier" },
    { name: "equipment", label: "Type", type: "select", options: EQUIPMENT_TYPES },
    { name: "yardState", label: "State", placeholder: "Full — devanning / Empty …" },
    { name: "gatedIn", label: "Gated in", type: "date", required: true },
    { name: "gatedOut", label: "Gated out", type: "date" },
    ...(expiryFromJob ? [] : [{ name: "detentionExpiry", label: "Detention expiry (the job's free time wins)", type: "date" } as FieldDef]),
    { name: "yardStatus", label: "Status", type: "select", options: YARD_STATUSES },
  ];
  // One object per opening (the form fills itself from it as it opens).
  const initial = useMemo<Partial<interfaces.WarehouseContainerInput>>(() => {
    if (!editing?.container) return { gatedIn: businessToday(), yardStatus: "On site" };
    return editing.container.detentionFromJob ? { ...editing.container, detentionExpiry: undefined } : editing.container;
  }, [editing]);

  const columns: AppGridColumn<WarehouseContainer>[] = [
    { key: "number", title: "Container", width: 160, text: (c) => c.number, render: (_, c) => <span className={`${REF} font-bold text-indigo-600`}>{c.number}</span> },
    { key: "carrier", title: "Carrier", width: 140, text: (c) => c.carrier, render: (_, c) => dim(c.carrier) },
    { key: "equipment", title: "Type", width: 100, text: (c) => c.equipment, filterOptions: EQUIPMENT_TYPES, render: (_, c) => dim(c.equipment) },
    { key: "yardState", title: "State", width: 190, text: (c) => c.yardState, render: (_, c) => dim(c.yardState) },
    { key: "gatedIn", title: "Gated in", width: 110, text: (c) => c.gatedIn, render: (_, c) => dim(c.gatedIn) },
    { key: "detentionExpiry", title: "Detention expiry (empty return due)", width: 250, text: (c) => c.detentionExpiry, render: (_, c) => (
        <span className="inline-flex items-center gap-2">
          <ExpiryTag date={c.detentionExpiry} />
          {c.detentionFromJob && <span className={HINT}>from the job</span>}
        </span>
      ) },
    { key: "daysOnYard", title: "Days on yard", width: 110, align: "right", text: (c) => String(c.daysOnYard ?? ""), render: (_, c) => dim(c.daysOnYard) },
    {
      key: "position",
      title: TERMS.warehouseRef,
      width: 160,
      text: (c) => c.positionRef,
      // Opens the position's Gate Log job (the old position page forwards there too).
      render: (_, c) =>
        c.positionRef && (c.movementId || c.warehouseTaskId) ? (
          <span
            onClick={(e) => {
              e.stopPropagation();
              router.push(c.movementId ? `/warehouse/gate-log/${c.movementId}` : `/warehouse/${c.warehouseTaskId}`);
            }}
            className={`${LINK} ${REF} font-bold cursor-pointer`}
          >
            {c.positionRef}
          </span>
        ) : (
          dim("")
        ),
    },
    { key: "yardStatus", title: "Status", width: 140, text: (c) => c.yardStatus, filterOptions: YARD_STATUSES, render: (_, c) => <StatusTag value={c.yardStatus} tones={YARD_TONES} /> },
  ];

  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <Kpi label="Boxes on yard" value={onYard.length} sub="full + empty" />
        <Kpi label="Detention risk ≤ 2 d" value={onYard.filter(atRisk).length} sub="last free day approaching" tone="red" />
        <Kpi label="Empties to return" value={onYard.filter(isEmpty).length} sub="awaiting drop-off" tone="amber" />
      </div>
      <AppGrid<WarehouseContainer>
        searchPlaceholder="Search container, carrier…"
        actions={
          <>
            <button type="button" className={BTN_PRIMARY} onClick={() => setEditing({})}>
              <PlusOutlined /> Gate-in container
            </button>
            <button type="button" onClick={() => setFilter(filter === "empties" ? "" : "empties")} className={toggleBtn(filter === "empties")}>
              Plan empty returns
            </button>
            <button type="button" onClick={() => setFilter(filter === "risk" ? "" : "risk")} className={toggleBtn(filter === "risk")}>
              Detention risk
            </button>
          </>
        }
        columns={columns}
        rows={rows}
        rowKey={(c) => c.id}
        loading={isLoading}
        onRowClick={(c) => setEditing({ container: c })}
        storageKey="warehouse:yard"
        exportFilePrefix="yard"
        emptyText={loadError ? <LoadFailed what="the containers" error={loadError} onRetry={retry} /> : filter ? "No containers match this filter." : "No containers on the yard."}
        resetKey={filter}
      />
      {editing && (
        <RecordFormModal<interfaces.WarehouseContainerInput>
          open
          title={editing.container ? `Container ${editing.container.number}` : "Gate-in container"}
          fields={fields}
          initial={initial}
          note={
            expiryFromJob && editing.container ? (
              <>
                Detention expiry <ExpiryTag date={editing.container.detentionExpiry} /> comes from the job&apos;s free time: change it on the shipment&apos;s Tracking tab.
              </>
            ) : undefined
          }
          saving={isSaving}
          onCancel={() => setEditing(null)}
          onSubmit={(v) => (editing.container ? update(editing.container.id, v) : create({ direction: "Unloading", ...v }))}
          onDelete={editing.container ? () => remove(editing.container!.id) : undefined}
          okText={editing.container ? "Save" : "Gate in"}
        />
      )}
    </>
  );
}

// ---------- Labour & equipment ----------

function Resources() {
  const staff = useStaff();
  const equipment = useEquipment();
  const [editingStaff, setEditingStaff] = useState<{ item?: StaffMember } | null>(null);
  const [editingEquipment, setEditingEquipment] = useState<{ item?: Equipment } | null>(null);

  const staffColumns: AppGridColumn<StaffMember>[] = [
    { key: "name", title: "Name", width: 160, text: (s) => s.name, render: (_, s) => <span className="font-medium text-slate-900">{s.name}</span> },
    { key: "role", title: "Role", width: 180, text: (s) => s.role, render: (_, s) => dim(s.role) },
    { key: "shift", title: "Shift", width: 130, text: (s) => s.shift, render: (_, s) => dim(s.shift) },
    { key: "area", title: "Area", width: 120, text: (s) => s.area, render: (_, s) => dim(s.area) },
    { key: "status", title: "Status", width: 130, text: (s) => s.status, render: (_, s) => <StatusTag value={s.status} tones={STAFF_TONES} /> },
  ];
  const equipmentColumns: AppGridColumn<Equipment>[] = [
    { key: "code", title: "ID", width: 100, text: (e) => e.code, render: (_, e) => <span className={`${REF} font-bold text-indigo-600`}>{e.code}</span> },
    { key: "kind", title: "Equipment", width: 190, text: (e) => e.kind, render: (_, e) => dim(e.kind) },
    { key: "status", title: "Status", width: 120, text: (e) => e.status, filterOptions: EQUIPMENT_STATUSES, render: (_, e) => <StatusTag value={e.status} tones={EQUIPMENT_TONES} /> },
    { key: "operator", title: "Operator", width: 140, text: (e) => e.operator, render: (_, e) => dim(e.operator) },
    { key: "note", title: "Note", width: 240, text: (e) => e.note, render: (_, e) => dim(e.note) },
  ];

  return (
    <>
      <Card title="Shift roster — today" bodyClassName="p-4">
        <AppGrid<StaffMember>
          searchPlaceholder="Search name, role, area…"
          actions={
            <button type="button" className={BTN_PRIMARY} onClick={() => setEditingStaff({})}>
              <PlusOutlined /> Person
            </button>
          }
          columns={staffColumns}
          rows={staff.items}
          rowKey={(s) => s.id}
          loading={staff.isLoading}
          onRowClick={(s) => setEditingStaff({ item: s })}
          storageKey="warehouse:staff"
          exportFilePrefix="shift-roster"
          emptyText={staff.loadError ? <LoadFailed what="the roster" error={staff.loadError} onRetry={staff.retry} /> : "Nobody on the roster yet."}
        />
      </Card>
      <Card title="Equipment" bodyClassName="p-4">
        <AppGrid<Equipment>
          searchPlaceholder="Search ID, equipment, operator…"
          actions={
            <button type="button" className={BTN_PRIMARY} onClick={() => setEditingEquipment({})}>
              <PlusOutlined /> Equipment
            </button>
          }
          columns={equipmentColumns}
          rows={equipment.items}
          rowKey={(e) => e.id}
          loading={equipment.isLoading}
          onRowClick={(e) => setEditingEquipment({ item: e })}
          storageKey="warehouse:equipment"
          exportFilePrefix="equipment"
          emptyText={equipment.loadError ? <LoadFailed what="the equipment" error={equipment.loadError} onRetry={equipment.retry} /> : "No equipment recorded yet."}
        />
      </Card>

      {editingStaff && (
        <RecordFormModal<interfaces.WarehouseStaffInput>
          open
          title={editingStaff.item ? editingStaff.item.name : "Add to shift roster"}
          fields={[
            { name: "name", label: "Name", required: true },
            { name: "role", label: "Role", placeholder: "Receiving / WR" },
            { name: "shift", label: "Shift", placeholder: "06:00–14:00" },
            { name: "area", label: "Area", placeholder: "Dock 1–2" },
            { name: "status", label: "Status", placeholder: "On shift / Starts 14:00 / Booked" },
          ]}
          initial={editingStaff.item}
          saving={staff.isSaving}
          onCancel={() => setEditingStaff(null)}
          onSubmit={(v) => (editingStaff.item ? staff.update(editingStaff.item.id, v) : staff.create(v))}
          onDelete={editingStaff.item ? () => staff.remove(editingStaff.item!.id) : undefined}
          okText={editingStaff.item ? "Save" : "Add"}
        />
      )}
      {editingEquipment && (
        <RecordFormModal<interfaces.WarehouseEquipmentInput>
          open
          title={editingEquipment.item ? `Equipment ${editingEquipment.item.code}` : "Add equipment"}
          fields={[
            { name: "code", label: "ID", required: true, placeholder: "FL-01" },
            { name: "kind", label: "Equipment", placeholder: "Forklift 2.5 t" },
            { name: "status", label: "Status", type: "select", options: EQUIPMENT_STATUSES },
            { name: "operator", label: "Operator" },
            { name: "note", label: "Note", type: "textarea" },
          ]}
          initial={editingEquipment.item ?? { status: "Available" }}
          saving={equipment.isSaving}
          onCancel={() => setEditingEquipment(null)}
          onSubmit={(v) => (editingEquipment.item ? equipment.update(editingEquipment.item.id, v) : equipment.create(v))}
          onDelete={editingEquipment.item ? () => equipment.remove(editingEquipment.item!.id) : undefined}
          okText={editingEquipment.item ? "Save" : "Add"}
        />
      )}
    </>
  );
}
