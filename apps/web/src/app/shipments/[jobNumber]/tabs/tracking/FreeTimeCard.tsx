"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { Pill } from "@/components/Pill";
import { billingCurrencyNow, invoicingKey, useInvoicing } from "@/hooks/useInvoicing";
import { useCustomerSaving, type ShipmentItem } from "@/hooks/useShipments";
import type { TrackingContainerClock } from "@/hooks/useShipmentTracking";
import { api, apiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/date";
import { DETENTION_CODE, clockStatus, detentionLineOn, detentionLineText, freeTimeWords } from "@/lib/freeTime";
import { useToast } from "@/lib/toast";
import { BTN_BAR, EMPTY, LINK, REF, TD, TH } from "@/styles/ui";
import { CELL_TEXT, DATE_TEXT, MAIN_TEXT, TABLE, TABLE_BOX, TBODY, TROW } from "./trackingUi";
import { FreeTimeModal } from "./FreeTimeModal";

interface FreeTimeCardProps {
  shipment: ShipmentItem;
  clocks: readonly TrackingContainerClock[];
  mayChangeDetails: boolean;
  onOpen: (tab: string) => void;
}

/** How long each box may stay out before the carrier charges for it. A chargeable one proposes a cost line; only a person adds it. */
export function FreeTimeCard({ shipment, clocks, mayChangeDetails, onOpen }: FreeTimeCardProps) {
  const [editing, setEditing] = useState<TrackingContainerClock | null>(null);
  const { data: costs, isError: costsFailed } = useInvoicing(shipment.id);
  const queryClient = useQueryClient();
  const toast = useToast();
  // A line is proposed only against the costs as they stand: before they are read, its currency,
  // its place and whether it is already there are not known.
  // Nor while the shipment's customer is being saved: the billing currency may move with it.
  const customerSaving = useCustomerSaving(shipment.id);
  const costsWhy = customerSaving ? "Saving the customer…" : costs ? "" : costsFailed ? "Could not load the costs: try again later" : "Loading the costs…";

  const addCost = useMutation({
    mutationFn: async (clock: TrackingContainerClock) => {
      if (!costs || customerSaving) throw new Error(costsWhy);
      // The estimate in the same currency: it stayed in CZK on a job billed in EUR (SHP-1626).
      const currency = await billingCurrencyNow(queryClient, shipment.id);
      return api.invoicing.invoicingAddBuyingCost(shipment.id, {
        category: DETENTION_CODE,
        description: detentionLineText(clock.containerNumber, clock.chargeableDays, clock.lastFreeDay),
        realQty: String(clock.chargeableDays),
        realCurrency: currency,
        estCurrency: currency,
        unit: "day",
        sortOrder: costs.costs.length,
      });
    },
    // Busy until the costs are read again, so a second click can't add the line twice.
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: invoicingKey(shipment.id) });
      onOpen("costs");
    },
    onError: (err) => toast.error(apiErrorMessage(err)),
  });

  return (
    <SectionCard title="Free time" extra={<CountChip count={clocks.length} />} bodyClassName="p-0">
      <div className={TABLE_BOX}>
        <table className={`${TABLE} min-w-[760px]`}>
          <thead>
            <tr>
              <th scope="col" className={`${TH} w-[150px]`}>Container</th>
              <th scope="col" className={TH}>Free time</th>
              <th scope="col" className={`${TH} w-[120px]`}>Last free day</th>
              <th scope="col" className={`${TH} w-[170px]`}>Status</th>
              <th scope="col" className={`${TH} w-[200px]`}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className={TBODY}>
            {clocks.map((clock) => {
              const status = clockStatus(clock);
              const onCosts = !!costs && detentionLineOn(costs.costs, clock.containerNumber, clocks.length, DETENTION_CODE);
              return (
                <tr key={clock.containerId} className={TROW}>
                  <td className={`${TD} ${REF}`}>
                    <span className={`${MAIN_TEXT} whitespace-nowrap`}>{clock.containerNumber}</span>
                  </td>
                  <td className={TD}>{freeTimeWords(clock) || <span className={EMPTY}>—</span>}</td>
                  <td className={`${TD} ${DATE_TEXT}`}>{clock.lastFreeDay ? formatDate(clock.lastFreeDay) : <span className={EMPTY}>—</span>}</td>
                  <td className={TD}>
                    {status.tone ? <Pill tone={status.tone}>{status.text}</Pill> : <span className={CELL_TEXT}>{status.text}</span>}
                  </td>
                  <td className={`${TD} whitespace-nowrap text-right`}>
                    <span className="inline-flex items-center gap-3">
                      {clock.chargeableDays > 0 &&
                        (onCosts ? (
                          <button type="button" onClick={() => onOpen("costs")} className={`${LINK} cursor-pointer bg-transparent border-none p-0 text-[12px]`}>
                            On Costs
                          </button>
                        ) : shipment.masterJobId ? (
                          // Added here by each of its shipments, one container's detention would be booked several times.
                          <Link href={`/master-jobs?open=${shipment.masterJobId}&tab=tracking`} className={`${LINK} text-[12px]`} title="The detention is added once, on the master job, and split among its shipments">
                            Add on the master job
                          </Link>
                        ) : (
                          <button
                            type="button"
                            disabled={!!costsWhy || addCost.isPending}
                            onClick={() => addCost.mutate(clock)}
                            className={`${BTN_BAR}`}
                            title={costsWhy || "Adds a line to Costs with the days and no price: you fill in the rest"}
                          >
                            Add a cost line
                          </button>
                        ))}
                      {mayChangeDetails && (
                        <button type="button" onClick={() => setEditing(clock)} className={`${BTN_BAR}`}>
                          Set
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {editing && <FreeTimeModal shipment={shipment} clock={editing} clocks={clocks} onClose={() => setEditing(null)} />}
    </SectionCard>
  );
}
