"use client";

import { Alert, Checkbox, Radio } from "antd";
import type { interfaces } from "@/lib/api/client";
import { splitWeightWords } from "@/lib/splitWeight";
import { missingWm, onlyCancelled, splitMethodOptions, withOwnCost, type MasterInvoiceRow, type SplitMethod } from "../_lib/masterInvoice";
import { EMPTY, HINT, LABEL_TEXT, TD, TD_TOTAL, TH } from "@/styles/ui";

const costText = (c: interfaces.CostSplitExisting) => `${c.realAmount} ${c.realCurrency}${c.invoiceNumber ? ` · ${c.invoiceNumber}` : ""}`;

const DASH = <span className={EMPTY}>—</span>;

export interface MasterInvoiceShipment extends MasterInvoiceRow {
  /** Shipper, else consignee, so the user can tell the shipments apart. */
  party: string;
  cancelled: boolean;
  /** Not in the master job's box (Short-shipped): it starts unticked. */
  leftBehind: boolean;
  /** Weight in tons and volume in cbm; W/M (freightTon) is the greater of the two, by air the chargeable weight in tonnes. */
  tons: number;
  cbm: number;
}

interface MasterInvoiceShipmentsProps {
  rows: MasterInvoiceShipment[];
  ticked: ReadonlySet<string>;
  onTick: (shipmentId: string, ticked: boolean) => void;
  onTickAll: (ticked: boolean) => void;
  method: SplitMethod | null;
  onMethod: (method: SplitMethod) => void;
  /** An air master job: split by chargeable weight, not by W/M. */
  byChargeableWeight: boolean;
  /** After reading: each ticked shipment's part as the server splits it. */
  parts?: Record<string, string | null>;
  /** An invoice for the whole master job: what each shipment gets once the split is processed, and what it has already. */
  onMasterJob?: readonly interfaces.MasterJobInvoicePart[];
  /** With no shipment yet, or only cancelled ones, the cost goes onto the master job itself. */
  costStays?: boolean;
  /** Its shipments are being read. */
  loading?: boolean;
  currency?: string;
}

