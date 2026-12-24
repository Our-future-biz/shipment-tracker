"use client";

import { Button, Input, Select, Tooltip } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import type { CollectionLayout } from "@/hooks/useCollectionTariffs";
import type { interfaces } from "@/lib/api/client";
import { sheetColumnOptions } from "../../_lib/railLayoutForm";
import { ConditionsField, DayField, Field, SubTitle, TypedList } from "../../_components/TariffFormParts";
import { MAX_MATRICES, MAX_SURCHARGES, MAX_ZONES, SURCHARGE_KIND_OPTIONS, ZONE_BY_OPTIONS, countryCodesText, newMatrix, newSurcharge, newZone, parseCountryCodes, withZoneBy } from "../../_lib/collectionLayoutForm";
import { SheetRowInput } from "../../_components/SheetRowInput";
import { TariffLinksField } from "../../_components/TariffLinksField";
import { LABEL_TEXT } from "@/styles/ui";

type Matrix = interfaces.CollectionMatrix;
type Zone = interfaces.CollectionZone;
type Surcharge = interfaces.CollectionSurcharge;

const NONE = "";

interface ListFieldsProps<T> {
  value: T;
  onChange: (value: T) => void;
  /** The first rows of every sheet of the file */
  preview: interfaces.SheetPreview[];
  sheetOptions: { value: string; label: string }[];
  disabled: boolean;
}

// The postcode → region list: the sheet and rows, and the columns of the postcode, region, country and place.
const RegionListFields = ({ value: regions, onChange, preview, sheetOptions, disabled }: ListFieldsProps<interfaces.CollectionRegionTable>) => {
  const columns = sheetColumnOptions(preview, regions.sheet, Math.max(1, regions.firstDataRow - 1), [regions.postcode, regions.region, regions.country, regions.place]);
  const setRegions = (patch: Partial<interfaces.CollectionRegionTable>) => onChange({ ...regions, ...patch });
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Field label="Sheet">
        <Select aria-label="Region list sheet" value={regions.sheet} disabled={disabled} options={sheetOptions} onChange={(v: string) => setRegions({ sheet: v })} />
      </Field>
      <Field label="First row">
        <SheetRowInput label="Region list first row" value={regions.firstDataRow} disabled={disabled} onChange={(v) => v != null && setRegions({ firstDataRow: v })} />
      </Field>
      <Field label="Last row">
        <SheetRowInput label="Region list last row" value={regions.lastDataRow} placeholder="to the end" disabled={disabled} onChange={(v) => setRegions({ lastDataRow: v })} />
      </Field>
      <Field label="Default country">
        <Input aria-label="Region list default country" value={regions.defaultCountry} maxLength={2} disabled={disabled} onChange={(e) => setRegions({ defaultCountry: e.target.value.toUpperCase() })} />
      </Field>
      <Field label="Postcode column">
        <Select aria-label="Postcode column" value={regions.postcode || undefined} placeholder="Column" disabled={disabled} options={columns} onChange={(v: string) => setRegions({ postcode: v })} />
      </Field>
      <Field label="Region column">
        <Select aria-label="Region column" value={regions.region || undefined} placeholder="Column" disabled={disabled} options={columns} onChange={(v: string) => setRegions({ region: v })} />
      </Field>
      <Field label="Country column">
        <Select aria-label="Country column" value={regions.country ?? NONE} disabled={disabled} options={[{ value: NONE, label: "None" }, ...columns]} onChange={(v: string) => setRegions({ country: v || null })} />
      </Field>
      <Field label="Place column">
        <Select aria-label="Place column" value={regions.place ?? NONE} disabled={disabled} options={[{ value: NONE, label: "None" }, ...columns]} onChange={(v: string) => setRegions({ place: v || null })} />
      </Field>
      <Field label="Country codes" hint="What the country column holds, e.g. 1=CZ, 2=SK; empty when it holds country codes">
        <TypedList
          value={regions.countryCodes}
          format={countryCodesText}
          parse={parseCountryCodes}
          onChange={(countryCodes) => setRegions({ countryCodes })}
          label="Country codes"
          placeholder="1=CZ, 2=SK"
          disabled={disabled}
        />
      </Field>
    </div>
  );
};

