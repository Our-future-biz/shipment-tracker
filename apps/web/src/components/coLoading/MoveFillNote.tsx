"use client";

import { WarningOutlined } from "@ant-design/icons";

/** How full the sailing picked for a move is with the cargo in it (`after`), or the warning when that is over its limit, as Link shipments gives it (moveFillWords). */
export function MoveFillNote({ warning, after }: { warning: string | null; after: string | null }) {
  if (warning)
    return (
      <p className="m-0 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
        <WarningOutlined className="mt-0.5" />
        <span>{warning}</span>
      </p>
    );
  return after ? (
    <p className="m-0 text-[13px] text-slate-700" role="status">
      {after}.
    </p>
  ) : null;
}
