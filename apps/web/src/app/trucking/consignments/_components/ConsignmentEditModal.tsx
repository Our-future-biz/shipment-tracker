"use client";

import { useMemo, useState } from "react";
import { Alert, Button, Checkbox, Input, Modal, Select } from "antd";
import { apiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/date";
import type { ConsignmentDetail, ConsignmentUpdate } from "@/hooks/useTruckingConsignments";
import { consignmentFormProblems, customerPriceMissing, fixedDayMissing, formFromDetail, toUpdateRequest, type ConsignmentForm } from "../../_lib/consignmentForm";
import { isVersionConflict } from "../../_lib/saveConflict";
import { PROMISE_CAUSE_HINT, PROMISE_CAUSE_OPTIONS, type PromiseCause } from "../../_lib/promise";
import { ConsignmentFormFields } from "../../_components/ConsignmentFormFields";
import { sentence } from "../../_lib/format";

interface ConsignmentEditModalProps {
  c: ConsignmentDetail;
  /** After the pick-up only references and notes are saved. */
  limited: boolean;
  onClose: () => void;
  onSave: (req: ConsignmentUpdate) => Promise<unknown>;
}

// Edit a consignment: the same fields as Create, the job and customer fixed. A tariff or quote price
// stays unless "Price again" is ticked; a changed agreed price is saved as given. A save over someone
// else's change is refused (reload first).
export const ConsignmentEditModal = ({ c, limited, onClose, onSave }: ConsignmentEditModalProps) => {
  const [form, setForm] = useState<ConsignmentForm>(() => formFromDetail(c));
  const [reprice, setReprice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [promiseReason, setPromiseReason] = useState("");
  // Who asked for the move (Test Council S9-Q1): the customer's, or a mistake put right the same day, makes a new first promise.
  const [promiseCause, setPromiseCause] = useState<PromiseCause | undefined>(undefined);
  // An older Express fixed date one without its agreed day saves without it; Needs attention asks for it (mock council R24).
  const dayMissing = fixedDayMissing(c);
  // The job and quote are fixed; their checks do not apply here.
  // After the pick-up a Road consignment with no customer price is still priced (its job came back from another department).
  const priceOpen = !limited || customerPriceMissing(c);
  // So is a goods value nobody gave: the haulier's cover was never checked (Owl Council 4, K1).
  const valueOpen = limited && !c.load.goodsValue && !c.load.goodsValueNotGiven;
  // An internal one's hidden sell price is neither checked nor sent: the Internal tariff prices it (D20).
  const problems = useMemo(
    () => consignmentFormProblems({ ...form, source: "new" }, { limited, fixedDateMissingAllowed: dayMissing, internal: c.internal }),
    [form, limited, dayMissing, c.internal],
  );

  // The first promise is kept: a change that may move the promised day asks why, and the customer is to be told (Owl Council 3, D11).
  const before = useMemo(() => formFromDetail(c), [c]);
  const promiseMayMove =
    !limited &&
    !!c.firstPromise &&
    (reprice ||
      form.pickupDate !== before.pickupDate ||
      form.pickupTime !== before.pickupTime ||
      form.serviceLevel !== before.serviceLevel ||
      form.fixedDeliveryDate !== before.fixedDeliveryDate);
  const askReason = promiseMayMove || !!refusal?.includes("promised delivery day moves");

  const handleSave = async () => {
    setBusy(true);
    setRefusal(null);
    try {
      await onSave({
        ...toUpdateRequest(form, c.version, reprice, c.internal),
        ...(askReason && promiseReason.trim() ? { promiseReason: promiseReason.trim(), ...(promiseCause ? { promiseCause } : {}) } : {}),
      });
      onClose();
    } catch (e) {
      setRefusal(isVersionConflict(e) ? `${c.ref} was changed by someone else. Close this, reload and make the change again.` : `Not saved — ${sentence(apiErrorMessage(e))}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={`Edit ${c.ref}`} width={1080} onCancel={busy ? undefined : onClose} maskClosable={false} footer={null} destroyOnHidden>
      <div className="flex flex-col gap-4">
        <div className="text-[13px] text-slate-600">
          Customer <b>{c.customerName}</b> · job {c.jobNumber}
          {c.quoteNumber ? ` · quote ${c.quoteNumber}` : ""}
        </div>
        {limited && !priceOpen && <Alert type="info" showIcon message="Picked up — only the references and notes for the driver can change now." />}
        {limited && priceOpen && (
          <Alert type="warning" showIcon message="Picked up and no customer price yet — only the price, the references and the notes for the driver can change now. Price it from the tariff or the quote, or give the agreed price." />
        )}
        {valueOpen && <Alert type="warning" showIcon message="No goods value yet, so the haulier's cover was never checked — besides the above, it can still be given, or ticked that the customer gave none." />}
        {!limited && dayMissing && !form.fixedDeliveryDate && form.serviceLevel === c.serviceLevel && (
          <Alert type="warning" showIcon message="No fixed delivery date agreed with the customer yet. Give it when it is known; this edit saves without it." />
        )}
        <ConsignmentFormFields form={form} onChange={setForm} limited={limited} priceOpen={priceOpen} valueOpen={valueOpen} internalDepartment={c.internal ? c.department || "another department" : null} />
        {/* An agreed price is saved as typed; only a tariff or quote price is priced again (mock test run F2). */}
        {priceOpen && !c.internal && form.priceSource === "MANUAL" && (
          <div className="text-[12px] text-slate-600">A changed agreed price is saved as the new price; the job&apos;s selling costs follow.</div>
        )}
        {priceOpen && c.internal && (
          <Checkbox checked={reprice} onChange={(e) => setReprice(e.target.checked)}>
            Price again from the Internal tariff (the stored price is kept otherwise; with no Internal tariff price it is left without one)
          </Checkbox>
        )}
        {priceOpen && !c.internal && form.priceSource !== "MANUAL" && (
          <Checkbox checked={reprice} onChange={(e) => setReprice(e.target.checked)}>
            Price again from the {form.priceSource === "QUOTE" ? "quote" : "tariff"} (the stored price is kept otherwise; the job&apos;s selling costs follow)
          </Checkbox>
        )}
        {askReason && (
          <div className="flex flex-col gap-1">
            <label htmlFor="promise-reason" className="text-[13px] font-semibold text-slate-700">
              Why the promised day moves (if it does)
            </label>
            <Input
              id="promise-reason"
              maxLength={500}
              placeholder="e.g. Goods not ready, the customer asked"
              value={promiseReason}
              onChange={(e) => setPromiseReason(e.target.value)}
            />
            <label htmlFor="promise-cause" className="mt-1 text-[13px] font-semibold text-slate-700">
              Who asked for the move
            </label>
            <Select
              id="promise-cause"
              allowClear
              placeholder="Choose — left empty it counts as ours"
              value={promiseCause}
              options={PROMISE_CAUSE_OPTIONS}
              onChange={(v) => setPromiseCause(v)}
            />
            {promiseCause && <span className="text-[12px] text-slate-600">{PROMISE_CAUSE_HINT[promiseCause]}</span>}
            <span className="text-[12px] text-slate-500">
              The first promise ({c.firstPromise ? `${formatDate(c.firstPromise.date)}${c.firstPromise.time ? ` by ${c.firstPromise.time}` : ""}` : "—"}) is kept and on-time is measured against it; a move is shown with this reason and the customer is to be told.
            </span>
          </div>
        )}
        {problems.length > 0 && (
          <div className="text-[12px] text-amber-700">
            <span className="font-semibold">Still needed: </span>
            {problems.join(" · ")}
          </div>
        )}
        {refusal && <Alert type="error" showIcon message={refusal} />}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="primary" onClick={handleSave} loading={busy} disabled={problems.length > 0}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
};
