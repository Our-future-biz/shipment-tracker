import type { ReactNode } from "react";
import { TruckingGate } from "./_components/TruckingGate";

// Trucking Concept: superadmins, and a company's pilot people once it is switched on (TruckingGate).
export default function TruckingLayout({ children }: { children: ReactNode }) {
  return <TruckingGate>{children}</TruckingGate>;
}
