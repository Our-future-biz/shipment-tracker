import { Button } from "antd";
import { formatDate } from "@/lib/date";
import { cutoffDayOff } from "../_lib/cutoffDay";

/**
 * Under a sailing's cut-off (Council Outlay 19, K15): a cut-off on a Saturday, a Sunday or a public holiday is
 * remarked on, with one click to move it to the working day before. Never refused: it may be the carrier's own day.
 */
export function CutoffDayHint({ day, onMove, otherwise }: { day: string | null | undefined; onMove: (day: string) => void; otherwise: string }) {
  const off = cutoffDayOff(day);
  if (!off) return <>{otherwise}</>;
  return (
    <span className="text-amber-700" role="status">
      This cut-off is {off.word}: nobody may be at the warehouse to take the cargo in.{" "}
      <Button size="small" onClick={() => onMove(off.moveTo)}>
        Move to {formatDate(off.moveTo)}
      </Button>
    </span>
  );
}
