import { BTN } from "@/styles/ui";

/**
 * A refresh that failed: what was last read stays on the screen, and that is said over it. `what`: its name in the
 * sentence ("screening"). `boxed`: standing by itself, not as the first line of a card. (A first read that failed, with
 * nothing to show, is components/LoadFailed.)
 */
export function RefreshFailed({ what, onRetry, boxed = false }: { what: string; onRetry: () => unknown; boxed?: boolean }) {
  return (
    <p className={`m-0 flex flex-wrap items-center gap-3 ${boxed ? "rounded-lg border" : "border-b"} border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700`} role="alert">
      <span>The {what} could not be refreshed: what is shown below may be out of date.</span>
      <button type="button" className={BTN} onClick={() => void onRetry()}>
        Try again
      </button>
    </p>
  );
}
