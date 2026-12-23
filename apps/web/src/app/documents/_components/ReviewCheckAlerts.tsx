"use client";

import { Alert, Checkbox } from "antd";
import type { CheckedReview } from "../_lib/reviewCheck";

interface ReviewCheckAlertsProps {
  review: CheckedReview;
  confirmed: boolean;
  onConfirm: (confirmed: boolean) => void;
}

// What stops the review from being written: values to correct, and unusual ones the user has to say are right.
export function ReviewCheckAlerts({ review, confirmed, onConfirm }: ReviewCheckAlertsProps) {
  return (
    <>
      {review.problems.length > 0 && (
        <Alert
          className="mt-4"
          type="error"
          showIcon
          message="Correct or untick before writing"
          description={review.problems.map((text) => (
            <div key={text}>{text}</div>
          ))}
        />
      )}
      {review.toConfirm.length > 0 && (
        <Alert
          className="mt-4"
          type="warning"
          showIcon
          message={review.toConfirm.map((text) => (
            <div key={text}>{text}</div>
          ))}
          description={
            <Checkbox checked={confirmed} onChange={(e) => onConfirm(e.target.checked)}>
              The value is right, write it
            </Checkbox>
          }
        />
      )}
    </>
  );
}
