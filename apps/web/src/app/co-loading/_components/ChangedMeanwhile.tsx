/** Under a dialog's fields, once a save was refused over a colleague's change: what they changed, as it is now. */
export function ChangedMeanwhile({ now }: { now: string[] }) {
  if (now.length === 0) return null;
  return (
    <p className="m-0 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
      Changed meanwhile: {now.join(" · ")}. What you typed is kept: check it and save again.
    </p>
  );
}
