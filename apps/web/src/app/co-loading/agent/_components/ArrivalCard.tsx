"use client";

import { Button } from "antd";
import { FilePdfOutlined } from "@ant-design/icons";
import { SectionCard } from "@/components/SectionCard";
import type { AgentArrival, AgentBox, AgentSailing } from "@/hooks/useCoLoadingServices";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { businessToday, formatDayWords } from "@/lib/date";
import { NO_FONT_WORDS } from "@/lib/loadListPdf";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import { fileName } from "../../_lib/agentHome";
import { arrivalFacts, manifestOf } from "../../_lib/manifest";
import { downloadManifestPdf } from "../../_lib/manifestPdf";
import { sailingTitle } from "../../_lib/sailings";
import { BoxFact } from "./BoxFact";

// What the agent at the destination needs to receive an export box (Council Outlay 18, B2), read from its Master Job, and the
// manifest to download (B4).
export function ArrivalCard({ sailing, box, arrival }: { sailing: AgentSailing; box: AgentBox; arrival: AgentArrival }) {
  const message = useMessages();
  const size = useNarrowWindow() ? "large" : "small";
  const download = async () => {
    const name = sailingTitle(sailing);
    try {
      const inFull = await downloadManifestPdf(manifestOf(name, box, arrival, formatDayWords(businessToday()), formatDayWords), fileName("manifest", name, businessToday()).replace(/\.csv$/, ".pdf"));
      if (!inFull) message.warning(NO_FONT_WORDS);
    } catch {
      message.error("The PDF could not be made. Try again.");
    }
  };
  return (
    <SectionCard
      title="Arrival details"
      extra={
        <Button size={size} icon={<FilePdfOutlined />} onClick={() => void download()}>
          Manifest PDF
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 md:grid-cols-3">
        {arrivalFacts(arrival, formatDayWords).map(([label, value]) => (
          <BoxFact key={label} label={label}>
            {value}
          </BoxFact>
        ))}
      </div>
      <p className={`${HINT} m-0 mt-3`}>What is not known yet is shown as soon as we have it.</p>
    </SectionCard>
  );
}
