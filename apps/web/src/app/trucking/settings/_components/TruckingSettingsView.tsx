"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Alert, Button, Input, Popconfirm, Spin } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { SectionCard } from "@/components/SectionCard";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessDateTime } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { useTruckingSettings, type TruckingSettings } from "@/hooks/useTrucking";
import { HINT, LINK, PAGE_SUBTITLE, PAGE_TITLE } from "@/styles/ui";
import { useUnsavedGuard } from "@/app/warehouse-concept/_lib/useUnsavedGuard";
import { TERMS } from "../../_lib/glossary";
import { isTruckingManager } from "../../_lib/roles";
import { CONFLICT_TEXT, followRecord, isVersionConflict, type HeldDraft } from "../../_lib/saveConflict";
import { EMPTY_HUB, MARGIN_FLOOR_HINT, NO_SAFETY_ADVISER, settingsProblems, TEXT_PLACEHOLDERS, waitingFreeOf, waitingFreeTimeOf, type SettingsDraft } from "../../_lib/settings";
import { FuelIndexSection } from "./FuelIndexSection";
import { HubSection } from "./HubSection";
import { RetentionSection } from "./RetentionSection";
import { ServiceLevelsTable } from "./ServiceLevelsTable";
import { TruckingField } from "../../_components/TruckingField";
import { VehicleTypesTable } from "./VehicleTypesTable";
import { TruckingSwitchCard } from "./TruckingSwitchCard";
import { GoChecklistCard } from "./GoChecklistCard";
import { BackLink } from "@/components/BackLink";

// Trucking settings: service levels with their cut-offs, vehicle types, chargeable-weight factors,
// the margin floor, the free waiting time and the transport-order e-mail. Everyone can see them; only a manager changes them.

