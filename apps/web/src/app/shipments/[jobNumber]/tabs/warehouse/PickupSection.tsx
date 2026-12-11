"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Input, Button, Spin } from "antd";
import { useQuery } from "@tanstack/react-query";
import { LockOutlined, PlusOutlined } from "@ant-design/icons";
import type { Messages } from "@/lib/toast";
import { SectionChangedError, useWarehouseSection } from "@/hooks/useWarehouseSection";
import { warehouseTaskKeys } from "@/hooks/warehouseKeys";
import { api, apiErrorMessage } from "@/lib/api";
import { useCanSeeWarehouseConcept } from "@/hooks/useWarehouseMode";
import { RowActionsMenu } from "@/app/shipments/_components/RowActionsMenu";
import { ConfirmModal } from "@/components/ConfirmModal";
import { rowKey } from "@/app/shipments/_lib/rowKey";
import { PickupSection as ConceptPickupSection } from "@/app/warehouse-concept/_components/shipmentPart/PickupSection";
import { BTN_BAR, BTN_BAR_PRIMARY, HINT, KPI_VALUE, LABEL_TEXT, REF } from "@/styles/ui";
import { EMPTY } from "../../_components/detailStyles";
import { TD_CELL, TH_CELL, rowLine } from "./warehouseUi";
import { filledPickupRows, pickupHome } from "./pickupHome";

interface PickupSectionData {
  pin?: string;
  rows?: string;
}

type PickupRow = Record<string, string>;
type PickupField = "haulier" | "licensePlate" | "driver";

const FIELDS: PickupField[] = ["haulier", "licensePlate", "driver"];
const FIELD_NAMES: Record<PickupField, string> = { haulier: "Haulier", licensePlate: "Plate Number", driver: "Driver" };

const emptyRow = (): PickupRow => ({ haulier: "", licensePlate: "", driver: "" });

