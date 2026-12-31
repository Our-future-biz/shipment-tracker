/** Under a dialog's fields, once a save was refused over a colleague's change: what they changed, as it is now. `typed` false: nothing was typed over it. */
export function ChangedMeanwhile({ now, typed = true }: { now: string[]; typed?: boolean }) {
  if (now.length === 0) return null;
  return (
    <p className="m-0 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
      Changed meanwhile: {now.join(" · ")}. {typed ? "What you typed is kept: check it and save again." : "Look at the values again before you save or confirm them."}
    </p>
  );
}
