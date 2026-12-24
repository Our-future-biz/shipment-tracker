"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert, Dropdown, Modal, Spin, Tabs, Tooltip } from "antd";
import { AskManagerToRelease, ReleaseStopAlert } from "@/components/finance/ReleasePaymentWarning";
import { CheckCircleOutlined, DownOutlined, PrinterOutlined, ReloadOutlined, RightOutlined } from "@ant-design/icons";
import { useGateMovement, useStampMovement, type GateMovement, type GateStampKind } from "@/hooks/useGateLog";
import { releaseStopOf } from "@/lib/paymentWarnings";
import { shipmentNotReadOf } from "../../_lib/shipmentNotRead";
import { useToast } from "@/lib/toast";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatDateTime } from "@/lib/date";
import { ConfirmModal } from "@/components/ConfirmModal";
import type { controllers } from "@/lib/api/client";
import { TERMS } from "@/app/warehouse/_lib/glossary";
import { useUrlParam } from "@/hooks/useUrlParam";
import { positionRemeasurementHref } from "@/lib/warehouseLinks";
import { freeTimeText, storageHint } from "@/app/warehouse/_lib/storageText";
import { CustomsDeadlineChip } from "@/app/warehouse/_lib/customsDeadline";
import { movementCustomsClock } from "@/app/warehouse/_lib/customsClock";
import { dockSlotText } from "@/app/warehouse/_lib/worklist";
import { missingRecordText } from "@/app/warehouse/_lib/loadFailure";
import { errorMessage, hasAnyStamp, isManager, nf, requiredSurveyPhase } from "../../_lib/gate";
import { unsurveyedTargets } from "../../_lib/surveyEvidence";
import { cargoLeg, gateSteps, isOutbound, jobCancelled, MIN_REASON, releaseConfirmText, stampConfirmText, stampPrecheck, voidBlocked, voidsGateOutToo, type GateStep } from "../../_lib/steps";
import { PrintLabelsModal } from "../PrintLabelsModal";
import { btnDefault, btnPrimary } from "./fields";
import { OverviewTab, RECEIVED_DATE_ID } from "./OverviewTab";
import { SurveyTab } from "./SurveyTab";
import { ShipmentManagementTab } from "./ShipmentManagementTab";
import { customsHeld, ReasonModal } from "./ReleaseGatesPanel";
import { saveQueue, type GateFieldChange } from "../../_lib/transportLegs";
import { HistoryTab } from "./HistoryTab";
import { VOID_TAKES_DAY_BACK, voidNoticeTitle } from "../../_lib/history";
import { ReweighModal } from "./ReweighSection";
import { lastReceipt } from "@/app/warehouse/_lib/tallyCondition";
import { LifecycleStrip } from "@/app/warehouse/_components/LifecycleStrip";
import { HandoverModal, type HandoverInput } from "@/app/warehouse/_components/HandoverModal";
import { announcedOf, announcedPlatesOf, notedOf } from "../../_lib/releaseProof";
import { Badge } from "@/components/Badge";
import { CARD, EMPTY, HINT, ICON_BTN_GHOST, LABEL_TEXT, LINK, PAGE_TITLE, REF } from "@/styles/ui";
import { BackLink } from "@/components/BackLink";

// The job's tab lives in the URL (?tab=survey), so refresh, Back and shared links keep it.
const TABS = ["overview", "survey", "shipman", "history"] as const;
type Tab = (typeof TABS)[number];
/** A WH release the server refused until a manager gives a reason: its sentence, and what was sent with it. */
type HeldRelease = { label: string; message: string; handover?: HandoverInput; given: Pick<controllers.GateStampRequest, "paymentOverrideReason" | "shipmentUnreadReason"> };
// The shipment did not answer: what is on the page is what was read before (N50).
const SHIPMENT_NOT_READ_NOW = "The shipment could not be read just now — the customs status shown is the one read before. Try again in a moment.";
// The Gate Log list, now a tab of the Warehouse page.
const GATE_LOG_HREF = "/warehouse?tab=gatelog";

/** The phone's receipt screen of a position (floor mode, FloorReceipt). */
export const floorReceiptHref = (movementId: string) => `/warehouse/floor/${encodeURIComponent(movementId)}?view=receipt`;

/** Dock & Yard → Dock Schedule with the booking form open for this position. */
export const dockBookingHref = (movementId: string) => `/warehouse?tab=dock&book=${encodeURIComponent(movementId)}`;

