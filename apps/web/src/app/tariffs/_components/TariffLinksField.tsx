"use client";

import { Button, Input } from "antd";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { MAX_LINKS } from "../_lib/commonLayoutForm";
import { SubTitle } from "./TariffFormParts";

interface TariffLink {
  label: string;
  url: string;
}

interface TariffLinksFieldProps {
  value: TariffLink[];
  onChange: (value: TariffLink[]) => void;
  disabled: boolean;
}

/** The web links of a tariff, each with its label. */
export const TariffLinksField = ({ value, onChange, disabled }: TariffLinksFieldProps) => {
  const setLink = (i: number, patch: Partial<TariffLink>) => onChange(value.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="flex flex-col gap-2">
        <SubTitle>Links</SubTitle>
        {value.map((link, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_32px] gap-2 items-center">
            <Input aria-label={`Link ${i + 1} label`} placeholder="Surcharges" value={link.label} maxLength={200} disabled={disabled} onChange={(e) => setLink(i, { label: e.target.value })} />
            <Input aria-label={`Link ${i + 1} address`} placeholder="https://…" value={link.url} maxLength={2000} disabled={disabled} onChange={(e) => setLink(i, { url: e.target.value })} />
            <Button type="text" size="small" icon={<DeleteOutlined />} aria-label={`Remove link ${i + 1}`} disabled={disabled} onClick={() => onChange(value.filter((_, j) => j !== i))} />
          </div>
        ))}
        <div>
          <Button size="small" icon={<PlusOutlined />} disabled={disabled || value.length >= MAX_LINKS} onClick={() => onChange([...value, { label: "", url: "" }])}>
            Add link
          </Button>
        </div>
      </div>
    </div>
  );
};
