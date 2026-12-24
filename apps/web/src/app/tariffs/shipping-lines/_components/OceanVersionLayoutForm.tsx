"use client";

import { Button, Checkbox, Input, Select, Tooltip } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import type { OceanLayout } from "@/hooks/useOceanTariffs";
import type { interfaces } from "@/lib/api/client";
import { sheetColumnOptions } from "../../_lib/railLayoutForm";
import { ConditionsField, DayField, Field, SubTitle, TypedList } from "../../_components/TariffFormParts";
import {
  BASIS_OPTIONS,
  CHARGE_OPTIONS,
  CONDITION_OPTIONS,
  EQUIPMENT_KIND_OPTIONS,
  MAX_SURCHARGES,
  MAX_TABLES,
  codesText,
  newPriceColumn,
  newSurcharge,
  newTable,
  parseCodes,
  parsePortCodes,
  portCodesText,
  withoutTable,
} from "../../_lib/oceanLayoutForm";
import { OCEAN_EQUIPMENT } from "../../_lib/oceanTariffs";
import { SheetRowInput } from "../../_components/SheetRowInput";
import { TariffLinksField } from "../../_components/TariffLinksField";
import { HINT, LABEL_TEXT } from "@/styles/ui";

type Table = interfaces.OceanTable;
type PriceColumn = interfaces.OceanPriceColumn;
type Surcharge = interfaces.OceanSurcharge;

const NONE = "";
const EQUIPMENT_OPTIONS = OCEAN_EQUIPMENT.map((e) => ({ value: e.value, label: e.label }));

interface OceanVersionLayoutFormProps {
  form: OceanLayout;
  onChange: (form: OceanLayout) => void;
  /** The first rows of every sheet of the file */
  preview: interfaces.SheetPreview[];
  disabled: boolean;
}

