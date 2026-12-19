import { auth } from "~encore/clients";
import type { AbsenceFact } from "./cockpitPeopleRules";

/** The company's absences ending `today` or later, as the managers' cockpits read them (auth: every user of the company may read them). */
export async function companyAbsences(today: string): Promise<AbsenceFact[]> {
  const { absences } = await auth.absencesList({ since: today });
  return absences.map((a) => ({ email: a.userEmail.trim().toLowerCase(), fromDate: a.fromDate, toDate: a.toDate, hasCover: !!a.coverEmail }));
}
