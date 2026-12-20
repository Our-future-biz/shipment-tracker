import { sql, type SQL } from "drizzle-orm";
import { runConsignments, type AccrualSource, type RunConsignment } from "../lib/monthEnd";
import type { TripCharges, TripExtra } from "../lib/tripCharges";
import type { PriceSnapshot } from "../interfaces/interfaces";
import { db } from "../db/db";
import { legCostParts } from "./legCost.sql";
import type { ChargeableFactors, MarginFloor, TariffScope } from "../interfaces/interfaces";
import type {
  CancelledCharges,
  DeliveredGroup,
  ExceptionGroup,
  FailedReasonGroup,
  HaulierAmount,
  HaulierCost,
  HaulierPerf,
  InternalGroup,
  MarginGroup,
  PodOpen,
  PodPair,
  ReportPeriod,
  TrendWeek,
} from "../lib/reportCalc";

// Read-only grouped queries of the Trucking Reports (Phase 7). Every query counts and sums in
// the database over the period's rows of one company and returns one row per group, never a row
// per consignment; lib/reportCalc.ts turns the groups into the KPIs. Days are Prague days.
//
// The consignments delivered in the period (the `delivered` CTE) carry what every KPI reads:
//   promised   the final promised date: FTL the planned-pick-up one, LTL only once the gate-in
//              made it final (promised_final)
//   cost_czk   the haulier cost: per part (legCost.sql: each live leg, and a cancelled full truck whose
//              cancellation charge the booking pays) the real amount of the approved haulier invoice line,
//              else the estimate - what the haulier is paid (its price, a return's charge and the extras),
//              less the claims accepted against it; without any priced part the estimate from pricing
//              (est_buy_czk). lib/haulierCost.ts adds the parts up the same way per consignment.
//   sell_czk   the booking's sell, what its customer is charged on its trips (a cancellation or a
//              return to the sender, lib/tripCharges) and - a Road booking - for its delivery exceptions
//              (exc_czk: CHARGE_CUSTOMER, EUR at the delivery day's ČNB rate from ReportScope.eurRates; an
//              internal booking's are in the internal ledger); none while the booking has no sell.
//              base_sell_czk is it without the exceptions (the department result adds those apart)
//   haulier    the haulier of the last leg (who delivered it)

const TZ = "Europe/Prague";

const n = (v: unknown) => Number(v ?? 0);
const s = (v: unknown) => (v == null ? null : String(v));

/** The instant a Prague day starts. */
const dayStart = (day: string) => sql`((${day}::date)::timestamp AT TIME ZONE ${TZ})`;
/** The instant after a Prague day ends. */
const dayEnd = (day: string) => sql`(((${day}::date) + 1)::timestamp AT TIME ZONE ${TZ})`;
const inPeriod = (column: SQL, p: ReportPeriod) => sql`${column} >= ${dayStart(p.from)} AND ${column} < ${dayEnd(p.to)}`;
const pragueDay = (column: SQL) => sql`((${column} AT TIME ZONE ${TZ})::date)::text`;

/**
 * Delivered on time: by the promised day, and on that day by the Express hour when one was promised
 * (Owl Council 3, R5 · S2: "by 10:00" delivered at 16:00 is late). `day` / `time` name the columns of the
 * promise it is measured against.
 */
const onTimeBy = (day: string, time: string) =>
  sql.raw(`(delivered_day < ${day} OR (delivered_day = ${day} AND (${time} IS NULL OR (delivered_at AT TIME ZONE '${TZ}')::time <= ${time}::time)))`);
/** Against the first promise: the department's and the customer's figure (D11). */
const ON_TIME = onTimeBy("promised", "promised_time");
/** Against the promise as last agreed (Test Council S9-Q1 (c)): shown beside the first. */
const ON_TIME_LAST = onTimeBy("promised_last", "promised_last_time");
/** Against what the haulier's own order said (Test Council S9-02). */
const ON_TIME_OWN = onTimeBy("own_promised", "own_promised_time");

/** The claims accepted against trips and partner deliveries (by id, in the price's currency) as the cost SQL reads them. */
const acceptedJson = (accepted: Record<string, number> | undefined) => sql`${JSON.stringify(accepted ?? {})}::jsonb`;

/** The CTEs dc (the delivered consignments), p (their leg cost parts) and d (one row each, with cost and haulier). */
function deliveredCtes(companyId: string, p: ReportPeriod, f: ChargeableFactors, floor: MarginFloor, accepted?: Record<string, number>, eurRates?: Record<string, number>): SQL {
  return sql`
    WITH dc AS (
      SELECT c.id, c.company_id, c.scope, coalesce(c.service_level, '') AS service_level, c.internal, c.customer_id, c.customer_name,
        coalesce(c.pickup->>'postcode', '') AS from_pc, coalesce(c.delivery->>'postcode', '') AS to_pc,
        (c.delivered_at AT TIME ZONE ${TZ})::date AS delivered_day, c.delivered_at, c.pod_received_at,
        -- Measured against the first promise (Owl Council 3, M4 · H10, D11): a moved pick-up makes no new one.
        CASE WHEN c.scope = 'LTL' AND NOT c.promised_final THEN NULL ELSE coalesce(c.first_promised_date, c.promised_date) END AS promised,
        CASE WHEN c.first_promised_date IS NOT NULL THEN c.first_promised_time ELSE c.promised_time END AS promised_time,
        -- The promise as it stands after every agreed move (Test Council S9-Q1 (c), S9-02).
        CASE WHEN c.scope = 'LTL' AND NOT c.promised_final THEN NULL ELSE c.promised_date END AS promised_last, c.promised_time AS promised_last_time,
        -- A delivery time the haulier typed with its POD counts on its scorecard once our team checked that POD (Test Council S9-Q3 (b)).
        -- IS NOT DISTINCT FROM: a delivery with no POD source (our own stamp) must read false, not NULL, or it is measured nowhere.
        (c.pod_source IS NOT DISTINCT FROM 'HAULIER' AND c.pod_checked_at IS NULL) AS haulier_time_unchecked,
        CASE WHEN c.sell_czk IS NULL THEN NULL ELSE c.sell_czk + coalesce((
          SELECT sum((t.charges->'customer'->>'amountCzk')::numeric) FROM trucking_trip t
          WHERE t.company_id = c.company_id AND t.deleted_at IS NULL AND t.kind = 'FTL'
            AND t.charges->>'consignmentId' = c.id::text AND jsonb_typeof(t.charges->'customer') = 'object'), 0) END AS base_sell_czk,
        CASE WHEN c.internal THEN 0 ELSE coalesce((
          SELECT sum(CASE WHEN e.currency = 'CZK' THEN e.amount ELSE e.amount * (${JSON.stringify(eurRates ?? {})}::jsonb ->> ${pragueDay(sql`c.delivered_at`)})::numeric END)
          FROM trucking_exception e
          WHERE e.company_id = c.company_id AND e.consignment_id = c.id AND e.deleted_at IS NULL AND e.decision = 'CHARGE_CUSTOMER'), 0) END AS exc_czk,
        c.est_buy_czk,
        coalesce(nullif(c.chargeable_kg, 0), greatest(
          coalesce((c.load->>'weightKg')::numeric, 0),
          coalesce((c.load->>'ldm')::numeric, 0) * ${f.kgPerLdm},
          coalesce((c.load->>'cbm')::numeric, 0) * ${f.kgPerCbm},
          coalesce((c.load->>'palletPlaces')::numeric, 0) * ${f.kgPerPalletPlace})) AS kg,
        coalesce((c.load->>'palletPlaces')::numeric, 0) AS pallets,
        (coalesce((c.delivery->>'avizaceRequired')::boolean, false) OR coalesce((c.load->>'b2c')::boolean, false)) AS avizace_needed,
        (c.avizace IS NOT NULL AND (c.avizace->>'at')::timestamptz <= c.delivered_at) AS avizace_before,
        -- Goods returned to the sender after loading (Test Council S11-13): the "delivered" stamp is the return's, days after
        -- the promise. Not a first-attempt delivery, and - the consignee refused - not measured against the promise, as a
        -- failed delivery the customer caused is not.
        (c.returned IS NOT NULL OR EXISTS (SELECT 1 FROM trucking_exception e WHERE e.consignment_id = c.id AND e.deleted_at IS NULL AND e.kind = 'FAILED_DELIVERY')) AS failed,
        (c.returned IS NOT NULL OR EXISTS (SELECT 1 FROM trucking_exception e WHERE e.consignment_id = c.id AND e.deleted_at IS NULL AND e.kind = 'FAILED_DELIVERY' AND e.cause = 'CUSTOMER')) AS customer_failed
      FROM trucking_consignment c
      WHERE c.company_id = ${companyId} AND c.deleted_at IS NULL AND c.cancelled_at IS NULL AND ${inPeriod(sql`c.delivered_at`, p)}
    ),
    p AS (${legCostParts(companyId, sql`SELECT id FROM dc`, acceptedJson(accepted))}),
    cost AS (
      SELECT consignment_id, sum(coalesce(real_czk, est_czk)) AS cost_czk, bool_and(real_czk IS NOT NULL) AS all_real
      FROM p WHERE coalesce(real_czk, est_czk) IS NOT NULL GROUP BY consignment_id
    ),
    last_leg AS (
      SELECT DISTINCT ON (consignment_id) consignment_id, haulier_id, haulier_name, trip_id FROM p ORDER BY consignment_id, seq DESC
    ),
    d0 AS (
      SELECT dc.*, CASE WHEN dc.base_sell_czk IS NULL THEN NULL ELSE dc.base_sell_czk + dc.exc_czk END AS sell_czk,
        coalesce(cost.cost_czk, dc.est_buy_czk) AS cost_czk, coalesce(cost.all_real, false) AS cost_real,
        last_leg.haulier_id, last_leg.haulier_name, last_leg.trip_id AS last_trip_id
      FROM dc LEFT JOIN cost ON cost.consignment_id = dc.id LEFT JOIN last_leg ON last_leg.consignment_id = dc.id
    ),
    d AS (
      SELECT d0.*,
        (d0.sell_czk IS NOT NULL AND d0.cost_czk IS NOT NULL AND (
          (d0.sell_czk > 0 AND (d0.sell_czk - d0.cost_czk) / d0.sell_czk * 100 < ${floor.percent}) OR (d0.sell_czk - d0.cost_czk) < ${floor.minAmountCzk})) AS below_floor
      FROM d0
    )`;
}

