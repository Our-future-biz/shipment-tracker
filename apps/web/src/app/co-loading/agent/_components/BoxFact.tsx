import type { ReactNode } from "react";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { LABEL_TEXT } from "@/styles/ui";

/** A labelled fact of a sailing or its box; "-" while there is none. */
export const BoxFact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0">
    <div className={LABEL_TEXT}>{label}</div>
    <div className="mt-0.5 text-[13px] font-medium text-slate-900 [overflow-wrap:anywhere]">{children || EMPTY_CELL}</div>
  </div>
);
