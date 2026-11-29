import { sql, type SQL } from "drizzle-orm";

// The haulier cost parts of consignments: one row per live leg, and one per cancelled full truck whose
// cancellation charge the booking's job pays (its legs are retired with the trip). Each row has the estimate
// and the real amount of the approved haulier invoice line that covers it. The Reports (reports.repository)
// and the consignment views (consignment.repository legRealCosts, for the real amounts) both read them from
// here, so a part's real cost is the same on the consignment's page as in the Reports.
//
//   est_czk         FTL: what the haulier is paid for the trip (lib/tripCharges chargedPrice: its buy, a return's
//                   charge and the extras paid on top); LTL leg on a trip: its cost share; partner delivery: its
//                   price; a cancelled full truck: its cancellation charge. Less the claims accepted against the
//                   trip or the partner delivery (`accepted`): what its haulier invoice is expected to say.
//   real_czk        the approved invoice line of its trip (an LTL leg: its share of it,
//                   cost_share / trip buy) or of the partner delivery, less what the approved credit
//                   notes of that invoice give back on it (Owl Council 3, F4 · H4); EUR lines at the rate
//                   of the price they were invoiced against; null when no approved line covers it
//   invoice_number  the haulier's number of that invoice
//   haulier_id      the trip's haulier, else the leg's (a partner delivery)
//   seq             the leg's; 0 for a cancelled full truck (never the leg that delivered)

/** CZK per unit of a price snapshot (jsonb): 1 for a CZK one or one at 0. */
const czkPerUnit = (snap: SQL) =>
  sql`(CASE WHEN coalesce((${snap}->>'total')::numeric, 0) <> 0 THEN (${snap}->>'totalCzk')::numeric / (${snap}->>'total')::numeric ELSE 1 END)`;

/** What a live full truck's haulier is paid on top of its buy, in its currency: a return's charge and the extras (chargedPrice). */
const onTopOfBuy = sql`(
  CASE WHEN t.charges->>'kind' = 'RETURNED' AND jsonb_typeof(t.charges->'haulier') = 'object' THEN (t.charges->'haulier'->>'amount')::numeric ELSE 0 END
  + (SELECT coalesce(sum((x->>'amount')::numeric), 0) FROM jsonb_array_elements(coalesce(t.extras, '[]'::jsonb)) x))`;

/**
 * The real amount of the approved invoice line on `target` (a condition on `li`), less its approved credit notes;
 * an EUR line at the CZK rate of `priced`, the price it was invoiced against. Columns real_czk, invoice_number.
 */
const realLine = (target: SQL, priced: SQL) => sql`
  SELECT CASE WHEN li.currency = 'CZK' THEN li.invoiced - coalesce(cr.credited, 0)
              WHEN ${priced}->>'currency' = 'EUR' AND (${priced}->>'total')::numeric > 0
                THEN (li.invoiced - coalesce(cr.credited, 0)) * (${priced}->>'totalCzk')::numeric / (${priced}->>'total')::numeric END AS real_czk,
    i.invoice_number
  FROM trucking_haulier_invoice_line li
  JOIN trucking_haulier_invoice i ON i.id = li.invoice_id AND i.status = 'APPROVED' AND i.deleted_at IS NULL AND i.kind = 'INVOICE'
  LEFT JOIN LATERAL (
    SELECT sum(cl.invoiced) AS credited
    FROM trucking_haulier_invoice_line cl
    JOIN trucking_haulier_invoice ci ON ci.id = cl.invoice_id AND ci.status = 'APPROVED' AND ci.deleted_at IS NULL
      AND ci.kind = 'CREDIT_NOTE' AND ci.credits_invoice_id = i.id
    WHERE cl.company_id = li.company_id AND cl.live AND cl.credit AND cl.deleted_at IS NULL
      AND cl.target_kind = li.target_kind AND cl.target_id = li.target_id
  ) cr ON true
  WHERE li.live AND NOT li.credit AND li.deleted_at IS NULL AND ${target}
  LIMIT 1`;

