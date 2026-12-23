"use client";

import { useId, useState } from "react";
import { Button, InputNumber, Progress } from "antd";
import { SectionCard } from "@/components/SectionCard";
import { useCustomer } from "@/hooks/useCustomers";
import type { CustomerItem } from "@/hooks/useCustomers";
import { useToast } from "@/lib/toast";
import { fmtMoney } from "../../_lib/customerMoney";
import { creditLimitAmbiguity, creditLimitNotANumber, creditLimitParser, creditLimitProblem } from "../../_lib/creditLimit";
import type { KpiTone } from "./CustomerKpiTile";
import { useCanManageCustomers } from "@/lib/auth/AuthContext";
import { apiErrorMessage } from "@/lib/api";
import { LABEL_TEXT } from "@/styles/ui";
import { UNBILLED_NOT_READ, unbilledLine } from "@/lib/paymentWarnings";
import { useCustomerUnbilled } from "./useCustomerStatement";

const AMBER_FROM_PCT = 70;
const RED_FROM_PCT = 90;

// One set of thresholds for the Utilization tile and the bar, so both change colour at the same point.
export function utilizationTone(pct: number | null): KpiTone | undefined {
  if (pct === null) return undefined;
  if (pct >= RED_FROM_PCT) return "red";
  if (pct >= AMBER_FROM_PCT) return "amber";
  return undefined;
}

// Tailwind's red-500 / amber-500 / green-500 as theme tokens (styles/globals.css); antd's Progress
// takes its colour as a value.
export const BAR_COLOR: Record<KpiTone, string> = {
  red: "var(--color-chart-bar-red)",
  amber: "var(--color-chart-bar-amber)",
  green: "var(--color-chart-bar-green)",
};

interface CustomerCreditCardProps {
  customer: CustomerItem;
  // Unpaid invoice total, from summarizeInvoices().
  outstanding: number;
  // Share of the limit in use, in percent; null when no limit is set.
  utilization: number | null;
}

