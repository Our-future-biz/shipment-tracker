"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Input, InputNumber, Select } from "antd";
import { SearchSelect } from "@/components/SearchSelect";
import { SupplierPicker } from "@/components/SupplierPicker";
import { PlusOutlined } from "@ant-design/icons";
import type { ExchangeRates } from "@/lib/exchangeRates";
import { fmtMoney, moneyInputParser } from "@/lib/money";
import type { ChargeBasis, CostLine, SalesQuoteData } from "@/app/sales/_lib/types";
import { chargeLabel, chargeOptions, toChargeCode } from "@/lib/chargeCodes";
import { chargeMatches } from "@/app/sales/_lib/chargeSearch";
import { CURRENCIES } from "@/lib/enums";
import { useListKeys } from "@/hooks/useListKeys";
import { ConfirmModal } from "@/components/ConfirmModal";
import {
  MIN_LCL_WM,
  chargesMinimumWm,
  computeCargo,
  basisChangeNote,
  basisOffered,
  basisUnits,
  convertLine,
  isAirQuote,
  isDraftQuote,
  lineRate,
  perUnitBasis,
  quoteContainerCount,
  quoteCurrency,
  withBasis,
  withRate,
  type LivePricing,
} from "@/app/sales/_lib/salesQuote";
import { truckingLineQty } from "@/app/sales/_lib/truckingLineQty";
import { LockedAmountInput } from "./LockedAmountInput";
import { MiniButton, RemoveLineButton } from "./QuoteButtons";
import { LINE_TD_CLASS, LINE_TH_CLASS, LINE_TH_RIGHT_CLASS, LineBlock, LineBlockEmpty, LineTable } from "./LineBlock";

// The freight charge that goes with each freight mode - what a new cost line most likely is.
const FREIGHT_LINE_CODE: Record<string, string> = {
  Air: "air_freight",
  "Sea FCL": "ocean_freight",
  "Sea LCL": "ocean_freight",
  "Sea Break Bulk": "ocean_freight",
  Rail: "rail_freight",
  Road: "road_freight",
};

// A line stores its charge code and, for the print and older readers, its label as the type.
const chargeOf = (code: string): Pick<CostLine, "type" | "chargeCode"> => ({ type: chargeLabel(code), chargeCode: code });

// The description a service pre-types ("Ocean freight"); "Other" leaves it to be written.
const describedAs = (code: string): string => (code === "other" ? "" : chargeLabel(code));

// What a line can be charged by; a line without one is a lump sum.
const BASIS_OPTIONS: { value: ChargeBasis; label: string }[] = [
  { value: "lumpsum", label: "Lumpsum" },
  { value: "wm", label: "W/M" },
  { value: "kg", label: "Per chargeable kg" },
  { value: "container", label: "Per container" },
];

/**
 * The bases a line of this quote can be given: per container only on a quote with containers, per
 * chargeable kg only on an air quote, and W/M on any quote but an air one - air is charged by its
 * chargeable weight (User Council S1, owner answer Q10, 20 Nov 2026). A line keeps the basis it
 * has, so a W/M line saved on an air quote before still shows and totals as it did.
 */
export function basisOptions(quote: SalesQuoteData, line: Pick<CostLine, "basis">): { value: ChargeBasis; label: string }[] {
  return BASIS_OPTIONS.filter((o) => basisOffered(quote, o.value) || line.basis === o.value);
}

/** A note on a line, shown while the line is as the note left it (its amount and rate). */
interface LineNote {
  text: string;
  amount: number;
  unitPrice: number | undefined;
}

/**
 * The notes on the lines whose basis changed between two renders, by row key: what the change did
 * to the rate or the lump sum (basisChangeNote). Kept notes stay; a row that went is forgotten.
 */
