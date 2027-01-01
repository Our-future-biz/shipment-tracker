import { Pill } from "@/components/Pill";
import type { AttentionFlag } from "../_lib/attention";

// What needs a look, as a row of small marks (Council Outlay 14, A7). Nothing when nothing does:
// `quiet` then says so in words where a blank would read as "not looked at".
// `onMissing`: a mark that counts cargo not in the hub is a button that opens those shipments (Council Outlay 19, K6). Left out inside a link.
export function AttentionChips({ flags, quiet, onMissing }: { flags: AttentionFlag[]; quiet?: string; onMissing?: () => void }) {
  if (flags.length === 0) return quiet ? <span className="text-[12px] text-slate-400">{quiet}</span> : null;
  return (
    <span className="flex flex-wrap gap-1" role="status" aria-label={`Needs a look: ${flags.map((f) => f.text).join(", ")}`}>
      {flags.map((f) => {
        const pill = (
          <Pill key={f.key} tone={f.tone} className={f.missing && onMissing ? "underline decoration-dotted underline-offset-2" : ""}>
            {f.text}
          </Pill>
        );
        if (!f.missing || !onMissing) return pill;
        return (
          <button
            key={f.key}
            type="button"
            title="Show the shipments that are not in the hub"
            className="cursor-pointer rounded-xl border-0 bg-transparent p-0 font-[inherit]"
            onClick={(e) => {
              e.stopPropagation();
              onMissing();
            }}
          >
            {pill}
          </button>
        );
      })}
    </span>
  );
}
