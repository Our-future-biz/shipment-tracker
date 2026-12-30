import type { interfaces } from "./api/client";

/** The sea ports a tariff can be for, in the order they are offered (the API keeps the same list). */
export const TARIFF_PORTS: { code: interfaces.TariffPortCode; name: string }[] = [
  { code: "BEANR", name: "Antwerp" },
  { code: "NLRTM", name: "Rotterdam" },
  { code: "DEHAM", name: "Hamburg" },
  { code: "DEBRV", name: "Bremerhaven" },
  { code: "DEWVN", name: "Wilhelmshaven" },
  { code: "SIKOP", name: "Koper" },
];
