import { useEffect, useState } from "react";
import { readStored, writeStored } from "@/lib/browserStorage";

const keyOf = (userId: string) => `co-loading-my-services:${userId}`;

/** Co-Loading's "My services" switch (Council Outlay 19, K8), remembered in this browser for the signed-in person. Off until it is read. */
export function useMyServicesOnly(userId: string | undefined): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(false);
  useEffect(() => setOn(!!userId && readStored(keyOf(userId)) === "1"), [userId]);
  return [
    on,
    (next) => {
      setOn(next);
      if (userId) writeStored(keyOf(userId), next ? "1" : "0");
    },
  ];
}
