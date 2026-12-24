"use client";

import { useState, type ReactNode } from "react";
import { Checkbox, Input, Modal, Radio, Select } from "antd";
import { CheckCircleFilled, ClockCircleOutlined, CloseCircleFilled, UnlockOutlined } from "@ant-design/icons";
import type { GateMovement, LineSettlement } from "@/hooks/useGateLog";
import { DecimalInput } from "@/components/DecimalInput";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessDateTime, formatDateTime } from "@/lib/date";
import { TERMS } from "@/app/warehouse/_lib/glossary";
import { Badge, isManager, type Tone } from "../../_lib/gate";
import { BL_GATE, CANCELLED_GATE, blFollowsShipment, PICKUP_PIN_GATE, reasonReady, waitingGates } from "../../_lib/steps";
import { btnDanger, btnDefault, Section } from "./fields";
import { EXCEPTION_GATE } from "./ExceptionsPanel";
import { customsDue, movementCustomsClock } from "@/app/warehouse/_lib/customsClock";
import { HINT } from "@/styles/ui";
import { PaymentNotCheckedNote, ReleasePaymentWarning, useReleaseCheckState } from "@/components/finance/ReleasePaymentWarning";
import { overrideLogParts, overrideSummary } from "../../_lib/overrideLog";
import {
  isSettledGate,
  nothingDueOffered,
  REFERENCE_MAX,
  sellingPicks,
  settlementOf,
  settlementProblem,
  typedReferenceAllowed,
  waivedStanding,
  waiverStands,
  waiverStartAmount,
  WAIVER_AMOUNT_MAX,
  WAIVER_REASON_MAX,
  type SellingPick,
  type SettlementDraft,
} from "../../_lib/lineSettlement";
import { useChargesToBill } from "@/hooks/useChargesToBill";
import { fmtMoney } from "@/lib/money";
import { twoPersonLinesOf } from "../../_lib/releaseProof";
import { overrideRequestActions } from "../../_lib/overrideRequest";

const isEmptyReturn = (g: string) => /empty return/i.test(g);
const isCharges = (g: string) => /^charges$/i.test(g);
const isCustomsLine = (g: string) => /^customs$/i.test(g);

// A supervisor override never clears Customs (owner's answer Q18 (b), 20 Nov 2026; the server's
// services/overrideCustoms): the Customs line is there and not OK.
export const customsHeld = (m: Pick<GateMovement, "releaseGates">) => m.releaseGates.some((x) => isCustomsLine(x.g) && x.s !== "OK");

const GATE_ICON: Record<string, ReactNode> = {
  OK: <CheckCircleFilled className="text-emerald-500" />,
  Pending: <ClockCircleOutlined className="text-amber-500" />,
  Blocked: <CloseCircleFilled className="text-red-500" />,
};

// Release gates in words, most decisive first: released (only after the WH release stamp),
// refused, cleared by override, clear, blocked.
export function releaseState(m: GateMovement): { tone: Tone; label: string; detail?: string } {
  if (m.impRelease) return { tone: "g", label: TERMS.released, detail: `${TERMS.whRelease} stamped ${formatDateTime(m.impRelease)}` };
  // Left stuffed in its container: nothing is held or waits for a release any more (WHC-2410).
  if (m.leftAt) return { tone: "g", label: "Left", detail: `Left in its container ${formatDateTime(m.leftAt)}` };
  if (m.status === "Refused") return { tone: "r", label: "Refused", detail: m.refusalLog || undefined };
  // An open damage / short / over exception holds the cargo unless a supervisor overrode.
  if (m.openExceptions > 0 && !m.overridden) {
    return { tone: "r", label: "On hold", detail: `${m.openExceptions} open damage / short / over exception${m.openExceptions === 1 ? "" : "s"} — resolve to release` };
  }
  if (m.overridden && customsHeld(m)) {
    return { tone: "r", label: "Held by Customs", detail: "The supervisor override cleared the other lines; it never clears Customs — released once customs clears it" };
  }
  if (m.overridden) return { tone: "a", label: `${TERMS.clear} (supervisor override)`, detail: overrideSummary(m.overrideLog) || undefined };
  if (m.armed) return { tone: "g", label: TERMS.clear, detail: "All release gates OK" };
  return { tone: "r", label: TERMS.blocked, detail: `Waiting for: ${waitingGates(m).join(", ") || "—"}` };
}

