"use client";

import { useEffect, useRef, useState } from "react";
import dayjs from "dayjs";
import { DatePicker, Input, InputNumber, Tooltip } from "antd";
import { useAuth } from "@/lib/auth/AuthContext";
import Link from "next/link";
import {
  CarOutlined,
  CheckSquareOutlined,
  ContainerOutlined,
  FieldTimeOutlined,
  InboxOutlined,
  SafetyCertificateOutlined,
} from "@ant-design/icons";
import { useGateMovement, type GateMovement, type LineSettlement } from "@/hooks/useGateLog";
import { useToast } from "@/lib/toast";
import { RELEASE_TIME_REASON_MIN, releaseStampedAt, releaseTimeProblem } from "../../_lib/releaseTime";
import { freeDaysOnLeave } from "../../_lib/freeDays";
import { shipmentProcedureDiffering } from "../../_lib/procedureMark";
import type { controllers, interfaces } from "@/lib/api/client";
import { formatDate, formatDateTime } from "@/lib/date";
import { loadTypeLabel } from "@/lib/enums";
import { figureFromTrip, isCustomerDelivery, tripLabel } from "@/lib/tripSource";
import { TripMarker } from "@/components/TripMarker";
import { EMPTY, HINT, LABEL_TEXT, LINK, REF, TD, TH } from "@/styles/ui";
import { TERMS, directionOfHandling } from "@/app/warehouse/_lib/glossary";
import {
  Badge,
  CUSTOMS_MODES,
  CUSTOMS_STATUSES,
  FREIGHT_MODES,
  HANDLINGS,
  LOAD_TYPES,
  PACKINGS,
  STATUS_TONE,
  errorMessage,
  isManager,
} from "../../_lib/gate";
import { ReasonModal, ReleaseGatesPanel, releaseState } from "./ReleaseGatesPanel";
import { PickupCard } from "./PickupCard";
import { DangerousField } from "./DangerousField";
import { PickupPinCheck } from "./PickupPinCheck";
import { ExceptionsPanel } from "./ExceptionsPanel";
import { StorageLine } from "@/app/warehouse/_lib/storageText";
import { conditionAndLocation, conditionNotGood } from "@/app/warehouse/_lib/tallyCondition";
import { CONTAINER_STATUS_TONE, KIND_LABEL, TALLY_LABEL, TALLY_TONE, containerKind } from "@/app/warehouse/_lib/containerPlan";
import { houseBoxSealShown } from "@/app/warehouse/_lib/containerSeam";
import { positionRemeasurementHref } from "@/lib/warehouseLinks";
import { ReweighSection, kgText } from "./ReweighSection";
import { ChargesToBillCard } from "@/components/finance/ChargesToBillCard";
import { CUSTOMS_FROM_SHIPMENT, customsFromShipment, evidenceLocked, isLooseImport, MIN_REASON, NOT_ARRIVED_NO_RELEASE, notArrived, reweighMissing, type PinCheckResult } from "../../_lib/steps";
import { ARRIVAL_MRN_REUSED, COPIED_MRN_NO_TRANSIT, CUSTOMS_MANAGER_ONLY, CUSTOMS_REASON_MIN, MRN_CHECK_CHAR_HINT, MRN_PLACEHOLDER, arrivalMrnReused, cleanMrn, customsChangeNeedsManager, departureMrnReadOnly, hasDepartureMrn, mrnCheckCharOk, mrnCopiedFromShipment, mrnFieldProblem, showsDepartureMrn, type CustomsPatch } from "../../_lib/customsMrn";
import { ownerChangeNeedsManager, ownerManagerHint, shipmentOwnerHint, shipmentOwnerOf } from "../../_lib/owner";
import { legGateTime, nextCheck, settledChecks, type GateFieldChange, type GateLegChange } from "../../_lib/transportLegs";
import {
  btnInline,
  FieldRow,
  InlineDate,
  InlineNumber,
  InlineSelect,
  InlineText,
  InlineTime,
  InlineTextarea,
  InlineUser,
  parseStamp,
  Section,
  YesNo,
} from "./fields";

// A field save; `legChange` / `checkChange` carry one leg field or one checklist icon only (W2).
// It answers when that save is done (the checklist keeps a click shown until then); with
// `rethrow` (a dialog's save) it rejects when the server refused.
type Save = (data: Omit<controllers.GateMovementUpdateRequest, "id"> & GateFieldChange, opts?: { rethrow?: boolean }) => void | Promise<unknown>;
type CheckKey = keyof GateMovement["checklist"];

// Gate checklist items shown on the overview (seal lives on the container interchange).
const CHECKS: { key: CheckKey; label: string; paths: string[] }[] = [
  {
    key: "ht",
    label: "HT",
    paths: ["M12 3.2s5.4 5.6 5.4 9a5.4 5.4 0 1 1-10.8 0c0-3.4 5.4-9 5.4-9z"],
  },
  {
    key: "photos",
    label: "Photos",
    paths: [
      "M4 8.5h3.2l1.3-2h7l1.3 2H20a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1z",
      "M15.1 13.5a3.1 3.1 0 1 1-6.2 0 3.1 3.1 0 0 1 6.2 0z",
    ],
  },
  {
    key: "measure",
    label: "Measure",
    paths: [
      "M3.6 14.2 14.2 3.6l6.2 6.2L9.8 20.4z",
      "M8 8.4l1.8 1.8M11 5.4l1.8 1.8M11.4 11.6l1.8 1.8M14.4 8.6l1.8 1.8",
    ],
  },
  { key: "vgm", label: "VGM", paths: ["M4 6.5h16v12H4z", "M8.5 12.5l2.4 2.4 4.6-4.6"] },
  {
    key: "dg",
    label: "DG/ADR",
    paths: ["M12 3.4 20.6 12 12 20.6 3.4 12z", "M12 8.4v4.2M12 15.6v.1"],
  },
];
// Click cycle: n/a → done → pending → problem (nextCheck).
const CHECK_TEXT: Record<string, string> = { n: "n/a", g: "done", a: "pending", r: "problem" };
const CHECK_STYLE: Record<string, { box: string; text: string }> = {
  n: { box: "border-slate-200 bg-slate-50 text-slate-400", text: "text-slate-400" },
  g: { box: "border-emerald-500 bg-emerald-50 text-emerald-600", text: "text-emerald-600" },
  a: { box: "border-amber-500 bg-amber-50 text-amber-600", text: "text-amber-600" },
  r: { box: "border-red-500 bg-red-50 text-red-600", text: "text-red-600" },
};

