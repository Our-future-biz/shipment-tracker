/**
 * Where a row's reference leads: `detailHref` with the shipment's id for ":id" and, when the shipment
 * opens on the list's own page, what the list's address holds (`listQuery`) beside it - so the way back
 * leads to the list as it was left (SH30-3641).
 */
export function rowHref(detailHref: string, shipmentId: string, listQuery = ""): string {
  const href = detailHref.replace(":id", shipmentId);
  if (!listQuery) return href;
  const [path, query] = href.split("?");
  const params = new URLSearchParams(listQuery);
  new URLSearchParams(query).forEach((value, key) => params.set(key, value));
  return `${path}?${params.toString()}`;
}
