"use client";

import { useState } from "react";
import { Button } from "antd";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { SectionCard } from "@/components/SectionCard";
import type { AgentBoxCorrection, AgentBoxDetailsShown, AgentSailing } from "@/hooks/useCoLoadingServices";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { formatDayWords } from "@/lib/date";
import { HINT, REF } from "@/styles/ui";
import { BoxCorrections } from "../../_components/BoxCorrections";
import { containerLine } from "../../_lib/agentBoxDetails";
import { sailingTitle, stageHasLeft } from "../../_lib/sailings";
import { BoxFact } from "./BoxFact";
import { CorrectionModal } from "./CorrectionModal";

interface BoxDetailsCardProps {
  sailing: AgentSailing;
  shown: AgentBoxDetailsShown;
  corrections: readonly AgentBoxCorrection[];
  time: (iso: string) => string;
  /** Opens the form; left out for our own people, who only read. */
  onEdit?: () => void;
}

// What the agent gave of the box it fills, and once the box has left its corrections.
export function BoxDetailsCard({ sailing, shown, corrections, time, onEdit }: BoxDetailsCardProps) {
  const [correcting, setCorrecting] = useState(false);
  const size = useNarrowWindow() ? "large" : "small";
  const left = stageHasLeft(sailing);
  const { details, lacking } = shown;
  return (
    <SectionCard
      title="Box details"
      bodyClassName="p-0"
      extra={
        onEdit &&
        (left ? (
          <Button size={size} onClick={() => setCorrecting(true)}>
            Send a correction
          </Button>
        ) : (
          <Button size={size} onClick={onEdit}>
            {details ? "Change" : "Give the details"}
          </Button>
        ))
      }
    >
      <div className="flex flex-col gap-3 px-4 py-3">
        {lacking && (
          <p className="m-0 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
            Before the box can leave we need {lacking}.
          </p>
        )}
        {details ? (
          <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-3">
            <div className="sm:col-span-3">
              <BoxFact label={details.containers.length > 1 ? "Containers" : "Container"}>
                {details.containers.length > 0 &&
                  details.containers.map((c, i) => (
                    <span key={i} className={`${REF} block`}>
                      {containerLine(c)}
                    </span>
                  ))}
              </BoxFact>
            </div>
            <BoxFact label="Stuffing date">{details.stuffingDate && formatDayWords(details.stuffingDate)}</BoxFact>
            <BoxFact label="Master B/L">{details.masterBolNumber}</BoxFact>
            <BoxFact label="Carrier booking number">{details.bookingNumber}</BoxFact>
          </div>
        ) : (
          <p className={`${HINT} m-0`}>{left ? "No details were given here." : "Container, seal, weights and Master B/L: asked when the box is closed, and they can be given sooner."}</p>
        )}
        {shown.at && <p className={`${HINT} m-0`}>Last saved {time(shown.at) || EMPTY_CELL}.</p>}
      </div>
      {corrections.length > 0 && <BoxCorrections corrections={corrections} time={time} />}
      {onEdit && <CorrectionModal open={correcting} onClose={() => setCorrecting(false)} sailingId={sailing.id} sailingName={sailingTitle(sailing)} />}
    </SectionCard>
  );
}
