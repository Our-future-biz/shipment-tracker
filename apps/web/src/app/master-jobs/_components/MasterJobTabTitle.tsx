"use client";

import { useLayoutEffect } from "react";
import { useSearchParams } from "next/navigation";
import { useMasterJob } from "@/hooks/useMasterJobs";

/**
 * Names the browser tab after the master job opened in the page (?open=), so several can be told apart (MJ30-0011);
 * the list keeps the page's own title. Next writes the page's title again with every navigation, a change of the
 * tab or a filter included, so the name is put back whenever it does.
 */
export function MasterJobTabTitle({ page }: { page: string }) {
  const number = useMasterJob(useSearchParams().get("open")).masterJob?.mczNumber;

  // A layout effect: leaving for another page stops it before that page's title is written.
  useLayoutEffect(() => {
    if (!number) return;
    const title = (name: string) => `${name} | Shipment Tracker`;
    const name = () => {
      if (document.title !== title(number)) document.title = title(number);
    };
    name();
    const observer = new MutationObserver(name);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      if (document.title === title(number)) document.title = title(page);
    };
  }, [number, page]);

  return null;
}
