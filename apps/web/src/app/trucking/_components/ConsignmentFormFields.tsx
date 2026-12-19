"use client";

import dayjs from "dayjs";
import { Checkbox, DatePicker, Input, Radio, Segmented, Select, TimePicker } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { useCustomerSites } from "@/hooks/useCustomerSites";
import { useHauliers, useTruckingSettings } from "@/hooks/useTrucking";
import type { ConsignmentScope } from "@/hooks/useTruckingConsignments";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { FIXED_LEVEL, LAST_MILE_OPTIONS, SCOPE_OPTIONS, fixedDeliveryTime, withFixedDelivery, withLoad, withStop, withWindowDay, type ConsignmentForm, type PriceSource } from "../_lib/consignmentForm";
import { CURRENCIES } from "../_lib/hauliers";
import { TERMS } from "../_lib/glossary";
import { ConsignmentLoadFields } from "./ConsignmentLoadFields";
import { ConsignmentStopFields } from "./ConsignmentStopFields";
import { HaulierOptionLabel } from "./HaulierOptionLabel";
import { HaulierRatingNote } from "./HaulierRatingNote";
import { bestFirst, pickable, pickName } from "../_lib/haulierRating";
import { TruckingField } from "./TruckingField";

interface ConsignmentFormFieldsProps {
  form: ConsignmentForm;
  onChange: (form: ConsignmentForm) => void;
  /** After the pick-up only references and notes change. */
  limited?: boolean;
  /**
   * The job's department when it is another department's (billed internally): no sell price is asked - the server
   * prices the consignment from the Internal tariff (Owl Council 3, D20). null/absent for a Road job.
   */
  internalDepartment?: string | null;
  /** The sell price may be given although the rest is `limited`: a Road consignment with no customer price after the pick-up (D20). */
  priceOpen?: boolean;
  /** The goods value may be given although the rest is `limited`: one still missing after the pick-up */
  valueOpen?: boolean;
}

