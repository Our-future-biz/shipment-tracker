"use client";

import { Button, Dropdown } from "antd";
import { EllipsisOutlined } from "@ant-design/icons";
import type { TruckingCockpitRow } from "@/hooks/useTruckingManagersCockpit";
import { NUDGE_NEEDS_HANDLED_BY, canNudge } from "@/lib/managerActions";

/** A row whose job's people are known: what the hand-over and the nudge need. */
export type RowWithPeople = TruckingCockpitRow & { handledBy: string; holidayCover: string };

interface JobMenuProps {
  row: TruckingCockpitRow;
  onHandOver: (row: RowWithPeople) => void;
  onNudge: (row: RowWithPeople) => void;
}

// What a manager does about a consignment's job, behind "⋯" as on Shipments → Managers: hand it over, or nudge whoever
// handles it. The row around it opens the consignment on a click: nothing clicked in here, in the menu either, may reach it.
export function JobMenu({ row, onHandOver, onNudge }: JobMenuProps) {
  const { handledBy, holidayCover } = row;
  if (handledBy === null || holidayCover === null) return null;
  const known = { ...row, handledBy, holidayCover };
  const nudge = canNudge(known);
  return (
    <span className="inline-flex" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <Dropdown
        trigger={["click"]}
        placement="bottomRight"
        menu={{
          items: [
            // First: with nobody in Handled By it is the one thing to do.
            { key: "handOver", label: "Hand over the job…" },
            {
              key: "nudge",
              disabled: !nudge,
              label: nudge ? (
                "Nudge…"
              ) : (
                <span>
                  Nudge…
                  <span className="block text-[11px] leading-4">{NUDGE_NEEDS_HANDLED_BY}</span>
                </span>
              ),
            },
          ],
          onClick: ({ key }) => {
            if (key === "handOver") onHandOver(known);
            if (key === "nudge" && nudge) onNudge(known);
          },
        }}
      >
        <Button type="text" size="small" icon={<EllipsisOutlined className="!text-[20px]" />} aria-label={`Actions for ${row.ref}`} />
      </Dropdown>
    </span>
  );
}