/**
 * SELECT of the cost parts of the consignments `consignmentIds` (a subquery of ids). `accepted`: the claims accepted
 * against trips and partner deliveries, by the trip's or the delivery's id, in its price's currency (a jsonb object;
 * none by default) - taken off the estimate, as the haulier invoice is matched against the price less them.
 */
export function legCostParts(companyId: string, consignmentIds: SQL, accepted: SQL = sql`'{}'::jsonb`): SQL {
  const claimed = (id: SQL) => sql`coalesce(((${accepted})->>((${id})::text))::numeric, 0)`;
  return sql`
    SELECT l.id AS leg_id, l.consignment_id, l.seq, l.trip_id,
      coalesce(t.haulier_customer_id, l.haulier_customer_id) AS haulier_id, t.haulier_name,
      CASE WHEN l.trip_id IS NOT NULL THEN (
             CASE WHEN t.buy IS NULL THEN NULL
                  WHEN t.kind = 'FTL' THEN greatest(0, round((t.buy->>'totalCzk')::numeric + (${onTopOfBuy} - ${claimed(sql`t.id`)}) * ${czkPerUnit(sql`t.buy`)}, 2))
                  WHEN ${claimed(sql`t.id`)} = 0 THEN l.cost_share_czk
                  ELSE round(l.cost_share_czk * greatest(0, t.buy_czk - ${claimed(sql`t.id`)} * ${czkPerUnit(sql`t.buy`)}) / nullif(t.buy_czk, 0), 2) END)
           WHEN l.buy IS NULL THEN NULL
           ELSE greatest(0, round((l.buy->>'totalCzk')::numeric - ${claimed(sql`l.id`)} * ${czkPerUnit(sql`l.buy`)}, 2)) END AS est_czk,
      CASE WHEN l.trip_id IS NOT NULL THEN r.real_czk * (CASE WHEN t.kind = 'FTL' THEN 1 ELSE l.cost_share_czk / nullif(t.buy_czk, 0) END)
           ELSE r.real_czk END AS real_czk,
      r.invoice_number
    FROM trucking_leg l
    LEFT JOIN trucking_trip t ON t.id = l.trip_id AND t.company_id = l.company_id
    LEFT JOIN LATERAL (
      ${realLine(
        sql`li.company_id = l.company_id AND ((l.trip_id IS NOT NULL AND li.target_kind = 'TRIP' AND li.target_id = l.trip_id)
          OR (l.trip_id IS NULL AND li.target_kind = 'PARTNER_LEG' AND li.target_id = l.id))`,
        sql`(CASE WHEN l.trip_id IS NOT NULL THEN t.buy ELSE l.buy END)`,
      )}
    ) r ON true
    WHERE l.company_id = ${companyId} AND l.deleted_at IS NULL AND l.consignment_id IN (${consignmentIds})
    UNION ALL
    SELECT NULL::uuid AS leg_id, (t.charges->>'consignmentId')::uuid AS consignment_id, 0 AS seq, t.id AS trip_id,
      t.haulier_customer_id AS haulier_id, t.haulier_name,
      (t.charges->'haulier'->>'amountCzk')::numeric AS est_czk, r.real_czk, r.invoice_number
    FROM trucking_trip t
    LEFT JOIN LATERAL (
      ${realLine(sql`li.company_id = t.company_id AND li.target_kind = 'TRIP' AND li.target_id = t.id`, sql`jsonb_build_object('currency', t.charges->'haulier'->>'currency', 'total', t.charges->'haulier'->'amount', 'totalCzk', t.charges->'haulier'->'amountCzk')`)}
    ) r ON true
    WHERE t.company_id = ${companyId} AND t.deleted_at IS NULL AND t.kind = 'FTL' AND t.cancelled_at IS NOT NULL
      AND t.charges->>'kind' = 'CANCELLED' AND jsonb_typeof(t.charges->'haulier') = 'object'
      AND t.charges->>'consignmentId' IN (SELECT ids.id::text FROM (${consignmentIds}) AS ids(id))`;
}
