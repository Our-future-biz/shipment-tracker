"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, Input, Select } from "antd";
import { modeLabel } from "@/lib/jobMode";
import { AppModal } from "@/components/AppModal";
import { GeoSelect } from "@/components/GeoSelect";
import { UserPicker } from "@/components/UserPicker";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import { useCopyMasterJobCosts, useCreateMasterJob, type MasterJobItem } from "@/hooks/useMasterJobs";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { isAirFreight } from "@/lib/chargeBasis";
import { DROPDOWN_OPTIONS } from "@/lib/columnConfig";
import { LOAD_TYPES, loadTypeLabel } from "@/lib/enums";
import { answerLost } from "@/lib/masterJobLink";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { masterJobFieldLabel } from "../_lib/fieldLabels";
import { copiedKeys, newMasterJobForm, newMasterJobRequest, type NewMasterJobForm } from "../_lib/newMasterJob";

const optionsOf = (values: readonly string[]) => values.map((value) => ({ value, label: value }));

interface NewMasterJobDialogProps {
  open: boolean;
  /** The master job it is a copy of; null for a new one from nothing. */
  from: MasterJobItem | null;
  onClose: () => void;
  onCreated: (made: MasterJobItem) => void;
}

/** New Master Job, and Copy: a small window where nothing has to be filled in. */
export function NewMasterJobDialog({ open, from, onClose, onCreated }: NewMasterJobDialogProps) {
  const message = useMessages();
  const { user } = useAuth();
  const create = useCreateMasterJob();
  const copyCosts = useCopyMasterJobCosts();
  // A superadmin is no user of the company, so nobody is offered in their place.
  const me = user && user.role !== "superadmin" ? user.email : "";
  const [form, setForm] = useState<NewMasterJobForm>(() => newMasterJobForm(from, me));
  const [touched, setTouched] = useState(false);
  const [withCosts, setWithCosts] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Each opening starts afresh; the master job read again under an open window changes nothing in it.
  const start = useRef({ from, me });
  start.current = { from, me };
  useEffect(() => {
    if (!open) return;
    setForm(newMasterJobForm(start.current.from, start.current.me));
    setTouched(false);
    setWithCosts(false);
    setError(null);
  }, [open]);

  const saving = create.isPending || copyCosts.isPending;
  const ask = useAskToDiscard({ saving, unsaved: touched, onClose });
  const set = (values: Partial<NewMasterJobForm>) => {
    setForm((now) => ({ ...now, ...values }));
    setTouched(true);
    setError(null);
    ask.stay();
  };

  // One at a time: a second click before the window shows that it saves makes no second master job.
  const sending = useRef(false);
  const save = async () => {
    if (sending.current) return;
    sending.current = true;
    ask.stay();
    try {
      const { masterJob } = await create.mutateAsync(newMasterJobRequest(form, from));
      let costs = "";
      if (from && withCosts) {
        try {
          const { lines } = await copyCosts.mutateAsync({ to: masterJob.id, from: from.id });
          costs = lines.length > 0 ? ", with the estimated costs" : `. ${from.mczNumber} has no estimated costs, so none were copied`;
        } catch (err) {
          message.warning(
            answerLost(err)
              ? `${masterJob.mczNumber} was created, but it is not known whether the estimated costs were copied: ${apiErrorMessage(err)}. Check its Costs Breakdown.`
              : `${masterJob.mczNumber} was created, but the estimated costs could not be copied: ${apiErrorMessage(err)}`,
          );
        }
      }
      message.success(`${masterJob.mczNumber} created${from ? ` as a copy of ${from.mczNumber}${costs}` : ""}`);
      onCreated(masterJob);
    } catch (err) {
      setError(
        answerLost(err)
          ? `It is not known whether the master job was created: ${apiErrorMessage(err)}. Look for it in the list before you create another.`
          : `The master job could not be created: ${apiErrorMessage(err)}`,
      );
    } finally {
      sending.current = false;
    }
  };

  const air = isAirFreight(form.freightMode);
  const label = (key: string, sea: string) => modeLabel(key, sea, form);
  const alsoCopied = from ? copiedKeys(from, form.freightMode).map((key) => masterJobFieldLabel(key, form)).join(", ") : "";
  const field = (name: string, input: React.ReactNode, hint?: string) => (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className={LABEL_TEXT}>{name}</span>
      {input}
      {hint && <span className={HINT}>{hint}</span>}
    </label>
  );
  const place = (key: "pol" | "pod", sea: string) =>
    field(
      label(key, sea),
      <GeoSelect aria-label={label(key, sea)} kind="place" airports={air} seaports={/^sea/i.test(form.freightMode)} allowClear value={form[key]} onChange={(v) => set({ [key]: v })} />,
    );

  return (
    <AppModal
      open={open}
      onClose={ask.close}
      closable={!saving}
      maskClosable={false}
      title={from ? `Copy ${from.mczNumber}` : "New Master Job"}
      subtitle={
        from
          ? `Takes what is filled in below${alsoCopied ? `, and ${alsoCopied}` : ""}. Dates, B/L, booking, vessel and shipments are not copied.`
          : "Nothing has to be filled in now."
      }
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {ask.leaving && (
            <span className="text-[13px] text-amber-700" role="alert">
              The master job is not created. Close again to discard it.
            </span>
          )}
          <Button onClick={ask.close} disabled={saving}>
            {ask.leaving ? "Discard" : "Cancel"}
          </Button>
          <Button type="primary" loading={saving} onClick={save}>
            {from ? "Create copy" : "Create"}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4 pt-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
          {field(
            "Freight Mode",
            <Select allowClear value={form.freightMode || undefined} options={optionsOf(DROPDOWN_OPTIONS["Freight Mode"]!)} onChange={(v?: string) => set({ freightMode: v ?? "" })} />,
          )}
          {field(
            "Trade Direction",
            <Select allowClear value={form.tradeDirection || undefined} options={optionsOf(DROPDOWN_OPTIONS["Trade Direction"]!)} onChange={(v?: string) => set({ tradeDirection: v ?? "" })} />,
          )}
          {field(
            "Load Type",
            <Select
              allowClear
              value={form.loadType || undefined}
              options={LOAD_TYPES.map((value) => ({ value, label: loadTypeLabel(value, form.freightMode) }))}
              onChange={(v?: string) => set({ loadType: v ?? "" })}
            />,
            form.loadType ? "Can't be changed once it is created: it is part of the number." : undefined,
          )}
          {field(label("shippingLine", "Shipping line / Coloader"), <Input value={form.shippingLine} maxLength={500} onChange={(e) => set({ shippingLine: e.target.value })} />)}
          {place("pol", "Port of Loading")}
          {place("pod", "Port of Discharge")}
          {field("Handled By", <UserPicker aria-label="Handled By" value={form.personInCharge} onChange={(personInCharge) => set({ personInCharge })} />)}
        </div>
        {from && (
          <div>
            <Checkbox
              checked={withCosts}
              onChange={(e) => {
                setWithCosts(e.target.checked);
                setTouched(true);
              }}
            >
              Copy the estimated costs too
            </Checkbox>
            <p className={`${HINT} m-0 mt-1`}>They are the old buying rates: check each one before you sell on it. Real costs and invoices are never copied.</p>
          </div>
        )}
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