const draftOf = (s: TruckingSettings): SettingsDraft => ({
  serviceLevels: structuredClone(s.serviceLevels),
  vehicleTypes: structuredClone(s.vehicleTypes),
  factors: { ...s.factors },
  marginFloor: { ...s.marginFloor },
  transportOrder: { ...s.transportOrder },
  // Settings saved before Phase 5 have no hub yet.
  hub: { ...EMPTY_HUB, ...s.hub },
  waitingFreeMinutes: waitingFreeOf(s),
  adrSafetyAdviser: { ...NO_SAFETY_ADVISER, ...s.adrSafetyAdviser },
  carrierConditionsText: s.carrierConditions?.text ?? "",
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const heldOf = (s: TruckingSettings): HeldDraft<SettingsDraft> => ({ draft: draftOf(s), version: s.version });

export const TruckingSettingsView = () => {
  const toast = useToast();
  const { user } = useAuth();
  const { settings, isLoading, isError, reload, save, isSaving, clearNow, isClearing } = useTruckingSettings();
  // The draft with the version it was started from: a save sends that version, so another manager's save meanwhile
  // answers a conflict instead of being overwritten (mock test TRC-2538).
  const [held, setHeld] = useState<HeldDraft<SettingsDraft> | null>(null);
  const draft = held?.draft ?? null;
  const startFrom = (s: TruckingSettings) => setHeld(heldOf(s));
  const [conflict, setConflict] = useState(false);

  // Settings as read (set while rendering, not in an effect): newer stored settings replace the
  // draft only while nothing is edited here (followRecord).
  const [seen, setSeen] = useState<TruckingSettings | null>(null);
  if (settings && settings !== seen) {
    setSeen(settings);
    setHeld(!held || !seen ? heldOf(settings) : followRecord(held, heldOf(seen), heldOf(settings)));
  }

  const dirty = !!draft && !!settings && !same(draft, draftOf(settings));
  useUnsavedGuard(dirty, "trucking-settings");
  const problems = useMemo(() => (draft ? settingsProblems(draft) : []), [draft]);
  const savedCodes = useMemo(() => new Set(settings?.vehicleTypes.map((v) => v.code) ?? []), [settings]);

  if (isLoading) {
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  }
  if (isError || !settings || !held || !draft) {
    return (
      <div className="p-10 text-center text-slate-500">
        The Trucking settings could not be read — reload the page.{" "}
        <Link href="/trucking" className={LINK}>
          Back to Trucking
        </Link>
      </div>
    );
  }

  const canEdit = isTruckingManager(user);
  // Empty conditions are none (the server's rule): orders fall back to the SSL terms and hauliers accept nothing (TRC-2523).
  const conditions = settings.carrierConditions;
  const conditionsSet = !!conditions?.text?.trim();
  const conditionsBy = `${conditions?.savedBy ? ` by ${conditions.savedBy}` : ""}${conditions?.savedAt ? ` on ${businessDateTime(conditions.savedAt)}` : ""}`;
  const emptiesConditions = conditionsSet && !draft.carrierConditionsText.trim();
  const set = <K extends keyof SettingsDraft>(key: K, value: SettingsDraft[K]) => setHeld((h) => (h ? { ...h, draft: { ...h.draft, [key]: value } } : h));

  const handleSave = async () => {
    try {
      const { waitingFreeMinutes, ...rest } = draft;
      // The version the draft was started from, not the newest read: a save of someone else meanwhile is a conflict.
      const res = await save({ ...rest, waitingFreeTime: waitingFreeTimeOf(waitingFreeMinutes), version: held.version });
      startFrom(res.settings);
      setConflict(false);
      toast.success("Trucking settings saved");
    } catch (e) {
      if (isVersionConflict(e)) setConflict(true);
      else toast.error(`Could not save the settings: ${apiErrorMessage(e)}`);
    }
  };
  // Loads the version someone else saved; the edits made here are dropped, to be made again on top of it.
  const handleReload = async () => {
    const res = await reload();
    if (!res.data) return;
    startFrom(res.data.settings);
    setConflict(false);
  };
  // After a conflict the newest settings are read, as Reload does: the ones held here may still be the old ones.
  const handleDiscard = () => (conflict ? void handleReload() : startFrom(settings));

  return (
    <div className="bg-slate-50 min-h-full">
      <div className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="flex items-start gap-2">
          <div className="min-w-0">
<BackLink href="/trucking" className="mb-1">Trucking</BackLink>
            <h1 className={PAGE_TITLE}>Trucking settings</h1>
            <div className={`${PAGE_SUBTITLE} mt-1`}>
              {TERMS.serviceLevel}s, vehicle types, {TERMS.chargeableWeight.toLowerCase()}, margin floor, our warehouse ({TERMS.hub.toLowerCase()}), the {TERMS.transportOrder.toLowerCase()} e-mail and the {TERMS.fuelIndex.toLowerCase()}.
              {settings.updatedAt
                ? ` Last changed${settings.updatedBy ? ` by ${settings.updatedBy}` : ""} on ${businessDateTime(settings.updatedAt)}.`
                : " Nothing saved yet — the defaults are shown."}
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-[1100px] mx-auto p-4 sm:p-6 flex flex-col gap-4">
        {!canEdit && <Alert type="info" showIcon message="Only a manager can change these settings. You can see them." />}
        {conflict && (
          <Alert
            type="error"
            showIcon
            message={CONFLICT_TEXT}
            action={
              <Button size="small" onClick={handleReload}>
                Reload
              </Button>
            }
          />
        )}

        <TruckingSwitchCard />
        <GoChecklistCard />

        <SectionCard title={`${TERMS.serviceLevel}s`} bodyClassName="p-0">
          <ServiceLevelsTable
            levels={draft.serviceLevels}
            disabled={!canEdit}
            onChange={(code, p) => set("serviceLevels", draft.serviceLevels.map((l) => (l.code === code ? { ...l, ...p } : l)))}
          />
        </SectionCard>

        <SectionCard title="Vehicle types">
          <VehicleTypesTable types={draft.vehicleTypes} savedCodes={savedCodes} disabled={!canEdit} onChange={(v) => set("vehicleTypes", v)} />
        </SectionCard>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <SectionCard title={`${TERMS.chargeableWeight} factors`}>
            <div className="grid grid-cols-3 gap-3">
              <TruckingField label="kg per LDM">
                <DecimalInput aria-label="kg per LDM" min={1} value={draft.factors.kgPerLdm} disabled={!canEdit} onChange={(v) => set("factors", { ...draft.factors, kgPerLdm: v ?? 0 })} className="w-full" />
              </TruckingField>
              <TruckingField label="kg per m³">
                <DecimalInput aria-label="kg per cubic metre" min={1} value={draft.factors.kgPerCbm} disabled={!canEdit} onChange={(v) => set("factors", { ...draft.factors, kgPerCbm: v ?? 0 })} className="w-full" />
              </TruckingField>
              <TruckingField label="kg per pallet place">
                <DecimalInput
                  aria-label="kg per pallet place"
                  min={1}
                  value={draft.factors.kgPerPalletPlace}
                  disabled={!canEdit}
                  onChange={(v) => set("factors", { ...draft.factors, kgPerPalletPlace: v ?? 0 })}
                  className="w-full"
                />
              </TruckingField>
            </div>
            <p className={`mt-3 mb-0 ${HINT}`}>A consignment is priced at the higher of its real weight and what its LDM, volume or pallet places count for.</p>
          </SectionCard>

          <SectionCard title="Margin floor">
            <div className="grid grid-cols-2 gap-3">
              <TruckingField label="Margin at least (%)">
                <DecimalInput aria-label="Margin floor percent" min={0} max={100} value={draft.marginFloor.percent} disabled={!canEdit} onChange={(v) => set("marginFloor", { ...draft.marginFloor, percent: v ?? 0 })} className="w-full" />
              </TruckingField>
              <TruckingField label="and at least (CZK)">
                <DecimalInput
                  aria-label="Minimum margin in CZK"
                  min={0}
                  step={50}
                  value={draft.marginFloor.minAmountCzk}
                  disabled={!canEdit}
                  onChange={(v) => set("marginFloor", { ...draft.marginFloor, minAmountCzk: v ?? 0 })}
                  className="w-full"
                />
              </TruckingField>
            </div>
            <p className={`mt-3 mb-0 ${HINT}`}>{MARGIN_FLOOR_HINT}</p>
          </SectionCard>
        </div>

        <HubSection hub={draft.hub} disabled={!canEdit} onChange={(hub) => set("hub", hub)} />

        <SectionCard title={`Free ${TERMS.waitingTime.toLowerCase()}`}>
          <div className="grid grid-cols-2 gap-3 max-w-[420px]">
            {(["LTL", "FTL"] as const).map((scope) => (
              <TruckingField key={scope} label={`${scope} (minutes)`}>
                <DecimalInput
                  aria-label={`Free waiting time ${scope} in minutes`}
                  min={0}
                  precision={0}
                  step={15}
                  value={draft.waitingFreeMinutes[scope]}
                  disabled={!canEdit}
                  onChange={(v) => set("waitingFreeMinutes", { ...draft.waitingFreeMinutes, [scope]: v ?? 0 })}
                  className="w-full"
                />
              </TruckingField>
            ))}
          </div>
          <p className={`mt-3 mb-0 ${HINT}`}>
            A truck may wait this long at loading or unloading for free; beyond it, waiting time is charged per started 15 minutes (the tariff&apos;s waiting-time surcharge).
          </p>
        </SectionCard>

        {/* Our own carrier conditions, the lawyer's text: accepted by the haulier at Confirm, the version kept (Owl Council 3, D27). */}
        <SectionCard title="Our carrier conditions">
          <Input.TextArea
            aria-label="Carrier conditions"
            disabled={!canEdit}
            autoSize={{ minRows: 4, maxRows: 16 }}
            maxLength={20000}
            placeholder="Paste the one-page carrier conditions checked by the lawyer"
            value={draft.carrierConditionsText}
            onChange={(e) => set("carrierConditionsText", e.target.value)}
          />
          <p className={`mb-0 mt-2 ${HINT}`}>
            {conditionsSet && conditions?.version
              ? `Version ${conditions.version}${conditions.savedBy ? `, saved by ${conditions.savedBy}` : ""}${conditions.savedAt ? ` on ${businessDateTime(conditions.savedAt)}` : ""}. `
              : conditions?.version
                ? `None: emptied in version ${conditions.version}${conditionsBy}. Orders refer to the SSL terms until the lawyer's text is pasted here. `
                : "None yet: orders refer to the SSL terms until the lawyer's text is pasted here. "}
            Hauliers accept the conditions when they confirm an order, and the version they accepted is kept. A changed text is saved as the next version.
          </p>
        </SectionCard>

        {/* How long personal data is kept, and the retention job (Owl Council 3, D29). */}
        <RetentionSection retention={settings.retention} canClear={canEdit} clearNow={clearNow} busy={isClearing} />

        {/* No transport order with dangerous goods goes out until one is named (Owl Council 3, C3, D28). */}
        <SectionCard title="ADR safety adviser">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <TruckingField label="Name">
              <Input aria-label="Safety adviser name" disabled={!canEdit} maxLength={100} value={draft.adrSafetyAdviser.name} onChange={(e) => set("adrSafetyAdviser", { ...draft.adrSafetyAdviser, name: e.target.value })} />
            </TruckingField>
            <TruckingField label="Phone">
              <Input aria-label="Safety adviser phone" disabled={!canEdit} maxLength={40} value={draft.adrSafetyAdviser.phone} onChange={(e) => set("adrSafetyAdviser", { ...draft.adrSafetyAdviser, phone: e.target.value })} />
            </TruckingField>
            <TruckingField label="E-mail">
              <Input aria-label="Safety adviser e-mail" disabled={!canEdit} maxLength={200} value={draft.adrSafetyAdviser.email} onChange={(e) => set("adrSafetyAdviser", { ...draft.adrSafetyAdviser, email: e.target.value })} />
            </TruckingField>
          </div>
          <p className={`mb-0 mt-2 ${HINT}`}>
            The company&apos;s dangerous goods safety adviser (ADR 1.8.3). Until one is named, no {TERMS.transportOrder.toLowerCase()} with ADR goods goes out.
          </p>
        </SectionCard>

        <SectionCard title={`${TERMS.transportOrder} e-mail`}>
          <div className="flex flex-col gap-3">
            <TruckingField label="Subject">
              <Input
                aria-label="Transport-order e-mail subject"
                value={draft.transportOrder.emailSubject}
                disabled={!canEdit}
                onChange={(e) => set("transportOrder", { ...draft.transportOrder, emailSubject: e.target.value })}
              />
            </TruckingField>
            <TruckingField label="Body" hint={`Placeholders filled in when the order is sent: ${TEXT_PLACEHOLDERS.join(", ")} — order reference, haulier name, trip date.`}>
              <Input.TextArea
                aria-label="Transport-order e-mail body"
                autoSize={{ minRows: 5, maxRows: 14 }}
                value={draft.transportOrder.emailBody}
                disabled={!canEdit}
                onChange={(e) => set("transportOrder", { ...draft.transportOrder, emailBody: e.target.value })}
              />
            </TruckingField>
          </div>
        </SectionCard>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-3">
            <Popconfirm
              disabled={!emptiesConditions}
              title="Save without carrier conditions?"
              description="Orders will refer to the SSL terms, and hauliers accept no conditions of ours at Confirm."
              okText="Save without them"
              onConfirm={() => void handleSave()}
            >
              <Button type="primary" onClick={emptiesConditions ? undefined : handleSave} loading={isSaving} disabled={!dirty || problems.length > 0}>
                Save changes
              </Button>
            </Popconfirm>
            <Button onClick={handleDiscard} disabled={!dirty || isSaving}>
              Discard
            </Button>
            {dirty && !problems.length && <span className="text-xs text-amber-700">unsaved changes</span>}
            {problems.length > 0 && <span className="text-xs text-red-600">{problems.join(" · ")}</span>}
          </div>
        )}

        {/* Saved month by month with its own button, apart from the settings above. */}
        <FuelIndexSection canEdit={canEdit} />
      </div>
    </div>
  );
};
