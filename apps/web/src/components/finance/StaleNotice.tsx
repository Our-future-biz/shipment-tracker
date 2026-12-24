"use client";

import { Alert, Button } from "antd";
import { businessDateTime } from "@/lib/date";

interface StaleNoticeProps {
  /** When what is shown was last read (lib/staleSince); null shows nothing. */
  since: number | null;
  onRetry: () => void;
  retrying?: boolean;
}

/** Above a list or an invoice that could not be refreshed: what is shown is older than it looks (Finance pages). */
export function StaleNotice({ since, onRetry, retrying = false }: StaleNoticeProps) {
  if (since === null) return null;
  return (
    <Alert
      type="warning"
      showIcon
      message={`This could not be refreshed: it is as of ${businessDateTime(new Date(since))}, and may have changed since. Refresh it before you act on it.`}
      action={
        <Button size="small" onClick={onRetry} loading={retrying}>
          Refresh
        </Button>
      }
    />
  );
}
