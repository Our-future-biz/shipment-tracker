"use client";

import { chargesLine } from "../../_lib/tripCharges";
import Link from "next/link";
import { Tooltip } from "antd";
import { PushpinFilled } from "@ant-design/icons";
import { Badge } from "@/components/Badge";
import { Pill } from "@/components/Pill";
import { SectionCard } from "@/components/SectionCard";
import { EMPTY, HINT, LABEL_TEXT, LINK, REF, TD } from "@/styles/ui";
import type { TripDetail } from "@/hooks/useTruckingConsignments";
import { formatDate, businessDateTime } from "@/lib/date";
import { btnDefault, btnPrimary } from "@/components/buttons";
import { TRIP_CANCEL_CAUSE_LABEL, TRIP_STATUS_CHIP, tripCancelState, tripHref, type ActionState, type ConsignmentActions } from "../../_lib/consignments";
import { TERMS } from "../../_lib/glossary";
import { tripPriceState } from "../../_lib/planning";
import { orderStateText } from "../../_lib/trips";
import { formatMoney, versionLabel } from "../../_lib/tariffs";
import { HaulierIssueList } from "../../_components/HaulierIssueList";
import { HaulierStatusChip } from "../../_components/HaulierStatusChip";
import { PriceSnapshotTable } from "../../_components/PriceSnapshotTable";
import { TruckingStatusChip } from "../../_components/TruckingStatusChip";
import type { TripDialog } from "./TripDialogs";
import { TripVehicleForm } from "./TripVehicleForm";
import { TripOrderCopies } from "./TripOrderCopies";
import { TripCoverLine } from "./TripCoverLine";
import { pragueDate } from "../../_lib/format";
import { RECORDED_AS_SENT, conditionsLine, orderChangedText, recordAsSentLabel } from "../../_lib/transportOrder";
import { useTruckingSettings } from "@/hooks/useTrucking";

const Line = ({ k, v }: { k: string; v: string }) => (
  <div className="flex items-baseline gap-2 border-b border-slate-100 py-1.5 text-[13px] last:border-b-0">
    <span className={`w-[150px] shrink-0 ${LABEL_TEXT}`}>{k}</span>
    <span className={`min-w-0 flex-1 ${v ? "text-slate-900" : EMPTY}`}>{v || "—"}</span>
  </div>
);

interface ActionButtonProps {
  state: ActionState;
  label: string;
  primary?: boolean;
  onClick: () => void;
}

// A button that, when it cannot be used now, says why on hover.
const ActionButton = ({ state, label, primary, onClick }: ActionButtonProps) => (
  <Tooltip title={state.allowed ? undefined : state.reason}>
    <span className="inline-flex">
      <button type="button" className={primary ? btnPrimary : btnDefault} disabled={!state.allowed} onClick={onClick} aria-label={state.allowed ? undefined : `${label} — ${state.reason}`}>
        {label}
      </button>
    </span>
  </Tooltip>
);

interface TripPanelProps {
  trip: TripDetail;
  /** What the trip's transport order allows now (an FTL trip: its consignment's actions); null while it loads (buttons then wait). */
  actions: Pick<ConsignmentActions, "printOrder" | "sendOrder" | "recordConfirmation"> | null;
  /** A manager: may release goods above the haulier's cargo cover (D25) */
  manager?: boolean;
  /** Shown on the consignment page: the trip's ref links to its own page. */
  linkToTrip?: boolean;
  onDialog: (dialog: TripDialog) => void;
}

