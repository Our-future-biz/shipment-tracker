import type { Metadata } from "next";
import { Suspense } from "react";
import { ReminderSettingsView } from "./_components/ReminderSettingsView";

export const metadata: Metadata = { title: "Reminder settings" };

// Finance → Accounts Receivable → Reminder settings (step 7). The page with a Suspense boundary, as the other
// Accounts Receivable pages.
export default function ReminderSettingsPage() {
  return (
    <Suspense>
      <ReminderSettingsView />
    </Suspense>
  );
}
