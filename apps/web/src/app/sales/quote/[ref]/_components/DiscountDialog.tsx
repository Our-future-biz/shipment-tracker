"use client";

import { useMemo, useState } from "react";
import { Alert, Button, Input, Select } from "antd";
import type { ExchangeRates } from "@/lib/exchangeRates";
import { DecimalInput } from "@/components/DecimalInput";
import { fmtMoney } from "@/lib/money";
import { MARGIN_INQUIRY_REASONS } from "@/hooks/useMarginInquiries";
import { LABEL_TEXT } from "@/styles/ui";
import { SalesDialog } from "../../../_components/SalesDialog";
import { discountCharges, discountPreview, discountProblem, discountSummary, type DiscountCharge, type DiscountPercents } from "../../../_lib/discount";
import type { LivePricing } from "../../../_lib/salesQuote";
import type { SalesQuoteData } from "../../../_lib/types";
import { LINE_TD_CLASS, LINE_TH_CLASS, LINE_TH_RIGHT_CLASS, LineTable } from "./LineBlock";

interface DiscountDialogProps {
  quote: SalesQuoteData;
  sheet: ExchangeRates;
  live?: LivePricing;
  /** The margin floor the quote is judged against, in words ("7 % and 1,500 CZK"); "" when not known. */
  floor: string;
  /**
   * Puts the discount on the quote. `base` is the quote as the window opened on it, which the new
   * prices are worked out from. `note` goes to the manager should the new price fall below the
   * margin floor, and with it the reason. Resolves with why it was refused, or what came of it.
   */
  onApply: (base: SalesQuoteData, percents: DiscountPercents, charges: DiscountCharge[], ask: { reason: string; note: string }) => Promise<{ refused: string } | { outcome: string }>;
  onClose: () => void;
}

const marginText = (margin: number | null) => (margin === null ? "-" : `${margin} %`);

