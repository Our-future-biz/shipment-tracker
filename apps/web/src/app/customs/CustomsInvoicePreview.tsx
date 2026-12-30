"use client";

import { useState } from "react";
import { Alert, Modal, Button } from "antd";
import { apiErrorMessage } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { money } from "@/lib/money";

import { billTo, type CustomsInvoiceDocument, invoiceWarnings, rateNote, rateText, sameDocument } from "./_lib/customsInvoice";
import { customsInvoiceHtml, invoiceIssueDate, invoiceRoute } from "./_lib/customsInvoiceHtml";
import { EMPTY, HINT, LABEL_TEXT, MODAL_TITLE } from "@/styles/ui";

// What the customer will get, before it is printed: the same look as the Quotation preview in Sales.
interface FieldProps {
  label: string;
  value?: string;
}

function Field({ label, value }: FieldProps) {
  return (
    <div className="flex text-[13px]">
      <span className="w-36 shrink-0 text-slate-500">{label}</span>
      <span className={`min-w-0 [overflow-wrap:anywhere] ${value ? "text-slate-700" : EMPTY}`}>{value || "—"}</span>
    </div>
  );
}

function SectionTitle({ children }: { children: string }) {
  return <h3 className={`mt-6 mb-2 ${LABEL_TEXT}`}>{children}</h3>;
}

interface CustomsInvoicePreviewProps {
  open: boolean;
  /** The invoice as it was just read, its shipment with it. */
  doc: CustomsInvoiceDocument;
  /** Reads it again, as it is saved this moment. */
  readAgain: () => Promise<CustomsInvoiceDocument>;
  onChanged: (doc: CustomsInvoiceDocument) => void;
  onClose: () => void;
}

export function CustomsInvoicePreview({ open, doc, readAgain, onChanged, onClose }: CustomsInvoicePreviewProps) {
  const toast = useToast();
  const [printing, setPrinting] = useState(false);
  const { shipment, issuedNumber, lines, total } = doc;
  const note = rateNote(total);
  const warnings = invoiceWarnings(doc);

  // Printed only as it is saved at this moment: read once more, and shown again first when someone changed it.
  const print = async () => {
    // Opened on the click, before the read, so the browser does not take it for a pop-up.
    const w = window.open("", "_blank");
    // A blocked pop-up must not look like a button that does nothing.
    if (!w) return toast.error("The browser blocked the print window. Allow pop-ups for this site and try again.");
    setPrinting(true);
    try {
      const now = await readAgain();
      if (!sameDocument(now, doc)) {
        w.close();
        onChanged(now);
        toast.warning("The invoice was changed meanwhile, so it was not printed. The preview shows it as it is now: check it and print again.");
        return;
      }
      w.document.write(customsInvoiceHtml(now));
      w.document.close();
      w.focus();
      w.print();
    } catch (e) {
      w.close();
      toast.error(`Not printed, the invoice could not be read again: ${apiErrorMessage(e)}`);
    } finally {
      setPrinting(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={820}
      title="Invoice preview"
      footer={[
        <Button key="cancel" onClick={onClose}>
          Cancel
        </Button>,
        <Button key="print" type="primary" loading={printing} disabled={total.amount === null} onClick={() => void print()}>
          Download / Print
        </Button>,
      ]}
    >
      {warnings.length > 0 && <Alert type="warning" showIcon className="!mb-3" message={warnings.join(" ")} />}
      <div className="bg-white">
        <div className="bg-slate-800 text-white rounded-t-lg px-6 py-4 flex items-start justify-between">
          <div>
            {/* the modal title's type, in white on the document's dark band */}
            <div className={`${MODAL_TITLE} !text-white`}>Customs Invoice</div>
            <div className="tabular-nums text-xs text-slate-300">{issuedNumber || "—"}</div>
          </div>
          <div className="text-right">
            <div className="text-[13px]">Issued {invoiceIssueDate()}</div>
            <div className="tabular-nums text-xs text-slate-300">Job {shipment.jobNumber}</div>
          </div>
        </div>

        <div className="border border-t-0 border-slate-200 rounded-b-lg px-6 py-5">
          <SectionTitle>Bill to</SectionTitle>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
            <Field label="Customer" value={billTo(shipment)} />
            <Field label="Customer reference" value={shipment.customerReference} />
          </div>

          <SectionTitle>Shipment</SectionTitle>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
            <Field label="Internal reference" value={shipment.jobNumber} />
            <Field label="Direction" value={shipment.tradeDirection} />
            <Field label="Port of Loading → Port of Discharge" value={invoiceRoute(shipment)} />
            <Field label="Customs procedure" value={shipment.customsProcedure} />
            <Field label="MRN number" value={shipment.mrn} />
            <Field label="Container number" value={shipment.containerNumber} />
            <Field label="House BoL number" value={shipment.houseBolNumber} />
          </div>

          <SectionTitle>Charges</SectionTitle>
          {/* Amounts are never broken: on a phone a long one scrolls inside the page of the invoice. */}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="bg-slate-50 text-left">
                  <th className={`border border-slate-200 px-2.5 py-1.5 ${LABEL_TEXT}`}>Category</th>
                  <th className={`border border-slate-200 px-2.5 py-1.5 ${LABEL_TEXT}`}>Currency</th>
                  <th className={`border border-slate-200 px-2.5 py-1.5 text-right ${LABEL_TEXT}`}>Value</th>
                  {total.converted && (
                    <>
                      <th className={`border border-slate-200 px-2.5 py-1.5 text-right ${LABEL_TEXT}`}>Rate</th>
                      <th className={`border border-slate-200 px-2.5 py-1.5 text-right whitespace-nowrap ${LABEL_TEXT}`}>In {total.currency}</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {lines.length > 0 ? (
                  lines.map((l, i) => (
                    <tr key={i}>
                      <td className="border border-slate-200 px-2.5 py-1.5 [overflow-wrap:anywhere]">{l.category || "—"}</td>
                      <td className="border border-slate-200 px-2.5 py-1.5 whitespace-nowrap">{l.currency}</td>
                      <td className="border border-slate-200 px-2.5 py-1.5 text-right whitespace-nowrap">{money(l.value)}</td>
                      {total.converted && (
                        <>
                          <td className="border border-slate-200 px-2.5 py-1.5 text-right whitespace-nowrap tabular-nums">{rateText(total.lines[i]!.rate)}</td>
                          <td className="border border-slate-200 px-2.5 py-1.5 text-right whitespace-nowrap">{money(total.lines[i]!.net)}</td>
                        </>
                      )}
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td className="border border-slate-200 px-2.5 py-1.5" colSpan={3}>
                      —
                    </td>
                  </tr>
                )}
                {lines.length > 0 && (
                  <tr className="font-semibold">
                    <td className="border border-slate-200 px-2.5 py-1.5" colSpan={total.converted ? 4 : 2}>
                      Total
                    </td>
                    <td className="border border-slate-200 px-2.5 py-1.5 text-right whitespace-nowrap">
                      {total.amount === null ? <span className={EMPTY}>—</span> : `${total.currency} ${money(total.amount)}`}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {note && <p className={`${HINT} mt-2 mb-0`}>{note}</p>}
        </div>
      </div>
    </Modal>
  );
}
