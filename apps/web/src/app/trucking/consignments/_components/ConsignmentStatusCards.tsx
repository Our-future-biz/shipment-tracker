"use client";

import type { ReactNode } from "react";
import { Tooltip } from "antd";
import type { ConsignmentDetail, TripDetail } from "@/hooks/useTruckingConsignments";
import { formatDate, businessDateTime } from "@/lib/date";
import { btnInline } from "@/components/buttons";
import { Pill } from "@/components/Pill";
import { SectionCard } from "@/components/SectionCard";
import { EMPTY } from "@/styles/ui";
import { ManagerNote } from "../../_components/ManagerNote";
import { buyLabel, buyShown, marginBlocks, marginText, type ActionState } from "../../_lib/consignments";
import { promisedText } from "../../_lib/planning";
import { promiseCauseText } from "../../_lib/promise";
import { lateTold } from "../../_lib/customerTold";
import { TERMS } from "../../_lib/glossary";
import { internalPriceLine, type InternalPriceShown } from "../../_lib/internalBilling";
import { formatPsc } from "../../_lib/hauliers";
import { formatMoney, formatQty } from "../../_lib/tariffs";

type Stop = ConsignmentDetail["pickup"];

/** What the sell counted in the margin (sellCzk) holds on top of the booking's price, CZK; 0 when nothing. */
const sellOnTop = (c: ConsignmentDetail) => (c.status !== "CANCELLED" && c.sellCzk != null && c.sell ? Math.round((c.sellCzk - c.sell.totalCzk) * 100) / 100 : 0);

// The body of each card: its rows under the card's title bar.
const BODY = "px-4 py-3";

const Line = ({ k, v, tone = "" }: { k: string; v: ReactNode; tone?: string }) => (
  <div className="flex items-baseline gap-2 text-xs">
    <span className="shrink-0 text-slate-500">{k}</span>
    <span className={`ml-auto text-right font-semibold break-words ${tone || "text-slate-900"}`}>{v || <span className={EMPTY}>—</span>}</span>
  </div>
);

const place = (s: Stop) => [s.postcode && s.country === "CZ" ? formatPsc(s.postcode) : s.postcode, s.city].filter(Boolean).join(" ");
const windowText = (s: Stop) => (s.windowFrom || s.windowTo ? `${businessDateTime(s.windowFrom) || "…"} – ${businessDateTime(s.windowTo) || "…"}` : "");

interface ConsignmentStatusCardsProps {
  c: ConsignmentDetail;
  trip: TripDetail | null;
  levelLabel: string;
  approveMargin: ActionState;
  onApproveMargin: () => void;
  /** An internal consignment's price: its charges in the internal ledger once written, else the Internal tariff's at booking (internalPriceShown) */
  internalPrice: InternalPriceShown | null;
  /** Records that the customer was told the promised day moved (Owl Council 3, D11) */
  onPromiseTold?: () => void;
  /** Opens the dialog that moves the promised day (LTL after the gate-in, when an edit no longer can). */
  onMovePromise?: () => void;
}

/** "ADR UN 1203 cl. 3 PG II · Petrol (D/E) · 200 l": every ADR detail saved on the load. */
const adrText = (l: ConsignmentDetail["load"]) =>
  [
    `${TERMS.adr} UN ${l.adrUn} cl. ${l.adrClass}${l.adrPackingGroup ? ` PG ${l.adrPackingGroup}` : ""}`,
    [l.adrShippingName, l.adrTunnelCode ? `(${l.adrTunnelCode})` : ""].filter(Boolean).join(" "),
    l.adrQuantity ?? "",
  ]
    .filter(Boolean)
    .join(" · ");

const promiseWords = (date: string | null, time: string | null) => (date ? `${formatDate(date)}${time ? ` by ${time}` : ""}` : "—");