// The distance list: the sheet and rows, and the columns of both regions and the km.
const DistanceListFields = ({ value: distances, onChange, preview, sheetOptions, disabled }: ListFieldsProps<interfaces.CollectionDistanceTable>) => {
  const columns = sheetColumnOptions(preview, distances.sheet, Math.max(1, distances.firstDataRow - 1), [distances.fromRegion, distances.toRegion, distances.km]);
  const setDistances = (patch: Partial<interfaces.CollectionDistanceTable>) => onChange({ ...distances, ...patch });
  return (
    <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
      <Field label="Sheet">
        <Select aria-label="Distance list sheet" value={distances.sheet} disabled={disabled} options={sheetOptions} onChange={(v: string) => setDistances({ sheet: v })} />
      </Field>
      <Field label="First row">
        <SheetRowInput label="Distance list first row" value={distances.firstDataRow} disabled={disabled} onChange={(v) => v != null && setDistances({ firstDataRow: v })} />
      </Field>
      <Field label="Last row">
        <SheetRowInput label="Distance list last row" value={distances.lastDataRow} placeholder="to the end" disabled={disabled} onChange={(v) => setDistances({ lastDataRow: v })} />
      </Field>
      <Field label="From region column">
        <Select aria-label="From region column" value={distances.fromRegion || undefined} placeholder="Column" disabled={disabled} options={columns} onChange={(v: string) => setDistances({ fromRegion: v })} />
      </Field>
      <Field label="To region column">
        <Select aria-label="To region column" value={distances.toRegion || undefined} placeholder="Column" disabled={disabled} options={columns} onChange={(v: string) => setDistances({ toRegion: v })} />
      </Field>
      <Field label="km column">
        <Select aria-label="km column" value={distances.km || undefined} placeholder="Column" disabled={disabled} options={columns} onChange={(v: string) => setDistances({ km: v })} />
      </Field>
    </div>
  );
};

// The postcode areas: the sheet and rows, and the columns of the postcodes, zone and country.
const AreaListFields = ({ value: areas, onChange, preview, sheetOptions, disabled }: ListFieldsProps<interfaces.CollectionAreaTable>) => {
  const columns = sheetColumnOptions(preview, areas.sheet, Math.max(1, areas.firstDataRow - 1), [areas.postcodeFrom, areas.postcodeTo, areas.zone, areas.country]);
  const setAreas = (patch: Partial<interfaces.CollectionAreaTable>) => onChange({ ...areas, ...patch });
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Field label="Sheet">
        <Select aria-label="Areas sheet" value={areas.sheet} disabled={disabled} options={sheetOptions} onChange={(v: string) => setAreas({ sheet: v })} />
      </Field>
      <Field label="First row">
        <SheetRowInput label="Areas first row" value={areas.firstDataRow} disabled={disabled} onChange={(v) => v != null && setAreas({ firstDataRow: v })} />
      </Field>
      <Field label="Last row">
        <SheetRowInput label="Areas last row" value={areas.lastDataRow} placeholder="to the end" disabled={disabled} onChange={(v) => setAreas({ lastDataRow: v })} />
      </Field>
      <Field label="Default country">
        <Input aria-label="Areas default country" value={areas.defaultCountry} maxLength={2} disabled={disabled} onChange={(e) => setAreas({ defaultCountry: e.target.value.toUpperCase() })} />
      </Field>
      <Field label="Postcode (from) column" hint={'A postcode, or a prefix such as "1xxxx"'}>
        <Select aria-label="Postcode from column" value={areas.postcodeFrom || undefined} placeholder="Column" disabled={disabled} options={columns} onChange={(v: string) => setAreas({ postcodeFrom: v })} />
      </Field>
      <Field label="Postcode to column">
        <Select aria-label="Postcode to column" value={areas.postcodeTo ?? NONE} disabled={disabled} options={[{ value: NONE, label: "None" }, ...columns]} onChange={(v: string) => setAreas({ postcodeTo: v || null })} />
      </Field>
      <Field label="Zone column">
        <Select aria-label="Zone column" value={areas.zone || undefined} placeholder="Column" disabled={disabled} options={columns} onChange={(v: string) => setAreas({ zone: v })} />
      </Field>
      <Field label="Country column">
        <Select aria-label="Areas country column" value={areas.country ?? NONE} disabled={disabled} options={[{ value: NONE, label: "None" }, ...columns]} onChange={(v: string) => setAreas({ country: v || null })} />
      </Field>
    </div>
  );
};

