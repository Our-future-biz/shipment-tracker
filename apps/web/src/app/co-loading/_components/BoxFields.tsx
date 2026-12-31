"use client";

import type { ReactNode } from "react";
import { AutoComplete, Input, Select } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { containerTypeOptions } from "@/lib/cargo";
import { LABEL_TEXT } from "@/styles/ui";

export interface BoxForm {
  vessel: string;
  voyage: string;
  pol: string;
  pod: string;
  hub: string;
  containerType: string;
  containerCount: number | null;
  cutoffDate: string | null;
  departureDate: string | null;
}

const CONTAINER_TYPE_GROUPS = containerTypeOptions("");

/** The fields of a box a handling agent proposes, as the agent gives them and as one of us corrects them. `places`: what is offered to pick; any other is typed. */
export function BoxFields({ id, form, set, places }: { id: string; form: BoxForm; set: (more: Partial<BoxForm>) => void; places: (of: "pol" | "pod" | "hub") => string[] }) {
  const field = (of: string, label: string, input: ReactNode) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={`${id}-${of}`} className={LABEL_TEXT}>
        {label}
      </label>
      {input}
    </div>
  );
  const place = (of: "pol" | "pod" | "hub", label: string) => field(of, label, <AutoComplete id={`${id}-${of}`} value={form[of]} maxLength={50} options={places(of).map((value) => ({ value }))} onChange={(v: string) => set({ [of]: v })} />);
  const day = (of: "cutoffDate" | "departureDate", label: string) => field(of, label, <Input id={`${id}-${of}`} type="date" value={form[of] ?? ""} onChange={(e) => set({ [of]: e.target.value || null })} />);
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {field("vessel", "Vessel", <Input id={`${id}-vessel`} maxLength={100} placeholder="e.g. MSC Anna, or WEEK 44" value={form.vessel} onChange={(e) => set({ vessel: e.target.value })} />)}
      {field("voyage", "Voyage", <Input id={`${id}-voyage`} maxLength={40} placeholder="Not needed with a week" value={form.voyage} onChange={(e) => set({ voyage: e.target.value })} />)}
      {place("pol", "Port of Loading")}
      {place("pod", "Port of Discharge")}
      {place("hub", "HUB")}
      {field("type", "Container Type", <Select id={`${id}-type`} showSearch placeholder="e.g. 40' HC" options={CONTAINER_TYPE_GROUPS} value={form.containerType || undefined} onChange={(v) => set({ containerType: v })} />)}
      {field("count", "Containers", <DecimalInput id={`${id}-count`} className="!w-full" min={1} max={20} precision={0} value={form.containerCount} onChange={(v) => set({ containerCount: v })} />)}
      <span className="max-sm:hidden" />
      {day("cutoffDate", "Cut-off (optional)")}
      {day("departureDate", "Departure (optional)")}
    </div>
  );
}