// The fields of a consignment, shared by Create and Edit: service level and pick-up date, both
// stops (the customer's sites offered), the load and where the sell price comes from.
export const ConsignmentFormFields = ({ form, onChange, limited = false, internalDepartment = null, priceOpen = false, valueOpen = false }: ConsignmentFormFieldsProps) => {
  const priceLocked = limited && !priceOpen;
  const { settings } = useTruckingSettings();
  const { sites } = useCustomerSites(form.customerId ?? "");
  const { hauliers } = useHauliers();
  const ltl = form.scope === "LTL";
  // Blocked and "Not in use" hauliers are not offered; the one already chosen stays visible, marked so. Picked by
  // name, so best first, with the stars (Council Outlay 7, step 5; Council Review 5, R7).
  const chosen = form.partnerHaulierCustomerId;
  const partners = bestFirst(pickable(hauliers.filter((h) => h.status !== "blocked" || h.customerId === chosen), chosen));
  const chosenPartner = chosen ? hauliers.find((h) => h.customerId === chosen) : undefined;
  const set = <K extends keyof ConsignmentForm>(key: K, value: ConsignmentForm[K]) => onChange({ ...form, [key]: value });

  const levels = (settings?.serviceLevels ?? []).filter((l) => l.active || l.code === form.serviceLevel);
  // Express fixed date: the day agreed with the customer is asked here and is the promised date (User Council Q13).
  const fixed = form.serviceLevel === FIXED_LEVEL;
  const byTime = fixedDeliveryTime(form);
  const priceOptions: { value: PriceSource; label: string; disabled?: boolean }[] = [
    { value: "TARIFF", label: "From the tariff" },
    { value: "QUOTE", label: form.quoteNumber ? `From quote ${form.quoteNumber}` : "From the quote", disabled: !form.quoteNumber },
    { value: "MANUAL", label: "Agreed price" },
  ];

  return (
    <div className="flex flex-col gap-4">
      <fieldset className="m-0 flex min-w-0 flex-col gap-3 rounded-xl border border-slate-200 p-3">
        <legend className={`px-1 ${LABEL_TEXT}`}>Scope</legend>
        <Segmented<ConsignmentScope> block aria-label="Scope" disabled={limited} options={SCOPE_OPTIONS} value={form.scope} onChange={(scope) => set("scope", scope)} />
        {ltl && (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_1fr_1.2fr] lg:items-end">
            <Checkbox disabled={limited} checked={form.selfDelivered} onChange={(e) => set("selfDelivered", e.target.checked)}>
              Customer brings goods to our warehouse
            </Checkbox>
            <TruckingField label="Last mile">
              <Radio.Group aria-label="Last mile" disabled={limited} value={form.lastMile} options={LAST_MILE_OPTIONS} onChange={(e) => set("lastMile", e.target.value)} />
            </TruckingField>
            {form.lastMile === "PARTNER" && (
              <TruckingField label={`${TERMS.partnerNetwork} haulier`} hint="Delivers in its region; priced per consignment from its buy tariff">
                <Select
                  showSearch
                  allowClear
                  aria-label="Partner haulier"
                  optionFilterProp="label"
                  disabled={limited}
                  value={form.partnerHaulierCustomerId ?? undefined}
                  options={partners.map((h) => ({ value: h.customerId, label: `${pickName(h)}${h.status === "warning" ? " (warning)" : ""}`, rating: h.rating }))}
                  optionRender={(o) => <HaulierOptionLabel label={o.label} rating={o.data.rating} />}
                  onChange={(id) => set("partnerHaulierCustomerId", id ?? null)}
                />
                {/* A warning only: a 0-star partner is confirmed when its delivery is set ("Set partner…"). */}
                <HaulierRatingNote customerId={chosen} rating={chosenPartner?.rating} reason={chosenPartner?.ratingReason} />
              </TruckingField>
            )}
          </div>
        )}
        {ltl && (
          <p className={`m-0 ${HINT}`}>
            Goes through our warehouse: {form.selfDelivered ? "the customer brings it" : `a ${TERMS.pickupRun.toLowerCase()} collects it`}, the warehouse confirms the gate-in (the promised date counts from it), then{" "}
            {form.lastMile === "PARTNER" ? `the partner delivers it (a ${TERMS.lineHaul.toLowerCase()} takes it to the partner's depot when needed)` : `our ${TERMS.deliveryRun.toLowerCase()} delivers it`}. Legs are planned on the Planning tab.
          </p>
        )}
      </fieldset>

      <div className={`grid grid-cols-1 gap-3 ${fixed ? "sm:grid-cols-5" : "sm:grid-cols-3"}`}>
        <TruckingField label={TERMS.serviceLevel} hint={ltl ? `${TERMS.ltl}: counted from the warehouse gate-in` : `${TERMS.ftl}: counted from the planned pick-up`}>
          <Select
            aria-label={TERMS.serviceLevel}
            disabled={limited}
            value={form.serviceLevel ?? undefined}
            options={levels.map((l) => ({ value: l.code, label: l.label }))}
            onChange={(code) => set("serviceLevel", code)}
          />
        </TruckingField>
        <TruckingField label="Planned pick-up">
          <DatePicker
            aria-label="Planned pick-up date"
            className="w-full"
            format="DD.MM.YYYY"
            allowClear={false}
            disabled={limited}
            value={form.pickupDate ? dayjs(form.pickupDate) : null}
            // The pick-up's time window is on this day: it moves with it.
            onChange={(d) => d && onChange({ ...form, pickupDate: d.format("YYYY-MM-DD"), pickup: withWindowDay(form.pickup, d.format("YYYY-MM-DD")) })}
          />
        </TruckingField>
        <TruckingField label="Pick-up time" hint={`Empty = before the ${TERMS.cutoff.toLowerCase()}`}>
          <TimePicker
            aria-label="Pick-up time"
            className="w-full"
            format="HH:mm"
            minuteStep={5}
            needConfirm={false}
            disabled={limited}
            value={form.pickupTime ? dayjs(`2000-01-01T${form.pickupTime}`) : null}
            onChange={(t) => set("pickupTime", t ? t.format("HH:mm") : null)}
          />
        </TruckingField>
        {fixed && (
          <TruckingField label="Fixed delivery date" hint="Agreed with the customer: the promised date">
            <DatePicker
              aria-label="Fixed delivery date"
              className="w-full"
              format="DD.MM.YYYY"
              disabled={limited}
              disabledDate={(d) => !!form.pickupDate && d.format("YYYY-MM-DD") < form.pickupDate}
              value={form.fixedDeliveryDate ? dayjs(form.fixedDeliveryDate) : null}
              onChange={(d) => onChange(withFixedDelivery(form, d ? d.format("YYYY-MM-DD") : null, byTime))}
            />
          </TruckingField>
        )}
        {/* A "by" time is a time-window delivery and is charged as one: the hint says it costs (mock council R22). */}
        {fixed && (
          <TruckingField label="Delivery by" hint="Optional; the end of the Delivery time window. Adds the Time window surcharge when the tariff has one">
            <TimePicker
              aria-label="Delivery by time"
              className="w-full"
              format="HH:mm"
              minuteStep={5}
              needConfirm={false}
              disabled={limited || !form.fixedDeliveryDate}
              value={byTime ? dayjs(`2000-01-01T${byTime}`) : null}
              onChange={(t) => onChange(withFixedDelivery(form, form.fixedDeliveryDate, t ? t.format("HH:mm") : null))}
            />
          </TruckingField>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <ConsignmentStopFields title="Pick-up" stop={form.pickup} sites={sites} limited={limited} day={form.pickupDate || null} onChange={(s) => onChange(withStop(form, "pickup", s, sites))} />
        <ConsignmentStopFields title="Delivery" stop={form.delivery} sites={sites} limited={limited} day={fixed ? form.fixedDeliveryDate : null} onChange={(s) => onChange(withStop(form, "delivery", s, sites))} />
      </div>

      <ConsignmentLoadFields load={form.load} disabled={limited} valueOpen={valueOpen} onChange={(l) => onChange(withLoad(form, l))} />

      {internalDepartment !== null ? (
        <fieldset className="m-0 flex min-w-0 flex-col gap-3 rounded-xl border border-slate-200 p-3">
          <legend className={`px-1 ${LABEL_TEXT}`}>Internal price</legend>
          <p className={`m-0 ${HINT}`}>
            The job belongs to {internalDepartment || "another department"}: no customer price. The consignment is priced from the {TERMS.internalTariff.toLowerCase()} when it is saved, and the{" "}
            {TERMS.marginFloor.toLowerCase()} is checked on that price; it is charged to the department at the POD check, in the monthly {TERMS.internalStatement.toLowerCase()}. When the{" "}
            {TERMS.internalTariff.toLowerCase()} gives no price (it prices Czech pick-up and delivery postcodes only, on a service level), the consignment is still booked, without a price:
            Needs attention says so, no {TERMS.marginFloor.toLowerCase()} is checked, and the internal charge is &quot;Not priced&quot; at the POD check until a manager adds an{" "}
            {TERMS.internalTariff.toLowerCase()} and it is priced again.
          </p>
        </fieldset>
      ) : (
        <fieldset className="m-0 flex min-w-0 flex-col gap-3 rounded-xl border border-slate-200 p-3">
          <legend className={`px-1 ${LABEL_TEXT}`}>Sell price</legend>
          <Radio.Group aria-label="Sell price" disabled={priceLocked} value={form.priceSource} options={priceOptions} onChange={(e) => set("priceSource", e.target.value)} />
          {form.priceSource === "MANUAL" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[160px_100px_1fr]">
              <TruckingField label="Total">
                <DecimalInput aria-label="Agreed total" className="w-full" min={0} disabled={priceLocked} value={form.manualTotal} onChange={(v) => set("manualTotal", v)} />
              </TruckingField>
              <TruckingField label="Currency">
                <Select aria-label="Currency" disabled={priceLocked} value={form.manualCurrency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} onChange={(c) => set("manualCurrency", c)} />
              </TruckingField>
              <TruckingField label="Why not the tariff">
                <Input aria-label="Why not the tariff" disabled={priceLocked} maxLength={300} value={form.manualReason} onChange={(e) => set("manualReason", e.target.value)} />
              </TruckingField>
            </div>
          )}
          <p className={`m-0 ${HINT}`}>
            The price is stored with the consignment and written to the job&apos;s selling costs. Below the {TERMS.marginFloor.toLowerCase()} it can be saved, but the transport order waits for a manager&apos;s approval.
          </p>
        </fieldset>
      )}
    </div>
  );
};