// Status cards under the header: customs status, storage (the warehouse's one storage clock:
// days in the warehouse, free days left or chargeable, estimated charge) and the vehicle at the
// gate — the incoming truck (IN leg) for inbound cargo, the outgoing one (OUT leg) for outbound.
function StatusCards({ m, onRefreshCustoms, refreshing }: { m: GateMovement; onRefreshCustoms?: () => void; refreshing?: boolean }) {
  const s = m.storage;
  const storage = !s.started
    ? {
        value: "—",
        tone: EMPTY,
        sub: !isOutbound(m)
          ? "Not started — starts at the gate-in"
          : m.container?.tallyRequired
            ? `Not started — starts at the tick-off in container ${m.container.number}`
            : "Not started — starts at the receipt (or the “Received in warehouse” date on Overview)",
      }
    : s.chargeableDays > 0
      ? { value: `+${s.chargeableDays}`, tone: "text-red-600", sub: `Day ${s.daysInWarehouse} · ${freeTimeText(s)} · est. CZK ${nf(s.estimatedCzk)}` }
      : { value: String(s.freeDaysLeft), tone: s.state === "Expiring" ? "text-amber-600" : "text-emerald-600", sub: `Day ${s.daysInWarehouse} · ${freeTimeText(s)}` };

  // The truck the cargo moves on now: Domestic cargo leaves on its OUT leg once it has arrived.
  const out = cargoLeg(m) === "OUT";
  const leg = m.transportLegs.find((l) => l.leg === cargoLeg(m));
  const driver = leg?.driver || m.driver;
  const plate = leg?.plate || m.plate;
  const stampAt = out ? m.gateOut : m.gateIn;
  const gateTime = leg?.gateTime ? formatDateTime(leg.gateTime) : stampAt ? formatDateTime(stampAt) : "";

  const card = `${CARD} px-4 py-3 min-w-0`;
  const line = (k: string, v: string, mono = false) => (
    <div className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
      <span className="text-slate-500 shrink-0">{k}</span>
      <span className={`ml-auto min-w-0 text-right font-semibold text-slate-900 break-words ${mono ? "tabular-nums" : ""}`}>{v || "—"}</span>
    </div>
  );

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-3">
      <div className={card}>
        <div className="flex items-center gap-2">
          <span className={LABEL_TEXT}>Customs status</span>
          {onRefreshCustoms && (
            <Tooltip title="Read the customs status from the shipment now">
              <button
                type="button"
                aria-label="Read the customs status from the shipment now"
                className={`${ICON_BTN_GHOST} ml-auto -my-1.5`}
                onClick={onRefreshCustoms}
                disabled={refreshing}
              >
                <ReloadOutlined spin={refreshing} />
              </button>
            </Tooltip>
          )}
        </div>
        <div className="mt-1.5 text-[14px] font-bold leading-snug text-slate-900 break-words">{m.customsStatus || "Not set"}</div>
        {/* Under customs control: days since the receipt and the 90-day deadline (UCC art. 149). */}
        {movementCustomsClock(m).state !== "none" && (
          <div className="mt-1">
            <CustomsDeadlineChip clock={movementCustomsClock(m)} empty="" />
          </div>
        )}
        {/* A linked record follows its shipment's customs status until the cargo is released. */}
        {m.shipmentId && !m.impRelease && (
          <div className={`mt-0.5 ${HINT}`}>
            Follows the shipment{m.shipmentCheckedAt ? ` · read ${formatDateTime(m.shipmentCheckedAt)}` : ""}
          </div>
        )}
      </div>
      <Tooltip title={storageHint(s)}>
        <div className={card}>
          <div className={LABEL_TEXT}>Storage{s.stopped ? " · stopped" : ""}</div>
          <div className={`mt-1 text-[20px] leading-7 font-bold tabular-nums ${storage.tone}`}>{storage.value}</div>
          <div className={HINT}>{storage.sub}</div>
        </div>
      </Tooltip>
      <div className={card}>
        <div className={LABEL_TEXT}>Vehicle · {out ? "outgoing truck" : "incoming truck"}</div>
        <div className="mt-1.5 flex flex-col gap-0.5">
          {line(TERMS.driver, driver)}
          {line(TERMS.plate, plate, true)}
          {line(out ? "Gate-out time" : "Gate-in time", gateTime, true)}
          {/* Dock slots booked for this position in Dock & Yard. */}
          {m.dockSlots.map((d) => (
            <Fragment key={d.id}>{line("Dock slot", dockSlotText(d))}</Fragment>
          ))}
          {!m.archivedAt && (
            <Link href={dockBookingHref(m.id)} className={`self-end text-[12px] font-semibold ${LINK}`}>
              {m.dockSlots.length ? "Book another dock slot" : "Book dock slot"}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

// One step of the gate action bar: a green mark (time + user) once stamped; otherwise a button,
// primary for the next step and disabled with the reason for the others.
// Managers can void a done step (with a reason) from its menu; `voidReason` says why not, when blocked.
function StepItem({ step, onPick, onVoid, voidReason }: { step: GateStep; onPick: () => void; onVoid?: () => void; voidReason?: string | null }) {
  if (step.state === "done") {
    const tag = (
      <Badge tone={step.legacy ? "" : "g"} className={`max-w-full flex-wrap !whitespace-normal ${step.legacy ? "opacity-70" : ""} ${onVoid ? "cursor-pointer" : ""}`}>
        {!step.legacy && <CheckCircleOutlined />}
        <span className="font-semibold">{step.label}</span> <span className="tabular-nums">{formatDateTime(step.at)}</span>
        {step.by ? ` · ${step.by}` : ""}
        {onVoid && <DownOutlined className="ml-1 text-[10px]" />}
      </Badge>
    );
    if (!onVoid)
      return (
        <Tooltip title={step.note}>
          <span className="inline-flex max-w-full">{tag}</span>
        </Tooltip>
      );
    return (
      <Dropdown
        trigger={["click"]}
        menu={{
          items: [
            {
              key: "void",
              danger: true,
              disabled: !!voidReason,
              label: voidReason ? <Tooltip title={voidReason}>Void this stamp…</Tooltip> : "Void this stamp…",
              onClick: onVoid,
            },
          ],
        }}
      >
        <span className="inline-flex max-w-full" title={step.note}>
          {tag}
        </span>
      </Dropdown>
    );
  }
  const next = step.state === "next";
  return (
    <Tooltip title={next ? undefined : step.reason}>
      {/* A disabled button gets no mouse events; the wrapper keeps the tooltip working. */}
      <span className="inline-flex">
        <button
          type="button"
          className={next ? btnPrimary : btnDefault}
          disabled={!next}
          aria-label={next ? undefined : `${step.label} — ${step.reason}`}
          onClick={onPick}
        >
          {step.label}
        </button>
      </span>
    </Tooltip>
  );
}

// Gate log job — the one page of a position: header with the gate steps, status cards, and the
// Overview, Survey and Shipment Management tabs. Fields save as you leave them.
export function GateJobView({ id }: { id: string }) {
  const router = useRouter();
  const toast = useToast();
  const {
    movement: m,
    isLoading,
    error,
    update,
    stamp,
    requestRelease,
    requestMrn,
    refuse,
    override,
    withdrawOverride,
    setReleaseGate,
    verifyPin,
    saveSurvey,
    remove,
    archive,
    restore,
    voidStamp,
    voidReceipt,
    refreshCustoms,
    refreshFromShipment,
    retryShipmentUpdate,
    dismissShipmentUpdate,
    dismissCorrection,
  } = useGateMovement(id);
  const { user } = useAuth();
  const manager = isManager(user);
  const [tab, setTab] = useUrlParam<Tab>("tab", TABS, "overview");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [dialog, setDialog] = useState<"archive" | "restore" | "voidReceipt" | null>(null);
  const [voidStep, setVoidStep] = useState<GateStep | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [confirmStamp, setConfirmStamp] = useState<{ kind: GateStampKind; label: string } | null>(null);
  // A WH release the prepayment stop refused, waiting for a manager's reason; and one whose shipment could not be read.
  // One may follow the other, so each keeps the hand-over and the reason already given.
  const [paymentStop, setPaymentStop] = useState<HeldRelease | null>(null);
  const [unreadStop, setUnreadStop] = useState<HeldRelease | null>(null);
  // The same refusal of a user's WH release: told why, and offered to ask a manager.
  const [userStop, setUserStop] = useState<{ label: string; message: string } | null>(null);
  const { stamp: stampMovement, refresh: refreshAfterStamp } = useStampMovement();
  const [reweighOpen, setReweighOpen] = useState(false);
  const [linkChange, setLinkChange] = useState<controllers.GateMovementUpdateRequest | null>(null);
  // Field saves of this gate record run one after another (as the job's plain Pick-up chains its
  // saves): two quick saves of the same leg field or checklist icon never land out of order.
  const [inTurn] = useState(saveQueue);

  if (isLoading) {
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  }
  if (!m) {
    return (
      <div className="p-10 text-center text-slate-500">
        {missingRecordText(error, "movement", "Movement not found.")}{" "}
        <Link href={GATE_LOG_HREF} className={LINK}>
          Back to Gate Log
        </Link>
      </div>
    );
  }

  // The direction (visit / handling) or the position link of a record linked to a shipment decides
  // the pick-up PIN and what the shipment is told: the server takes a change only from a manager,
  // with a logged reason.
  const changesLink = (data: controllers.GateMovementUpdateRequest) =>
    !!m.shipmentId &&
    ((data.visit !== undefined && data.visit !== m.visit) ||
      (data.handling !== undefined && data.handling !== m.handling) ||
      (data.warehouseTaskId !== undefined && data.warehouseTaskId !== m.warehouseTaskId));
  // `legChange` / `checkChange`: one transport leg field or checklist icon, merged on the server (W2).
  // `rethrow`: a dialog's save (ReasonModal) - the refusal is rethrown after its toast, so the
  // dialog stays open with the reason typed; a field's save answers either way.
  const save = (data: controllers.GateMovementUpdateRequest & GateFieldChange, opts: { rethrow?: boolean } = {}) => {
    if (changesLink(data)) {
      if (!manager) {
        toast.error("This record is linked to a shipment — only a manager can change its direction or position, with a reason.");
        return Promise.resolve();
      }
      setLinkChange(data);
      return Promise.resolve();
    }
    return inTurn(() => update.mutateAsync(data)).catch((e) => {
      toast.error(errorMessage(e, "Failed to save"));
      if (opts.rethrow) throw e;
    });
  };

  // Stamps are final, so each one is confirmed first (as in the Gate Log bulk bar).
  const pickStamp = (kind: GateStampKind, label: string, at: string | null) => {
    // An already stamped movement is not an error — the stamp is final, so just say so.
    const info = stampPrecheck(m, kind, label, at, formatDateTime);
    if (info) {
      toast.info(info);
      return;
    }
    setConfirmStamp({ kind, label });
  };
  const doStamp = async (kind: GateStampKind, label: string, handover?: HandoverInput) => {
    try {
      await stamp.mutateAsync(handover ? { kind, handover } : kind);
      toast.success(handover ? `${label} stamped — released to ${handover.driver}` : `${label} stamped`);
    } catch (e) {
      // The prepayment stop (warehouse services/releasePayment): a manager may let the cargo out with a
      // reason, asked for next with the server's sentence; a user is told why, as for any refusal.
      const stop = kind === "impRelease" ? releaseStopOf(e) : null;
      // A user is offered "Ask a manager to release" beside the refusal - the same request as in Shipments (P17).
      const notRead = kind === "impRelease" && manager ? shipmentNotReadOf(e) : null;
      if (stop && manager) setPaymentStop({ label, message: stop.message, handover, given: {} });
      else if (notRead) setUnreadStop({ label, message: notRead, handover, given: {} });
      else if (stop && m.shipmentId) setUserStop({ label, message: stop.message });
      else {
        toast.error(errorMessage(e, `Failed to stamp ${label}`));
        // The hand-over dialog stays open with what was typed, to correct it.
        if (handover) throw e;
      }
    } finally {
      if (!handover) setConfirmStamp(null);
    }
  };
  // The WH release from the hand-over dialog: closed once stamped, or once the prepayment stop takes over.
  const releaseTo = async (label: string, handover: HandoverInput) => {
    await doStamp("impRelease", label, handover);
    setConfirmStamp(null);
  };
  // The WH release again, with the manager's reason: recorded on the record's history with the release.
  const releaseWithReason = async ({ label, handover, given: before }: HeldRelease, reason: Partial<HeldRelease["given"]>) => {
    const given = { ...before, ...reason };
    try {
      await stampMovement(m.id, { kind: "impRelease", ...given, ...(handover ? { handover } : {}) });
      void refreshAfterStamp();
      toast.success(`${label} stamped with your reason`);
    } catch (e) {
      // The other stop comes next, with a reason of its own: its dialog takes over.
      const stop = releaseStopOf(e);
      if (stop && !given.paymentOverrideReason) return setPaymentStop({ label, message: stop.message, handover, given });
      const notRead = shipmentNotReadOf(e);
      if (notRead && !given.shipmentUnreadReason) return setUnreadStop({ label, message: notRead, handover, given });
      toast.error(errorMessage(e, `Failed to stamp ${label}`));
      // Rethrown so the dialog stays open with the reason typed (ReasonModal).
      throw e;
    }
  };

  // Survey is flagged red while a container (or the position) still lacks the survey pass due
  // now, and ticked green once all are done; nothing is shown before the cargo arrives. Counted as
  // the Survey tab counts them: a container of cargo that has left has the pass surveyed at position level.
  const surveyPhase = requiredSurveyPhase(m);
  const surveyDone = surveyPhase ? unsurveyedTargets(m, surveyPhase).length === 0 : null;
  const tabs: { key: Tab; label: string; count?: number; alert?: boolean; done?: boolean }[] = [
    { key: "overview", label: "Overview" },
    { key: "survey", label: "Survey", count: m.containers.length || undefined, alert: surveyDone === false, done: surveyDone === true },
    { key: "shipman", label: "Shipment Management" },
    { key: "history", label: "History", count: m.events.length || undefined },
  ];

  const archived = !!m.archivedAt;
  const stamped = hasAnyStamp(m);
  const doVoid = async (step: GateStep, reason: string) => {
    try {
      const res = await voidStamp.mutateAsync({ kind: step.kind, reason });
      toast.success(`${step.label} voided — logged on the movement`);
      if (res.notice) toast.notify({ type: "warning", title: voidNoticeTitle(res.notice), description: res.notice });
    } catch (e) {
      toast.error(errorMessage(e, "Failed to void the stamp"));
      throw e;
    }
  };
  const doRefreshFromShipment = async () => {
    try {
      const res = await refreshFromShipment.mutateAsync();
      if (res.changed.length) toast.success(`Refreshed from the shipment: ${res.changed.join(", ")}`);
      else if (!res.differs.length) toast.info("Already the same as the shipment — nothing changed");
      // Values the gate may have corrected are kept on a stamped record; the user sees the difference.
      if (res.differs.length) toast.warning(`Kept the gate's values (they differ from the shipment): ${res.differs.join("; ")}`);
    } catch (e) {
      toast.error(errorMessage(e, "Failed to refresh from the shipment"));
    }
  };
  // Loose import cargo (no container) received by its receipt (Q19): a manager voids a wrong one.
  const receipt = !m.container && m.receivedAt && !m.impRelease ? lastReceipt(m.events) : null;
  const doVoidReceipt = async (reason: string) => {
    try {
      const res = await voidReceipt.mutateAsync(reason);
      toast.success("Receipt voided — logged on the movement");
      if (res.notice) toast.notify({ type: "warning", title: voidNoticeTitle(res.notice), description: res.notice });
    } catch (e) {
      toast.error(errorMessage(e, "Failed to void the receipt"));
      // Rethrown so the dialog stays open with the reason typed (ReasonModal).
      throw e;
    }
  };
  // The typed "Received in warehouse" date on Overview → Storage: the desk's way to receive it.
  const showReceivedDate = () => {
    setTab("overview");
    window.setTimeout(() => document.getElementById(RECEIVED_DATE_ID)?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
  };
  const actionItems = [
    ...(m.shipmentId ? [{ key: "refresh", label: "Refresh from shipment", onClick: doRefreshFromShipment }] : []),
    ...(receipt && manager ? [{ key: "voidReceipt", label: "Void receipt…", danger: true, onClick: () => setDialog("voidReceipt") }] : []),
    stamped
      ? {
          key: "archive",
          danger: true,
          disabled: !manager,
          label: manager ? "Archive…" : <Tooltip title="This record has gate stamps — only a manager can archive it, with a reason">Archive…</Tooltip>,
          onClick: () => setDialog("archive"),
        }
      : { key: "delete", label: "Delete", danger: true, onClick: () => setDeleteOpen(true) },
  ];
  const upd = m.shipmentUpdate;

  const steps = gateSteps(m);
  // An archived record shows only what was stamped; nothing is stamped on it.
  const mainSteps = steps.filter((x) => !x.legacy && (!archived || x.state === "done"));
  const legacySteps = steps.filter((x) => x.legacy);

  return (
    <div className="bg-slate-50 min-h-full">
      {/* ── Header ── */}
      <div className="bg-white border-b border-slate-200 px-6 pt-4 pb-0">
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex items-start gap-2 flex-1 min-w-[240px]">
            <div className="min-w-0">
<BackLink href={GATE_LOG_HREF} className="mb-1">Gate Log</BackLink>
              <h1 className={`${PAGE_TITLE} ${REF}`}>{m.gateRef}</h1>
              <div className={`flex flex-wrap items-baseline gap-x-4 gap-y-0.5 ${HINT} mt-0.5`}>
                <span>
                  Customer <span className="font-semibold text-slate-900">{m.customer || "—"}</span>
                </span>
                {/* The shipment it came from: its job, and its warehouse part (Remeasurement / Release). */}
                {m.jobNumber && (
                  <span>
                    {TERMS.jobNo}{" "}
                    {m.shipmentId ? (
                      <Link href={`/shipments/${m.shipmentId}`} className={`${REF} font-semibold ${LINK}`}>
                        {m.jobNumber}
                      </Link>
                    ) : (
                      <span className={`${REF} font-semibold text-slate-900`}>{m.jobNumber}</span>
                    )}
                  </span>
                )}
                {/* Every position — linked or stand-alone — has its Shipment Details (Remeasurement / Release). */}
                {m.warehouseTaskId && (
                  <Link href={positionRemeasurementHref(m.warehouseTaskId)} className={`font-semibold ${LINK}`}>
                    Shipment Details
                  </Link>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
            {/* Gate steps in process order for this direction; only the next one is primary. */}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Gate steps">
              {mainSteps.map((x, i) => (
                <Fragment key={x.kind}>
                  {i > 0 && <RightOutlined className="text-[10px] text-slate-300" aria-hidden />}
                  <StepItem
                    step={x}
                    onPick={() => (archived ? undefined : pickStamp(x.kind, x.label, x.at))}
                    onVoid={manager && !archived ? () => setVoidStep(x) : undefined}
                    voidReason={voidBlocked(m, x.kind)}
                  />
                </Fragment>
              ))}
              {/* LCL cargo is re-weighed before the receipt: offered right where the step waits for it. */}
              {!archived && mainSteps.some((x) => x.state === "blocked" && x.needs === "reweigh") && (
                <button type="button" className={btnPrimary} onClick={() => setReweighOpen(true)}>
                  Re-weigh
                </button>
              )}
              {/* Loose import cargo is received first: by its receipt on the phone, or the typed date at the desk (Q19). */}
              {!archived && mainSteps.some((x) => x.state === "blocked" && x.needs === "receipt") && (
                <>
                  <Link href={floorReceiptHref(m.id)} className={btnPrimary} title="Count the colli, note the condition and location on the phone">
                    {TERMS.receipt} (phone)
                  </Link>
                  <button type="button" className={btnDefault} onClick={showReceivedDate} title="Type the day it was received, on Overview → Storage">
                    Received in warehouse date
                  </button>
                </>
              )}
              {!archived && m.container && mainSteps.some((x) => x.state === "blocked" && (x.needs === "tally" || x.needs === "container")) && (
                <Link href={`/warehouse/containers/${m.container.id}`} className={btnDefault}>
                  Container {m.container.number}
                </Link>
              )}
              {legacySteps.map((x) => (
                <StepItem
                  key={x.kind}
                  step={x}
                  onPick={() => undefined}
                  onVoid={manager && !archived ? () => setVoidStep(x) : undefined}
                  voidReason={voidBlocked(m, x.kind)}
                />
              ))}
            </div>
            {/* The server logs no print on an archived record, so it is not offered there (WHC-0577). */}
            {!archived && (
              <button type="button" className={btnDefault} onClick={() => setPrintOpen(true)}>
                <PrinterOutlined /> Print labels
              </button>
            )}
            {archived ? (
              manager && (
                <button type="button" className={btnDefault} onClick={() => setDialog("restore")}>
                  Restore…
                </button>
              )
            ) : (
              <Dropdown trigger={["click"]} menu={{ items: actionItems }}>
                <button type="button" className={btnDefault}>
                  Actions <DownOutlined className="text-[10px]" />
                </button>
              </Dropdown>
            )}
          </div>
        </div>

        {archived && (
          <Alert
            className="mt-3"
            type="warning"
            showIcon
            message={
              m.archiveReason
                ? `Archived ${formatDateTime(m.archivedAt)}${m.archivedBy ? ` by ${m.archivedBy}` : ""} — ${m.archiveReason}`
                : `Deleted ${formatDateTime(m.archivedAt)}, before archiving existed`
            }
            description={manager ? "Archived records are kept and can be restored. Nothing can be changed here until then." : "Archived records are kept; a manager can restore it. Nothing can be changed here."}
          />
        )}
        {!archived && jobCancelled(m) && (
          <Alert
            className="mt-3"
            type="error"
            showIcon
            message="This job is cancelled in Shipments"
            description={
              m.overridden
                ? "A supervisor override lets the cargo leave."
                : "Its cargo is still here. Ask what is to happen with it before it is loaded or released: a manager lets it go with a supervisor override and a reason."
            }
          />
        )}
        {!archived && upd && (
          <Alert
            className="mt-3"
            type={upd.state === "failed" ? "error" : "warning"}
            showIcon
            message={
              upd.state === "pending"
                ? `Shipment not updated yet — retrying (${upd.what.join(", ") || "warehouse dates"})`
                : `Shipment not updated (${upd.what.join(", ") || "warehouse dates"}) — set it in Shipments by hand`
            }
            description={
              [
                upd.lastError ? `Last error: ${upd.lastError}` : "",
                upd.state === "pending" && upd.nextAttemptAt ? `Next try ${formatDateTime(upd.nextAttemptAt)}` : "",
                upd.attempts ? `${upd.attempts} ${upd.attempts === 1 ? "try" : "tries"} so far` : "",
              ]
                .filter(Boolean)
                .join(" · ") || undefined
            }
            action={
              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  className={btnDefault}
                  disabled={retryShipmentUpdate.isPending}
                  onClick={() =>
                    retryShipmentUpdate
                      .mutateAsync()
                      .then((res) => (res.movement.shipmentUpdate ? toast.info("Still not updated — it keeps retrying") : toast.success("Shipment updated")))
                      .catch((e) => toast.error(errorMessage(e, "Failed to retry")))
                  }
                >
                  Retry now
                </button>
                {upd.state === "failed" && (
                  <button
                    type="button"
                    className={btnDefault}
                    disabled={dismissShipmentUpdate.isPending}
                    title="Use once the shipment was set in Shipments by hand"
                    onClick={() =>
                      dismissShipmentUpdate
                        .mutateAsync()
                        .then(() => toast.success("Dismissed — logged on the movement"))
                        .catch((e) => toast.error(errorMessage(e, "Failed to dismiss")))
                    }
                  >
                    Set by hand — dismiss
                  </button>
                )}
              </div>
            }
          />
        )}

        {m.correctionNeeded && (
          <Alert
            className="mt-3"
            type="warning"
            showIcon
            message={`Shipment may need correcting — a stamp was voided after it reached the shipment (${formatDateTime(m.correctionNeeded.at)})`}
            description={m.correctionNeeded.detail || "The shipment may still carry the date the warehouse took back. Correct it in Shipments, then dismiss this."}
            action={
              <button
                type="button"
                className={btnDefault}
                disabled={dismissCorrection.isPending}
                title="Use once the shipment was corrected in Shipments"
                onClick={() =>
                  dismissCorrection
                    .mutateAsync()
                    .then(() => toast.success("Dismissed — logged on the movement"))
                    .catch((e) => toast.error(errorMessage(e, "Failed to dismiss")))
                }
              >
                Corrected — dismiss
              </button>
            }
          />
        )}

        <div className="mt-3">
          <LifecycleStrip l={m.lifecycle} />
        </div>

        <StatusCards
          m={m}
          refreshing={refreshCustoms.isPending}
          onRefreshCustoms={
            m.shipmentId && !m.impRelease && !archived
              ? () => refreshCustoms.mutateAsync().then((res) => (res.read ? undefined : toast.warning(SHIPMENT_NOT_READ_NOW))).catch((e) => toast.error(errorMessage(e, "Failed to read the shipment")))
              : undefined
          }
        />

        {/* Tabs */}
        <Tabs
          activeKey={tab}
          onChange={(k) => setTab(k as Tab)}
          className="mt-4 [&_.ant-tabs-nav::before]:!border-b-0 [&>.ant-tabs-nav]:!mb-0"
          items={tabs.map((t) => ({
            key: t.key,
            label: (
              <span className={t.alert ? "text-red-600" : undefined}>
                {t.label}
                {t.alert && (
                  <span className="ml-1 font-bold text-red-600" title="Survey missing" aria-label="Survey missing">
                    !
                  </span>
                )}
                {t.done && (
                  <span className="ml-1 font-bold text-emerald-600" title="Surveys done" aria-label="Surveys done">
                    ✓
                  </span>
                )}
                {t.count ? (
                  <span className={`ml-1.5 rounded-full px-1.5 text-[11px] font-semibold ${tab === t.key ? "bg-indigo-50 text-indigo-600" : "bg-slate-100 text-slate-500"}`}>
                    {t.count}
                  </span>
                ) : null}
              </span>
            ),
          }))}
        />
      </div>

      {/* ── Tab content ── */}
      {/* An archived record is shown as it was; nothing on it can be changed until it is restored. */}
      {/* History stays readable and filterable on an archived record. */}
      <div className={`p-6 ${archived && tab !== "history" ? "opacity-70" : ""}`} inert={archived && tab !== "history"}>
        {tab === "overview" && (
          <OverviewTab
            m={m}
            save={save}
            saving={update.isPending}
            requestRelease={() =>
              requestRelease
                .mutateAsync()
                .then(() => toast.success("Release requested — logged on the movement"))
                .catch((e) => toast.error(errorMessage(e, "Failed to ask for release")))
            }
            requesting={requestRelease.isPending}
            requestMrn={() =>
              requestMrn
                .mutateAsync()
                .then(() => toast.success("MRN requested — logged on the movement"))
                .catch((e) => toast.error(errorMessage(e, "Failed to ask for the MRN")))
            }
            requestingMrn={requestMrn.isPending}
            refuse={(reason) =>
              refuse
                .mutateAsync(reason)
                .then(() => toast.success("Refused — logged on the movement"))
                .catch((e) => {
                  toast.error(errorMessage(e, "Failed to refuse"));
                  throw e;
                })
            }
            override={(reason) =>
              override
                .mutateAsync(reason)
                .then((res) =>
                  // An open B/L or PIN line: the override is asked, a second person confirms it (Owl Council 2, C12).
                  !res.movement.overridden && res.movement.overrideRequest
                    ? toast.info("Override asked — a second person confirms it; logged on the movement")
                    : // An override never clears Customs (Q18 (b)): say so when Customs still holds the cargo.
                      customsHeld(res.movement)
                      ? toast.info("Override logged — the other lines are cleared; Customs still holds the cargo until customs clears it")
                      : toast.success(`${TERMS.releaseGates} cleared by supervisor override — logged on the movement`),
                )
                .catch((e) => {
                  toast.error(errorMessage(e, "Failed to override"));
                  throw e;
                })
            }
            withdrawOverride={() =>
              withdrawOverride
                .mutateAsync()
                .then(() => toast.success("Override request taken back — logged on the movement"))
                .catch((e) => {
                  toast.error(errorMessage(e, "Failed to take the request back"));
                  throw e;
                })
            }
            setReleaseGate={(gate, ok, settle) =>
              setReleaseGate
                .mutateAsync({ gate, ok, settle })
                .then(() =>
                  toast.success(
                    !ok
                      ? `${gate}: back to Pending — logged on the movement`
                      : settle?.how === "waived"
                        ? `${gate}: waived — logged, and on the month's waiver list`
                        : `${gate}: OK — logged on the movement`,
                  ),
                )
                .catch((e) => {
                  toast.error(errorMessage(e, "Failed to change the release gate"));
                  throw e;
                })
            }
            verifyPin={(pin) =>
              verifyPin.mutateAsync(pin).catch((e) => {
                toast.error(errorMessage(e, "Failed to check the PIN"));
                throw e;
              })
            }
          />
        )}
        {tab === "survey" && <SurveyTab m={m} saveSurvey={(survey, evidenceReason) => saveSurvey.mutateAsync({ survey, evidenceReason })} />}
        {tab === "shipman" && <ShipmentManagementTab m={m} save={save} />}
        {tab === "history" && <HistoryTab m={m} onVoid={manager && !archived ? setVoidStep : undefined} manager={manager} />}
      </div>

      {/* The WH release asks who takes the cargo (Owl Council 2, C12): the dialog is its confirmation. */}
      {confirmStamp && confirmStamp.kind === "impRelease" && (
        <HandoverModal
          open
          title={confirmStamp.label}
          description={releaseConfirmText(m, confirmStamp.label)}
          announced={announcedPlatesOf([m])}
          // Another truck than the one noted on the record says why, also where none was announced (Review 5, M4).
          announcedEach={[announcedOf(m)]}
          notedEach={[notedOf(m)]}
          releasing={stamp.isPending}
          onClose={() => setConfirmStamp(null)}
          onRelease={(handover) => releaseTo(confirmStamp.label, handover)}
        />
      )}
      {confirmStamp && confirmStamp.kind !== "impRelease" && (
        <ConfirmModal
          open
          onClose={() => setConfirmStamp(null)}
          onConfirm={() => doStamp(confirmStamp.kind, confirmStamp.label)}
          title={confirmStamp.label}
          description={stampConfirmText(m, confirmStamp.kind, confirmStamp.label)}
          confirmLabel={confirmStamp.label}
          loading={stamp.isPending}
        />
      )}

      <ReasonModal
        open={!!paymentStop}
        title={`${paymentStop?.label ?? "WH release"} on prepayment`}
        hint={`${paymentStop?.message ?? ""}. The reason is recorded with the release, with your name.`}
        okText="Release with a reason"
        danger
        minLength={MIN_REASON}
        onClose={() => setPaymentStop(null)}
        onSubmit={(reason) => releaseWithReason(paymentStop!, { paymentOverrideReason: reason })}
      />

      <ReasonModal
        open={!!unreadStop}
        title={`${unreadStop?.label ?? "WH release"} — shipment not read`}
        hint={`${unreadStop?.message ?? ""}. The shipment is asked once more: if it answers, the release is checked as usual; if not, the reason is recorded with the release, with your name.`}
        okText="Release with a reason"
        danger
        minLength={MIN_REASON}
        onClose={() => setUnreadStop(null)}
        onSubmit={(reason) => releaseWithReason(unreadStop!, { shipmentUnreadReason: reason })}
      />

      <Modal
        open={!!userStop}
        title={`${userStop?.label ?? "WH release"} on prepayment`}
        width={520}
        onCancel={() => setUserStop(null)}
        destroyOnHidden
        footer={
          <button type="button" className={btnDefault} onClick={() => setUserStop(null)}>
            Close
          </button>
        }
      >
        <div className="flex flex-col gap-3">
          <ReleaseStopAlert message={userStop?.message ?? ""} />
          {/* Approved, the WH release goes through on the approval: stamp it again here. */}
          <AskManagerToRelease shipmentId={m.shipmentId} what="warehouse" offer />
        </div>
      </Modal>

      <PrintLabelsModal open={printOpen} movements={[m]} onClose={() => setPrintOpen(false)} />
      <ReweighModal open={reweighOpen} movementId={m.id} label={m.gateRef} declaredKg={m.weightKg} onClose={() => setReweighOpen(false)} />

      <ReasonModal
        open={!!linkChange}
        title="Change a shipment-linked record"
        hint={`${m.gateRef} is linked to shipment ${m.jobNumber || ""}. Changing its direction or position changes the pick-up PIN check and what the shipment is told. Who, when and the reason are logged.`}
        okText="Change"
        danger
        onClose={() => setLinkChange(null)}
        onSubmit={(reason) =>
          update
            .mutateAsync({ ...linkChange!, linkChangeReason: reason })
            .then(() => setLinkChange(null))
            .catch((e) => {
              toast.error(errorMessage(e, "Failed to save"));
              // Rethrown so the dialog stays open with the reason typed (ReasonModal).
              throw e;
            })
        }
      />
      <ReasonModal
        open={!!voidStep}
        title={`Void ${voidStep?.label ?? "stamp"}`}
        hint={`Clears the ${voidStep?.label ?? ""} stamp on ${m.gateRef}; the status follows the stamps that remain. Who, when, the old stamp and the reason are logged.`}
        okText="Void stamp"
        danger
        onClose={() => setVoidStep(null)}
        onSubmit={(reason) => doVoid(voidStep!, reason)}
      >
        {voidStep && voidsGateOutToo(m, voidStep.kind) && (
          <p className="text-xs text-amber-700 mt-0">The {TERMS.gateOut} stamped with it is voided too.</p>
        )}
        {m.shipmentId && <p className="text-xs text-amber-700 mt-0">{VOID_TAKES_DAY_BACK}</p>}
      </ReasonModal>
      <ReasonModal
        open={dialog === "archive"}
        title="Archive record"
        hint={`${m.gateRef} leaves the Gate Log but is kept, with who, when and the reason; a manager can restore it. Its position is not removed.`}
        okText="Archive"
        danger
        onClose={() => setDialog(null)}
        onSubmit={(reason) =>
          archive
            .mutateAsync(reason)
            .then(() => toast.success("Archived — logged on the movement"))
            .catch((e) => {
              toast.error(errorMessage(e, "Failed to archive"));
              throw e;
            })
        }
      />
      <ReasonModal
        open={dialog === "voidReceipt"}
        title="Void the receipt"
        hint={`${m.gateRef} is not received any more: the stock line is voided and the “Received in warehouse” date typed before the receipt comes back. Who, when, the receipt and the reason are logged.`}
        okText="Void receipt"
        danger
        minLength={MIN_REASON}
        onClose={() => setDialog(null)}
        onSubmit={doVoidReceipt}
      >
        {m.shipmentId && <p className="text-xs text-amber-700 mt-0">{VOID_TAKES_DAY_BACK}</p>}
      </ReasonModal>
      <ReasonModal
        open={dialog === "restore"}
        title="Restore record"
        hint={`${m.gateRef} comes back to the Gate Log (with its position, if that was removed with it). The reason is logged.`}
        okText="Restore"
        onClose={() => setDialog(null)}
        onSubmit={(reason) =>
          restore
            .mutateAsync(reason)
            .then(() => toast.success("Restored — logged on the movement"))
            .catch((e) => {
              toast.error(errorMessage(e, "Failed to restore"));
              throw e;
            })
        }
      />

      <ConfirmModal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={async () => {
          try {
            await remove.mutateAsync();
            toast.success("Movement deleted");
            router.push(GATE_LOG_HREF);
          } catch (e) {
            toast.error(errorMessage(e, "Failed to delete"));
          }
        }}
        title="Delete movement"
        description={`Delete gate movement ${m.gateRef}? It has no gate stamps. It is archived, not erased, and a manager can restore it.`}
        confirmLabel="Delete"
        danger
        loading={remove.isPending}
      />
    </div>
  );
}
