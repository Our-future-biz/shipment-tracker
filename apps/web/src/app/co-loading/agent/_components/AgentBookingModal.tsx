"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input, Radio, Segmented, Select } from "antd";
import { AppModal } from "@/components/AppModal";
import { useAgentBooking, useAgentQueueActions, useAgentShipments, type AgentBooking, type AgentBox, type AgentSailing } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDayWords } from "@/lib/date";
import { INCOTERMS, incotermLabel } from "@/lib/incoterms";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { BOOKING_KIND_LABEL, bookingForm, bookingOverWords, bookingProblem, bookingRequest, PACKING_GROUPS, withShipment, type BookingForm, type BookingKind } from "../../_lib/agentBooking";
import { routeWords } from "../../_lib/agentQueue";
import { cutoffState, sailingTitle } from "../../_lib/sailings";
import { AmountsHeld } from "../../_components/AmountRead";
import { useAmountsRead } from "../../_components/useAmountsRead";
import { amountsOf, ChargesFields, Field, FiguresFields, PackagesFields } from "./CargoFields";

interface AgentBookingModalProps {
  open: boolean;
  onClose: () => void;
  /** The sailing it goes on; null for cargo of an import service, asked for with no box picked: the agent puts it in one itself once we confirm it. */
  on: { sailing: AgentSailing; box: AgentBox } | null;
  /** Where it goes when it is on no sailing. */
  service?: { id: string; name: string; origin: string; destination: string };
  /** The booking to change; null for a new one. */
  booking: AgentBooking | null;
}

const KINDS: { value: BookingKind; label: string }[] = [
  { value: "nominated", label: "Nominated" },
  { value: "routed", label: "Routed" },
];
const GOODS = [
  { value: false, label: "Not dangerous" },
  { value: true, label: "Dangerous" },
];
const KIND_HINT: Record<BookingKind, string> = {
  nominated: "Cargo of our customer. You can pick one of our shipments that names your company, or type cargo we do not have yet.",
  routed: "Your own cargo, paid by you. Give the revenue for us, the charges we collect from the consignee for you, or both.",
};

