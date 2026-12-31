"use client";

import { useRef, type ReactNode } from "react";
import { Button, Checkbox, Input, InputNumber, Select } from "antd";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { DecimalInput } from "@/components/DecimalInput";
import { PACK_TYPE_OPTIONS } from "@/lib/cargo";
import { CURRENCIES } from "@/lib/enums";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { agentChargeOptions, CHARGE_NOTE_MAX, OTHER_CHARGE } from "../../_lib/agentMoney";
import { CHARGE_LABEL, CHARGES_MAX, emptyCharge, emptyPackage, PACKAGES_MAX, volumeFromPackages, withPackages, type BookingForm, type ChargeForm, type PackageForm } from "../../_lib/agentBooking";
import { AmountRead } from "../../_components/AmountRead";
import type { AmountField, useAmountsRead } from "../../_components/useAmountsRead";

// The cargo and the money of a handling agent's booking, as its form and the form of a change ask for them.

interface CargoFieldsProps {
  /** Starts the ids of the inputs. */
  id: string;
  form: BookingForm;
  edit: (more: Partial<BookingForm>) => void;
  read: ReturnType<typeof useAmountsRead>;
}

// The amounts, weights and volumes go no higher than the server keeps.
const AMOUNT_MAX = 99_999_999.99;
const KIND_OF_CHARGE = [
  { value: "revenue", label: "Revenue" },
  { value: "collectable", label: "Collectable" },
];

/** The figures of the form that may read two ways as they are typed. */
export const amountsOf = (form: BookingForm): Record<string, AmountField> => ({
  colli: { field: "colli", what: "Colli", value: form.colli, currency: "", places: 0 },
  weight: { field: "weight", what: "Weight", value: form.weightKg, currency: "kg", places: 1 },
  volume: { field: "volume", what: "Volume", value: form.volumeCbm, currency: "cbm", places: 3 },
  ...(form.kind === "routed" ? Object.fromEntries(form.charges.map((c) => [`charge-${c.key}`, { field: `charge-${c.key}`, what: CHARGE_LABEL[c.type], value: c.amount, currency: c.currency }])) : {}),
});

export function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={LABEL_TEXT}>
        {label}
      </label>
      {children}
    </div>
  );
}

export function FiguresFields({ id, form, edit, read }: CargoFieldsProps) {
  const amounts = amountsOf(form);
  const packed = form.packages.length > 0;
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <Field id={`${id}-colli`} label="Colli">
        <InputNumber<number> id={`${id}-colli`} className="!w-full" min={1} max={100_000} precision={0} disabled={packed} value={form.colli} onChange={(colli) => edit({ colli })} onInput={read.typing("colli")} onBlur={read.sayAll} />
        {packed ? <span className={HINT}>From the packages.</span> : <AmountRead said={read.notice(amounts.colli!)} />}
      </Field>
      <Field id={`${id}-weight`} label="Weight (kg)">
        <DecimalInput id={`${id}-weight`} className="!w-full" min={0} max={1_000_000} precision={1} value={form.weightKg} onChange={(weightKg) => edit({ weightKg })} onInput={read.typing("weight")} onBlur={read.sayAll} />
        <AmountRead said={read.notice(amounts.weight!)} />
      </Field>
      <Field id={`${id}-volume`} label="Volume (cbm)">
        <DecimalInput id={`${id}-volume`} className="!w-full" min={0} max={10_000} precision={3} disabled={volumeFromPackages(form)} value={form.volumeCbm} onChange={(volumeCbm) => edit({ volumeCbm })} onInput={read.typing("volume")} onBlur={read.sayAll} />
        {volumeFromPackages(form) ? <span className={HINT}>From the packages.</span> : <AmountRead said={read.notice(amounts.volume!)} />}
      </Field>
    </div>
  );
}

