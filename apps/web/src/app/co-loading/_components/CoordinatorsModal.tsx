"use client";

import { Button, Select } from "antd";
import { AppModal } from "@/components/AppModal";
import { useCoLoadingCoordinators } from "@/hooks/useCoLoadingServices";
import { useUsers } from "@/hooks/useUsers";
import { apiErrorMessage } from "@/lib/api";
import { sortedUsers, userMatches } from "@/lib/people";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { COORDINATORS_MAX, coordinatorNames } from "../_lib/services";
import { ChangedMeanwhile } from "./ChangedMeanwhile";
import { useMeanwhileForm } from "./useMeanwhileForm";

interface CoordinatorsModalProps {
  open: boolean;
  onClose: () => void;
  service: { id: string; name: string; coordinatorIds?: string[] };
}

// Who hears in the bell what a service's handling agent does and asks (Council Outlay 18, T1). Set by managers.
export function CoordinatorsModal({ open, onClose, service }: CoordinatorsModalProps) {
  const save = useCoLoadingCoordinators(service.id);
  const message = useMessages();
  const { users, isLoading, loaded, refetch } = useUsers();
  const edited = useMeanwhileForm<{ ids: string[] }>(open, { ids: service.coordinatorIds ?? [] });
  const { ids } = edited.form;
  const able = users.filter((u) => u.role !== "warehouse" && u.role !== "agent");
  // One who left the company cannot be kept: shown by no name, and taken out with the next save.
  const kept = loaded ? ids.filter((id) => able.some((u) => u.id === id)) : ids;

  const handleSave = async () => {
    try {
      await save.mutateAsync({ coordinatorIds: kept, expected: edited.shown.ids });
      message.success(kept.length === 0 ? `No coordinators on "${service.name}": its managers hear of the agent` : `Coordinators of "${service.name}" saved`);
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err));
      edited.refused(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={save.isPending ? () => undefined : onClose}
      title="Coordinators"
      subtitle={`Who hears what the handling agent of "${service.name}" does and asks.`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="primary" loading={save.isPending} disabled={!loaded || (!edited.unsaved && kept.length === ids.length)} onClick={() => void handleSave()}>
            Save
          </Button>
        </div>
      }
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
          They see it all in the bell. A shipment&apos;s Person in Charge and Holiday Cover always hear what concerns that shipment. With no coordinator named, the managers hear it, and whoever made the service or its sailing.
        </p>
      </div>
    </AppModal>
  );
}
