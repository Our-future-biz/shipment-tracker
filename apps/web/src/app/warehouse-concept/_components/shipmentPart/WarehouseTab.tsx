"use client";

import { useEffect, useRef, useState, useMemo } from "react";
import Link from "next/link";
import { Alert, InputNumber, Button, Tooltip } from "antd";
import { useMessages, type Messages } from "@/lib/toast";
import { DeleteOutlined, PlusOutlined, EditOutlined } from "@ant-design/icons";
import { buildRowData, getFieldValue, type ShipmentItem } from "@/hooks/useShipments";
import { formatDateTime } from "@/lib/date";
import { NOT_STACKABLE, STACKABLE, dimensionVolumePerPiece, shipmentStackability } from "@/lib/cargo";
import { loadTypeLabel } from "@/lib/enums";
import { useWarehouseSection } from "@/hooks/useWarehouseConceptSection";
import { informedText } from "@/lib/informOperations";
import { SectionCard as Card, PillTabs } from "@/components/SectionCard";
import { Badge } from "@/components/Badge";
import { InfoRow } from "@/components/InfoRow";
import { Pill } from "@/components/Pill";
import { CARD, EMPTY, HINT, LABEL_TEXT, LINK, TH } from "@/styles/ui";
import { pickupHref } from "@/app/warehouse-concept/_lib/glossary";
import { PickupSection } from "./PickupSection";
import { JobNotes, ActionPushButtons, SaveStatus, SavedMeanwhile, sectionSaveError } from "./JobExtras";
import { differs, figuresDiffer } from "@/app/shipments/[jobNumber]/tabs/warehouse/RemeasureCompare";

interface JobSectionData {
  inform_operations_sent?: string;
  // The warehouse's own remeasured lines (JSON of RemeasureRow[]), kept apart from the
  // shipment's cargo dimensions.
  remeasure_rows?: string;
  [key: string]: string | undefined;
}
function asJobSection(data: unknown): JobSectionData {
  return data && typeof data === "object" ? (data as JobSectionData) : {};
}

// W/M (weight or measure) = the greater of weight in tons vs volume in CBM
function computeWM(weightTons?: string | null, volumeCbm?: string | null): string {
  const w = parseFloat(String(weightTons ?? "")) || 0;
  const v = parseFloat(String(volumeCbm ?? "")) || 0;
  if (w === 0 && v === 0) return "—";
  return Math.max(w, v).toFixed(3);
}

// Label/value row: the app's InfoRow, the same shape the detail cards use.
function Row({ label, value }: { label: string; value?: string | null }) {
  return <InfoRow label={label}>{value}</InfoRow>;
}

const SUB_TABS = [
  { key: "details", label: "Shipment Details" },
  { key: "pickup", label: "Pick-up" },
];

interface WarehouseTabProps {
  shipment: ShipmentItem;
  /** Shipment Details (notes, remeasurement, push to suppliers) shown view only. */
  readOnly?: boolean;
  /** Pick-up shown view only; by default the opposite of `readOnly` (one side keeps each part). */
  pickupReadOnly?: boolean;
  editHref?: string;
}

/**
 * The warehouse part of a shipment in Warehouse Concept (`readOnly` for a view-only copy) and on the warehouse
 * page. Shipment Details (notes, remeasurement, push to suppliers) is kept by the warehouse:
 * Shipments shows it read-only, with `editHref` leading to Warehouse → Remeasurement / Release when the
 * shipment has a position. Pick-up is the other way round: Shipments generates the PIN and
 * enters the pick-up (the job's Warehouse tab → Pick-up mounts PickupSection editable for a job
 * that is a position, owner decision Q17), the warehouse only sees it. A company without the
 * Warehouse Concept keeps both parts here, in Shipments.
 */
