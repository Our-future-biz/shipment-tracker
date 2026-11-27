"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Spin } from "antd";
import { useAuth } from "@/lib/auth/AuthContext";
import { useTruckingAccess } from "@/hooks/useTruckingAccess";
import { useToast } from "@/lib/toast";

// Trucking Concept's pages: for a superadmin, and for a company's pilot people once a superadmin switched the
// company on and its cut-over day has come (Owl Council 3, T6; the server's guard is the same rule). Anybody else
// is sent to the dashboard, and nothing of the module is shown or asked for.
export function TruckingGate({ children }: { children: ReactNode }) {
  const { user, isLoading: authLoading } = useAuth();
  const { allowed, isLoading: accessLoading } = useTruckingAccess();
  const router = useRouter();
  const toast = useToast();
  const loading = authLoading || accessLoading;
  const blocked = !loading && !allowed;
  const told = useRef(false);

  useEffect(() => {
    if (!blocked || told.current) return;
    told.current = true;
    if (user) toast.info("This page is not available");
    router.replace("/dashboard");
  }, [blocked, router, toast, user]);

  if (loading || blocked) {
    return (
      <div className="flex justify-center p-10">
        <Spin />
      </div>
    );
  }
  return <>{children}</>;
}
