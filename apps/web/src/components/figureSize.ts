import { isValidElement, type ReactNode } from "react";

// The words of a figure: its own, or those in the one element around it (a span with a tooltip). Null for anything else.
function figureText(value: ReactNode): string | null {
  const inner = isValidElement<{ children?: ReactNode }>(value) ? value.props.children : value;
  return typeof inner === "string" || typeof inner === "number" ? String(inner) : null;
}

/**
 * The size of a tile's figure, by the width of the tile (its own container) and the longest word of the figure: a
 * short one stays large on a phone, and a long amount gets small enough to stay whole, as a number broken inside
 * reads as another amount. A figure that is not plain text (a list of amounts) is taken as a long one.
 */
export function figureSizeClass(value: ReactNode): string {
  const plain = figureText(value);
  const longest = plain === null ? Infinity : Math.max(0, ...plain.split(/\s+/).map((word) => word.length));
  if (longest <= 8) return "text-[length:clamp(16px,16cqi,20px)]";
  if (longest <= 12) return "text-[length:clamp(12px,13cqi,20px)]";
  return "text-[length:clamp(9px,10.5cqi,20px)]";
}
