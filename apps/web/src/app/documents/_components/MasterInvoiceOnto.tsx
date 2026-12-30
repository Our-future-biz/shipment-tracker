"use client";

import { Alert, Button, Select } from "antd";
import { useProcessMasterJobSplit } from "@/hooks/useProcessMasterJobSplit";
import type { interfaces } from "@/lib/api/client";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { NEW_LINE, ontoOptions } from "../_lib/masterInvoice";

interface MasterInvoiceOntoProps {
  /** Where the server puts the invoice, and what else it may go onto */
  result: Pick<interfaces.MasterJobInvoiceResult, "lines" | "ontoLineId" | "choose">;
  /** What to know before it is posted (ontoNotes) */
  notes: string[];
  onChoose: (lineId: string) => void;
  /** The server is asked again: the choice waits */
  asking: boolean;
}

// An invoice for the whole master job goes onto the master job's own cost line of the charge, where its estimate stands
// (Council Outlay 17, R1). The server picks the line; the user may choose another, and has to when a real cost typed
// there without an invoice number may be this very invoice.
export function MasterInvoiceOnto({ result, notes, onChoose, asking }: MasterInvoiceOntoProps) {
  return (
    <div className="mb-4">
      <div className={`${LABEL_TEXT} mb-1.5`}>
        Goes onto the master job&apos;s cost line <span className="text-red-500">*</span>
      </div>
      <Select
        className="w-full max-w-xl"
        aria-label="Goes onto the master job's cost line"
        placeholder="Choose the line…"
        disabled={asking}
        value={result.choose ? undefined : (result.ontoLineId ?? NEW_LINE)}
        onChange={onChoose}
        options={ontoOptions(result.lines)}
      />
      {result.choose && (
        <Alert
          className="mt-2"
          type="warning"
          showIcon
          message="The master job has a real cost of this charge without an invoice number"
          description="Choose it if it is this invoice's: its amount and number are taken from the invoice. If it is another cost, choose a new line."
        />
      )}
      {notes.length > 0 && (
        <ul className={`mt-2 mb-0 pl-4 ${HINT}`}>
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "Process the split" on the last page of the reading: the same as on the master job's Costs. */
export function ProcessSplitButton({ masterJobId, primary }: { masterJobId: string; primary: boolean }) {
  const split = useProcessMasterJobSplit(masterJobId);
  return (
    <Button type={primary && !split.isSuccess ? "primary" : "default"} loading={split.isPending} disabled={split.isSuccess} onClick={() => split.mutate()}>
      {split.isSuccess ? "The split is processed" : "Process the split"}
    </Button>
  );
}
