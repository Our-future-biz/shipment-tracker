import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// What the month-end list wires up for a manager's "All invoices are in" of a box cost (Review 2 money M2, the owner's
// answer "Yes, add the tick"), read from its source: what the words' own tests (_lib/accruals, _lib/earnings) can't show.
const source = (file: string) => readFileSync(join(__dirname, file), "utf8");

describe("\"All invoices are in\" on the month-end accrual list (Review 2 money M2)", () => {
  const modal = source("AccrualsModal.tsx");
  const actions = modal.slice(modal.indexOf("function InvoicesInActions"));

  it("offers it beside each row's remarks, on the costs it is offered on", () => {
    expect(modal).toMatch(/\{accrualRemarks\(r\)\.join\(" · "\) \|\| <span className="text-slate-400">—<\/span>\}\s*<InvoicesInActions row=\{r\} \/>/);
    expect(actions).toMatch(/const costs = \(row\.costs \?\? \[\]\)\.filter\(\(c\) => invoicesInOffer\(c\)\.tick \|\| invoicesInOffer\(c\)\.undo\)/);
  });

  it("asks first, then ticks with the invoices the list showed; Undo takes it back", () => {
    expect(actions).toMatch(/<Popconfirm[\s\S]*?description=\{invoicesInConfirmWords\(cost\.kind, row\.name\)\}[\s\S]*?okText="All invoices are in"[\s\S]*?onConfirm=\{\(\) => void run\(cost, true\)\}/);
    expect(actions).toMatch(/await invoicesIn\.mutateAsync\(\{ sailingId: row\.sailingId, kind: cost\.kind, confirmed, invoiced: cost\.booked \?\? \[\] \}\)/);
    expect(actions).toMatch(/onClick=\{\(\) => void run\(cost, false\)\}>\s*Undo/);
    // A ticked cost says who and when.
    expect(actions).toMatch(/\{holds && <span className="text-emerald-700">\{invoicesInTickedWords\(cost\.invoicesIn!\)\}<\/span>\}/);
    // A refusal - the invoices changed meanwhile - is said as the server words it.
    expect(actions).toMatch(/message\.error\(apiErrorMessage\(err\)\)/);
  });

  it("reads the list again after every tick or Undo, whatever the answer", () => {
    const hooks = readFileSync(join(__dirname, "../../../hooks/useCoLoadingServices.ts"), "utf8");
    const hook = hooks.slice(hooks.indexOf("export function useSailingInvoicesIn"));
    expect(hook).toMatch(/api\.shipments\.coLoadingSailingInvoicesIn\(sailingId, params\)/);
    expect(hook).toMatch(/onSettled: \(_answer, _error, \{ sailingId \}\) =>\s*Promise\.all\(\[qc\.invalidateQueries\(\{ queryKey: \[\.\.\.LIST_KEY, "accruals"\] \}\), qc\.invalidateQueries\(\{ queryKey: sailingKey\(sailingId\) \}\)\]\)/);
  });

  it("is offered to managers only: the list itself is", () => {
    const overview = source("CoLoadingOverview.tsx");
    expect(overview).toMatch(/\{isManager && <AccrualsModal /);
  });
});
