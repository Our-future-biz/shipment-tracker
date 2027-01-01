"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { Button } from "antd";
import { HEADING, HINT } from "@/styles/ui";

/** What a section of a service's Settings tells the window it is in. */
export interface PaneState {
  unsaved: boolean;
  saving: boolean;
}
export const SettingsPaneContext = createContext<(id: string, state: PaneState) => void>(() => undefined);

interface SettingsPaneProps {
  id: string;
  title: string;
  subtitle: string;
  /** Something typed is not saved: Undo takes it back, and the window asks before it closes. */
  unsaved: boolean;
  saving: boolean;
  /** Save can be pressed; without it, whenever something is not saved. */
  canSave?: boolean;
  onSave: () => void;
  onUndo: () => void;
  /** Said beside the buttons. */
  notice?: ReactNode;
  children: ReactNode;
}

// One section of a service's Settings window (Council Outlay 19, K10): its heading, its fields, and its own Undo and Save.
export function SettingsPane({ id, title, subtitle, unsaved, saving, canSave = unsaved, onSave, onUndo, notice, children }: SettingsPaneProps) {
  const report = useContext(SettingsPaneContext);
  useEffect(() => report(id, { unsaved, saving }), [report, id, unsaved, saving]);
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-4">
      <div>
        <h3 className={`${HEADING} m-0`}>{title}</h3>
        <p className={`${HINT} m-0 mt-0.5 [overflow-wrap:anywhere]`}>{subtitle}</p>
      </div>
      {children}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3">
        {notice}
        <Button onClick={onUndo} disabled={!unsaved || saving}>
          Undo
        </Button>
        <Button type="primary" loading={saving} disabled={!canSave} onClick={onSave}>
          Save
        </Button>
      </div>
    </section>
  );
}
