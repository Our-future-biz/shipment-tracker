import { escapeHtml } from "@/lib/html";
import { lineCbm, pctText, toNum, wm, type CargoTotals, type RemeasureLine } from "./cargoCompare";

// The remeasurement proof sheet (Owl Council 2, S5: only the survey printed, so a remeasure dispute
// had nothing to show the customer). One page: who and what, declared against gate against
// measured, the measured lines one by one, the re-weigh, and who measured when. Built as a page of
// its own for the browser's print - nothing is stored or sent.

export interface ProofSheetInput {
  /** The position's reference (WCZ...). */
  ref: string;
  jobNumber: string;
  customer: string;
  containerNumber: string;
  declared: CargoTotals | null;
  gate: CargoTotals | null;
  measured: CargoTotals | null;
  /** The saved measured lines. */
  lines: RemeasureLine[];
  /** When the lines were saved, as the app writes it; "" when not known. */
  savedAt: string;
  reweigh: { weighedKg: number; weighedAt: string; weighedBy: string; declaredKg: number | null; variancePct: number | null; flagged: boolean } | null;
  /** The company's tolerance, as words ("5 %"). */
  tolerance: string;
  /** The warehouse's note on the remeasurement. */
  note: string;
  printedAt: string;
}

const n = (v: number | null | undefined, digits: number) => (v != null && v > 0 ? v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "—");
const diff = (a: number | null | undefined, b: number | null | undefined, digits: number) => {
  if (!a || !b || a <= 0 || b <= 0) return "—";
  const d = b - a;
  if (Math.abs(d) < 10 ** -digits / 2) return "none";
  return `${d > 0 ? "+" : "−"}${Math.abs(d).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })} (${pctText((b - a) / a)})`;
};

/** The comparison rows: label, declared, gate, measured, measured against declared. */
export function proofRows(declared: CargoTotals | null, gate: CargoTotals | null, measured: CargoTotals | null): string[][] {
  const row = (label: string, pick: (t: CargoTotals) => number, digits: number) => {
    const [d, g, m] = [declared, gate, measured].map((t) => (t ? pick(t) : null));
    return [label, n(d, digits), n(g, digits), n(m, digits), diff(d, m, digits)];
  };
  return [row("Colli", (t) => t.pieces, 0), row("Gross weight (kg)", (t) => t.kg, 1), row("Volume (CBM)", (t) => t.cbm, 3), row("Chargeable W/M", (t) => wm(t), 2)];
}

/** The measured lines as rows: no., colli, L, W, H (cm), kg per piece, total kg, CBM - each as typed. */
export function proofLineRows(lines: RemeasureLine[]): string[][] {
  return lines.map((l, i) => {
    const cbm = lineCbm(l);
    const kg = (toNum(l.pieces) || 0) * (toNum(l.weightPerPcKg) || 0);
    return [String(i + 1), l.pieces || "—", l.lengthCm || "—", l.widthCm || "—", l.heightCm || "—", l.weightPerPcKg || "—", kg > 0 ? kg.toFixed(1) : "—", cbm > 0 ? cbm.toFixed(3) : "—"];
  });
}

export function proofSheetHtml(p: ProofSheetInput): string {
  const cells = (r: string[], tag = "td") => r.map((c) => `<${tag}>${escapeHtml(c)}</${tag}>`).join("");
  const kv = (k: string, v: string) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v || "—")}</td></tr>`;
  const rw = p.reweigh;
  const reweighText = rw
    ? `${n(rw.weighedKg, 1)} kg on ${rw.weighedAt}${rw.weighedBy ? ` by ${rw.weighedBy}` : ""}` +
      (rw.declaredKg ? ` — declared ${n(rw.declaredKg, 1)} kg, ${pctText(rw.variancePct)}${rw.flagged ? ` (more than ${p.tolerance})` : ` (within ${p.tolerance})`}` : "")
    : "not re-weighed";
  return `<!doctype html><html><head><title>Remeasurement ${escapeHtml(p.ref)}</title>
<style>body{font-family:Arial,sans-serif;font-size:12px;margin:32px;color:#1e293b}h1{font-size:20px;margin:0 0 4px}h2{font-size:13px;margin:22px 0 0}
table{border-collapse:collapse;width:100%;margin-top:8px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top}
th{color:#64748b;font-size:11px;text-transform:uppercase}.kv th{width:220px}.num td:not(:first-child),.num th:not(:first-child){text-align:right}
.sig{display:flex;gap:24px;margin-top:48px}.sig div{flex:1;border-top:1px solid #1e293b;padding-top:6px}.hint{color:#64748b;margin-top:6px}</style></head><body>
<h1>${escapeHtml(p.ref)} — Remeasurement proof sheet</h1>
<div>${escapeHtml([p.jobNumber && `Job ${p.jobNumber}`, p.customer && `Customer ${p.customer}`, p.containerNumber && `Container ${p.containerNumber}`].filter(Boolean).join(" · ") || "—")}</div>
<h2>Declared against measured</h2>
<table class="num"><thead><tr>${cells(["", "Declared", "Received at the gate", "Measured", "Measured against declared"], "th")}</tr></thead>
<tbody>${proofRows(p.declared, p.gate, p.measured).map((r) => `<tr>${cells(r)}</tr>`).join("")}</tbody></table>
<div class="hint">Tolerance: any colli difference, or more than ${escapeHtml(p.tolerance)} on weight / volume.</div>
<h2>Measured lines</h2>
${
  p.lines.length
    ? `<table class="num"><thead><tr>${cells(["No.", "Colli", "L (cm)", "W (cm)", "H (cm)", "Kg per piece", "Weight (kg)", "Volume (CBM)"], "th")}</tr></thead><tbody>${proofLineRows(p.lines).map((r) => `<tr>${cells(r)}</tr>`).join("")}</tbody></table>`
    : `<div class="hint">No measured lines saved.</div>`
}
<table class="kv">
${kv("Lines saved", p.savedAt)}
${kv("Re-weigh", reweighText)}
${kv("Warehouse note", p.note)}
${kv("Printed", p.printedAt)}
</table>
<div class="sig"><div>Measured by</div><div>Checked by</div></div>
</body></html>`;
}

/** Whether there is anything to print: saved lines, or a re-weigh. */
export const proofSheetReady = (lines: RemeasureLine[], reweigh: unknown): boolean => lines.some((l) => toNum(l.pieces) > 0) || !!reweigh;
