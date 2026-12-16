"use client";

import type { ReactNode } from "react";
import { Alert, Button, Space } from "antd";

// Someone else saved a field while the user was editing it: their version is shown next to the
// user's edit. Save stays refused until the user picks one — "Keep mine" then overwrites theirs
// knowingly, "Use theirs" drops the edit.
export function SavedMeanwhile({ theirs, onUseTheirs, onKeepMine }: { theirs: ReactNode; onUseTheirs: () => void; onKeepMine: () => void }) {
  return (
    <Alert
      type="warning"
      showIcon
      className="!mb-2"
      message={<span className="text-xs font-semibold">Saved meanwhile by someone else</span>}
      description={
        <div className="text-xs">
          <div className="text-[11px] text-slate-500 mb-1">Their version:</div>
          <div className="whitespace-pre-wrap text-slate-900">{theirs}</div>
          <Space size={8} className="mt-2">
            <Button size="small" onClick={onUseTheirs}>
              Use theirs
            </Button>
            <Button size="small" type="primary" onClick={onKeepMine}>
              Keep mine
            </Button>
          </Space>
        </div>
      }
    />
  );
}
