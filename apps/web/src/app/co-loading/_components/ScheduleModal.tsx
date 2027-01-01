"use client";

import { Button, Spin } from "antd";
import { AppModal } from "@/components/AppModal";
import { useCoLoadingSailings } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { HINT, TD, TH } from "@/styles/ui";
import { NO_FONT_WORDS } from "@/lib/loadListPdf";
import { missingDaysWords, scheduleFileName, scheduleOf, scheduleText, scheduleView } from "../_lib/schedule";
import { downloadSchedulePdf } from "../_lib/schedulePdf";

// "Schedule to send" (Owl Council 2, S11; the owner's answer: dates only): the service's next six
// sailings a customer can still book - cut-off, departure, ETA, available at the hub. No room, no
// money. Copied as text into an e-mail, or downloaded as a PDF; nothing is sent from here. While the
// sailings are read it says so, and a read that failed is said with "Try again" (Test Council S2-10):
// "No sailing is open for booking" only once the list is known.
export function ScheduleModal({ open, onClose, service }: { open: boolean; onClose: () => void; service: { id: string; name: string; direction?: string | null; transitDays: number | null; hubDays: number | null } }) {
  const message = useMessages();
  const { sailings, isLoading, isError, error, refetch } = useCoLoadingSailings(open ? service.id : "");
  const today = businessToday();
  const schedule = scheduleOf(service.name, sailings ?? [], today, formatDate, service.direction);
  const view = scheduleView({ isLoading, isError }, schedule);
  // Nothing open for booking is an answer too: the text and the PDF say so (COL-2683). Only what is not read yet, or could not be, is not sent.
  const unread = view === "loading" || view === "failed";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(scheduleText(schedule));
      message.success("Schedule copied — paste it into an e-mail");
    } catch {
      message.error("Could not copy the schedule");
    }
  };
  const download = async () => {
    try {
      const withFont = await downloadSchedulePdf(schedule, scheduleFileName(service.name, today));
      if (withFont) message.success("Schedule downloaded");
      else message.warning(`Schedule downloaded. ${NO_FONT_WORDS}`);
    } catch {
      message.error("The schedule's PDF could not be made. Try again.");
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
          <Button onClick={() => void copy()} disabled={unread}>
            Copy text
          </Button>
          <Button type="primary" onClick={() => void download()} disabled={unread}>
            Download PDF
          </Button>
        </div>
      }
    >
      {schedule.route && <p className="m-0 mb-2 text-[13px] text-slate-700">{schedule.route}</p>}
      {view === "loading" ? (
        <div className="flex items-center gap-2 py-2" role="status">
          <Spin size="small" />
          <span className={HINT}>Reading the service&apos;s sailings…</span>
        </div>
      ) : view === "failed" ? (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          <p className="m-0 text-[13px] text-red-600">The service&apos;s sailings could not be read - {apiErrorMessage(error)}. Nothing is known of what is open for booking.</p>
          <Button size="small" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : view === "empty" ? (
        <p className={`${HINT} m-0`}>No sailing is open for booking: open, with a departure date from today and its cut-off not passed.</p>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={TH}>Sailing</th>
                <th className={TH}>Cargo in by</th>
                {schedule.withDocuments && <th className={TH}>Documents by</th>}
                <th className={TH}>Departure</th>
                <th className={TH}>ETA</th>
                <th className={TH}>Available at hub</th>
              </tr>
            </thead>
            <tbody>
              {schedule.rows.map((r) => (
                <tr key={`${r.sailing}-${r.departure}`}>
                  <td className={TD}>
                    <span className="font-semibold">{r.sailing}</span>
                    {/* The sailings take different routes: each says its own. */}
                    {schedule.rowRoutes && r.route && <span className="block text-[12px] text-slate-500">{r.route}</span>}
                  </td>
                  <td className={`${TD} tabular-nums`}>{r.cutoff}</td>
                  {schedule.withDocuments && <td className={`${TD} tabular-nums`}>{r.documents}</td>}
                  <td className={`${TD} tabular-nums`}>{r.departure}</td>
                  <td className={`${TD} tabular-nums`}>{r.eta}</td>
                  <td className={`${TD} tabular-nums`}>{r.atHub}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {missingDaysWords(service, schedule.rows).map((words) => (
        <p key={words} className={`${HINT} m-0 mt-2`}>
          {words}
        </p>
      ))}
    </AppModal>
  );
}
