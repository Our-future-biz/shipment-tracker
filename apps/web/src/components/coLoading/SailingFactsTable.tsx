"use client";

import { Checkbox } from "antd";
import { factShown, type FactChange } from "@/lib/sailingFacts";
import { REF, TD, TH } from "@/styles/ui";

/** A value the sailing gives beside the one held now: one that would be replaced stands out, an empty one is only filled in. */
export function ChangeCells({ change }: { change: FactChange }) {
  return (
    <>
      <td className={TD}>{change.label}</td>
      <td className={`${TD} ${change.old ? "font-medium !text-amber-700" : "!text-slate-400"}`}>{factShown(change.field, change.old)}</td>
      <td className={`${TD} font-medium`}>{factShown(change.field, change.next)}</td>
    </>
  );
}

/** The shipments a sailing's vessel and dates would change, each to tick, with what it holds now and what it would get. */
export function SailingFactsTable({ facts, ticked, onTick }: { facts: readonly { shipmentId: string; jobNumber: string; changes: readonly FactChange[] }[]; ticked: readonly string[]; onTick: (shipmentIds: string[]) => void }) {
  const picked = facts.filter((f) => ticked.includes(f.shipmentId));
  return (
    <div className="max-h-[50vh] overflow-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className={`${TH} w-10`}>
              <Checkbox aria-label="Tick all shipments" checked={picked.length === facts.length} indeterminate={picked.length > 0 && picked.length < facts.length} onChange={(e) => onTick(e.target.checked ? facts.map((f) => f.shipmentId) : [])} />
            </th>
            <th className={TH}>Shipment</th>
            <th className={TH}>Field</th>
            <th className={TH}>Now</th>
            <th className={TH}>Becomes</th>
          </tr>
        </thead>
        <tbody>
          {facts.flatMap((f) =>
            f.changes.map((c, i) => (
              <tr key={`${f.shipmentId}-${c.field}`}>
                {i === 0 && (
                  <>
                    <td className={`${TD} align-top`} rowSpan={f.changes.length}>
                      <Checkbox aria-label={`Tick ${f.jobNumber}`} checked={ticked.includes(f.shipmentId)} onChange={(e) => onTick(e.target.checked ? [...ticked, f.shipmentId] : ticked.filter((id) => id !== f.shipmentId))} />
                    </td>
                    <td className={`${TD} ${REF} font-semibold align-top`} rowSpan={f.changes.length}>
                      {f.jobNumber}
                    </td>
                  </>
                )}
                <ChangeCells change={c} />
              </tr>
            )),
          )}
        </tbody>
      </table>
    </div>
  );
}
