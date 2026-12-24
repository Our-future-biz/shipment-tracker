"use client";

import { useEffect, useState } from "react";

/** The time, read again every `everyMs`: for what turns with the clock on a page left open (a deadline that passes). */
export function useNow(everyMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
