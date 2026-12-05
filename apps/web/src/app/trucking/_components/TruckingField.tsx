"use client";

import type { ReactNode } from "react";
import { HINT, LABEL_TEXT } from "@/styles/ui";

interface TruckingFieldProps {
  label: string;
  hint?: string;
  children: ReactNode;
  /** More than one control under the label: a group, as a <label> hands a click on the second one to the first. */
  group?: boolean;
}

// A labelled control on the Trucking settings and haulier pages: the app's field label over it, a hint under it.
export const TruckingField = ({ label, hint, children, group }: TruckingFieldProps) => {
  const Wrap = group ? "div" : "label";
  return (
    <Wrap className="flex min-w-0 flex-col gap-1" {...(group ? { role: "group", "aria-label": label } : {})}>
      <span className={LABEL_TEXT}>{label}</span>
      {children}
      {hint && <span className={HINT}>{hint}</span>}
    </Wrap>
  );
};
