"use client";

import { useState } from "react";
import { Alert, Button, Checkbox, DatePicker, Input, Select, TimePicker } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { AppModal } from "@/components/AppModal";
import { ConfirmModal } from "@/components/ConfirmModal";
import { useShipmentMutations, type ShipmentItem } from "@/hooks/useShipments";
import { useTrackingActions, type ShipmentTracking, type TrackingRecordableKind } from "@/hooks/useShipmentTracking";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { canChangeShipmentDetails } from "@/lib/shipmentEditRule";
import { statusLabel } from "@/lib/shipmentStatus";
import { addDays, businessToday, formatDate } from "@/lib/date";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { actualDayHeld, billingHintAfter, eventDayWarning, masterJobToo, replaceDayQuestion, sentOnlyHint, statusOfferAfter } from "./milestoneFollowUp";
import { composePlace, mayLieAhead } from "./trackingText";

const GROUPS: { key: TrackingRecordableKind["group"]; label: string }[] = [
  { key: "milestone", label: "Milestones" },
  { key: "exception", label: "Exceptions" },
  { key: "note", label: "Note" },
];

/** Where a kind usually happens, so the place needn't be typed. */
function placeOf(kind: string, shipment: ShipmentItem): string {
  if (kind === "loaded" || kind === "departed") return shipment.pol ?? "";
  if (kind === "arrived" || kind === "discharged" || kind === "terminal_out") return shipment.pod ?? "";
  if (kind === "hub_arrived") return shipment.hub ?? "";
  if (kind === "delivered") return shipment.destination ?? "";
  return "";
}

interface RecordEventModalProps {
  shipment: ShipmentItem;
  tracking: ShipmentTracking;
  initialKind?: string;
  /** The checklist tick this event comes with. */
  taskKey?: string;
  onClose: () => void;
}

