"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button, Spin } from "antd";
import { useAuth } from "@/lib/auth/AuthContext";
import { useCanSeeWarehouseConcept } from "@/hooks/useWarehouseMode";
import { isWarehouseManagerOnly, WAREHOUSE_MANAGERS_PATH } from "@/lib/concepts";
import { useToast } from "@/lib/toast";
import { CARD, HINT, MODAL_TITLE } from "@/styles/ui";
import { conceptGateState } from "../_lib/conceptGate";
import { WarehouseScanListener } from "./WarehouseScanListener";
import { FloorQueueProvider } from "../floor/_lib/useFloorQueue";
import { FloorQueueNotice } from "../floor/_components/FloorQueueNotice";

// Warehouse Concept is shown to superadmins, and to a company's own people once the company is
// switched to it (Owl Council 2, M6; the server's guard is the same rule) - with its handheld
// scanner listener and the queue of what floor mode couldn't send. Anybody else is sent to the
// dashboard, and nothing of the module is shown or asked for. The one exception is the warehouse
// managers' page, which admins and managers of a company not switched open too, on its own, without
// the floor's machinery. A switch that could not be read is said so, with Retry: it is not "not switched".
export function WarehouseConceptGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { user, isLoading: authLoading } = useAuth();
  const { allowed, isLoading: modeLoading, unknown, retry } = useCanSeeWarehouseConcept();
  const router = useRouter();
  const toast = useToast();
  const managersPage = isWarehouseManagerOnly(user) && pathname.startsWith(WAREHOUSE_MANAGERS_PATH);
  const state = conceptGateState({ loading: authLoading || modeLoading, allowed, unknown, managersPage });
  const told = useRef(false);

  useEffect(() => {
    if (state !== "blocked" || told.current) return;
    told.current = true;
    if (user) toast.info("This page is not available");
    router.replace("/dashboard");
  }, [state, router, toast, user]);

  if (state === "managersOnly") return <>{children}</>;
  if (state === "unknown") {
    return (
      <div className="flex justify-center px-4 py-10">
        <div role="alert" className={`${CARD} w-full max-w-[420px] p-6 text-center`}>
          <h1 className={`${MODAL_TITLE} mb-2`}>Could not be read</h1>
          <p className={`${HINT} mt-0 mb-4`}>Whether your company works in Warehouse Concept could not be read just now — the server did not answer. Try again in a moment.</p>
          <Button type="primary" onClick={retry}>
            Retry
          </Button>
        </div>
      </div>
    );
  }
  if (state !== "open") {
    return (
      <div className="flex justify-center p-10">
        <Spin />
      </div>
    );
  }
  return (
    <FloorQueueProvider>
      {children}
      <WarehouseScanListener />
      <FloorQueueNotice />
    </FloorQueueProvider>
  );
}
