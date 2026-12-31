# Service Architecture & Patterns

How the backend in `apps/api` is put together: services, their databases, how they call each other, events, outboxes, transactions and scheduled jobs.

Related: [How Encore Works Here](encore_how_its_working.md), [Code Standards](code_standards_in_encore.md), [Request Flow Layers](request_flow_layers/README.md), [Event Processing](event_processing_patterns.md), [Folder Structure](folder_structure_and_naming.md).

---

## The big picture

```
apps/web (Next, browser)
      │  HTTPS, Authorization: Bearer <token>, X-Acting-Company (superadmin)
      ▼
Encore gateway ── auth handler (lib/auth.handler.ts) ── AuthData { userID, companyID, role, ... }
      │
      ▼
15 Encore services  (auth, customers, shipments, quotes, sales, invoicing, trucking, tariffs,
                     fx, holidays, warehouse, loadingPlanner, automation, bell,
                     extraction)
      │   each: controllers → services → repositories → its own Postgres database
      │         (extraction and bell have none)
      │
      ├── calls each other through ~encore/clients (typed, internal, carries the user)
      ├── publishes and subscribes to Pub/Sub topics
      ├── runs CronJobs
      └── keeps files in object storage buckets
```

Each service is one folder in `apps/api/services/`. All of them use the same layered layout (see [Folder Structure](folder_structure_and_naming.md)). The complete lists of services, databases, topics, subscriptions, cron jobs, outbox tables, buckets, secrets and public endpoints are generated from the code in [Backend Inventory](inventory.md) (`pnpm inventory`). This document explains the patterns and does not repeat those lists.

---

## Layers

