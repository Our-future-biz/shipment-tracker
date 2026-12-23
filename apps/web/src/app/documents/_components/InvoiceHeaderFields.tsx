"use client";

import { Button, Input, Select } from "antd";
import { SupplierPicker, type SupplierValue } from "@/components/SupplierPicker";
import { LABEL_TEXT } from "@/styles/ui";
import { readDay } from "../_lib/invoiceLines";
import { currencyOptions, currencyProblem, readCurrency, type InvoiceExtracted } from "../_lib/extraction";

interface InvoiceHeaderFieldsProps {
  /** "Invoice" or "Credit note", as the labels name it. */
  docWord: string;
  data: InvoiceExtracted;
  onChange: (patch: Partial<InvoiceExtracted>) => void;
  /** The total can be posted (an invoice's above 0, a credit note's other than 0). */
  totalValid: boolean;
  /** Why the total without VAT can't be posted; "" when it can. */
  netProblem: string;
  className?: string;
  /**
   * Given where the invoice is booked on Accounts Payable: its supplier is picked from the Customer Database
   * (Council Outlay 9, D13) in place of the vendor typed, which the pick replaces with the company's name.
   */
  supplier?: { supplierCustomerId: string | null; onChange: (next: SupplierValue) => void };
}

const DATES = [
  { key: "invoice_date", label: "Issued" },
  { key: "due_date", label: "Due" },
] as const;

// The invoice's totals, currency, number, vendor and days as read, for the user to correct before it is
// posted. The jobs bear the total without VAT, the supplier is owed the one with it. A currency that is no code is not guessed: it is marked, and the user chooses one.
export function InvoiceHeaderFields({ docWord, data, onChange, totalValid, netProblem, className = "", supplier }: InvoiceHeaderFieldsProps) {
  const currency = readCurrency(data.currency);
  const problem = currencyProblem(data.currency);
  return (
    <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 ${className}`}>
      <div>
        <div className={`${LABEL_TEXT} mb-1.5`}>
          {docWord} total with VAT <span className="text-red-500">*</span>
        </div>
        <Input
          aria-label={`${docWord} total with VAT`}
          value={data.total_amount ?? ""}
          onChange={(e) => onChange({ total_amount: e.target.value })}
          status={totalValid ? undefined : "error"}
        />
      </div>
      <div>
        <div className={`${LABEL_TEXT} mb-1.5`}>
          Total without VAT <span className="text-red-500">*</span>
        </div>
        <Input
          aria-label="Total without VAT"
          value={data.total_net ?? ""}
          onChange={(e) => onChange({ total_net: e.target.value })}
          status={netProblem ? "error" : undefined}
        />
        {netProblem && (
          <p className="mt-1 mb-0 text-[12px] text-red-600">
            {netProblem}{" "}
            <Button type="link" size="small" className="px-0!" disabled={!totalValid} onClick={() => onChange({ total_net: data.total_amount })}>
              No VAT: same as the total
            </Button>
          </p>
        )}
      </div>
      <div>
        <div className={`${LABEL_TEXT} mb-1.5`}>
          Currency <span className="text-red-500">*</span>
        </div>
        <Select
          className="w-full"
          showSearch
          aria-label={`${docWord} currency`}
          placeholder="Choose"
          value={currency || undefined}
          status={problem ? "error" : undefined}
          onChange={(v: string) => onChange({ currency: v })}
          options={currencyOptions(currency)}
        />
        {problem && <p className="mt-1 mb-0 text-[12px] text-red-600">{problem}</p>}
      </div>
      <div>
        <div className={`${LABEL_TEXT} mb-1.5`}>
          {docWord} number <span className="text-red-500">*</span>
        </div>
        <Input
          aria-label={`${docWord} number`}
          value={data.invoice_number ?? ""}
          onChange={(e) => onChange({ invoice_number: e.target.value })}
          status={data.invoice_number?.trim() ? undefined : "error"}
        />
      </div>
      {supplier ? (
        <div>
          <div className={`${LABEL_TEXT} mb-1.5`}>
            Supplier <span className="text-red-500">*</span>
          </div>
          <SupplierPicker
            size="middle"
            ariaLabel="Supplier"
            placeholder="Pick from the Customer Database"
            value={{ name: data.vendor ?? "", supplierCustomerId: supplier.supplierCustomerId }}
            onChange={supplier.onChange}
          />
          {!supplier.supplierCustomerId && (
            <p className="mt-1 mb-0 text-[12px] text-red-600">
              Pick the supplier from the Customer Database: the {docWord.toLowerCase()} is booked for it on Accounts Payable.
            </p>
          )}
        </div>
      ) : (
        <div>
          <div className={`${LABEL_TEXT} mb-1.5`}>Vendor</div>
          <Input aria-label="Vendor" value={data.vendor ?? ""} onChange={(e) => onChange({ vendor: e.target.value })} />
        </div>
      )}
      {DATES.map(({ key, label }) => {
        const unread = !!data[key]?.trim() && !readDay(data[key]);
        return (
          <div key={key}>
            <div className={`${LABEL_TEXT} mb-1.5`}>{label}</div>
            <Input
              aria-label={label}
              placeholder="DD.MM.YYYY"
              value={data[key] ?? ""}
              onChange={(e) => onChange({ [key]: e.target.value })}
              status={unread ? "warning" : undefined}
            />
            {unread && <p className="mt-1 mb-0 text-[12px] text-amber-600">Not a clear date: left out unless written as DD.MM.YYYY.</p>}
          </div>
        );
      })}
    </div>
  );
}
