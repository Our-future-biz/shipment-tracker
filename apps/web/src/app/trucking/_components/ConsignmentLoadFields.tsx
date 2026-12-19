"use client";

import { Checkbox, Input, Select } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import type { LoadInput } from "@/hooks/useTruckingConsignments";
import { LABEL_TEXT } from "@/styles/ui";
import { TERMS } from "../_lib/glossary";
import { TruckingField } from "./TruckingField";

interface ConsignmentLoadFieldsProps {
  load: LoadInput;
  onChange: (load: LoadInput) => void;
  disabled?: boolean;
  /** The goods value may be given although the rest is locked: one still missing after the pick-up (Owl Council 4, K1). */
  valueOpen?: boolean;
}

const PACKING_GROUPS: LoadInput["adrPackingGroup"][] = ["", "I", "II", "III"];
type NumberKey = "pieces" | "palletPlaces" | "ldm" | "weightKg" | "cbm";
const MEASURES: { key: NumberKey; label: string; step: number }[] = [
  { key: "pieces", label: "Colli", step: 1 },
  { key: "palletPlaces", label: TERMS.palletPlaces, step: 1 },
  { key: "ldm", label: TERMS.ldm, step: 0.1 },
  { key: "weightKg", label: "Weight kg", step: 10 },
  { key: "cbm", label: "Volume m³", step: 0.1 },
];

// What a consignment carries: quantities, the extras the tariffs price (ADR, tail-lift, B2C,
// non-stackable) and the goods' description.
export const ConsignmentLoadFields = ({ load, onChange, disabled = false, valueOpen = false }: ConsignmentLoadFieldsProps) => {
  const valueDisabled = disabled && !valueOpen;
  const set = <K extends keyof LoadInput>(key: K, value: LoadInput[K]) => onChange({ ...load, [key]: value });
  // One or the other: a value typed takes the tick back, the tick empties the value.
  const onValue = (goodsValue: number | null) => onChange({ ...load, goodsValue, ...(goodsValue ? { goodsValueNotGiven: undefined } : {}) });
  const onNotGiven = (ticked: boolean) => onChange({ ...load, goodsValueNotGiven: ticked || undefined, ...(ticked ? { goodsValue: null } : {}) });
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-3 rounded-xl border border-slate-200 p-3">
      <legend className={`px-1 ${LABEL_TEXT}`}>Load</legend>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {/* The figure is selected on focus, so typing replaces the default: "3" typed into Pieces "1" made 13 (user council T14). */}
        {MEASURES.map((m) => (
          <TruckingField key={m.key} label={m.label}>
            <DecimalInput
              aria-label={m.label}
              className="w-full"
              min={0}
              step={m.step}
              disabled={disabled}
              value={load[m.key]}
              onFocus={(e) => e.target.select()}
              // The click that focused the field would put the caret back and drop the selection.
              onMouseUp={(e) => e.preventDefault()}
              onChange={(v) => set(m.key, v ?? 0)}
            />
          </TruckingField>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <Checkbox disabled={disabled} checked={load.adr} onChange={(e) => set("adr", e.target.checked)}>
          {TERMS.adr} (dangerous goods)
        </Checkbox>
        <Checkbox disabled={disabled} checked={load.nonStackable} onChange={(e) => set("nonStackable", e.target.checked)}>
          Non-stackable
        </Checkbox>
        <Checkbox disabled={disabled} checked={load.tailLift} onChange={(e) => set("tailLift", e.target.checked)}>
          {TERMS.tailLift} needed
        </Checkbox>
        <Checkbox disabled={disabled} checked={load.b2c} onChange={(e) => set("b2c", e.target.checked)}>
          {TERMS.b2cDelivery}
        </Checkbox>
      </div>
      {load.adr && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <TruckingField label="UN number">
            <Input aria-label="UN number" disabled={disabled} maxLength={4} inputMode="numeric" value={load.adrUn} onChange={(e) => set("adrUn", e.target.value.replace(/\D/g, ""))} />
          </TruckingField>
          <TruckingField label="Class">
            <Input aria-label="ADR class" disabled={disabled} value={load.adrClass} onChange={(e) => set("adrClass", e.target.value)} />
          </TruckingField>
          <TruckingField label="Packing group">
            <Select
              aria-label="Packing group"
              disabled={disabled}
              value={load.adrPackingGroup}
              options={PACKING_GROUPS.map((g) => ({ value: g, label: g || "None" }))}
              onChange={(g: LoadInput["adrPackingGroup"]) => set("adrPackingGroup", g)}
            />
          </TruckingField>
          {/* What the ADR transport document says (ADR 5.4.1, Owl Council 3, C3); the document itself is uploaded under Documents. */}
          <TruckingField label="Proper shipping name">
            <Input aria-label="Proper shipping name" disabled={disabled} maxLength={200} placeholder="e.g. PAINT" value={load.adrShippingName ?? ""} onChange={(e) => set("adrShippingName", e.target.value)} />
          </TruckingField>
          <TruckingField label="Tunnel code" hint="As on the ADR document, e.g. D/E; - for none">
            <Input aria-label="Tunnel code" disabled={disabled} maxLength={10} value={load.adrTunnelCode ?? ""} onChange={(e) => set("adrTunnelCode", e.target.value.toUpperCase())} />
          </TruckingField>
          <TruckingField label="Quantity">
            <Input aria-label="ADR quantity" disabled={disabled} maxLength={100} placeholder="e.g. 4 drums, 800 l" value={load.adrQuantity ?? ""} onChange={(e) => set("adrQuantity", e.target.value)} />
          </TruckingField>
          <p className="m-0 text-[12px] text-amber-700 sm:col-span-3">
            Dangerous goods go FTL only. The transport order goes out once the ADR transport document is uploaded (Documents), the haulier is approved as ADR-capable and the
            company&apos;s safety adviser is named in Settings.
          </p>
        </div>
      )}
      {/* What the goods are worth: held against the haulier's approved cargo cover (Owl Council 3, D25). */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <TruckingField group label="Goods value" hint="Checked against the haulier's cargo cover">
          <div className="flex gap-2">
            <DecimalInput
              aria-label="Goods value"
              className="w-full"
              min={0}
              step={10000}
              disabled={valueDisabled}
              value={load.goodsValue ?? null}
              onChange={(v) => onValue(v ?? null)}
            />
            <Select
              aria-label="Goods value currency"
              disabled={valueDisabled}
              value={load.goodsValueCurrency ?? "CZK"}
              options={[
                { value: "CZK", label: "CZK" },
                { value: "EUR", label: "EUR" },
              ]}
              onChange={(v: "CZK" | "EUR") => set("goodsValueCurrency", v)}
              className="w-[84px] shrink-0"
            />
          </div>
        </TruckingField>
        {/* Without one or the other no transport order goes out (Owl Council 4, K1); who ticked it is in the history. */}
        <Checkbox className="col-span-2 self-center sm:col-span-4" disabled={valueDisabled} checked={!!load.goodsValueNotGiven} onChange={(e) => onNotGiven(e.target.checked)}>
          The customer gave no goods value — the haulier&apos;s cover is then not checked
        </Checkbox>
      </div>
      <TruckingField label="Goods">
        <Input.TextArea aria-label="Goods description" disabled={disabled} autoSize={{ minRows: 1, maxRows: 3 }} value={load.description} onChange={(e) => set("description", e.target.value)} />
      </TruckingField>
    </fieldset>
  );
};
