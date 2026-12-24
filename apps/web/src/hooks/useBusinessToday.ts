"use client";

import { useEffect, useState } from "react";
import { businessToday } from "@/lib/date";

/** Today on the company's calendar (Prague), also on a page left open past midnight. Drawn again only when the day changes. */
export function useBusinessToday(): string {
  const [today, setToday] = useState(businessToday);
  useEffect(() => {
    const read = () => setToday(businessToday());
    const timer = setInterval(read, 30_000);
    // A computer that slept through midnight says so as soon as the page is looked at.
    document.addEventListener("visibilitychange", read);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, []);
  return today;
}
