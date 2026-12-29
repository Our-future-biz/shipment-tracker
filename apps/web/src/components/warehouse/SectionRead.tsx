"use client";

import type { ReactNode } from "react";
import { Spin } from "antd";
import { LoadFailed } from "@/components/LoadFailed";
import { useWarehouseSection } from "@/hooks/useWarehouseSection";
import { apiErrorMessage } from "@/lib/api";

/**
 * What a job's warehouse section fills, shown only once the section was read: not read, its fields would look
 * empty and a save from them would write over what a colleague entered. Read once, it stays while a later read fails.
 */
export function SectionRead({ ownerId, section, what, children }: { ownerId: string; section: string; /** As in "Could not load the pick-up". */ what: string; children: ReactNode }) {
  const { isRead, error, reread } = useWarehouseSection(ownerId, section);
  if (isRead) return children;
  if (error) return <LoadFailed what={what} error={apiErrorMessage(error)} onRetry={() => void reread()} />;
  return (
    <div className="flex justify-center py-8">
      <Spin />
    </div>
  );
}
