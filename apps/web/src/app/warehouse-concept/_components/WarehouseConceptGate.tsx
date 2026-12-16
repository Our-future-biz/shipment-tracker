"use client";

import type { ReactNode } from "react";
import { WarehouseScanListener } from "./WarehouseScanListener";
import { FloorQueueProvider } from "../floor/_lib/useFloorQueue";
import { FloorQueueNotice } from "../floor/_components/FloorQueueNotice";

// Warehouse Concept's pages listen for handheld scanner input and keep sending what floor mode
// queued while offline (the queue of what floor mode couldn't send). Who may open them is the
// server's guard; the menu shows the module to the office roles, and the floor account is kept in floor mode (AppShell).
export function WarehouseConceptGate({ children }: { children: ReactNode }) {
  return (
    <FloorQueueProvider>
      {children}
      <WarehouseScanListener />
      <FloorQueueNotice />
    </FloorQueueProvider>
  );
}
