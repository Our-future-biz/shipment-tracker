"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "antd";
import { AppModal } from "@/components/AppModal";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import { useCoLoadingServiceEdit, type CoLoadingService } from "@/hooks/useCoLoadingServices";
import { useMessages } from "@/lib/toast";
import { settingsSectionsFor, type SettingsSection } from "../_lib/servicePage";
import { CloseServiceSection } from "./CloseServiceSection";
import { CoordinatorsSection } from "./CoordinatorsSection";
import { DeliverToSection } from "./DeliverToSection";
import { HandlingAgentSection } from "./HandlingAgentSection";
import { InlandWeightSection } from "./InlandWeightSection";
import { NewServiceModal } from "./NewServiceModal";
import { ServiceMoneySection } from "./ServiceMoneySection";
import { type PaneState, SettingsPaneContext } from "./SettingsPane";
import { TransitDaysSection } from "./TransitDaysSection";

const QUIET: PaneState = { unsaved: false, saving: false };

/**
 * A service's settings in one window (Council Outlay 19, K10), for managers: a list of sections, each saved on its own.
 * `section`: the one it opens on; null while it is shut. A section once opened stays, so what is typed in it is not lost
 * by looking at another one; closing the window asks first when something is not saved.
 */
export function ServiceSettingsModal({ section, onClose, service }: { section: SettingsSection | null; onClose: () => void; service: CoLoadingService }) {
  const open = section !== null;
  const sections = settingsSectionsFor(!!service.closedAt);
  const [picked, setPicked] = useState<SettingsSection>("service");
  const [opened, setOpened] = useState<SettingsSection[]>([]);
  const [panes, setPanes] = useState<Record<string, PaneState>>({});
  useEffect(() => {
    if (!section) return;
    setPicked(section);
    setOpened([section]);
    setPanes({});
  }, [section]);
  // A service closed here loses most of its sections: the window goes on with the first.
  const shown = sections.find((s) => s.key === picked)?.key ?? "service";
  const report = useCallback((id: string, state: PaneState) => setPanes((now) => ({ ...now, [id]: state })), []);
  const stateOf = (key: SettingsSection): PaneState => panes[key] ?? QUIET;
  const ask = useAskToDiscard({ saving: sections.some((s) => stateOf(s.key).saving), unsaved: sections.some((s) => stateOf(s.key).unsaved), onClose });
  const pick = (key: SettingsSection) => {
    setPicked(key);
    setOpened((now) => (now.includes(key) ? now : [...now, key]));
    ask.stay();
  };
  const edit = useCoLoadingServiceEdit();
  const message = useMessages();

  const contentOf = (key: SettingsSection) => {
    if (key === "service")
      return (
        <NewServiceModal
          open
          service={service}
          saving={edit.isPending}
          onCreate={async (input, shown) => {
            const { service: saved } = await edit.mutateAsync({ id: service.id, ...input, expected: shown });
            message.success(`Service "${saved.name}" saved`);
            return saved;
          }}
        />
      );
    if (key === "money") return <ServiceMoneySection service={service} />;
    if (key === "inland") return <InlandWeightSection service={service} />;
    if (key === "transit") return <TransitDaysSection service={service} />;
    if (key === "deliver") return <DeliverToSection service={service} />;
    if (key === "agent") return <HandlingAgentSection service={service} />;
    if (key === "coordinators") return <CoordinatorsSection service={service} />;
    return <CloseServiceSection service={service} />;
  };

  return (
    <AppModal
      open={open}
      onClose={ask.close}
      size="large"
      title="Settings"
      subtitle={service.name}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {ask.leaving && (
            <span className="text-[13px] text-amber-700" role="alert">
              Not saved: {sections.filter((s) => stateOf(s.key).unsaved).map((s) => s.label).join(", ")}. Close again to discard.
            </span>
          )}
          <Button onClick={ask.close}>{ask.leaving ? "Discard" : "Close"}</Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4 md:flex-row md:gap-6">
        <nav aria-label="Settings sections" className="flex shrink-0 gap-1 overflow-x-auto md:w-[170px] md:flex-col">
          {sections.map((s) => (
            <button
              key={s.key}
              type="button"
              aria-current={shown === s.key ? "page" : undefined}
              onClick={() => pick(s.key)}
              className={`flex cursor-pointer items-center justify-between gap-2 whitespace-nowrap rounded-lg border-0 px-3 py-2 text-left text-[13px] ${shown === s.key ? "bg-indigo-50 font-semibold text-indigo-700" : "bg-transparent font-medium text-slate-600 hover:bg-slate-50"}`}
            >
              {s.label}
              {stateOf(s.key).unsaved && <span role="img" aria-label="not saved" title="Not saved" className="h-2 w-2 rounded-full bg-amber-500" />}
            </button>
          ))}
        </nav>
        {/* Typing or picking on in a section takes the question back. */}
        <div className="min-h-[320px] min-w-0 flex-1" onInputCapture={ask.stay} onClickCapture={ask.stay}>
          <SettingsPaneContext.Provider value={report}>
            {sections
              .filter((s) => s.key === shown || opened.includes(s.key))
              .map((s) => (
                <div key={s.key} hidden={s.key !== shown}>
                  {contentOf(s.key)}
                </div>
              ))}
          </SettingsPaneContext.Provider>
        </div>
      </div>
    </AppModal>
  );
}
