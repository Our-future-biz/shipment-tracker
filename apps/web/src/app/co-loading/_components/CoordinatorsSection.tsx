"use client";

import { Select } from "antd";
import { useCoLoadingCoordinators } from "@/hooks/useCoLoadingServices";
import { useUsers } from "@/hooks/useUsers";
import { apiErrorMessage } from "@/lib/api";
import { sortedUsers, userMatches } from "@/lib/people";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { COORDINATORS_MAX, coordinatorNames } from "../_lib/services";
import { ChangedMeanwhile } from "./ChangedMeanwhile";
import { SettingsPane } from "./SettingsPane";
import { useMeanwhileForm } from "./useMeanwhileForm";

// Who hears in the bell of a service: its sailings with a red mark (Council Outlay 19, K5), and what its handling agent
// does and asks (Council Outlay 18, T1). Set by managers.
export function CoordinatorsSection({ service }: { service: { id: string; name: string; coordinatorIds?: string[] } }) {
  const save = useCoLoadingCoordinators(service.id);
  const message = useMessages();
  const { users, isLoading, loaded, refetch } = useUsers();
  const edited = useMeanwhileForm<{ ids: string[] }>(true, { ids: service.coordinatorIds ?? [] }, true);
  const { ids } = edited.form;
  const able = users.filter((u) => u.role !== "warehouse" && u.role !== "agent");
  // One who left the company cannot be kept: shown by no name, and taken out with the next save.
  const kept = loaded ? ids.filter((id) => able.some((u) => u.id === id)) : ids;

  const handleSave = async () => {
    try {
      await save.mutateAsync({ coordinatorIds: kept, expected: edited.shown.ids });
      message.success(kept.length === 0 ? `No coordinators on "${service.name}": its managers hear of it` : `Coordinators of "${service.name}" saved`);
      edited.saved();
    } catch (err) {
      message.error(apiErrorMessage(err));
      edited.refused(apiErrorMessage(err));
    }
  };

  return (
    <SettingsPane
      id="coordinators"
      title="Coordinators"
      subtitle={`Who looks after "${service.name}", and hears of it in the bell.`}
      unsaved={edited.unsaved}
      saving={save.isPending}
      canSave={loaded && (edited.unsaved || kept.length !== ids.length)}
      onSave={() => void handleSave()}
      onUndo={edited.restart}
    >
      <div className="flex flex-col gap-2">
        <label htmlFor="co-loading-coordinators" className={LABEL_TEXT}>
          Coordinators
        </label>
        <Select
          id="co-loading-coordinators"
          mode="multiple"
          maxCount={COORDINATORS_MAX}
          loading={isLoading}
          placeholder="Pick the people"
          value={kept}
          onChange={(next: string[]) => edited.set({ ids: next })}
          onOpenChange={(opened) => {
            if (opened && !loaded) void refetch();
          }}
          options={sortedUsers(able).map((u) => ({ value: u.id, label: u.displayName || u.email }))}
          filterOption={(input, option) => {
            const u = able.find((x) => x.id === option?.value);
            return !!u && userMatches(u, input);
          }}
          notFoundContent={isLoading ? "Loading users…" : loaded ? "No user matches" : "The users could not be loaded. Open the list again to retry."}
        />
        <ChangedMeanwhile now={edited.changed.map(() => `Coordinators are now ${coordinatorNames(edited.shown.ids, users) || "none"}`)} />
        <p className={`${HINT} m-0`}>
          They hear in the bell of its sailings with a red mark, and of all the handling agent does and asks. A shipment&apos;s Person in Charge and Holiday Cover always hear what concerns that shipment. With no coordinator named, the managers hear of the agent, and so does whoever made the service or its sailing.
        </p>
      </div>
    </SettingsPane>
  );
}