/**
 * One row per Road consignment cancelled in the period (by the Prague day it was cancelled) with something charged for it
 * all the same: sell what the customer is charged - for its cancelled full trucks and its delivery exceptions (exc_czk,
 * EUR at the cancellation day's ČNB rate; TRC-2870) - cost what the hauliers of those trucks are, real where invoiced
 * (TRC-2923). A cancelled consignment is never in `dc` (delivered, not cancelled), and a delivered one's cancelled
 * trucks are in its own sell and cost (deliveredCtes, legCost.sql), so nothing is counted twice. Shared by the margin
 * tables, the Margin figure, the department result and the weekly trend (cancelledCharges), so they agree. Rows with
 * nothing charged are left out. A booking billed internally is a row too, marked `internal`: the margin tables, the
 * Margin figure and the trend leave it out, as they leave out a delivered one, and the department result counts what
 * its hauliers charge, as it counts a delivered one's haulier cost (and the booking's Money card shows it as buy).
 */
function cancelledCharged(companyId: string, p: ReportPeriod, eurRates?: Record<string, number>): SQL {
  const ids = sql`SELECT c.id FROM trucking_consignment c
    WHERE c.company_id = ${companyId} AND c.deleted_at IS NULL AND c.cancelled_at IS NOT NULL AND ${inPeriod(sql`c.cancelled_at`, p)}`;
  return sql`
    SELECT * FROM (
      SELECT c.customer_id, c.customer_name, coalesce(c.pickup->>'postcode', '') AS from_pc, coalesce(c.delivery->>'postcode', '') AS to_pc, c.internal,
        coalesce(c.service_level, '') AS service_level, ${pragueDay(sql`c.cancelled_at`)} AS cancelled_day,
        coalesce(trucks.sell_czk, 0) + coalesce(exc.czk, 0) AS sell_czk, coalesce(exc.czk, 0) AS exc_czk, coalesce(cost.czk, 0) AS cost_czk
      FROM trucking_consignment c
      LEFT JOIN LATERAL (
        SELECT sum((t.charges->'customer'->>'amountCzk')::numeric) AS sell_czk FROM trucking_trip t
        WHERE t.company_id = c.company_id AND t.deleted_at IS NULL AND t.kind = 'FTL' AND t.cancelled_at IS NOT NULL
          AND t.charges->>'kind' = 'CANCELLED' AND t.charges->>'consignmentId' = c.id::text AND jsonb_typeof(t.charges->'customer') = 'object'
      ) trucks ON true
      LEFT JOIN LATERAL (
        SELECT sum(CASE WHEN e.currency = 'CZK' THEN e.amount ELSE e.amount * (${JSON.stringify(eurRates ?? {})}::jsonb ->> ${pragueDay(sql`c.cancelled_at`)})::numeric END) AS czk
        FROM trucking_exception e
        WHERE e.company_id = c.company_id AND e.consignment_id = c.id AND e.deleted_at IS NULL AND e.decision = 'CHARGE_CUSTOMER'
      ) exc ON true
      LEFT JOIN (
        -- Its cancelled full trucks only (no leg): the legs of a cancelled booking are not driven.
        SELECT consignment_id, sum(coalesce(real_czk, est_czk)) AS czk FROM (${legCostParts(companyId, ids)}) parts WHERE leg_id IS NULL GROUP BY consignment_id
      ) cost ON cost.consignment_id = c.id
      WHERE c.id IN (${ids})
    ) charged WHERE sell_czk <> 0 OR cost_czk <> 0`;
}

/** The rows of a query (drizzle on node-postgres returns { rows }). */
async function rows(query: SQL): Promise<Record<string, unknown>[]> {
  return (await db.execute<Record<string, unknown>>(query)).rows;
}

export interface ReportScope {
  companyId: string;
  period: ReportPeriod;
  factors: ChargeableFactors;
  floor: MarginFloor;
  /** The claims accepted against the period's trips and partner deliveries, by id, in the price's currency (claimTargets) */
  acceptedClaims?: Record<string, number>;
  /** The ČNB EUR rate of each delivery day an EUR exception charged to a customer is from (chargedExceptions); a day without one leaves it out */
  eurRates?: Record<string, number>;
}

/** At most this many consignments are listed as "PODs still out" at a month-end (Test Council S11-11). */
export const PODS_OUT_MAX = 500;

