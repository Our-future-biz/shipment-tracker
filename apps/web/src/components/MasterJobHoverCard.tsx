"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Spin } from "antd";
import { useMasterJobShipments } from "@/hooks/useMasterJobs";
import { isCancelled } from "@/lib/enums";
import { HINT, LINK, REF } from "@/styles/ui";
import { HoverCard } from "./HoverCard";
import { Pill } from "./Pill";

// Longer than the other cards: a list across the Master job column should not open in passing.
const HOVER_DELAY_S = 1;

interface MasterJobHoverCardProps {
  masterJobId: string;
  mczNumber: string;
  children: ReactNode;
}

// The list of a master job's shipments that appears when the pointer rests on its reference for a
// second. Read when the card opens, not for every grid row.
export function MasterJobHoverCard({ masterJobId, mczNumber, children }: MasterJobHoverCardProps) {
  const [open, setOpen] = useState(false);
  const { shipments, isLoading, isError } = useMasterJobShipments(masterJobId, open);

  // Cancelled ones are listed but not counted, as on the master job.
  const counted = shipments.filter((s) => !isCancelled(s.status)).length;

  const content = (
    // As wide as its content, between 280 and 480px.
    <div className="w-max min-w-[280px] max-w-[480px]">
      <div className="flex items-baseline justify-between gap-4">
        <span className={`${REF} text-[13px] font-bold text-slate-900`}>{mczNumber}</span>
        {!isLoading && !isError && (
          <span className={HINT}>
            {counted} shipment{counted === 1 ? "" : "s"}
          </span>
        )}
      </div>
      {isLoading ? (
        <div className="flex justify-center px-6 py-3">
          <Spin size="small" />
        </div>
      ) : isError ? (
        <div className="mt-2 text-[12px] text-red-600">The shipments could not be loaded.</div>
      ) : (
        <ul className="m-0 mt-2.5 flex max-h-[280px] list-none flex-col gap-1.5 overflow-y-auto border-t border-slate-100 p-0 pt-2.5 text-[12px]">
          {shipments.map((s) => (
            <li key={s.id} className="flex items-baseline gap-3">
              <Link href={`/shipments/${s.id}`} className={`${REF} ${LINK} shrink-0 font-medium`}>
                {s.jobNumber}
              </Link>
              <span className="min-w-0 truncate text-slate-500">{s.customer}</span>
              {isCancelled(s.status) && (
                <span className="ml-auto shrink-0">
                  <Pill tone="slate">Cancelled</Pill>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <HoverCard content={content} delay={HOVER_DELAY_S} flipNearTop open={open} onOpenChange={setOpen}>
      {children}
    </HoverCard>
  );
}
