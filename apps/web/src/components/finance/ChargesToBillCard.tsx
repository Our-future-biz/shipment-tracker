"use client";

import { useState } from "react";
import { Button, Input, Modal, Radio } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { SectionCard } from "@/components/SectionCard";
import {
  chargeRowState,
  chargesCardState,
  chargesSummary,
  isSetAsideHow,
  setAsideChoice,
  tariffNowCzk,
  useChargesToBill,
  type ChargeAcceptRequest,
  type ChargeDismissRequest,
  type ChargeToBill,
  type PositionCharges,
  type SetAsideHow,
} from "@/hooks/useChargesToBill";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatDateTime } from "@/lib/date";
import { fmtMoney } from "@/lib/money";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";

// "Warehouse charges to bill" (Owl Council 2, F5; the owner's answer: proposed selling lines that
// Operations accept, never lines written by themselves). What the warehouse did for the job that
// may be charged: storage comes priced by the storage clock; stripping, stuffing, re-weighing,
// labels and a survey come with what was done, and the one adding them gives the price. "Add to
// Selling" writes an ordinary selling line on the job, ticked for the invoice - once per charge.
// Shown only when there is something to bill - or
// when the charges could not be read, which it says with Retry (shown as nothing, it read as "nothing to bill").
//
// Test Council S4-05: the card proposed what the job's Selling already held (the quote's CFS
// deconsolidation, storage typed by hand) and its only button was "Add to Selling". Each proposal
// now shows the job's lines of the same charge code beside it and is then not counted as "to add";
// and it can be set aside - "already billed" or "not chargeable", with who and why in the gate
// record's History - and proposed again.
//
// Storage a manager waived on the release gates is not offered: only what the waiver left is.

const DISMISS_REASON_MIN = 5;
const DISMISS_WORDS: Record<string, string> = { billed: "Already billed", not_chargeable: "Not chargeable", waived: "Waived at the gate" };

const czk = (n: number) => fmtMoney(n, "CZK");

export function ChargesToBillCard({
  shipmentId,
  movementId,
  className = "mb-4",
}: {
  shipmentId: string | null | undefined;
  /** Only this gate record's charges (the gate job); left out, every gate record of the job (Costs Breakdown). */
  movementId?: string;
  className?: string;
}) {
  const { positions, invoicingRead, isError, hasData, retry, accept, acceptingKey, dismiss, dismissingKey } = useChargesToBill(shipmentId);
  const shown = movementId ? positions.filter((p) => p.movementId === movementId) : positions;
  const state = chargesCardState({ shipmentId, isError, hasData, shown: shown.length });
  if (state === "hidden") return null;
  if (state === "error") {
    return (
      <div className={className}>
        <SectionCard title="Warehouse charges to bill">
          <div role="alert" className="flex flex-wrap items-center gap-3 text-[13px] text-slate-700">
            The warehouse charges of this job could not be read.
            <Button size="small" onClick={retry}>
              Retry
            </Button>
          </div>
        </SectionCard>
      </div>
    );
  }

  return (
    <div className={className}>
    <SectionCard title="Warehouse charges to bill" extra={<span className={HINT}>{chargesSummary(shown)}</span>} bodyClassName="p-0">
      {!invoicingRead && <p className="m-0 px-4 pt-3 text-[13px] text-amber-700">Invoicing could not be asked what is on the job already — nothing can be added right now. Reload in a moment.</p>}
      <ul className="m-0 list-none p-0 divide-y divide-slate-100">
        {shown.flatMap((p) =>
          p.charges.map((c) => (
            <ChargeRow
              key={c.ref}
              position={p}
              charge={c}
              many={shown.length > 1}
              canAdd={invoicingRead}
              adding={acceptingKey === `${p.movementId}:${c.key}`}
              busy={acceptingKey !== null || dismissingKey !== null}
              accept={accept}
              dismiss={dismiss}
            />
          )),
        )}
      </ul>
    </SectionCard>
    </div>
  );
}