class ReportsRepository {
  /** Delivered consignments per scope × service level × internal (on time, first attempt, avizace, cost, margin, sell). */
  async deliveredGroups(q: ReportScope): Promise<DeliveredGroup[]> {
    const out = await rows(sql`${deliveredCtes(q.companyId, q.period, q.factors, q.floor, q.acceptedClaims, q.eurRates)}
      SELECT scope, service_level, internal,
        count(*) AS delivered,
        count(*) FILTER (WHERE customer_failed) AS customer_failed,
        count(*) FILTER (WHERE NOT customer_failed AND promised IS NULL) AS no_promise,
        count(*) FILTER (WHERE NOT customer_failed AND promised IS NOT NULL AND ${ON_TIME}) AS on_time,
        count(*) FILTER (WHERE NOT customer_failed AND promised IS NOT NULL AND promised_last IS NOT NULL AND ${ON_TIME_LAST}) AS on_time_last,
        count(*) FILTER (WHERE failed) AS failed,
        count(*) FILTER (WHERE avizace_needed) AS avizace_needed,
        count(*) FILTER (WHERE avizace_needed AND avizace_before) AS avizace_before,
        count(*) FILTER (WHERE cost_czk IS NOT NULL) AS costed,
        count(*) FILTER (WHERE cost_real) AS cost_real,
        sum(cost_czk) AS cost_czk,
        sum(kg) FILTER (WHERE cost_czk IS NOT NULL) AS cost_kg,
        sum(pallets) FILTER (WHERE cost_czk IS NOT NULL) AS pallets,
        sum(cost_czk) FILTER (WHERE pallets > 0) AS pallet_cost_czk,
        count(*) FILTER (WHERE sell_czk IS NOT NULL AND cost_czk IS NOT NULL) AS margined,
        sum(sell_czk) FILTER (WHERE cost_czk IS NOT NULL) AS margin_sell_czk,
        sum(cost_czk) FILTER (WHERE sell_czk IS NOT NULL) AS margin_buy_czk,
        count(*) FILTER (WHERE below_floor) AS below_floor,
        -- Without the exceptions charged: the department result counts those apart (chargedExceptions).
        sum(base_sell_czk) AS sell_czk
      FROM d GROUP BY scope, service_level, internal`);
    return out.map((r) => ({
      scope: r.scope as "FTL" | "LTL",
      serviceLevel: String(r.service_level ?? ""),
      internal: r.internal === true,
      delivered: n(r.delivered),
      customerFailed: n(r.customer_failed),
      noPromise: n(r.no_promise),
      onTime: n(r.on_time),
      onTimeLast: n(r.on_time_last),
      failed: n(r.failed),
      avizaceNeeded: n(r.avizace_needed),
      avizaceBefore: n(r.avizace_before),
      costed: n(r.costed),
      costReal: n(r.cost_real),
      costCzk: n(r.cost_czk),
      costKg: n(r.cost_kg),
      pallets: n(r.pallets),
      palletCostCzk: n(r.pallet_cost_czk),
      margined: n(r.margined),
      marginSellCzk: n(r.margin_sell_czk),
      marginBuyCzk: n(r.margin_buy_czk),
      belowFloor: n(r.below_floor),
      sellCzk: n(r.sell_czk),
    }));
  }

  /**
   * The trips and partner deliveries of the period's delivered consignments that a delivery exception claims against
   * (CLAIM_HAULIER): what the claims files are asked about, so an accepted claim is taken off their estimate.
   */
  async claimTargets(q: ReportScope): Promise<{ kind: "TRIP" | "PARTNER_LEG"; id: string }[]> {
    const out = await rows(sql`${deliveredCtes(q.companyId, q.period, q.factors, q.floor)}
      SELECT DISTINCT e.claim_target_kind AS kind, e.claim_target_id::text AS id FROM trucking_exception e
      WHERE e.company_id = ${q.companyId} AND e.deleted_at IS NULL AND e.decision = 'CLAIM_HAULIER' AND e.claim_target_id IS NOT NULL
        AND ((e.claim_target_kind = 'TRIP' AND e.claim_target_id IN (SELECT trip_id FROM p WHERE trip_id IS NOT NULL))
          OR (e.claim_target_kind = 'PARTNER_LEG' AND e.claim_target_id IN (SELECT leg_id FROM p WHERE trip_id IS NULL)))`);
    return out.map((r) => ({ kind: r.kind === "PARTNER_LEG" ? "PARTNER_LEG" : "TRIP", id: String(r.id) }));
  }

  /**
   * Road consignments with a sell and a cost, per customer, per lane (pick-up → delivery postcode) and per service level:
   * the delivered ones, and the cancelled ones with cancellation charges recorded on their full trucks, by the day they
   * were cancelled - sell what the customer is charged, cost what the haulier is (TRC-2923; never below the floor).
   */
  async marginGroups(q: ReportScope): Promise<MarginGroup[]> {
    const out = await rows(sql`${deliveredCtes(q.companyId, q.period, q.factors, q.floor, q.acceptedClaims, q.eurRates)},
      cx AS (${cancelledCharged(q.companyId, q.period, q.eurRates)}),
      m AS (
        SELECT customer_id, customer_name, from_pc, to_pc, service_level, sell_czk, cost_czk, below_floor FROM d
        WHERE NOT internal AND sell_czk IS NOT NULL AND cost_czk IS NOT NULL
        UNION ALL
        SELECT customer_id, customer_name, from_pc, to_pc, service_level, sell_czk, cost_czk, false FROM cx WHERE NOT internal
      )
      SELECT 'customer' AS dim, customer_id::text AS key, max(customer_name) AS label, count(*) AS consignments,
        sum(sell_czk) AS sell_czk, sum(cost_czk) AS buy_czk, count(*) FILTER (WHERE below_floor) AS below_floor
      FROM m GROUP BY customer_id
      UNION ALL
      SELECT 'lane', from_pc || '>' || to_pc, '', count(*), sum(sell_czk), sum(cost_czk), count(*) FILTER (WHERE below_floor)
      FROM m GROUP BY from_pc, to_pc
      UNION ALL
      SELECT 'serviceLevel', service_level, '', count(*), sum(sell_czk), sum(cost_czk), count(*) FILTER (WHERE below_floor)
      FROM m GROUP BY service_level`);
    return out.map((r) => ({
      dim: r.dim as MarginGroup["dim"],
      key: String(r.key ?? ""),
      label: String(r.label ?? ""),
      consignments: n(r.consignments),
      sellCzk: n(r.sell_czk),
      buyCzk: n(r.buy_czk),
      belowFloor: n(r.below_floor),
    }));
  }

  /**
   * The cancellation charges of the consignments cancelled in the period (cancelledCharged), per week (Monday, Prague)
   * of the day they were cancelled, Road and internal apart: the department result adds the Road ones to its sell and
   * every haulier charge to its haulier cost, the weekly trend the Road ones to its week's, as the margin tables count
   * them (TRC-2923).
   */
  async cancelledCharges(q: Pick<ReportScope, "companyId" | "period" | "eurRates">): Promise<CancelledCharges[]> {
    const out = await rows(sql`
      SELECT (date_trunc('week', cancelled_day::date))::date::text AS week, internal, count(*) AS consignments, sum(sell_czk) AS sell_czk, sum(exc_czk) AS exc_czk, sum(cost_czk) AS cost_czk
      FROM (${cancelledCharged(q.companyId, q.period, q.eurRates)}) cx GROUP BY 1, 2 ORDER BY 1, 2`);
    return out.map((r) => ({
      week: String(r.week),
      internal: r.internal === true,
      consignments: n(r.consignments),
      sellCzk: n(r.sell_czk),
      exceptionsCzk: n(r.exc_czk),
      costCzk: n(r.cost_czk),
    }));
  }

