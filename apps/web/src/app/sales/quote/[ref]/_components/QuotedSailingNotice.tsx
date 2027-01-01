"use client";

import { Alert } from "antd";
import { useSailingsForQuote } from "@/hooks/useSailingsToSell";
import { businessToday } from "@/lib/date";
import { quotedSailingChange, sentChangeWords } from "../../../_lib/quotedSailing";
import type { QuotedSailing } from "../../../_lib/types";

// On a quote the customer has (sentQuoteSailing): its sailing was cancelled, left, closed for cargo or got other dates
// since. Over the steps, as a sent quote is seldom opened at Routing. The quote itself stays as it went out.
export function QuotedSailingNotice({ sailing, canRevise }: { sailing: QuotedSailing; canRevise: boolean }) {
  const live = useSailingsForQuote(sailing.serviceId, sailing.id);
  if (live.isError) return <p className="m-0 mt-3 text-[13px] text-slate-700">Whether {sailing.name}, the sailing of this quote, still stands could not be read just now.</p>;
  // Judged only once Co-Loading has answered for this very sailing.
  const change = live.namedKnown && live.answer?.open ? quotedSailingChange(sailing, live.answer.named, businessToday(), !!live.answer.namedCancelled) : null;
  return change && <Alert className="!mt-3" type="warning" showIcon message={sentChangeWords(change, canRevise)} />;
}