/** A dated fact: what, when, where, which container, and why when it needs a reason. */
export function RecordEventModal({ shipment, tracking, initialKind, taskKey, onClose }: RecordEventModalProps) {
  const { record } = useTrackingActions(shipment.id);
  const firstKind = initialKind ?? tracking.recordable[0]?.kind ?? "";
  const [kind, setKindState] = useState(firstKind);
  // Today on the company's calendar (Prague), wherever the browser is.
  const today = businessToday();
  // A day the shipment has already (an ATD its master job gave) is offered instead of today: saving keeps it.
  const [day, setDay] = useState<Dayjs | null>(dayjs(actualDayHeld(firstKind, shipment) || today));
  const [replacing, setReplacing] = useState(false);
  const [time, setTime] = useState<Dayjs | null>(null);
  const [place, setPlace] = useState(placeOf(firstKind, shipment));
  // A terminal or depot is typed in its own box, not after the prefilled port (User Council O23).
  const [placeDetail, setPlaceDetail] = useState("");
  const [container, setContainer] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  // The Shipment Status that usually follows the milestone, offered unticked (user council O3, Q4 (a)):
  // it is set only when the box is ticked or a status is picked, by whoever may change the details.
  const { user } = useAuth();
  const { updateField } = useShipmentMutations();
  const mayChangeStatus = canChangeShipmentDetails(user, shipment);
  const [statusTicked, setStatusTicked] = useState(false);
  // The status the form was opened on, which its change is held to.
  const [statusSeen] = useState(shipment.status ?? "");
  const [nextStatus, setNextStatus] = useState(() => statusOfferAfter(firstKind, shipment)?.suggested ?? "");

  // What has happened can't be in the future; the server lets it be tomorrow, as a port ahead of
  // Prague can already be. A new ETD or ETA is a plan, and may lie ahead.
  const latestDay = addDays(today, 1);
  const tooLate = (d: Dayjs | null, k: string) => !!d && !mayLieAhead(tracking.recordable.find((r) => r.kind === k)?.sets) && d.format("YYYY-MM-DD") > latestDay;

  // The day the date this event sets has now; undefined when it sets none.
  const held = tracking.recordable.find((r) => r.kind === kind)?.sets ? actualDayHeld(kind, shipment) : undefined;

  const setKind = (next: string) => {
    setKindState(next);
    setPlace(placeOf(next, shipment));
    setPlaceDetail("");
    const heldNext = actualDayHeld(next, shipment);
    // The day offered was the other event's own, not one chosen for this.
    const wasOffered = !!held && day?.format("YYYY-MM-DD") === held;
    if (heldNext) setDay(dayjs(heldNext));
    else if (wasOffered || tooLate(day, next)) setDay(dayjs(today));
    setStatusTicked(false);
    setNextStatus(statusOfferAfter(next, shipment)?.suggested ?? "");
  };

  const def = tracking.recordable.find((r) => r.kind === kind);
  const containers = (shipment.containers ?? []).map((c) => c.containerNumber).filter(Boolean);
  // The server refuses it too; said here before anyone types.
  const lockedByInvoice = !!def?.taxDate && tracking.taxDate.invoiced === true;
  const canSave = !!def && !!day && !tooLate(day, kind) && (!def.reasonRequired || !!note.trim()) && !lockedByInvoice;
  const statusOffer = mayChangeStatus ? statusOfferAfter(kind, shipment) : null;
  const statusToSet = statusTicked && statusOffer && statusOffer.options.includes(nextStatus) ? nextStatus : "";
  const billingHint = mayChangeStatus ? billingHintAfter(kind, shipment.status) : "";
  // A warning, never a refusal: an ATD before the Closing or an arrival before the departure is most often a slip.
  const dayCheck = day ? eventDayWarning(kind, day.format("YYYY-MM-DD"), shipment) : "";

  // Left on the master job though it was not in its box (Short-shipped), it keeps its own dates.
  const onMasterJob = !!shipment.masterJobId && !tracking.leftBehind;
  // Another day than the one known: asked about before it is saved.
  const replacesDay = !!held && !!day && day.format("YYYY-MM-DD") !== held;

  const save = () => {
    if (!canSave) return;
    setError(null);
    record.mutate(
      {
        kind,
        occurredOn: day.format("YYYY-MM-DD"),
        occurredTime: time ? time.format("HH:mm") : undefined,
        place: composePlace(place, placeDetail) || undefined,
        containerNumber: container || undefined,
        note: note.trim() || undefined,
        taskKey,
        replaces: held,
      },
      {
        onSettled: () => setReplacing(false),
        onSuccess: () => {
          // The status is the job's own write, after the event is kept; a refusal of it is said as any
          // status change's is (updateField), and the event stays recorded.
          if (statusToSet) updateField(shipment.id, "status", statusToSet, shipment, undefined, statusSeen);
          onClose();
        },
        onError: (err) => setError(apiErrorMessage(err)),
      },
    );
  };

  return (
    <AppModal
      open
      onClose={onClose}
      title="Record an event"
      subtitle={shipment.jobNumber ?? undefined}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="primary" loading={record.isPending} disabled={!canSave} onClick={() => (replacesDay ? setReplacing(true) : save())}>
            Save
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {error && <Alert type="error" showIcon message={error} />}
        <div>
          <label htmlFor="tracking-kind" className={LABEL_TEXT}>Event</label>
          <Select
            id="tracking-kind"
            className="w-full mt-1"
            value={kind}
            onChange={setKind}
            disabled={!!taskKey}
            showSearch
            optionFilterProp="label"
            options={GROUPS.map((g) => ({
              label: g.label,
              options: tracking.recordable.filter((r) => r.group === g.key).map((r) => ({ value: r.kind, label: r.label })),
            })).filter((g) => g.options.length > 0)}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="tracking-day" className={LABEL_TEXT}>Date</label>
            <DatePicker
              id="tracking-day"
              className="w-full mt-1"
              format="DD.MM.YYYY"
              value={day}
              onChange={setDay}
              // A day typed that lies ahead never comes through onChange: the box showed it, and the day before it - today,
              // most often - was saved as the ATA (SHP-3126). Taken as typed, it is refused with the reason below.
              onCalendarChange={(d) => {
                const typed = Array.isArray(d) ? d[0] : d;
                if (typed) setDay(typed);
              }}
              status={tooLate(day, kind) ? "error" : undefined}
              allowClear={false}
              disabledDate={(d) => tooLate(d, kind)}
            />
            {tooLate(day, kind) && <p className={`${HINT} m-0 mt-1 !text-red-600`}>An actual date can&apos;t be later than tomorrow, {formatDate(latestDay)}.</p>}
          </div>
          <div>
            <label htmlFor="tracking-time" className={LABEL_TEXT}>Time, Prague (if known)</label>
            <TimePicker id="tracking-time" className="w-full mt-1" format="HH:mm" minuteStep={5} needConfirm={false} value={time} onChange={setTime} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="tracking-place" className={LABEL_TEXT}>Place</label>
            <Input id="tracking-place" className="mt-1" maxLength={100} value={place} onChange={(e) => setPlace(e.target.value)} />
          </div>
          <div>
            <label htmlFor="tracking-place-detail" className={LABEL_TEXT}>Terminal or depot (if known)</label>
            <Input id="tracking-place-detail" className="mt-1" maxLength={97} value={placeDetail} onChange={(e) => setPlaceDetail(e.target.value)} />
          </div>
        </div>
        {containers.length > 1 && (
          <div>
            <label htmlFor="tracking-container" className={LABEL_TEXT}>Container</label>
            <Select
              id="tracking-container"
              className="w-full mt-1"
              value={container}
              onChange={setContainer}
              options={[{ value: "", label: "All containers" }, ...containers.map((c) => ({ value: c, label: c }))]}
            />
          </div>
        )}
        <div>
          <label htmlFor="tracking-note" className={LABEL_TEXT}>{def?.reasonRequired ? "Reason" : "Note"}</label>
          <Input.TextArea id="tracking-note" className="mt-1" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {lockedByInvoice ? (
          <Alert type="warning" showIcon message={`The ${def?.sets} can't change: the job is invoiced. Credit the invoice first.`} />
        ) : (
          def?.taxDate && <Alert type="info" showIcon message={`This sets the ${def.sets}. It can be the job's tax date, and the ČNB rate locks on it.${masterJobToo(kind, onMasterJob)}`} />
        )}
        {!lockedByInvoice && def?.sets && !def.taxDate && <p className={`${HINT} m-0`}>This sets the {def.sets}.{masterJobToo(kind, onMasterJob)}</p>}
        {held && !lockedByInvoice && (
          <Alert
            type={replacesDay ? "warning" : "info"}
            showIcon
            message={replacesDay ? `The ${def?.sets} is already ${formatDate(held)}. You will be asked before it is replaced.` : `The ${def?.sets} is already ${formatDate(held)}. Saving keeps it.`}
          />
        )}
        {dayCheck && !lockedByInvoice && <Alert type="warning" showIcon message={dayCheck} />}
        {statusOffer && (
          <div>
            <Checkbox checked={statusTicked} onChange={(e) => setStatusTicked(e.target.checked)} disabled={!nextStatus}>
              Also set Shipment Status to
            </Checkbox>
            <Select
              aria-label="Shipment Status to set"
              className="w-full mt-1"
              placeholder="Pick a status"
              value={nextStatus || undefined}
              onChange={(value: string) => {
                setNextStatus(value);
                setStatusTicked(true);
              }}
              options={statusOffer.options.map((o) => ({ value: o, label: statusLabel(o) }))}
              popupMatchSelectWidth={false}
            />
            <p className={`${HINT} m-0 mt-1`}>
              Now: {shipment.status ? statusLabel(shipment.status) : "no status"}. Nothing changes unless it is ticked.
              {sentOnlyHint(nextStatus) && ` ${sentOnlyHint(nextStatus)}`}
            </p>
          </div>
        )}
        {billingHint && <p className={`${HINT} m-0`}>{billingHint}</p>}
        {replacing && replacesDay && def && (
          <ConfirmModal
            open
            title={`Replace the ${def.sets}?`}
            description={replaceDayQuestion(kind, def.sets, held, day.format("YYYY-MM-DD"), onMasterJob)}
            confirmLabel="Replace"
            loading={record.isPending}
            onClose={() => setReplacing(false)}
            onConfirm={save}
          />
        )}
      </div>
    </AppModal>
  );
}