Controller → service → repository. The rules are in [Code Standards §1](code_standards_in_encore.md#1-three-layers-controller-service-repository) and [Request Flow Layers](request_flow_layers/README.md). In short:

- A **controller** reads the actor and passes `companyID` (and `userID`/`role`) on.
- A **service** owns the rules, the calls to other services, the events and the transactions.
- A **repository** owns the queries, each one scoped by `company_id`.

---

## A service and its database

`encore.service.ts` declares the service and its guard:

```typescript
// services/holidays/encore.service.ts
import { Service } from "encore.dev/service";
import { warehouseRoleGuard } from "../../lib/warehouseRoleGuard";

// A warehouse account (role "warehouse") works in Warehouse only: lib/warehouseRole.
export default new Service("holidays", { middlewares: [warehouseRoleGuard] });
```

Every service registers `warehouseRoleGuard`. Auth, customers, invoicing, sales and shipments add `badIdGuard` (an id that is not a uuid is answered not found); Warehouse has its own guard instead. See "Service guards" in `rules/encore-ts-standards.md`.

Some services also run start-up code at load: shipments, customers and trucking call `configureAppEnvironment(appMeta().environment)` from `apps/api/lib/appUrl.ts`, and trucking logs when `APP_URL` is unusable. Secrets are not declared here: each one is declared with `secret("...")` in the file that uses it (see [Secrets and Configuration](secrets_environment_management.md)).

Every service except extraction has its own database in `db/db.ts`:

```typescript
// services/shipments/db/db.ts (abridged)
export const DB = new SQLDatabase("shipments", {
  migrations: { path: "migrations", source: "drizzle" },
});

const pool = servicePool(DB.connectionString);   // lib/db/pool.ts: time limits, dropped-connection handling

export const db = drizzle(pool, { schema: { ...shipmentSchema, ...masterJobSchema /* … */ } });

/** A transaction open on the shipments database (what db.transaction hands its callback). */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
```

No service opens another service's database, and there are no foreign keys between databases. Foreign keys are used inside one database (for example `shipment_audit.shipment_id` references `shipment.id`).

---

## Calling another service

Calls go through Encore's generated clients:

```typescript
import { customers, fx, invoicing, shipments } from "~encore/clients";

// services/customers/services/shipmentFinancials.service.ts
const { shipmentIds: own } = await shipments._internalCustomerShipmentIds({ customerId, shipmentIds: [...new Set(shipmentIds)] });
const { jobs, unreadable } = await fx._internalFxJobRatesBatch({ shipmentIds: own });
```

- **Who the call runs as.** Inside a request, Encore passes the caller's `AuthData` on, so the internal endpoint (`expose: false, auth: true`) sees the same user and company. A Pub/Sub handler or a cron has no user. It passes the company: `asCompany(companyId)` from `apps/api/lib/internalCall.ts`, or `{ authData }`.
- **Writes the app makes on a user's behalf** (a gate stamp updating a shipment, a trucking date) are sent as that user, with `appWrite` set (`apps/api/lib/outbox/shipmentUpdateAs.ts`). What the system or a haulier causes (a haulier's stamp or POD, a deleted job's re-settled trips) is sent as the company's service identity, "Trucking (system)" (`apps/api/lib/outbox/serviceIdentity.ts`). "Send again" also uses that identity for failed rows whose user is no longer there.
- **Batching.** Look-ups by many ids are sent in chunks (for example `REFS_CHUNK` in shipments' `partyLinks.service.ts`), not one call per row.
- **What may be imported across services:** another service's `topics.ts` (to subscribe) and its `interfaces/` types. Never its repositories, schemas or `db`.
- **Prefer enriching a response on the server** over making the web app fetch related data itself. For example, `customers` collects a customer's shipment figures from shipments, fx and invoicing in `shipmentFinancials.service.ts`.

---

## Events (Pub/Sub)

Topics are declared in the publishing service's `topics.ts`. All use `deliveryGuarantee: "at-least-once"`, so every subscriber must be idempotent.

Why each topic exists (who subscribes now is in the [inventory](inventory.md#pubsub-topics)):

| Topic | Published by | Why |
|---|---|---|
| `shipment-deleted` | shipments (through its outbox) | services that keep rows for a shipment retire them |
| `shipment-parties-changed` | shipments | the gate record copies the Customer and Customer's PIC |
| `customer-changed` | customers (through its outbox) | rewrite copied customer names |
| `contact-changed` | customers (through its outbox) | rewrite copied contact names |
| `shipment-costs-changed` | invoicing | the shipment's History keeps who changed which cost |
| `master-job-costs-changed` | invoicing | the master job's History keeps who changed which cost |
| `quote-renamed` | quotes (through its outbox) | move copies of a quote reference to the new one |
| `warehouse-gate-stamped` | warehouse (through its outbox) | move LTL consignments on gate-in/gate-out |

A subscription's name is part of its identity in Encore: renaming one creates a new subscription, which starts empty. Four names don't follow `<service>-<event>` (`warehouse-shipment-deleted`, `warehouse-shipment-parties-changed`, `trucking-gate-stamped`, `loading-planner-quote-renamed`). Keep them as they are.

```typescript
// services/fx/subscriptions/shipmentDeleted.subscription.ts
export const fxShipmentDeleted = new Subscription(shipmentDeleted, "fx-shipment-deleted", {
  handler: async ({ shipmentId, companyId }) => {
    await jobRateRepository.softDeleteForShipment(companyId, shipmentId);
  },
});
```

**An event is a signal, not the value.** A subscriber that copies data asks the owner what it says now, so a late or repeated event never writes an older value. Examples: the `quote-renamed` subscribers call `quoteReferenceNow` (`apps/api/lib/quoteReferenceNow.ts`, which uses quotes' `_internalQuoteReferenceNow`), and trucking's `customerLinksService.customerChanged` writes "the name the Customer Database holds now".

See [Event Processing](event_processing_patterns.md).

---

## Transactional outbox

When a change must reach a topic or another service even if that is down right now, the service writes what it owes as an outbox row, in the same transaction as the change. It sends the row after the commit. A one-minute cron job retries what could not be sent.

| Outbox table | Owes | Cron job |
|---|---|---|
| `shipment_event_outbox` | `shipment-deleted` events | `shipments-event-outbox` |
| `quote_event_outbox` | `quote-renamed` events | `quotes-event-outbox` |
| `customer_event_outbox` | `customer-changed` and `contact-changed` events | `customers-event-outbox` |
| `warehouse_gate_event_outbox` | `warehouse-gate-stamped` events | `warehouse-shipment-outbox` (the same run delivers both) |
| `warehouse_shipment_outbox` | gate dates written to the shipment | `warehouse-shipment-outbox` |
| `shipment_push_outbox` | a job's changes passed on to Trucking and the warehouse gate records, and a new customer to Invoicing's billing currency | `shipments-push-outbox` |
| `master_job_rename_outbox` | a corrected container number of a master job, passed on to Invoicing's cost lines | `shipments-master-job-rename-outbox` |
| `trucking_outbox` | pick-up and delivery dates, plates, and the move to Billing written to the job | `trucking-shipment-outbox` |
| `invoice_followup_outbox` | an issued invoice's follow-ups (customer invoice list, shipment status) | `invoicing-followups` |

A new outbox table shows up in the [inventory](inventory.md#outbox-tables) by itself (it spreads `outboxColumns`). Add its row here, with what it owes.

The shared pieces are in `apps/api/lib/outbox/`:

- `outbox.columns.ts`: the bookkeeping columns every outbox table spreads (status, attempts, next attempt, lock, last error, acting user).
- `outboxRepository.ts`: claiming due rows with `SKIP LOCKED`, and settling them.
- `outboxDelivery.ts`: the delivery loop.
- `outboxRetry.ts`: back-off and which error codes are permanent (see [Errors](errors.md#pick-the-code-carefully-the-outbox-reads-it)).
- `sendAgain.ts`: a manager's "Send again" for failed rows.

Cron jobs do not fire under `encore run`, so each outbox service also starts a minute timer locally (`startShipmentEventTimer`, `startQuoteEventTimer`, …). In the cloud both run, and `SKIP LOCKED` keeps them from taking the same row.

Not every publish goes through an outbox: shipments publishes `shipment-parties-changed` directly after the write.

---

## Transactions and concurrency

- A repository method that needs several statements opens a transaction itself, or joins the caller's when given one. For example, `shipmentRepository.softDeleteWithEvent(id, companyId, actor, tx?)` writes the delete and its outbox row together.
- When a service has to combine several repositories in one transaction, it opens it (`db.transaction(async (tx) => …)`, or trucking's `inTx`) and passes `tx` to repository methods that take it as their first argument (`tripRepository.insert(tx, …)`).
- Postgres advisory locks (`pg_advisory_xact_lock`) serialise work that has no single row to lock, such as allocating a warehouse reference.
- Reference numbers per company and year come from counter tables (`shipment_ref_counter`, `trucking_ref_counter`, `warehouse_ref_counter`, `quote_ref_sequence`).
- Concurrent edits are refused, not merged. Some tables carry a `version` column (trucking trips), and a write that lost the race throws `APIError.aborted` (trucking's `TRIP_CONFLICT`).
- Each pool limits a statement to 60 s, and an idle open transaction to 60 s (`apps/api/lib/db/pool.ts`).

---

## Scheduled jobs

A cron job is a `CronJob` that calls an `expose: false` endpoint named `_cron…`. Its path is `/internal/<service>/…` or `/<area>/cron/…`; both styles are in use. Every cron job, with its schedule and what it does, is listed in the [inventory](inventory.md#cron-jobs). Schedules are in UTC: `fx-cnb-import` works the Prague summer-time offset into its hours.

Cron endpoints take no input and are idempotent: a run that finds nothing due does nothing.

Cron jobs don't fire under `encore run`. The outbox services, the customs follow, storage settled, absence cover, the ČNB import and the tariff check start a local timer instead (see [Start-up](service_startup_handler_onstart.md)). The others run only in the cloud: `shipments-quote-links-reconcile`, `shipments-user-links`, `trucking-accrual-month`, `trucking-retention`, `trucking-vat-register`, `warehouse-handover-retention` and `invoicing-receivable-reminders`. Test those through their own tests or by calling their service code.

---

## Files

Uploaded and generated files are kept in Encore object storage buckets declared in `storage/` (listed in the [inventory](inventory.md#buckets)). A browser opens a file through an `auth: false` content endpoint with a signed, short-lived token (`apps/api/lib/signedUrl.ts`).

A few small files are kept in Postgres instead, as base64: customer documents and logos (`customers`), announcement attachments (`auth`), the invoice profile's logo (`invoicing`) and haulier invoice files (`trucking`). They count towards the database's size and are in its backups.

---

## Outside systems

| System | Used by | Where |
|---|---|---|
| ČNB exchange rates | fx | `services/fx/lib/cnb.ts` |
| ARES company registry | customers | `services/customers/services/ares.service.ts` |
| Czech VAT register (unreliable payers, published bank accounts; SOAP) | customers, for Trucking's haulier checks | `apps/api/lib/vatRegister.ts`, used from `services/customers/services/supplierTerms.service.ts` |
| Anthropic (AI document reading) | extraction, tariffs, holidays | `services/extraction/lib/anthropic.ts`, `services/tariffs/lib/anthropic.ts`, `services/holidays/services/holidayReader.service.ts` (secret `ANTHROPIC_API_KEY`) |
| E-mail (Resend) | fx alerts, warehouse supplier e-mails, Trucking transport orders, invoicing reminders and statements, the handling agents' news and reminders (Co-Loading) | `apps/api/lib/email.ts`; disabled for now, messages are logged and reported as not sent |

A provider that does not answer becomes `APIError.unavailable` with a sentence for the user. Its own error text is not passed on.

---

## New service checklist

- [ ] `services/<name>/encore.service.ts` with `new Service("<name>", { middlewares: [warehouseRoleGuard] })`. **Without the guard, warehouse floor accounts can call every endpoint of the new service.** `lib/tests/warehouseRole.test.ts` checks that every service registers it. See "Service guards" in `rules/encore-ts-standards.md`.
- [ ] If it stores data: `db/db.ts` (`SQLDatabase` + `servicePool` + `drizzle`), `db/drizzle.config.ts`, and a `db:generate:<name>` script in `apps/api/package.json`.
- [ ] Tenant tables spread `defaultTableColumns` and `tenantColumns`, with `tenantIndex`; repositories extend `TenantRepository`.
- [ ] Controllers, services, repositories, schemas and interfaces in their folders; tests in `tests/`.
- [ ] Other services reach it through `_internal…` endpoints; it reaches them through `~encore/clients`.
- [ ] Data it copies from another service is kept current by that service's topic.