interface CollectionVersionLayoutFormProps {
  form: CollectionLayout;
  onChange: (form: CollectionLayout) => void;
  /** The first rows of every sheet of the file */
  preview: interfaces.SheetPreview[];
  disabled: boolean;
}

// The controls of a collections draft's layout: the tariff's facts, its price tables with their
// weight, volume and zone columns, the lists a zone is found by (postcode → region and distances,
// or postcode areas), the surcharges and the terms. Every change goes to `onChange` as a whole new layout.
export const CollectionVersionLayoutForm = ({ form, onChange, preview, disabled }: CollectionVersionLayoutFormProps) => {
  const sheetNames = preview.map((p) => p.name);
  const sheetOptions = sheetNames.map((n) => ({ value: n, label: n }));
  const byDistance = form.zoneBy === "distance";
  const set = <K extends keyof CollectionLayout>(key: K, value: CollectionLayout[K]) => onChange({ ...form, [key]: value });
  const setMatrix = (i: number, patch: Partial<Matrix>) => set("matrices", form.matrices.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  const setZone = (i: number, z: number, patch: Partial<Zone>) => setMatrix(i, { zones: form.matrices[i]!.zones.map((zone, k) => (k === z ? { ...zone, ...patch } : zone)) });
  const setSurcharge = (i: number, patch: Partial<Surcharge>) => set("surcharges", form.surcharges.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const regions = form.regions;
  const distances = form.distances;
  const areas = form.areas;

  return (
    <div className="flex flex-col gap-4">
      <SubTitle>Tariff</SubTitle>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Field label="Name the AI suggests" hint="A new tariff is named so; rename a tariff on its haulier's page.">
          <Input aria-label="Name" value={form.name} maxLength={200} disabled={disabled} onChange={(e) => set("name", e.target.value)} />
        </Field>
        <Field label="Currency">
          <Input aria-label="Currency" value={form.currency} maxLength={3} disabled={disabled} onChange={(e) => set("currency", e.target.value.toUpperCase())} />
        </Field>
        <DayField label="Valid from" value={form.validFrom} disabled={disabled} onChange={(v) => set("validFrom", v)} />
        <DayField label="Valid to" value={form.validTo} disabled={disabled} onChange={(v) => set("validTo", v)} />
        <Field label="Price column found">
          <Select
            aria-label="Price column found"
            value={form.zoneBy}
            disabled={disabled}
            options={ZONE_BY_OPTIONS}
            popupMatchSelectWidth={false}
            onChange={(v: interfaces.CollectionZoneBy) => onChange(withZoneBy(form, v, sheetNames[0] ?? ""))}
          />
        </Field>
        <Field label="kg per m³" hint="Only when the tariff turns volume into weight by a factor; used by the tables without a volume column">
          <DecimalInput aria-label="kg per m³" min={0} value={form.kgPerCbm} disabled={disabled} onChange={(v) => set("kgPerCbm", v ?? null)} className="!w-full" />
        </Field>
        {byDistance && (
          <Field label="km within one region" hint="When the distance list has no row for two places of one region">
            <DecimalInput aria-label="km within one region" min={0} value={form.sameRegionKm} disabled={disabled} onChange={(v) => set("sameRegionKm", v ?? null)} className="!w-full" />
          </Field>
        )}
      </div>

      <SubTitle>Price tables</SubTitle>
      {form.matrices.map((m, i) => {
        const columns = sheetColumnOptions(preview, m.sheet, m.headerRow, [m.weightTo, m.volumeTo, ...m.zones.map((z) => z.column)]);
        return (
          <div key={i} className="rounded-lg border border-slate-200 p-3 flex flex-col gap-3">
            <div className="grid grid-cols-2 lg:grid-cols-[1.4fr_80px_1.4fr_repeat(3,110px)_32px] gap-3 items-end">
              <Field label="Table">
                <Input aria-label={`Table ${i + 1} name`} placeholder="CZ → CZ" value={m.label} maxLength={100} disabled={disabled} onChange={(e) => setMatrix(i, { label: e.target.value })} />
              </Field>
              <Field label="Country">
                <Input aria-label={`Table ${i + 1} country`} placeholder="CZ" value={m.country} maxLength={2} disabled={disabled} onChange={(e) => setMatrix(i, { country: e.target.value.toUpperCase() })} />
              </Field>
              <Field label="Sheet">
                <Select aria-label={`Table ${i + 1} sheet`} value={m.sheet} disabled={disabled} options={sheetOptions} onChange={(v: string) => setMatrix(i, { sheet: v })} />
              </Field>
              <Field label="Headings row">
                <SheetRowInput label={`Table ${i + 1} headings row`} value={m.headerRow} disabled={disabled} onChange={(v) => v != null && setMatrix(i, { headerRow: v })} />
              </Field>
              <Field label="First price row">
                <SheetRowInput label={`Table ${i + 1} first price row`} value={m.firstDataRow} disabled={disabled} onChange={(v) => v != null && setMatrix(i, { firstDataRow: v })} />
              </Field>
              <Field label="Last price row">
                <SheetRowInput label={`Table ${i + 1} last price row`} value={m.lastDataRow} placeholder="to the end" disabled={disabled} onChange={(v) => setMatrix(i, { lastDataRow: v })} />
              </Field>
              <Tooltip title="Remove this table">
                <Button type="text" size="small" icon={<DeleteOutlined />} aria-label={`Remove table ${i + 1}`} disabled={disabled || form.matrices.length === 1} onClick={() => set("matrices", form.matrices.filter((_, j) => j !== i))} />
              </Tooltip>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Weight column (up to kg)">
                <Select aria-label={`Table ${i + 1} weight column`} value={m.weightTo || undefined} placeholder="Column" disabled={disabled} options={columns} showSearch optionFilterProp="label" onChange={(v: string) => setMatrix(i, { weightTo: v })} />
              </Field>
              <Field label="Volume column (up to m³)" hint="When a volume counts as the row's weight">
                <Select
                  aria-label={`Table ${i + 1} volume column`}
                  value={m.volumeTo ?? NONE}
                  disabled={disabled}
                  options={[{ value: NONE, label: "None" }, ...columns]}
                  showSearch
                  optionFilterProp="label"
                  onChange={(v: string) => setMatrix(i, { volumeTo: v || null })}
                />
              </Field>
            </div>
            <div className="flex flex-col gap-2">
              <div className={LABEL_TEXT}>Zone columns</div>
              {m.zones.map((z, k) => (
                <div key={k} className="grid grid-cols-[minmax(0,1fr)_110px_32px] sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_110px_32px] gap-2 items-center">
                  <Select
                    aria-label={`Table ${i + 1} zone ${k + 1} column`}
                    size="small"
                    value={z.column || undefined}
                    placeholder="Column"
                    disabled={disabled}
                    options={columns}
                    showSearch
                    optionFilterProp="label"
                    onChange={(v: string) => setZone(i, k, { column: v })}
                  />
                  <Input className="order-last col-span-full sm:order-none sm:col-span-1" aria-label={`Table ${i + 1} zone ${k + 1} heading`} size="small" placeholder="Heading" value={z.label} maxLength={100} disabled={disabled} onChange={(e) => setZone(i, k, { label: e.target.value })} />
                  {byDistance ? (
                    <DecimalInput
                      aria-label={`Table ${i + 1} zone ${k + 1} km`}
                      size="small"
                      min={0}
                      addonAfter="km"
                      value={z.kmTo}
                      disabled={disabled}
                      onChange={(v) => setZone(i, k, { kmTo: v ?? null })}
                      className="!w-full"
                    />
                  ) : (
                    <Input aria-label={`Table ${i + 1} zone ${k + 1} code`} size="small" placeholder="Zone" value={z.zone ?? ""} maxLength={30} disabled={disabled} onChange={(e) => setZone(i, k, { zone: e.target.value })} />
                  )}
                  <Button
                    type="text"
                    size="small"
                    icon={<DeleteOutlined />}
                    aria-label={`Remove zone ${k + 1} of table ${i + 1}`}
                    disabled={disabled}
                    onClick={() => setMatrix(i, { zones: m.zones.filter((_, j) => j !== k) })}
                  />
                </div>
              ))}
              <div>
                <Button size="small" icon={<PlusOutlined />} disabled={disabled || m.zones.length >= MAX_ZONES} onClick={() => setMatrix(i, { zones: [...m.zones, newZone(m, form.zoneBy)] })}>
                  Add zone column
                </Button>
              </div>
            </div>
          </div>
        );
      })}
      <div>
        <Button size="small" icon={<PlusOutlined />} disabled={disabled || form.matrices.length >= MAX_MATRICES} onClick={() => set("matrices", [...form.matrices, newMatrix(form, sheetNames[0] ?? "")])}>
          Add price table
        </Button>
      </div>

      {byDistance && regions && (
        <>
          <SubTitle>Postcode → region list</SubTitle>
          <RegionListFields value={regions} onChange={(value) => set("regions", value)} preview={preview} sheetOptions={sheetOptions} disabled={disabled} />
        </>
      )}

      {byDistance && distances && (
        <>
          <SubTitle>Distance list</SubTitle>
          <DistanceListFields value={distances} onChange={(value) => set("distances", value)} preview={preview} sheetOptions={sheetOptions} disabled={disabled} />
        </>
      )}

      {!byDistance && areas && (
        <>
          <SubTitle>Postcode areas</SubTitle>
          <AreaListFields value={areas} onChange={(value) => set("areas", value)} preview={preview} sheetOptions={sheetOptions} disabled={disabled} />
        </>
      )}

      <SubTitle>Surcharges</SubTitle>
      <div className="flex flex-col gap-2">
        {form.surcharges.map((s, i) => (
          <div key={i} className="grid grid-cols-2 lg:grid-cols-[200px_1fr_120px_100px_120px_32px] gap-2 items-center">
            <Select aria-label={`Surcharge ${i + 1} kind`} size="small" value={s.kind} disabled={disabled} options={SURCHARGE_KIND_OPTIONS} popupMatchSelectWidth={false} onChange={(v: interfaces.CollectionSurchargeKind) => setSurcharge(i, { kind: v })} />
            <Input aria-label={`Surcharge ${i + 1} name`} size="small" placeholder="Name" value={s.label} maxLength={100} disabled={disabled} onChange={(e) => setSurcharge(i, { label: e.target.value })} />
            {s.kind === "oversize" ? (
              <DecimalInput aria-label={`Surcharge ${i + 1} longer than`} size="small" min={0} addonBefore=">" addonAfter="cm" value={s.overLengthCm} disabled={disabled} onChange={(v) => setSurcharge(i, { overLengthCm: v ?? null })} className="!w-full" />
            ) : (
              <span />
            )}
            {s.kind !== "flat" ? (
              <DecimalInput aria-label={`Surcharge ${i + 1} percent`} size="small" addonAfter="%" value={s.percent} disabled={disabled} onChange={(v) => setSurcharge(i, { percent: v ?? null })} className="!w-full" />
            ) : (
              <span />
            )}
            {s.kind === "flat" ? (
              <DecimalInput aria-label={`Surcharge ${i + 1} amount`} size="small" min={0} addonAfter={form.currency || "—"} value={s.amount} disabled={disabled} onChange={(v) => setSurcharge(i, { amount: v ?? null })} className="!w-full" />
            ) : (
              <span />
            )}
            <Button type="text" size="small" icon={<DeleteOutlined />} aria-label={`Remove surcharge ${i + 1}`} disabled={disabled} onClick={() => set("surcharges", form.surcharges.filter((_, j) => j !== i))} />
          </div>
        ))}
        <div>
          <Button size="small" icon={<PlusOutlined />} disabled={disabled || form.surcharges.length >= MAX_SURCHARGES} onClick={() => set("surcharges", [...form.surcharges, newSurcharge()])}>
            Add surcharge
          </Button>
        </div>
      </div>

      <TariffLinksField value={form.links} onChange={(links) => set("links", links)} disabled={disabled} />

      <ConditionsField value={form.conditions} onChange={(v) => set("conditions", v)} hint="One per line: what the prices include, delivery times and the tariff's terms." disabled={disabled} />
    </div>
  );
};