// The agent books cargo in a sailing's box, or changes a booking that still waits. It takes its room at once; our
// people accept it afterwards. After the cut-off, and over the box's limit, it warns and still sends.
export function AgentBookingModal({ open, onClose, on, service, booking }: AgentBookingModalProps) {
  const { book, change } = useAgentBooking();
  const queue = useAgentQueueActions();
  const message = useMessages();
  const read = useAmountsRead();
  const [form, setForm] = useState<BookingForm>(bookingForm(null));
  // The booking as it was when the form was opened: a save over one changed meanwhile is refused by it.
  const [shown, setShown] = useState<AgentBooking | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [dirty, setDirty] = useState(false);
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
  const saving = book.isPending || change.isPending || queue.ask.isPending || queue.change.isPending;
  const candidates = useAgentShipments(on?.sailing.id ?? "", open && !booking && on !== null);
  const named = shown ? shown.jobNumber !== "" : form.shipmentId !== null;

  const edit = (more: Partial<BookingForm>) => {
    setForm((now) => ({ ...now, ...more }));
    setDirty(true);
    setProblem(null);
    setLeaving(false);
  };
  const pick = (id: string | undefined) => {
    const next = withShipment(form, candidates.shipments.find((s) => s.id === id) ?? null);
    read.reset();
    edit(next);
  };
  const pickKind = (kind: BookingKind) => edit(kind === "routed" && form.shipmentId ? { ...withShipment(form, null), kind } : { kind });

  const close = () => {
    if (saving) return;
    if (dirty && !leaving) return setLeaving(true);
    onClose();
  };
  const send = async () => {
    const why = bookingProblem(form, named);
    if (why) return setProblem(why);
    if (read.hold(Object.values(amountsOf(form)))) return;
    try {
      if (shown) await (on ? change : queue.change).mutateAsync({ id: shown.id, expected: shown.updatedAt, ...bookingRequest(form) });
      else if (!on) await queue.ask.mutateAsync({ serviceId: service?.id ?? "", kind: form.kind, requestId: requestId.current, ...bookingRequest(form) });
      else await book.mutateAsync({ sailingId: on.sailing.id, kind: form.kind, shipmentId: form.shipmentId, requestId: requestId.current, ...bookingRequest(form) });
      message.success(shown ? "Booking changed" : on ? "Booking sent: it waits to be accepted" : "Booking sent: it waits to be confirmed");
      onClose();
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };

  const late = on !== null && cutoffState(on.sailing.cutoffDate, businessToday()) === "passed";
  const over = on && bookingOverWords(on.box, form, shown && !shown.notCounted ? shown : null);
  const fields = { id: "agent-booking", form, edit, read };
  const words = (name: "shipper" | "consignee" | "reference", label: string, fixed = false) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={`agent-booking-${name}`} className={LABEL_TEXT}>
        {label}
      </label>
      <Input id={`agent-booking-${name}`} value={form[name]} disabled={fixed} maxLength={200} onChange={(e) => edit({ [name]: e.target.value })} />
    </div>
  );

  const more = (name: "shipperContact" | "notifyParty" | "orderNumbers", label: string, maxLength: number, placeholder?: string) => (
    <Field id={`agent-booking-${name}`} label={label}>
      <Input id={`agent-booking-${name}`} placeholder={placeholder} maxLength={maxLength} value={form[name]} onChange={(e) => edit({ [name]: e.target.value })} />
    </Field>
  );

  const goods = (name: "adrUn" | "adrClass" | "adrProperName", label: string, placeholder: string, maxLength: number) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={`agent-booking-${name}`} className={LABEL_TEXT}>
        {label}
      </label>
      <Input id={`agent-booking-${name}`} placeholder={placeholder} maxLength={maxLength} value={form[name]} onChange={(e) => edit({ [name]: e.target.value })} />
    </div>
  );

  return (
    <AppModal
      open={open}
      onClose={close}
      size="large"
      maskClosable={false}
      closable={!saving}
      title={shown ? "Change booking" : on ? "Book cargo" : "Book new cargo"}
      subtitle={on ? `${sailingTitle(on.sailing)} · ${on.sailing.pol} → ${on.sailing.pod}` : service && [service.name, routeWords(service)].filter(Boolean).join(" · ")}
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
            <p className={`${HINT} m-0`}>{on || form.kind === "routed" ? KIND_HINT[form.kind] : "Cargo of our customer that is not in your list yet."}</p>
          </div>
        )}

        {!shown && on && form.kind === "nominated" && (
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
        <FiguresFields {...fields} />
        {!named && <PackagesFields {...fields} />}
        <div className="flex flex-col gap-1">
          <label htmlFor="agent-booking-cargo" className={LABEL_TEXT}>
            Cargo description
          </label>
          <Input.TextArea id="agent-booking-cargo" rows={2} maxLength={1000} value={form.cargoDescription} onChange={(e) => edit({ cargoDescription: e.target.value })} />
        </div>
        <div className="flex flex-col gap-2">
          <span id="agent-booking-dangerous" className={LABEL_TEXT}>
            Dangerous goods
          </span>
          <Radio.Group aria-labelledby="agent-booking-dangerous" value={form.dangerous} onChange={(e) => edit({ dangerous: e.target.value as boolean })} options={GOODS} />
          {form.dangerous && (
            <div className="grid grid-cols-[140px_110px_1fr_110px] items-end gap-3 max-sm:grid-cols-2">
              {goods("adrUn", "UN number", "e.g. 1263", 8)}
              {goods("adrClass", "Class", "e.g. 3", 5)}
              {goods("adrProperName", "Proper shipping name", "e.g. Paint", 200)}
              <div className="flex flex-col gap-1">
                <label htmlFor="agent-booking-adrPackingGroup" className={LABEL_TEXT}>
                  Packing group
                </label>
                <Select id="agent-booking-adrPackingGroup" placeholder="Pick" value={form.adrPackingGroup || undefined} onChange={(adrPackingGroup) => edit({ adrPackingGroup })} options={PACKING_GROUPS} />
              </div>
            </div>
          )}
        </div>

        {!named && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field id="agent-booking-incoterm" label="Incoterm (optional)">
              <Select id="agent-booking-incoterm" allowClear showSearch placeholder="Pick" value={form.incoterm || undefined} onChange={(v?: string) => edit({ incoterm: v ?? "" })} options={INCOTERMS.map((v) => ({ value: v, label: incotermLabel(v) }))} />
            </Field>
            <Field id="agent-booking-ready" label="Cargo ready (optional)">
              <Input id="agent-booking-ready" type="date" value={form.readyOn ?? ""} onChange={(e) => edit({ readyOn: e.target.value || null })} />
            </Field>
            {more("shipperContact", "Shipper's contact (optional)", 200)}
            {more("notifyParty", "Notify party (optional)", 500)}
            {more("orderNumbers", "Order numbers (optional)", 500, "e.g. PO 4711, PO 4712")}
          </div>
        )}
        <Field id="agent-booking-remark" label="Remark for us (optional)">
          <Input.TextArea id="agent-booking-remark" rows={2} maxLength={500} value={form.remark} onChange={(e) => edit({ remark: e.target.value })} />
        </Field>

        {form.kind === "routed" && <ChargesFields {...fields} />}

        {late && on && (
          <p className="m-0 text-[13px] text-amber-700" role="status">
            The cut-off was on {formatDayWords(on.sailing.cutoffDate)}. You can still send it, but it may not be accepted.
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
