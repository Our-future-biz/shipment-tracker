"use client";

import { businessDateTime } from "@/lib/date";
import type { TripDetail } from "@/hooks/useTruckingConsignments";
import { btnDefault } from "@/components/buttons";
import { ManagerNote } from "../../_components/ManagerNote";
import { coverText } from "../../_lib/cover";

interface TripCoverLineProps {
  trip: TripDetail;
  manager: boolean;
  closed: boolean;
  onRelease: () => void;
}

// The truck's goods against the haulier's approved cargo cover (Owl Council 3, C4 · M5 · H9, D25):
// above it the order is held until a manager releases it with a reason.
export const TripCoverLine = ({ trip, manager, closed, onRelease }: TripCoverLineProps) => {
  const c = trip.cover;
  if (!c || closed) return null;
  const text = coverText(c);
  if (!text) return null;
  const held = (c.over || c.unknown) && !c.released;
  return (
    <div className={`flex flex-wrap items-center gap-2 rounded-md px-3 py-2 text-[13px] ${held ? "bg-red-50 text-red-800" : "bg-slate-50 text-slate-700"}`}>
      <span>{text}</span>
      {c.released && (
        <span className="text-slate-500">
          Released by {c.released.by} {businessDateTime(c.released.at)}: “{c.released.reason}”
        </span>
      )}
      {/* Without a rate there is nothing a release could state (Test Council S10-06: the button was offered and the release refused). */}
      {held && manager && !c.unknown && (
        <button type="button" className={`${btnDefault} ml-auto`} onClick={onRelease}>
          Release above cover…
        </button>
      )}
      {/* Without a rate it is on no manager's list: there is nothing to release yet. */}
      {held && !c.unknown && (
        <div className="basis-full text-[12px]">
          <ManagerNote queue="cover" id={trip.id} />
        </div>
      )}
    </div>
  );
};
