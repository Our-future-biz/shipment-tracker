"use client";

import { useEffect, useState } from "react";
import { Button, Checkbox, Spin } from "antd";
import { AppModal } from "@/components/AppModal";
import type { BoardSailing } from "@/hooks/useCoLoadingServices";
import type { NoticeLanguage } from "@/lib/customerDraft";
import { businessToday, formatDate } from "@/lib/date";
import { NO_FONT_WORDS } from "@/lib/loadListPdf";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import { allSchedules, scheduleFileName, schedulesText } from "../_lib/schedule";
import { downloadSchedulePdf } from "../_lib/schedulePdf";
import { LanguageSwitch, ScheduleTable } from "./ScheduleTable";

/**
 * One schedule of all services, to send a customer (Council Outlay 19, S5): each open service with the sailings that can still
 * be booked, its own route and footnote; those not wanted are unticked. Dates only, as a service's own schedule.
 * `sailings`: the board's; null while they are read, or could not be (`failed`).
 */
export function AllSchedulesModal({
  open,
  onClose,
  services,
  sailings,
  failed,
  onRetry,
}: {
  open: boolean;
  onClose: () => void;
  services: readonly { id: string; name: string; direction?: string | null; closedAt?: string | null }[];
  sailings: readonly BoardSailing[] | null;
  failed: boolean;
  onRetry: () => unknown;
}) {
  const message = useMessages();
  const [language, setLanguage] = useState<NoticeLanguage>("en");
  const [left, setLeft] = useState<string[]>([]);
  // Each opening starts anew: a service left out for one customer is not quietly left out for the next.
  useEffect(() => {
    if (!open) return;
    setLanguage("en");
    setLeft([]);
  }, [open]);
  const today = businessToday();
  const { toSend, nothing } = allSchedules(services, sailings ?? [], today, formatDate, language);
  const picked = toSend.filter((s) => !left.includes(s.id)).map((s) => s.schedule);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(schedulesText(picked));
      message.success("Schedule copied — paste it into an e-mail");
    } catch {
      message.error("Could not copy the schedule");
    }
  };
  const download = async () => {
    try {
      const withFont = await downloadSchedulePdf(picked, scheduleFileName(picked.length === 1 ? picked[0]!.service! : "Co-Loading", today));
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
      size="large"
      title="Schedule to send"
      subtitle="The next sailings of every service a customer can still book: dates only — no room, no money."
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>Close</Button>
          <Button onClick={() => void copy()} disabled={picked.length === 0}>
            Copy text
          </Button>
          <Button type="primary" onClick={() => void download()} disabled={picked.length === 0}>
            Download PDF
          </Button>
        </div>
      }
    >
      {!sailings ? (
        failed ? (
          <div className="flex flex-wrap items-center gap-2" role="alert">
            <p className="m-0 text-[13px] text-red-600">The sailings could not be read. Nothing is known of what is open for booking.</p>
            <Button size="small" onClick={() => void onRetry()}>
              Try again
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2 py-2" role="status">
            <Spin size="small" />
            <span className={HINT}>Reading the sailings…</span>
          </div>
        )
      ) : (
        <div className="flex flex-col gap-4">
          <LanguageSwitch label="Language of the schedule" value={language} onChange={setLanguage} />
          {toSend.length === 0 && <p className={`${HINT} m-0`}>No sailing is open for booking on any service: open, with a departure date from today and its cut-off not passed.</p>}
          {toSend.map(({ id, schedule }) => (
            <section key={id} className={left.includes(id) ? "opacity-50" : ""}>
              <Checkbox checked={!left.includes(id)} onChange={(e) => setLeft((now) => (e.target.checked ? now.filter((x) => x !== id) : [...now, id]))}>
                <span className="text-[13px] font-semibold text-slate-900 [overflow-wrap:anywhere]">{schedule.service}</span>
              </Checkbox>
              {schedule.route && <p className="m-0 my-1 text-[13px] text-slate-700">{schedule.route}</p>}
              <ScheduleTable schedule={schedule} />
              <p className={`${HINT} m-0 mt-1`}>{schedule.note}</p>
            </section>
          ))}
          {nothing.length > 0 && toSend.length > 0 && <p className={`${HINT} m-0`}>Left out, as no sailing is open for booking: {nothing.join(", ")}.</p>}
        </div>
      )}
    </AppModal>
  );
}