export function basisNotes(seen: Record<string, CostLine>, keys: readonly string[], lines: readonly CostLine[], kept: Record<string, LineNote>): Record<string, LineNote> {
  const next: Record<string, LineNote> = {};
  let changed = false;
  lines.forEach((line, i) => {
    const key = keys[i];
    if (!key) return;
    const before = seen[key];
    const text = before ? basisChangeNote(before, line) : null;
    if (text) {
      next[key] = { text, amount: Number(line.amount) || 0, unitPrice: line.unitPrice };
      changed = true;
    } else if (kept[key]) next[key] = kept[key]!;
  });
  // The same notes as before: the same object, so the editor is not drawn again for nothing.
  return changed || Object.keys(next).length !== Object.keys(kept).length ? next : kept;
}

/**
 * The update of the notes for `lines` (basisNotes), and `seen` - the lines of the last render, by row
 * key - moved on to them. The lines before are read now: React may run the update later, when `seen`
 * holds these lines already and would compare them with themselves (system-21 review).
 */
export function notesUpdate(
  seen: { current: Record<string, CostLine> },
  keys: readonly string[],
  lines: readonly CostLine[],
): (kept: Record<string, LineNote>) => Record<string, LineNote> {
  const before = seen.current;
  seen.current = Object.fromEntries(lines.map((l, i) => [keys[i], l]));
  return (kept) => basisNotes(before, keys, lines, kept);
}

/** A line's note while the line is still as the note left it: a rate typed or a cargo change after it makes it stale. */
export const noteFor = (note: LineNote | undefined, line: CostLine): string | null =>
  note && note.amount === (Number(line.amount) || 0) && note.unitPrice === line.unitPrice ? note.text : null;

/** A line's amount as a number: a quote's JSON may hold it as text, or not at all (priced by qty × unit price). */
export const amountOf = (line: CostLine): number => Number(line.amount) || 0;

type ListKeys = ReturnType<typeof useListKeys>;

/**
 * A line given another service: its type and code and, when its description is blank or the old
 * service's own name, the new service's name. A description written by hand is kept, and `ask`
 * says the user is to be asked whether it gives way.
 */
export function serviceChange(line: CostLine, code: string): { line: CostLine; ask: boolean } {
  const next = chargeOf(code);
  const description = (line.description ?? "").trim();
  const preTyped = !description || description === describedAs(line.chargeCode || toChargeCode(line.type)) || description === line.type;
  if (preTyped) return { line: { ...line, ...next, description: describedAs(code) }, ask: false };
  return { line: { ...line, ...next }, ask: description !== next.type };
}

// A new cost line is in the quote's currency, so adding one never mixes currencies by accident.
// On a quote with containers it is charged per container, their number its quantity; otherwise
// it is a lump sum. An Air quote's Air freight line starts per chargeable kg, as air is offered
// (owner's answer R8, mock council of system-21). FCL pricing says where it goes: per container of
// one type, or as a lump sum, and which charge it is.
export const newCostLine = (quote: SalesQuoteData, place?: { basis: ChargeBasis; containerType?: string; code?: string }): CostLine => {
  const code = place?.code ?? FREIGHT_LINE_CODE[quote.serviceType ?? ""] ?? "other";
  const containers = quoteContainerCount(quote);
  const perKg = isAirQuote(quote) && code === "air_freight";
  const line: CostLine = {
    ...chargeOf(code),
    description: describedAs(code),
    supplier: "",
    currency: quoteCurrency(quote),
    amount: 0,
    value: 1,
    basis: place?.basis ?? (containers > 0 ? "container" : perKg ? "kg" : "lumpsum"),
    ...(place?.containerType ? { containerType: place.containerType } : {}),
  };
  return withRate(line, 0, basisUnits(quote, line.basis, line.containerType));
};

