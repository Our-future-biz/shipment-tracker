"use client";

import { Button } from "antd";
import { downloadCsv } from "@/lib/csv";
import { businessDateTime, businessDayOf } from "@/lib/date";
import { NO_FONT_WORDS } from "@/lib/loadListPdf";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import type { SailingEarnings } from "../_lib/earnings";
import { earningsCells, earningsFileName, earningsSheet, type EarningsHeading } from "../_lib/earningsSheet";
import { downloadEarningsPdf } from "../_lib/earningsPdf";

// The Earnings tab's figures to take away (Council Outlay 19, F5), as CSV and as a page to print:
// exactly what the tab shows, with the day and hour it was read.
export function EarningsDownloads({ earnings, heading, readAt }: { earnings: SailingEarnings; heading: EarningsHeading; /** When the figures shown were read, ISO. */ readAt: string }) {
  const message = useMessages();
  const read = businessDateTime(readAt);
  const name = earningsFileName(heading, businessDayOf(readAt) ?? "");
  const pdf = async () => {
    try {
      const withFont = await downloadEarningsPdf(earningsSheet(earnings, heading, read), name);
      if (withFont) message.success("Earnings downloaded");
      else message.warning(`Earnings downloaded. ${NO_FONT_WORDS}`);
    } catch {
      message.error("The PDF of the earnings could not be made. Try again.");
    }
  };
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <span className={`${HINT} mr-auto`}>Read {read}</span>
      <Button size="small" onClick={() => downloadCsv(`${name}.csv`, earningsCells(earnings, heading, read))}>
        Download CSV
      </Button>
      <Button size="small" onClick={() => void pdf()}>
        Download PDF
      </Button>
    </div>
  );
}