// "Discount" after feedback: how much each selling charge comes down, in percent. The prices of
// the revision change by it; when the margin is still within the guardrails the quote is ready to
// be sent again at once, below them the question goes to a manager like any other margin below the
// floor (Council Outlay 6). Rendered only while open, so it starts empty.
export const DiscountDialog = ({ quote, sheet, live, floor, onApply, onClose }: DiscountDialogProps) => {
  // The quote as the window opened on it. A save refused after Apply leaves the discounted prices on
  // the page; Apply again works from these, so it writes the same prices and does not discount twice.
  const [base] = useState(quote);
  const charges = useMemo(() => discountCharges(base, sheet, live), [base, sheet, live]);
  const [percents, setPercents] = useState<DiscountPercents>({});
  const [same, setSame] = useState<number | null>(null);
  const [reason, setReason] = useState<string>("Competitor price");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const problem = discountProblem(percents);
  const preview = useMemo(() => (problem ? null : discountPreview(base, percents, sheet, live)), [problem, base, percents, sheet, live]);
  // A container type the discount leaves without profit: the quote could not go out, whatever a manager approved.
  const blocked = preview?.blocked ?? null;
  // Said under the table once a discount is typed; before that Apply is only greyed out.
  const typed = Object.values(percents).some((v) => Number(v));
  const shownProblem = (typed ? problem : null) ?? blocked;
  const currency = base.currency || "EUR";
  const noteProblem = reason === "Other" && note.trim().length < 3 ? "Say why, in a few words" : null;

  const apply = async () => {
    if (problem || blocked || noteProblem) return;
    setSaving(true);
    setRefusal(null);
    const answer = await onApply(base, percents, charges, { reason, note: note.trim() });
    setSaving(false);
    if ("refused" in answer) setRefusal(answer.refused);
    else onClose();
  };

  return (
    <SalesDialog
      open
      onClose={onClose}
      busy={saving}
      size="reading"
      title="Discount"
      subtitle={`How much each charge comes down, in percent.${floor ? ` The margin floor is ${floor}.` : ""} Within it the new prices are ready at once; below it a manager is asked.`}
      footer={
        <>
          <Button disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="primary" loading={saving} disabled={!!problem || !!blocked || !!noteProblem} title={problem ?? blocked ?? noteProblem ?? undefined} onClick={apply}>
            Apply discount
          </Button>
        </>
      }
    >
      {charges.length === 0 ? (
        <Alert type="info" showIcon message="This quote has no charges a discount can be put on (trucking is priced by its tariff)." />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1">
              <span className={LABEL_TEXT}>Same discount for every charge</span>
              <DecimalInput size="small" className="!w-[110px]" aria-label="Same discount for every charge" precision={1} addonAfter="%" value={same ?? undefined} onChange={(v) => setSame(v ?? null)} disabled={saving} />
            </label>
            <Button size="small" disabled={saving || !same} onClick={() => setPercents(Object.fromEntries(charges.map((c) => [c.key, same])))}>
              Put on every charge
            </Button>
          </div>

          <LineTable flush minWidthClass="min-w-[560px]">
            <colgroup>
              <col />
              <col className="w-[120px]" />
              <col className="w-[130px]" />
              <col className="w-[120px]" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className={LINE_TH_CLASS}>
                  Charge
                </th>
                <th scope="col" className={LINE_TH_RIGHT_CLASS}>
                  Selling now
                </th>
                <th scope="col" className={LINE_TH_CLASS}>
                  Discount
                </th>
                <th scope="col" className={LINE_TH_RIGHT_CLASS}>
                  New selling
                </th>
              </tr>
            </thead>
            <tbody>
              {charges.map((c) => {
                const percent = Number(percents[c.key]) || 0;
                const per = c.per ? ` / ${c.per}` : "";
                // As the quote prices it with the discount (a Sea FCL block up to full fives); unknown while a percentage can't be used.
                const next = preview ? preview.sellingOf[c.key] : percent ? null : c.amount;
                return (
                  <tr key={c.key}>
                    <td className={LINE_TD_CLASS}>
                      {c.label}
                      {c.group && <div className="text-[12px] text-slate-400">{c.group}</div>}
                    </td>
                    <td className={`${LINE_TD_CLASS} text-right tabular-nums`}>
                      {fmtMoney(c.amount, c.currency)}
                      {per}
                    </td>
                    <td className={LINE_TD_CLASS}>
                      <DecimalInput
                        size="small"
                        className="!w-[100px]"
                        aria-label={`Discount on ${c.label}${c.group ? ` (${c.group})` : ""}`}
                        precision={1}
                        addonAfter="%"
                        value={percents[c.key] ?? undefined}
                        onChange={(v) => setPercents((p) => ({ ...p, [c.key]: v ?? null }))}
                        disabled={saving}
                      />
                    </td>
                    <td className={`${LINE_TD_CLASS} text-right font-semibold tabular-nums`}>
                      {next == null ? (
                        "-"
                      ) : (
                        <>
                          {fmtMoney(next, c.currency)}
                          {per}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </LineTable>

          {shownProblem && <div className="text-[12px] text-red-600">{shownProblem}.</div>}

          {preview && (
            <div className="flex flex-wrap gap-x-8 gap-y-1 text-[13px] text-slate-700">
              <span>
                Selling {fmtMoney(preview.before.selling, currency)} → <b>{fmtMoney(preview.after.selling, currency)}</b>
              </span>
              <span>
                Profit {fmtMoney(preview.before.profit, currency)} → <b>{fmtMoney(preview.after.profit, currency)}</b>
              </span>
              <span>
                Margin {marginText(preview.before.margin)} → <b>{marginText(preview.after.margin)}</b>
              </span>
            </div>
          )}

          <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
            <div className="text-[12px] text-slate-500">If the new price is below the margin floor, a manager is asked to approve it with this:</div>
            <label className="flex flex-col gap-1">
              <span className={LABEL_TEXT}>Reason</span>
              <Select aria-label="Reason" value={reason} onChange={setReason} options={MARGIN_INQUIRY_REASONS.map((r) => ({ value: r, label: r }))} disabled={saving} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={LABEL_TEXT}>Note{reason === "Other" ? "" : " (optional)"}</span>
              <Input.TextArea aria-label="Note" rows={2} maxLength={800} showCount value={note} onChange={(e) => setNote(e.target.value)} disabled={saving} placeholder="e.g. the customer says we are 10 % above the market" />
            </label>
          </div>
          {refusal && <Alert type="error" showIcon message={refusal} />}
        </div>
      )}
    </SalesDialog>
  );
};

/** What the manager reads with the question: the customer's feedback in short, then each charge's discount. */
export const discountNote = (note: string, charges: readonly DiscountCharge[], percents: DiscountPercents): string => {
  const what = `Requote after feedback: ${discountSummary(charges, percents)}.`;
  return [note.trim(), what].filter(Boolean).join(" ").slice(0, 1000);
};
