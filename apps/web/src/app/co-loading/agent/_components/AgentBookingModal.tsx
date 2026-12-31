"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, Input, InputNumber, Segmented, Select } from "antd";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { AppModal } from "@/components/AppModal";
import { DecimalInput } from "@/components/DecimalInput";
import { useAgentBooking, useAgentShipments, type AgentBooking, type AgentBox, type AgentSailing } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDate } from "@/lib/date";
import { CURRENCIES } from "@/lib/enums";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { BOOKING_KIND_LABEL, bookingForm, bookingOverWords, bookingProblem, bookingRequest, CHARGE_LABEL, CHARGES_MAX, emptyCharge, withShipment, type BookingForm, type BookingKind, type ChargeForm } from "../../_lib/agentBooking";
import { cutoffState, sailingTitle } from "../../_lib/sailings";
import { AmountRead, AmountsHeld } from "../../_components/AmountRead";
import { useAmountsRead, type AmountField } from "../../_components/useAmountsRead";

interface AgentBookingModalProps {
  open: boolean;
  onClose: () => void;
  sailing: AgentSailing;
  box: AgentBox;
  /** The booking to change; null for a new one. */
  booking: AgentBooking | null;
}

const KINDS: { value: BookingKind; label: string }[] = [
  { value: "nominated", label: "Nominated" },
  { value: "routed", label: "Routed" },
];
const KIND_HINT: Record<BookingKind, string> = {
  nominated: "Cargo of our customer. You can pick one of our shipments that names your company, or type cargo we do not have yet.",
  routed: "Your own cargo, paid by you. Give the revenue for us, the charges we collect from the consignee for you, or both.",
};
// The amounts, weights and volumes go no higher than the server keeps.
const AMOUNT_MAX = 99_999_999.99;