// The shipments of the master job an invoice is read for: the user ticks the ones it covers and picks how it is split
// over them. Once read, each ticked shipment shows its part. One for the whole master job goes onto the master job's own
// line, so its parts are the split's: a cancelled or Short-shipped shipment gets none, a billed one keeps what it was billed with, and a
// real cost a shipment has of its own is shown beside its part.
export function MasterInvoiceShipments({
  rows,
  ticked,
  onTick,
  onTickAll,
  method,
  onMethod,
  byChargeableWeight,
  parts: given,
  onMasterJob,
  costStays = false,
  loading = false,
  currency,
}: MasterInvoiceShipmentsProps) {
  const words = splitWeightWords(byChargeableWeight);
  const tickable = onMasterJob ? rows.filter((r) => !r.cancelled) : rows;
  const tickedCount = rows.filter((r) => ticked.has(r.shipmentId)).length;
  const noWm = method ? missingWm(rows, ticked, method) : [];
  const standing = new Map((onMasterJob ?? []).map((p) => [p.shipmentId, p]));
  const parts = onMasterJob ? Object.fromEntries(onMasterJob.map((p) => [p.shipmentId, p.amount])) : given;
  const showParts = !!parts;
  // Totals of the ticked shipments: what the invoice is split over.
  const tickedRows = rows.filter((r) => ticked.has(r.shipmentId));
  const sum = (pick: (r: MasterInvoiceShipment) => number) =>
    tickedRows.reduce((n, r) => n + pick(r), 0);
  // On the master job's own line a billed Short-shipped shipment keeps what it was billed with, ticked or not.
  const hasPart = (r: MasterInvoiceShipment) => ticked.has(r.shipmentId) || (!!standing.get(r.shipmentId)?.leftBehind && !!standing.get(r.shipmentId)?.billed);
  const partsTotal = rows.filter(hasPart).reduce((n, r) => n + (Number(parts?.[r.shipmentId] ?? 0) || 0), 0);

  const ownBeside = withOwnCost(onMasterJob ?? []).filter((id) => ticked.has(id));

  return (
    <div>
      <div className={`${LABEL_TEXT} mb-1.5`}>
        Split the invoice <span className="text-red-500">*</span>
      </div>
      <Radio.Group value={method} onChange={(e) => onMethod(e.target.value)} className="mb-3">
        {splitMethodOptions(words).map((o) => (
          <Radio key={o.value} value={o.value}>
            {o.label}
          </Radio>
        ))}
      </Radio.Group>

      <div className="border border-slate-200 rounded-lg overflow-hidden">
        <div className="flex items-center gap-2 px-3 py-2 bg-slate-50 border-b border-slate-200">
          <Checkbox
            checked={tickable.length > 0 && tickedCount === tickable.length}
            indeterminate={tickedCount > 0 && tickedCount < tickable.length}
            disabled={tickable.length === 0}
            onChange={(e) => onTickAll(e.target.checked)}
            aria-label="Tick all shipments"
          />
          <span className="text-xs font-semibold text-slate-700">
            {tickedCount} of {rows.length} shipment{rows.length === 1 ? "" : "s"} ticked
          </span>
        </div>
        {rows.length === 0 ? (
          <p className={`m-0 px-3 py-4 ${HINT}`}>{loading ? "Reading the master job's shipments…" : costStays ? "This master job has no shipments yet. The cost goes onto the master job; link a shipment and process the split later." : "This master job has no shipments."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse">
              <thead>
                <tr>
                  <th className={`${TH} w-8`} />
                  <th className={TH}>Internal Reference</th>
                  <th className={TH}>Shipper / Consignee</th>
                  <th className={`${TH} !text-right`}>Weight (t)</th>
                  <th className={`${TH} !text-right`}>Volume (cbm)</th>
                  <th className={`${TH} !text-right`}>{words.head}</th>
                  {showParts && (
                    <th className={`${TH} !text-right`}>
                      Part{currency ? ` (${currency})` : ""}
                    </th>
                  )}
                  {onMasterJob && <th className={TH}>Its own real cost</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const on = ticked.has(r.shipmentId);
                  const its = standing.get(r.shipmentId);
                  const part = parts?.[r.shipmentId];
                  // An unticked shipment is greyed out ("!": TD's own colour would win otherwise).
                  const td = on ? TD : `${TD} !text-slate-400`;
                  return (
                    <tr key={r.shipmentId}>
                      <td className={`${td} pl-3`}>
                        <Checkbox
                          checked={on}
                          disabled={!!onMasterJob && r.cancelled}
                          onChange={(e) => onTick(r.shipmentId, e.target.checked)}
                          aria-label={`Tick ${r.jobNumber}`}
                        />
                      </td>
                      <td className={`${td} tabular-nums`}>
                        {r.jobNumber}
                        {r.cancelled && <span className="block text-[12px] text-amber-600">{onMasterJob ? "Cancelled: gets no part" : "Cancelled"}</span>}
                        {(r.leftBehind || its?.leftBehind) && !r.cancelled && <span className="block text-[12px] text-amber-600">{onMasterJob && !its?.billed ? "Short-shipped: gets no part" : "Short-shipped"}</span>}
                      </td>
                      <td className={`${td} max-w-[220px] truncate`} title={r.party}>
                        {r.party || DASH}
                      </td>
                      <td className={`${td} text-right tabular-nums`}>{r.tons.toFixed(3)}</td>
                      <td className={`${td} text-right tabular-nums`}>{r.cbm.toFixed(3)}</td>
                      <td
                        className={`${td} text-right tabular-nums font-semibold ${on && method === "wm" && r.freightTon <= 0 ? "!text-red-600" : ""}`}
                      >
                        {words.figure(r.freightTon)}
                      </td>
                      {showParts && (
                        <td className={`${td} text-right tabular-nums font-semibold`}>
                          {hasPart(r) && part ? part : DASH}
                          {hasPart(r) && its?.billed && <span className="block text-[12px] font-normal text-slate-500">Billed: it stays</span>}
                          {on && its?.byTrucking && <span className="block text-[12px] font-normal text-slate-500">From Trucking: no part</span>}
                        </td>
                      )}
                      {onMasterJob && (
                        <td className={td}>
                          {on && !its?.own.length && <span className="text-slate-400">none</span>}
                          {on &&
                            its?.own.map((c, i) => (
                              <span key={i} className="block text-amber-600">
                                {costText(c)}
                              </span>
                            ))}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50">
                  <td className={TD_TOTAL} />
                  <td className={TD_TOTAL} colSpan={2}>
                    Total of {tickedCount} ticked
                  </td>
                  <td className={`${TD_TOTAL} text-right tabular-nums`}>{sum((r) => r.tons).toFixed(3)}</td>
                  <td className={`${TD_TOTAL} text-right tabular-nums`}>{sum((r) => r.cbm).toFixed(3)}</td>
                  <td className={`${TD_TOTAL} text-right tabular-nums`}>
                    {words.figure(sum((r) => r.freightTon))}
                  </td>
                  {showParts && (
                    <td className={`${TD_TOTAL} text-right tabular-nums`}>
                      {partsTotal !== 0 ? partsTotal.toFixed(2) : DASH}
                    </td>
                  )}
                  {onMasterJob && <td className={TD_TOTAL} />}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {costStays && !onMasterJob && onlyCancelled(rows) && (
        <p className={`mt-1.5 mb-0 ${HINT}`}>All shipments of this master job are cancelled. The cost goes onto the master job, and none of them gets a part; one whose House B/L a line names still takes that line.</p>
      )}
      {noWm.length > 0 && (
        <Alert
          className="mt-3"
          type="warning"
          showIcon
          message={`No weight or volume on ${noWm.map((r) => r.jobNumber).join(", ")}: add it on the shipment, untick it, or split per shipment.`}
        />
      )}
      {ownBeside.length > 0 && (
        <Alert
          className="mt-3"
          type="warning"
          showIcon
          message={`${rows.filter((r) => ownBeside.includes(r.shipmentId)).map((r) => r.jobNumber).join(", ")}: a real cost of this charge of its own already`}
          description="It stays, and counts beside the part from the master job. If it is the same cost, untick the shipment here, or delete that cost on its Costs Breakdown."
        />
      )}
    </div>
  );
}
