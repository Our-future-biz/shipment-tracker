"use client";

import { apiErrorMessage } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { useCustomerUnsent } from "@/hooks/useSendAgain";
import { BTN, BTN_SM } from "@/styles/ui";
import { sentAgainNote } from "../../_lib/sentAgainNote";

interface CustomerSendAgainProps {
  customerId: string;
}

// Above the company's sections (managers): its changes and its contacts' that could not be passed on for
// good ("Not sent"), so quotes, sales, shipments and trucking still show the old names, and "Send again".
// The server sends them only to a manager's page.
export const CustomerSendAgain = ({ customerId }: CustomerSendAgainProps) => {
  const toast = useToast();
  const { unsent, sendAgain } = useCustomerUnsent(customerId);
  if (!unsent) return null;

  const handleSendAgain = () =>
    sendAgain
      .mutateAsync()
      .then((res) => {
        const { tone, text } = sentAgainNote(res);
        toast[tone](text);
      })
      .catch((e: unknown) => toast.error(`Send again: ${apiErrorMessage(e)}`));

  return (
    <div role="status" className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
      <span className="min-w-0 flex-1">
        <span className="font-semibold">Not sent</span> to quotes, sales, shipments and trucking — {unsent.what.join(", ")}
        {unsent.lastError ? ` · ${unsent.lastError}` : ""}
      </span>
      <button
        type="button"
        aria-label="Send the failed changes again"
        disabled={sendAgain.isPending}
        onClick={handleSendAgain}
        className={`${BTN} ${BTN_SM}`}
      >
        Send again
      </button>
    </div>
  );
};
