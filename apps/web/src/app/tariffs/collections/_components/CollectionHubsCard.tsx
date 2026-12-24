"use client";

import { useState } from "react";
import { Button, Input, Tooltip } from "antd";
import { EditOutlined } from "@ant-design/icons";
import { AppModal } from "@/components/AppModal";
import { LoadFailed } from "@/components/LoadFailed";
import { SectionCard } from "@/components/SectionCard";
import { collectionTariffKeys, useCollectionHubs, useCollectionTariffActions, type CollectionFreightMode, type CollectionHub } from "@/hooks/useCollectionTariffs";
import { useTariffReread } from "@/hooks/useTariffReread";
import { apiErrorMessage } from "@/lib/api";
import { useCanManageTariffs } from "@/lib/auth/AuthContext";
import { useToast } from "@/lib/toast";
import { LABEL_TEXT } from "@/styles/ui";
import { COLLECTION_FREIGHT_MODES, postcodeText } from "../../_lib/collectionTariffs";
import { Field } from "../../_components/TariffFormParts";
import { muted } from "../../_components/TariffText";

// What keeps a hub from being saved, in words; null when it can be.
function hubProblem(hub: CollectionHub): string | null {
  if (!/^\d{5}$/.test(hub.postcode.replace(/\s/g, ""))) return "The postcode is 5 digits, e.g. 252 61";
  if (!/^[A-Za-z]{2}$/.test(hub.country.trim())) return "The country is a 2-letter code, e.g. CZ";
  return null;
}

// Our end of collections and deliveries: per freight mode, the postcode a haulier collects to and
// delivers from (our CFS for Sea LCL, the airport's cargo terminal for Air). A manager sets them.
export const CollectionHubsCard = () => {
  const toast = useToast();
  const canManage = useCanManageTariffs();
  const { hubs, isLoading, error } = useCollectionHubs();
  const { setHub, isSettingHub } = useCollectionTariffActions();
  const reread = useTariffReread();
  const [editing, setEditing] = useState<CollectionHub | null>(null);
  const problem = editing && hubProblem(editing);

  const handleSave = async () => {
    if (!editing || problem) return;
    try {
      await setHub({ ...editing, postcode: editing.postcode.replace(/\s/g, ""), country: editing.country.trim().toUpperCase(), label: editing.label.trim() });
      setEditing(null);
      toast.success("Hub saved");
    } catch (e) {
      toast.error(`Could not save the hub: ${apiErrorMessage(e)}`);
    }
  };

  // Hubs that could not be read are not hubs that are not set: nothing is edited until they are here.
  const notRead = !!error && !hubs.length;

  const hubOf = (mode: CollectionFreightMode) => hubs.find((h) => h.freightMode === mode);

  return (
    <SectionCard title="Our hubs" dense>
      <p className="mt-0 mb-3 text-[13px] text-slate-500">Collections and deliveries are priced between the hub of the freight and the customer&apos;s postcode.</p>
      {notRead && (
        <p className="mt-0 mb-3">
          <LoadFailed what="the hubs" error={apiErrorMessage(error)} onRetry={() => reread(collectionTariffKeys.hubs())} />
        </p>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {COLLECTION_FREIGHT_MODES.map(({ value, label }) => {
          const hub = hubOf(value);
          return (
            <div key={value} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className={LABEL_TEXT}>{label}</div>
                <div className="text-[13px] text-slate-900 [overflow-wrap:anywhere]">
                  {hub ? (
                    <>
                      {hub.label || muted("No name")} · {postcodeText(hub.postcode)} {hub.country}
                    </>
                  ) : isLoading ? (
                    muted("Loading…")
                  ) : notRead ? (
                    muted("Not known")
                  ) : (
                    muted("Not set: quotes cannot be priced until it is")
                  )}
                </div>
              </div>
              {canManage && !isLoading && !notRead && (
                <Tooltip title={`Set the ${label} hub`}>
                  <Button
                    size="small"
                    type="text"
                    icon={<EditOutlined />}
                    aria-label={`Set the ${label} hub`}
                    onClick={() => setEditing(hub ?? { freightMode: value, postcode: "", country: "CZ", label: "" })}
                  />
                </Tooltip>
              )}
            </div>
          );
        })}
      </div>
      <AppModal
        open={editing !== null}
        onClose={() => !isSettingHub && setEditing(null)}
        title={`${COLLECTION_FREIGHT_MODES.find((m) => m.value === editing?.freightMode)?.label ?? ""} hub`}
        size="small"
        footer={
          <div className="flex items-center justify-end gap-2">
            {problem && <span className="mr-auto text-[13px] text-slate-500">{problem}</span>}
            <Button disabled={isSettingHub} onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="primary" loading={isSettingHub} disabled={!!problem} onClick={handleSave}>
              Save
            </Button>
          </div>
        }
      >
        {editing && (
          <div className="flex flex-col gap-3">
            <Field label="Name">
              <Input aria-label="Hub name" placeholder="CFS Jeneč" value={editing.label} maxLength={100} disabled={isSettingHub} onChange={(e) => setEditing({ ...editing, label: e.target.value })} />
            </Field>
            <div className="grid grid-cols-[1fr_80px] gap-3">
              <Field label="Postcode">
                <Input aria-label="Hub postcode" placeholder="252 61" value={editing.postcode} maxLength={6} disabled={isSettingHub} onChange={(e) => setEditing({ ...editing, postcode: e.target.value })} />
              </Field>
              <Field label="Country">
                <Input aria-label="Hub country" value={editing.country} maxLength={2} disabled={isSettingHub} onChange={(e) => setEditing({ ...editing, country: e.target.value.toUpperCase() })} />
              </Field>
            </div>
          </div>
        )}
      </AppModal>
    </SectionCard>
  );
};
