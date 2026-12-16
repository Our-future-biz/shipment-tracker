"use client";

import { Suspense, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { FloorShell } from "./_components/FloorShell";
import { FloorHome } from "./_components/FloorHome";
import { FloorPosition } from "./_components/FloorPosition";
import { FloorContainer } from "./_components/FloorContainer";
import { FloorStockCount } from "./_components/FloorStockCount";
import { floorRoute } from "./_lib/floorNav";

// Floor mode (phones and handheld scanners): one full-screen frame for its screens. The queue
// (FloorQueueProvider) sits in the Warehouse layout, so it keeps sending on every Warehouse page.
// The screen is chosen here from the address, not by Next's route: floor mode moves between its
// screens with the browser's history (floorNav), so it works with no connection (WC-0732 / WC-0794).
// The route pages stay for a fresh load of an address; their content is the same screen.
export default function FloorLayout({ children }: { children: ReactNode }) {
  return (
    <FloorShell>
      <Suspense fallback={null}>
        <FloorScreen fallback={children} />
      </Suspense>
    </FloorShell>
  );
}

function FloorScreen({ fallback }: { fallback: ReactNode }) {
  const route = floorRoute(usePathname());
  if (!route) return <>{fallback}</>;
  if (route.screen === "home") return <FloorHome />;
  if (route.screen === "count") return <FloorStockCount />;
  // Keyed by the id: another position or container starts with its own screen state.
  if (route.screen === "position") return <FloorPosition key={route.id} id={route.id} />;
  return <FloorContainer key={route.id} id={route.id} />;
}
