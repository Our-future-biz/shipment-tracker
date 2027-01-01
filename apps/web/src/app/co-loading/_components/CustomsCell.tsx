import { EMPTY_CELL } from "@/components/EmptyCell";
import type { interfaces } from "@/lib/api/client";
import { REF } from "@/styles/ui";

// A linked shipment's customs facts (Council Outlay 19, C5), read from the shipment: the status it shows, its MRN - said in
// amber where export cargo has none - and the customs office of its T1. A dash where customs does not clear it.
export function CustomsCell({ customs, exportMrn }: { customs: interfaces.CoLoadingCustomsFacts | null | undefined; exportMrn?: "given" | "missing" }) {
  if (!customs) return EMPTY_CELL;
  return (
    <div className="flex flex-col items-start gap-0.5 text-[12px] [overflow-wrap:anywhere]">
      <span>{customs.status}</span>
      {customs.mrn && <span className={`text-[11px] text-slate-600 ${REF}`}>MRN {customs.mrn}</span>}
      {exportMrn === "missing" && <span className="text-[11px] font-semibold text-amber-700">{customs.mrn ? "Not a valid MRN" : "No export MRN"}</span>}
      {customs.office && <span className="text-[11px] text-slate-500">T1 office {customs.office}</span>}
    </div>
  );
}