  /** Delivered day → POD day of the period's delivered consignments that have their POD, per delivering haulier. */
  async podPairs(q: ReportScope): Promise<PodPair[]> {
    const out = await rows(sql`${deliveredCtes(q.companyId, q.period, q.factors, q.floor, q.acceptedClaims, q.eurRates)}
      SELECT delivered_day::text AS delivered_day, ${pragueDay(sql`pod_received_at`)} AS pod_day, haulier_id::text AS haulier_id, count(*) AS n
      FROM d WHERE pod_received_at IS NOT NULL GROUP BY 1, 2, 3`);
    return out.map((r) => ({ deliveredDay: String(r.delivered_day), podDay: String(r.pod_day), haulierId: s(r.haulier_id), n: n(r.n) }));
  }

  /**
   * On time and first attempt of the period's delivered consignments, per delivering haulier - on its
   * own leg against its own order (Owl Council 3, M4 · H10): a delivery run's haulier by the run's
   * day (a late line haul is not its fault); an FTL haulier by the unload-by its own order said - the
   * one its last order printed, kept on the order's copy at each send, else the consignment's promise as
   * it stands (a change after sending asks for the order to be sent again). Never by the customer's first
   * promise, which its order may never have said (Test Council S9-02): a customer's later day, a rescue
   * truck after a swap. A delivery time the haulier typed with its POD is measured once we checked
   * that POD (Test Council S9-Q3 (b)).
   */
  async haulierPerf(q: ReportScope): Promise<HaulierPerf[]> {
    const out = await rows(sql`${deliveredCtes(q.companyId, q.period, q.factors, q.floor, q.acceptedClaims, q.eurRates)}
      , own AS (
        SELECT d.*, t.kind AS last_trip_kind, t.planned_pickup_date AS last_trip_day,
          coalesce((t.order_copies -> -1 ->> 'unloadBy')::date, d.promised_last) AS own_promised,
          CASE WHEN (t.order_copies -> -1 ->> 'unloadBy') IS NOT NULL THEN t.order_copies -> -1 ->> 'unloadByTime' ELSE d.promised_last_time END AS own_promised_time
        FROM d LEFT JOIN trucking_trip t ON t.id = d.last_trip_id
      )
      SELECT haulier_id::text AS haulier_id, max(haulier_name) AS haulier_name, count(*) AS delivered,
        count(*) FILTER (WHERE NOT customer_failed AND NOT haulier_time_unchecked AND (last_trip_kind = 'DELIVERY_RUN' OR own_promised IS NOT NULL)) AS measured,
        count(*) FILTER (WHERE NOT customer_failed AND NOT haulier_time_unchecked AND CASE WHEN last_trip_kind = 'DELIVERY_RUN' THEN delivered_day <= last_trip_day ELSE own_promised IS NOT NULL AND ${ON_TIME_OWN} END) AS on_time,
        count(*) FILTER (WHERE failed) AS failed
      FROM own WHERE haulier_id IS NOT NULL GROUP BY haulier_id`);
    return out.map((r) => ({
      haulierId: String(r.haulier_id),
      haulierName: s(r.haulier_name),
      delivered: n(r.delivered),
      measured: n(r.measured),
      onTime: n(r.on_time),
      failed: n(r.failed),
    }));
  }

  /** Each haulier's cost parts of the period's delivered consignments: trips, partner deliveries, consignments, cost and their kg. */
  async haulierCosts(q: ReportScope): Promise<HaulierCost[]> {
    const out = await rows(sql`${deliveredCtes(q.companyId, q.period, q.factors, q.floor, q.acceptedClaims, q.eurRates)},
      hc AS (
        SELECT p.haulier_id, p.consignment_id, max(p.haulier_name) AS haulier_name, sum(coalesce(p.real_czk, p.est_czk)) AS cost_czk,
          array_agg(DISTINCT p.trip_id) FILTER (WHERE p.trip_id IS NOT NULL) AS trips,
          array_agg(DISTINCT p.leg_id) FILTER (WHERE p.trip_id IS NULL) AS partner_legs
        FROM p WHERE p.haulier_id IS NOT NULL GROUP BY p.haulier_id, p.consignment_id
      )
      SELECT hc.haulier_id::text AS haulier_id, max(hc.haulier_name) AS haulier_name,
        (SELECT count(DISTINCT x) FROM hc h2, unnest(h2.trips) AS x WHERE h2.haulier_id = hc.haulier_id) AS trips,
        (SELECT count(DISTINCT x) FROM hc h2, unnest(h2.partner_legs) AS x WHERE h2.haulier_id = hc.haulier_id) AS partner_legs,
        count(*) AS consignments, sum(hc.cost_czk) AS cost_czk, sum(dc.kg) FILTER (WHERE hc.cost_czk IS NOT NULL) AS cost_kg
      FROM hc JOIN dc ON dc.id = hc.consignment_id GROUP BY hc.haulier_id`);
    return out.map((r) => ({
      haulierId: String(r.haulier_id),
      haulierName: s(r.haulier_name),
      trips: n(r.trips),
      partnerLegs: n(r.partner_legs),
      consignments: n(r.consignments),
      costCzk: n(r.cost_czk),
      costKg: n(r.cost_kg),
    }));
  }

  /**
   * What each haulier cost on the period's delivered consignments, and the destinations with `least` deliveries or more
   * that one haulier delivered alone (full truck and LTL apart), in one read of the cost parts (Owl Council 4, K32). A
   * destination's haulier is the one of each consignment's delivering leg (last_leg): an LTL consignment's pick-up run
   * and line haul are other hauliers' work, not a second haulier serving that destination.
   */
  async haulierSpend(q: ReportScope, least: number): Promise<{ spend: { haulierId: string; haulierName: string; costCzk: number }[]; lanes: { scope: TariffScope; postcode: string; haulierId: string; haulierName: string; deliveries: number }[] }> {
    const out = await rows(sql`${deliveredCtes(q.companyId, q.period, q.factors, q.floor, q.acceptedClaims, q.eurRates)}
      SELECT 'spend' AS what, haulier_id::text AS haulier_id, max(haulier_name) AS haulier_name, sum(coalesce(real_czk, est_czk)) AS n, '' AS scope, '' AS postcode
      FROM p WHERE haulier_id IS NOT NULL GROUP BY haulier_id HAVING sum(coalesce(real_czk, est_czk)) > 0
      UNION ALL
      SELECT 'lane', min(l.haulier_id::text), max(l.haulier_name), count(DISTINCT dc.id), dc.scope, replace(dc.to_pc, ' ', '')
      FROM last_leg l JOIN dc ON dc.id = l.consignment_id WHERE l.haulier_id IS NOT NULL AND dc.to_pc <> ''
      GROUP BY dc.scope, replace(dc.to_pc, ' ', '') HAVING count(DISTINCT l.haulier_id) = 1 AND count(DISTINCT dc.id) >= ${least}`);
    const of = (what: string) => out.filter((r) => r.what === what);
    const haulier = (r: Record<string, unknown>) => ({ haulierId: String(r.haulier_id), haulierName: s(r.haulier_name) ?? "" });
    return {
      spend: of("spend").map((r) => ({ ...haulier(r), costCzk: n(r.n) })),
      lanes: of("lane").map((r) => ({ ...haulier(r), scope: r.scope as TariffScope, postcode: String(r.postcode), deliveries: n(r.n) })),
    };
  }

