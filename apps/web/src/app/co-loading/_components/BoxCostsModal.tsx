"use client";

import { useEffect, useState } from "react";
import { Button, Input, Select } from "antd";
import { AppModal } from "@/components/AppModal";
import { DecimalInput } from "@/components/DecimalInput";
import { useSailingBoxCosts } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { round2 } from "@/lib/money";
import { isSecondClick } from "@/lib/swallowSecondClick";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { BOX_COST_CURRENCIES, BOX_COST_LABEL, type BoxCostKind } from "../_lib/earnings";
import { AmountRead, AmountsHeld } from "./AmountRead";
import { useAmountsRead, type AmountField } from "./useAmountsRead";

interface Line {
  kind: BoxCostKind;
  amount: number | null;
  currency: string;
  note: string;
}
const lineOf = (l: interfaces.BoxCostLine): Line => ({ kind: l.kind, amount: l.amount, currency: l.currency, note: l.note });
/** Whether an amount or its currency differs: a note alone needs no reason. */
const figuresDiffer = (a: Line[], b: Line[]) => a.some((l, i) => l.amount !== b[i]!.amount || (l.amount !== null && l.currency !== b[i]!.currency));
/** Nothing to save: also where only the currency of a cost with no amount differs, which the server keeps nothing of (CO31-2193). */
const same = (a: Line[], b: Line[]) => !figuresDiffer(a, b) && a.every((l, i) => l.note.trim() === b[i]!.note);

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
  const stored = container.lines.map(lineOf);
  const [lines, setLines] = useState<Line[]>(stored);
  // The costs as they were when the dialog opened: a refresh behind it must not move them.
  const [opened, setOpened] = useState<Line[]>(stored);
  useEffect(() => {
    if (!open) return;
    setLines(container.lines.map(lineOf));
    setOpened(container.lines.map(lineOf));
    setReason("");
    read.reset();
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, container.containerNo]);
  const set = (kind: BoxCostKind, more: Partial<Line>) => {
    setLeaving(false);
    setLines((all) => all.map((l) => (l.kind === kind ? { ...l, ...more } : l)));
  };
  // Closing with figures typed and not saved asks once: the second try closes.
  const [leaving, setLeaving] = useState(false);
  const dirty = !same(lines, opened);
  const [reason, setReason] = useState("");
  const needsReason = hasLeft && figuresDiffer(lines, opened);
  // A fresh read arriving while the dialog is open and nothing is typed (the one after a refused save, LP-280) is taken.
  const storedKey = JSON.stringify(stored);
  useEffect(() => {
    if (!open || dirty) return;
    setLines(JSON.parse(storedKey) as Line[]);
    setOpened(JSON.parse(storedKey) as Line[]);
    // Only a new read sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedKey]);
  const close = () => {
    if (save.isPending) return;
    if (dirty && !leaving) return setLeaving(true);
    setLeaving(false);
    onClose();
  };
  const name = several ? `container ${container.containerNo}` : "the container";

  // An amount that reads two ways says how it was read before it is saved (useAmountsRead).
  const read = useAmountsRead();
  const amountOf = (l: Line): AmountField => ({ field: l.kind, what: BOX_COST_LABEL[l.kind], value: l.amount, currency: l.currency });

  const handleSave = async () => {
    setLeaving(false);
    if (needsReason && !reason.trim()) return void message.error("This sailing has left: say why its box costs change.");
    if (read.hold(lines.map(amountOf))) return;
    try {
      // With what the dialog showed when it opened: a save over costs somebody changed meanwhile is refused.
      // Rounded as the field itself does once it is left: Enter sends the amount while it is still being typed (CO31-2075).
      const sent = lines.map((l) => ({ ...l, amount: l.amount === null ? null : round2(l.amount), note: l.note.trim() }));
      await save.mutateAsync({ containerNo: container.containerNo, lines: sent, expected: opened, ...(needsReason ? { reason: reason.trim() } : {}) });
      message.success(`Costs of ${name} saved`);
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };
  // Nothing typed, and defaults nobody has confirmed: they can be confirmed as they are.
  const confirmable = !dirty && unconfirmed.length > 0;
  const handleConfirm = async () => {
    try {
      await save.mutateAsync({ containerNo: container.containerNo, lines: opened, expected: opened, confirm: true });
      message.success(`Costs of ${name} confirmed`);
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err));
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
            {/* The app's own number field: it reads an amount typed the Czech way ("2100,50") as 2,100.50, not 210,050. */}
            <DecimalInput
              aria-label={`${BOX_COST_LABEL[line.kind]}: amount`}
              min={0}
              max={99999999.99}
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
                setReason(e.target.value);
              }}
            />
          </label>
        )}
        <p className={`${HINT} m-0`}>
          Leave empty what you do not know yet. Type 0 if there is no cost. Every change is recorded with your name. The trunk haul to the hub belongs under Origin Costs, not on
          the shipments.
        </p>
      </div>
    </AppModal>
  );
}
