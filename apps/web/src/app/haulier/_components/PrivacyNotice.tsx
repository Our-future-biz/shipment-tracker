import { HINT } from "@/styles/ui";
import { PRIVACY_TITLE, privacySections } from "../_lib/privacy";
import { Bi } from "./Bi";

interface PrivacyNoticeProps {
  /** Our company's name; "" where the page does not know it */
  company: string;
}

// The privacy notice at the foot of the haulier's pages (Owl Council 3, C9 · D29): folded, one tap opens it.
export const PrivacyNotice = ({ company }: PrivacyNoticeProps) => (
  <details className={`rounded-xl bg-white px-4 py-3 ${HINT}`}>
    <summary className="cursor-pointer font-semibold text-slate-700">
      <Bi text={PRIVACY_TITLE} />
    </summary>
    <dl className="m-0 mt-2 flex flex-col gap-2">
      {privacySections(company).map((s) => (
        <div key={s.heading.en}>
          <dt className="font-semibold text-slate-700">
            <Bi text={s.heading} />
          </dt>
          <dd className="m-0">
            {s.text.cs}
            <div className="text-slate-400">{s.text.en}</div>
          </dd>
        </div>
      ))}
    </dl>
  </details>
);
