"use client";

import { api, apiErrorMessage } from "@/lib/api";
import { useToast } from "@/lib/toast";
import type { TripDetail } from "@/hooks/useTruckingConsignments";
import { HINT, LINK } from "@/styles/ui";
import { savePdf } from "../../_lib/pdfFile";
import { orderCopyText } from "../../_lib/transportOrder";

// A copy of each transport order as it was sent (Owl Council 3, T8): kept at every send without
// the pick-up PIN and the haulier's link, with its fingerprint, so what the haulier got can be shown.
export const TripOrderCopies = ({ trip }: { trip: TripDetail }) => {
  const toast = useToast();
  if (!trip.orderCopies.length) return null;
  const handleDownload = async (copyId: string, fileName: string) => {
    try {
      const { file } = await api.trucking.truckingTransportOrderCopy(trip.id, copyId);
      savePdf(file, fileName);
    } catch (e) {
      toast.error(`Could not download it: ${apiErrorMessage(e)}`);
    }
  };
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[12px] font-semibold uppercase tracking-wide text-slate-500">Copies of the orders sent</span>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {[...trip.orderCopies].reverse().map((c) => (
          <li key={c.id} className="flex flex-wrap items-baseline gap-2 text-[13px]">
            {c.kept ? (
              <button type="button" className={`${LINK} border-0 bg-transparent p-0 text-left font-semibold`} onClick={() => void handleDownload(c.id, c.fileName)}>
                {c.fileName}
              </button>
            ) : (
              <span className="font-semibold text-amber-700">{c.fileName} — copy not kept</span>
            )}
            <span className={HINT}>{orderCopyText(c)}</span>
          </li>
        ))}
      </ul>
      <span className={HINT}>
        As sent, without the pick-up PIN and the haulier&apos;s link. “Sent PDF” is the fingerprint of the file the haulier received (with its PIN and link): compare it with the file it
        holds.
      </span>
    </div>
  );
};