export function WarehouseTab({ shipment, readOnly = false, pickupReadOnly = !readOnly, editHref }: WarehouseTabProps) {
  const [subTab, setSubTab] = useState<string>("details");
  const messageApi = useMessages();
  const rowData = buildRowData(shipment);

  return (
    <div className="flex flex-col gap-5">

      <div className="flex items-center gap-3">
        <PillTabs tabs={SUB_TABS} active={subTab} onChange={setSubTab} />
        {subTab === "details" && readOnly && (
          <span className={`ml-auto flex items-center gap-3 ${HINT}`}>
            Kept by the warehouse — view only
            {editHref && (
              <Link href={editHref}>
                <Button size="small" icon={<EditOutlined />}>Edit in Warehouse</Button>
              </Link>
            )}
          </span>
        )}
        {subTab === "pickup" && pickupReadOnly && (
          // Only a job that is a position here edits this pick-up, on its own Warehouse tab (owner decision Q17).
          <span className={`ml-auto ${HINT}`}>
            Entered on the{" "}
            <Link href={pickupHref(shipment.id)} className={LINK}>
              job&apos;s Warehouse tab → Pick-up
            </Link>{" "}
            once the shipment is a position here — view only
          </span>
        )}
      </div>

      {subTab === "details" && (
        <>
          <Card title="Shipment details" extra={<StackabilityBadge shipment={shipment} />}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6">
              <div>
                <Row label="Container #" value={shipment.containerNumber} />
                <Row label="Colli" value={shipment.pcs} />
                <Row label="Load type" value={loadTypeLabel(shipment.loadType, shipment.freightMode)} />
                <Row label="Customs procedure" value={rowData["customsProcedure"]} />
              </div>
              <div>
                <Row label="Weight (tons)" value={shipment.totalWeightTons} />
                <Row label="Volume (CBM)" value={shipment.totalVolumeCbm} />
                <Row label="W/M" value={computeWM(shipment.totalWeightTons, shipment.totalVolumeCbm)} />
                <Row label="Plate number" value={shipment.plateNumber} />
                <Row label="Dimensions" value={getFieldValue(shipment, "dimensionsSummary")} />
              </div>
            </div>
          </Card>

          <JobNotes ownerId={shipment.id} messageApi={messageApi} readOnly={readOnly} />
          <DimensionsEditor shipment={shipment} messageApi={messageApi} readOnly={readOnly} />
          {!readOnly && <ActionPushButtons ownerId={shipment.id} messageApi={messageApi} />}
        </>
      )}

      {subTab === "pickup" && (
        <Card title="Pick-up">
          <PickupSection ownerId={shipment.id} messageApi={messageApi} readOnly={pickupReadOnly} reference={shipment.jobNumber ?? ""} />
        </Card>
      )}
    </div>
  );
}

// ─── Stackability Badge ─────────────────────────────────────────

function StackabilityBadge({ shipment }: { shipment: ShipmentItem }) {
  const value = shipmentStackability(shipment.cargoDimensions ?? []);
  const stackability = value === STACKABLE ? "stackable" : value === NOT_STACKABLE ? "not_stackable" : "unknown";
  const tone = stackability === "stackable" ? "green" : stackability === "not_stackable" ? "red" : "slate";
  const label = stackability === "stackable" ? "Stackable" : stackability === "not_stackable" ? "Not stackable" : "Unknown stackability";
  return <Pill tone={tone}>{label}</Pill>;
}

// ─── Dimensions / Remeasurement Editor ──────────────────────────
// The warehouse's own remeasured lines, stored in its job section (remeasure_rows) and
// compared with the shipment's cargo dimensions, which stay untouched.

type DimensionRow = { pieces: string; lengthCm: string; widthCm: string; heightCm: string; weightPerPcKg: string };

const EMPTY_DIM: DimensionRow = { pieces: "", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "" };

const DIM_FIELDS = ["pieces", "lengthCm", "widthCm", "heightCm", "weightPerPcKg"] as const;
type DimField = (typeof DIM_FIELDS)[number];
// Input rules per column: qty is a whole number of pieces, the rest are cm / kg with one decimal step.
const DIM_INPUT: Record<DimField, { suffix: string; step: number; precision?: number }> = {
  pieces: { suffix: "colli", step: 1, precision: 0 },
  lengthCm: { suffix: "cm", step: 0.1 },
  widthCm: { suffix: "cm", step: 0.1 },
  heightCm: { suffix: "cm", step: 0.1 },
  weightPerPcKg: { suffix: "kg", step: 0.1 },
};

// Strict number from a stored value: "" is empty (0), a plain non-negative number (a decimal
// comma is accepted) is that number, anything else is NaN — never silently 0.
function toNum(v: string | undefined): number {
  const t = (v ?? "").trim().replace(",", ".");
  if (!t) return 0;
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}
const fieldInvalid = (r: DimensionRow, f: DimField) => {
  const n = toNum(r[f]);
  return Number.isNaN(n) || (f === "pieces" && !Number.isInteger(n));
};
const rowInvalid = (r: DimensionRow) => DIM_FIELDS.some((f) => fieldInvalid(r, f));

function parseRemeasure(json: string | undefined): DimensionRow[] {
  try {
    const arr = JSON.parse(json || "[]");
    return Array.isArray(arr) ? arr.map((r) => ({ ...EMPTY_DIM, ...r })) : [];
  } catch {
    return [];
  }
}

