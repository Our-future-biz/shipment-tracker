import type { ReactNode } from "react";
import { WarehouseGate } from "./_components/WarehouseGate";

// Every Warehouse page listens for handheld scanner input (see WarehouseScanListener) and keeps
// sending what floor mode queued while offline (FloorQueueProvider), with a notice outside floor mode.
export default function WarehouseLayout({ children }: { children: ReactNode }) {
  return <WarehouseGate>{children}</WarehouseGate>;
}