// Release checklist: the release follows these gates. Any user ticks a line OK (or back to
// Pending) once it is met, each change logged; Customs follows the customs status and the
// Pick-up PIN line is set by the PIN check at the gate. The gate
// can Refuse (with a reason); a supervisor can override (with a reason).
// The money lines - "Storage settled" and "Charges" - are ticked with what happened (Owl Council
// 2, F6): invoiced, naming the invoice or the selling line, or waived by a manager with a reason
// and the amount.
export function ReleaseGatesPanel({
  m,
  refuse,
  override,
  withdrawOverride,
  setReleaseGate,
}: {
  m: GateMovement;
  refuse: (reason: string) => Promise<unknown>;
  override: (reason: string) => Promise<unknown>;
  /** Takes back an override waiting for its second person (Owl Council 2, C12). */
  withdrawOverride?: () => Promise<unknown>;
  /** Rejects when the server refused, so the "how is it settled" dialog stays open. */
  setReleaseGate: (gate: string, ok: boolean, settle?: LineSettlement) => Promise<unknown>;
}) {
  const { user } = useAuth();
  const [dialog, setDialog] = useState<"refuse" | "override" | null>(null);
  const [settling, setSettling] = useState<string | null>(null);
  const [busyGate, setBusyGate] = useState<string | null>(null);
  // A second tap while the request is being taken back would send it twice.
  const [withdrawing, setWithdrawing] = useState(false);
  const state = releaseState(m);
  const canRefuse = !m.impRelease && m.status !== "Refused";
  const supervisor = isManager(user);
  // Once an override is in force there is nothing more for one to clear (Customs it never clears).
  const canOverride = supervisor && !m.impRelease && !m.armed && !m.overridden;
  // An override while the B/L or the pick-up PIN line is open takes two people (C12): one asks, a second confirms.
  const twoPerson = twoPersonLinesOf(m.releaseGates);
  const request = m.overrideRequest ?? null;
  // Who asked cannot confirm; who asked or a manager takes it back (the server's own answer: askedByMe).
  const actions = overrideRequestActions(request, { manager: supervisor, canOverride });
  const isCustoms = isCustomsLine;
  const overrideParts = m.overridden ? overrideLogParts(m.overrideLog) : null;
  const isPickupPin = (g: string) => g === PICKUP_PIN_GATE;
  const isException = (g: string) => g === EXCEPTION_GATE;
  // The B/L line of a linked import record follows the shipment (Owl Council 2, W4): not ticked here.
  const isShipmentBl = (g: string) => g === BL_GATE && blFollowsShipment(m);
  // The job is cancelled in Shipments: the line follows it too, and an override lets the cargo go.
  const isCancelled = (g: string) => g === CANCELLED_GATE;
  // Goods under customs control: days in temporary storage and the 90-day deadline, on the
  // Customs line (display only — the stored gate keeps its own note).
  const customs = movementCustomsClock(m);
  // The payment warning beside the Charges line (Council Outlay 10, D20): the job's invoice is unpaid and the
  // customer is on prepayment or has overdue invoices. Display only - the gate keeps its own state, set by the server,
  // and the server stops the WH release of a job on prepayment that is not paid (a manager releases with a reason).
  const payment = useReleaseCheckState(m.shipmentId, !m.impRelease && m.releaseGates.some((x) => isCharges(x.g)));
  // The job's selling lines, for "invoiced" (Test Council S4-Q2): read only while the dialog is open.
  const { selling } = useChargesToBill(m.shipmentId, settling !== null && !!m.shipmentId);
  const toggle = (gate: string, ok: boolean) => {
    // A money line is ticked OK with how it was settled; back to Pending needs nothing.
    if (ok && isSettledGate(gate)) return setSettling(gate);
    setBusyGate(gate);
    setReleaseGate(gate, ok)
      .catch(() => undefined)
      .finally(() => setBusyGate(null));
  };

  return (
    <Section title={TERMS.releaseGates} icon={<UnlockOutlined />}>
      <div className="flex flex-col gap-1">
        <Badge tone={state.tone} className="self-start">
          {state.label}
        </Badge>
        {state.detail && !(overrideParts && state.detail === overrideSummary(m.overrideLog)) && <div className={`${HINT} break-words`}>{state.detail}</div>}
        {m.overridden && <OverrideLog log={m.overrideLog} />}
      </div>

      <ul className="list-none m-0 mt-3 p-0 border-t border-slate-100">
        {m.releaseGates.map((x) => (
          <li key={x.g} className="flex items-start gap-2.5 py-1.5 text-[13px] border-b border-slate-100 last:border-b-0">
            {/* Ticked by hand once met; Customs follows the customs status, the Pick-up PIN line the
                PIN check, and nothing moves after release. */}
            {!isCustoms(x.g) && !isPickupPin(x.g) && !isException(x.g) && !isShipmentBl(x.g) && !isCancelled(x.g) && !m.impRelease ? (
              <Checkbox
                className="pt-[1px]"
                checked={x.s === "OK"}
                disabled={busyGate !== null}
                aria-label={`${x.g}: ${x.s === "OK" ? "OK — untick to set back to Pending" : "tick when met"}`}
                onChange={(e) => toggle(x.g, e.target.checked)}
              />
            ) : (
              <span className="pt-[1px]" title={x.s} aria-label={x.s}>
                {GATE_ICON[x.s]}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-slate-900">{x.g}</div>
              <div className={`${HINT} break-words`}>
                {x.note && x.note !== "—" ? x.note : x.s}
                {isEmptyReturn(x.g) ? " · does not hold release" : ""}
                {isCustoms(x.g) ? " · follows the customs status" : ""}
                {isShipmentBl(x.g) || isCancelled(x.g) ? " · follows the shipment" : ""}
                {isPickupPin(x.g) ? " · set by the PIN check at the gate" : ""}
                {isException(x.g) ? (x.s === "OK" ? " · follows the exceptions" : " · resolve the exception to clear") : ""}
              </div>
              {/* A waiver still standing on a line that is Pending (the storage clock set it back): a manager takes it
                  back here - "back to Pending" had nothing to untick (review B-M2). */}
              {isSettledGate(x.g) && x.s === "Pending" && !m.impRelease && waiverStands(m.events ?? [], x.g) && (
                <div className="text-[12px] text-slate-700">
                  {fmtMoney(waivedStanding(m.events ?? [], x.g), "CZK")} waived on this line still stands.{" "}
                  {supervisor ? (
                    <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-[12px] font-semibold text-indigo-700 underline" disabled={busyGate !== null} onClick={() => toggle(x.g, false)}>
                      Take the waiver back
                    </button>
                  ) : (
                    "Only a manager takes it back."
                  )}
                </div>
              )}
              {isCustoms(x.g) && customs.state !== "none" && (
                <div
                  className={`text-[12px] break-words ${customs.state === "overdue" ? "text-red-600 font-semibold" : customsDue(customs) ? "text-amber-600 font-semibold" : "text-slate-500"}`}
                  title="Customs deadline: goods in temporary storage must get a customs procedure within 90 days of the receipt (UCC art. 149). The WH release discharges the bonded register entry."
                >
                  Customs deadline: {customs.note}
                </div>
              )}
              {isCharges(x.g) && payment.state === "warn" && payment.check && <ReleasePaymentWarning className="mt-1.5" check={payment.check} />}
              {isCharges(x.g) && payment.state === "unknown" && <PaymentNotCheckedNote />}
            </div>
          </li>
        ))}
        {m.releaseGates.length === 0 && <li className={`py-2 ${HINT}`}>No release gates on this movement.</li>}
      </ul>

      {request && !m.overridden && !m.impRelease && (
        <div role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
          <div className="font-semibold">Override asked - a second person confirms</div>
          <div className="break-words">
            {request.by || "—"} · {businessDateTime(request.at)} · {request.lines.join(", ")} open · reason: {request.reason}
          </div>
          {request.askedByMe && <div className="mt-1 font-semibold">You asked: another manager confirms it.</div>}
          {withdrawOverride && actions.withdraw && (
            <button
              type="button"
              className={`${btnDefault} mt-2`}
              disabled={withdrawing}
              onClick={() => {
                setWithdrawing(true);
                void withdrawOverride()
                  .catch(() => undefined)
                  .finally(() => setWithdrawing(false));
              }}
            >
              {withdrawing ? "Taking it back…" : "Take the request back"}
            </button>
          )}
        </div>
      )}

      {(canRefuse || actions.override) && (
        <div className="flex flex-wrap gap-2 mt-3">
          {canRefuse && (
            <button type="button" className={btnDanger} onClick={() => setDialog("refuse")}>
              Refuse
            </button>
          )}
          {actions.override && (
            <button type="button" className={btnDefault} onClick={() => setDialog("override")}>
              {actions.override === "confirm" ? "Confirm the override" : "Supervisor override"}
            </button>
          )}
        </div>
      )}

      <SettleLineModal
        gate={settling}
        isManager={supervisor}
        startAmount={settling ? waiverStartAmount(settling, m.storage, waivedStanding(m.events ?? [], settling)) : null}
        alreadyWaived={settling ? waivedStanding(m.events ?? [], settling) : 0}
        nothingDue={settling ? nothingDueOffered(settling, m.storage) : false}
        selling={settling ? sellingPicks(settling, selling) : []}
        onClose={() => setSettling(null)}
        onSubmit={(settle) => setReleaseGate(settling!, true, settle)}
      />
      <ReasonModal
        open={dialog === "refuse"}
        title="Refuse at the gate"
        hint="The movement is refused and its release gates blocked. The reason is logged on the movement."
        okText="Refuse"
        danger
        onClose={() => setDialog(null)}
        onSubmit={refuse}
      />
      <ReasonModal
        open={dialog === "override"}
        title={request ? "Confirm the override" : "Supervisor override"}
        hint={`Clears the other release lines whatever they say — B/L, the pick-up PIN, an open exception, the Charges line and the rest. Never Customs: a position not cleared by customs stays held until it is (T1 transit cargo passes Customs once its departure MRN is recorded). The prepayment stop at the WH release still asks a manager for a reason. Who, when, the lines at this moment and the reason are logged.${
          twoPerson.length > 0
            ? request
              ? ` You confirm ${request.by || "a colleague"}'s request: the log names you both. Who asked cannot confirm it.`
              : ` ${twoPerson.join(" and ")} ${twoPerson.length === 1 ? "is" : "are"} open: your override is asked first, and a second person confirms it.`
            : ""
        }`}
        okText="Override"
        onClose={() => setDialog(null)}
        onSubmit={override}
      >
        {customsHeld(m) && (
          <p className="mt-0 text-[13px] text-amber-700">Customs is not cleared on this position: after the override it stays held until customs clears it.</p>
        )}
      </ReasonModal>
    </Section>
  );
}

// The override log in short lines: when and who, the reason, and the lines at that moment. A log
// in another form is shown as it is.
function OverrideLog({ log }: { log: string }) {
  const p = overrideLogParts(log);
  if (!p) return log ? <div className={`${HINT} break-words`}>{log}</div> : null;
  return (
    <div className={`${HINT} break-words flex flex-col gap-0.5`}>
      <span>{overrideSummary(log)}</span>
      {p.reason && <span>Reason: {p.reason}</span>}
      {p.lines.length > 0 && <span>Lines at that moment: {p.lines.map((x) => `${x.g} ${x.s}`.trim()).join(" · ")}</span>}
    </div>
  );
}

const EMPTY_SETTLEMENT: SettlementDraft = { how: "invoiced", reference: "", reason: "", amountCzk: null };

// "How is it settled?" for a money line: invoiced (anybody), or waived (a manager). The waiver's
// amount starts from the storage estimate when the line is "Storage settled".
// Test Council S4-06 / S4-Q2: "Storage settled" within its free time also takes "nothing due", and
// "invoiced" offers the job's selling lines to pick from (the server checks the one picked).
function SettleLineModal({
  gate,
  isManager,
  startAmount,
  alreadyWaived,
  nothingDue,
  selling,
  onClose,
  onSubmit,
}: {
  /** The line being ticked; null = closed. */
  gate: string | null;
  isManager: boolean;
  startAmount: number | null;
  /** What is waived on this line already and still stands, in CZK. */
  alreadyWaived: number;
  /** "Nothing due" is an answer: Storage settled, no chargeable day. */
  nothingDue: boolean;
  /** The job's selling lines, in the order they are offered. */
  selling: SellingPick[];
  onClose: () => void;
  /** Rejects when the server refused: the dialog stays open with what was typed. */
  onSubmit: (settle: LineSettlement) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState<SettlementDraft>(EMPTY_SETTLEMENT);
  const [busy, setBusy] = useState(false);
  // A newly opened line starts empty (set while rendering, not in an effect).
  const [seen, setSeen] = useState<string | null>(null);
  if (gate !== seen) {
    setSeen(gate);
    // Within free time the honest answer comes first.
    if (gate) setDraft({ ...EMPTY_SETTLEMENT, how: nothingDue ? "nothing_due" : "invoiced", amountCzk: startAmount });
  }
  const problem = settlementProblem(draft, isManager, selling.length);
  // A job with selling lines takes a picked one; only a manager may still type an invoice number (review B-M5).
  const mayType = typedReferenceAllowed(isManager, selling.length);
  const set = (patch: Partial<SettlementDraft>) => setDraft((d) => ({ ...d, ...patch }));
  return (
    <Modal
      open={gate !== null}
      title={gate ? `${gate}: how is it settled?` : ""}
      okText={draft.how === "waived" ? "Waive" : draft.how === "nothing_due" ? "Mark as nothing due" : "Mark as invoiced"}
      okButtonProps={{ disabled: problem !== null }}
      confirmLoading={busy}
      onCancel={onClose}
      onOk={async () => {
        setBusy(true);
        try {
          await onSubmit(settlementOf(draft));
          onClose();
        } catch {
          // The caller reports the error; the dialog stays open with what was typed.
        } finally {
          setBusy(false);
        }
      }}
      destroyOnHidden
    >
      <p className={`${HINT} mt-0`}>The line is set to OK with what you say here, on the line and in History. A waiver goes on the month&rsquo;s waiver list.</p>
      <Radio.Group
        aria-label="How it is settled"
        value={draft.how}
        onChange={(e) => set({ how: e.target.value })}
        options={[
          ...(nothingDue ? [{ value: "nothing_due", label: "Nothing due" }] : []),
          { value: "invoiced", label: "Invoiced" },
          { value: "waived", label: isManager ? "Waived" : "Waived (managers only)", disabled: !isManager },
        ]}
      />
      {draft.how === "nothing_due" ? (
        <p className={`${HINT} mb-0 mt-3`}>The cargo is within its free time: no storage is due. If it stays on and days become chargeable, the line goes back to Pending.</p>
      ) : draft.how === "invoiced" ? (
        <div className="mt-3 flex flex-col gap-3">
          {selling.length > 0 && (
            <label className="flex flex-col gap-1.5">
              <span className="text-[12px] font-semibold text-slate-600">Selling line of the job</span>
              <Select
                aria-label="Selling line of the job"
                allowClear
                placeholder="Pick the line it is on"
                value={draft.sellingId || undefined}
                onChange={(v) => set({ sellingId: v ?? "" })}
                options={selling.map((l) => ({ value: l.sellingId, label: `${l.description || "Selling line"} — ${fmtMoney(l.amount, l.currency)}` }))}
              />
            </label>
          )}
          {!draft.sellingId && mayType && (
            <label className="flex flex-col gap-1.5">
              <span className="text-[12px] font-semibold text-slate-600">{selling.length > 0 ? "Or the invoice number" : "Invoice number or selling line"}</span>
              <Input
                autoFocus={selling.length === 0}
                aria-label="Invoice number or selling line"
                maxLength={REFERENCE_MAX}
                placeholder="e.g. FV2026001234"
                value={draft.reference}
                onChange={(e) => set({ reference: e.target.value })}
              />
            </label>
          )}
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-semibold text-slate-600">Amount waived (CZK)</span>
            <DecimalInput aria-label="Amount waived in CZK" min={0} max={WAIVER_AMOUNT_MAX} precision={2} className="!w-[180px]" placeholder="0 when nothing was due" value={draft.amountCzk} onChange={(v) => set({ amountCzk: typeof v === "number" ? v : null })} />
            {alreadyWaived > 0 ? (
              <span className={HINT}>
                {fmtMoney(alreadyWaived, "CZK")} is already waived on this line and stays on the month&rsquo;s list: give only what is waived on top
                {startAmount !== null ? ` (the storage estimate less that is ${fmtMoney(startAmount, "CZK")})` : ""}. To correct the earlier waiver, take it back first.
              </span>
            ) : (
              startAmount !== null && <span className={HINT}>The storage estimate is {fmtMoney(startAmount, "CZK")}.</span>
            )}
            <span className={HINT}>A waiver a manager took back no longer counts on the month&rsquo;s list.</span>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-semibold text-slate-600">Why</span>
            <Input.TextArea aria-label="Why it is waived" autoSize={{ minRows: 2, maxRows: 5 }} maxLength={WAIVER_REASON_MAX} placeholder="e.g. We rolled the cargo ourselves" value={draft.reason} onChange={(e) => set({ reason: e.target.value })} />
          </label>
        </div>
      )}
      {problem && <p className={`${HINT} mb-0 mt-2`}>{problem}</p>}
    </Modal>
  );
}

export function ReasonModal({
  open,
  title,
  hint,
  okText,
  danger,
  minLength = 1,
  onClose,
  onSubmit,
  children,
}: {
  open: boolean;
  title: string;
  hint: string;
  okText: string;
  danger?: boolean;
  /** The fewest characters the server takes for this reason (MIN_REASON); 1 = not empty. */
  minLength?: number;
  onClose: () => void;
  /** Rejects when the server refused: the dialog stays open with the reason typed. */
  onSubmit: (reason: string) => Promise<unknown>;
  /** Extra lines under the hint (e.g. a warning). */
  children?: ReactNode;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => {
    setReason("");
    onClose();
  };
  return (
    <Modal
      open={open}
      title={title}
      okText={okText}
      okButtonProps={{ danger, disabled: !reasonReady(reason, minLength) }}
      confirmLoading={busy}
      onCancel={close}
      onOk={async () => {
        setBusy(true);
        try {
          await onSubmit(reason.trim());
          close();
        } catch {
          // The caller reports the error; keep the dialog open with the reason typed.
        } finally {
          setBusy(false);
        }
      }}
      destroyOnHidden
    >
      <p className={`${HINT} mt-0`}>{hint}</p>
      {children}
      <Input.TextArea
        autoFocus
        autoSize={{ minRows: 3, maxRows: 6 }}
        placeholder={minLength > 1 ? `Reason (required, at least ${minLength} characters)` : "Reason (required)"}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </Modal>
  );
}
