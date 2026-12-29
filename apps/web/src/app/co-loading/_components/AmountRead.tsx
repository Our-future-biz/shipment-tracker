/** Under an amount that reads two ways: how it was read, and how to type the other one (useAmountsRead). */
export function AmountRead({ said }: { said: string | null }) {
  if (!said) return null;
  return (
    <span className="col-span-full text-[12px] text-amber-700" role="status">
      {said}
    </span>
  );
}

/** In the dialog's footer, once Save was held for such an amount. */
export function AmountsHeld() {
  return (
    <span className="mr-auto self-center text-[13px] text-amber-700" role="alert">
      Not saved yet. Check how the amount was read, then save again.
    </span>
  );
}
