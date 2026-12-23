"use client";

import { Alert, Checkbox, Radio } from "antd";
import type { interfaces } from "@/lib/api/client";
import {
  missingWm,
  SPLIT_METHOD_OPTIONS,
  type MasterInvoiceRow,
  type SplitMethod,
} from "../_lib/masterInvoice";
import { EMPTY, HINT, LABEL_TEXT, TD, TD_TOTAL, TH } from "@/styles/ui";

const costText = (c: interfaces.CostSplitExisting) => `${c.realAmount} ${c.realCurrency}${c.invoiceNumber ? ` · ${c.invoiceNumber}` : ""}`;

const DASH = <span className={EMPTY}>—</span>;

export interface MasterInvoiceShipment extends MasterInvoiceRow {
  /** Shipper, else consignee, so the user can tell the shipments apart. */
  party: string;
  cancelled: boolean;
  /** Weight in tons and volume in cbm; W/M (freightTon) is the greater of the two. */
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
  /** After reading: each ticked shipment's part as the server splits it, and the cost it already has. */
  parts?: Record<string, string | null>;
  existing?: Record<string, interfaces.CostSplitExisting | null>;
  /** The shipments whose real cost is another invoice's: it stays and the part is added beside it, unless replaced. */
  beside?: ReadonlySet<string>;
  /** Each shipment's other real costs under the charge: they stay, and its part is added beside them. */
  others?: Record<string, interfaces.CostSplitExisting[]>;
  /** The billed shipments (an issued invoice not credited): a real cost they have stays, Replace or not. */
  billed?: ReadonlySet<string>;
  overwrite?: ReadonlySet<string>;
  onOverwrite?: (shipmentId: string, overwrite: boolean) => void;
  currency?: string;
}