// The controls of a shipping line draft's layout: the tariff's facts, its rate tables with their
// port, currency and price columns, what the file's port codes stand for, the surcharges and the
// terms. Every change goes to `onChange` as a whole new layout.
export const OceanVersionLayoutForm = ({ form, onChange, preview, disabled }: OceanVersionLayoutFormProps) => {
  const sheetNames = preview.map((p) => p.name);
  const sheetOptions = sheetNames.map((n) => ({ value: n, label: n }));
  const tableOptions = form.tables.map((t, i) => ({ value: i, label: t.label || `Table ${i + 1}` }));
  const set = <K extends keyof OceanLayout>(key: K, value: OceanLayout[K]) => onChange({ ...form, [key]: value });
  const setTable = (i: number, patch: Partial<Table>) => set("tables", form.tables.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const setPrice = (i: number, k: number, patch: Partial<PriceColumn>) => setTable(i, { prices: form.tables[i]!.prices.map((p, j) => (j === k ? { ...p, ...patch } : p)) });
  const setSurcharge = (i: number, patch: Partial<Surcharge>) => set("surcharges", form.surcharges.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  return (
    <div className="flex flex-col gap-4">
      <SubTitle>Tariff</SubTitle>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr] gap-3">
        <Field label="Name the AI suggests" hint="A new tariff is named so; rename a tariff on its shipping line's page.">
          <Input aria-label="Name" value={form.name} maxLength={200} disabled={disabled} onChange={(e) => set("name", e.target.value)} />
        </Field>
        <DayField label="Valid from" value={form.validFrom} disabled={disabled} onChange={(v) => set("validFrom", v)} />
        <DayField label="Valid to" value={form.validTo} disabled={disabled} onChange={(v) => set("validTo", v)} />
      </div>

      <SubTitle>Rate tables</SubTitle>
      {form.tables.map((t, i) => {
        const columns = sheetColumnOptions(preview, t.sheet, t.headerRow, [t.pol, t.pod, t.via, t.currency, t.note, ...t.prices.map((p) => p.column)]);
        const optional = [{ value: NONE, label: "None" }, ...columns];
        const name = `Table ${i + 1}`;
        return (
          <div key={i} className="rounded-lg border border-slate-200 p-3 flex flex-col gap-3">
            <div className="grid grid-cols-2 lg:grid-cols-[1.6fr_1.2fr_repeat(3,110px)_32px] gap-3 items-end">
              <Field label="Table">
                <Input aria-label={`${name} name`} placeholder="Far East direct calls" value={t.label} maxLength={100} disabled={disabled} onChange={(e) => setTable(i, { label: e.target.value })} />
              </Field>
              <Field label="Sheet">
                <Select aria-label={`${name} sheet`} value={t.sheet} disabled={disabled} options={sheetOptions} onChange={(v: string) => setTable(i, { sheet: v })} />
              </Field>
              <Field label="Headings row">
                <SheetRowInput label={`${name} headings row`} value={t.headerRow} disabled={disabled} onChange={(v) => v != null && setTable(i, { headerRow: v })} />
              </Field>
              <Field label="First rate row">
                <SheetRowInput label={`${name} first rate row`} value={t.firstDataRow} disabled={disabled} onChange={(v) => v != null && setTable(i, { firstDataRow: v })} />
              </Field>
              <Field label="Last rate row">
                <SheetRowInput label={`${name} last rate row`} value={t.lastDataRow} placeholder="to the end" disabled={disabled} onChange={(v) => setTable(i, { lastDataRow: v })} />
              </Field>
              <Tooltip title="Remove this table">
                <Button type="text" size="small" icon={<DeleteOutlined />} aria-label={`Remove ${name.toLowerCase()}`} disabled={disabled || form.tables.length === 1} onClick={() => onChange(withoutTable(form, i))} />
              </Tooltip>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <Field label="Port of Loading column" hint="None when every row has the same Ports of Loading">
                <Select
                  aria-label={`${name} Port of Loading column`}
                  value={t.pol ?? NONE}
                  disabled={disabled}
                  options={optional}
                  showSearch
                  optionFilterProp="label"
                  // What was typed stays for a change of mind; it is not sent while a column is chosen (cleanOceanLayout).
                  onChange={(v: string) => setTable(i, v ? { pol: v } : { pol: null, polFixed: t.polFixed ?? "" })}
                />
              </Field>
              {!t.pol && (
                <Field label="Ports of Loading" hint="As the tariff writes them, e.g. Hamburg; Bremerhaven">
                  <Input aria-label={`${name} Ports of Loading`} value={t.polFixed ?? ""} maxLength={500} disabled={disabled} onChange={(e) => setTable(i, { polFixed: e.target.value })} />
                </Field>
              )}
              <Field label="Port of Discharge column">
                <Select aria-label={`${name} Port of Discharge column`} value={t.pod || undefined} placeholder="Column" disabled={disabled} options={columns} showSearch optionFilterProp="label" onChange={(v: string) => setTable(i, { pod: v })} />
              </Field>
              <Field label="Via column" hint="The transshipment port(s)">
                <Select aria-label={`${name} via column`} value={t.via ?? NONE} disabled={disabled} options={optional} showSearch optionFilterProp="label" onChange={(v: string) => setTable(i, { via: v || null })} />
              </Field>
              <Field label="Currency column" hint="None when every row has the same currency">
                <Select
                  aria-label={`${name} currency column`}
                  value={t.currency ?? NONE}
                  disabled={disabled}
                  options={optional}
                  showSearch
                  optionFilterProp="label"
                  onChange={(v: string) => setTable(i, v ? { currency: v } : { currency: null, currencyFixed: t.currencyFixed ?? "USD" })}
                />
              </Field>
              {!t.currency && (
                <Field label="Currency">
                  <Input aria-label={`${name} currency`} value={t.currencyFixed ?? ""} maxLength={3} disabled={disabled} onChange={(e) => setTable(i, { currencyFixed: e.target.value.toUpperCase() })} />
                </Field>
              )}
              <Field label="Note column" hint="Remarks such as No DG acceptance">
                <Select aria-label={`${name} note column`} value={t.note ?? NONE} disabled={disabled} options={optional} showSearch optionFilterProp="label" onChange={(v: string) => setTable(i, { note: v || null })} />
              </Field>
              <Field label="Port of Discharge countries" hint="To tell ports of one name apart, e.g. CN, HK; empty for any">
                <TypedList value={t.podCountries} format={codesText} parse={parseCodes} onChange={(podCountries) => setTable(i, { podCountries })} label={`${name} Port of Discharge countries`} placeholder="CN, HK" disabled={disabled} />
              </Field>
            </div>
            <div className="flex flex-col gap-2">
              <div className={LABEL_TEXT}>Price columns</div>
              {t.prices.map((p, k) => (
                <div key={k} className="grid grid-cols-[minmax(0,1fr)_110px_32px] sm:grid-cols-[minmax(0,1.4fr)_120px_minmax(0,1fr)_32px] gap-2 items-center">
                  <Select
                    aria-label={`${name} price ${k + 1} column`}
                    size="small"
                    value={p.column || undefined}
                    placeholder="Column"
                    disabled={disabled}
                    options={columns}
                    showSearch
                    optionFilterProp="label"
                    onChange={(v: string) => setPrice(i, k, { column: v })}
                  />
                  <Select
                    aria-label={`${name} price ${k + 1} container`}
                    size="small"
                    value={p.equipment}
                    disabled={disabled}
                    options={EQUIPMENT_OPTIONS}
                    onChange={(v: interfaces.OceanEquipment) => setPrice(i, k, { equipment: v })}
                  />
                  <Input className="order-last col-span-full sm:order-none sm:col-span-1" aria-label={`${name} price ${k + 1} heading`} size="small" placeholder="Heading, e.g. 40' HQ" value={p.label} maxLength={100} disabled={disabled} onChange={(e) => setPrice(i, k, { label: e.target.value })} />
                  <Button
                    type="text"
                    size="small"
                    icon={<DeleteOutlined />}
                    aria-label={`Remove price ${k + 1} of ${name.toLowerCase()}`}
                    disabled={disabled}
                    onClick={() => setTable(i, { prices: t.prices.filter((_, j) => j !== k) })}
                  />
                </div>
              ))}
              <div>
                <Button size="small" icon={<PlusOutlined />} disabled={disabled || t.prices.length >= OCEAN_EQUIPMENT.length} onClick={() => setTable(i, { prices: [...t.prices, newPriceColumn(t)] })}>
                  Add price column
                </Button>
              </div>
            </div>
          </div>
        );
      })}
      <div>
        <Button size="small" icon={<PlusOutlined />} disabled={disabled || form.tables.length >= MAX_TABLES} onClick={() => set("tables", [...form.tables, newTable(form, sheetNames[0] ?? "")])}>
          Add rate table
        </Button>
      </div>

      <SubTitle>Port codes</SubTitle>
      <Field label="What the file's port codes and names stand for" hint="One per line: the code or name as the file writes it, then its UN/LOCODE, e.g. HAM = DEHAM">
        <TypedList value={form.portCodes} format={portCodesText} parse={parsePortCodes} onChange={(portCodes) => set("portCodes", portCodes)} label="Port codes" placeholder="HAM = DEHAM" disabled={disabled} multiline />
      </Field>

      <SubTitle>Surcharges</SubTitle>
      <div className="flex flex-col gap-2">
        {form.surcharges.map((s, i) => {
          const name = `Surcharge ${i + 1}`;
          return (
            <div key={i} className="rounded-lg border border-slate-200 p-3 flex flex-col gap-2">
              <div className="grid grid-cols-2 lg:grid-cols-[100px_1.6fr_120px_80px_140px_160px_32px] gap-2 items-end">
                <Field label="Code">
                  <Input aria-label={`${name} code`} size="small" placeholder="EBS" value={s.code} maxLength={20} disabled={disabled} onChange={(e) => setSurcharge(i, { code: e.target.value.toUpperCase() })} />
                </Field>
                <Field label="Name">
                  <Input aria-label={`${name} name`} size="small" placeholder="Emergency Bunker Surcharge" value={s.name} maxLength={200} disabled={disabled} onChange={(e) => setSurcharge(i, { name: e.target.value })} />
                </Field>
                <Field label="Amount">
                  <DecimalInput aria-label={`${name} amount`} size="small" min={0} placeholder="0" value={Number.isNaN(s.amount) ? null : s.amount} disabled={disabled} onChange={(v) => setSurcharge(i, { amount: v ?? Number.NaN })} className="!w-full" />
                </Field>
                <Field label="Currency">
                  <Input aria-label={`${name} currency`} size="small" value={s.currency} maxLength={3} disabled={disabled} onChange={(e) => setSurcharge(i, { currency: e.target.value.toUpperCase() })} />
                </Field>
                <Field label="Basis">
                  <Select aria-label={`${name} basis`} size="small" value={s.basis} disabled={disabled} options={BASIS_OPTIONS} popupMatchSelectWidth={false} onChange={(v: interfaces.OceanSurchargeBasis) => setSurcharge(i, { basis: v })} />
                </Field>
                <Field label="Quote charge">
                  <Select aria-label={`${name} quote charge`} size="small" value={s.charge} disabled={disabled} options={CHARGE_OPTIONS} popupMatchSelectWidth={false} onChange={(v: interfaces.OceanSurchargeCharge) => setSurcharge(i, { charge: v })} />
                </Field>
                <Tooltip title="Remove this surcharge">
                  <Button type="text" size="small" icon={<DeleteOutlined />} aria-label={`Remove ${name.toLowerCase()}`} disabled={disabled} onClick={() => set("surcharges", form.surcharges.filter((_, j) => j !== i))} />
                </Tooltip>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-[200px_160px_1fr] gap-3 items-start">
                <Field label="When">
                  <Select aria-label={`${name} when`} size="small" value={s.condition} disabled={disabled} options={CONDITION_OPTIONS} popupMatchSelectWidth={false} onChange={(v: interfaces.OceanSurchargeCondition) => setSurcharge(i, { condition: v })} />
                </Field>
                <fieldset className="m-0 p-0 border-0 flex flex-col gap-1 min-w-0">
                  <legend className={`${LABEL_TEXT} mb-1 p-0`}>Containers</legend>
                  <Checkbox.Group aria-label={`${name} containers`} options={EQUIPMENT_KIND_OPTIONS} value={s.equipment} disabled={disabled} onChange={(equipment) => setSurcharge(i, { equipment })} />
                  <span className={HINT}>None ticked: both</span>
                </fieldset>
                <fieldset className="m-0 p-0 border-0 flex flex-col gap-1 min-w-0">
                  <legend className={`${LABEL_TEXT} mb-1 p-0`}>Rate tables</legend>
                  <Checkbox.Group aria-label={`${name} rate tables`} options={tableOptions} value={s.tables} disabled={disabled} onChange={(tables) => setSurcharge(i, { tables: [...tables].sort((a, b) => a - b) })} />
                  <span className={HINT}>None ticked: every table</span>
                </fieldset>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <Field label="Only for Port of Discharge countries">
                  <TypedList value={s.countries} format={codesText} parse={parseCodes} onChange={(countries) => setSurcharge(i, { countries })} label={`${name} countries`} placeholder="any" size="small" disabled={disabled} />
                </Field>
                <Field label="Except Port of Discharge countries">
                  <TypedList value={s.exceptCountries} format={codesText} parse={parseCodes} onChange={(exceptCountries) => setSurcharge(i, { exceptCountries })} label={`${name} except countries`} placeholder="none" size="small" disabled={disabled} />
                </Field>
                <Field label="Only for Ports of Discharge" hint="UN/LOCODEs, e.g. NGAPP, NGLOS">
                  <TypedList value={s.ports} format={codesText} parse={parseCodes} onChange={(ports) => setSurcharge(i, { ports })} label={`${name} Ports of Discharge`} placeholder="any" size="small" disabled={disabled} />
                </Field>
                <Field label="Except Ports of Discharge">
                  <TypedList value={s.exceptPorts} format={codesText} parse={parseCodes} onChange={(exceptPorts) => setSurcharge(i, { exceptPorts })} label={`${name} except Ports of Discharge`} placeholder="none" size="small" disabled={disabled} />
                </Field>
              </div>
            </div>
          );
        })}
        <div>
          <Button size="small" icon={<PlusOutlined />} disabled={disabled || form.surcharges.length >= MAX_SURCHARGES} onClick={() => set("surcharges", [...form.surcharges, newSurcharge()])}>
            Add surcharge
          </Button>
        </div>
      </div>

      <TariffLinksField value={form.links} onChange={(links) => set("links", links)} disabled={disabled} />

      <ConditionsField value={form.conditions} onChange={(v) => set("conditions", v)} hint="One per line: what the rates include and the tariff's terms." disabled={disabled} />
    </div>
  );
};
