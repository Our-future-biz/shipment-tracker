import type { Metadata } from "next";
import { Suspense } from "react";
import { PohodaExportView } from "./_components/PohodaExportView";

export const metadata: Metadata = { title: "Export to Pohoda" };

// Finance → Accounts Receivable → Export to Pohoda (step 7). A Suspense boundary, as the other Accounts
// Receivable pages.
export default function PohodaExportPage() {
  return (
    <Suspense>
      <PohodaExportView />
    </Suspense>
  );
}
