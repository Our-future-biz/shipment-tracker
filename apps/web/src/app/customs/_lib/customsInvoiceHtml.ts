import { businessToday, formatDate } from "@/lib/date";
import { escapeHtml } from "@/lib/html";
import { money } from "@/lib/money";
import { billTo, type CustomsInvoiceDocument, type InvoicedShipment, rateNote, rateText } from "./customsInvoice";

export const invoiceRoute = (s: InvoicedShipment) => `${s.pol || "—"} → ${s.pod || "—"}`;

// The company's day (Prague), as the app writes dates: a UTC day would be yesterday's after midnight here.
export const invoiceIssueDate = () => formatDate(businessToday());

/** The invoice as the page the browser prints: client-facing, the same way as the quotation. */
export function customsInvoiceHtml({ shipment, issuedNumber, lines, total }: CustomsInvoiceDocument): string {
  const right = (text: string) => `<td style="text-align:right">${escapeHtml(text)}</td>`;
  const rows = lines
    .map(
      (l, i) => `<tr>
        <td class="category">${escapeHtml(l.category) || "—"}</td>
        <td>${escapeHtml(l.currency)}</td>
        ${right(money(l.value))}${total.converted ? right(rateText(total.lines[i]!.rate)) + right(money(total.lines[i]!.net)) : ""}
      </tr>`,
    )
    .join("");
  // In the table's body, after the lines: a <tfoot> is printed again at the foot of every page.
  const totalRow =
    lines.length > 0 && total.amount !== null
      ? `<tr class="totals"><td colspan="${total.converted ? 4 : 2}">Total</td>${right(`${total.currency} ${money(total.amount)}`)}</tr>`
      : "";
  const head = (text: string) => `<th style="text-align:right">${escapeHtml(text)}</th>`;
  const note = rateNote(total);
  const field = (label: string, value: string) =>
    `<div><span>${label}</span><div class="value">${escapeHtml(value) || "—"}</div></div>`;

  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(issuedNumber || shipment.jobNumber)}</title>
  <style>
    /* Backgrounds are part of the document - the header is white on dark - so they print as shown. */
    * { font-family: Arial, Helvetica, sans-serif; box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; padding: 32px; color: #1e293b; }
    .header { background: #1e293b; color: #fff; padding: 20px 24px; border-radius: 8px; display: flex; justify-content: space-between; align-items: flex-start; }
    .header h1 { font-size: 20px; margin: 0 0 6px; }
    .header .ref { font-family: monospace; font-size: 13px; opacity: .85; }
    .header .right { text-align: right; font-size: 13px; }
    .header .right .meta { font-size: 12px; opacity: .85; margin-top: 4px; }
    h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .05em; color: #64748b; margin: 24px 0 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    tr { break-inside: avoid; }
    th, td { border: 1px solid #e2e8f0; padding: 6px 10px; text-align: left; white-space: nowrap; }
    /* Only the category wraps: a currency or an amount broken over two lines can be misread. */
    td.category { white-space: normal; overflow-wrap: anywhere; width: 100%; }
    th { background: #f8fafc; }
    .note { font-size: 12px; color: #64748b; margin: 8px 0 0; }
    tr.totals td { background: #f1f5f9; font-weight: bold; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 24px; font-size: 13px; }
    /* The label and its value side by side, so a long value wraps in its own column. */
    .grid > div { display: flex; }
    .grid span { color: #64748b; flex: 0 0 140px; }
    .grid .value { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  </style></head><body>
    <div class="header">
      <div>
        <h1>Customs Invoice</h1>
        <div class="ref">${escapeHtml(issuedNumber) || "—"}</div>
      </div>
      <div class="right">
        <div>Issued ${escapeHtml(invoiceIssueDate())}</div>
        <div class="meta">Job ${escapeHtml(shipment.jobNumber)}</div>
      </div>
    </div>

    <h2>Bill to</h2>
    <div class="grid">
      ${field("Customer", billTo(shipment))}
      ${field("Customer reference", shipment.customerReference)}
    </div>

    <h2>Shipment</h2>
    <div class="grid">
      ${field("Internal reference", shipment.jobNumber)}
      ${field("Direction", shipment.tradeDirection)}
      ${field("Port of Loading → Port of Discharge", invoiceRoute(shipment))}
      ${field("Customs procedure", shipment.customsProcedure)}
      ${field("MRN number", shipment.mrn)}
      ${field("Container number", shipment.containerNumber)}
      ${field("House BoL number", shipment.houseBolNumber)}
    </div>

    <h2>Charges</h2>
    <table>
      <thead><tr><th>Category</th><th>Currency</th>${head("Value")}${total.converted ? head("Rate") + head(`In ${total.currency}`) : ""}</tr></thead>
      <tbody>${rows || `<tr><td colspan="3">—</td></tr>`}${totalRow}</tbody>
    </table>
    ${note ? `<p class="note">${escapeHtml(note)}</p>` : ""}
  </body></html>`;
}
