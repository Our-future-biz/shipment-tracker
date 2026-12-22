"use client";

import { Button } from "antd";

interface LoadFailedProps {
  /** What could not be read, as in the sentence: "the documents". */
  what: string;
  /** Why, in words (apiErrorMessage). */
  error: string | null;
  onRetry: () => void;
}

/** In place of "nothing here yet" when a list could not be read: a read that failed says nothing about what there is. */
export const LoadFailed = ({ what, error, onRetry }: LoadFailedProps) => (
  <span role="alert" className="text-[13px] text-red-600">
    Could not load {what} - {error}.{" "}
    <Button size="small" onClick={onRetry}>
      Retry
    </Button>
  </span>
);
