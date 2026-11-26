"use client";

import { Button } from "antd";
import { AppModal } from "@/components/AppModal";
import { useCoLoadingSailings } from "@/hooks/useCoLoadingServices";
import { businessToday, formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { HINT, TD, TH } from "@/styles/ui";
import { scheduleFileName, scheduleOf, scheduleText } from "../_lib/schedule";
import { downloadSchedulePdf } from "../_lib/schedulePdf";

// "Schedule to send" (Owl Council 2, S11; the owner's answer: dates only): the service's next six
// sailings a customer can still book - cut-off, departure, ETA, available at the hub. No room, no
// money. Copied as text into an e-mail, or downloaded as a PDF; nothing is sent from here.
export function ScheduleModal({ open, onClose, service }: { open: boolean; onClose: () => void; service: { id: string; name: string; transitDays: number | null } }) {
  const message = useMessages();
  const { sailings } = useCoLoadingSailings(open ? service.id : "");
  const today = businessToday();
  const schedule = scheduleOf(service.name, sailings ?? [], today, formatDate);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(scheduleText(schedule));
      message.success("Schedule copied — paste it into an e-mail");
    } catch {
      message.error("Could not copy the schedule");
    }
  };
  return (
    <AppModal
      open={open}
      onClose={onClose}
      title="Schedule to send"
      subtitle={`The next sailings of "${service.name}" a customer can still book: dates only — no room, no money.`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Close</Button>
          <Button onClick={() => void copy()} disabled={!schedule.rows.length}>
            Copy text
          </Button>
          <Button type="primary" onClick={() => void downloadSchedulePdf(schedule, scheduleFileName(service.name, today))} disabled={!schedule.rows.length}>
            Download PDF
          </Button>
        </div>
      }
    >
      {schedule.route && <p className="m-0 mb-2 text-[13px] text-slate-700">{schedule.route}</p>}
      {schedule.rows.length === 0 ? (
        <p className={`${HINT} m-0`}>No sailing is open for booking: open, with a departure date from today and its cut-off not passed.</p>
      ) : (
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={TH}>Sailing</th>
              <th className={TH}>Cut-off</th>
              <th className={TH}>Departure</th>
              <th className={TH}>ETA</th>
              <th className={TH}>Available at hub</th>
            </tr>
          </thead>
          <tbody>
            {schedule.rows.map((r) => (
              <tr key={`${r.sailing}-${r.departure}`}>
                <td className={`${TD} font-semibold`}>{r.sailing}</td>
                <td className={`${TD} tabular-nums`}>{r.cutoff}</td>
                <td className={`${TD} tabular-nums`}>{r.departure}</td>
                <td className={`${TD} tabular-nums`}>{r.eta}</td>
                <td className={`${TD} tabular-nums`}>{r.atHub}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {service.transitDays === null && schedule.rows.length > 0 && <p className={`${HINT} m-0 mt-2`}>No transit days are set on the service, so no ETA is given — a manager sets them with &ldquo;Transit days&rdquo;.</p>}
    </AppModal>
  );
}
