"use client";

import { useEffect, useState } from "react";
import { Button, Input, Select } from "antd";
import { AppModal } from "@/components/AppModal";
import { DecimalInput } from "@/components/DecimalInput";
import { useSailingBoxCosts } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { isSecondClick } from "@/lib/swallowSecondClick";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { boxCostForm, costsChanged, costsRequest, figuresChanged } from "../_lib/boxCostForm";
import { BOX_COST_CURRENCIES, BOX_COST_LABEL, type BoxCostKind } from "../_lib/earnings";
import { costNowWords, COST_MAX, costsProblem, MONEY_KINDS, type MoneyLine } from "../_lib/serviceMoney";
import { AmountRead, AmountsHeld } from "./AmountRead";
import { ChangedMeanwhile } from "./ChangedMeanwhile";
import { useAmountsRead, type AmountField } from "./useAmountsRead";
import { useMeanwhileForm } from "./useMeanwhileForm";

interface BoxCostsModalProps {
  open: boolean;
  onClose: () => void;
  sailingId: string;
  /** The container whose costs are set, with what is stored for it. */
  container: interfaces.BoxCostContainer;
  /** "40' HC", for the title; and whether the sailing has more than one container. */
  containerType: string;
  several: boolean;
  /** The costs of this container that are still the service's defaults: nobody has confirmed them (Test Council S2-05). */
  unconfirmed?: BoxCostKind[];
  /** The sailing has left: a changed figure says why (owner's decision, 29 Dec 2026). */
  hasLeft?: boolean;
}