interface CostLinesEditorProps {
  kind: "buying" | "selling";
  title: string;
  lines: CostLine[];
  quote: SalesQuoteData;
  sheet: ExchangeRates;
  // Today's ČNB fixing and ROE %, which a draft's selling lines in another currency carry.
  live: LivePricing;
  onChange: (lines: CostLine[]) => void;
  // More actions of the block, drawn before its "Add" button.
  actions?: ReactNode;
  // Marks under a line's description, e.g. the tariff it was priced from.
  lineTag?: (line: CostLine) => ReactNode;
  // A control under a line's description, after its marks, e.g. the tariffs that could price it.
  lineAction?: (line: CostLine, index: number) => ReactNode;
  // Lines to look at again (a rate priced for another cargo weight): marked in yellow.
  lineWarn?: (index: number) => boolean;
  // The rows' React keys (useListKeys over `lines`), owned by the caller: a removal it makes on
  // its own - of a counterpart on the other side - drops that row's key as well.
  lineKeys: ListKeys;
  // A line whose amount was 0 and was just set by hand.
  onAmountSet?: (line: CostLine, index: number) => void;
  // A line whose amount was changed by hand (any amount before), with the amount it had.
  onAmountChanged?: (line: CostLine, index: number, before: number) => void;
  // Takes over removing a line (to ask about its counterpart first); without it the line goes at once.
  onRemove?: (index: number) => void;
  // The basis a line has from elsewhere (a selling line its buying line's): shown and not chosen here.
  basisOf?: (line: CostLine) => ChargeBasis | undefined;
  // The quantity a line has from elsewhere (a selling line its buying line's): shown and not typed here.
  quantityOf?: (line: CostLine) => { value: number | undefined } | null;
}

