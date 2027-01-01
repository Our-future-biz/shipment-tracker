import Link from "next/link";
import type { interfaces } from "@/lib/api/client";
import { LINK } from "@/styles/ui";
import { restComingWords } from "../_lib/rest";
import { sailingHref } from "../_lib/sailings";

/** The colli other sailings left behind that are said to come on this one (Council Outlay 19, W4): to be reckoned with, in no figure. */
export function RestsComing({ rests, serviceId }: { rests: interfaces.RestComing[] | undefined; serviceId: string | null }) {
  if (!rests?.length) return null;
  return (
    <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-[13px] text-sky-900" role="status">
      <span className="font-semibold">Also to come in this box, and not in its figures:</span>
      <ul className="m-0 mt-1 flex list-none flex-col gap-0.5 p-0">
        {rests.map((r) => (
          <li key={r.shipmentId}>
            {serviceId ? (
              <Link href={`${sailingHref({ id: r.fromSailingId, serviceId })}?tab=shipments`} className={LINK}>
                {restComingWords(r)}
              </Link>
            ) : (
              restComingWords(r)
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
