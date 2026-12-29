"use client";

import { useEffect, useState } from "react";
import { Button, Input, Select } from "antd";
import { AppModal } from "@/components/AppModal";
import { DecimalInput } from "@/components/DecimalInput";
import { useServiceMoney } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { BOX_COST_CURRENCIES, BOX_COST_LABEL, type BoxCostKind } from "../_lib/earnings";
import { businessDateTime } from "@/lib/date";
import { isEdited, rebase, refusedMeanwhile, startFrom, type Edited } from "../_lib/meanwhile";
import { MONEY_KINDS, COST_MAX, FLOOR_MAX, moneyForm, moneyNowWords, moneyProblem, moneyRequest, type MoneyForm, type MoneyLine } from "../_lib/serviceMoney";
import { AmountRead, AmountsHeld } from "./AmountRead";
import { ChangedMeanwhile } from "./ChangedMeanwhile";
import { useAmountsRead, type AmountField } from "./useAmountsRead";

// A service's money settings, for managers (Council Outlay 14, B4): the box costs a new sailing of
// the service starts with - Origin Costs, Ocean Freight and Destination Costs for each of its
// containers, which a manager then corrects on the sailing - and the least a shipment should earn
// per W/M before the box. Rows below that minimum are marked on Earnings; nothing is refused.
// Sailings that exist keep their own box costs.
export function ServiceMoneyModal({ open, onClose, service }: { open: boolean; onClose: () => void; service: { id: string; name: string } }) {
  const { money, refetch, save } = useServiceMoney(service.id, open);
  const message = useMessages();
  const [edited, setEdited] = useState<Edited<MoneyForm>>(startFrom(moneyForm(null)));
  const { form, shown } = edited;
  const lines = MONEY_KINDS.map((kind) => form[kind]);
  const [error, setError] = useState<string | null>(null);
  // The settings a colleague changed meanwhile, once a save was refused over them.
  const [changed, setChanged] = useState<(keyof MoneyForm)[]>([]);
  // Closing with settings typed and not saved asks once: the second try closes, as the box costs do.
  const [leaving, setLeaving] = useState(false);
  const dirty = isEdited(edited);
  // An amount that reads two ways says how it was read before it is saved (useAmountsRead).
  const read = useAmountsRead();
  // Each opening reads the settings anew and fills the form from that answer, once: the fields wait for it, so an old
  // figure is never shown as the stored one, and a later read in the background never undoes what is being typed.
  const [reading, setReading] = useState<"reading" | "failed" | null>("reading");
  useEffect(() => {
    if (!open) return;
    let live = true;
    setEdited(startFrom(moneyForm(null)));
    setError(null);
    setChanged([]);
    setLeaving(false);
    read.reset();
    setReading("reading");
    void refetch({ cancelRefetch: false }).then(({ data, isError }) => {
      if (!live) return;
      if (isError || !data) return setReading("failed");
      setEdited(startFrom(moneyForm(data)));
      setReading(null);
    });
    return () => {
      live = false;
    };
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, service.id]);
  const set = (more: Partial<MoneyForm>) => {
    setEdited((now) => ({ ...now, form: { ...now.form, ...more } }));
    setError(null);
    setLeaving(false);
  };
  const setLine = (kind: BoxCostKind, more: Partial<MoneyLine>) => set({ [kind]: { ...form[kind], ...more } });
  const close = () => {
    if (save.isPending) return;
    if (dirty && !leaving) return setLeaving(true);
    onClose();
  };
  const amountOf = (l: MoneyLine): AmountField => ({ field: l.kind, what: BOX_COST_LABEL[l.kind], value: l.amount, currency: l.currency });
  const floorRead: AmountField = { field: "floor", what: "Minimum earning per W/M", value: form.floor, currency: "EUR" };

  const handleSave = async () => {
    setLeaving(false);
    const problem = moneyProblem(form);
    if (problem) return setError(problem);
    if (read.hold([...lines.map(amountOf), floorRead])) return;
    try {
      // With what the dialog showed: a save over settings a colleague changed meanwhile is refused.
      await save.mutateAsync({ ...moneyRequest(form), expected: moneyRequest(shown) });
      message.success(`Money settings of "${service.name}" saved`);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
      if (!refusedMeanwhile(apiErrorMessage(err))) return;
      const { data } = await refetch();
      if (!data) return;
      const now = moneyForm(data);
      setChanged(rebase(edited, now).changed);
      setEdited((e) => rebase(e, now).edited);
    }
  };

  return (
    <AppModal
      open={open}
      onClose={close}
      size="large"
      title="Money settings"
      subtitle={`What a new sailing of "${service.name}" starts with, and the least its shipments should earn.`}
      footer={
        <div className="flex justify-end gap-2">
          {leaving && (
            <span className="mr-auto self-center text-[13px] text-amber-700" role="alert">
              The settings are not saved. Close again to discard them.
            </span>
          )}
          {read.held && !leaving && <AmountsHeld />}
          <Button onClick={close} disabled={save.isPending}>
            {leaving ? "Discard" : "Cancel"}
          </Button>
          <Button type="primary" loading={save.isPending} disabled={reading !== null} onClick={handleSave}>
            Save
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4" onFocusCapture={read.sayAll}>
        {reading === "reading" && <p className={`${HINT} m-0`}>Reading the money settings…</p>}
        {reading === "failed" && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            The money settings could not be read. Close this and open it again to try once more.
          </p>
        )}
        <div className="flex flex-col gap-2">
          <span className={LABEL_TEXT}>Default box costs, per container</span>
          {lines.map((line) => (
            <div key={line.kind} className="grid grid-cols-[minmax(0,1fr)_90px] items-center gap-2 sm:grid-cols-[150px_140px_90px_1fr]">
              <span className="text-[13px] text-slate-700 max-sm:col-span-full">{BOX_COST_LABEL[line.kind]}</span>
              {/* The app's own number field: an amount typed the Czech way ("2100,50") is 2,100.50, not 210,050. One out of range stays and Save says so. */}
              <DecimalInput aria-label={`${BOX_COST_LABEL[line.kind]}: amount`} min={0} max={COST_MAX} keepOutOfRange precision={2} controls={false} placeholder="Not set" disabled={reading !== null} value={line.amount} onChange={(amount) => setLine(line.kind, { amount })} onInput={read.typing(line.kind)} className="!w-full" />
              <Select aria-label={`${BOX_COST_LABEL[line.kind]}: currency`} disabled={reading !== null} value={line.currency} onChange={(currency) => setLine(line.kind, { currency })} options={[...new Set([...BOX_COST_CURRENCIES, line.currency])].map((c) => ({ value: c, label: c }))} />
              <Input aria-label={`${BOX_COST_LABEL[line.kind]}: note`} className="max-sm:col-span-full" maxLength={200} placeholder="Note (optional)" disabled={reading !== null} value={line.note} onChange={(e) => setLine(line.kind, { note: e.target.value })} />
              <AmountRead said={read.notice(amountOf(line))} />
            </div>
          ))}
          <span className={HINT}>
            A new sailing gets these on each of its containers, and so does a container added in Edit sailing, as estimates to correct on its Earnings tab. Leave the amounts empty for none. Costs that sailings already have stay as they are.
          </span>
        </div>
        <label className="flex flex-col gap-1.5 border-t border-slate-100 pt-4">
          <span className={LABEL_TEXT}>Minimum earning per W/M (EUR)</span>
          <DecimalInput aria-label="Minimum earning per W/M in EUR" min={0} max={FLOOR_MAX} keepOutOfRange precision={2} controls={false} placeholder="None" disabled={reading !== null} value={form.floor} onChange={(floor) => set({ floor })} onInput={read.typing("floor")} className="!w-[200px]" />
          <AmountRead said={read.notice(floorRead)} />
          <span className={HINT}>
            What a shipment should earn per W/M before the box is paid for: its selling less its inland delivery and other costs. A shipment below it is marked on the sailing&apos;s Earnings
            tab. It is a mark only: nothing is refused.
          </span>
        </label>
        {/* Who saved these settings last (Owl Council 2, F11): a minimum lowered and put back is somebody's. */}
        {!reading && money?.updatedAt && (
          <p className={`${HINT} m-0`}>
            Last saved{money.updatedByName ? ` by ${money.updatedByName}` : ""} on {businessDateTime(money.updatedAt)}.
          </p>
        )}
        <ChangedMeanwhile now={changed.map((key) => moneyNowWords(shown, key))} />
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
