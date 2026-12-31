import { useState } from "react";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";

/**
 * Taking back one thing the agent asked us for: asked first, then withdrawn, and said how it went.
 * `withdraw` sends it; `done` is said after it. `dialog` goes on the ConfirmModal that asks.
 */
export function useTakeBack<T>(withdraw: (item: T) => Promise<unknown>, done = "Withdrawn") {
  const message = useMessages();
  const [item, setItem] = useState<T | null>(null);
  const [sending, setSending] = useState(false);
  const send = async () => {
    if (item === null) return;
    setSending(true);
    try {
      await withdraw(item);
      message.success(done);
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
    setSending(false);
    setItem(null);
  };
  return { item, ask: (one: T) => setItem(one), dialog: { open: item !== null, onClose: () => setItem(null), onConfirm: () => void send(), loading: sending, danger: true, confirmLabel: "Withdraw" } };
}
