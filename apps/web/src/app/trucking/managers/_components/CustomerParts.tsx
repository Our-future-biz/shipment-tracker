import { Select } from "antd";
import type { TruckingCockpitCustomer } from "@/hooks/useTruckingManagersCockpit";
import { LABEL_TEXT, LINK } from "@/styles/ui";
import { customerFigures, customerOptions, worstCustomers } from "../_lib/customers";

// The Cockpit by customer (Owl Council 4, K18): a choice beside FTL / LTL, and whose week is going wrong.

interface CustomerSelectProps {
  customers: readonly TruckingCockpitCustomer[];
  value: string | null;
  onChange: (id: string | null) => void;
}

export function CustomerSelect({ customers, value, onChange }: CustomerSelectProps) {
  return (
    <Select
      aria-label="Customer"
      placeholder="Every customer"
      showSearch
      allowClear
      optionFilterProp="label"
      value={value ?? undefined}
      options={customerOptions(customers, value)}
      onChange={(id?: string) => onChange(id ?? null)}
      popupMatchSelectWidth={false}
      className="w-[260px] max-w-full"
    />
  );
}

/** The five customers with the most URGENT rows; a name narrows the page to it. Nothing while nobody has one. */
export function WorstCustomers({ customers, onPick }: { customers: readonly TruckingCockpitCustomer[]; onPick: (id: string) => void }) {
  const worst = worstCustomers(customers);
  if (!worst.length) return null;
  return (
    <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-xs text-slate-700">
      <span className={LABEL_TEXT}>Customers with the most URGENT rows</span>
      {worst.map((c) => (
        <button key={c.id} type="button" title={`${customerFigures(c)}. Show only this customer`} onClick={() => onPick(c.id)} className={`cursor-pointer border-none bg-transparent p-0 text-left text-xs ${LINK}`}>
          {c.name} <b className="tabular-nums text-red-600">{c.urgent}</b>
        </button>
      ))}
    </div>
  );
}