export function PackagesFields({ id, form, edit, read }: CargoFieldsProps) {
  const nextKey = useRef(PACKAGES_MAX);
  const set = (packages: PackageForm[]) => {
    // What was typed for them no longer counts: they are worked out from here on.
    if (form.packages.length === 0) read.reset();
    edit(withPackages(form, packages));
  };
  const change = (key: number, more: Partial<PackageForm>) => set(form.packages.map((p) => (p.key === key ? { ...p, ...more } : p)));
  const size = (p: PackageForm, of: "lengthCm" | "widthCm" | "heightCm", label: string) => (
    <DecimalInput aria-label={`${label} in cm`} placeholder={label} className="!w-full" min={0} max={5000} precision={1} value={p[of]} onChange={(v) => change(p.key, { [of]: v })} />
  );
  return (
    <div className="flex flex-col gap-2">
      <div className={LABEL_TEXT}>Packages (optional)</div>
      <p className={`${HINT} m-0`}>One line for each size, in cm for one piece. With every size given, the volume is worked out.</p>
      {form.packages.map((p) => (
        <div key={p.key} className="grid grid-cols-[80px_1fr_84px_84px_84px_auto_32px] items-center gap-2 max-sm:grid-cols-3">
          <InputNumber<number> aria-label="Pieces" placeholder="Pieces" className="!w-full" min={1} max={100_000} precision={0} value={p.pieces} onChange={(pieces) => change(p.key, { pieces })} />
          <Select aria-label="Package type" placeholder="Package type" allowClear className="max-sm:col-span-2" value={p.packageType || undefined} onChange={(v?: string) => change(p.key, { packageType: v ?? "" })} options={PACK_TYPE_OPTIONS} />
          {size(p, "lengthCm", "Length")}
          {size(p, "widthCm", "Width")}
          {size(p, "heightCm", "Height")}
          <Checkbox className="max-sm:col-span-2" checked={p.notStackable} onChange={(e) => change(p.key, { notStackable: e.target.checked })}>
            Not stackable
          </Checkbox>
          <Button type="text" icon={<DeleteOutlined />} aria-label="Remove these packages" onClick={() => set(form.packages.filter((x) => x.key !== p.key))} />
        </div>
      ))}
      <Button id={`${id}-add-packages`} className="self-start" icon={<PlusOutlined />} disabled={form.packages.length >= PACKAGES_MAX} onClick={() => set([...form.packages, { ...emptyPackage(nextKey.current++), pieces: form.packages.length === 0 ? form.colli : null }])}>
        Add packages
      </Button>
    </div>
  );
}

export function ChargesFields({ form, edit, read }: CargoFieldsProps) {
  const nextKey = useRef(CHARGES_MAX);
  const amounts = amountsOf(form);
  const set = (key: number, more: Partial<ChargeForm>) => edit({ charges: form.charges.map((c) => (c.key === key ? { ...c, ...more } : c)) });
  return (
    <div className="flex flex-col gap-2">
      <div className={LABEL_TEXT}>Revenue and collectables</div>
      <p className={`${HINT} m-0`}>Revenue: what you pay us. Collectable: what we collect from the consignee for you.</p>
      {form.charges.map((c) => (
        <div key={c.key} className="grid grid-cols-[116px_minmax(0,1.3fr)_minmax(0,1fr)_116px_84px_32px] items-center gap-2 max-sm:grid-cols-2">
          <Select aria-label="Revenue or collectable" value={c.type} onChange={(type) => set(c.key, { type })} options={KIND_OF_CHARGE} />
          <Select
            aria-label="Charge"
            className="max-sm:order-first max-sm:col-span-2"
            showSearch
            optionFilterProp="label"
            popupMatchSelectWidth={320}
            placeholder={c.worded ? "Pick a charge (optional)" : "Pick a charge"}
            value={c.code || undefined}
            onChange={(code: string) => set(c.key, { code })}
            options={agentChargeOptions(c.code)}
          />
          <Input aria-label="Note" className="max-sm:order-first max-sm:col-span-2" placeholder={c.code === OTHER_CHARGE ? "What it is for" : "Note (optional)"} maxLength={c.worded ? 200 : CHARGE_NOTE_MAX} value={c.what} onChange={(e) => set(c.key, { what: e.target.value })} />
          <DecimalInput aria-label="Amount" placeholder="Amount" className="!w-full" min={0} max={AMOUNT_MAX} precision={2} value={c.amount} onChange={(amount) => set(c.key, { amount })} onInput={read.typing(`charge-${c.key}`)} onBlur={read.sayAll} />
          <Select aria-label="Currency" value={c.currency} onChange={(currency) => set(c.key, { currency })} options={CURRENCIES.map((v) => ({ value: v, label: v }))} />
          <Button type="text" icon={<DeleteOutlined />} aria-label="Remove this amount" disabled={form.charges.length === 1} onClick={() => edit({ charges: form.charges.filter((x) => x.key !== c.key) })} />
          <AmountRead said={read.notice(amounts[`charge-${c.key}`]!)} />
        </div>
      ))}
      <Button className="self-start" icon={<PlusOutlined />} disabled={form.charges.length >= CHARGES_MAX} onClick={() => edit({ charges: [...form.charges, emptyCharge(nextKey.current++, "collectable")] })}>
        Add amount
      </Button>
    </div>
  );
}
