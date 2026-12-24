"use client";

import { FloorLink, floorGo, useFloorParam } from "../_lib/floorNav";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircleFilled, ClockCircleOutlined, RightOutlined } from "@ant-design/icons";
import { useGateLog, useGateMovement, type GateMovement, type GateStampKind, useStampMovement } from "@/hooks/useGateLog";
import { useToast } from "@/lib/toast";
import { useAuth } from "@/lib/auth/AuthContext";
import { releaseStopOf } from "@/lib/paymentWarnings";
import { floorNotReadText, floorReleaseStopText } from "../_lib/releaseStop";
import { shipmentNotReadOf } from "@/app/warehouse/gate-log/_lib/shipmentNotRead";
import { businessToday, formatDateTime } from "@/lib/date";
import { ConfirmModal } from "@/components/ConfirmModal";
import { HandoverModal, type HandoverInput } from "@/app/warehouse/_components/HandoverModal";
import { announcedOf, announcedPlatesOf, notedOf } from "@/app/warehouse/gate-log/_lib/releaseProof";
import { KpiTile } from "@/components/KpiTile";
import { CARD, LABEL_TEXT, LINK, PAGE_TITLE, REF } from "@/styles/ui";
import { TERMS, directionOf } from "@/app/warehouse/_lib/glossary";
import { dockSlotText, exceptionText, isOnHold } from "@/app/warehouse/_lib/worklist";
import { Badge, CUSTOMS_STATUS_TONE, STATUS_TONE, errorMessage, hhmm, isManager, nf, requiredSurveyPhase } from "@/app/warehouse/gate-log/_lib/gate";
import { unsurveyedTargets } from "@/app/warehouse/gate-log/_lib/surveyEvidence";
import {
  cargoLeg,
  gateSteps,
  isLooseImport,
  isOutbound,
  isQueueableStamp,
  leavesByRelease,
  receiptMissing,
  releaseConfirmText,
  stampConfirmText,
  stampPrecheck,
  typedDateReceiptHint,
  type GateStep,
} from "@/app/warehouse/gate-log/_lib/steps";
import { useFloorQueue } from "../_lib/useFloorQueue";
import { applyPending, pendingStamps, uuid } from "../_lib/queue";
import { FloorCard, NeedsConnection, bigPrimary, bigPrimaryLink } from "./floorUi";
import { FloorSurvey } from "./FloorSurvey";
import { FloorException } from "./FloorException";
import { FloorPhotos } from "./FloorPhotos";
import { FloorPinCheck } from "./FloorPinCheck";
import { FloorReadiness } from "./FloorReadiness";
import { FloorReweigh } from "./FloorReweigh";
import { FloorReceipt } from "./FloorReceipt";
import { FloorExportReceipt, FloorExportReceiptDone } from "./FloorExportReceipt";
import { exportReceiptAfter, sentStampWords, type ExportReceiptDone, type ExportReceiptFacts } from "../_lib/exportReceipt";
import { LifecycleChip } from "@/app/warehouse/_components/LifecycleStrip";
import { CustomsDeadlineChip } from "@/app/warehouse/_lib/customsDeadline";
import { movementCustomsClock } from "@/app/warehouse/_lib/customsClock";
import { TALLY_LABEL, tallyReceives } from "@/app/warehouse/_lib/containerPlan";
import { isWarehouseHand } from "@/lib/warehouseHand";
import { tripLabel } from "@/lib/tripSource";
import { lastReceipt } from "@/app/warehouse/_lib/tallyCondition";
import type { ExceptionPrefill } from "@/app/warehouse/_lib/exceptionPrefill";

const VIEWS = ["main", "survey", "damage", "photos", "pin", "release", "reweigh", "receipt", "expReceipt"] as const;
type View = (typeof VIEWS)[number];

// The export receipt's screen opened for a step that is no longer due (stamped meanwhile).
function FloorReceiptGone({ onBack }: { onBack: () => void }) {
  useEffect(() => onBack(), [onBack]);
  return null;
}

// The later of two copies of the same movement (the list and the detail are cached apart).
const newer = (a: GateMovement | undefined, b: GateMovement | undefined) => (!a ? b : !b ? a : a.updatedAt >= b.updatedAt ? a : b);

