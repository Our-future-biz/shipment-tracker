"use client";

import { useMemo, useState } from "react";
import { Button } from "antd";
import { SearchSelect } from "@/components/SearchSelect";
import { useCopyMasterJobCosts, useMasterJobs, type MasterJobItem } from "@/hooks/useMasterJobs";
import { apiErrorMessage } from "@/lib/api";
import { answerLost } from "@/lib/masterJobLink";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import { copyFromGroups } from "../_lib/copyFrom";

/** On a master job with no costs yet: the estimates of another one, those of the same line and route offered first. */
export function CopyEstimates({ masterJob }: { masterJob: MasterJobItem }) {
  const message = useMessages();
  const { masterJobs, isLoading, error } = useMasterJobs({ shown: true });
  const copy = useCopyMasterJobCosts();
  const [from, setFrom] = useState<string | null>(null);
  const groups = useMemo(() => copyFromGroups(masterJob, masterJobs), [masterJob, masterJobs]);
  const start = async (id: string) => {
    const name = masterJobs.find((m) => m.id === id)?.mczNumber ?? "That master job";
    try {
      const { lines } = await copy.mutateAsync({ to: masterJob.id, from: id });
      if (lines.length > 0) message.success(`Estimated costs copied from ${name}`);
      else message.info(`${name} has no estimated costs to copy`);
    } catch (err) {
      message.error(
        answerLost(err)
          ? `It is not known whether the estimated costs were copied: ${apiErrorMessage(err)}. Check the costs here before you copy again`
          : `The estimated costs could not be copied: ${apiErrorMessage(err)}`,
      );
    }
  };
  return (
    <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
      <span className={HINT}>or copy the estimates of</span>
      <SearchSelect
        className="w-[420px] max-w-full text-left"
        placeholder="another master job"
        optionFilterProp="label"
        loading={isLoading}
        value={from}
        options={groups}
        onChange={(id: string) => setFrom(id)}
        notFoundContent={error ? `Could not load the master jobs: ${error}` : undefined}
        aria-label="Copy the estimates of"
      />
      <Button disabled={!from} loading={copy.isPending} onClick={() => from && void start(from)}>
        Copy
      </Button>
    </div>
  );
}
