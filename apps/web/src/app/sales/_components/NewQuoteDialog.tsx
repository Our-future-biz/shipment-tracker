"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Checkbox, Select } from "antd";
import { CopyOutlined, FileAddOutlined } from "@ant-design/icons";
import { useQueryClient } from "@tanstack/react-query";
import { AppModal } from "@/components/AppModal";
import { invalidateQuoteLists } from "@/hooks/useSalesQuotes";
import { useQuoteCustomerFields } from "@/hooks/useQuoteCustomerFields";
import { fetchTermsTemplates } from "@/hooks/useTermsConditions";
import { useToast } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { quoteHref, type QuoteOrigin } from "../_lib/quoteHref";
import { SECTIONS, pickSections, type SectionKey } from "../_lib/quoteSections";
import { containerPricesNotice, type SalesQuote } from "../_lib/salesQuote";
import { withTemplateTerms } from "../_lib/shippingTerms";
import { SERVICE_TYPES, serviceTypeLabel, type SalesQuoteData } from "../_lib/types";
import { api, apiErrorMessage } from "@/lib/api";
import { QuotePicker } from "./QuotePicker";

interface NewQuoteDialogProps {
  open: boolean;
  onClose: () => void;
  // What the quote starts with - the customer it is made for - asked for once the creation is
  // confirmed. Without it the quote starts empty.
  start?: () => Promise<SalesQuoteData>;
  // The screen the quote is created on, when the new quote's page should lead back there.
  origin?: QuoteOrigin;
}

/**
 * What a new quote is created with: what it starts with, and the Freight Mode picked in the dialog.
 * The mode is asked before the quote exists because the reference carries its letters (QCZFCL…,
 * QCZAIR…): given with the create, the reference is right from the start instead of changing while
 * the quote is filled (User Council S17, owner's answer Q33).
 */
export function newQuoteData(start: SalesQuoteData, serviceType: string): SalesQuoteData {
  return { ...start, serviceType };
}

/**
 * What a new quote copied from an earlier one starts with: the ticked sections of that quote, taken
 * whole as Duplicate takes them. Made for a customer (`start`, from the customer's Quotes tab), the
 * quote is that customer's whatever the earlier quote's was: its Customer section is not copied.
 */
export function copiedQuoteStart(source: SalesQuoteData, checked: readonly SectionKey[], start: SalesQuoteData | null): SalesQuoteData {
  const sections = start ? checked.filter((s) => s !== "customer") : [...checked];
  return { ...(start ?? {}), ...pickSections(source, sections) };
}

// The Freight Mode of a quote, when it is one the dialog offers.
const offeredMode = (mode: string | undefined) => (mode && (SERVICE_TYPES as readonly string[]).includes(mode) ? mode : undefined);

type Step = "choose" | "blank" | "copy";
const ALL_SECTIONS = SECTIONS.map((s) => s.key);

