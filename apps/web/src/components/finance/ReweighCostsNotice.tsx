"use client";

import { Alert } from "antd";
import { useCoLoadingWarehouseStates } from "@/hooks/useCoLoadingWarehouseStates";

// A flagged re-weigh on the job's Costs (Owl Council 2, F4: measured cargo fed neither the cost share
// nor the price - the co-loader bills us on measured W/M, so under-declared cargo is pure leak). When
// the warehouse re-weighed the cargo beyond its tolerance of the declared weight, Costs Breakdown says
// so, as it does after an accepted remeasurement. The quantities and prices are never changed by the
// app. The mark is the weighing day's, by that day's tolerance, so today's is not named. Shown only while the warehouse answers.
export function ReweighCostsNotice({ shipmentId }: { shipmentId: string }) {
  const { shown, byShipment } = useCoLoadingWarehouseStates([shipmentId]);
  const w = byShipment.get(shipmentId);
  const m = w?.measured;
  if (!shown || !w || !m?.weighedFlagged || m.weighedKg === null) return null;
  const pct = m.weighedVariancePct === null ? "" : ` (${m.weighedVariancePct >= 0 ? "+" : "−"}${Math.abs(m.weighedVariancePct * 100).toFixed(1)} %)`;
  return (
    <Alert
      className="mb-4"
      type="warning"
      showIcon
      message={`The warehouse re-weighed the cargo: ${m.weighedKg.toLocaleString("en-US", { maximumFractionDigits: 1 })} kg${pct} — more than its tolerance off the weight declared on that day`}
      description={`Warehouse position ${w.ref}. The co-loader and the carrier bill what was measured: check the quantities of the costs and the selling lines. The app changes neither.`}
    />
  );
}
