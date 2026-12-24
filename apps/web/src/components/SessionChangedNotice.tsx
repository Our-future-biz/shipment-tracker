"use client";

import { useEffect, useState } from "react";
import { Button } from "antd";
import { AppModal } from "@/components/AppModal";
import { actingCompanyStoredHere, forgetChoiceStoredHere } from "@/lib/actingCompany";
import { stayAfterAll } from "@/lib/confirmLeave";
import { onPageSessionChange, pageSessionChanged, pageTakenByAnotherUser } from "@/lib/auth/pageSession";

// Long enough to read the notice, short enough that nobody works on in a page about to go.
const RELOAD_AFTER_MS = 2000;

// Another user's session starts on their own first page, not on the one the user before left here.
const reload = () => {
  if (pageTakenByAnotherUser()) window.location.replace("/dashboard");
  else window.location.reload();
};

/**
 * Loads the page again when another tab of this browser signs out, signs in (as anyone) or chooses
 * another company to work as. What this page shows and keeps would be of the session before, so it
 * is blocked with a short notice and reloaded; its requests are not sent any more meanwhile
 * (lib/auth/pageSession). The storage is looked at when another tab changes it, when the page comes
 * back from the browser's cache or into view again (it may have missed the change while away), and
 * whenever a request found the session changed. A page left by its own company switch and brought back
 * with Back is one of them: it still shows the company before.
 */
export function SessionChangedNotice() {
  const [changed, setChanged] = useState(false);
  // The change was this page's own company switch, before Back brought it here again.
  const [switchedHere, setSwitchedHere] = useState(false);

  useEffect(() => {
    const check = () => {
      if (pageSessionChanged()) setChanged(true);
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.storageArea === localStorage) check();
    };
    const handlePageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      if (actingCompanyStoredHere() !== undefined) {
        forgetChoiceStoredHere();
        if (pageSessionChanged()) setSwitchedHere(true);
      }
      check();
      // Back at the company it shows: the page stays, and so do its unsaved changes.
      if (!pageSessionChanged()) stayAfterAll();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") check();
    };
    window.addEventListener("storage", handleStorage);
    window.addEventListener("pageshow", handlePageShow);
    document.addEventListener("visibilitychange", handleVisibility);
    const unsubscribe = onPageSessionChange(() => setChanged(true));
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("pageshow", handlePageShow);
      document.removeEventListener("visibilitychange", handleVisibility);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!changed) return;
    const timer = window.setTimeout(reload, RELOAD_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [changed]);

  return (
    <AppModal
      open={changed}
      onClose={reload}
      closable={false}
      maskClosable={false}
      size="small"
      title={switchedHere ? "You now work as another company" : "Your session changed in another tab"}
      footer={
        <Button type="primary" onClick={reload}>
          Reload now
        </Button>
      }
    >
      <p className="m-0 text-[13px] text-slate-700 leading-relaxed">
        {switchedHere
          ? "This page is of the company you worked as before you switched. It is loaded again to match the company chosen."
          : "Another tab of this browser signed in or out, or chose another company to work as. This page is loaded again to match it."}
      </p>
    </AppModal>
  );
}