// The confirmation behind every "New Quote": first whether the quote starts blank or as a copy of an
// earlier one, then its Freight Mode (and for a copy, which quote and which of its sections). The
// quote is created only on confirm, so an accidental click never burns a reference. The server
// assigns the reference while it creates the quote, so there is no number to show beforehand - the
// quote page that opens shows it.
export function NewQuoteDialog({ open, onClose, start, origin }: NewQuoteDialogProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const toast = useToast();
  const { withLiveContact } = useQuoteCustomerFields();
  const [step, setStep] = useState<Step>("choose");
  const [creating, setCreating] = useState(false);
  const [serviceType, setServiceType] = useState<string | undefined>(undefined);
  const [source, setSource] = useState<SalesQuote | null>(null);
  const [checked, setChecked] = useState<SectionKey[]>(ALL_SECTIONS);

  const reset = () => {
    setStep("choose");
    setServiceType(undefined);
    setSource(null);
    setChecked(ALL_SECTIONS);
  };
  const close = () => {
    reset();
    onClose();
  };
  const pickSource = (quote: SalesQuote | null) => {
    setSource(quote);
    // The copy starts in the earlier quote's Freight Mode; it can be changed before it is created.
    setServiceType(offeredMode(quote?.data?.serviceType));
  };

  // An earlier quote's container prices on a new quote of another mode, said before it is created.
  const pricesNotice = step === "copy" && source && serviceType ? containerPricesNotice({ ...copiedQuoteStart(source.data ?? {}, checked, null), serviceType }) : null;

  // What the new quote starts with: blank (or the customer it is made for), or a copy.
  const content = async (): Promise<SalesQuoteData> => {
    const own = start ? await start() : null;
    if (step !== "copy" || !source) return own ?? {};
    const copied = copiedQuoteStart(source.data ?? {}, checked, own);
    // The Shipping terms are the template's texts as they are now, and a contact person linked on
    // the earlier quote goes with it only while it is still a contact of that customer - as Duplicate.
    const templates = await fetchTermsTemplates(queryClient).catch(() => null);
    return withLiveContact(templates ? withTemplateTerms(copied, templates) : copied);
  };

  const confirm = async () => {
    if (!serviceType || (step === "copy" && !source)) return;
    setCreating(true);
    try {
      // The server makes the quote a Draft owned by whoever creates it, whatever it starts with.
      const { quote } = await api.quotes.salesQuoteCreate({ data: newQuoteData(await content(), serviceType) });
      // The new quote opens at once (User Council S22): the lists that show it refresh behind,
      // not first - waiting for them left the user looking at the list with the new number in it.
      void invalidateQuoteLists(queryClient);
      close();
      router.push(quoteHref(quote.quoteNumber, origin));
    } catch (err) {
      toast.error(`Failed to create quote - ${apiErrorMessage(err)}`);
    } finally {
      setCreating(false);
    }
  };

  const freightMode = (
    <>
      <label htmlFor="new-quote-freight-mode" className={`block ${LABEL_TEXT} mb-1`}>
        Freight mode
      </label>
      <Select
        id="new-quote-freight-mode"
        className="w-full"
        placeholder="Pick the freight mode"
        value={serviceType}
        onChange={setServiceType}
        disabled={creating}
        showSearch
        optionFilterProp="label"
        options={SERVICE_TYPES.map((mode) => ({ value: mode, label: serviceTypeLabel(mode) }))}
      />
      <div className={`${HINT} mt-2`}>The reference shows the freight mode (QCZFCL…, QCZAIR…), so it is asked first.</div>
    </>
  );

  const choice = (icon: ReactNode, title: string, text: string, to: Step) => (
    <button
      type="button"
      onClick={() => setStep(to)}
      className="w-full flex items-start gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-left cursor-pointer hover:border-indigo-400 hover:bg-indigo-50/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
    >
      <span className="mt-0.5 text-lg text-indigo-600" aria-hidden>
        {icon}
      </span>
      <span>
        <span className="block text-[14px] font-semibold text-slate-900">{title}</span>
        <span className={`block ${HINT}`}>{text}</span>
      </span>
    </button>
  );

  return (
    <AppModal
      open={open}
      // Once confirmed the quote is being created and its page will open: there is nothing left
      // to cancel, so the dialog waits for the server's answer.
      onClose={close}
      closable={!creating}
      title="Create new quote"
      subtitle={step === "choose" ? "Start from a blank quote, or copy an earlier one." : "A unique reference will be assigned when you confirm."}
      size="small"
      footer={
        <div className="flex justify-end gap-2">
          {step !== "choose" && (
            <Button className="mr-auto" onClick={() => setStep("choose")} disabled={creating}>
              Back
            </Button>
          )}
          <Button onClick={close} disabled={creating}>
            Cancel
          </Button>
          {step !== "choose" && (
            <Button type="primary" onClick={confirm} loading={creating} disabled={!serviceType || (step === "copy" && (!source || checked.length === 0))}>
              Create quote
            </Button>
          )}
        </div>
      }
    >
      {step === "choose" && (
        <div className="flex flex-col gap-2">
          {choice(<FileAddOutlined />, "Blank quote", "A new quote with nothing filled in yet.", "blank")}
          {choice(<CopyOutlined />, "Copy from a previous quote", "A new quote with its own reference, starting with what an earlier quote holds.", "copy")}
        </div>
      )}
      {step === "blank" && freightMode}
      {step === "copy" && (
        <div className="flex flex-col gap-4">
          <div>
            <span className={`block ${LABEL_TEXT} mb-1`}>Quote to copy</span>
            <QuotePicker value={source} onChange={pickSource} />
          </div>
          <div>
            <span className={`block ${LABEL_TEXT} mb-1`}>Sections to copy</span>
            <Checkbox.Group value={checked} onChange={(values) => setChecked(values as SectionKey[])} disabled={creating}>
              <div className="flex flex-col gap-1">
                {SECTIONS.map((section) => (
                  <Checkbox key={section.key} value={section.key} disabled={creating || (section.key === "customer" && !!start)}>
                    {section.label}
                    {section.key === "customer" && start ? <span className="text-slate-400"> (this customer&apos;s quote)</span> : null}
                  </Checkbox>
                ))}
              </div>
            </Checkbox.Group>
          </div>
          <div>{freightMode}</div>
          {pricesNotice && <Alert type="warning" showIcon message="Container prices will not count" description={pricesNotice} />}
        </div>
      )}
    </AppModal>
  );
}