// One position on the phone: only what the floor needs — refs, direction, customs, pieces /
// weight / volume, the dock slot, the steps with the next one as one big button (same order,
// confirmations and words as the gate job), then the survey, photos, damage / short / over, the
// pick-up PIN and the release readiness each on a screen of its own. Loose import cargo (no
// container) is received by its receipt first: until then the big button leads there, not to the
// pick-up truck's stamp (Q19, User Council 20 Nov).
export function FloorPosition({ id }: { id: string }) {
  const toast = useToast();
  const { stamp: stampMovement, refresh: refreshAfterStamp } = useStampMovement();
  const q = useFloorQueue();
  const { movements, isLoading } = useGateLog();
  const { movement: detail, isLoading: detailLoading } = useGateMovement(id);
  const base = newer(detail, movements.find((x) => x.id === id));
  const m = useMemo(() => (base ? applyPending(base, q.items) : undefined), [base, q.items]);
  const [view, setView] = useFloorParam<View>("view", VIEWS, "main");
  // What the receipt found, for the exception screen it opens (mock council S11-1).
  const [damagePrefill, setDamagePrefill] = useState<ExceptionPrefill | null>(null);
  const [confirm, setConfirm] = useState<GateStep | null>(null);
  const [busy, setBusy] = useState(false);
  // The export receipt as just stamped (or kept to send): what follows it is shown from here, because
  // the stamped row - or the queued stamp - marks the step done before the stamp's answer is back.
  const [receiptDone, setReceiptDone] = useState<ExportReceiptDone | null>(null);
  const [receiptSending, setReceiptSending] = useState(false);
  const { user } = useAuth();
  // A warehouse hand's account has floor mode only (Owl Council 2, M5): no links to the desk's pages.
  const hand = isWarehouseHand(user);
  // A WH release the prepayment stop refused: why, and what to do on the full gate job.
  const [paymentStop, setPaymentStop] = useState<{ why: string; next: string } | null>(null);
  // The fixed next-step bar grows with its reason / "needs connection" text: the page keeps room
  // for all of it, so the last links can always be scrolled clear of it.
  const hasBar = !!m && !m.archivedAt;
  const barRef = useRef<HTMLDivElement>(null);
  const [barHeight, setBarHeight] = useState(0);
  useEffect(() => {
    const el = barRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setBarHeight(el.offsetHeight));
    ro.observe(el);
    setBarHeight(el.offsetHeight);
    return () => ro.disconnect();
  }, [hasBar]);

  if (!m) {
    return (
      <div className="py-10 text-center text-[14px] text-slate-500">
        {isLoading || detailLoading ? "Loading…" : "Position not found (or not loaded while offline)."}
      </div>
    );
  }

  const archived = !!m.archivedAt;
  const queued = pendingStamps(q.items, m.id);
  const steps = gateSteps(m).filter((s) => !s.legacy);
  const next = steps.find((s) => s.state === "next" || s.state === "blocked");
  const out = isOutbound(m);
  // Domestic cargo leaves on its OUT leg once it has arrived (the line haul, not the pick-up truck).
  const leg = m.transportLegs.find((l) => l.leg === cargoLeg(m));
  const phase = requiredSurveyPhase(m);
  // As the gate job's Survey tab counts it: a container of cargo that has left has the pass surveyed at position level.
  const surveyDue = !!phase && unsurveyedTargets(m, phase).length > 0;
  const releaseNeedsServer = (kind: GateStampKind) => !isQueueableStamp(m, kind);

  const pick = (step: GateStep) => {
    const info = stampPrecheck(m, step.kind, step.label, step.at, formatDateTime);
    if (info) return toast.info(info);
    if (step.state !== "next") return toast.info(step.reason);
    // The WH receipt of inbound cargo counts and places it (W5): its own screen, not a bare stamp.
    if (step.kind === "expReceipt") return setView("expReceipt");
    if (releaseNeedsServer(step.kind) && !q.online) return toast.warning(`${step.label} needs a connection — the release gates and the PIN are checked by the server`);
    setConfirm(step);
  };

  const doStamp = async (step: GateStep, handover?: HandoverInput): Promise<boolean> => {
    setBusy(true);
    // A refused hand-over keeps its dialog open, with what was typed.
    let keepOpen = false;
    try {
      if (releaseNeedsServer(step.kind)) {
        // The WH release is the server's decision: sent now or not at all. It says who takes the cargo (Owl Council 2, C12).
        try {
          const res = await stampMovement(m.id, { kind: step.kind, clientRequestId: uuid(), ...(handover ? { handover } : {}) });
          void refreshAfterStamp();
          for (const w of sentStampWords(step.label, res.outcome, res.notice, handover ? `${step.label} stamped — released to ${handover.driver}` : undefined)) toast[w.tone](w.text);
        } catch (e) {
          const stop = step.kind === "impRelease" ? releaseStopOf(e) : null;
          // A refusal of the hand-over itself (another truck, no signature), or a shipment not read just now, keeps the dialog open to correct it.
          if (!stop && handover && !q.noteNetworkError(e)) {
            const notRead = shipmentNotReadOf(e);
            toast.error(notRead ? floorNotReadText(notRead, isManager(user)) : errorMessage(e, `Failed to stamp ${step.label}`));
            keepOpen = true;
            throw e;
          }
          // Held for payment: floor mode has no reason field - said here, with the way to the full gate job (n28).
          if (stop) setPaymentStop(floorReleaseStopText(stop.message, isManager(user), hand));
          else if (q.noteNetworkError(e)) toast.warning(`${step.label} needs a connection — not stamped. Try again when back online.`);
          else toast.error(errorMessage(e, `Failed to stamp ${step.label}`));
        }
        return false;
      }
      const res = await q.submit({ kind: "stamp", movement: m, label: step.label, payload: { kind: step.kind } });
      if (res.type === "sent") for (const w of sentStampWords(step.label, res.outcome, res.notice)) toast[w.tone](w.text);
      else if (res.type === "queued") toast.info(`${step.label} recorded at ${hhmm(res.recordedAt)} — waiting to send`);
      else toast.error(res.type === "refused" ? res.error : `Failed to stamp ${step.label}`);
      return res.type === "sent" || res.type === "queued";
    } finally {
      setBusy(false);
      if (!keepOpen) setConfirm(null);
    }
  };

  const back = () => {
    setDamagePrefill(null);
    setReceiptDone(null);
    setView("main");
  };

  // The WH receipt of inbound cargo, with what was counted (W5). What follows it - the Short it opened,
  // the exception it asks for, the server's notice - is kept here from the stamp's own answer.
  const stampReceipt = async (step: GateStep, facts: ExportReceiptFacts) => {
    setReceiptSending(true);
    try {
      const res = await q.submit({ kind: "stamp", movement: m, label: step.label, payload: { kind: step.kind, receipt: facts } });
      if (res.type === "refused" || res.type === "not_kept") return toast.error(res.type === "refused" ? res.error : `Failed to stamp ${step.label}`);
      const sent = res.type === "sent" ? res : null;
      if (res.type === "queued") toast.info(`${step.label} recorded at ${hhmm(res.recordedAt)} — waiting to send`);
      else if (res.outcome !== "stamped") toast.info(res.notice || `${step.label} was already stamped — this count was not used`);
      else toast.success(`${step.label} stamped`);
      const done = exportReceiptAfter(m.colli, facts, sent);
      if (done) setReceiptDone(done);
      else back();
    } finally {
      setReceiptSending(false);
    }
  };
  if (view === "survey") return <FloorSurvey m={m} onBack={back} onRecordException={() => setView("damage")} />;
  if (view === "damage") return <FloorException m={m} onBack={back} prefill={damagePrefill} />;
  if (view === "photos") return <FloorPhotos m={m} onBack={back} />;
  if (view === "pin") return <FloorPinCheck m={m} onBack={back} />;
  if (view === "release") return <FloorReadiness m={m} onBack={back} />;
  // After the re-weigh, on to what it held: the receipt of loose cargo, or the house's tally.
  const tallyOpen = !!m.container && m.container.kind === "import" && m.container.tallyRequired && !tallyReceives(m.container.tallyOutcome, m.container.tallyPieces);
  const afterReweigh = () => {
    if (receiptMissing(m)) setView("receipt");
    else if (tallyOpen && m.container) floorGo(`/warehouse/floor/container/${m.container.id}`);
    else back();
  };
  if (view === "reweigh") return <FloorReweigh m={m} onBack={back} onDone={afterReweigh} />;
  if (view === "expReceipt") {
    if (receiptDone) {
      return (
        <FloorExportReceiptDone
          m={m}
          done={receiptDone}
          onBack={back}
          onException={(p) => {
            // receiptDone stays until back(): the view follows the URL a render later, and without it the
            // stamped step showed "receipt gone", which sent the hand back to the position (WHC-0739).
            setDamagePrefill(p);
            setView("damage");
          }}
        />
      );
    }
    const step = steps.find((s) => s.kind === "expReceipt" && s.state === "next");
    // Stamped meanwhile - on another phone, or by this one while its answer is on the way - or not due any more.
    if (!step && !receiptSending) return <FloorReceiptGone onBack={back} />;
    return (
      <FloorExportReceipt
        m={m}
        busy={receiptSending}
        onBack={back}
        onStamp={(facts) => {
          if (step) void stampReceipt(step, facts);
        }}
      />
    );
  }
  if (view === "receipt") {
    return (
      <FloorReceipt
        m={m}
        onBack={back}
        onReweigh={() => setView("reweigh")}
        onException={(p) => {
          setDamagePrefill(p);
          setView("damage");
        }}
      />
    );
  }

  // Loose import cargo received by its receipt: when, who, and what was counted.
  const receipt = out && m.receivedAt ? lastReceipt(m.events) : null;
  // Labels take a second line on a narrow phone instead of being cut ("VOLUME C…", W18).
  const tile = (label: string, value: string) => <KpiTile centered wrapLabel label={label} value={value} />;
  const reweighDue = m.needsReweigh && !m.reweigh;
  const menu: { key: View; label: string; hint?: string; alert?: boolean; show: boolean }[] = [
    {
      key: "reweigh",
      label: TERMS.reweigh,
      hint: m.reweigh
        ? `${nf(m.reweigh.weighedKg)} kg · ${formatDateTime(m.reweigh.weighedAt)}${m.reweigh.flagged ? " · variance" : ""}`
        : m.needsReweigh
          ? "Required before the receipt (LCL)"
          : "Only if the paperwork looks wrong — nothing waits for it",
      alert: reweighDue,
      // Import LCL cargo can be weighed, and is not held for it (Owl Council 2, W6).
      show: m.needsReweigh || m.mayReweigh || !!m.reweigh,
    },
    // Loose import cargo: its receipt (pieces, condition, location), or when it was received.
    {
      key: "receipt",
      label: TERMS.receipt,
      hint: receiptMissing(m) ? "Not received yet — count, condition, location" : typedDateReceiptHint(m.loadInDate, businessToday()),
      alert: receiptMissing(m),
      // Received by a receipt already: shown on its card above, not offered again. Only truly loose
      // cargo: an FCL / container-yard position comes in its container (isLooseImport).
      show: isLooseImport(m) && !m.receivedAt && !m.impRelease,
    },
    { key: "survey", label: "Survey", hint: phase ? `${phase === "release" ? "Release" : "Receipt"} pass${surveyDue ? " — missing" : " — done"}` : "After the gate-in", alert: surveyDue, show: true },
    { key: "photos", label: "Photos", show: true },
    { key: "damage", label: "Damage / short / over", hint: exceptionText(m) || undefined, alert: isOnHold(m), show: true },
    { key: "pin", label: TERMS.pickupPin, hint: m.pickup?.locked ? "Locked" : undefined, show: out && !!m.pickup },
    { key: "release", label: "Release readiness", show: leavesByRelease(m) },
  ];

  return (
    <div className="flex flex-col gap-4">
      {paymentStop && (
        <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-[14px] text-amber-900">
          {paymentStop.why}
          {/* A warehouse hand has no gate job page: the server's sentence says what to do. */}
          {paymentStop.next && (
            <>
              {" "}
              <Link href={`/warehouse/gate-log/${m.id}`} className={LINK}>
                {paymentStop.next}
              </Link>
              .
            </>
          )}
        </div>
      )}
      <FloorCard>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className={LABEL_TEXT}>{TERMS.warehouseRef}</div>
            <div className={`break-all ${PAGE_TITLE} ${REF}`}>{m.positionRef || m.gateRef}</div>
          </div>
          <div className="flex flex-col items-end gap-1">
            <Badge tone={STATUS_TONE[m.status] ?? ""}>{m.status}</Badge>
            {/* The stage only when it says more than the status (W18: "Expected / Expected"). */}
            {(m.lifecycle?.label ?? "").toLowerCase() !== m.status.toLowerCase() && <LifecycleChip l={m.lifecycle} />}
            <CustomsDeadlineChip clock={movementCustomsClock(m)} empty="" />
          </div>
        </div>
        <div className="mt-1 text-[14px] text-slate-900">{m.customer || "—"}</div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
          {m.jobNumber && (
            <span className="text-slate-500">
              {TERMS.jobNo} <span className={`${REF} font-semibold text-slate-900`}>{m.jobNumber}</span>
            </span>
          )}
          <Badge tone={out ? "i" : "b"}>{directionOf(m)}</Badge>
          <Badge tone={CUSTOMS_STATUS_TONE[m.customsStatus] ?? ""}>{m.customsStatus || "Customs not set"}</Badge>
          {isOnHold(m) && (
            <Badge tone="r">{exceptionText(m)}</Badge>
          )}
          {archived && (
            <Badge tone="a">{TERMS.archived}</Badge>
          )}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {tile(TERMS.pieces, nf(m.colli))}
          {tile("Weight kg", nf(m.weightKg))}
          {tile("Volume cbm", nf(m.measureCbm, 1))}
        </div>
        <div className="mt-3 flex flex-col gap-1 text-[14px]">
          {m.dockSlots.length ? (
            m.dockSlots.map((s) => (
              <div key={s.id}>
                <span className="text-slate-500">Dock slot </span>
                <span className="font-semibold">{dockSlotText(s)}</span>
              </div>
            ))
          ) : (
            <div className="text-slate-500">No dock slot booked</div>
          )}
          {/* Text, not the marker's link: a floor account opens no Trucking page. */}
          {tripLabel(leg) && <div className="text-slate-500">{tripLabel(leg)}</div>}
          {(leg?.plate || m.plate) && (
            <div>
              <span className="text-slate-500">{TERMS.plate} </span>
              <span className={`${REF} font-semibold`}>{leg?.plate || m.plate}</span>
              {(leg?.driver || m.driver) && <span className="text-slate-500"> · {leg?.driver || m.driver}</span>}
            </div>
          )}
        </div>
      </FloorCard>

      {receipt && !m.container && (
        <FloorCard>
          <div className={LABEL_TEXT}>{TERMS.receipt}</div>
          <div className="text-[14px] font-semibold text-slate-900">
            Received {formatDateTime(receipt.at)}
            {receipt.by ? ` · ${receipt.by}` : ""}
          </div>
          {receipt.detail && <div className="text-[13px] text-slate-500">{receipt.detail}</div>}
        </FloorCard>
      )}

      {m.container && (
        <FloorLink
          href={`/warehouse/floor/container/${m.container.id}`}
          className={`${CARD} flex min-h-[56px] items-center gap-3 px-4 hover:bg-slate-50 active:bg-slate-50`}
        >
          <span className="flex-1">
            <span className={`block ${LABEL_TEXT}`}>Container · {m.container.status}</span>
            <span className={`block ${REF} text-[16px] font-bold text-slate-900`}>{m.container.number}</span>
            <span className="block text-[13px] text-slate-500">
              {m.container.kind === "export"
                ? m.container.stuffedAt
                  ? `Stuffed ${formatDateTime(m.container.stuffedAt)}`
                  : "Planned — not stuffed yet"
                : m.container.tallyOutcome
                  ? `${TALLY_LABEL[m.container.tallyOutcome] ?? m.container.tallyOutcome}${m.container.tickedAt ? ` ${formatDateTime(m.container.tickedAt)}` : ""}`
                  : "Not tallied yet"}
            </span>
          </span>
          <RightOutlined className="!text-slate-400" />
        </FloorLink>
      )}

      <FloorCard title="Gate steps">
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {steps.map((s) => {
            const waiting = queued.includes(s.kind);
            return (
              <li key={s.kind} className="flex min-h-[44px] items-center gap-3">
                {s.state === "done" ? (
                  waiting ? (
                    <ClockCircleOutlined className="text-[20px] text-amber-500" />
                  ) : (
                    <CheckCircleFilled className="text-[20px] text-emerald-500" />
                  )
                ) : (
                  <span className={`h-5 w-5 rounded-full border-2 ${s.state === "next" ? "border-indigo-500" : "border-slate-300"}`} />
                )}
                <div className="min-w-0 flex-1">
                  <div className={`text-[14px] font-semibold ${s.state === "later" ? "text-slate-400" : "text-slate-900"}`}>{s.label}</div>
                  {s.state === "done" && (
                    <div className="text-[13px] text-slate-500">
                      {formatDateTime(s.at)}
                      {waiting ? " · waiting to send" : s.by ? ` · ${s.by}` : ""}
                      {s.note ? ` · ${s.note}` : ""}
                    </div>
                  )}
                  {s.state === "blocked" && <div className="text-[13px] text-red-600">{s.reason}</div>}
                </div>
              </li>
            );
          })}
        </ol>
      </FloorCard>

      <nav className="flex flex-col gap-2" aria-label="Position tasks">
        {menu
          .filter((x) => x.show)
          .map((x) => (
            <button
              key={x.key}
              type="button"
              onClick={() => setView(x.key)}
              className={`${CARD} flex min-h-[56px] w-full items-center gap-3 px-4 text-left cursor-pointer hover:bg-slate-50 active:bg-slate-50`}
            >
              <span className="flex-1">
                <span className={`block text-[16px] font-semibold ${x.alert ? "text-red-600" : "text-slate-900"}`}>
                  {x.label}
                  {x.alert ? " !" : ""}
                </span>
                {x.hint && <span className="block text-[13px] text-slate-500">{x.hint}</span>}
              </span>
              <RightOutlined className="text-slate-400" />
            </button>
          ))}
        {!hand && (
          <Link
            href={`/warehouse/gate-log/${m.id}`}
            className={`${LINK} flex min-h-[48px] items-center justify-center rounded-xl text-[14px] font-semibold`}
          >
            Open full gate job
          </Link>
        )}
      </nav>

      {/* Room for the bar beyond the frame's own bottom padding (112 px). */}
      {!archived && barHeight > 96 && <div aria-hidden style={{ height: barHeight - 96 }} />}

      {/* The next step, at the thumb. */}
      {!archived && (
        <div ref={barRef} className="fixed inset-x-0 bottom-0 z-10 border-t border-slate-200 bg-white/95 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
          <div className="mx-auto max-w-[560px]">
            {next ? (
              <>
                {next.state === "blocked" && <div className="mb-2 text-[13px] font-semibold text-red-600">{next.reason}</div>}
                {next.state === "blocked" && next.needs === "reweigh" ? (
                  <button type="button" className={bigPrimary} onClick={() => setView("reweigh")}>
                    {TERMS.reweigh}
                  </button>
                ) : next.state === "blocked" && next.needs === "receipt" ? (
                  <button type="button" className={bigPrimary} onClick={() => setView("receipt")}>
                    {TERMS.receipt}
                  </button>
                ) : next.state === "blocked" && (next.needs === "tally" || next.needs === "container") && m.container ? (
                  <FloorLink href={`/warehouse/floor/container/${m.container.id}`} className={bigPrimaryLink}>
                    Open container {m.container.number}
                  </FloorLink>
                ) : (
                  <>
                    {next.state === "next" && releaseNeedsServer(next.kind) && !q.online && (
                      <div className="mb-2">
                        <NeedsConnection what={next.label} />
                      </div>
                    )}
                    <button
                      type="button"
                      className={bigPrimary}
                      disabled={next.state !== "next" || busy || (releaseNeedsServer(next.kind) && !q.online)}
                      onClick={() => pick(next)}
                    >
                      {next.label}
                    </button>
                  </>
                )}
              </>
            ) : (
              <div className="min-h-[56px] rounded-xl bg-emerald-50 px-4 py-4 text-center text-[16px] font-bold text-emerald-700">All gate steps done</div>
            )}
          </div>
        </div>
      )}

      {/* The WH release asks who takes the cargo (Owl Council 2, C12): the driver signs on the phone. */}
      {confirm && confirm.kind === "impRelease" && (
        <HandoverModal
          open
          title={confirm.label}
          description={releaseConfirmText(m, confirm.label)}
          announced={announcedPlatesOf([m])}
          announcedEach={[announcedOf(m)]}
          notedEach={[notedOf(m)]}
          releasing={busy}
          onClose={() => setConfirm(null)}
          onRelease={(handover) => doStamp(confirm, handover)}
        />
      )}
      {confirm && confirm.kind !== "impRelease" && (
        <ConfirmModal
          open
          onClose={() => setConfirm(null)}
          onConfirm={() => doStamp(confirm)}
          title={confirm.label}
          description={`${stampConfirmText(m, confirm.kind, confirm.label)}${
            q.online ? "" : ` No connection — it will be sent when the phone is back online, with the time now (${hhmm(new Date().toISOString())}).`
          }`}
          confirmLabel={confirm.label}
          loading={busy}
        />
      )}
    </div>
  );
}
