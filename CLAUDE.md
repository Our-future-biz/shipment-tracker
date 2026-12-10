# Shipment Tracker

A freight-forwarding app for Czech forwarders:
- **Backend:** an Encore.ts app in `apps/api`, with 15 services, one Postgres database per service, and Drizzle ORM.
- **Frontend:** a Next.js 15 app in `apps/web`.
- **Multi-tenant:** every row belongs to exactly one company.

## Read before you change code

- **Backend:** `rules/encore-ts-standards.md`
- **Frontend:** `rules/frontend-web.md`
- **Both:** `rules/code-quality.md`
- **Deeper docs:** `engineering_basics/README.md`
- **Inventory:** `engineering_basics/inventory.md` lists every service, database, topic, subscription, cron job, outbox, bucket, secret and public endpoint. It is generated from the code.

When a rule file and the code disagree, the code wins: fix the rule file in the same change.

## Non-negotiables

1. **Company scoping.**
   - Every query on a tenant table filters on `company_id`.
   - The company comes from the signed-in request (`getAuthData()` / the actor), never from request input.
   - The only exceptions are the documented superadmin endpoints and internal endpoints.
2. **Service guards.**
   - Every `encore.service.ts` registers `warehouseRoleGuard`. Warehouse Concept has its own guard instead.
   - The roles are `superadmin`, `admin`, `manager`, `user` and `warehouse`.
   - A `warehouse` account is a floor account, never a `user`.
3. **Layers: controller → service → repository.**
   - Reach another service's data only through `~encore/clients`.
   - From another service, import only its `topics.ts` and `interfaces/`. Never its db, schemas, repositories or services.
   - Controllers and `interfaces/` never import Drizzle types; use plain interfaces.
4. **Public endpoints.** An endpoint with `expose: true` and no `auth: true` must check its own token, session or signed link. Adding one changes the attack surface: say so in the change.
5. **Events are delivered at least once.**
   - Subscribers are idempotent and read the owner's current value, not the event's copy.
   - A change that must reach another service even while that service is down goes through an outbox (`apps/api/lib/outbox`).
6. **Migrations.**
   1. Change the schema.
   2. Run `pnpm --filter api db:generate:<service>`.
   3. Review the SQL. Type changes need a `USING` clause, and hand-written triggers and constraints must survive.
   4. Never run `drizzle-kit push` or `migrate`; Encore applies migrations on start and deploy.
   5. Each service's history starts at `0000_baseline.sql` (December 2026). A database that ran the old migrations must be moved onto it with `pnpm --filter api migrations:rebaseline` (see `engineering_basics/database_standards.md`).
   6. Until production goes live, dev data is disposable. After that, a migration never deletes data.
7. **The web API client is edited by hand.** Update `apps/web/src/lib/api/client.ts` by hand with each endpoint change, and never regenerate over it. `pnpm --filter api gen:client:preview` writes a fresh copy to `/tmp` for comparison.
8. **Web structure.**
   - A feature (`src/app/<feature>`) imports nothing from another feature.
   - Data hooks live in `src/hooks/`.
   - Style with Tailwind and the constants in `src/styles/ui.ts`, with no inline styles.
   - Show the server's error with `apiErrorMessage`.
9. **Secrets.** Never commit a secret value. `.secrets.local.cue` and `.env*` are gitignored.

## Proof-of-concept modules

**Warehouse Concept** and **Trucking** are proofs of concept. They will not go to production. Each is switched on per company by a superadmin, and it is acceptable for them to carry some data inconsistency.
- Warehouse Concept: `services/warehouseConcept`, `app/warehouse-concept`.
- Trucking: `services/trucking`, `app/trucking`, and the haulier pages in `app/haulier`.

The production warehouse is the plain Warehouse (`services/warehouse`, `app/warehouse`). Don't let these modules' gaps block work elsewhere. Still keep the security rules above in them, because their code ships with the app.

## Commands

```bash
./run-local.sh                  # web on :3001, API on :4001 (needs Docker and the Encore CLI)
cd apps/api && encore gen wrappers   # before typechecking the API (encore.gen goes stale)
pnpm typecheck
pnpm lint                       # includes the web structure rules (see rules/frontend-web.md)
pnpm test                       # unit tests only: the database tests are skipped
pnpm --filter api test:db       # the database tests
pnpm test:all                   # unit tests, then the database tests
pnpm inventory                  # regenerate engineering_basics/inventory.md
```

## Keep the docs true

- **After adding a service, database, topic, subscription, cron job, bucket, secret or public endpoint:** run `pnpm inventory` and commit the result. `pnpm inventory:check` fails while it is stale.
- **After fixing a web lint violation listed in `apps/web/eslint-suppressions.json`:** run `pnpm --filter web lint:prune`.
- **For a new database test folder:** add it to the `test:db` scripts. `lib/tests/testDbScript.test.ts` fails until you do.

## Running locally without the Encore account

`apps/api/encore.app` names the cloud app (`shipment-tracker-ysci`). If the Encore CLI is not signed in to the account that owns it:
1. Set `"id": ""` in your working copy only. **Never commit it.**
2. Put `JWT_SECRET: "<anything>"` in `apps/api/.secrets.local.cue`.

See `engineering_basics/secrets_environment_management.md`.