  /** Failed-delivery exceptions of the period's delivered consignments, per reason. */
  async failedReasons(q: ReportScope): Promise<FailedReasonGroup[]> {
    const out = await rows(sql`${deliveredCtes(q.companyId, q.period, q.factors, q.floor, q.acceptedClaims, q.eurRates)}
      SELECT coalesce(e.failed_reason, 'OTHER') AS reason, count(*) AS n
      FROM trucking_exception e JOIN dc ON dc.id = e.consignment_id
      WHERE e.deleted_at IS NULL AND e.kind = 'FAILED_DELIVERY' GROUP BY 1`);
    return out.map((r) => ({ reason: String(r.reason), n: n(r.n) }));
  }

  /** Delivered, not cancelled and no POD — now, whenever delivered — per delivered day and delivering haulier. */
  async podOpen(companyId: string): Promise<PodOpen[]> {
    const out = await rows(sql`
      SELECT ${pragueDay(sql`c.delivered_at`)} AS delivered_day, h.haulier_id::text AS haulier_id, h.haulier_name, count(*) AS n
      FROM trucking_consignment c
      LEFT JOIN LATERAL (
        SELECT coalesce(t.haulier_customer_id, l.haulier_customer_id) AS haulier_id, t.haulier_name
        FROM trucking_leg l LEFT JOIN trucking_trip t ON t.id = l.trip_id
        WHERE l.consignment_id = c.id AND l.deleted_at IS NULL ORDER BY l.seq DESC LIMIT 1
      ) h ON true
      WHERE c.company_id = ${companyId} AND c.deleted_at IS NULL AND c.cancelled_at IS NULL AND c.delivered_at IS NOT NULL AND c.pod_received_at IS NULL
      GROUP BY 1, 2, 3`);
    return out.map((r) => ({ deliveredDay: String(r.delivered_day), haulierId: s(r.haulier_id), haulierName: s(r.haulier_name), n: n(r.n) }));
  }

  /** LTL line hauls and delivery runs that departed in the period, each with the LDM and kg of its live legs' consignments. */
  async fillTrips(
    companyId: string,
    period: ReportPeriod,
  ): Promise<{ kind: "LINEHAUL" | "DELIVERY_RUN"; vehicleTypeCode: string | null; ldm: number; kg: number; palletPlaces: number }[]> {
    // The pallet places too: the fill is the fullest of LDM, kg and pallet places (mock council S6-1).
    const out = await rows(sql`
      SELECT t.id, t.kind, t.vehicle_type_code,
        sum(coalesce((c.load->>'ldm')::numeric, 0)) AS ldm, sum(coalesce((c.load->>'weightKg')::numeric, 0)) AS kg,
        sum(coalesce((c.load->>'palletPlaces')::numeric, 0)) AS pallet_places
      FROM trucking_trip t
      LEFT JOIN trucking_leg l ON l.trip_id = t.id AND l.deleted_at IS NULL
      LEFT JOIN trucking_consignment c ON c.id = l.consignment_id AND c.cancelled_at IS NULL AND c.deleted_at IS NULL
      WHERE t.company_id = ${companyId} AND t.deleted_at IS NULL AND t.cancelled_at IS NULL AND t.kind IN ('LINEHAUL', 'DELIVERY_RUN')
        AND ${inPeriod(sql`t.departed_at`, period)}
      GROUP BY t.id, t.kind, t.vehicle_type_code`);
    return out.map((r) => ({ kind: r.kind as "LINEHAUL" | "DELIVERY_RUN", vehicleTypeCode: s(r.vehicle_type_code), ldm: n(r.ldm), kg: n(r.kg), palletPlaces: n(r.pallet_places) }));
  }

  /** Delivery exceptions created in the period, per kind and decision. */
  async exceptionGroups(companyId: string, period: ReportPeriod): Promise<ExceptionGroup[]> {
    const out = await rows(sql`
      SELECT kind, decision, count(*) AS n FROM trucking_exception
      WHERE company_id = ${companyId} AND deleted_at IS NULL AND ${inPeriod(sql`created_at`, period)}
      GROUP BY kind, decision`);
    return out.map((r) => ({ kind: String(r.kind), decision: String(r.decision), n: n(r.n) }));
  }

  /** Claims against hauliers (CLAIM_HAULIER exceptions) created in the period, per haulier, currency and day. */
  async claims(companyId: string, period: ReportPeriod): Promise<HaulierAmount[]> {
    const out = await rows(sql`
      SELECT claim_haulier_customer_id::text AS haulier_id, currency, ${pragueDay(sql`created_at`)} AS day, count(*) AS n, sum(coalesce(amount, 0)) AS amount
      FROM trucking_exception
      WHERE company_id = ${companyId} AND deleted_at IS NULL AND decision = 'CLAIM_HAULIER' AND claim_haulier_customer_id IS NOT NULL
        AND ${inPeriod(sql`created_at`, period)}
      GROUP BY 1, 2, 3`);
    return out.map((r) => ({ haulierId: String(r.haulier_id), currency: String(r.currency), day: String(r.day), n: n(r.n), amount: n(r.amount) }));
  }

  /**
   * Delivery exceptions charged to the customer (CHARGE_CUSTOMER) of Road consignments delivered in
   * the period, and of those cancelled in it (their job keeps the charge, TRC-2870), per currency and the day they were
   * delivered or cancelled; an internal job's charge is in the internal ledger.
   */
  async chargedExceptions(companyId: string, period: ReportPeriod): Promise<HaulierAmount[]> {
    const out = await rows(sql`
      SELECT e.currency, ${pragueDay(sql`coalesce(c.cancelled_at, c.delivered_at)`)} AS day, count(*) AS n, sum(coalesce(e.amount, 0)) AS amount
      FROM trucking_exception e JOIN trucking_consignment c ON c.id = e.consignment_id AND c.company_id = e.company_id
      WHERE e.company_id = ${companyId} AND e.deleted_at IS NULL AND e.decision = 'CHARGE_CUSTOMER'
        AND c.deleted_at IS NULL AND NOT c.internal AND ${inPeriod(sql`coalesce(c.cancelled_at, c.delivered_at)`, period)}
      GROUP BY 1, 2`);
    return out.map((r) => ({ haulierId: "", currency: String(r.currency), day: String(r.day), n: n(r.n), amount: n(r.amount) }));
  }

  /**
   * Pick-ups of the period per haulier of the pick-up (an FTL trip, an LTL pick-up run), and how many
   * were picked up by the day its own order said (Owl Council 3, M4 · H10): the day its order is
   * measured by, kept on the order's copy at each send - the first day ordered, unless the customer
   * moved it (Test Council S9-Q3 (c): "we come tomorrow" at the haulier's own wish stays late). A
   * pick-up that only the POD upload stamped, at the delivery's time, says nothing about when the
   * truck loaded and is left out (Test Council S9-03).
   */
  async pickupPerf(companyId: string, period: ReportPeriod): Promise<{ haulierId: string; n: number; onTime: number }[]> {
    const out = await rows(sql`
      SELECT t.haulier_customer_id::text AS haulier_id, count(*) AS n,
        count(*) FILTER (WHERE (c.picked_up_at AT TIME ZONE ${TZ})::date <= coalesce((t.order_copies -> -1 ->> 'measuredLoadOn')::date, t.planned_pickup_date)) AS on_time
      FROM trucking_consignment c
      JOIN trucking_leg l ON l.consignment_id = c.id AND l.deleted_at IS NULL AND l.kind IN ('DIRECT', 'PICKUP') AND l.trip_id IS NOT NULL
      JOIN trucking_trip t ON t.id = l.trip_id AND t.deleted_at IS NULL AND t.cancelled_at IS NULL
      WHERE c.company_id = ${companyId} AND c.deleted_at IS NULL AND c.cancelled_at IS NULL AND ${inPeriod(sql`c.picked_up_at`, period)}
        AND NOT EXISTS (
          SELECT 1 FROM trucking_event ev
          WHERE ev.company_id = c.company_id AND ev.consignment_id = c.id AND ev.kind = 'stamp_set'
            AND ev.payload->'facts'->>'kind' = 'pickedUp' AND ev.payload->'facts'->>'from' = 'POD'
            AND (ev.payload->'changes'->'pickedUp'->>'after')::timestamptz = c.picked_up_at
        )
      GROUP BY 1`);
    return out.map((r) => ({ haulierId: String(r.haulier_id), n: n(r.n), onTime: n(r.on_time) }));
  }