// The buying or the selling lines of a quote. Every line keeps its own currency; the "In EUR"
// column says what the line adds to the totals in the quote's currency - or that it adds nothing
// yet, for want of a rate. Only buying lines name a supplier.
export function CostLinesEditor({
  kind,
  title,
  lines,
  quote,
  sheet,
  live,
  onChange,
  actions,
  lineTag,
  lineAction,
  lineWarn,
  lineKeys,
  onAmountSet,
  onAmountChanged,
  onRemove,
  basisOf,
  quantityOf,
}: CostLinesEditorProps) {
  const buying = kind === "buying";
  const currency = quoteCurrency(quote);
  const patch = (i: number, p: Partial<CostLine>) => onChange(lines.map((x, j) => (j === i ? { ...x, ...p } : x)));
  // A line's Amount column: per W/M, chargeable kg or container the rate, which the cargo's weight /
  // measure, its chargeable weight or the number of containers multiplies.
  const priced = (line: CostLine, rate: number) => withRate(line, rate, basisUnits(quote, line.basis, line.containerType, line.containerLines));
  // The line whose service was changed while its description held text of its own: whether that
  // text gives way to the service's name is asked.
  const [asked, setAsked] = useState<{ index: number; description: string; service: string } | null>(null);
  // A change of basis keeps the line's total (withBasis); the line says how its rate or lump sum
  // came about. Read from the lines as they come, so a selling line that followed its buying line's
  // basis says it too.
  const seen = useRef<Record<string, CostLine>>({});
  const [notes, setNotes] = useState<Record<string, LineNote>>({});
  useEffect(() => {
    setNotes(notesUpdate(seen, lineKeys.keys, lines));
  }, [lines, lineKeys.keys]);

  const chooseService = (i: number, code: string) => {
    const current = lines[i];
    if (!current) return;
    const { line, ask } = serviceChange(current, code);
    onChange(lines.map((x, j) => (j === i ? line : x)));
    if (ask) setAsked({ index: i, description: line.description, service: line.type });
  };

  return (
    <LineBlock
      title={title}
      actions={
        <>
          {actions}
          <MiniButton icon={<PlusOutlined />} onClick={() => onChange([...lines, newCostLine(quote)])}>
            Add {kind} cost
          </MiniButton>
        </>
      }
    >
      {lines.length === 0 ? (
        <LineBlockEmpty>No {kind} costs yet.</LineBlockEmpty>
      ) : (
        <LineTable minWidthClass={buying ? "min-w-[910px]" : "min-w-[800px]"}>
          <colgroup>
            <col className="w-[140px]" />
            <col />
            {buying && <col className="w-[110px]" />}
            <col className="w-20" />
            <col className="w-24" />
            <col className="w-28" />
            <col className="w-[88px]" />
            <col className="w-[110px]" />
            <col className="w-10" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className={LINE_TH_CLASS}>Service</th>
              <th scope="col" className={LINE_TH_CLASS}>Description</th>
              {buying && <th scope="col" className={LINE_TH_CLASS}>Supplier</th>}
              <th scope="col" className={LINE_TH_CLASS}>Ccy</th>
              <th scope="col" className={LINE_TH_CLASS}>Amount</th>
              <th scope="col" className={LINE_TH_RIGHT_CLASS}>In {currency}</th>
              <th scope="col" className={LINE_TH_CLASS}>Quantity</th>
              <th scope="col" className={LINE_TH_CLASS}>Basis</th>
              <th scope="col" aria-label="Remove line" className={LINE_TH_CLASS} />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const converted = convertLine(l, quote, sheet, { selling: !buying, live });
              const tag = lineTag?.(l);
              const action = lineAction?.(l, i);
              const note = noteFor(notes[lineKeys.keys[i] ?? ""], l);
              // A trucking tariff's line shows what the tariff priced it by ("300 kg × 5.00"), not a lump sum.
              const trucking = truckingLineQty(l);
              return (
                <tr key={lineKeys.keys[i]} className={lineWarn?.(i) ? "bg-amber-50" : undefined}>
                  <td className={LINE_TD_CLASS}>
                    <SearchSelect
                      size="small"
                      className="w-full"
                      aria-label="Service"
                      // Typing narrows the list ("oce" → Ocean freight), so nobody has to scroll for it;
                      // a charge is also found by what the trade calls it ("trucking" → haulage).
                      filterOption={chargeMatches}
                      // The charges of the quote's freight mode, whose names are longer than the column.
                      popupMatchSelectWidth={380}
                      value={l.chargeCode || toChargeCode(l.type)}
                      onChange={(v) => chooseService(i, v)}
                      options={chargeOptions(l.chargeCode || toChargeCode(l.type), quote.serviceType)}
                    />
                  </td>
                  <td className={LINE_TD_CLASS}>
                    <Input size="small" aria-label="Description" placeholder="Description" value={l.description} onChange={(e) => patch(i, { description: e.target.value })} />
                    {(tag || action) && (
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {tag}
                        {action}
                      </div>
                    )}
                    {note && <div className="mt-1 text-[12px] text-slate-500">{note}</div>}
                    {chargesMinimumWm(l, quote) && (
                      <div className="mt-1 text-[12px] text-slate-500">
                        Minimum {MIN_LCL_WM} W/M charged: the cargo is {computeCargo(quote).weightMeasure} W/M
                      </div>
                    )}
                  </td>
                  {buying && (
                    <td className={LINE_TD_CLASS}>
                      {/* Picked from the Customer Database's suppliers (with their stars) or typed; a tariff's line keeps the tariff's supplier. */}
                      <SupplierPicker
                        value={{ name: l.supplier ?? "", supplierCustomerId: l.supplierCustomerId ?? null }}
                        readOnly={!!l.tariffRef}
                        onChange={(next) => patch(i, { supplier: next.name, supplierCustomerId: next.supplierCustomerId ?? undefined })}
                      />
                    </td>
                  )}
                  <td className={LINE_TD_CLASS}>
                    <Select
                      showSearch
                      size="small"
                      className="w-full"
                      aria-label="Currency"
                      optionFilterProp="label"
                      value={l.currency}
                      onChange={(v) => patch(i, { currency: v })}
                      options={CURRENCIES.map((c) => ({ value: c, label: c }))}
                    />
                  </td>
                  <td className={LINE_TD_CLASS}>
                    <LockedAmountInput
                      aria-label="Amount"
                      value={lineRate(l)}
                      currency={l.currency}
                      askFirst={!isDraftQuote(quote)}
                      onChange={(amount) => onChange(lines.map((x, j) => (j === i ? priced(x, amount) : x)))}
                      onCommit={(amount, before) => {
                        if (!before && amount > 0) onAmountSet?.(priced(l, amount), i);
                        if (amount !== before) onAmountChanged?.(priced(l, amount), i, before);
                      }}
                    />
                  </td>
                  <td className={`${LINE_TD_CLASS} text-right font-medium tabular-nums whitespace-nowrap ${converted === null ? "!text-red-600" : ""}`}>
                    {converted === null ? "no rate" : fmtMoney(converted, currency)}
                  </td>
                  <td className={LINE_TD_CLASS}>
                    {trucking ? (
                      <span className="block px-1 text-[13px] text-slate-700 tabular-nums whitespace-nowrap" title="As the trucking tariff priced it">
                        {trucking.quantity}
                      </span>
                    ) : (
                      <InputNumber
                        size="small"
                        className="!w-full"
                        aria-label="Quantity"
                        min={0}
                        // Per W/M: the cargo's weight / measure, 3 decimals as Cargo details shows it;
                        // per chargeable kg: the chargeable weight; per container: the number of containers.
                        precision={l.basis === "wm" ? 3 : 2}
                        // Never typed: per unit the cargo sets it, and a lump sum is charged once - its
                        // amount is the whole line and it goes to the job as 1, so a quantity typed on it
                        // did nothing (mock council S2-2). A heavy-cargo fee still shows its pieces.
                        disabled
                        title={
                          l.basis === "wm"
                            ? "Weight / measure from Cargo details"
                            : l.basis === "kg"
                              ? "Chargeable weight (kg) from Cargo details"
                              : l.basis === "container"
                                ? "Number of containers from Cargo details"
                                : "A lump sum: its amount is the whole line, charged once"
                        }
                        parser={moneyInputParser}
                        value={perUnitBasis(l.basis) ? l.value : ((quantityOf?.(l) ? quantityOf(l)!.value : l.value) ?? 1)}
                      />
                    )}
                  </td>
                  <td className={LINE_TD_CLASS}>
                    {trucking ? (
                      <span className="block px-1 text-[13px] text-slate-700 tabular-nums whitespace-nowrap" title="The trucking tariff's unit price">
                        {trucking.rate}
                      </span>
                    ) : (
                      <Select
                        size="small"
                        className="w-full"
                        aria-label="Basis"
                        // As Quantity: `undefined` when open, so a closed quote's lock still applies.
                        disabled={basisOf?.(l) !== undefined || undefined}
                        title={basisOf?.(l) !== undefined ? "The same as its buying line" : undefined}
                        value={basisOf?.(l) ?? l.basis ?? "lumpsum"}
                        // Per container only on a quote with containers, per chargeable kg only on air, W/M not on air (or a line that has it already).
                        options={basisOptions(quote, { basis: basisOf?.(l) ?? l.basis })}
                        popupMatchSelectWidth={false}
                        // The line keeps its total: the rate is the lump sum ÷ the new quantity, or rate × quantity the lump sum.
                        onChange={(basis: ChargeBasis) => onChange(lines.map((x, j) => (j === i ? withBasis(x, basis, quote) : x)))}
                      />
                    )}
                  </td>
                  <td className={`${LINE_TD_CLASS} !pl-0`}>
                    <RemoveLineButton
                      label={`Remove ${kind} line ${i + 1}`}
                      onClick={() => {
                        if (onRemove) return onRemove(i);
                        lineKeys.remove(i);
                        onChange(lines.filter((_, j) => j !== i));
                      }}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </LineTable>
      )}
      {asked && (
        <ConfirmModal
          open
          onClose={() => setAsked(null)}
          onConfirm={() => {
            patch(asked.index, { description: asked.service });
            setAsked(null);
          }}
          title="Change the description?"
          description={`The description says "${asked.description}". Keep it, or change it to "${asked.service}"?`}
          confirmLabel={`Change to ${asked.service}`}
          cancelLabel="Keep"
        />
      )}
    </LineBlock>
  );
}