// A trip as Trip & haulier shows it: the haulier and its status, the truck and driver, the transport
// order (sent, recorded only, confirmed, the haulier's link), the buy price and the hauliers the
// engine offered when it was planned.
export const TripPanel = ({ trip, actions, manager = false, linkToTrip = false, onDialog }: TripPanelProps) => {
  const order = trip.transportOrder;
  // Whether we have our own carrier conditions: a confirmation recorded by a user accepts none (Test Council S10-03).
  const { settings } = useTruckingSettings();
  const conditions = conditionsLine(trip, settings?.carrierConditions?.text ? settings.carrierConditions.version : 0, businessDateTime);
  const closed = trip.status === "CANCELLED" || trip.status === "DONE";
  // A return to the sender's charge from the haulier is paid on top of its price (in toPay), even with no extras.
  const returnCharge = trip.charges?.kind === "RETURNED" ? trip.charges.haulier : null;
  const waiting: ActionState = { allowed: false, reason: "Loading…" };
  const print = actions?.printOrder ?? waiting;
  const send = actions?.sendOrder ?? waiting;
  const confirm = actions?.recordConfirmation ?? waiting;
  const sent = !!order?.sentAt;
  // Any dispatcher swaps the haulier or cancels before the pick-up, with the reason and why (Owl Council 3, D7).
  const cancelState = tripCancelState(trip);

  const priceState = tripPriceState(trip, manager);

  const orderState = orderStateText(order, businessDateTime);

  return (
    <div className="flex flex-col gap-4">
      <SectionCard
        title={`${TERMS.trip} · ${TERMS.haulier}`}
        extra={
          <span className="flex items-center gap-2">
            {linkToTrip ? (
              <Link href={tripHref(trip.id)} className={`${LINK} ${REF} text-xs font-semibold`}>
                {trip.ref}
              </Link>
            ) : (
              <span className={`${REF} text-xs font-semibold text-slate-900`}>{trip.ref}</span>
            )}
            <TruckingStatusChip chip={TRIP_STATUS_CHIP[trip.status]} />
          </span>
        }
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/trucking/hauliers/${trip.haulierCustomerId}`} className={`${LINK} text-[14px] font-semibold`}>
              {trip.haulierName}
            </Link>
            <HaulierStatusChip status={trip.haulierStatus} />
            <span className="text-xs text-slate-500">
              {trip.kind === "FTL" ? "Planned pick-up" : "Date"} {formatDate(trip.plannedPickupDate)}
            </span>
            {cancelState.allowed && (
              <span className="ml-auto flex gap-2">
                {trip.kind === "FTL" && (
                  <button type="button" className={btnDefault} onClick={() => onDialog("swap")}>
                    Swap haulier…
                  </button>
                )}
                <button type="button" className={btnDefault} onClick={() => onDialog("cancel")}>
                  Cancel trip…
                </button>
              </span>
            )}
          </div>
          {trip.cancellation && (
            <p className="m-0 text-[13px] text-red-700">
              Cancelled {businessDateTime(trip.cancellation.at)}
              {trip.cancellation.by ? ` by ${trip.cancellation.by}` : ""}
              {trip.cancellation.cause ? ` · ${TRIP_CANCEL_CAUSE_LABEL[trip.cancellation.cause]}` : ""}
              {trip.cancellation.reason ? `: “${trip.cancellation.reason}”` : ""}
            </p>
          )}
          {trip.haulierIssues.length > 0 && <HaulierIssueList issues={trip.haulierIssues} />}
          <TripCoverLine trip={trip} manager={manager} closed={closed} onRelease={() => onDialog("coverRelease")} />
          <TripVehicleForm trip={trip} readOnly={closed} />
          {/* A truck that did not run as booked: what the haulier and the customer are charged (Owl Council 3, R7 · H6). */}
          {(trip.charges || trip.canCharge) && (
            <div className="flex flex-wrap items-baseline gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
              <span className="min-w-0 flex-1">
                {trip.charges
                  ? `${chargesLine(trip.charges)} — “${trip.charges.reason}” · ${trip.charges.by} ${businessDateTime(trip.charges.at)}`
                  : trip.status === "CANCELLED"
                    ? "No cancellation charges recorded: if the haulier charges for the cancelled truck, or the customer is to pay, a manager records it."
                    : "The goods go back to the sender: a manager records what the haulier and the customer are charged."}
              </span>
              {trip.canCharge && manager && (
                <button type="button" className={btnDefault} onClick={() => onDialog("charges")}>
                  Charges…
                </button>
              )}
            </div>
          )}
          {trip.personalDataClearedAt && (
            <p className={`m-0 ${HINT}`}>The driver&apos;s name and phone were removed {businessDateTime(trip.personalDataClearedAt)} (kept 12 months after the delivery).</p>
          )}
        </div>
      </SectionCard>

      <SectionCard title={TERMS.transportOrder}>
        <div className="flex flex-col gap-3">
          <div>
            <Line k="Number" v={order?.number ?? ""} />
            <Line k="State" v={orderState} />
            {conditions && <Line k="Our conditions" v={conditions} />}
            <Line k={RECORDED_AS_SENT} v={sent ? `${businessDateTime(order?.sentAt)}${order?.sentBy ? ` · ${order.sentBy}` : ""}${order?.recordedOnly ? " · not e-mailed" : ""}` : ""} />
            <Line k="Pick-up PIN" v={order ? (order.pinPrinted ? "Printed on the order (not kept)" : "Not printed") : ""} />
            {/* The link itself is not kept (only its hash): it is in the PDF and was shown once to copy (T8/E1). */}
            <Line
              k="Haulier's link"
              v={
                trip.kind !== "FTL"
                  ? "None on an LTL trip — the PODs are uploaded per consignment"
                  : order?.podLinkExpiresAt
                  ? `In the PDF, and shown once to copy when recorded as sent · valid to ${pragueDate(order.podLinkExpiresAt)} · ${recordAsSentLabel(true).replace("…", "")} adds a new one — the driver's link keeps working`
                  : sent
                    ? ""
                    : "Made when the order is recorded as sent, and shown once to copy"
              }
            />
          </div>
          {trip.orderChanged && !closed && (
            // Changed after it was sent: before the pick-up the haulier's confirmation was cleared (Owl Council 3, R5 · S2);
            // after it - a return to the sender, or one undone - the confirmation stays (TRC-2981, TRC-3184).
            <p className="m-0 rounded-md bg-amber-50 px-3 py-2 text-[13px] text-amber-800">
              Changed after it was sent ({trip.orderChanged.changes.join(", ") || "the order"}, {businessDateTime(trip.orderChanged.at)}):{" "}
              {orderChangedText(!!order?.confirmedAt, recordAsSentLabel(true).replace("…", "").toLowerCase())}
            </p>
          )}
          <TripOrderCopies trip={trip} />
          {!closed && (
            <div className="flex flex-wrap gap-2">
              <ActionButton state={print} label="Print…" onClick={() => onDialog("print")} />
              <ActionButton state={send} label={recordAsSentLabel(sent)} primary={!sent || !!trip.orderChanged} onClick={() => onDialog("send")} />
              <ActionButton state={confirm} label="Record confirmation…" primary={sent && confirm.allowed} onClick={() => onDialog("confirm")} />
            </div>
          )}
        </div>
      </SectionCard>

      <SectionCard title="Buy price" extra={priceState && <ActionButton state={priceState} label="Change price…" onClick={() => onDialog("price")} />}>
        {trip.buy ? <PriceSnapshotTable price={trip.buy} /> : <p className="m-0 text-[13px] text-slate-500">No buy price.</p>}
        {/* Paid on top of the price (waiting time, a second delivery): the haulier's invoice is matched against price + these.
            The total is the server's (chargedPrice): it also holds a return's charge, and a cancelled trip pays its cancellation charge only. */}
        {trip.buy && (trip.extras.length > 0 || !!returnCharge) && trip.status !== "CANCELLED" && (
          <div className="mt-3 flex flex-col gap-1 text-[13px] text-slate-700" aria-label="Extras paid to the haulier">
            {returnCharge && (
              <div className="flex justify-between gap-4">
                <span>
                  Return to sender <span className="text-slate-400">· charge, {trip.charges?.by}</span>
                </span>
                <span className="tabular-nums">{formatMoney(returnCharge.amount, returnCharge.currency)}</span>
              </div>
            )}
            {trip.extras.map((x, i) => (
              <div key={i} className="flex justify-between gap-4">
                <span>
                  {x.label} <span className="text-slate-400">· extra, {x.by}</span>
                </span>
                <span className="tabular-nums">{formatMoney(x.amount, x.currency)}</span>
              </div>
            ))}
            {trip.toPay && (
              <div className="flex justify-between gap-4 border-t border-slate-200 pt-1 font-semibold text-slate-900">
                <span>To pay the haulier</span>
                <span className="tabular-nums">{formatMoney(trip.toPay.total, trip.toPay.currency)}</span>
              </div>
            )}
          </div>
        )}
      </SectionCard>

      {trip.buyCandidates.length > 0 && (
        <SectionCard title="Hauliers offered when planned">
          <table className="w-full border-collapse">
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {trip.buyCandidates.map((b, i) => (
                <tr key={`${b.ownerCustomerId}-${i}`} className={b.ownerCustomerId === trip.haulierCustomerId ? "font-semibold" : ""}>
                  <td className={`${TD} w-5`}>{b.preferred && <PushpinFilled className="text-indigo-500" aria-label="Preferred lane" />}</td>
                  <td className={`${TD} !text-slate-900`}>
                    {b.ownerName}
                    {i === 0 ? (
                      <Badge tone="i" className="ml-1.5">
                        suggested
                      </Badge>
                    ) : null}
                    {b.ownerCustomerId === trip.haulierCustomerId ? (
                      <Pill tone="green" className="ml-1.5">
                        chosen
                      </Pill>
                    ) : null}
                  </td>
                  <td className={`${TD} !text-slate-500`}>
                    {b.tariffName} {versionLabel(b)}
                  </td>
                  <td className={`${TD} text-right tabular-nums`}>{formatMoney(b.total, b.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </SectionCard>
      )}
    </div>
  );
};
