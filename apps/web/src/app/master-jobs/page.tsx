import type { Metadata } from "next";
import { MasterJobTabTitle } from "./_components/MasterJobTabTitle";
import { MasterJobsView } from "./_components/MasterJobsView";

const TITLE = "Master Jobs";

export const metadata: Metadata = { title: TITLE };

export default function MasterJobsPage() {
  return (
    <>
      <MasterJobTabTitle page={TITLE} />
      <MasterJobsView />
    </>
  );
}
