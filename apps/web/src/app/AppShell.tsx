"use client";

import { useRouter, usePathname } from "next/navigation";
import { Spin } from "antd";
import { useAuth } from "@/lib/auth/AuthContext";
import { TopNav } from "@/components/TopNav";
import { AppSidebar } from "@/components/AppSidebar";
import { ServerUnreachable } from "@/components/ServerUnreachable";
import { SessionChangedNotice } from "@/components/SessionChangedNotice";
import { CameFromTracker } from "@/lib/cameFrom";
import { pinTableHeads } from "@/lib/pinnedTableHeads";
import { Suspense, useEffect, useState } from "react";
import { useCanSeeWarehouseConcept } from "@/hooks/useWarehouseMode";
import { isWarehouseHand, WAREHOUSE_HAND_HOME, warehouseHandPath } from "@/lib/concepts";

// What a warehouse hand sees while their company does not work in Warehouse Concept (yet): there is
// no page for the account to open, so it is told so, with the way out.
function WarehouseHandWaiting({ onSignOut }: { onSignOut: () => void }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-50 px-6 text-center">
      <h1 className="m-0 text-[18px] font-semibold text-slate-900">The warehouse is not switched on yet</h1>
      <p className="m-0 max-w-[420px] text-[14px] text-slate-700">
        Your account works in the warehouse&apos;s floor mode. Your company does not work in Warehouse Concept yet — ask your manager when it starts.
      </p>
      <button type="button" onClick={onSignOut} className="h-12 rounded-xl border border-slate-300 bg-white px-6 text-[15px] font-semibold text-slate-900 cursor-pointer">
        Sign out
      </button>
    </main>
  );
}

const PUBLIC_PATHS = ["/login"];
// Pages anyone with the link opens, signed in or not, without the app around them and without a
// redirect: the haulier's transport-order page (/haulier/order/<token>) and the haulier portal
// (/haulier/portal/...), the customer's link to a shipment (/track/<token>), a company's link to register itself (/register/<token>), and a customer's link to its Import Instructions (/import-instructions/<token>). They call only the API's public endpoints, without the app session (the
// portal sends its own portal session instead).
const OPEN_PATHS = ["/haulier/", "/track/", "/register/", "/import-instructions/"];
// Signed-in pages shown full screen, without the sidebar and top bar (the warehouse phone floor mode).
const FULL_SCREEN_PATHS = ["/warehouse-concept/floor"];

interface AppShellProps {
  children: React.ReactNode;
}

export const AppShell = ({ children }: AppShellProps) => {
  const { user, isLoading, serverUnreachable, retrySession, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [hasRedirected, setHasRedirected] = useState(false);
  const warehouse = useCanSeeWarehouseConcept();
  // A warehouse hand on any page but floor mode is taken there (once their company is switched).
  const handAway = isWarehouseHand(user) && warehouse.allowed && !warehouseHandPath(pathname);
  useEffect(() => {
    if (handAway) router.replace(WAREHOUSE_HAND_HOME);
  }, [handAway, router]);

  // Every plain table keeps its column titles in view while its rows scroll (antd's tables do it themselves).
  useEffect(() => pinTableHeads(), []);

  const isPublicPath = PUBLIC_PATHS.some((p) => pathname.startsWith(p));
  const isOpenPath = OPEN_PATHS.some((p) => pathname.startsWith(p));

  useEffect(() => {
    // A session that could not be checked is no session over: no redirect to the login page.
    if (isLoading || isOpenPath || serverUnreachable) return;

    if (!user && !isPublicPath && !hasRedirected) {
      // Not authenticated on a protected page → go to login
      setHasRedirected(true);
      router.replace("/login");
    } else if (user && isPublicPath) {
      // Authenticated on login page → go to dashboard (a warehouse hand: to floor mode)
      router.replace(isWarehouseHand(user) ? WAREHOUSE_HAND_HOME : "/dashboard");
    }
  }, [user, isLoading, serverUnreachable, isPublicPath, isOpenPath, hasRedirected, router]);

  // Reset redirect flag when pathname changes
  useEffect(() => {
    setHasRedirected(false);
  }, [pathname]);

  // Open paths: the page alone, whoever opens it (no sign-in wait, no app chrome)
  if (isOpenPath) return <>{children}</>;

  const shell = () => {
    // The stored session could not be checked: kept, with a retry, on the login page as on any other.
    if (serverUnreachable) return <ServerUnreachable onRetry={retrySession} onSignOut={logout} />;

    // Public paths: render content directly (login page)
    if (isPublicPath) {
      if (isLoading) {
        return (
          <div className="flex items-center justify-center h-screen">
            <Spin size="large" />
          </div>
        );
      }
      // If user is authenticated on login page, show spinner while redirecting
      if (user) {
        return (
          <div className="flex items-center justify-center h-screen">
            <Spin size="large" />
          </div>
        );
      }
      return <>{children}</>;
    }

    // Protected paths: need authentication
    if (isLoading) {
      return (
        <div className="flex items-center justify-center h-screen">
          <Spin size="large" />
        </div>
      );
    }

    // Not authenticated → show spinner while redirecting to /login
    if (!user) {
      return (
        <div className="flex items-center justify-center h-screen">
          <Spin size="large" />
        </div>
      );
    }

    // A warehouse hand's account works in floor mode only (Owl Council 2, M5): any other page leads there,
    // and while the company is not switched to Warehouse Concept there is nothing for it to open.
    if (isWarehouseHand(user)) {
      if (warehouse.isLoading) {
        return (
          <div className="flex items-center justify-center h-screen">
            <Spin size="large" />
          </div>
        );
      }
      // The switch could not be read and no answer is kept (a first load): that is not "not switched on yet" -
      // the phone says the server could not be reached, with Retry and Sign out (review of fix step 4, S4-11).
      if (warehouse.unknown) return <ServerUnreachable onRetry={warehouse.retry} onSignOut={logout} />;
      if (!warehouse.allowed) return <WarehouseHandWaiting onSignOut={logout} />;
      if (!warehouseHandPath(pathname)) {
        return (
          <div className="flex items-center justify-center h-screen">
            <Spin size="large" />
          </div>
        );
      }
    }

    // Authenticated, full-screen page → no sidebar or top bar
    if (FULL_SCREEN_PATHS.some((p) => pathname.startsWith(p))) {
      return <main className="min-h-screen bg-slate-50">{children}</main>;
    }

    // Authenticated → show app
    return (
      <div className="flex min-h-screen">
        <Suspense fallback={null}>
          <CameFromTracker />
        </Suspense>
        <AppSidebar />
        <div className="flex flex-col flex-1 min-w-0">
          <TopNav />
          <main className="flex-1 min-w-0 bg-slate-50 print:bg-white [--table-sticky-top:70px]">{children}</main>
        </div>
      </div>
    );
  };

  // The login page and the signed-in pages work in this browser's session, and are loaded again
  // when another tab changes it.
  return (
    <>
      {shell()}
      <SessionChangedNotice />
    </>
  );
};
