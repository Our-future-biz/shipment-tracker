"use client";

import { useMemo, useState } from "react";
import { Input, Button, Popconfirm, Select, Space } from "antd";
import { DeleteOutlined } from "@ant-design/icons";
import type { Messages } from "@/lib/toast";
import { useGeneratePickupPin, useWarehouseSection } from "@/hooks/useWarehouseConceptSection";
import { APIError } from "@/lib/api/client";
import { formatDateTime } from "@/lib/date";
import { splitPickupRows, type PickupRowData } from "@/lib/tripSource";
import { TripMarker } from "@/components/TripMarker";
import { useListKeys } from "@/hooks/useListKeys";
import { Badge } from "@/components/Badge";
import { EMPTY, KPI_VALUE, LABEL_TEXT, REF, TH } from "@/styles/ui";
import { SaveStatus } from "./JobExtras";
import { useAuth } from "@/lib/auth/AuthContext";
import { isManager } from "@/app/warehouse-concept/gate-log/_lib/gate";
import { useWarehouseSettings } from "@/hooks/useWarehouseSettings";
import { pickupAdvice } from "@/app/warehouse-concept/_lib/pickupAdvice";
import { pinControl } from "@/app/warehouse-concept/_lib/pickupPin";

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

export function PickupSection({ ownerId, messageApi, readOnly = false, reference = "" }: { ownerId: string; messageApi: Messages; readOnly?: boolean; /** The job's number, named in the pick-up advice. */ reference?: string }) {
  const { data: sectionData, save, isSaving } = useWarehouseSection(ownerId, "pickup");
  const generate = useGeneratePickupPin(ownerId);
  // Managers make the PIN, and re-make it at any time (Owl Council 2, S8): a lost PIN used to wait
  // for three wrong tries at the gate.
  const { user } = useAuth();
  // Managers and plain users make the PIN (9 Dec 2026); the warehouse account does not.
  const manager = isManager(user) || user?.role === "user";
  const { settings } = useWarehouseSettings();
  const section = (sectionData && typeof sectionData === "object" ? sectionData : {}) as PickupSectionData;
  // Shown only right after generating it here (the server hides it otherwise).
  const [shownPin, setShownPin] = useState<string | null>(null);
  const pinSet = !!(section.pin || section.pinCreatedAt || shownPin);
  const pin = shownPin ?? section.pin ?? null;
  const locked = pinSet && (section.pinTries ?? 0) >= MAX_PIN_TRIES;
  const control = pinControl({ pinSet, readOnly, manager });
  // Rows a Trucking trip filled ("From trip LCZ…") are read-only here and never sent back: the
  // server keeps them as stored. `rows` are the ones people type.
  // What is stored, read fresh on every refetch (Trucking fills trip rows meanwhile). The user's
  // edit is a draft over it: a refetch never overwrites rows being typed.
  const stored = useMemo(() => storedRows(sectionData), [sectionData]);
  const tripRows = stored.tripRows;
  const [draft, setDraft] = useState<Record<string, string>[] | null>(null);
  const rows = draft ?? stored.ownRows;
  const dirty = draft !== null;
  const rowKeys = useListKeys(rows.length);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const editRows = (change: (prev: Record<string, string>[]) => Record<string, string>[]) => setDraft((d) => change(d ?? stored.ownRows));

  const copyAdvice = async () => {
    if (!pin) return;
    try {
      await navigator.clipboard.writeText(pickupAdvice({ pin, reference, hours: settings?.docks ?? null, rows: [...tripRows, ...rows].map((r) => ({ haulier: String(r.haulier ?? ""), licensePlate: String(r.licensePlate ?? ""), driver: String(r.driver ?? "") })) }));
      messageApi.success("Pick-up advice copied — paste it into your message to the haulier");
    } catch {
      messageApi.error("Could not copy — select the PIN and copy it by hand");
    }
  };

  // The server makes the PIN (six digits). A manager makes a new one at any time; the old one stops working.
  const generatePin = async () => {
    try {
      const res = await generate.mutateAsync();
      setShownPin(res.pin || null);
      messageApi.success(locked ? "New PIN generated — give it to the haulier now (it is not shown again)" : "PIN generated — give it to the haulier now (it is not shown again)");
    } catch (e) {
      messageApi.error(e instanceof APIError ? e.message : "Failed to generate the PIN");
    }
  };

  const update = (idx: number, field: string, value: string) => editRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
  const addRow = () => editRows((prev) => [...prev, emptyRow()]);
  const deleteRow = (idx: number) => {
    rowKeys.remove(idx);
    editRows((prev) => prev.filter((_, i) => i !== idx));
  };
  const handleSave = async () => {
    try {
      await save({ rows: JSON.stringify(rows) });
      setDraft(null);
      setSavedAt(new Date());
      messageApi.success("Saved");
    } catch {
      messageApi.error("Failed to save");
    }
  };
  // Who collects is saved at once, with the rows as they stand on the page (the save takes both).
  const collection = section.collection === "customer" || section.collection === "us" ? section.collection : "";
  const byTrip = tripRows.length > 0;
  const saveCollection = async (value: string) => {
    try {
      await save({ rows: JSON.stringify(rows), collection: value });
      setDraft(null);
      setSavedAt(new Date());
      messageApi.success(value === "customer" ? "Saved — the customer's tracking link says \"Ready for pick-up\" once the cargo is ready" : "Saved");
    } catch (e) {
      messageApi.error(e instanceof APIError ? e.message : "Failed to save");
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
          {control === "askManager" && <span className="text-[12px] text-slate-500">Operations make the PIN</span>}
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
        {pinSet && !pin && !readOnly && (
          <div className="text-[11px] text-slate-500 mt-1">
            {manager ? "The PIN is shown once. If it is lost, make a new one — the old one stops working." : "The PIN is shown once. If it is lost, operations make a new one."}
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
          className="!w-[280px]"
          value={byTrip ? "us" : collection}
          options={COLLECTION_OPTIONS}
          disabled={readOnly || byTrip || isSaving}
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
        {!readOnly && (
          <Space size="small">
            <SaveStatus dirty={dirty} savedAt={savedAt} />
            <Button size="small" onClick={addRow}>+ Row</Button>
            {dirty && <Button size="small" type="primary" onClick={handleSave} loading={isSaving}>Save</Button>}
          </Space>
        )}
      </div>
      <table className="w-full border-collapse text-[13px]">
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
              {["haulier", "licensePlate", "driver"].map((f) => (
                <td key={f} className="p-0.5">
                  {readOnly ? (
                    <span className={`block px-1.5 py-1 ${row[f] ? "text-slate-900" : EMPTY}`}>{row[f] || "—"}</span>
                  ) : (
                    <Input size="small" value={row[f] || ""} onChange={(e) => update(idx, f, e.target.value)} />
                  )}
                </td>
              ))}
              <td className="p-0.5">
                {!readOnly && (rows.length > 1 || tripRows.length > 0) && (
                  <Button type="text" size="small" danger icon={<DeleteOutlined className="text-[11px]" />} onClick={() => deleteRow(idx)} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
