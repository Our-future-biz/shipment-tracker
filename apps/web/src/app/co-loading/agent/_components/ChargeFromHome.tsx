"use client";

import { useEffect, useState } from "react";
import { Button, Select } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import { useAgentSailing, useAgentSailings } from "@/hooks/useCoLoadingServices";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { formatDayWords } from "@/lib/date";
import { HINT } from "@/styles/ui";
import { agentRunsBoxes } from "../../_lib/agentQueue";
import { sailingTitle } from "../../_lib/sailings";
import { AgentChargeModal } from "./AgentChargeModal";
import { Field } from "./CargoFields";

// "Charge us" on the home: the sailing is picked first; what is in its box is read then.
export function ChargeFromHome({ service }: { service: { id: string; direction: string } }) {
  const { sailings } = useAgentSailings();
  const [open, setOpen] = useState(false);
  const size = useNarrowWindow() ? "large" : "small";
  const [picked, setPicked] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (open) setPicked(undefined);
  }, [open]);
  const { data, isLoading, isError } = useAgentSailing(picked ?? "", undefined, open && !!picked);
  const own = [...(sailings?.coming ?? []), ...(sailings?.onTheWater ?? [])].filter((s) => s.serviceId === service.id);
  if (own.length === 0) return null;
  const word = agentRunsBoxes(service) ? "Box" : "Sailing";
  return (
    <>
      <Button size={size} icon={<PlusOutlined />} onClick={() => setOpen(true)}>
        Charge us
      </Button>
      <span className={HINT}>What a shipment or a box costs us with you.</span>
      <AgentChargeModal
        open={open}
        onClose={() => setOpen(false)}
        sailing={data?.sailing.id === picked ? (data?.sailing ?? null) : null}
        own={data?.box.own ?? []}
        pick={
          <Field id="agent-charge-sailing" label={word}>
            <Select
              id="agent-charge-sailing"
              showSearch
              optionFilterProp="label"
              placeholder={`Pick the ${word.toLowerCase()}`}
              loading={isLoading}
              status={isError ? "error" : undefined}
              value={picked}
              onChange={setPicked}
              options={own.map((s) => ({ value: s.id, label: [sailingTitle(s), s.departureDate && `departure ${formatDayWords(s.departureDate)}`].filter(Boolean).join(" · ") }))}
            />
            {isError && <span className="text-[12px] text-red-600">It could not be read: pick it again.</span>}
          </Field>
        }
      />
    </>
  );
}