function ChargeRow({
  position,
  charge: c,
  many,
  canAdd,
  adding,
  busy,
  accept,
  dismiss,
}: {
  position: PositionCharges;
  charge: ChargeToBill;
  /** More than one gate record is listed: each row names its own. */
  many: boolean;
  canAdd: boolean;
  adding: boolean;
  busy: boolean;
  accept: (req: ChargeAcceptRequest) => Promise<{ created: boolean }>;
  dismiss: (req: ChargeDismissRequest) => Promise<unknown>;
}) {
  const messageApi = useMessages();
  const { user } = useAuth();
  const [price, setPrice] = useState<number | null>(null);
  const [setAside, setSetAside] = useState<{ how: SetAsideHow; reason: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const untariffed = c.unitPriceCzk === null;
  const sameCode = c.sameCode ?? [];
  // "Not chargeable" on a priced charge is a manager's (the server refuses anybody else).
  const choice = setAsideChoice(c, user?.role);
  const tariffNow = tariffNowCzk(c);
  const row = chargeRowState(c);
  const onSetAside = async () => {
    if (!setAside) return;
    setSaving(true);
    try {
      await dismiss({ movementId: position.movementId, key: c.key, how: setAside.how, reason: setAside.reason.trim() });
      setSetAside(null);
    } catch (e) {
      messageApi.error(`Not saved: ${apiErrorMessage(e)}`);
    } finally {
      setSaving(false);
    }
  };
  const onProposeAgain = () => dismiss({ movementId: position.movementId, key: c.key, again: true }).catch((e) => messageApi.error(`Not saved: ${apiErrorMessage(e)}`));
  // Days set aside before, and the cargo stayed on (review B-M3): "Add" bills only the days since; every day is the second choice.
  const before = c.setAsideBefore ?? null;
  // On an invoice, and the cargo stayed on (fault 95): that line can't be changed, the days since get their own.
  const moreDays = c.moreDaysToAdd ?? 0;
  // Waived at the gate: what is left is all "Add" bills; nothing left = the row reads "Waived at the gate".
  const waived = c.waived ?? null;
  const onAdd = async (days: { allDays?: true; moreDays?: true } = {}) => {
    try {
      const { created } = await accept({ movementId: position.movementId, key: c.key, ...(untariffed ? { unitPriceCzk: price ?? undefined } : {}), ...days });
      if (created) messageApi.success(`${c.label}: added to the job’s Selling`);
      else messageApi.info(`${c.label}: was on the job’s Selling already — nothing was added`);
    } catch (e) {
      messageApi.error(`Not added: ${apiErrorMessage(e)}`);
    }
  };

  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-semibold text-slate-900">
          {c.label}
          {many && <span className={`${HINT} ml-2 font-normal`}>{position.ref}</span>}
        </div>
        <div className="text-[13px] text-slate-700">
          {c.qty} {c.unit}
          {c.qty === 1 ? "" : "s"}
          {/* A withdrawn line is no proposal: its figures are the selling line's (on the right). */}
          {row === "withdrawn" ? "" : c.unitPriceCzk !== null && c.amountCzk !== null ? ` × ${czk(c.unitPriceCzk)} = ${czk(c.amountCzk)}` : " — no tariff in the app: give the price"}
        </div>
        <div className={`${HINT} break-words`}>{c.basis}</div>
        {c.running && !c.accepted && c.dismissed?.how !== "waived" && <div className="text-[12px] font-medium text-amber-700">The cargo is still in the warehouse: the days still grow. Added now, the line holds today’s figure.</div>}
        {!c.accepted && before && (
          <div className="text-[12px] font-medium text-amber-700 break-words">
            {before.days} day{before.days === 1 ? "" : "s"} set aside on {formatDateTime(before.at)} by {before.by || "—"} ({DISMISS_WORDS[before.how] ?? "set aside"}: {before.reason}) — {before.moreDays} day
            {before.moreDays === 1 ? "" : "s"} more since{before.moreAmountCzk !== null ? `, ${czk(before.moreAmountCzk)}` : ""}.
          </div>
        )}
        {waived && row === "open" && (
          <div className="text-[12px] font-medium text-amber-700 break-words">
            {czk(waived.amountCzk)} waived at the gate on {formatDateTime(waived.at)} by {waived.by || "—"} ({waived.reason}) — {waived.leftDays} day{waived.leftDays === 1 ? "" : "s"} left to bill, {czk(waived.leftCzk)}.
          </div>
        )}
        {waived && row === "accepted" && waived.onSellingCzk > 0 && (
          <div className="text-[12px] font-medium text-amber-700 break-words">
            {czk(waived.amountCzk)} waived at the gate on {formatDateTime(waived.at)} by {waived.by || "—"} ({waived.reason}), but the job’s Selling still bills {czk(waived.onSellingCzk)} of it —{" "}
            {c.accepted?.invoiced ? "credit it, or take the waiver back" : "change or delete the line on Costs Breakdown, or take the waiver back"}.
          </div>
        )}
        {!c.accepted &&
          sameCode.map((l) => (
            <div key={l.sellingId} className="text-[12px] font-medium text-slate-700 break-words">
              On Selling already: {l.description || c.label} {fmtMoney(l.amount, l.currency)}
            </div>
          ))}
        {!c.accepted && !c.dismissed && sameCode.length > 0 && <div className={HINT}>Add it only if it is not what that line bills — or set it aside.</div>}
      </div>
      {row === "withdrawn" && c.accepted ? (
        <div className="max-w-[320px] text-right text-[13px]">
          <div className="font-semibold text-amber-700">Withdrawn — still on the job’s Selling: {fmtMoney(c.accepted.amount, c.accepted.currency)}</div>
          <div className={HINT}>since {formatDateTime(c.accepted.addedAt)}</div>
          <div className="text-[12px] font-medium text-amber-700 break-words">The work was taken back since: the line still bills. Change or delete it on Costs Breakdown.</div>
        </div>
      ) : row === "dismissed" && c.dismissed ? (
        <div className="max-w-[320px] text-right text-[13px]">
          <div className="font-semibold text-slate-700">{DISMISS_WORDS[c.dismissed.how] ?? "Set aside"}</div>
          <div className={`${HINT} break-words`}>
            {c.dismissed.reason} · {c.dismissed.by} · {formatDateTime(c.dismissed.at)}
          </div>
          {/* A waiver is a manager's, and is taken back where it was given. */}
          {c.dismissed.how === "waived" && <div className={HINT}>A manager can take the waiver back on the gate record.</div>}
          {canAdd && c.dismissed.how !== "waived" && (
            <Button size="small" type="link" className="!px-0" onClick={onProposeAgain} disabled={busy}>
              Propose again
            </Button>
          )}
        </div>
      ) : row === "accepted" && c.accepted ? (
        <div className="text-right text-[13px]">
          <div className="font-semibold text-emerald-700">
            On the job’s Selling: {fmtMoney(c.accepted.amount, c.accepted.currency)}
          </div>
          <div className={HINT}>since {formatDateTime(c.accepted.addedAt)}</div>
          {tariffNow !== null && c.differsByCzk !== null && (
            <div className="text-[12px] font-medium text-amber-700">
              The tariff says {czk(tariffNow)} now ({c.differsByCzk > 0 ? "+" : "−"}
              {czk(Math.abs(c.differsByCzk))}) —{" "}
              {!c.accepted.invoiced
                ? "change the line on Costs Breakdown"
                : moreDays
                  ? "the line is on an invoice: add the days since as a line of their own"
                  : "the line is on an invoice: credit it, or bill the difference on a new line on Costs Breakdown"}
            </div>
          )}
          {moreDays > 0 && (
            <Button size="small" type="primary" className="mt-1" onClick={() => onAdd({ moreDays: true })} loading={adding} disabled={!canAdd || (busy && !adding)}>
              Add {moreDays} day{moreDays === 1 ? "" : "s"} more
            </Button>
          )}
        </div>
      ) : (
        <div className="flex items-center gap-2">
          {untariffed && (
            <DecimalInput
              aria-label={`${c.label}: price per ${c.unit} in CZK`}
              min={0}
              max={10_000_000}
              precision={2}
              placeholder={`CZK per ${c.unit}`}
              className="!w-[140px]"
              value={price}
              onChange={(v) => setPrice(typeof v === "number" ? v : null)}
            />
          )}
          <Button size="small" type="primary" onClick={() => onAdd()} loading={adding} disabled={!canAdd || (busy && !adding) || (untariffed && price === null)}>
            {waived ? `Add ${waived.leftDays} day${waived.leftDays === 1 ? "" : "s"}, ${czk(waived.leftCzk)}` : before ? `Add ${before.moreDays} day${before.moreDays === 1 ? "" : "s"} more` : "Add to Selling"}
          </Button>
          {before && (
            <Button size="small" onClick={() => onAdd({ allDays: true })} disabled={!canAdd || busy}>
              Add all {c.qty} days
            </Button>
          )}
          <Button size="small" onClick={() => setSetAside({ how: choice.defaultHow, reason: "" })} disabled={!canAdd || busy}>
            Not to add
          </Button>
        </div>
      )}
      <Modal
        open={setAside !== null}
        title={`${c.label}: not to add`}
        okText="Set aside"
        okButtonProps={{ disabled: !setAside || setAside.reason.trim().length < DISMISS_REASON_MIN }}
        confirmLoading={saving}
        onCancel={() => setSetAside(null)}
        onOk={onSetAside}
        destroyOnHidden
      >
        <p className={`${HINT} mt-0`}>Nothing is written to the job. Who set it aside and why is kept in the gate record&rsquo;s History, and it can be proposed again.</p>
        <Radio.Group
          aria-label="Why it is not added"
          value={setAside?.how}
          onChange={(e) => {
            const how: unknown = e.target.value;
            if (isSetAsideHow(how)) setSetAside((d) => (d ? { ...d, how } : d));
          }}
          options={[
            { value: "billed", label: "Already billed" },
            { value: "not_chargeable", label: choice.notChargeable ? "Not chargeable" : "Not chargeable (managers only)", disabled: !choice.notChargeable },
          ]}
        />
        <label className="mt-3 flex flex-col gap-1.5">
          <span className="text-[12px] font-semibold text-slate-600">{setAside?.how === "billed" ? "Where it is billed" : "Why it is not charged"}</span>
          <Input.TextArea
            aria-label="Reason"
            autoSize={{ minRows: 2, maxRows: 5 }}
            maxLength={500}
            placeholder={setAside?.how === "billed" ? "e.g. On the quote’s CFS deconsolidation line" : "e.g. Agreed free of charge with the customer"}
            value={setAside?.reason ?? ""}
            onChange={(e) => setSetAside((d) => (d ? { ...d, reason: e.target.value } : d))}
          />
        </label>
      </Modal>
    </li>
  );
}