  /**
   * Transport orders sent in the period per haulier (M4 · H10): how many it answered, confirmed and
   * rejected - a rejection stays counted after the order was sent again and confirmed (it is kept on
   * the order's copy, Test Council S9-09) - how many it never answered by the pick-up day (`today`
   * tells which days have passed; Test Council S9-Q2), and the usual hours from the send to the
   * confirmation: the median, so one order sent on Friday evening does not carry the figure.
   */
  async orderAnswers(
    companyId: string,
    period: ReportPeriod,
    today: string,
  ): Promise<{ haulierId: string; sent: number; answered: number; confirmed: number; rejected: number; noAnswer: number; hoursToConfirm: number | null }[]> {
    const out = await rows(sql`
      WITH o AS (
        SELECT t.*, EXISTS (SELECT 1 FROM jsonb_array_elements(t.order_copies) x WHERE x->>'rejectedAt' IS NOT NULL) AS rejected_before,
          -- A confirmation our own change of the order cleared stays an answer it gave (Review 4, B minor 4).
          EXISTS (SELECT 1 FROM jsonb_array_elements(t.order_copies) x WHERE x->>'confirmedAt' IS NOT NULL) AS confirmed_before,
          -- The truck came and loaded (a full truck's goods picked up, an LTL run departed): it is not "never answered",
          -- whether or not anyone pressed Confirm.
          (t.departed_at IS NOT NULL OR EXISTS (
            SELECT 1 FROM trucking_consignment c WHERE c.company_id = t.company_id AND c.trip_id = t.id AND c.picked_up_at IS NOT NULL AND c.deleted_at IS NULL
          )) AS came
        FROM trucking_trip t
        WHERE t.company_id = ${companyId} AND t.deleted_at IS NULL AND t.order_sent_at IS NOT NULL AND ${inPeriod(sql`t.order_sent_at`, period)}
      )
      SELECT haulier_customer_id::text AS haulier_id, count(*) AS sent,
        count(*) FILTER (WHERE confirmed_at IS NOT NULL OR rejected_at IS NOT NULL OR rejected_before OR confirmed_before) AS answered,
        count(*) FILTER (WHERE confirmed_at IS NOT NULL OR confirmed_before) AS confirmed,
        count(*) FILTER (WHERE (confirmed_at IS NULL AND rejected_at IS NOT NULL) OR rejected_before) AS rejected,
        count(*) FILTER (WHERE confirmed_at IS NULL AND rejected_at IS NULL AND NOT rejected_before AND NOT confirmed_before AND NOT came AND planned_pickup_date < ${today}::date
          AND (cancelled_at IS NULL OR (cancelled_at AT TIME ZONE ${TZ})::date >= planned_pickup_date)) AS no_answer,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM confirmed_at - order_sent_at) / 3600) FILTER (WHERE confirmed_at IS NOT NULL AND confirmed_at >= order_sent_at) AS hours
      FROM o GROUP BY 1`);
    return out.map((r) => ({
      haulierId: String(r.haulier_id),
      sent: n(r.sent),
      answered: n(r.answered),
      confirmed: n(r.confirmed),
      rejected: n(r.rejected),
      noAnswer: n(r.no_answer),
      hoursToConfirm: r.hours === null || r.hours === undefined ? null : Number(r.hours),
    }));
  }

  /**
   * "Haulier did not come" raised in the period, per haulier that did not come (M4 · H10): one per truck
   * that did not come - a pick-up run missed is one no-show, not one per consignment on it - and only
   * while its cause stays the haulier's: a manager who decides it was ours or the customer's takes it off
   * the haulier's record (Test Council S9-08).
   */
  async noShows(companyId: string, period: ReportPeriod): Promise<{ haulierId: string; n: number }[]> {
    const out = await rows(sql`
      SELECT haulier_customer_id::text AS haulier_id, count(DISTINCT coalesce(trip_id, id)) AS n FROM trucking_exception
      WHERE company_id = ${companyId} AND deleted_at IS NULL AND kind = 'NO_SHOW' AND cause = 'HAULIER' AND haulier_customer_id IS NOT NULL
        AND ${inPeriod(sql`created_at`, period)}
      GROUP BY 1`);
    return out.map((r) => ({ haulierId: String(r.haulier_id), n: n(r.n) }));
  }

  /**
   * Trips cancelled or swapped in the period because the haulier let us down (cause HAULIER), per haulier.
   * A trip with a "did not come" on it is counted there, not here too: one event, one failure (Test Council S9-10).
   */
  async takenOff(companyId: string, period: ReportPeriod): Promise<{ haulierId: string; n: number }[]> {
    const out = await rows(sql`
      SELECT t.haulier_customer_id::text AS haulier_id, count(*) AS n FROM trucking_trip t
      WHERE t.company_id = ${companyId} AND t.deleted_at IS NULL AND t.cancel_cause = 'HAULIER' AND ${inPeriod(sql`t.cancelled_at`, period)}
        AND NOT EXISTS (
          SELECT 1 FROM trucking_exception e
          WHERE e.company_id = t.company_id AND e.trip_id = t.id AND e.kind = 'NO_SHOW' AND e.cause = 'HAULIER' AND e.deleted_at IS NULL
        )
      GROUP BY 1`);
    return out.map((r) => ({ haulierId: String(r.haulier_id), n: n(r.n) }));
  }

  /** Invoices blocked now, per haulier. */
  async invoicesBlocked(companyId: string): Promise<{ haulierId: string; n: number }[]> {
    const out = await rows(sql`
      SELECT haulier_customer_id::text AS haulier_id, count(*) AS n FROM trucking_haulier_invoice
      WHERE company_id = ${companyId} AND deleted_at IS NULL AND status = 'BLOCKED' AND kind = 'INVOICE' GROUP BY 1`);
    return out.map((r) => ({ haulierId: String(r.haulier_id), n: n(r.n) }));
  }

  /** Σ |difference| of the invoices approved in the period, per haulier, currency and issue date. */
  async invoiceDifferences(companyId: string, period: ReportPeriod): Promise<HaulierAmount[]> {
    const out = await rows(sql`
      SELECT haulier_customer_id::text AS haulier_id, currency, issue_date::text AS day, count(*) AS n, sum(abs(difference)) AS amount
      FROM trucking_haulier_invoice
      WHERE company_id = ${companyId} AND deleted_at IS NULL AND status = 'APPROVED' AND kind = 'INVOICE' AND ${inPeriod(sql`approved_at`, period)}
      GROUP BY 1, 2, 3`);
    return out.map((r) => ({ haulierId: String(r.haulier_id), currency: String(r.currency), day: String(r.day), n: n(r.n), amount: n(r.amount) }));
  }

