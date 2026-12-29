"use client";

import { useLayoutEffect } from "react";

const withApp = (name: string) => `${name} | Shipment Tracker`;

/**
 * Names the browser tab after the record the page shows (`name`, undefined while it is read), so several open ones can
 * be told apart; `page` is the title the page gives itself. Next writes that title again with every navigation, a
 * change of the address's tab included, so the name is put back whenever it does (as master-jobs MasterJobTabTitle).
 */
export function useTabTitle(name: string | undefined, page: string) {
  // A layout effect: leaving for another page stops it before that page's title is written.
  useLayoutEffect(() => {
    if (!name) return;
    const title = withApp(name);
    const put = () => {
      if (document.title !== title) document.title = title;
    };
    put();
    const observer = new MutationObserver(put);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      if (document.title === title) document.title = withApp(page);
    };
  }, [name, page]);
}
