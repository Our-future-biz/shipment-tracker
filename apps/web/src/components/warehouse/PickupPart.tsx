"use client";

import { useMemo, useState } from "react";
import { Input, Button, Popconfirm, Select, Space, Spin } from "antd";
import { DeleteOutlined } from "@ant-design/icons";
import type { Messages } from "@/lib/toast";
import { SectionConflictError, sectionSaveError, useGeneratePickupPin, useWarehouseSection } from "@/hooks/useWarehouseSection";
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard";
import { useJobPosition } from "@/hooks/useJobPosition";
import { useImportShipments } from "@/hooks/useWarehouse";
import { apiErrorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/date";
import { splitPickupRows, type PickupRowData } from "@/lib/tripSource";
import { TripMarker } from "@/components/TripMarker";
import { useListKeys } from "@/hooks/useListKeys";
import { Badge } from "@/components/Badge";
import { LoadFailed } from "@/components/LoadFailed";
import { EMPTY, EMPTY_STATE, HINT, KPI_VALUE, LABEL_TEXT, REF, TH } from "@/styles/ui";
import { useAuth } from "@/lib/auth/AuthContext";
import { useWarehouseSettings } from "@/hooks/useWarehouseSettings";
import { pickupAdvice } from "./pickupAdvice";
import { draftAfterSave, draftConflict, rowsText, type PickupDraft } from "./pickupDraft";
import { SavedMeanwhile } from "./SavedMeanwhile";
import { SectionRead } from "./SectionRead";
import { PIN_BY_OPERATIONS, mayMakePin, pinControl } from "./pickupPin";
import { bringInOutcome, mayBringIn, NOT_BROUGHT_IN, PICKUP_NOT_SET_UP } from "./bringIn";

// The PIN and its fields are written by the server only; this page sends the rows. The server
// keeps the PIN hidden: it is shown once, in the answer to "Generate PIN", and afterwards only
// that a PIN is set (`pinCreatedAt`).
interface PickupSectionData {
  pin?: string;
  pinTries?: number;
  pinCreatedAt?: string;
  pinCreatedBy?: string;
  rows?: string;
  /** Who collects the cargo from the warehouse (Test Council S5-02): "customer", "us" or "" while not said. */
  collection?: string;
}

// Who takes the cargo from the warehouse (Test Council S5-02). "Ready for pick-up" asked the customer for
// a haulier and a plate also where we deliver ourselves: the customer's tracking link now says so only
// when this says the customer collects. A Trucking trip planned for the cargo says "we deliver" by itself.
const COLLECTION_OPTIONS = [
  { value: "", label: "Not said yet" },
  { value: "customer", label: "The customer collects (own haulier)" },
  { value: "us", label: "We deliver it" },
];

// Same as the server: the PIN locks after this many wrong tries at the warehouse gate.
const MAX_PIN_TRIES = 3;

const emptyRow = () => ({ haulier: "", licensePlate: "", driver: "" });
const FIELD_NAMES = { haulier: "Haulier", licensePlate: "License Plate", driver: "Driver" } as const;

/** The stored rows split into the ones a Trucking trip filled and the ones people typed. */
function storedRows(sectionData: unknown): { tripRows: PickupRowData[]; ownRows: Record<string, string>[] } {
  const sec = (sectionData && typeof sectionData === "object" ? sectionData : {}) as PickupSectionData;
  try {
    const parsed: PickupRowData[] = JSON.parse(sec.rows || "[]");
    const split = splitPickupRows(Array.isArray(parsed) ? parsed : []);
    const ownRows = split.ownRows as Record<string, string>[];
    return { tripRows: split.tripRows, ownRows: ownRows.length > 0 || split.tripRows.length > 0 ? ownRows : [emptyRow()] };
  } catch {
    return { tripRows: [], ownRows: [emptyRow()] };
  }
}

/**
 * The job's Warehouse tab → Pick-up. A job in the warehouse (a live position) has Warehouse's pick-up: the
 * PIN its gate checks, who collects (the customer's "Ready for pick-up") and the trucks. A job not brought
 * in yet has none: the office roles may bring it in from here, as from Warehouse's Due in list.
 */
export function PickupPart({ shipmentId, messageApi, reference }: { shipmentId: string; messageApi: Messages; /** The job's number, named in the pick-up advice. */ reference: string }) {
  const job = useJobPosition(shipmentId);
  if (job.isLoading) {
    return (
      <div className="flex justify-center py-8">
        <Spin />
      </div>
    );
  }
  // Not read: nothing is said of the pick-up, never "not in the warehouse".
  if (job.isError) return <LoadFailed what="whether this job is in the warehouse" error={apiErrorMessage(job.error)} onRetry={() => void job.reread()} />;
  if (!job.position) return <NotBroughtIn shipmentId={shipmentId} messageApi={messageApi} />;
  return (
    <div className="flex flex-col gap-5">
      <div className={HINT}>
        {/* Worded for both directions: the gate checks the PIN only when import cargo is collected (mock council S10-6). */}
        This job is warehouse position <span className={`${REF} text-slate-900`}>{job.position.taskId}</span>. When import cargo is collected, the gate
        checks the pick-up and PIN entered here before it releases the cargo. The server makes the PIN (six digits) and shows it once — give it to the haulier.
      </div>
      <SectionRead ownerId={shipmentId} section="pickup" what="the pick-up">
        <PickupSection ownerId={shipmentId} messageApi={messageApi} reference={reference} />
      </SectionRead>
    </div>
  );
}

// A job not in the warehouse yet: no pick-up until it is brought in (an expected position before the cargo arrives).
function NotBroughtIn({ shipmentId, messageApi }: { shipmentId: string; messageApi: Messages }) {
  const { user } = useAuth();
  const importShipments = useImportShipments();
  const [busy, setBusy] = useState(false);
  // The positions are read again after it (the import's own refresh): the pick-up then shows here.
  const bringIn = async () => {
    setBusy(true);
    try {
      const told = bringInOutcome((await importShipments([shipmentId])).results.find((r) => r.shipmentId === shipmentId));
      messageApi[told.level](told.text);
    } catch (e) {
      messageApi.error(`${NOT_BROUGHT_IN}: ${apiErrorMessage(e)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`${EMPTY_STATE} flex flex-col items-center gap-3`}>
      <span>{PICKUP_NOT_SET_UP}</span>
      {mayBringIn(user?.role) && (
        <Button type="primary" size="small" loading={busy} onClick={() => void bringIn()}>
          Bring in
        </Button>
      )}
    </div>
  );
}

// Save state shown beside the rows: "Unsaved changes" while edited, "Saved HH:mm" after a save.
function SaveStatus({ dirty, savedAt }: { dirty: boolean; savedAt: Date | null }) {
  if (dirty) return <Badge tone="a">Unsaved changes</Badge>;
  if (!savedAt) return null;
  const hhmm = savedAt.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return <span className="text-[11px] text-emerald-600">Saved {hhmm}</span>;
}

// Warehouse's pick-up of a job in the warehouse: the PIN, who collects, and the trucks.
function PickupSection({ ownerId, messageApi, reference }: { ownerId: string; messageApi: Messages; reference: string }) {
  const { data: sectionData, save, isSaving } = useWarehouseSection(ownerId, "pickup");
  const generate = useGeneratePickupPin(ownerId);
  // Operations make the PIN, and re-make it at any time (Owl Council 2, S8): a lost PIN used to wait
  // for three wrong tries at the gate. Plain users too since 9 Dec 2026; the warehouse account never.
  const { user } = useAuth();
  const mayMake = mayMakePin(user?.role);
  const { settings } = useWarehouseSettings();
  const section = (sectionData && typeof sectionData === "object" ? sectionData : {}) as PickupSectionData;
  // Shown only right after generating it here (the server hides it otherwise), and while it is still the PIN
  // that works: one a colleague made since takes it off.
  const [shownPin, setShownPin] = useState<{ pin: string; createdAt: string } | null>(null);
  const pinSeen = section.pinCreatedAt ?? "";
  const pinSet = !!(section.pin || pinSeen);
  const pin = shownPin && shownPin.createdAt === pinSeen ? shownPin.pin : (section.pin ?? null);
  const locked = pinSet && (section.pinTries ?? 0) >= MAX_PIN_TRIES;
  const control = pinControl({ pinSet, mayMake });
  // Rows a Trucking trip filled ("From trip LCZ…") are read-only here and never sent back: the
  // server keeps them as stored. `rows` are the ones people type.
  // What is stored, read fresh on every refetch (Trucking fills trip rows meanwhile). The user's
  // edit is a draft over it: a refetch never overwrites rows being typed.
  const stored = useMemo(() => storedRows(sectionData), [sectionData]);
  const tripRows = stored.tripRows;
  const [draft, setDraft] = useState<PickupDraft | null>(null);
  const rows = draft?.rows ?? stored.ownRows;
  const dirty = draft !== null;
  const conflict = draftConflict(draft, stored.ownRows);
  // Another tab, page or a reload would drop them: asked first.
  useUnsavedGuard(dirty, "warehouse-pickup");
  const rowKeys = useListKeys(rows.length);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const editRows = (change: (prev: Record<string, string>[]) => Record<string, string>[]) => setDraft((d) => (d ? { ...d, rows: change(d.rows) } : { base: stored.ownRows, rows: change(stored.ownRows) }));

  const copyAdvice = async () => {
    if (!pin) return;
    try {
      await navigator.clipboard.writeText(pickupAdvice({ pin, reference, hours: settings?.docks ?? null, rows: [...tripRows, ...rows].map((r) => ({ haulier: String(r.haulier ?? ""), licensePlate: String(r.licensePlate ?? ""), driver: String(r.driver ?? "") })) }));
      messageApi.success("Pick-up advice copied — paste it into your message to the haulier");
    } catch {
      messageApi.error("Could not copy — select the PIN and copy it by hand");
    }
  };

  // The server makes the PIN (six digits). Operations make a new one at any time; the old one stops working.
  const generatePin = async () => {
    try {
      const res = await generate.mutateAsync(pinSeen);
      const made = (res.section.data ?? {}) as PickupSectionData;
      setShownPin(res.pin ? { pin: res.pin, createdAt: made.pinCreatedAt ?? "" } : null);
      messageApi.success(locked ? "New PIN generated — give it to the haulier now (it is not shown again)" : "PIN generated — give it to the haulier now (it is not shown again)");
    } catch (e) {
      // A colleague made one meanwhile: it is shown as set now, with New PIN and its question.
      if (e instanceof SectionConflictError) messageApi.warning(e.message);
      else messageApi.error(`Failed to generate the PIN: ${apiErrorMessage(e)}`);
    }
  };

  const update = (idx: number, field: string, value: string) => editRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
  const addRow = () => editRows((prev) => [...prev, emptyRow()]);
  const deleteRow = (idx: number) => {
    rowKeys.remove(idx);
    editRows((prev) => prev.filter((_, i) => i !== idx));
  };
  const handleSave = async () => {
    if (!draft) return;
    const sent = draft.rows;
    try {
      await save({ data: { rows: JSON.stringify(sent) }, expected: JSON.stringify(draft.base) });
      setDraft((d) => draftAfterSave(d, sent));
      setSavedAt(new Date());
      messageApi.success("Saved");
    } catch (e) {
      if (e instanceof SectionConflictError) messageApi.warning(sectionSaveError(e));
      else messageApi.error(`Failed to save: ${apiErrorMessage(e)}`);
    }
  };
  // Who collects is saved at once and alone: the rows stay as stored, and one being typed stays unsaved.
  const collection = section.collection === "customer" || section.collection === "us" ? section.collection : "";
  const byTrip = tripRows.length > 0;
  const saveCollection = async (value: string) => {
    try {
      await save({ data: { collection: value } });
      setSavedAt(new Date());
      messageApi.success(value === "customer" ? "Saved — the customer's tracking link says \"Ready for pick-up\" once the cargo is ready" : "Saved");
    } catch (e) {
      messageApi.error(`Failed to save: ${apiErrorMessage(e)}`);
    }
  };

  return (
    <div>
      <div className="mb-5">
        <div className={`${LABEL_TEXT} mb-2`}>PIN</div>
        <Space align="center" wrap>
          <span className={`${KPI_VALUE} tracking-[0.3em]`}>
            {pin ? pin.split("").join(" ") : pinSet ? "• • • • • •" : "– – – – – –"}
          </span>
          {control === "generate" && (
            <Button type="primary" size="small" onClick={generatePin} loading={generate.isPending}>
              Generate PIN
            </Button>
          )}
          {control === "askOperations" && <span className="text-[12px] text-slate-500">{PIN_BY_OPERATIONS}</span>}
          {locked && <Badge tone="r">Locked — 3 wrong tries at the gate</Badge>}
          {control === "remake" && (
            <Popconfirm
              title="Generate a new PIN?"
              description="The old PIN stops working at once. Give the new PIN to the haulier. Who made it is logged."
              okText="New PIN"
              onConfirm={generatePin}
            >
              <Button size="small" danger={locked} loading={generate.isPending}>
                New PIN
              </Button>
            </Popconfirm>
          )}
          {pin && (
            <Button size="small" onClick={copyAdvice}>
              Copy pick-up advice
            </Button>
          )}
          {pinSet && !locked && <Badge tone="g">{pin ? "Set" : "Set — hidden"}</Badge>}
        </Space>
        {pinSet && !pin && (
          <div className="text-[11px] text-slate-500 mt-1">
            {mayMake ? "The PIN is shown once. If it is lost, make a new one — the old one stops working." : "The PIN is shown once. If it is lost, operations make a new one."}
          </div>
        )}
        {pinSet && section.pinCreatedAt && (
          <div className="text-[11px] text-slate-500 mt-1">
            generated {formatDateTime(section.pinCreatedAt)}
            {section.pinCreatedBy ? ` · ${section.pinCreatedBy}` : ""}
          </div>
        )}
      </div>

      <div className="mb-5">
        <div className={`${LABEL_TEXT} mb-2`}>Who collects the cargo</div>
        <Select
          aria-label="Who collects the cargo"
          size="small"
          className="w-[280px] max-w-full"
          value={byTrip ? "us" : collection}
          options={COLLECTION_OPTIONS}
          disabled={byTrip || isSaving}
          onChange={(value) => void saveCollection(value)}
        />
        <div className="text-[11px] text-slate-500 mt-1">
          {byTrip
            ? "A Trucking trip is planned for this cargo: we deliver it. The customer is not asked to collect."
            : collection === "customer"
              ? "Once the cargo is ready, the customer's tracking link says \"Ready for pick-up\" and asks for the day, the haulier and the plate."
              : collection === "us"
                ? "The customer's tracking link says only that the cargo is in our warehouse."
                : "Until this is said, the customer's tracking link says only that the cargo is in our warehouse — never \"Ready for pick-up\"."}
        </div>
      </div>

      <div className="flex justify-between mb-2">
        <strong className={LABEL_TEXT}>Pickup Details</strong>
        <Space size="small">
          <SaveStatus dirty={dirty} savedAt={savedAt} />
          <Button size="small" onClick={addRow}>+ Row</Button>
          {dirty && <Button size="small" type="primary" onClick={handleSave} loading={isSaving} disabled={conflict}>Save</Button>}
        </Space>
      </div>
      {conflict && (
        <SavedMeanwhile
          theirs={rowsText(stored.ownRows)}
          onUseTheirs={() => setDraft(null)}
          onKeepMine={() => setDraft((d) => d && { ...d, base: stored.ownRows })}
        />
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[460px] border-collapse text-[13px]">
          <thead>
            <tr>
              {["PIN", "Haulier", "License Plate", "Driver", ""].map((h) => (
                <th key={h} className={TH}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tripRows.map((row, idx) => (
              <tr key={`trip-${idx}`} className="border-b border-slate-100 bg-indigo-50/40">
                <td className={`p-0.5 px-1.5 ${REF} text-indigo-600`}>{pin ?? ""}</td>
                {["haulier", "licensePlate", "driver"].map((f) => {
                  const v = typeof row[f] === "string" ? (row[f] as string) : "";
                  return (
                    <td key={f} className="p-0.5">
                      <span className={`block px-1.5 py-1 ${v ? "text-slate-900" : EMPTY}`}>{v || "—"}</span>
                    </td>
                  );
                })}
                <td className="p-0.5 px-1.5">
                  <TripMarker x={row} />
                </td>
              </tr>
            ))}
            {rows.map((row, idx) => (
              <tr key={rowKeys.keys[idx]} className="border-b border-slate-100">
                {/* The PIN belongs to the pick-up, so every row carries it. */}
                <td className={`p-0.5 px-1.5 ${REF} text-indigo-600`}>{pin ?? ""}</td>
                {(["haulier", "licensePlate", "driver"] as const).map((f) => (
                  <td key={f} className="p-0.5">
                    <Input size="small" value={row[f] || ""} onChange={(e) => update(idx, f, e.target.value)} aria-label={`${FIELD_NAMES[f]} of row ${idx + 1}`} />
                  </td>
                ))}
                <td className="p-0.5">
                  {(rows.length > 1 || tripRows.length > 0) && (
                    <Button type="text" size="small" danger icon={<DeleteOutlined className="text-[11px]" />} aria-label={`Delete row ${idx + 1}`} onClick={() => deleteRow(idx)} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