// A transport table cell: the app's TD, with the card's 16px inset on the outer columns.
const LEG_TD = `${TD} first:pl-4 last:pr-4`;

// Two columns on wide screens: main cards on the left, the gate checklist on the right (380px, so
// the transport table fits the left column at 1440px with the menu open; user council x7 / W17).
const overviewGrid = "grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-5 items-start";

const LEG_DOT: Record<string, string> = {
  IN: "bg-indigo-500",
  OUT: "bg-amber-500",
  CFS: "bg-slate-400",
};

export function OverviewTab({
  m,
  save,
  saving,
  requestRelease,
  requesting,
  requestMrn,
  requestingMrn,
  refuse,
  override,
  withdrawOverride,
  setReleaseGate,
  verifyPin,
}: {
  m: GateMovement;
  save: Save;
  saving: boolean;
  requestRelease: () => void;
  requesting: boolean;
  requestMrn: () => void;
  requestingMrn: boolean;
  refuse: (reason: string) => Promise<unknown>;
  override: (reason: string) => Promise<unknown>;
  /** Takes back an override waiting for its second person (Owl Council 2, C12). */
  withdrawOverride: () => Promise<unknown>;
  setReleaseGate: (gate: string, ok: boolean, settle?: LineSettlement) => Promise<unknown>;
  verifyPin: (pin: string) => Promise<{ result: PinCheckResult; tries: number }>;
}) {
  // Release follows the release gates (see the Release gates card); nothing here sets it by hand.
  const release = releaseState(m);

  // Last "Ask for …" on this movement, shown next to its button.
  const lastOf = (kind: string) => [...m.events].reverse().find((e) => e.kind === kind);
  const lastRequest = lastOf("releaseRequested");
  const lastMrnRequest = lastOf("mrnRequested");
  const askedAt = (e: { at: string; by: string } | undefined) =>
    e ? (
      <span className={HINT}>
        asked {formatDateTime(e.at)}
        {e.by ? ` · ${e.by}` : ""}
      </span>
    ) : null;

  // Only the field changed goes to the server, which merges it into the legs as stored: a quick
  // second field save no longer undoes the first (user council W2).
  const setLeg = (leg: interfaces.GateTransportLeg["leg"], patch: Omit<GateLegChange, "leg">) => save({ legChange: { leg, ...patch } });

  const gateTimeOf = (l: interfaces.GateTransportLeg) => legGateTime(l, m);

  // Gate date and gate time edit the two halves of the same stamp: changing one keeps the
  // other (a time without a date lands on today, a date without a time at 00:00).
  const setLegStamp = (l: interfaces.GateTransportLeg, part: { date?: string; time?: string }) => {
    const current = parseStamp(gateTimeOf(l));
    if (part.date !== undefined && !part.date) return setLeg(l.leg, { gateTime: "" });
    if (part.time !== undefined && !part.time) {
      return setLeg(l.leg, { gateTime: current ? current.startOf("day").toISOString() : "" });
    }
    const date =
      part.date ?? (current ? current.format("YYYY-MM-DD") : dayjs().format("YYYY-MM-DD"));
    const time = part.time ?? (current ? current.format("HH:mm") : "00:00");
    return setLeg(l.leg, { gateTime: dayjs(`${date}T${time}`).toISOString() });
  };

  const cfs = m.transportLegs.find((l) => l.leg === "CFS");

  // The VGM icon is done once the cargo is re-weighed (the warehouse's re-weigh): then it is not
  // cycled by hand.
  const vgmLocked = !!m.reweigh;
  // Each click saves that one icon (merged on the server, so icons never undo each other) and shows
  // it at once; quick clicks on the same icon cycle from what is shown, not from the last answer.
  // A click is shown until the server agrees, or until none of that icon's saves is still waiting
  // (settledChecks, mock council S10-7).
  const [checkDraft, setCheckDraft] = useState<Partial<Record<CheckKey, string>>>({});
  const checkPending = useRef<Partial<Record<CheckKey, number>>>({});
  useEffect(() => setCheckDraft((d) => settledChecks(d, m.checklist, checkPending.current)), [m.checklist]);
  const checkOf = (key: CheckKey) => checkDraft[key] ?? m.checklist[key];
  const cycleCheck = (key: CheckKey) => {
    if (key === "vgm" && vgmLocked) return;
    const state = nextCheck(checkOf(key));
    setCheckDraft((d) => ({ ...d, [key]: state }));
    checkPending.current[key] = (checkPending.current[key] ?? 0) + 1;
    void Promise.resolve(save({ checkChange: { key, state } })).finally(() => {
      checkPending.current[key] = Math.max(0, (checkPending.current[key] ?? 1) - 1);
      // The last save of the icon is answered (or failed): what the server holds is shown.
      if (!checkPending.current[key]) {
        setCheckDraft((d) => {
          const rest = { ...d };
          delete rest[key];
          return rest;
        });
      }
    });
  };

  return (
    <div className="space-y-5">
      <div className={overviewGrid}>
        <div className="space-y-5 min-w-0">
          {/* ============ gate overview ============ */}
          <Section
            title="Gate overview"
            icon={<SafetyCertificateOutlined />}
            // Two columns by the card's own width, not the window's: the side menu takes its share (WHC-2574).
            bodyClassName="p-4 @container"
            extra={
              saving
                ? "saving…"
                : `updated ${formatDateTime(m.updatedAt)}${m.updatedBy ? ` · ${m.updatedBy}` : ""}`
            }
          >
            <div className="grid grid-cols-1 @xl:grid-cols-2 gap-x-6">
              <div>
                {/* This job is the position's page, so its reference is plain text. */}
                <FieldRow label={TERMS.warehouseRef}>
                  <span className={`${REF} font-semibold text-slate-900`}>{m.gateRef}</span>
                </FieldRow>
                {/* Saves the stored handling (Import / Export / Domestic), shown as Outbound / Inbound / Domestic; the server
                    moves the gate visit with it. Locked once anything is stamped. */}
                <FieldRow label={TERMS.direction}>
                  {m.gateIn || m.gateOut || m.impRelease || m.expDraft || m.expReceipt || m.container ? (
                    <Tooltip title={m.container ? `Direction is locked while the position is a house of container ${m.container.number}` : "Direction is locked once a gate stamp is recorded"}>
                      <span className="font-medium text-slate-900">{directionOfHandling(m.handling)}</span>
                    </Tooltip>
                  ) : (
                    <InlineSelect
                      value={m.handling}
                      options={HANDLINGS}
                      labels={directionOfHandling}
                      clearable={false}
                      onSave={(v) => v && save({ handling: v })}
                    />
                  )}
                </FieldRow>
                <FieldRow label="Freight mode">
                  <InlineSelect
                    value={m.freightMode}
                    options={FREIGHT_MODES}
                    onSave={(v) => save({ freightMode: v })}
                  />
                </FieldRow>
                <FieldRow label="Load type">
                  <InlineSelect
                    value={m.loadType}
                    options={LOAD_TYPES}
                    labels={(v) => loadTypeLabel(v, m.freightMode)}
                    onSave={(v) => save({ loadType: v })}
                  />
                </FieldRow>
                {/* The day the cargo is expected here: the shipment's ETA Warehouse/HUB, which follows its Master Job.
                    Read-only here - it is changed on the shipment or its Master Job, and the record catches up when opened. */}
                <FieldRow label="ETA Warehouse/HUB">
                  {m.etaWarehouse ? (
                    <Tooltip title="Follows the shipment and its Master Job - change it there">
                      <span className="font-medium text-slate-900">{formatDate(m.etaWarehouse)}</span>
                    </Tooltip>
                  ) : (
                    <span className={EMPTY}>{m.eta ? `— (ETA ${formatDate(m.eta)})` : "—"}</span>
                  )}
                </FieldRow>
                <FieldRow label="Free comments" tall>
                  <InlineTextarea
                    value={m.note}
                    placeholder="Add a comment…"
                    onSave={(v) => save({ note: v })}
                  />
                </FieldRow>
              </div>
              <div>
                {/* Status moves only through the stamps, Refuse and the supervisor override. */}
                <FieldRow label={TERMS.warehouseStatus}>
                  <Badge tone={STATUS_TONE[m.status] ?? ""}>{m.status || "—"}</Badge>
                </FieldRow>
                <FieldRow label="Customs status">
                  {/* A linked record's status follows its shipment: only customs clears the Customs line (Q18 (b)). */}
                  {customsFromShipment(m) ? (
                    <Tooltip title={CUSTOMS_FROM_SHIPMENT}>
                      <span className="font-medium text-slate-900">{m.customsStatus || "Not set"}</span>
                    </Tooltip>
                  ) : (
                    <InlineSelect
                      value={m.customsStatus}
                      options={CUSTOMS_STATUSES}
                      width={250}
                      clearable={false}
                      onSave={(v) => v && save({ customsStatus: v })}
                    />
                  )}
                </FieldRow>
                <FieldRow label={TERMS.releaseGates}>
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <Badge tone={release.tone} className="self-start">
                      {release.label}
                    </Badge>
                    {release.detail && <span className={`${HINT} break-words`}>{release.detail} · see {TERMS.releaseGates}</span>}
                  </div>
                </FieldRow>
                <FieldRow label="Ask for release">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      className={btnInline}
                      disabled={requesting || evidenceLocked(m) || notArrived(m)}
                      title={!evidenceLocked(m) && notArrived(m) ? NOT_ARRIVED_NO_RELEASE : undefined}
                      onClick={requestRelease}
                    >
                      Ask for release
                    </button>
                    {askedAt(lastRequest)}
                  </div>
                </FieldRow>
                <FieldRow label="Shipment Owner">
                  <ShipmentOwnerField m={m} save={save} />
                </FieldRow>
                <FieldRow label="Customer Contact">
                  <InlineText
                    value={m.customerContact}
                    placeholder="email@company.com"
                    onSave={(v) => save({ customerContact: v })}
                  />
                </FieldRow>
                <CustomsDocuments m={m} save={save} />
                <FieldRow label="Ask for MRN number">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      className={btnInline}
                      disabled={requestingMrn || !!m.mrn.trim() || evidenceLocked(m)}
                      onClick={requestMrn}
                    >
                      Ask for MRN number
                    </button>
                    {askedAt(lastMrnRequest)}
                  </div>
                </FieldRow>
              </div>
            </div>
          </Section>

          {/* ============ cargo details ============ */}
          <Section title="Cargo details" icon={<InboxOutlined />} bodyClassName="p-4 @container">
            <div className="grid grid-cols-1 @xl:grid-cols-2 gap-x-6">
              <div>
                <FieldRow label={TERMS.pieces}>
                  <span className="flex items-center gap-2">
                    <InlineNumber value={m.colli} onSave={(v) => save({ colli: v })} />
                    {figureFromTrip(m.tripFigures, "colli", m.colli) && <TripMarker x={m.tripFigures} />}
                  </span>
                </FieldRow>
                <FieldRow label="Type of packages">
                  <InlineSelect
                    value={m.packing}
                    options={PACKINGS}
                    onSave={(v) => save({ packing: v })}
                  />
                </FieldRow>
                <FieldRow label="Commodity">
                  <InlineText value={m.commodity} onSave={(v) => save({ commodity: v })} />
                </FieldRow>
                <FieldRow label="Cargo Stackability">
                  <YesNo
                    label="Cargo Stackability"
                    value={m.stackable}
                    neg="no"
                    onSave={(v) => save({ stackable: v })}
                  />
                </FieldRow>
              </div>
              <div>
                {/* Figures a Trucking trip wrote show it while unchanged; the warehouse may correct them. */}
                <FieldRow label={TERMS.weightKg}>
                  <span className="flex items-center gap-2">
                    <InlineNumber value={m.weightKg} onSave={(v) => save({ weightKg: v })} />
                    {figureFromTrip(m.tripFigures, "weightKg", m.weightKg) && <TripMarker x={m.tripFigures} />}
                  </span>
                </FieldRow>
                <FieldRow label={TERMS.volumeCbm}>
                  <span className="flex items-center gap-2">
                    <InlineNumber
                      value={m.measureCbm}
                      step={0.1}
                      suffix="cbm"
                      onSave={(v) => save({ measureCbm: v })}
                    />
                    {figureFromTrip(m.tripFigures, "measureCbm", m.measureCbm) && <TripMarker x={m.tripFigures} />}
                  </span>
                </FieldRow>
                <FieldRow label="IMO / DG">
                  {/* Taking the mark off a record linked to a shipment is a manager's, with a reason (Test Council S5-04). */}
                  <DangerousField m={m} save={save} />
                </FieldRow>
                {m.dangerousGoods && (
                  <FieldRow label="UN Number">
                    <UnNumberInput value={m.unNumber} onSave={(v) => save({ unNumber: v })} />
                  </FieldRow>
                )}
              </div>
            </div>
          </Section>

          {/* ============ transport ============ */}
          {/* Fixed column widths and the gate day and time in one column, so the table fits the left
              column at 1440px (user council x7 / W17: the plate and "Gate time" were cut off). */}
          <Section title="Transport" icon={<CarOutlined />} bodyClassName="overflow-x-auto">
            <table className="w-full min-w-[640px] table-fixed border-collapse">
              <colgroup>
                <col className="w-[64px]" />
                <col />
                <col className="w-[96px]" />
                <col />
                <col className="w-[144px]" />
                <col className="w-[200px]" />
              </colgroup>
              <thead>
                <tr>
                  {["Leg", "Transport company", TERMS.plate, TERMS.driver, "Phone", "Gate day · time"].map((h) => (
                    // Headings wrap: in the narrow company column "Transport company" ran into "Plate".
                    <th key={h} className={`${TH} !whitespace-normal first:pl-4 last:pr-4`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="[&>tr:last-child>td]:border-b-0">
                {m.transportLegs
                  .filter((l) => l.leg !== "CFS")
                  .map((l) => {
                    // Filled by a Trucking trip: read-only here, changed only by the trip - but for the
                    // truck of goods the customer brings, which only the gate sees.
                    if (tripLabel(l)) {
                      const shown = (v: string, cls = "") => <span className={`block py-1 ${v ? "text-slate-900" : EMPTY} ${cls}`}>{v || "—"}</span>;
                      const stamp = parseStamp(gateTimeOf(l));
                      const typed = isCustomerDelivery(l);
                      return (
                        <tr key={l.leg} className="bg-indigo-50/40">
                          <td className={LEG_TD}>
                            <span className="inline-flex items-center gap-2 font-bold tracking-wide text-slate-700">
                              <i className={`w-2 h-2 rounded-sm ${LEG_DOT[l.leg]}`} />
                              {l.leg}
                            </span>
                            <TripMarker x={l} className="ml-2" />
                          </td>
                          <td className={LEG_TD}>{shown(l.company)}</td>
                          <td className={LEG_TD}>{typed ? <InlineText value={l.plate} mono onSave={(v) => setLeg(l.leg, { plate: v })} /> : shown(l.plate, "tabular-nums")}</td>
                          <td className={LEG_TD}>{typed ? <InlineText value={l.driver} onSave={(v) => setLeg(l.leg, { driver: v })} /> : shown(l.driver)}</td>
                          <td className={LEG_TD}>
                            {typed ? <InlineText value={l.phone} className="!text-slate-500" onSave={(v) => setLeg(l.leg, { phone: v })} /> : shown(l.phone, "!text-slate-500")}
                          </td>
                          <td className={LEG_TD}>{shown(stamp ? stamp.format("DD.MM.YYYY HH:mm") : "", "!text-slate-500 tabular-nums")}</td>
                        </tr>
                      );
                    }
                    return (
                    <tr key={l.leg}>
                      <td className={LEG_TD}>
                        <span className="inline-flex items-center gap-2 font-bold tracking-wide text-slate-700">
                          <i className={`w-2 h-2 rounded-sm ${LEG_DOT[l.leg]}`} />
                          {l.leg}
                        </span>
                      </td>
                      <td className={LEG_TD}>
                        <InlineText
                          value={l.company}
                          placeholder="not assigned"
                          className="placeholder:italic"
                          onSave={(v) => setLeg(l.leg, { company: v })}
                        />
                      </td>
                      <td className={LEG_TD}>
                        <InlineText
                          value={l.plate}
                          mono
                          onSave={(v) => setLeg(l.leg, { plate: v })}
                        />
                      </td>
                      <td className={LEG_TD}>
                        <InlineText value={l.driver} onSave={(v) => setLeg(l.leg, { driver: v })} />
                      </td>
                      <td className={LEG_TD}>
                        <InlineText
                          value={l.phone}
                          className="!text-slate-500"
                          onSave={(v) => setLeg(l.leg, { phone: v })}
                        />
                      </td>
                      <td className={LEG_TD}>
                        <span className="flex items-center gap-1">
                          <InlineDate
                            value={gateTimeOf(l)}
                            className="!text-slate-500 !w-[104px]"
                            onSave={(v) => setLegStamp(l, { date: v })}
                          />
                          <InlineTime
                            value={gateTimeOf(l)}
                            className="!text-slate-500 !w-[68px]"
                            onSave={(v) => setLegStamp(l, { time: v })}
                          />
                        </span>
                      </td>
                    </tr>
                    );
                  })}
              </tbody>
            </table>
          </Section>
        </div>

        <div className="space-y-5 min-w-0">
          {/* ============ pick-up PIN (linked outbound) ============ */}
          {m.pickup && !m.impRelease && <PickupPinCheck m={m} verifyPin={verifyPin} />}

          {/* ============ ready for pick-up, and who took the cargo (Owl Council 2, S9, C12) ============ */}
          <PickupCard m={m} />

          {/* ============ release gates ============ */}
          <ReleaseGatesPanel m={m} refuse={refuse} override={override} withdrawOverride={withdrawOverride} setReleaseGate={setReleaseGate} />

          {/* ============ damage / short / over ============ */}
          <ExceptionsPanel m={m} />

          {/* ============ container (one container, many positions) ============ */}
          {m.container && <ContainerCard m={m} />}

          {/* ============ charges to bill (Owl Council 2, F5) ============ */}
          <ChargesToBillCard shipmentId={m.shipmentId} movementId={m.id} className="" />

          {/* ============ re-weigh (LCL) ============ */}
          <ReweighSection m={m} informHref={m.warehouseTaskId ? positionRemeasurementHref(m.warehouseTaskId) : undefined} />

          {/* ============ storage clock ============ */}
          <StorageSection m={m} save={save} />

          {/* ============ gate checklist ============ */}
          <Section title="Gate checklist" icon={<CheckSquareOutlined />}>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {CHECKS.map((c) => {
                const locked = c.key === "vgm" && vgmLocked;
                const st = locked ? "g" : (checkOf(c.key) ?? "n");
                const style = CHECK_STYLE[st]!;
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => cycleCheck(c.key)}
                    aria-label={`${c.label} — ${CHECK_TEXT[st]}`}
                    title={
                      locked && m.reweigh
                        ? `Re-weighed ${kgText(m.reweigh.weighedKg)} ${formatDateTime(m.reweigh.weighedAt)}${m.reweigh.weighedBy ? ` by ${m.reweigh.weighedBy}` : ""}`
                        : "Click to change: n/a → done → pending → problem"
                    }
                    className={`flex flex-col items-center gap-1 bg-transparent border-0 p-1 rounded-lg ${locked ? "cursor-default" : "cursor-pointer hover:bg-slate-50"}`}
                  >
                    <span
                      className={`w-9 h-9 rounded-lg border flex items-center justify-center transition-colors ${style.box}`}
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={1.7}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        {c.paths.map((d) => (
                          <path key={d} d={d} />
                        ))}
                      </svg>
                    </span>
                    <span className={LABEL_TEXT}>
                      {c.label}
                    </span>
                    <span className={`text-[11px] ${style.text}`}>{CHECK_TEXT[st]}</span>
                  </button>
                );
              })}
            </div>
          </Section>

          {/* ============ CFS ============ */}
          {cfs && (
            <Section
              title="CFS information"
              icon={<CarOutlined />}
              bodyClassName="overflow-x-auto"
            >
              <table className="w-full border-collapse text-[13px]">
                <tbody>
                  {[
                    {
                      label: "Transport company",
                      cell: (
                        <InlineText
                          value={cfs.company}
                          placeholder="not assigned"
                          className="placeholder:italic"
                          onSave={(v) => setLeg("CFS", { company: v })}
                        />
                      ),
                    },
                    {
                      label: TERMS.plate,
                      cell: (
                        <InlineText
                          value={cfs.plate}
                          mono
                          onSave={(v) => setLeg("CFS", { plate: v })}
                        />
                      ),
                    },
                    {
                      label: TERMS.driver,
                      cell: (
                        <InlineText
                          value={cfs.driver}
                          onSave={(v) => setLeg("CFS", { driver: v })}
                        />
                      ),
                    },
                    {
                      label: "Phone Number",
                      cell: (
                        <InlineText
                          value={cfs.phone}
                          phone
                          className="!text-slate-500"
                          onSave={(v) => setLeg("CFS", { phone: v })}
                        />
                      ),
                    },
                    {
                      label: "Gate date",
                      cell: (
                        <InlineDate
                          value={gateTimeOf(cfs)}
                          className="!text-slate-500"
                          onSave={(v) => setLegStamp(cfs, { date: v })}
                        />
                      ),
                    },
                    {
                      label: "Gate time",
                      cell: (
                        <InlineTime
                          value={gateTimeOf(cfs)}
                          className="!text-slate-500"
                          onSave={(v) => setLegStamp(cfs, { time: v })}
                        />
                      ),
                    },
                    {
                      label: "CFS Customs Number",
                      cell: (
                        <InlineText
                          value={m.cfsCustomsNumber}
                          mono
                          onSave={(v) => save({ cfsCustomsNumber: v })}
                        />
                      ),
                    },
                    {
                      label: "CFS Customs Procedure",
                      cell: (
                        <InlineSelect
                          value={m.cfsCustomsProcedure}
                          options={CUSTOMS_MODES}
                          onSave={(v) => save({ cfsCustomsProcedure: v })}
                        />
                      ),
                    },
                  ].map((row) => (
                    <tr key={row.label} className="border-b border-slate-100 last:border-b-0">
                      <th className={`text-left px-4 py-1.5 w-[170px] ${LABEL_TEXT}`}>
                        {row.label}
                      </th>
                      <td className="px-4 py-1.5">{row.cell}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}

// Opens focused when IMO / DG is switched to yes.
function UnNumberInput({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  return (
    <Input
      size="small"
      variant="borderless"
      autoFocus={!value}
      maxLength={12}
      defaultValue={value}
      placeholder="e.g. UN 1263"
      className="!text-[13px] -ml-[7px] hover:!bg-slate-50 tabular-nums font-medium w-[160px]"
      onBlur={(e) => e.target.value.trim() !== value && onSave(e.target.value.trim())}
      onPressEnter={(e) => e.currentTarget.blur()}
    />
  );
}

// The storage clock of this record (one calculation, made by the server): it starts at the
// receipt — the gate-in for inbound cargo; for outbound cargo the tick-off at the stripping tally
// of its container, or without a tally the "Received in warehouse" date (the truck's gate-in is the
// pick-up, never the receipt) — and stops at the WH release (outbound cargo also at its gate-out;
// inbound cargo stuffed in an export container at that container's gate-out; an inbound truck's
// gate-out is the delivering truck leaving). Free days: empty = the default (7). Each change is logged.
/** The typed "Received in warehouse" date's row, which the gate job's steps jump to (loose import cargo, Q19). */
export const RECEIVED_DATE_ID = "received-in-warehouse";

/** The typed date's hint on loose LCL cargo not re-weighed (owner's answer R26: the desk's date stays the escape). */
export const TYPED_DATE_SKIPS_REWEIGH = "Loose LCL cargo is normally re-weighed first, then received on the phone — this date receives it without the re-weigh.";

// The Shipment Owner resolves the record's exception holds: on a linked record, or while a hold is open, only a
// manager changes it (Test Council S3-02); everybody else reads it.
function ShipmentOwnerField({ m, save }: { m: GateMovement; save: Save }) {
  const { user } = useAuth();
  if (!isManager(user) && ownerChangeNeedsManager(m)) {
    return (
      <div className="flex flex-col gap-0.5 min-w-0">
        <span className="break-words">{shipmentOwnerOf(m.shipmentOwner) || <span className={EMPTY}>—</span>}</span>
        <span className={HINT}>{ownerManagerHint(m)}</span>
      </div>
    );
  }
  return <InlineUser label="Shipment Owner" value={shipmentOwnerOf(m.shipmentOwner)} placeholder={shipmentOwnerHint(m)} onSave={(v) => save({ shipmentOwner: v })} />;
}

function StorageSection({ m, save }: { m: GateMovement; save: Save }) {
  const { user } = useAuth();
  const manager = isManager(user);
  const outbound = m.visit === "výdej";
  const s = m.storage;
  return (
    <Section title="Storage" icon={<FieldTimeOutlined />}>
      <FieldRow label="Clock">
        <span className="font-medium text-slate-900">
          <StorageLine s={s} />
        </span>
      </FieldRow>
      {outbound && (m.receivedAt || m.container?.tallyRequired) ? (
        // An import house is received by its tick-off at the stripping tally, loose import cargo (no
        // container) by its receipt (Q19): the date follows it.
        <FieldRow label="Received in warehouse">
          <span className="text-slate-700">
            {m.receivedAt ? `${formatDateTime(m.receivedAt)} — ` : "Not yet — "}
            {m.container ? `set by the stripping tally of container ${m.container.number}` : "set by the receipt — a manager voids it, or moves it earlier"}
          </span>
          {/* A manager may move the receipt's day earlier, with a reason (R28). */}
          {m.receivedAt && !m.container && manager && <MoveReceiptDayEarlier m={m} save={save} />}
        </FieldRow>
      ) : outbound ? (
        <FieldRow label="Received in warehouse" id={RECEIVED_DATE_ID}>
          <span className="inline-flex flex-col">
            <InlineDate value={m.loadInDate} onSave={(v) => save({ loadInDate: v })} />
            {/* Loose LCL cargo is re-weighed before its phone receipt; this date is the desk's way past it (R26). */}
            {isLooseImport(m) && reweighMissing(m) && <span className={HINT}>{TYPED_DATE_SKIPS_REWEIGH}</span>}
          </span>
        </FieldRow>
      ) : (
        <FieldRow label="Received">
          <span className="text-slate-700">{s.startDate ? `${formatDate(s.startDate)} — the gate-in` : "at the gate-in"}</span>
        </FieldRow>
      )}
      {m.leftAt && (
        <FieldRow label="Left">
          <span className="text-slate-700">
            {formatDateTime(m.leftAt)} — in container {m.container?.number ?? ""} (its gate-out stopped the clock)
          </span>
        </FieldRow>
      )}
      {m.impRelease && (
        <FieldRow label={TERMS.whRelease}>
          <span className="text-slate-700">
            {formatDateTime(m.impRelease)}
            {manager && <SetRealReleaseTime m={m} />}
          </span>
        </FieldRow>
      )}
      <FieldRow label="Free days">
        <FreeDaysInput value={m.freeDays} onSave={(v) => Promise.resolve(save({ freeDays: v }, { rethrow: true }))} />
      </FieldRow>
      {s.started && (
        <FieldRow label="Last free day">
          <span className="text-slate-700">{formatDate(s.lastFreeDay)}</span>
        </FieldRow>
      )}
      <p className={`${HINT} mt-2 mb-0`}>
        The receipt day is day 1; calendar days in Prague time. After the free days CZK 22 per W/M a day, at least CZK 120.
      </p>
    </Section>
  );
}

// The customs procedure and the MRNs (Owl Council 2, C1 / C3). Outbound cargo has two MRNs: the one
// it arrived under, and the one of the document it leaves under - the declaration that released it,
// or the onward T1 - which is what the Customs line reads. Each is checked for an MRN's format. On a
// record linked to a shipment the procedure, and an MRN already recorded, are a manager's to change,
// with a reason; anyone records an MRN the first time.
function CustomsDocuments({ m, save }: { m: GateMovement; save: Save }) {
  const { user } = useAuth();
  const manager = isManager(user);
  const [pending, setPending] = useState<{ patch: CustomsPatch; what: string } | null>(null);
  // A change the reason dialog was closed on: the fields go back to what is stored.
  const [shown, setShown] = useState(0);
  const change = (patch: CustomsPatch) => {
    const what = customsChangeNeedsManager(m, patch);
    if (!what.length) return save(patch as Parameters<Save>[0]);
    setPending({ patch, what: what.join(" and ") });
  };
  const managersOnly = (patch: CustomsPatch) => !manager && customsChangeNeedsManager(m, patch).length > 0;
  const readOnly = (value: string) => (
    <Tooltip title={CUSTOMS_MANAGER_ONLY}>
      <span className="font-medium text-slate-900 tabular-nums">{value || "—"}</span>
    </Tooltip>
  );
  const two = hasDepartureMrn(m);
  const shipmentMode = shipmentProcedureDiffering(m);
  // An export position coming in shows the declaration's MRN copied from the shipment too (Owl Council 2, C5).
  const showDeparture = showsDepartureMrn(m);
  return (
    <>
      <FieldRow label="Customs procedure">
        {managersOnly({ customsMode: "" }) ? (
          readOnly(m.customsMode)
        ) : (
          <InlineSelect key={`mode-${shown}`} value={m.customsMode} options={CUSTOMS_MODES} clearable={false} onSave={(v) => v && v !== m.customsMode && change({ customsMode: v })} />
        )}
        {/* As the Read me promises (WHC-2420): the shipment's procedure as the gate last read it (see procedureMark). */}
        {shipmentMode && (
          <Tooltip
            title={`${shipmentMode.exact ? "The shipment's customs procedure as the gate last read it from Shipments (within a few minutes)." : "As the record's History last noted it from the shipment."} The procedure is never copied again: a manager changes it here, with a reason.`}
          >
            <span className="block text-[11px] text-amber-700">differs from shipment ({shipmentMode.mode})</span>
          </Tooltip>
        )}
      </FieldRow>
      {/* Export cargo leaves in a container under this MRN: the container's gate-out asks for it (Owl Council 2, C5). */}
      <FieldRow label={two ? "Arrival MRN" : m.handling === "Export" ? "Export MRN" : "MRN Number"}>
        {managersOnly({ mrn: "" }) ? (
          readOnly(m.mrn)
        ) : (
          <InlineText key={`mrn-${shown}`} value={m.mrn} mono placeholder={MRN_PLACEHOLDER} check={(v) => mrnFieldProblem(m, "mrn", v)} onSave={(v) => change({ mrn: cleanMrn(v) })} />
        )}
        {/* A hint only, nothing is held for it (Test Council S3-Q3). */}
        {!mrnCheckCharOk(m.mrn) && <span className="block text-[11px] text-amber-700">{MRN_CHECK_CHAR_HINT}</span>}
      </FieldRow>
      {showDeparture && (
        <FieldRow label="Release / departure MRN">
          <div className="flex flex-col gap-0.5 min-w-0">
            {departureMrnReadOnly(m) ? (
              <span className="font-medium text-slate-900 tabular-nums">{m.departureMrn || "—"}</span>
            ) : managersOnly({ departureMrn: "" }) ? (
              readOnly(m.departureMrn)
            ) : (
              <InlineText
                key={`dep-${shown}`}
                value={m.departureMrn ?? ""}
                mono
                placeholder={MRN_PLACEHOLDER}
                check={(v) => mrnFieldProblem(m, "departureMrn", v)}
                onSave={(v) => change({ departureMrn: cleanMrn(v) })}
              />
            )}
            {!mrnCheckCharOk(m.departureMrn) && <span className="text-[11px] text-amber-700">{MRN_CHECK_CHAR_HINT}</span>}
            {/* Copied from the shipment's clearance, it passes no Customs line as a transit document (Test Council S3-03). */}
            {!!m.departureMrn && m.customsMode === "T1" && mrnCopiedFromShipment(m.departureMrnBy) && <span className="text-[11px] text-amber-700">{COPIED_MRN_NO_TRANSIT}</span>}
            {/* Stored so before it was refused: the Customs line holds until the right document is recorded (CU30-2174). */}
            {arrivalMrnReused(m) && m.handling !== "Domestic" && <span className="text-[11px] text-red-600">{ARRIVAL_MRN_REUSED}</span>}
            <span className={HINT}>
              {m.departureMrn
                ? `The document the goods leave under${m.departureMrnBy ? ` · recorded by ${m.departureMrnBy}` : ""}`
                : "The document the goods leave under: the declaration that released them, or the onward T1. The Customs line reads this one."}
            </span>
          </div>
        </FieldRow>
      )}
      <ReasonModal
        open={!!pending}
        title={`Change the ${pending?.what ?? "customs details"}`}
        hint="This position is linked to a shipment: its customs procedure and a recorded MRN decide whether the Customs line passes. The change and your reason are kept in the record's History."
        okText="Change"
        minLength={CUSTOMS_REASON_MIN}
        onClose={() => {
          setPending(null);
          setShown((n) => n + 1);
        }}
        // A refusal is rethrown, so the dialog stays open with the reason typed (ReasonModal).
        onSubmit={(reason) => Promise.resolve(save({ ...(pending?.patch ?? {}), customsChangeReason: reason } as Parameters<Save>[0], { rethrow: true }))}
      />
    </>
  );
}

// A manager sets the time the truck really left on a WH release stamped later (Owl Council 2, W11):
// earlier than the stamp, at most 24 hours, with a reason. The storage clock stops on that day and a
// linked shipment gets the new released day.
function SetRealReleaseTime({ m }: { m: GateMovement }) {
  const toast = useToast();
  // The record's own hook (its row is cached by the gate job): the answer is written into it, and what the
  // server builds from the record (the storage clock, stock, the shipment's released day) is read again.
  const { setReleaseTime } = useGateMovement(m.id);
  const [open, setOpen] = useState(false);
  const stampedAt = releaseStampedAt(m);
  const [time, setTime] = useState(() => dayjs(m.impRelease ?? undefined).subtract(1, "hour"));
  const problem = releaseTimeProblem({ stampedAt, released: m.impRelease ?? null, wanted: time.toISOString() });
  return (
    <>
      <button type="button" className={`${LINK} ml-2 bg-transparent border-none p-0 cursor-pointer text-[13px]`} onClick={() => setOpen(true)}>
        Set the real time…
      </button>
      <ReasonModal
        open={open}
        title="Set the real release time"
        hint={`The truck left before the release was stamped${stampedAt ? ` (${formatDateTime(stampedAt)})` : ""}. Set when it really left: at most 24 hours before the stamp. The storage clock stops on that day and a linked shipment gets the new released day. The old time and your reason are kept in History.`}
        okText="Set the time"
        minLength={RELEASE_TIME_REASON_MIN}
        onClose={() => setOpen(false)}
        // A refusal is rethrown, so the dialog stays open with the reason typed (ReasonModal).
        onSubmit={async (reason) => {
          if (problem) throw new Error(problem);
          await setReleaseTime.mutateAsync({ releasedAt: time.toISOString(), reason }).then(
            () => toast.success("Release time set — logged on the movement"),
            (e) => {
              toast.error(errorMessage(e, "Failed to set the release time"));
              throw e;
            },
          );
        }}
      >
        <div className="mb-3 flex flex-col gap-1">
          <DatePicker showTime={{ format: "HH:mm" }} format="DD.MM.YYYY HH:mm" allowClear={false} value={time} onChange={(d) => d && setTime(d)} aria-label="The time the truck really left" />
          {problem && <span className="text-[12px] text-red-600">{problem}</span>}
        </div>
      </ReasonModal>
    </>
  );
}

// A manager moves the day a receipt set earlier, with a reason (owner's answer R28): the counted
// facts stay, the storage clock starts on the new day and the shipment is told. Later is voiding
// the receipt (the server refuses it).
function MoveReceiptDayEarlier({ m, save }: { m: GateMovement; save: Save }) {
  const [open, setOpen] = useState(false);
  const receiptDay = m.loadInDate || (m.receivedAt ? dayjs(m.receivedAt).format("YYYY-MM-DD") : "");
  const [day, setDay] = useState(() => dayjs(receiptDay || undefined).subtract(1, "day"));
  return (
    <>
      <button type="button" className={`${LINK} ml-2 bg-transparent border-none p-0 cursor-pointer text-[13px]`} onClick={() => setOpen(true)}>
        Move earlier…
      </button>
      <ReasonModal
        open={open}
        title="Move the receipt's day earlier"
        hint="The cargo came earlier than its receipt says. The counted colli, condition and location stay; the storage clock starts on the new day and the shipment gets it. To move it later, void the receipt. The reason is logged."
        okText="Move earlier"
        minLength={MIN_REASON}
        onClose={() => setOpen(false)}
        // A refusal is rethrown, so the dialog stays open with the reason typed (ReasonModal).
        onSubmit={(reason) => Promise.resolve(save({ loadInDate: day.format("YYYY-MM-DD"), receivedDateReason: reason }, { rethrow: true }))}
      >
        <div className="mb-3">
          <DatePicker
            format="DD.MM.YYYY"
            allowClear={false}
            value={day}
            onChange={(d) => d && setDay(d)}
            disabledDate={(d) => !!receiptDay && d.format("YYYY-MM-DD") >= receiptDay}
            aria-label="Received in warehouse"
          />
        </div>
      </ReasonModal>
    </>
  );
}

// Free days of this record; empty = the default (7). Saved on leaving the field, read from the text in the box (the box
// rounds and clamps only after the blur); a refused save puts the stored figure back (WHC-0568, WHC-1811).
function FreeDaysInput({ value, onSave }: { value: number | null; onSave: (v: number | null) => Promise<unknown> }) {
  const [draft, setDraft] = useState<number | null>(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <span className="inline-flex items-center gap-1.5">
      <InputNumber
        size="small"
        variant="borderless"
        min={0}
        max={365}
        precision={0}
        controls={false}
        placeholder="7 (default)"
        aria-label="Free days"
        value={draft}
        className="!text-[13px] -ml-[7px] hover:!bg-slate-50 w-[110px] tabular-nums font-medium"
        onChange={(v) => setDraft(v == null ? null : Number(v))}
        onBlur={(e) => {
          const n = freeDaysOnLeave(e.target.value, value);
          setDraft(n);
          if (n !== value) onSave(n).catch(() => setDraft(value));
        }}
        onPressEnter={(e) => (e.target as HTMLInputElement).blur()}
      />
      <span className="text-slate-400">days</span>
    </span>
  );
}

// The container this position is a house of: which one, its state, and the house's own state in
// it (stuffed / the tally), with a link to the container page.
function ContainerCard({ m }: { m: GateMovement }) {
  const c = m.container!;
  const kind = containerKind(c.direction);
  return (
    <Section
      title="Container"
      icon={<ContainerOutlined />}
      extra={
        <Link href={`/warehouse/containers/${c.id}`} className={`font-semibold ${LINK}`}>
          Open container
        </Link>
      }
    >
      <FieldRow label="Container">
        <span className="flex flex-wrap items-center gap-2">
          <span className={`${REF} font-semibold text-slate-900`}>{c.number}</span>
          <Badge tone={kind === "export" ? "i" : "b"}>{KIND_LABEL[kind]}</Badge>
          <Badge tone={CONTAINER_STATUS_TONE[c.status] ?? ""}>{c.status}</Badge>
        </span>
      </FieldRow>
      {/* An import box's papers seal is not named before its stripping began: its door seal is read blind at the customs step (S5-03). */}
      {(c.equipment || c.seal) && (
        <FieldRow label="Type · seal">
          <span className="text-slate-700">
            {c.equipment || "—"} · <span className="tabular-nums">{houseBoxSealShown(c) === null ? "compared with the door at the customs step" : c.seal || "no seal yet"}</span>
          </span>
        </FieldRow>
      )}
      <FieldRow label={TERMS.containerGateIn}>
        <span className="text-slate-700">{c.gateInAt ? formatDateTime(c.gateInAt) : "Not yet"}</span>
      </FieldRow>
      {kind === "export" ? (
        <FieldRow label={TERMS.stuffed}>
          {c.stuffedAt ? (
            <span className="text-slate-700">
              <Badge tone="i">Stuffed</Badge> {formatDateTime(c.stuffedAt)}
              {c.stuffedBy ? ` · ${c.stuffedBy}` : ""}
            </span>
          ) : (
            <span className="text-slate-500">Planned — not stuffed yet</span>
          )}
        </FieldRow>
      ) : (
        <FieldRow label="Tally">
          {c.tallyOutcome ? (
            <span className="text-slate-700">
              <Badge tone={TALLY_TONE[c.tallyOutcome] ?? ""}>{TALLY_LABEL[c.tallyOutcome] ?? c.tallyOutcome}</Badge>
              {c.tallyPieces != null ? ` ${c.tallyPieces} of ${m.colli} colli` : ""}
              {c.tickedAt ? ` · ${formatDateTime(c.tickedAt)}` : ""}
              {c.tickedBy ? ` · ${c.tickedBy}` : ""}
              {/* The condition and location noted at the tick; red when not Good — it may be damaged (Q20). */}
              {conditionAndLocation(c.tallyCondition, c.tallyLocation) && (
                <span className={`block ${conditionNotGood(c.tallyCondition) ? "font-semibold text-red-600" : "text-slate-500"}`}>
                  {conditionAndLocation(c.tallyCondition, c.tallyLocation)}
                </span>
              )}
            </span>
          ) : (
            <span className="text-slate-500">{c.tallyRequired ? "Not tallied yet — received when ticked off at the stripping tally" : "Registered before the stripping tally — received by the date on Storage"}</span>
          )}
        </FieldRow>
      )}
      <FieldRow label={TERMS.containerGateOut}>
        <span className="text-slate-700">{c.gateOutAt ? formatDateTime(c.gateOutAt) : "Not yet"}</span>
      </FieldRow>
    </Section>
  );
}