  /**
   * Internal charges per receiving department: charges (and exception charges) whose consignment
   * was delivered in the period, adjustments by the day they were written.
   */
  async internalGroups(companyId: string, period: ReportPeriod): Promise<InternalGroup[]> {
    const out = await rows(sql`
      SELECT department, sum(amount) AS amount, count(DISTINCT consignment_id) FILTER (WHERE kind <> 'ADJUSTMENT') AS consignments
      FROM trucking_internal_charge
      WHERE company_id = ${companyId}
        AND ((kind <> 'ADJUSTMENT' AND ${inPeriod(sql`delivered_at`, period)}) OR (kind = 'ADJUSTMENT' AND ${inPeriod(sql`created_at`, period)}))
      GROUP BY department`);
    return out.map((r) => ({ department: String(r.department), amountCzk: n(r.amount), consignments: n(r.consignments) }));
  }

  /**
   * Consignments still open (not ready to bill, not cancelled) priced with one of these tariff
   * versions: their sell, their trips' or partner deliveries' buy, or an internal charge.
   */
  // ---- month-end (Owl Council 3, F1 · M6) --------------------------------------------------------

  /**
   * What the hauliers' costs are not in the books for yet, done by the end of `monthEnd` (a Prague day): full
   * trucks delivered, full trucks cancelled with a cancellation charge (by the day they were cancelled), LTL
   * pick-up runs, line hauls and delivery runs done (D6), partner deliveries delivered. One row each; the price is
   * worked out by the caller (lib/monthEnd). An LTL run carries several bookings: its row names them, and is internal
   * only when every one of them is billed internally.
   *
   * "In the books" is an APPROVED haulier invoice that went to Pohoda (Test Council S11-03): a trip used to drop
   * out as soon as an invoice was typed in, while only approved ones are exported - so one held for the VAT check
   * or a second person, or approved after its month's file (S11-04), was in neither the accrual nor the books.
   * Such a trip stays, with its invoice's number, amount and whether it is approved. One done without a price is
   * read too, so the list can say it is not accrued (Owl Council 4).
   */
  async accrualSources(companyId: string, monthEnd: string): Promise<AccrualSource[]> {
    const liveLine = (kind: string, id: SQL) => sql`trucking_haulier_invoice_line li JOIN trucking_haulier_invoice i ON i.id = li.invoice_id
      WHERE li.company_id = ${companyId} AND li.target_kind = ${kind} AND li.target_id = ${id} AND li.live AND NOT li.credit AND i.deleted_at IS NULL AND i.status <> 'REJECTED'`;
    const noInvoice = (kind: string, id: SQL) => sql`NOT EXISTS (SELECT 1 FROM ${liveLine(kind, id)} AND i.status = 'APPROVED' AND i.pohoda_exported_at IS NOT NULL)`;
    const invoiceOf = (kind: string, id: SQL) =>
      sql`(SELECT jsonb_build_object('number', i.invoice_number, 'approved', i.status = 'APPROVED', 'amount', li.invoiced, 'currency', li.currency) FROM ${liveLine(kind, id)} ORDER BY i.created_at DESC LIMIT 1)`;
    // Two reads put together, not one joined by an OR: the trips driven go by the consignment's trip, the cancelled
    // ones by the booking their charge names. With the OR, every trip was compared the slow way.
    const tripOf = (join: SQL, doneAt: SQL, where: SQL) => sql`
      SELECT t.id, t.ref, t.haulier_customer_id, t.haulier_name, t.buy, t.cancelled_at, t.charges, t.extras, ${doneAt} AS done_at,
        c.ref AS consignment_ref, c.job_number, c.shipment_id, c.internal,
        ${invoiceOf("TRIP", sql`t.id`)} AS invoice
      FROM trucking_trip t
      JOIN trucking_consignment c ON c.company_id = t.company_id AND c.deleted_at IS NULL AND ${join}
      WHERE t.company_id = ${companyId} AND t.deleted_at IS NULL AND t.kind = 'FTL' AND ${where}
        AND ${noInvoice("TRIP", sql`t.id`)}`;
    const trips = await rows(sql`
      ${tripOf(sql`c.trip_id = t.id`, sql`c.delivered_at`, sql`t.cancelled_at IS NULL AND c.cancelled_at IS NULL AND c.delivered_at < ${dayEnd(monthEnd)}`)}
      UNION ALL
      -- A cancelled trip is done the day it was cancelled, never by its booking's later delivery on another truck.
      ${tripOf(
        sql`c.id = (t.charges->>'consignmentId')::uuid`,
        sql`t.cancelled_at`,
        sql`t.cancelled_at < ${dayEnd(monthEnd)} AND t.charges->>'kind' = 'CANCELLED' AND jsonb_typeof(t.charges->'haulier') = 'object'`,
      )}`);
    const legs = await rows(sql`
      SELECT l.id, c.ref || ' partner delivery' AS ref, l.haulier_customer_id, l.buy, c.delivered_at AS done_at,
        c.ref AS consignment_ref, c.job_number, c.shipment_id, c.internal,
        ${invoiceOf("PARTNER_LEG", sql`l.id`)} AS invoice
      FROM trucking_leg l JOIN trucking_consignment c ON c.id = l.consignment_id
      WHERE l.company_id = ${companyId} AND l.deleted_at IS NULL AND l.kind = 'DELIVERY' AND l.trip_id IS NULL
        AND l.haulier_customer_id IS NOT NULL AND c.deleted_at IS NULL AND c.cancelled_at IS NULL AND c.delivered_at < ${dayEnd(monthEnd)}
        AND ${noInvoice("PARTNER_LEG", sql`l.id`)}`);
    // LTL runs (D6): their hauliers invoice them as trips too, and Accounts Payable leaves every Trucking cost to this
    // list. Done: a delivery run when its last delivery is delivered; a pick-up run when our warehouse's gate-in has
    // every consignment it picked up (what a haulier invoice of the run waits for, Test Council S6-02 - never the
    // haulier's own "Arrived"); a line haul by its arrival stamp. Cancelled consignments do not count.
    // A run the truck drove is owed also when a delivery failed or its consignments were cancelled on the way (group
    // run 10 Dec: such a run was never accrued): a delivery run with something not delivered, and any run with no
    // consignment left, is done by its own "Arrived" stamp - the truck is back. Without that stamp it is not done.
    const runDone = sql`CASE WHEN t.kind = 'PICKUP_RUN' THEN c.gate_in_at ELSE c.delivered_at END`;
    const runLeg = sql`c.id IS NOT NULL AND l.kind = CASE WHEN t.kind = 'PICKUP_RUN' THEN 'PICKUP' ELSE 'DELIVERY' END`;
    const runs = await rows(sql`
      SELECT r.*, ${invoiceOf("TRIP", sql`r.id`)} AS invoice FROM (
        SELECT t.id, t.ref, t.haulier_customer_id, t.haulier_name, t.buy, t.charges, t.extras,
          CASE WHEN t.kind = 'LINEHAUL' THEN t.arrived_at
            WHEN bool_and(${runDone} IS NOT NULL) FILTER (WHERE ${runLeg}) THEN max(${runDone}) FILTER (WHERE ${runLeg})
            WHEN t.kind = 'DELIVERY_RUN' OR count(*) FILTER (WHERE ${runLeg}) = 0 THEN t.arrived_at
          END AS done_at,
          coalesce(jsonb_agg(DISTINCT jsonb_build_object('ref', c.ref, 'jobNumber', coalesce(c.job_number, ''), 'shipmentId', c.shipment_id, 'internal', c.internal))
            FILTER (WHERE c.id IS NOT NULL), '[]'::jsonb) AS consignments
        FROM trucking_trip t
        LEFT JOIN trucking_leg l ON l.company_id = t.company_id AND l.trip_id = t.id AND l.deleted_at IS NULL
        LEFT JOIN trucking_consignment c ON c.id = l.consignment_id AND c.company_id = l.company_id AND c.deleted_at IS NULL AND c.cancelled_at IS NULL
        WHERE t.company_id = ${companyId} AND t.deleted_at IS NULL AND t.cancelled_at IS NULL
          AND t.kind IN ('PICKUP_RUN', 'LINEHAUL', 'DELIVERY_RUN')
          AND ${noInvoice("TRIP", sql`t.id`)}
        GROUP BY t.id
      ) r
      WHERE r.done_at < ${dayEnd(monthEnd)}`);
    const date = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));
    const invoice = (v: unknown): AccrualSource["invoice"] => {
      const found = (typeof v === "string" ? JSON.parse(v) : v) as { number?: unknown; approved?: unknown; amount?: unknown; currency?: unknown } | null;
      return found ? { number: String(found.number ?? ""), approved: found.approved === true, amount: Number(found.amount), currency: found.currency === "EUR" ? "EUR" : "CZK" } : null;
    };
    return [
      ...trips.map(
        (r): AccrualSource => ({
          kind: "TRIP",
          id: String(r.id),
          ref: String(r.ref),
          haulierId: s(r.haulier_customer_id),
          haulierName: String(r.haulier_name ?? ""),
          buy: (r.buy as PriceSnapshot | null) ?? null,
          cancelledAt: r.cancelled_at ? date(r.cancelled_at) : null,
          charges: (r.charges as TripCharges | null) ?? null,
          extras: (r.extras as TripExtra[] | null) ?? [],
          doneAt: date(r.done_at),
          consignmentRef: String(r.consignment_ref),
          jobNumber: String(r.job_number ?? ""),
          shipmentId: String(r.shipment_id),
          internal: r.internal === true,
          invoice: invoice(r.invoice),
        }),
      ),
      ...runs.map(
        (r): AccrualSource => ({
          kind: "TRIP",
          id: String(r.id),
          ref: String(r.ref),
          haulierId: s(r.haulier_customer_id),
          haulierName: String(r.haulier_name ?? ""),
          buy: (r.buy as PriceSnapshot | null) ?? null,
          cancelledAt: null,
          charges: (r.charges as TripCharges | null) ?? null,
          extras: (r.extras as TripExtra[] | null) ?? [],
          doneAt: date(r.done_at),
          ...runConsignments((typeof r.consignments === "string" ? JSON.parse(r.consignments) : r.consignments) as RunConsignment[]),
          invoice: invoice(r.invoice),
        }),
      ),
      ...legs.map(
        (r): AccrualSource => ({
          kind: "PARTNER_LEG",
          id: String(r.id),
          ref: String(r.ref),
          haulierId: s(r.haulier_customer_id),
          haulierName: "",
          buy: (r.buy as PriceSnapshot | null) ?? null,
          cancelledAt: null,
          charges: null,
          extras: [],
          doneAt: date(r.done_at),
          consignmentRef: String(r.consignment_ref),
          jobNumber: String(r.job_number ?? ""),
          shipmentId: String(r.shipment_id),
          internal: r.internal === true,
          invoice: invoice(r.invoice),
        }),
      ),
    ];
  }

  /**
   * Consignments delivered by the end of `monthEnd` whose POD is not in, or in and not checked by our team yet (Test
   * Council S11-11: since the POD check both stop the job's billing): the job cannot be billed (internal ones keep the
   * month open). At most PODS_OUT_MAX of them; one more is read so a cut list can be said.
   */
  async podsOut(companyId: string, monthEnd: string): Promise<{ id: string; ref: string; jobNumber: string; customerName: string; deliveredOn: string; internal: boolean; podIn: boolean }[]> {
    const out = await rows(sql`
      SELECT c.id, c.ref, c.job_number, c.customer_name, ${pragueDay(sql`c.delivered_at`)} AS delivered_on, c.internal, (c.pod_received_at IS NOT NULL) AS pod_in
      FROM trucking_consignment c
      WHERE c.company_id = ${companyId} AND c.deleted_at IS NULL AND c.cancelled_at IS NULL
        AND c.delivered_at < ${dayEnd(monthEnd)} AND (c.pod_received_at IS NULL OR c.pod_checked_at IS NULL)
      ORDER BY c.delivered_at, c.ref
      LIMIT ${PODS_OUT_MAX + 1}`);
    return out.map((r) => ({
      id: String(r.id),
      ref: String(r.ref),
      jobNumber: String(r.job_number ?? ""),
      customerName: String(r.customer_name ?? ""),
      deliveredOn: String(r.delivered_on),
      internal: r.internal === true,
      podIn: r.pod_in === true,
    }));
  }

  /**
   * Per week (Monday, Prague) of the period: delivered, on time of those promised, and the Road consignments' sell, cost
   * and margin in CZK - an internal one's customer price is never sold, so it is left out as the Margin card leaves it.
   */
  async weeklyTrend(q: ReportScope): Promise<TrendWeek[]> {
    const out = await rows(sql`${deliveredCtes(q.companyId, q.period, q.factors, q.floor, q.acceptedClaims, q.eurRates)}
      SELECT (date_trunc('week', delivered_at AT TIME ZONE ${TZ}))::date::text AS week,
        count(*) AS delivered,
        count(*) FILTER (WHERE NOT customer_failed AND promised IS NOT NULL) AS promised,
        count(*) FILTER (WHERE NOT customer_failed AND promised IS NOT NULL AND ${ON_TIME}) AS on_time,
        coalesce(sum(sell_czk) FILTER (WHERE NOT internal AND sell_czk IS NOT NULL AND cost_czk IS NOT NULL), 0) AS sell_czk,
        coalesce(sum(cost_czk) FILTER (WHERE NOT internal AND sell_czk IS NOT NULL AND cost_czk IS NOT NULL), 0) AS cost_czk,
        count(*) FILTER (WHERE NOT internal AND sell_czk IS NOT NULL AND cost_czk IS NOT NULL) AS margined
      FROM d GROUP BY 1 ORDER BY 1`);
    return out.map((r) => ({ week: String(r.week), delivered: n(r.delivered), promised: n(r.promised), onTime: n(r.on_time), sellCzk: n(r.sell_czk), costCzk: n(r.cost_czk), margined: n(r.margined) }));
  }

  async openConsignmentsPricedWith(companyId: string, versionIds: string[]): Promise<number> {
    if (!versionIds.length) return 0;
    const ids = sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(versionIds)}::jsonb))`;
    const [r] = await rows(sql`
      SELECT count(*) AS n FROM trucking_consignment c
      WHERE c.company_id = ${companyId} AND c.deleted_at IS NULL AND c.status NOT IN ('READY_TO_BILL', 'CANCELLED')
        AND (c.sell->>'tariffVersionId' = ANY(${ids})
          OR EXISTS (SELECT 1 FROM trucking_leg l LEFT JOIN trucking_trip t ON t.id = l.trip_id
                     WHERE l.consignment_id = c.id AND l.deleted_at IS NULL
                       AND (t.buy->>'tariffVersionId' = ANY(${ids}) OR l.buy->>'tariffVersionId' = ANY(${ids})))
          OR EXISTS (SELECT 1 FROM trucking_internal_charge ic WHERE ic.consignment_id = c.id AND ic.tariff_version_id::text = ANY(${ids})))`);
    return n(r?.n);
  }
}

export const reportsRepository = new ReportsRepository();
