import type { ReactNode } from "react";
import { Button } from "antd";
import type { useAskToDiscard } from "@/hooks/useAskToDiscard";

interface FormFooterProps {
  /** From useAskToDiscard: the first try to close a form with something typed asks, the second closes. */
  ask: ReturnType<typeof useAskToDiscard>;
  /** It is being sent. */
  busy: boolean;
  /** What closes it while nothing is typed: "Later". */
  closeWord?: string;
  /** Left of the buttons, while it does not ask. */
  extra?: ReactNode;
  /** The button that sends. */
  children: ReactNode;
}

// The bottom of every form of the agent portal: a stray tap beside it never loses what was typed.
export function FormFooter({ ask, busy, closeWord = "Cancel", extra, children }: FormFooterProps) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {ask.leaving ? (
        <span className="mr-auto text-[13px] text-amber-700" role="alert">
          What you typed is not sent. Close again to discard it.
        </span>
      ) : (
        extra
      )}
      <Button onClick={ask.close} disabled={busy}>
        {ask.leaving ? "Discard" : closeWord}
      </Button>
      {children}
    </div>
  );
}
