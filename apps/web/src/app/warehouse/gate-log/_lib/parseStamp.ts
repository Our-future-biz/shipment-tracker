import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import { formatDateTime } from "@/lib/date";

dayjs.extend(customParseFormat);

/**
 * A gate stamp (ISO, as stored) or a time already shown as "04.12.2026 10:00", as a dayjs; null for
 * none or one that is not a time. A shown time is read as shown, strictly: sent through
 * formatDateTime again it was read as 12 April, and a leg time changed from it was saved so
 * (group recheck, 4 Dec 2026).
 */
export const parseStamp = (value: string) => {
  if (!value) return null;
  const shown = /^\d{2}\.\d{2}\.\d{4}/.test(value);
  const d = shown ? dayjs(value, value.length > 10 ? "DD.MM.YYYY HH:mm" : "DD.MM.YYYY", true) : dayjs(formatDateTime(value), "DD.MM.YYYY HH:mm");
  return d.isValid() ? d : null;
};
