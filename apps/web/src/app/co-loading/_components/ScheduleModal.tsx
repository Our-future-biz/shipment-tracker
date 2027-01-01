"use client";

import { useState } from "react";
import { Button, Spin } from "antd";
import { AppModal } from "@/components/AppModal";
import { useCoLoadingSailings } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import { NO_FONT_WORDS } from "@/lib/loadListPdf";
import { missingDaysWords, scheduleFileName, scheduleOf, scheduleText, scheduleView } from "../_lib/schedule";
import { downloadSchedulePdf } from "../_lib/schedulePdf";
import type { NoticeLanguage } from "@/lib/customerDraft";
import { LanguageSwitch, ScheduleTable } from "./ScheduleTable";

// "Schedule to send" (Owl Council 2, S11; the owner's answer: dates only): the service's next six
// sailings a customer can still book - cut-off, departure, ETA, available at the hub. No room, no
// money. Copied as text into an e-mail, or downloaded as a PDF; nothing is sent from here. While the
// sailings are read it says so, and a read that failed is said with "Try again" (Test Council S2-10):
// "No sailing is open for booking" only once the list is known.
export function ScheduleModal({ open, onClose, service }: { open: boolean; onClose: () => void; service: { id: string; name: string; direction?: string | null; transitDays: number | null; hubDays: number | null } }) {
  const message = useMessages();
  const [language, setLanguage] = useState<NoticeLanguage>("en");
  const { sailings, isLoading, isError, error, refetch } = useCoLoadingSailings(open ? service.id : "");
  const today = businessToday();
  const schedule = scheduleOf(service.name, sailings ?? [], today, formatDate, service.direction, language);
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
      <div className="mb-3">
        <LanguageSwitch label="Language of the schedule" value={language} onChange={setLanguage} />
      </div>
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
        <ScheduleTable schedule={schedule} />
      )}
      {missingDaysWords(service, schedule.rows).map((words) => (
        <p key={words} className={`${HINT} m-0 mt-2`}>
          {words}
        </p>
      ))}
    </AppModal>
  );
}