// How much of the credit limit is in use, and the only place where the limit is edited. Beside it, the work done on
// the customer's open jobs that is not yet invoiced (Accounts Receivable step 7): its own line per currency, never
// added to what is used.
export function CustomerCreditCard({ customer, outstanding, utilization }: CustomerCreditCardProps) {
  const toast = useToast();
  const inputId = useId();
  const { updateCustomer } = useCustomer(customer.id);
  // The limit is a manager's decision; the server refuses anyone else.
  const canManage = useCanManageCustomers();
  const { creditLimit, currency } = customer;
  const unbilled = useCustomerUnbilled(customer.id);
  const unbilledText = unbilled.data ? unbilledLine(unbilled.data) : null;

  // No limit is an empty box with its grey 0, not a typed 0 (CDB-0672).
  const [draft, setDraft] = useState<number | null>(creditLimit || null);
  // What the field is compared with. It moves to a newly saved value at once; the refetched customer arrives a moment later.
  const [savedLimit, setSavedLimit] = useState(creditLimit);
  const [storedLimit, setStoredLimit] = useState(creditLimit);
  const [saving, setSaving] = useState(false);
  // What is typed in the field. Text that reads as no number ("abc") must not count as an emptied
  // field, which means "no limit" (CDB-1288).
  const [typed, setTyped] = useState("");
  // A figure that reads two ways ("12.500"), once the field was left: it shows the saved limit again, and the
  // reason stays under it until something else is typed, or the figure would vanish without a word.
  const [refused, setRefused] = useState<string | null>(null);

  // The stored limit changed underneath the editor (our own save landing, or an edit elsewhere): start again from it.
  if (storedLimit !== creditLimit) {
    setStoredLimit(creditLimit);
    setSavedLimit(creditLimit);
    setDraft(creditLimit || null);
    setTyped("");
    setRefused(null);
  }

  // An emptied field means "no limit", which is stored as 0.
  const nextLimit = draft ?? 0;
  const notANumber = creditLimitNotANumber(typed);
  const ambiguity = creditLimitAmbiguity(typed);
  // A figure below 0 or above the most the server stores is said under the field and Save waits.
  const limitProblem = notANumber || ambiguity ? null : creditLimitProblem(draft);
  const dirty = !notANumber && !ambiguity && !limitProblem && nextLimit !== savedLimit;
  const fillPct = Math.max(0, Math.min(100, utilization ?? 0));

  // Drops text the limit cannot be read from: the field shows the saved one again.
  const dropTyped = () => {
    if (notANumber || ambiguity) setDraft(savedLimit || null);
    if (ambiguity) setRefused(ambiguity);
    setTyped("");
  };

  const handleSave = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    try {
      const { customer: updated } = await updateCustomer({ creditLimit: nextLimit, expectedCreditLimit: savedLimit });
      setSavedLimit(updated.creditLimit);
      setDraft(updated.creditLimit || null);
      setTyped("");
      toast.success("Credit limit saved");
    } catch (err) {
      toast.error(`Failed to save the credit limit: ${apiErrorMessage(err)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SectionCard title="Credit">
      <div className="flex flex-wrap items-end gap-x-10 gap-y-4">
        <div className="flex-1 min-w-[240px]">
          <div className="flex items-baseline justify-between gap-3 mb-1.5">
            <span className={LABEL_TEXT}>Utilization</span>
            <span className={`text-[13px] font-semibold ${utilization === null ? "text-slate-300" : "text-slate-900"}`}>
              {utilization === null ? "—" : `${utilization}%`}
            </span>
          </div>
          <Progress
            aria-label="Credit utilization"
            aria-valuetext={utilization === null ? "No credit limit set" : `${utilization}%`}
            percent={fillPct}
            showInfo={false}
            size={{ height: 10 }}
            strokeColor={BAR_COLOR[utilizationTone(utilization) ?? "green"]}
            className="m-0"
          />
          <div className="mt-1.5 text-xs text-slate-500">
            {utilization === null
              ? "Set a credit limit to track how much of it is in use."
              : `${fmtMoney(outstanding, currency)} of ${fmtMoney(creditLimit, currency)} used`}
          </div>
          {/* Information only: never part of "used" nor of the utilization. */}
          {unbilled.isError && !unbilled.data ? (
            <div className="mt-1 text-xs text-slate-500">{UNBILLED_NOT_READ}</div>
          ) : (
            unbilledText && <div className="mt-1 text-xs text-slate-700">{unbilledText}</div>
          )}
        </div>

        <div>
          <label htmlFor={inputId} className={`block mb-1.5 ${LABEL_TEXT}`}>
            Credit limit
          </label>
          <div className="flex items-center gap-2">
            {/* Width needs "!": antd's own input-number width is unlayered CSS and would win over a plain utility. */}
            <InputNumber<number>
              id={inputId}
              className="!w-44"
              // No min or max: antd's field clamps a figure out of range only on Enter, after the save
              // has taken the figure from before, so one out of range is refused in words instead (limitProblem).
              controls={false}
              parser={creditLimitParser}
              placeholder="0"
              suffix={currency}
              value={draft}
              disabled={saving || !canManage}
              title={canManage ? undefined : "Only a manager can change the credit limit"}
              status={notANumber || ambiguity || limitProblem ? "error" : undefined}
              onInput={(text) => {
                setTyped(text);
                setRefused(null);
              }}
              // Leaving the field drops text that was no number: the field shows the saved limit again, and
              // the error goes with the text it was about (it stayed, with Save off, over an empty field).
              onBlur={dropTyped}
              onChange={setDraft}
              onPressEnter={ambiguity ? dropTyped : handleSave}
            />
            <Button type="primary" size="small" loading={saving} disabled={!dirty} onClick={handleSave}>
              Save
            </Button>
          </div>
          {notANumber && <div className="mt-1 text-xs text-red-600">Type the limit as a number, or empty the field for no limit.</div>}
          {(ambiguity ?? refused) && <div className="mt-1 max-w-[260px] text-xs text-red-600">{ambiguity ?? refused}</div>}
          {limitProblem && <div className="mt-1 text-xs text-red-600">{limitProblem}</div>}
        </div>
      </div>
    </SectionCard>
  );
}