// Three cards under the header: Route (stops, dates, promise), Load (what is carried) and Money
// (sell — or, for an internal consignment, its internal price —, buy, margin against the floor and its approval).
export const ConsignmentStatusCards = ({ c, trip, levelLabel, approveMargin, onApproveMargin, internalPrice, onPromiseTold, onMovePromise }: ConsignmentStatusCardsProps) => {
  const l = c.load;
  const promised = promisedText(c);
  const ltl = c.scope === "LTL";
  // An LTL trip's price is the whole run's, never this booking's share: its buy stands alone.
  const buy = buyShown(c, ltl ? null : trip?.toPay);
  const internalLine = internalPriceLine(internalPrice, c.notices);
  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-3">
      <SectionCard title={`Route · ${levelLabel}`} dense bodyClassName={BODY}>
        <div className="flex flex-col gap-0.5">
          <Line k="Pick-up" v={`${c.pickup.name} · ${place(c.pickup)}`} />
          <Line k="Planned" v={`${formatDate(c.pickupDate)}${windowText(c.pickup) ? ` · ${windowText(c.pickup)}` : ""}`} />
          <Line k="Delivery" v={`${c.delivery.name} · ${place(c.delivery)}`} />
          <Line
            k="Promised"
            v={
              promised.estimated ? (
                <Tooltip title={promised.note}>
                  <span>
                    {promised.text} <Pill tone="amber">Estimated</Pill>
                  </span>
                </Tooltip>
              ) : (
                promised.text
              )
            }
          />
          {onMovePromise && ltl && c.gateInAt && c.promisedFinal && !c.deliveredAt && c.status !== "CANCELLED" && (
            <button type="button" className={`${btnInline} ml-auto`} onClick={onMovePromise}>
              Move the promised day…
            </button>
          )}
          {/* The first promise is kept and on-time is measured against it; each move shows its reason (D11). */}
          {c.promiseChanges.length > 0 && c.firstPromise && (
            <>
              <Line k="First promise" v={promiseWords(c.firstPromise.date, c.firstPromise.time)} tone="text-slate-600" />
              {c.promiseChanges.map((m) => (
                <div key={m.at} className="flex flex-wrap items-baseline gap-x-2 text-[11px] text-slate-500">
                  <span>
                    Moved {promiseWords(m.from, m.fromTime)} → {promiseWords(m.to, m.toTime)} · {m.reason}
                    {promiseCauseText(m) ? ` (${promiseCauseText(m)})` : ""} · {m.by}
                  </span>
                  {m.toldAt ? (
                    <span className="ml-auto">customer told{m.toldBy ? ` (${m.toldBy})` : ""}</span>
                  ) : onPromiseTold ? (
                    <button type="button" className={`${btnInline} ml-auto`} onClick={onPromiseTold}>
                      Customer told
                    </button>
                  ) : (
                    <span className="ml-auto text-amber-700">customer not told yet</span>
                  )}
                </div>
              ))}
            </>
          )}
          {lateTold(c).map((t) => (
            <div key={t.key} className="text-[11px] text-slate-500">
              {t.text}
            </div>
          ))}
          {ltl && c.gateInAt && <Line k="Gate-in" v={businessDateTime(c.gateInAt)} />}
          {windowText(c.delivery) && <Line k="Delivery window" v={windowText(c.delivery)} />}
          {ltl ? (
            <Line k="Last mile" v={`${c.selfDelivered ? "Brought by the customer · " : ""}${c.lastMile === "PARTNER" ? TERMS.partnerNetwork : `Own ${TERMS.deliveryRun.toLowerCase()}`}`} />
          ) : (
            <Line k={TERMS.haulier} v={trip ? `${trip.haulierName}${trip.tractorPlate ? ` · ${trip.tractorPlate}` : ""}` : "No trip yet"} tone={trip ? "" : "text-amber-700"} />
          )}
        </div>
      </SectionCard>
      <SectionCard title={`Load · ${ltl ? TERMS.ltl : TERMS.ftl}`} dense bodyClassName={BODY}>
        <div className="flex flex-col gap-0.5">
          <Line k="Colli" v={formatQty(l.pieces)} />
          <Line k={TERMS.palletPlaces} v={formatQty(l.palletPlaces)} />
          <Line k={TERMS.ldm} v={formatQty(l.ldm)} />
          <Line k="Weight" v={`${formatQty(l.weightKg)} kg${c.chargeableKg != null ? ` · chargeable ${formatQty(c.chargeableKg)} kg` : ""}`} />
          {l.cbm > 0 && <Line k="Volume" v={`${formatQty(l.cbm)} m³`} />}
          <Line
            k="Extras"
            v={
              [l.adr ? adrText(l) : "", l.nonStackable ? "non-stackable" : "", l.tailLift ? TERMS.tailLift.toLowerCase() : "", l.b2c ? "B2C" : ""]
                .filter(Boolean)
                .join(", ") || "None"
            }
            tone={l.adr ? "text-amber-700" : ""}
          />
        </div>
      </SectionCard>
      <SectionCard title="Money" dense bodyClassName={BODY}>
        <div className="flex flex-col gap-0.5">
          {c.internal ? (
            <Line k="Internal price" v={internalLine.text} tone={internalLine.notPriced ? "text-red-600" : ""} />
          ) : (
            <Line k={c.status === "CANCELLED" ? "Booking price (not charged)" : "Sell"} v={c.sell ? `${formatMoney(c.sell.total, c.sell.currency)}${c.sell.currency !== "CZK" ? ` (${formatMoney(c.sell.totalCzk, "CZK")})` : ""}` : "Not priced"} />
          )}
          {/* What the customer is charged on top of the booking's price (a return, a cancelled truck, delivery exceptions): in the margin too. */}
          {!c.internal && c.sell && sellOnTop(c) !== 0 && <Line k="Customer charges" v={`${sellOnTop(c) > 0 ? "+" : ""}${formatMoney(sellOnTop(c), "CZK")}`} />}
          {/* Cancelled: only what is charged all the same - its cancelled trucks and delivery exceptions (TRC-2870). */}
          {c.status === "CANCELLED" && !c.internal && <Line k="Charged to the customer" v={formatMoney(c.sellCzk ?? 0, "CZK")} />}
          <Line k={buyLabel(c)} v={buy.buy ?? (c.status === "CANCELLED" ? "Nothing to pay" : ltl ? "With the trips' shares" : "With the trip")} />
          {buy.haulierPrice && <Line k="Haulier price" v={buy.haulierPrice} />}
          <Line k="Margin" v={marginText(c)} tone={marginBlocks(c) ? "text-red-600" : c.belowFloor ? "text-amber-700" : "text-emerald-700"} />
        </div>
        {c.belowFloor && (
          <div className={`mt-2 rounded-md px-2.5 py-1.5 text-[12px] ${c.marginApproved ? "bg-amber-50 text-amber-800" : "bg-red-50 text-red-700"}`}>
            {c.marginApproved && c.marginApproval ? (
              <>
                Below the {TERMS.marginFloor.toLowerCase()} — approved by {c.marginApproval.byName} on {businessDateTime(c.marginApproval.at)} at {formatMoney(c.marginApproval.marginCzk, "CZK")}: “{c.marginApproval.reason}”
              </>
            ) : (
              <>
                {c.marginRefused && c.marginRefusal ? (
                  <>
                    <span className="font-semibold">Margin refused</span> by {c.marginRefusal.byName} on {businessDateTime(c.marginRefusal.at)}
                    {c.marginRefusal.marginCzk !== null && ` at ${formatMoney(c.marginRefusal.marginCzk, "CZK")}`}: “{c.marginRefusal.reason}”. Change the price, or ask again with a note.
                  </>
                ) : (
                  <>
                    <span className="font-semibold">Below the {TERMS.marginFloor.toLowerCase()}</span>
                    {c.marginFloorCzk !== null && ` (${formatMoney(c.marginFloorCzk, "CZK")} at this price)`} — needs a manager&apos;s approval before the transport order goes out.
                  </>
                )}
                {c.marginApproval && ` The earlier approval at ${formatMoney(c.marginApproval.marginCzk, "CZK")} no longer covers it.`}
                <Tooltip title={approveMargin.allowed ? undefined : approveMargin.reason}>
                  <span className="mt-1.5 flex">
                    <button type="button" className={btnInline} disabled={!approveMargin.allowed} onClick={onApproveMargin}>
                      Answer the margin…
                    </button>
                  </span>
                </Tooltip>
                {/* Ready to bill is out of the work the managers' Approvals are read from: the button above still answers it. */}
                {c.status !== "CANCELLED" && c.status !== "READY_TO_BILL" && <ManagerNote queue="margin" id={c.id} refused={c.marginRefused} />}
              </>
            )}
          </div>
        )}
      </SectionCard>
    </div>
  );
};