// "Set costs": one container's Origin Costs, Ocean Freight and Destination Costs (Council Outlay 13).
// Each is an estimate in its own currency, with a note; an empty amount means "not set", 0 means
// "known to cost nothing". Managers and admins set them, also on a closed service, and every change
// is kept in the record of changes. The service's defaults a new sailing starts with are confirmed as
// they are, unchanged, with "Confirm as they are" (Test Council S2-05): a save confirms only what it changes.
export function BoxCostsModal({ open, onClose, sailingId, container, containerType, several, unconfirmed = [], hasLeft = false }: BoxCostsModalProps) {
  const save = useSailingBoxCosts(sailingId);
  const message = useMessages();
  // The costs as they were when the dialog opened: a read behind it does not move them. After a save refused over a
  // colleague's change they are taken in: what was typed stays, the rest follows, and the next save goes over them.
  const edited = useMeanwhileForm(open, boxCostForm(container.lines));
  const { form, shown } = edited;
  const lines = MONEY_KINDS.map((kind) => form[kind]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setReason("");
    setError(null);
    read.reset();
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const set = (kind: BoxCostKind, more: Partial<MoneyLine>) => {
    setLeaving(false);
    setError(null);
    edited.set({ [kind]: { ...form[kind], ...more } });
  };
  // Closing with figures typed and not saved asks once: the second try closes.
  const [leaving, setLeaving] = useState(false);
  const dirty = costsChanged(edited);
  const [reason, setReason] = useState("");
  const needsReason = hasLeft && figuresChanged(edited);
  const close = () => {
    if (save.isPending) return;
    if (dirty && !leaving) return setLeaving(true);
    setLeaving(false);
    onClose();
  };
  const name = several ? `container ${container.containerNo}` : "the container";

  // An amount that reads two ways says how it was read before it is saved (useAmountsRead).
  const read = useAmountsRead();
  const amountOf = (l: MoneyLine): AmountField => ({ field: l.kind, what: BOX_COST_LABEL[l.kind], value: l.amount, currency: l.currency });

  const handleSave = async () => {
    setLeaving(false);
    // A figure out of range is said, never saved as 0 or as the limit.
    const problem = costsProblem(form) ?? (needsReason && !reason.trim() ? "This sailing has left: say why its box costs change." : null);
    if (problem) return setError(problem);
    setError(null);
    if (read.hold(lines.map(amountOf))) return;
    try {
      await save.mutateAsync({ containerNo: container.containerNo, ...costsRequest(edited), ...(needsReason ? { reason: reason.trim() } : {}) });
      message.success(`Costs of ${name} saved`);
      onClose();
    } catch (err) {
      refused(err);
    }
  };
  const refused = (err: unknown) => {
    setError(apiErrorMessage(err));
    edited.refused(apiErrorMessage(err));
  };
  // Nothing typed, and defaults nobody has confirmed: they can be confirmed as they are.
  const confirmable = !dirty && unconfirmed.length > 0;
  const handleConfirm = async () => {
    setError(null);
    const { expected } = costsRequest(edited);
    try {
      await save.mutateAsync({ containerNo: container.containerNo, lines: expected, expected, confirm: true });
      message.success(`Costs of ${name} confirmed`);
      onClose();
    } catch (err) {
      refused(err);
    }
  };

  return (
    <AppModal
      open={open}
      onClose={close}
      title={several ? `Box costs - container ${container.containerNo} (${containerType})` : `Box costs - ${containerType}`}
      subtitle="Estimates. They are shared over the sailing's loaded shipments by W/M."
      footer={
        <div className="flex justify-end gap-2">
          {leaving && (
            <span className="mr-auto self-center text-[13px] text-amber-700" role="alert">
              The figures are not saved. Close again to discard them.
            </span>
          )}
          {read.held && !leaving && <AmountsHeld />}
          {/* The second click of a double-click on "Cancel" lands on "Discard": not a wish to discard (CO31-2091). */}
          <Button onClick={(e) => !isSecondClick(e) && close()} disabled={save.isPending}>
            {leaving ? "Discard" : "Cancel"}
          </Button>
          {confirmable ? (
            <Button type="primary" loading={save.isPending} onClick={handleConfirm}>
              Confirm as they are
            </Button>
          ) : (
            <Button type="primary" loading={save.isPending} disabled={!dirty} onClick={handleSave}>
              Save
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-4" onFocusCapture={read.sayAll}>
        {/* What the three boxes of each row are: said once, above them. */}
        <div className={`${LABEL_TEXT} grid grid-cols-[minmax(0,1fr)_96px] gap-x-2 max-sm:hidden sm:grid-cols-[150px_96px_minmax(0,1fr)]`} aria-hidden>
          <span>Amount</span>
          <span>Currency</span>
          <span>Note</span>
        </div>
        {lines.map((line) => (
          <fieldset key={line.kind} className="m-0 grid grid-cols-[minmax(0,1fr)_96px] gap-x-2 gap-y-1.5 border-0 p-0 sm:grid-cols-[150px_96px_minmax(0,1fr)]">
            <legend className={`${LABEL_TEXT} mb-1.5 p-0`}>{BOX_COST_LABEL[line.kind]}</legend>
            {/* The app's own number field: it reads an amount typed the Czech way ("2100,50") as 2,100.50, not 210,050. One out of range stays and Save says so. */}
            <DecimalInput
              aria-label={`${BOX_COST_LABEL[line.kind]}: amount`}
              min={0}
              max={COST_MAX}
              keepOutOfRange
              precision={2}
              controls={false}
              placeholder="e.g. 2,100.00"
              value={line.amount}
              onChange={(amount) => set(line.kind, { amount })}
              onInput={read.typing(line.kind)}
              onPressEnter={() => dirty && !save.isPending && void handleSave()}
              className="!w-full"
            />
            <Select
              aria-label={`${BOX_COST_LABEL[line.kind]}: currency`}
              value={line.currency}
              onChange={(currency) => set(line.kind, { currency })}
              options={[...new Set([...BOX_COST_CURRENCIES, line.currency])].map((c) => ({ value: c, label: c }))}
            />
            <Input
              aria-label={`${BOX_COST_LABEL[line.kind]}: note`}
              className="max-sm:col-span-full"
              maxLength={200}
              placeholder="e.g. supplier, quote no."
              value={line.note}
              onChange={(e) => set(line.kind, { note: e.target.value })}
              onPressEnter={() => dirty && !save.isPending && void handleSave()}
            />
            <AmountRead said={read.notice(amountOf(line))} />
          </fieldset>
        ))}
        {unconfirmed.length > 0 && (
          <p className="m-0 text-[13px] text-slate-700" role="status">
            {unconfirmed.map((k) => BOX_COST_LABEL[k]).join(", ")} {unconfirmed.length === 1 ? "is the service's default" : "are the service's defaults"}: nobody has confirmed{" "}
            {unconfirmed.length === 1 ? "it" : "them"} for this sailing. Change what is wrong, or confirm {unconfirmed.length === 1 ? "it" : "them"} as {unconfirmed.length === 1 ? "it is" : "they are"}.
          </p>
        )}
        {needsReason && (
          <label className="flex flex-col gap-1">
            <span className={LABEL_TEXT}>Why the costs change after the sailing left</span>
            <Input.TextArea
              aria-label="Why the costs change after the sailing left"
              rows={2}
              maxLength={300}
              value={reason}
              onChange={(e) => {
                setLeaving(false);
                setError(null);
                setReason(e.target.value);
              }}
            />
          </label>
        )}
        <p className={`${HINT} m-0`}>
          Leave empty what you do not know yet. Type 0 if there is no cost. Every change is recorded with your name. The trunk haul to the hub belongs under Origin Costs, not on
          the shipments.
        </p>
        <ChangedMeanwhile now={edited.changed.map((kind) => costNowWords(shown[kind]))} typed={dirty} />
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