/** A driver is a name: letters only (any alphabet), with the spaces, hyphens, dots and apostrophes names have. */
const driverInput = (text: string) => text.replace(/[^\p{L}\s'.-]/gu, "");

/**
 * The job's Warehouse tab → Pick-up. A job with a Warehouse Concept position, for a user who may
 * see the Concept, keeps its live pick-up and server-made PIN there (the ones the Concept's gate
 * checks) and shows this normal Warehouse pick-up read-only under it; every other job, and every
 * user who can't see the Concept, keeps the normal one, editable as before (owner decision Q17,
 * user council 20 Nov 2026: per job until the Concept opens).
 */
export function PickupSection({ ownerId, messageApi, reference }: { ownerId: string; messageApi: Messages; /** The job's number, named in the pick-up advice. */ reference: string }) {
  // A superadmin, or anybody of a company switched to Warehouse Concept (Owl Council 2, M6).
  const { allowed: canSeeConcept } = useCanSeeWarehouseConcept();
  // This shipment's positions only; the Concept's screens refresh it with every position change.
  const positions = useQuery({
    queryKey: warehouseTaskKeys.byShipment(ownerId),
    queryFn: () => api.warehouseConcept.warehouseList({ shipmentId: ownerId }),
    enabled: canSeeConcept && !!ownerId,
  });
  const home = pickupHome({ canSeeConcept, isLoading: positions.isLoading, isError: positions.isError, positions: positions.data?.tasks });

  if (home.kind === "checking") {
    return (
      <div className="flex justify-center py-8">
        <Spin />
      </div>
    );
  }
  if (home.kind === "concept") {
    return (
      <div className="flex flex-col gap-5">
        <div className={HINT}>
          {/* Worded for both directions: the gate checks the PIN only when import cargo is collected (mock council S10-6). */}
          This job is Warehouse Concept position <span className={`${REF} text-slate-900`}>{home.positionRef}</span>. When import cargo is collected, the gate
          checks the pick-up and PIN entered here before it releases the cargo. The server makes the PIN (six digits) and shows it once — give it to the haulier.
        </div>
        <ConceptPickupSection ownerId={ownerId} messageApi={messageApi} reference={reference} />
        <BasicPickupView ownerId={ownerId} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {home.checkFailed && (
        <Alert
          type="warning"
          showIcon
          message="Could not check whether this job is a Warehouse Concept position — this is the normal Warehouse's pick-up. Reload the page to check again."
        />
      )}
      <BasicPickupSection ownerId={ownerId} messageApi={messageApi} />
    </div>
  );
}

// The normal Warehouse's pick-up of a job whose live one is the Warehouse Concept's: read-only, so
// nobody enters a pick-up or gives out a PIN the gate never reads (user council W1).
function BasicPickupView({ ownerId }: { ownerId: string }) {
  const { data: sectionData } = useWarehouseSection(ownerId, "pickup");
  const section = (sectionData && typeof sectionData === "object" ? sectionData : {}) as PickupSectionData;
  const rows = filledPickupRows(section.rows);
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-3">
      <div className="flex items-center gap-2 mb-1">
        <span className={LABEL_TEXT}>Normal Warehouse pick-up</span>
        <span className={HINT}>· view only</span>
      </div>
      <div className={`${HINT} mb-2`}>
        The gate does not read this one. The live pick-up and PIN of this job are the Warehouse Concept&apos;s, above.
        {section.pin ? " A PIN was made here earlier: it does not release the cargo — give the haulier the PIN made above." : ""}
      </div>
      {rows.length === 0 ? (
        <div className={`text-[13px] ${EMPTY}`}>Nothing entered here.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] border-collapse table-fixed text-[13px]">
            <thead>
              <tr>
                {FIELDS.map((f) => (
                  <th key={f} className={`${TH_CELL} text-left`}>
                    {FIELD_NAMES[f]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => (
                <tr key={idx} className={rowLine(idx, rows.length)}>
                  {FIELDS.map((f) => (
                    <td key={f} className={`${TD_CELL} text-slate-900 truncate`}>
                      {(row[f] ?? "").trim() || <span className={EMPTY}>—</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// The normal Warehouse's pick-up, editable: the job's PIN (made here) and its rows.
function BasicPickupSection({ ownerId, messageApi }: { ownerId: string; messageApi: Messages }) {
  const { data: sectionData, updatedAt, save, isSaving } = useWarehouseSection(ownerId, "pickup");
  const section = (sectionData && typeof sectionData === "object" ? sectionData : {}) as PickupSectionData;
  // Which saved version each save is made on (SHP-1307): `serverVersionRef` is the one last read (the PIN is
  // made on it), `baseVersionRef` the one the rows being typed were read from. A save on an older one than the
  // server holds is refused, so a colleague's PIN or truck row is never wiped by a page that has not seen it.
  const serverVersionRef = useRef<string | undefined>(undefined);
  const baseVersionRef = useRef<string | undefined>(undefined);
  const latestRowsRef = useRef<string>("[]");
  const latestPinRef = useRef<string>("");
  // The PIN and the rows are saved together (one section): each save sends the other's last value,
  // read from these refs, so a row saved and a PIN made at nearly the same moment keep each other.
  const [pin, setPinState] = useState<string | null>(section.pin || null);
  const pinRef = useRef(pin);
  const setPin = (next: string | null) => {
    pinRef.current = next;
    setPinState(next);
  };
  const savedRowsRef = useRef(section.rows || "[]");
  const [rows, setRowsState] = useState<PickupRow[]>(() => [emptyRow()]);
  const rowsRef = useRef(rows);
  const setRows = (next: PickupRow[]) => {
    rowsRef.current = next;
    setRowsState(next);
  };
  // Changes not saved yet: after a failed save, Save offers to try again.
  const [dirty, setDirtyState] = useState(false);
  const dirtyRef = useRef(false);
  const setDirty = (d: boolean) => {
    dirtyRef.current = d;
    setDirtyState(d);
  };

  // A filled row reads as text; a double-click (or ⋯ > Edit) opens it, and a click anywhere else,
  // Tab out of it or Enter closes it again and saves it, as the remeasured lines do. An empty row
  // stays open to be typed in. `openRef` follows the open rows at once, so a row left by a click
  // and by its focus leaving with it is saved once.
  const [openRows, setOpenRowsState] = useState<Set<string>>(() => new Set());
  const openRef = useRef(openRows);
  const setOpen = (next: Set<string>) => {
    openRef.current = next;
    setOpenRowsState(next);
  };
  const [focus, setFocus] = useState<{ key: string; field: PickupField } | null>(null);

  useEffect(() => {
    const sec = (sectionData && typeof sectionData === "object" ? sectionData : {}) as PickupSectionData;
    if (sec.pin) setPin(sec.pin);
    if (typeof sec.rows === "string") savedRowsRef.current = sec.rows;
    latestRowsRef.current = typeof sec.rows === "string" ? sec.rows : "[]";
    latestPinRef.current = sec.pin || "";
    // A read that started before a save of ours and came back after it is older than what we hold: the
    // versions only move on (they are times, in the one ISO form), or a next save would be refused for nothing.
    const newer = updatedAt !== null && updatedAt >= (serverVersionRef.current ?? "");
    if (newer) serverVersionRef.current = updatedAt;
    // What is being typed, or not saved yet, is not replaced by what the server sends back meanwhile.
    if (dirtyRef.current || openRef.current.size > 0) return;
    if (newer) baseVersionRef.current = updatedAt;
    try {
      const parsed: PickupRow[] = JSON.parse(sec.rows || "[]");
      if (parsed.length > 0) setRows(parsed);
    } catch {
      /* ignore */
    }
  }, [sectionData, updatedAt]);

  // A save of ours moves both versions on: the next save is made on it.
  const saved = (version: string) => {
    serverVersionRef.current = version;
    baseVersionRef.current = version;
  };
  // Someone else saved meanwhile: what they saved is shown, the change not saved is dropped (and said so).
  const showTheirs = () => {
    setDirty(false);
    setOpen(new Set());
    try {
      const parsed: PickupRow[] = JSON.parse(latestRowsRef.current || "[]");
      setRows(parsed.length > 0 ? parsed : [emptyRow()]);
    } catch {
      setRows([emptyRow()]);
    }
    baseVersionRef.current = serverVersionRef.current;
  };

  // Saves one after another, so an earlier save never lands after a later one.
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const persist = (next: PickupRow[]) => {
    chainRef.current = chainRef.current.then(async () => {
      try {
        const json = JSON.stringify(next);
        const res = await save({ pin: pinRef.current || "", rows: json }, baseVersionRef.current);
        saved(res.section.updatedAt);
        savedRowsRef.current = json;
        // nothing typed meanwhile: the rows are as saved
        if (rowsRef.current === next) setDirty(false);
      } catch (e) {
        if (e instanceof SectionChangedError) {
          showTheirs();
          messageApi.error(e.message);
          return;
        }
        messageApi.error(`Failed to save the pick-up details: ${apiErrorMessage(e)}`);
      }
    });
  };
  const persistRef = useRef(persist);
  useEffect(() => {
    persistRef.current = persist;
  });

  const openRow = (key: string, field: PickupField = "haulier") => {
    if (!openRef.current.has(key)) setOpen(new Set(openRef.current).add(key));
    setFocus({ key, field });
  };
  const leaveRow = (key: string) => {
    if (!openRef.current.has(key)) return;
    const next = new Set(openRef.current);
    next.delete(key);
    setOpen(next);
    if (dirtyRef.current) persist(rowsRef.current);
  };
  const leaveAllRef = useRef(() => {});
  useEffect(() => {
    leaveAllRef.current = () => {
      if (openRef.current.size === 0) return;
      setOpen(new Set());
      if (dirtyRef.current) persistRef.current(rowsRef.current);
    };
  });
  const isFilled = (r: PickupRow) => FIELDS.some((f) => (r[f] ?? "").trim());
  const isOpen = (r: PickupRow) => openRows.has(rowKey(r)) || !isFilled(r);
  const anyOpen = openRows.size > 0;
  useEffect(() => {
    if (!anyOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest || target.closest("[data-pickup-open], .ant-tooltip")) return;
      leaveAllRef.current();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [anyOpen]);
  // Leaving the tab (or the page) with a row still open saves it too.
  useEffect(
    () => () => {
      if (dirtyRef.current) persistRef.current(rowsRef.current);
    },
    [],
  );

  // In the rows' queue, with the rows as last saved: a row being left as the button is clicked is
  // saved first, and neither save undoes the other.
  const generatePin = () => {
    const newPin = String(Math.floor(1000 + Math.random() * 9000));
    setPin(newPin);
    chainRef.current = chainRef.current.then(async () => {
      try {
        const res = await save({ pin: newPin, rows: savedRowsRef.current }, serverVersionRef.current);
        // The rows typed meanwhile were made on the version before this PIN: still ours, so still saved.
        if (baseVersionRef.current === serverVersionRef.current) baseVersionRef.current = res.section.updatedAt;
        serverVersionRef.current = res.section.updatedAt;
        messageApi.success("PIN generated");
      } catch (e) {
        // Not kept, so it is not shown as locked: it can be generated again - unless someone else made one meanwhile.
        setPin(e instanceof SectionChangedError ? latestPinRef.current || null : null);
        messageApi.error(`Failed to save the PIN: ${apiErrorMessage(e)}`);
      }
    });
  };

  const update = (key: string, field: PickupField, value: string) => {
    // typing keeps the row open, so it cannot close mid-word
    if (!openRef.current.has(key)) setOpen(new Set(openRef.current).add(key));
    setRows(rowsRef.current.map((r) => (rowKey(r) === key ? { ...r, [field]: field === "driver" ? driverInput(value) : value } : r)));
    setDirty(true);
  };
  // A new row is empty, so nothing is saved until it is filled and left; the cursor goes into it.
  const addRow = () => {
    const row = emptyRow();
    setRows([...rowsRef.current, row]);
    setFocus({ key: rowKey(row), field: "haulier" });
  };
  const deleteRow = (key: string) => {
    const left = rowsRef.current.filter((r) => rowKey(r) !== key);
    const next = left.length > 0 ? left : [emptyRow()];
    setRows(next);
    setOpen(new Set());
    setDirty(true);
    persist(next);
  };
  const [toDelete, setToDelete] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-5">
      {/* The pick-up's PIN: generated once, then locked */}
      <div className="flex items-center gap-4 flex-wrap rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-3">
        <div>
          <div className={LABEL_TEXT}>PIN</div>
          <div className={`${KPI_VALUE} ${REF} tracking-[0.3em] mt-0.5`}>{pin ? pin.split("").join(" ") : "– – – –"}</div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {pin ? (
            <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-700">
              <LockOutlined /> Locked
            </span>
          ) : (
            <Button size="small" type="primary" onClick={generatePin} loading={isSaving} className={BTN_BAR_PRIMARY}>
              Generate PIN
            </Button>
          )}
        </div>
      </div>

      <ConfirmModal
        open={toDelete !== null}
        danger
        title="Delete row?"
        description="The pick-up row is removed and the change is saved."
        confirmLabel="Delete"
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          if (toDelete !== null) deleteRow(toDelete);
          setToDelete(null);
        }}
      />

      <div>
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className={LABEL_TEXT}>Pick-up details</span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={addRow} className={BTN_BAR}>
              <PlusOutlined /> Add row
            </button>
            {/* Rows save as they are left; Save is here only when a save failed, to try again. */}
            {dirty && !anyOpen && !isSaving && (
              <Button size="small" type="primary" onClick={() => persist(rowsRef.current)} className={BTN_BAR_PRIMARY}>
                Save
              </Button>
            )}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse table-fixed text-[13px]">
            <thead>
              <tr>
                <th className={`${TH_CELL} text-left w-[110px]`}>PIN</th>
                {FIELDS.map((f) => (
                  <th key={f} className={`${TH_CELL} text-left`}>
                    {FIELD_NAMES[f]}
                  </th>
                ))}
                <th className={`${TH_CELL} w-[56px]`} />
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => {
                const key = rowKey(row);
                const open = isOpen(row);
                // The PIN belongs to the pick-up, so every row carries it.
                const pinCell = <td className={`${TD_CELL} ${REF} text-slate-900`}>{pin ?? <span className="text-slate-400">—</span>}</td>;
                const actions = (
                  <td className={`${TD_CELL} text-center`}>
                    <RowActionsMenu
                      label={`Row ${idx + 1} actions`}
                      onEdit={open ? undefined : () => openRow(key)}
                      onDelete={rows.length > 1 || isFilled(row) ? () => setToDelete(key) : undefined}
                    />
                  </td>
                );
                if (!open) {
                  return (
                    <tr
                      key={key}
                      className={`${rowLine(idx, rows.length)} cursor-pointer hover:bg-slate-50/60`}
                      // the field double-clicked takes the cursor
                      onDoubleClick={(e) => openRow(key, ((e.target as Element).closest("[data-field]")?.getAttribute("data-field") as PickupField | null) ?? "haulier")}
                      title="Double-click to edit"
                    >
                      {pinCell}
                      {FIELDS.map((f) => (
                        // as tall as an open row's field, so a row keeps its height when it opens
                        <td key={f} data-field={f} className={`${TD_CELL} h-[37px] text-slate-900 truncate`}>
                          {(row[f] ?? "").trim() || <span className={EMPTY}>—</span>}
                        </td>
                      ))}
                      {actions}
                    </tr>
                  );
                }
                return (
                  <tr
                    key={key}
                    data-pickup-open
                    className={rowLine(idx, rows.length)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      (e.target as HTMLElement).blur?.();
                      leaveRow(key);
                    }}
                    // Tab out of the row (or a click on something that takes the focus) leaves it; a
                    // click on nothing in particular is the click-outside handler's.
                    onBlur={(e) => {
                      const next = e.relatedTarget as Node | null;
                      if (next && !e.currentTarget.contains(next)) leaveRow(key);
                    }}
                  >
                    {pinCell}
                    {FIELDS.map((f) => (
                      <td key={f} className={TD_CELL}>
                        <Input
                          size="small"
                          value={row[f] || ""}
                          autoFocus={focus?.key === key && focus.field === f}
                          onChange={(e) => update(key, f, e.target.value)}
                          aria-label={`${FIELD_NAMES[f]} of row ${idx + 1}`}
                        />
                      </td>
                    ))}
                    {actions}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