// The agent books cargo in a sailing's box, or changes a booking that still waits. It takes its room at once; our
// people accept it afterwards. After the cut-off, and over the box's limit, it warns and still sends.
export function AgentBookingModal({ open, onClose, sailing, box, booking }: AgentBookingModalProps) {
  const { book, change } = useAgentBooking();
  const message = useMessages();
  const read = useAmountsRead();
  const [form, setForm] = useState<BookingForm>(bookingForm(null));
  // The booking as it was when the form was opened: a save over one changed meanwhile is refused by it.
  const [shown, setShown] = useState<AgentBooking | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const nextKey = useRef(CHARGES_MAX);
  // One id for each opening, the same on every send of it: a send whose answer was lost is not booked twice. None over plain http.
  const requestId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!open) return;
    setForm(bookingForm(booking));
    setShown(booking);
    setProblem(null);
    setLeaving(false);
    setDirty(false);
    requestId.current = "randomUUID" in crypto ? crypto.randomUUID() : undefined;
    read.reset();
    // Only opening sets this off: a refresh behind the form never undoes what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const saving = book.isPending || change.isPending;
  const candidates = useAgentShipments(sailing.id, open && !booking);
  const named = shown ? shown.jobNumber !== "" : form.shipmentId !== null;

  const edit = (more: Partial<BookingForm>) => {
    setForm((now) => ({ ...now, ...more }));
    setDirty(true);
    setProblem(null);
    setLeaving(false);
  };
  const setCharge = (key: number, more: Partial<ChargeForm>) => edit({ charges: form.charges.map((c) => (c.key === key ? { ...c, ...more } : c)) });
  const pick = (id: string | undefined) => {
    const next = withShipment(form, candidates.shipments.find((s) => s.id === id) ?? null);
    read.reset();
    edit(next);
  };
  const pickKind = (kind: BookingKind) => edit(kind === "routed" && form.shipmentId ? { ...withShipment(form, null), kind } : { kind });

  const amounts: Record<string, AmountField> = {
    colli: { field: "colli", what: "Colli", value: form.colli, currency: "", places: 0 },
    weight: { field: "weight", what: "Weight", value: form.weightKg, currency: "kg", places: 1 },
    volume: { field: "volume", what: "Volume", value: form.volumeCbm, currency: "cbm", places: 3 },
    ...Object.fromEntries(form.charges.map((c) => [`charge-${c.key}`, { field: `charge-${c.key}`, what: CHARGE_LABEL[c.type], value: c.amount, currency: c.currency }])),
  };
  const amountsUsed = Object.values(amounts).filter((a) => form.kind === "routed" || !a.field.startsWith("charge-"));

  const close = () => {
    if (saving) return;
    if (dirty && !leaving) return setLeaving(true);
    onClose();
  };
  const send = async () => {
    const why = bookingProblem(form, named);
    if (why) return setProblem(why);
    if (read.hold(amountsUsed)) return;
    try {
      if (shown) await change.mutateAsync({ id: shown.id, expected: shown.updatedAt, ...bookingRequest(form) });
      else await book.mutateAsync({ sailingId: sailing.id, kind: form.kind, shipmentId: form.shipmentId, requestId: requestId.current, ...bookingRequest(form) });
      message.success(shown ? "Booking changed" : "Booking sent: it waits to be accepted");
      onClose();
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };

  const late = cutoffState(sailing.cutoffDate, businessToday()) === "passed";
  const over = bookingOverWords(box, form, shown && !shown.notCounted ? shown : null);
  const figure = (name: "weight" | "volume", label: string, value: number | null, onChange: (v: number | null) => void, max: number) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={`agent-booking-${name}`} className={LABEL_TEXT}>
        {label}
      </label>
      <DecimalInput id={`agent-booking-${name}`} className="!w-full" min={0} max={max} precision={amounts[name]!.places} value={value} onChange={onChange} onInput={read.typing(name)} onBlur={read.sayAll} />
      <AmountRead said={read.notice(amounts[name]!)} />
    </div>
  );
  const words = (name: "shipper" | "consignee" | "reference", label: string, fixed = false) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={`agent-booking-${name}`} className={LABEL_TEXT}>
        {label}
      </label>
      <Input id={`agent-booking-${name}`} value={form[name]} disabled={fixed} maxLength={200} onChange={(e) => edit({ [name]: e.target.value })} />
    </div>
  );

  return (
    <AppModal
      open={open}
      onClose={close}
      size="large"
      maskClosable={false}
      closable={!saving}
      title={shown ? "Change booking" : "Add shipment"}
      subtitle={`${sailingTitle(sailing)} · ${sailing.pol} → ${sailing.pod}`}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          {leaving ? (
            <span className="mr-auto self-center text-[13px] text-amber-700" role="alert">
              What you typed is not sent. Close again to leave it.
            </span>
          ) : (
            read.held && <AmountsHeld />
          )}
          <Button onClick={close} disabled={saving}>
            {leaving ? "Close anyway" : "Cancel"}
          </Button>
          <Button type="primary" loading={saving} onClick={() => void send()}>
            {shown ? "Save" : "Send booking"}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {shown ? (
          <p className={`${HINT} m-0`}>
            {BOOKING_KIND_LABEL[form.kind]}
            {shown.jobNumber && ` · our shipment ${shown.jobNumber}`}
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <Segmented className="self-start" aria-label="Kind of shipment" options={KINDS} value={form.kind} onChange={(v) => pickKind(v as BookingKind)} />
            <p className={`${HINT} m-0`}>{KIND_HINT[form.kind]}</p>
          </div>
        )}

        {!shown && form.kind === "nominated" && (
          <div className="flex flex-col gap-1">
            <label htmlFor="agent-booking-shipment" className={LABEL_TEXT}>
              Our shipment (optional)
            </label>
            <Select
              id="agent-booking-shipment"
              allowClear
              showSearch
              optionFilterProp="label"
              loading={candidates.isLoading}
              value={form.shipmentId ?? undefined}
              onChange={pick}
              placeholder={candidates.isLoading ? "Loading…" : candidates.shipments.length === 0 ? "None to pick: type the cargo below" : "Pick a shipment, or type the cargo below"}
              options={candidates.shipments.map((s) => ({ value: s.id, label: [s.jobNumber || "(no number yet)", s.shipper, s.consignee].filter(Boolean).join(" · ") }))}
            />
            {candidates.more && <span className={HINT}>Only the newest shipments are listed: ask us about an older one, or type its cargo below.</span>}
            {candidates.isError && <span className="text-[12px] text-red-600">The shipments could not be read: {apiErrorMessage(candidates.error)}</span>}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {words("shipper", "Shipper", named)}
          {words("consignee", "Consignee", named)}
          {words("reference", "Your reference")}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="agent-booking-colli" className={LABEL_TEXT}>
              Colli
            </label>
            <InputNumber<number> id="agent-booking-colli" className="!w-full" min={1} max={100_000} precision={0} value={form.colli} onChange={(colli) => edit({ colli })} onInput={read.typing("colli")} onBlur={read.sayAll} />
            <AmountRead said={read.notice(amounts.colli!)} />
          </div>
          {figure("weight", "Weight (kg)", form.weightKg, (weightKg) => edit({ weightKg }), 1_000_000)}
          {figure("volume", "Volume (cbm)", form.volumeCbm, (volumeCbm) => edit({ volumeCbm }), 10_000)}
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="agent-booking-cargo" className={LABEL_TEXT}>
            Cargo description
          </label>
          <Input.TextArea id="agent-booking-cargo" rows={2} maxLength={1000} value={form.cargoDescription} onChange={(e) => edit({ cargoDescription: e.target.value })} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Checkbox checked={form.dangerous} onChange={(e) => edit({ dangerous: e.target.checked })}>
            Dangerous goods
          </Checkbox>
          {form.dangerous && (
            <>
              <Input aria-label="UN number" placeholder="UN number, e.g. 1263" className="!w-[180px]" maxLength={8} value={form.adrUn} onChange={(e) => edit({ adrUn: e.target.value })} />
              <Input aria-label="Class" placeholder="Class, e.g. 3" className="!w-[140px]" maxLength={5} value={form.adrClass} onChange={(e) => edit({ adrClass: e.target.value })} />
            </>
          )}
        </div>

        {form.kind === "routed" && (
          <div className="flex flex-col gap-2">
            <div className={LABEL_TEXT}>Revenue and collectables</div>
            <p className={`${HINT} m-0`}>Revenue: what you pay us. Collectable: what we collect from the consignee for you.</p>
            {form.charges.map((c) => (
              <div key={c.key} className="grid grid-cols-[130px_1fr_130px_90px_32px] items-center gap-2 max-sm:grid-cols-2">
                <Select aria-label="Revenue or collectable" value={c.type} onChange={(type) => setCharge(c.key, { type })} options={[{ value: "revenue", label: "Revenue" }, { value: "collectable", label: "Collectable" }]} />
                <Input aria-label="What it is for" placeholder="What it is for, e.g. Ocean freight" maxLength={200} value={c.what} onChange={(e) => setCharge(c.key, { what: e.target.value })} />
                <DecimalInput aria-label="Amount" placeholder="Amount" className="!w-full" min={0} max={AMOUNT_MAX} precision={2} value={c.amount} onChange={(amount) => setCharge(c.key, { amount })} onInput={read.typing(`charge-${c.key}`)} onBlur={read.sayAll} />
                <Select aria-label="Currency" value={c.currency} onChange={(currency) => setCharge(c.key, { currency })} options={CURRENCIES.map((v) => ({ value: v, label: v }))} />
                <Button type="text" icon={<DeleteOutlined />} aria-label="Remove this amount" disabled={form.charges.length === 1} onClick={() => edit({ charges: form.charges.filter((x) => x.key !== c.key) })} />
                <AmountRead said={read.notice(amounts[`charge-${c.key}`]!)} />
              </div>
            ))}
            <Button className="self-start" icon={<PlusOutlined />} disabled={form.charges.length >= CHARGES_MAX} onClick={() => edit({ charges: [...form.charges, emptyCharge(nextKey.current++, "collectable")] })}>
              Add amount
            </Button>
          </div>
        )}

        {late && (
          <p className="m-0 text-[13px] text-amber-700" role="status">
            The cut-off was on {formatDate(sailing.cutoffDate)}. You can still send it, but it may not be accepted.
          </p>
        )}
        {over && (
          <p className="m-0 text-[13px] text-amber-700" role="status">
            {over}
          </p>
        )}
        {problem && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {problem}
          </p>
        )}
      </div>
    </AppModal>
  );
}
