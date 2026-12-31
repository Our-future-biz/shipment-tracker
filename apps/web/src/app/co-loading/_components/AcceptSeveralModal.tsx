"use client";

import { useEffect, useState } from "react";
import { Button } from "antd";
import { AppModal } from "@/components/AppModal";
import { apiErrorMessage } from "@/lib/api";
import { HINT } from "@/styles/ui";
import { InChargeField, useInCharge } from "./AcceptWith";

export interface ToAccept {
  id: string;
  /** Its updatedAt as the page showed it. */
  expected: string;
  words: string;
  /** How long it waits: "for 4 days". */
  waits: string;
}

interface AcceptSeveralModalProps {
  /** null while the dialog is closed. */
  items: ToAccept[] | null;
  coordinatorIds: readonly string[];
  accept: (item: ToAccept, personInCharge: string) => Promise<{ jobNumber: string }>;
  /** Reads the lists again, once after the last of them. */
  refresh: () => Promise<unknown>;
  onClose: () => void;
}

type Result = { job: string } | { problem: string };

// Accept several bookings of a handling agent at once: one after another, each by the rules of its own answer. One that is
// refused - its party matched, the agent changed it - says why and is left waiting; the others go through.
export function AcceptSeveralModal({ items, coordinatorIds, accept, refresh, onClose }: AcceptSeveralModalProps) {
  const inCharge = useInCharge(coordinatorIds, items);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [running, setRunning] = useState(false);
  useEffect(() => setResults({}), [items]);
  const list = items ?? [];
  const done = Object.keys(results).length > 0 && !running;
  const failed = Object.values(results).filter((r) => "problem" in r).length;

  const run = async () => {
    setRunning(true);
    for (const item of list) {
      let result: Result;
      try {
        result = { job: (await accept(item, inCharge.value)).jobNumber };
      } catch (err) {
        result = { problem: apiErrorMessage(err) };
      }
      setResults((now) => ({ ...now, [item.id]: result }));
    }
    await refresh();
    setRunning(false);
  };

  return (
    <AppModal
      open={items !== null}
      onClose={running ? () => undefined : onClose}
      maskClosable={false}
      title={`Accept ${list.length} bookings?`}
      subtitle="Each becomes a shipment of its own."
      footer={
        <div className="flex justify-end gap-2">
          {done ? (
            <Button type="primary" onClick={onClose}>
              Close
            </Button>
          ) : (
            <>
              <Button onClick={onClose} disabled={running}>
                Cancel
              </Button>
              <Button type="primary" loading={running} onClick={() => void run()}>
                Accept {list.length}
              </Button>
            </>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-3 text-[13px] text-slate-700">
        <ul className="m-0 max-h-[320px] list-none overflow-auto rounded border border-slate-200 p-0">
          {list.map((item) => {
            const result = results[item.id];
            return (
              <li key={item.id} className="border-b border-slate-100 px-3 py-2 last:border-b-0 [overflow-wrap:anywhere]">
                {item.words} <span className="text-[12px] text-slate-500">· waits {item.waits}</span>
                {result && <span className={`block font-semibold ${"job" in result ? "text-green-700" : "text-red-600"}`}>{"job" in result ? `Accepted: ${result.job || "done"}` : `Left waiting: ${result.problem}`}</span>}
              </li>
            );
          })}
        </ul>
        {done ? (
          <p className="m-0" role="status">
            {list.length - failed} accepted{failed > 0 ? `, ${failed} left waiting. Answer ${failed === 1 ? "it" : "them"} one by one.` : "."}
          </p>
        ) : (
          <>
            <InChargeField id="accept-several-person" inCharge={inCharge} />
            <p className={`${HINT} m-0`}>One whose party matched in sanctions screening is left waiting: a manager answers it on its own.</p>
          </>
        )}
      </div>
    </AppModal>
  );
}
