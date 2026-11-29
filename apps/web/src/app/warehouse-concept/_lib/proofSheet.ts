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
  /**
   * What the shipment declared when the warehouse informed Operations, and when that was (Test Council
   * S4-09): the "Declared" column prints these, so the evidence stays after Operations amend the job.
   * Left out when Operations were never informed: the shipment as it is now is printed, as before.
   */
  declaredAsTold?: { totals: CargoTotals; toldAt: string } | null;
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

/** What the shipment declared when Warehouse Concept last informed Operations, as the position's job section carries it. */
export interface DeclaredAsToldRead {
  state: "told" | "none" | "unread";
  figures: { pieces: number; kg: number; cbm: number; toldAt: string } | null;
}

/**
 * The declared figures the proof sheet prints (Test Council S4-09): what the shipment said when the
 * warehouse last told Operations - read on the server with the position's job section. Printed from the
 * shipment as it is today, a job amended to the measured figures after the B/L correction showed
 * "Declared 4.2, Measured 4.2, no difference": the evidence was gone. `linked`: the position has a shipment.
 * - ok with `asTold`: those figures ("told"); null when Operations were never informed ("none") or the
 *   position has no shipment - the shipment's figures of today are the declared ones then.
 * - not ok: not known yet, or it could not be read ("unread") - the sheet is not printed, so today's figures
 *   are never printed as the ones told (review of system-26: a failed browser read printed them so).
 */
export function proofDeclaredAsTold(linked: boolean, told: DeclaredAsToldRead | undefined): { ok: true; asTold: { totals: CargoTotals; toldAt: string } | null } | { ok: false; why: string } {
  if (!linked) return { ok: true, asTold: null };
  if (!told) return { ok: false, why: "What the shipment declared when Operations was informed is still being read" };
  if (told.state === "unread") return { ok: false, why: "What the shipment declared when Operations was informed could not be read just now — try again in a moment" };
  if (told.state === "none" || !told.figures) return { ok: true, asTold: null };
  const { toldAt, ...totals } = told.figures;
  return { ok: true, asTold: { totals, toldAt } };
}

/** Whether the shipment's figures of today differ from those told ("now on the shipment" is then printed beside them). */
export const declaredChanged = (told: CargoTotals, now: CargoTotals | null): boolean => !!now && (told.pieces !== now.pieces || Math.abs(told.kg - now.kg) >= 0.05 || Math.abs(told.cbm - now.cbm) >= 0.0005);

export function proofSheetHtml(p: ProofSheetInput): string {
  const told = p.declaredAsTold ?? null;
  const declared = told ? told.totals : p.declared;
  const nowDiffers = !!told && declaredChanged(told.totals, p.declared);
  const nowText =
    nowDiffers && p.declared
      ? `<div class="hint">Declared as told to Operations on ${escapeHtml(told!.toldAt)}. Now on the shipment: ${escapeHtml(`${n(p.declared.pieces, 0)} colli · ${n(p.declared.kg, 1)} kg · ${n(p.declared.cbm, 3)} CBM`)} — changed since.</div>`
      : told
        ? `<div class="hint">Declared as told to Operations on ${escapeHtml(told.toldAt)}.</div>`
        : "";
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
<tbody>${proofRows(declared, p.gate, p.measured).map((r) => `<tr>${cells(r)}</tr>`).join("")}</tbody></table>
${nowText}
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
