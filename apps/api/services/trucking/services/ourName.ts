import log from "encore.dev/log";
import { auth } from "~encore/clients";
import { ourCompany, type CallAs } from "./transportOrder.service";

/** Our company's name on the haulier's pages: the invoicing or quotation details, else the name the company is registered under; "" when none can be read (logged). */
export async function ourNameFor(as: CallAs): Promise<string> {
  const { name } = await ourCompany(as);
  if (name) return name;
  return auth
    ._internalCompanyName({ authData: as })
    .then((r) => r.name)
    .catch((err: unknown) => {
      log.warn(err, "trucking: company name not read");
      return "";
    });
}
