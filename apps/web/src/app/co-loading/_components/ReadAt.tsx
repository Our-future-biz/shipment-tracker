import { HINT } from "@/styles/ui";
import { readAtWords } from "../_lib/readAt";

/** "read 08:14": when a page that reads itself again every two minutes was last read (Council Outlay 19, T3). Nothing before the first read. */
export function ReadAt({ at, className = "" }: { at: number; className?: string }) {
  const words = readAtWords(at);
  return words ? <span className={`${HINT} ${className}`}>{words}</span> : null;
}