// The shipments of the master job an invoice is read for: the user ticks the ones it covers and
// picks how it is split over them. Once read, each ticked shipment shows its part, and one that
// already has a real cost under the charge keeps it unless "Replace" is ticked: another invoice's with
// the part beside it, any other (maybe the same cost) without the part.
export function MasterInvoiceShipments({
  rows,
  ticked,
  onTick,
  onTickAll,
  method,
  onMethod,
  parts,
  existing,
  beside,
  others,
  billed,
  overwrite,
  onOverwrite,
  currency,
}: MasterInvoiceShipmentsProps) {
  const tickedCount = rows.filter((r) => ticked.has(r.shipmentId)).length;
  const noWm = method ? missingWm(rows, ticked, method) : [];
  const showParts = !!parts;
  const replaced = (id: string) => !!overwrite?.has(id) && !billed?.has(id);
  // A credit note adds a row of its own, so what a shipment has already doesn't come into it.
  const showExisting = showParts && !!existing;
  // Totals of the ticked shipments: what the invoice is split over.
  const tickedRows = rows.filter((r) => ticked.has(r.shipmentId));
  const sum = (pick: (r: MasterInvoiceShipment) => number) =>
    tickedRows.reduce((n, r) => n + pick(r), 0);
  const partsTotal = tickedRows.reduce((n, r) => n + (Number(parts?.[r.shipmentId] ?? 0) || 0), 0);

  // The part comes beside a cost that stays: another invoice's, or one on another line.
  const addedBeside = (id: string) => {
    const more = (others?.[id]?.length ?? 0) > 0;
    return beside?.has(id) ? more || !replaced(id) : more && (!existing?.[id] || replaced(id));
  };

  return (
    <div>
      <div className={`${LABEL_TEXT} mb-1.5`}>
        Split the invoice <span className="text-red-500">*</span>
      </div>
      <Radio.Group value={method} onChange={(e) => onMethod(e.target.value)} className="mb-3">
        {SPLIT_METHOD_OPTIONS.map((o) => (
          <Radio key={o.value} value={o.value}>
            {o.label}
          </Radio>
        ))}
      </Radio.Group>

      <div className="border border-slate-200 rounded-lg overflow-hidden">
        <div className="flex items-center gap-2 px-3 py-2 bg-slate-50 border-b border-slate-200">
          <Checkbox
            checked={rows.length > 0 && tickedCount === rows.length}
            indeterminate={tickedCount > 0 && tickedCount < rows.length}
            onChange={(e) => onTickAll(e.target.checked)}
            aria-label="Tick all shipments"
          />
          <span className="text-xs font-semibold text-slate-700">
            {tickedCount} of {rows.length} shipment{rows.length === 1 ? "" : "s"} ticked
          </span>
        </div>
        {rows.length === 0 ? (
          <p className={`m-0 px-3 py-4 ${HINT}`}>This master job has no shipments.</p>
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
                  <th className={`${TH} !text-right`}>W/M</th>
                  {showParts && (
                    <th className={`${TH} !text-right`}>
                      Part{currency ? ` (${currency})` : ""}
                    </th>
                  )}
                  {showExisting && <th className={TH}>Real cost now</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const on = ticked.has(r.shipmentId);
                  const had = existing?.[r.shipmentId];
                  const more = others?.[r.shipmentId] ?? [];
                  const part = parts?.[r.shipmentId];
                  // An unticked shipment is greyed out ("!": TD's own colour would win otherwise).
                  const td = on ? TD : `${TD} !text-slate-400`;
                  return (
                    <tr key={r.shipmentId}>
                      <td className={`${td} pl-3`}>
                        <Checkbox
                          checked={on}
                          onChange={(e) => onTick(r.shipmentId, e.target.checked)}
                          aria-label={`Tick ${r.jobNumber}`}
                        />
                      </td>
                      <td className={`${td} tabular-nums`}>
                        {r.jobNumber}
                        {r.cancelled && <span className="block text-[12px] text-amber-600">Cancelled</span>}
                      </td>
                      <td className={`${td} max-w-[220px] truncate`} title={r.party}>
                        {r.party || DASH}
                      </td>
                      <td className={`${td} text-right tabular-nums`}>{r.tons.toFixed(3)}</td>
                      <td className={`${td} text-right tabular-nums`}>{r.cbm.toFixed(3)}</td>
                      <td
                        className={`${td} text-right tabular-nums font-semibold ${on && method === "wm" && r.freightTon <= 0 ? "!text-red-600" : ""}`}
                      >
                        {r.freightTon.toFixed(3)}
                      </td>
                      {showParts && (
                        <td className={`${td} text-right tabular-nums font-semibold`}>
                          {on && part ? part : DASH}
                        </td>
                      )}
                      {showExisting && (
                        <td className={td}>
                          {on && had ? (
                            <span className="flex items-center gap-2">
                              <span className="text-amber-600">{costText(had)}</span>
                              {billed?.has(r.shipmentId) ? (
                                <span className={HINT}>Billed: it stays</span>
                              ) : (
                                <Checkbox
                                  checked={!!overwrite?.has(r.shipmentId)}
                                  onChange={(e) => onOverwrite?.(r.shipmentId, e.target.checked)}
                                >
                                  <span className="text-xs">Replace</span>
                                </Checkbox>
                              )}
                            </span>
                          ) : (
                            on && more.length === 0 && <span className="text-slate-400">none</span>
                          )}
                          {on && more.map((c, i) => (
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
                    {sum((r) => r.freightTon).toFixed(3)}
                  </td>
                  {showParts && (
                    <td className={`${TD_TOTAL} text-right tabular-nums`}>
                      {partsTotal !== 0 ? partsTotal.toFixed(2) : DASH}
                    </td>
                  )}
                  {showExisting && <td className={TD_TOTAL} />}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {noWm.length > 0 && (
        <Alert
          className="mt-3"
          type="warning"
          showIcon
          message={`No weight or volume on ${noWm.map((r) => r.jobNumber).join(", ")}: add it on the shipment, untick it, or split per shipment.`}
        />
      )}
      {showParts &&
        rows.some(
          (r) =>
            ticked.has(r.shipmentId) && existing?.[r.shipmentId] && !beside?.has(r.shipmentId) && !replaced(r.shipmentId),
        ) && (
          <p className={`mt-2 mb-0 ${HINT}`}>
            A shipment whose real cost under this charge has this invoice&apos;s number, or none, keeps it and
            is skipped, unless Replace is ticked. A billed shipment keeps it whatever is ticked.
          </p>
        )}
      {showExisting && rows.some((r) => ticked.has(r.shipmentId) && addedBeside(r.shipmentId)) && (
        <Alert
          className="mt-3"
          type="warning"
          showIcon
          message="A ticked shipment has another real cost under this charge already"
          description="It stays, and the part is added beside it. If it is the same cost, untick the shipment or tick Replace where it is offered."
        />
      )}
    </div>
  );
}
