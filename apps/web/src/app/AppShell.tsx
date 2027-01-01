"use client";

import { useRouter, usePathname } from "next/navigation";
import { Spin } from "antd";
import { useAuth } from "@/lib/auth/AuthContext";
import { useAskWhileSaving } from "@/hooks/useAskWhileSaving";
import { TopNav } from "@/components/TopNav";
import { AppSidebar } from "@/components/AppSidebar";
import { ServerUnreachable } from "@/components/ServerUnreachable";
import { SessionChangedNotice } from "@/components/SessionChangedNotice";
import { CameFromTracker } from "@/lib/cameFrom";
import { rowsFollowFocusedTitle } from "@/lib/focusedTableHead";
import { pinTableHeads } from "@/lib/pinnedTableHeads";
import { Suspense, useEffect, useState } from "react";
import { dropReturnPath, keepReturnPath, returnPathFor } from "@/lib/auth/returnTo";
import { isAgentAccount } from "@/lib/agentAccount";
import { onlyHomeOf, sentHomeFrom } from "@/lib/onlyHome";
import { isWarehouseHand } from "@/lib/warehouseHand";

const PUBLIC_PATHS = ["/login"];
// Pages anyone with the link opens, signed in or not, without the app around them and without a
// redirect: the haulier's transport-order page (/haulier/order/<token>) and the haulier portal
// (/haulier/portal/...), the customer's link to a shipment (/track/<token>), a company's link to register itself (/register/<token>), a customer's link to its Import Instructions (/import-instructions/<token>), and a handling agent's link to set its password (/set-password/<token>). They call only the API's public endpoints, without the app session (the
// portal sends its own portal session instead).
const OPEN_PATHS = ["/haulier/", "/track/", "/register/", "/import-instructions/", "/set-password/"];
// Signed-in pages shown full screen, without the sidebar and top bar (the warehouse phone floor mode).
const FULL_SCREEN_PATHS = ["/warehouse/floor"];

interface AppShellProps {
  children: React.ReactNode;
}

export const AppShell = ({ children }: AppShellProps) => {
  const { user, isLoading, serverUnreachable, retrySession, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [hasRedirected, setHasRedirected] = useState(false);
  const isPublicPath = PUBLIC_PATHS.some((p) => pathname.startsWith(p));
  const isOpenPath = OPEN_PATHS.some((p) => pathname.startsWith(p));

  // A warehouse hand on any page but floor mode is taken there, a handling agent to the agent portal - but
  // not from an open page, which anyone with the link sees (SH30-2678).
  const sentHome = isOpenPath ? null : sentHomeFrom(user, pathname);
  useEffect(() => {
    if (sentHome) router.replace(sentHome);
  }, [sentHome, router]);

  // Every plain table keeps its column titles in view while its rows scroll (antd's tables do it themselves).
  useEffect(() => pinTableHeads(), []);
  // And an antd table's rows scroll sideways with its titles as Tab goes through them.
  useEffect(() => rowsFollowFocusedTitle(), []);

  // Closing or reloading the page while a shipment is being saved asks first.
  useAskWhileSaving();

  useEffect(() => {
    // A session that could not be checked is no session over: no redirect to the login page.
    if (isLoading || isOpenPath || serverUnreachable) return;

    if (!user && !isPublicPath && !hasRedirected) {
      // Not authenticated on a protected page → go to login; the same user's sign-in leads back here
      setHasRedirected(true);
      keepReturnPath(window.location.pathname + window.location.search);
      router.replace("/login");
    } else if (user && isPublicPath) {
      // Authenticated on login page → go to the page asked for, else the dashboard (a warehouse hand: to floor mode, an agent: to their portal)
      router.replace(onlyHomeOf(user) ?? (returnPathFor(user.id) ?? "/dashboard"));
    } else if (user) {
      // On a page of the app: the kept page was reached, or it was another user's
      dropReturnPath();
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

    // A warehouse hand's account works in floor mode only (Owl Council 2, M5), a handling
    // agent's in the agent portal: any other page leads there.
    if (sentHome) {
      return (
        <div className="flex items-center justify-center h-screen">
          <Spin size="large" />
        </div>
      );
    }

    // Authenticated, full-screen page (all an agent or a warehouse hand opens is: floor mode, or a box's loading plan) → no sidebar or top bar
    if (isAgentAccount(user) || isWarehouseHand(user) || FULL_SCREEN_PATHS.some((p) => pathname.startsWith(p))) {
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