// The lines as stored: only filled lines, numbers normalised (the same JSON shape as before).
function serializeRows(rows: DimensionRow[]): string {
  const filtered = rows
    .filter((r) => r.pieces || r.lengthCm || r.widthCm || r.heightCm || r.weightPerPcKg)
    .map((r) => Object.fromEntries(DIM_FIELDS.map((f) => [f, r[f].trim() ? String(toNum(r[f])) : ""])) as DimensionRow);
  return JSON.stringify(filtered);
}

// Saved lines in a few words, for the "saved meanwhile" notice.
function describeRows(json: string | undefined): string {
  const lines = parseRemeasure(json);
  if (!lines.length) return "(no lines)";
  return lines
    .map((r) => `${r.pieces || "—"} × ${r.lengthCm || "—"} × ${r.widthCm || "—"} × ${r.heightCm || "—"} cm, ${r.weightPerPcKg || "—"} kg/pc`)
    .join("\n");
}

function DimensionsEditor({ shipment, messageApi, readOnly }: { shipment: ShipmentItem; messageApi: Messages; readOnly: boolean }) {
  const { data: jobSectionData, saveKeys, isSaving, informOperations: inform, isInforming } = useWarehouseSection(shipment.id, "job");
  const jobSection = asJobSection(jobSectionData);
  const informedAt = jobSection.inform_operations_sent;
  const saved = jobSection.remeasure_rows;

  const [rows, setRows] = useState<DimensionRow[]>([{ ...EMPTY_DIM }]);
  const [dirty, setDirty] = useState(false);
  // The saved lines the user's edit started from; a save only replaces exactly those.
  const [base, setBase] = useState(saved ?? "");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const invalidRows = rows.filter(rowInvalid).length;
  // The saved lines fill the table only while it holds no unsaved edit, so the user's lines stay
  // when someone else saves meanwhile; their lines are then shown beside them until the user
  // chooses which to keep (Save is held back).
  useEffect(() => {
    if (dirty) return;
    const parsed = parseRemeasure(saved);
    setRows(parsed.length > 0 ? parsed : [{ ...EMPTY_DIM }]);
    setBase(saved ?? "");
  }, [saved, dirty]);
  const conflict = dirty && (saved ?? "") !== base && serializeRows(rows) !== (saved ?? "");

  const updateRow = (idx: number, field: DimField, value: string) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
    setDirty(true);
  };
  const addRow = () => { setRows((prev) => [...prev, { ...EMPTY_DIM }]); setDirty(true); };
  const deleteRow = (idx: number) => { setRows((prev) => prev.filter((_, i) => i !== idx)); setDirty(true); };

  const save = async () => {
    if (invalidRows > 0) {
      messageApi.error("Some lines have invalid values — re-enter them before saving");
      return;
    }
    if (conflict) {
      messageApi.warning("Someone else saved the lines meanwhile — choose which version to keep first");
      return;
    }
    const value = serializeRows(rows);
    try {
      // Only the remeasured lines are written, and only if nobody saved them since the edit began.
      await saveKeys([{ key: "remeasure_rows", value, expected: base }]);
      setBase(value);
      setDirty(false);
      setSavedAt(new Date());
      messageApi.success("Saved");
    } catch (e) {
      messageApi.error(sectionSaveError(e));
    }
  };

  const rowCbms: number[] = [];
  let totalColli = 0, totalWeightKg = 0, totalVolumeCbm = 0;
  // Invalid values count as nothing in the totals; their row is flagged and Save is blocked.
  const num = (v: string) => toNum(v) || 0;
  for (const r of rows) {
    const c = num(r.pieces);
    const L = num(r.lengthCm);
    const W = num(r.widthCm);
    const H = num(r.heightCm);
    const w = num(r.weightPerPcKg);
    const cbm = (c * (L * W * H)) / 1_000_000;
    rowCbms.push(cbm);
    totalColli += c;
    totalWeightKg += c * w;
    totalVolumeCbm += cbm;
  }

  const shipmentDims = useMemo(() => {
    let sColli = 0, sWeight = 0, sVolume = 0;
    for (const r of shipment.cargoDimensions ?? []) {
      const c = parseFloat(r.pieces) || 0;
      const w = parseFloat(r.weightPerPcKg) || 0;
      sColli += c;
      sWeight += c * w;
      // From the sizes, or the m³ typed for a line without them.
      sVolume += c * dimensionVolumePerPiece(r);
    }
    return { colli: sColli, weightKg: sWeight, volumeCbm: sVolume };
  }, [shipment.cargoDimensions]);

  // The Shipments Warehouse tab's rule (RemeasureCompare differs): a figure only the remeasurement
  // has is new to the shipment, so a difference - compared only where both knew it, a volume the
  // lines lacked read "All values match". Both cells of a figure are marked alike.
  const mismatchCls = (ship: number, re: number) => (differs(ship, re) ? "bg-amber-500/15 px-1.5 py-0.5 rounded" : "");
  const hasMismatch = figuresDiffer(shipmentDims, { colli: totalColli, weightKg: totalWeightKg, volumeCbm: totalVolumeCbm });
  const hasData = totalColli > 0 || totalWeightKg > 0 || totalVolumeCbm > 0;

  // Inform Operations: one request records when and posts "Cargo has been remeasured by the
  // warehouse" with the SAVED lines' figures to the shipment's chat, tagging its Person in Charge and
  // Holiday Cover (the server finds them) - both, or neither. Only with the lines saved and valid, so
  // what is told is what is on screen; a second click while it runs is ignored.
  const informingRef = useRef(false);
  const informBlocked = invalidRows > 0
    ? "Re-enter the invalid values and save the lines first"
    : dirty || conflict
      ? "Save the lines first — Operations are told the saved figures"
      : null;
  const informOperations = async () => {
    if (informingRef.current || informBlocked) return;
    informingRef.current = true;
    try {
      const { tagged } = await inform("");
      const told = informedText(tagged);
      messageApi[told.level](told.text);
    } catch (e) {
      messageApi.error(sectionSaveError(e, "Operations not informed — nothing was posted or recorded"));
    } finally {
      informingRef.current = false;
    }
  };

  return (
    <Card
      title="Dimensions / Remeasurement"
      extra={
        !readOnly && (
          <>
            <SaveStatus dirty={dirty} savedAt={savedAt} />
            <Button size="small" icon={<PlusOutlined />} onClick={addRow}>
              Row
            </Button>
            {dirty && (
              <Button
                size="small"
                type="primary"
                onClick={save}
                loading={isSaving}
                disabled={invalidRows > 0 || conflict}
                title={
                  invalidRows > 0
                    ? "Re-enter the invalid values first"
                    : conflict
                      ? "Someone else saved the lines meanwhile — choose which version to keep first"
                      : undefined
                }
              >
                Save
              </Button>
            )}
          </>
        )
      }
    >
      {!readOnly && conflict && (
        <SavedMeanwhile theirs={describeRows(saved)} onUseTheirs={() => setDirty(false)} onKeepMine={() => setBase(saved ?? "")} />
      )}
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr>
            {["Qty", "L (cm)", "W (cm)", "H (cm)", "Weight/pc (kg)"].map((h) => (
              <th key={h} className={TH}>
                {h}
              </th>
            ))}
            <th className={`${TH} !text-right`}>Vol (CBM)</th>
            <th className={`${TH} w-[36px]`} />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => (
            <tr key={idx} className={`border-b border-slate-100 ${rowInvalid(row) ? "bg-red-50" : ""}`}>
              {DIM_FIELDS.map((field) => {
                const bad = fieldInvalid(row, field);
                return (
                  <td key={field} className="p-0.5 px-1">
                    {readOnly ? (
                      <span className={`block px-2 py-1 ${bad ? "text-red-600" : row[field] ? "text-slate-900" : EMPTY}`}>{row[field] || "—"}</span>
                    ) : (
                      <InputNumber
                        size="small"
                        min={0}
                        step={DIM_INPUT[field].step}
                        precision={DIM_INPUT[field].precision}
                        suffix={DIM_INPUT[field].suffix}
                        controls={false}
                        // Accept a decimal comma as typed in the Czech locale ("1,5" = 1.5). The input
                        // parses the returned text itself (an empty one clears it), hence the cast.
                        parser={(v) => (v ?? "").replace(/\s/g, "").replace(",", ".") as unknown as number}
                        status={bad ? "error" : undefined}
                        // An old free-text value that is not a number shows as the hint until re-entered.
                        placeholder={bad ? row[field] : "0"}
                        title={bad ? `"${row[field]}" is not a valid number — re-enter it` : undefined}
                        value={bad || !row[field].trim() ? null : toNum(row[field])}
                        onChange={(v) => updateRow(idx, field, v == null ? "" : String(v))}
                        className="!w-full"
                      />
                    )}
                  </td>
                );
              })}
              <td className="p-0.5 px-1 text-right text-slate-700 tabular-nums">
                {rowInvalid(row) ? (
                  <Badge tone="r">invalid — re-enter</Badge>
                ) : (rowCbms[idx] ?? 0) > 0 ? (
                  rowCbms[idx]!.toFixed(4)
                ) : (
                  "—"
                )}
              </td>
              <td className="p-0.5 px-1">
                {!readOnly && rows.length > 1 && <Button type="text" size="small" danger icon={<DeleteOutlined className="text-[11px]" />} onClick={() => deleteRow(idx)} />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="flex flex-wrap gap-8 mt-3 pt-3 border-t border-slate-200">
        {[
          ["Total colli", totalColli ? String(totalColli) : "—"],
          ["Total weight", totalWeightKg > 0 ? `${totalWeightKg.toFixed(1)} kg` : "—"],
          ["Total volume", totalVolumeCbm > 0 ? `${totalVolumeCbm.toFixed(3)} CBM` : "—"],
        ].map(([k, v]) => (
          <div key={k}>
            <div className={LABEL_TEXT}>{k}</div>
            <div className="text-[14px] font-bold text-slate-900 mt-0.5">{v}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
        <div className={`${CARD} px-4 py-3`}>
          <div className={`${LABEL_TEXT} mb-2`}>Shipment values</div>
          <div className="flex gap-4 text-[13px]">
            <div><div className={LABEL_TEXT}>Colli</div><div className={`font-semibold ${mismatchCls(shipmentDims.colli, totalColli)}`}>{shipmentDims.colli || "—"}</div></div>
            <div><div className={LABEL_TEXT}>Weight (kg)</div><div className={`font-semibold ${mismatchCls(shipmentDims.weightKg, totalWeightKg)}`}>{shipmentDims.weightKg > 0 ? shipmentDims.weightKg.toFixed(1) : "—"}</div></div>
            <div><div className={LABEL_TEXT}>Volume (CBM)</div><div className={`font-semibold ${mismatchCls(shipmentDims.volumeCbm, totalVolumeCbm)}`}>{shipmentDims.volumeCbm > 0 ? shipmentDims.volumeCbm.toFixed(3) : "—"}</div></div>
          </div>
        </div>
        <div className={`${CARD} px-4 py-3`}>
          <div className={`${LABEL_TEXT} mb-2`}>Remeasured values</div>
          <div className="flex gap-4 text-[13px]">
            <div><div className={LABEL_TEXT}>Colli</div><div className={`font-semibold ${mismatchCls(shipmentDims.colli, totalColli)}`}>{totalColli || "—"}</div></div>
            <div><div className={LABEL_TEXT}>Weight (kg)</div><div className={`font-semibold ${mismatchCls(shipmentDims.weightKg, totalWeightKg)}`}>{totalWeightKg > 0 ? totalWeightKg.toFixed(1) : "—"}</div></div>
            <div><div className={LABEL_TEXT}>Volume (CBM)</div><div className={`font-semibold ${mismatchCls(shipmentDims.volumeCbm, totalVolumeCbm)}`}>{totalVolumeCbm > 0 ? totalVolumeCbm.toFixed(3) : "—"}</div></div>
          </div>
        </div>
      </div>

      {hasData && hasMismatch && (
        <Alert
          className="!mt-4"
          type="warning"
          showIcon
          message={<span className="text-xs">Remeasured values differ from the shipment values.</span>}
          action={
            !readOnly && (
              <Tooltip title={informBlocked ?? undefined}>
                <span className="inline-flex">
                  <Button danger size="small" onClick={informOperations} loading={isInforming} disabled={!!informBlocked}>
                    {informedAt ? "Inform Again" : "Inform Operations"}
                  </Button>
                </span>
              </Tooltip>
            )
          }
        />
      )}
      {/* A match is told too (owner decision, 18 Nov 2026): it goes to the shipment's chat - its
          Notifications - while a difference is also an Alert on the shipment. */}
      {hasData && !hasMismatch && (
        <Alert
          className="!mt-4"
          type="success"
          showIcon
          message={<span className="text-xs">All values match</span>}
          action={
            !readOnly && (
              <Tooltip title={informBlocked ?? undefined}>
                <span className="inline-flex">
                  <Button size="small" onClick={informOperations} loading={isInforming} disabled={!!informBlocked}>
                    {informedAt ? "Inform Again" : "Inform Operations"}
                  </Button>
                </span>
              </Tooltip>
            )
          }
        />
      )}
      {/* Shown whatever the lines say now, e.g. for a shipment informed before its lines changed. */}
      {informedAt && <div className="mt-2 text-[11px] text-slate-500">Operations informed on {formatDateTime(informedAt)}</div>}
    </Card>
  );
}
