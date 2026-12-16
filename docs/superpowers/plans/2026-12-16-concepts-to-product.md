# Concept Modules Become the Product: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every company gets Warehouse (ex Concept), Trucking and Co-Loading with no switch or pilot gating. Warehouse Concept replaces the plain Warehouse with all its connections, and "concept" leaves every name.

**Architecture:** The work runs in four steps, each leaving a working app and each committed on its own:
1. open everything;
2. move the plain Warehouse's connections onto Warehouse Concept;
3. delete the plain Warehouse;
4. rename (no behaviour change).

**Tech Stack:** Encore.ts services, Drizzle ORM and Postgres (one DB per service), vitest, and Next.js 15 with TanStack Query and antd.

**Spec:** `docs/superpowers/specs/2026-12-16-concepts-to-product-design.md`. Read it first. §-numbers, C-numbers (connections) and D-numbers (decisions) below refer to it.

## Global Constraints

- Follow CLAUDE.md:
  - company scoping from `getAuthData()`, never from request input (internal endpoints take `companyId` from their caller);
  - controller → service → repository;
  - other services only through `~encore/clients`, plus their `topics.ts` / `interfaces/`;
  - controllers and `interfaces/` never import Drizzle types;
  - web features import nothing from another feature; data hooks live in `src/hooks/`;
  - Tailwind plus `src/styles/ui.ts`, no inline styles;
  - errors shown with `apiErrorMessage`.
- `apps/web/src/lib/api/client.ts` is edited **by hand** with every endpoint change. Never regenerate over it. `pnpm --filter api gen:client:preview` writes a copy to `/tmp` to compare against.
- Migrations:
  1. change the schema;
  2. run `pnpm --filter api db:generate:<service>`;
  3. review the SQL.
  Never run `drizzle-kit push` or `migrate`. Dev data is disposable, so dropping tables and columns is allowed now.
- Before an API typecheck, run `cd apps/api && encore gen wrappers`. It bumps `encore.dev` in `apps/api/package.json` and `pnpm-lock.yaml`. Run `git checkout -- apps/api/package.json pnpm-lock.yaml` before every commit.
- Heavy commands go through the queue: `node ~/.claude/bin/test-queue.mjs -- '<cmd>'`, for `pnpm typecheck`, `pnpm lint`, `pnpm test` and full vitest runs. A single test file may run directly with `npx vitest run <file>` in `apps/api` or `apps/web`.
- **Database tests are run only by the lead** (subagents get "access denied" from `encore test`): `/private/tmp/claude-501/s/122781725709/scratchpad/dbtests.sh`, log in `dbtests.log` next to it. Implementers write and update DB tests and leave the run to the lead.
- Never commit `"id": ""` in `apps/api/encore.app`, nor any secret.
- Commits:
  - use `git commit -F <file>`, with a message ending in `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`;
  - author e-mail `68337429+mojzisko@users.noreply.github.com` (already configured);
  - text in the repo and in commits is only about this app.
- After an endpoint, table, subscription or cron change, run `pnpm inventory` and commit `engineering_basics/inventory.md`.
- A new DB test folder goes into `test:db` in `apps/api/package.json`, otherwise `lib/tests/testDbScript.test.ts` fails.
- After fixing a web lint violation that `apps/web/eslint-suppressions.json` lists, run `pnpm --filter web lint:prune`.
- Keep the codebase's comment style: short plain sentences on *why*.
- Behaviour that exists only for a pilot is deleted, not left behind a constant.
- Branch: `concepts-to-product`. Nothing is merged or pushed without the owner's word.

**Step gate.** Run this after Tasks 6, 12, 15 and 18, by the lead:
- `encore gen wrappers`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `dbtests.sh` and `pnpm inventory:check` are all green;
- the spec's §8 browser smoke list has been walked for the step (`run` skill or Playwright), as an admin, a user and a floor account of a company that was never switched.

## Review Focus

1. **The floor account (role `warehouse`) after the guards are simplified.**
   - Expected: it reaches only the 27 floor endpoints in Warehouse, and nothing in any other service beyond `lib/warehouseRole.ts`'s allow-list.
   - Pinned in Task 1 (`conceptGuard.test.ts`) and Task 4 (`warehouseRole.test.ts`).
2. **A user of a company that never had a switch row.**
   - Expected: everything works.
   - Today such a company is "off" in both modules, so every former `switched === false` path must be gone, not just defaulted.
   - Pinned in Tasks 1, 2 and 4 with tests that build no switch at all.
3. **Money actions in Trucking once the pilot list is gone.**
   - Expected: a `user` still cannot approve a haulier invoice; the same manager cannot approve twice; above 50,000 CZK a second person is still needed.
   - Pinned in Task 4.
4. **A person sending Warehouse Received/Released after step 3.**
   - Expected: refused by the server even when the web is bypassed, both on the shipment update and on the master job.
   - Warehouse's own outbox writes still land.
   - Pinned in Task 13.
5. **Old links after the rename** (`/warehouse-concept/...`, `/warehouse/in`, `/warehouse/stock`, `/warehouse/out`, `/warehouse/<shipmentId>`).
   - Expected: they redirect.
   - `/warehouse/in` must not be caught by the `[taskId]` route.
   - Pinned in Task 17 (`next.config.test.ts`).

---

## Step 1: Open everything (spec §6.1)

### Task 1: Warehouse Concept API without its switch

**Files:**
- Modify:
  - `apps/api/services/warehouseConcept/encore.service.ts` (guard)
  - `apps/api/services/warehouseConcept/services/switchOver.ts`
- Delete:
  - `apps/api/services/warehouseConcept/schemas/warehouseSwitch.schema.ts`
  - `apps/api/services/warehouseConcept/repositories/warehouseSwitch.repository.ts`
  - `apps/api/services/warehouseConcept/services/warehouseSwitch.service.ts`
  - `apps/api/services/warehouseConcept/controllers/warehouseSwitch.controller.ts`
  - from `controllers/_internalWarehouseSwitch.controller.ts`: the `switch-state` endpoint only
- Modify, so that every reader of `warehouseSwitchService` takes the "switched" branch (sites per spec §6.1.1):
  - `controllers/_internalOperationsFacts.controller.ts`
  - `controllers/_internalWarehouseTrucking.controller.ts`
  - `controllers/_internalWarehouseSwitch.controller.ts` (`switched-jobs`)
  - `controllers/chargesToBill.controller.ts`
  - `services/warehouseStates.service.ts`
  - `services/container.service.ts`
  - `services/chargesToBill.service.ts`
  - `services/voidTakeBack.service.ts`
  - `services/shipmentOutbox.service.ts`
  - `services/shipmentFollow.service.ts`
  - `services/warehouseImport.service.ts`
  - `db/db.ts` (schema registration)
- Migration: `apps/api/services/warehouseConcept/db/migrations/0001_*.sql`, generated (drops `warehouse_switch`)
- Tests:
  - `apps/api/lib/tests/conceptGuard.test.ts` (Warehouse part)
  - `apps/api/services/warehouseConcept/tests/switchOver.test.ts`
  - `services/switchOver.test.ts`
  - `services/carryAgain.test.ts` (delete)
  - `services/operationsFactsSwitch.test.ts`
  - `services/exceptionsForShipmentsSwitch.test.ts`
  - `services/shipmentFollowCustomsMode.test.ts`
  - `tests/conceptGuardCall.test.ts`
  - `tests/chargesToBill.test.ts`
  - `tests/voidTakeBack.test.ts`

**Interfaces:**
- Produces:
  - `warehouseConcept._internalSwitchedJobs({ companyId?, shipmentIds }) → { shipmentIds: string[] }`. Same path and shape as today; it now returns the live positions among the ids with no switch read. Shipments still uses it until Task 13.
  - `warehouseConcept._internalWarehouseSwitchState` is **gone**. Task 2 removes its caller.
  - `services/switchOver.ts` no longer exports `warehouseSwitched`, `SWITCHED_ROLES`, `warehouseConceptCallRefusal`, `TRIP_NOT_SWITCHED`, `carryAgain`, `carriedAgainLabel` or the switch messages. It keeps the import rules (`importRefusal`, `carriedReceivedDay`, `withoutGateDays`, `ownStampDays`, `SWITCHED_JOB`).

- [ ] **Step 1: Rewrite the guard tests for "no switch"**

  In `apps/api/lib/tests/conceptGuard.test.ts`:
  - replace the two `warehouseConceptCallRefusal` cases with source checks on `encore.service.ts`:
    - it does not import `warehouseSwitch.service` and does not call `warehouseConceptCallRefusal`;
    - it still calls `warehouseFloorRefusal` and `answerFor`;
  - keep the existing floor-endpoint checks;
  - add:

  ```ts
  it("lets every signed-in company role through without asking any switch", () => {
    const service = readFileSync(join(MODULE, "encore.service.ts"), "utf8");
    expect(service).not.toMatch(/warehouseSwitch|switched\(/);
    expect(service).toMatch(/warehouseFloorRefusal\(/);
    expect(service).toMatch(/answerFor\(/);
  });
  it("still refuses a call with nobody signed in", ...) // the guard throws unauthenticated/permissionDenied when getAuthData() is null for an auth endpoint; assert the source keeps that check
  ```

  Rewrite `tests/conceptGuardCall.test.ts` the same way. Its company has **no** switch row, and a `user` call to a non-floor endpoint goes through. A `warehouse`-role call to `gateMovementStamp` goes through. A `warehouse`-role call to a money endpoint (e.g. `chargesToBillAccept`) is refused with the floor message.

- [ ] **Step 2: Run them to see them fail**

  Run: `cd apps/api && npx vitest run lib/tests/conceptGuard.test.ts services/warehouseConcept/tests/conceptGuardCall.test.ts`

  Expected: FAIL. The guard still reads the switch.

- [ ] **Step 3: Remove the switch from the guard and the module**

  - **The guard keeps:**
    - a refusal for `!auth` ("Sign in to use Warehouse"; this matches the old refusal for a missing role);
    - `warehouseFloorRefusal`;
    - `answerFor`.
  - **Rewrite the top comment.** It says who goes through: every signed-in company role, with role `warehouse` limited to the floor endpoints.
  - **Every switch reader takes the branch it took when switched:**
    - `_internalOperationsFacts` always answers facts;
    - expect-arrival/departure never throw `TRIP_NOT_SWITCHED`;
    - `exceptions-for-shipments` always reads;
    - `warehouseStates` always checks Invoicing's prepayment;
    - `chargesToBill` dismiss/accept never throw `NOT_SWITCHED_YET` (delete the constant). Its read drops the `switched` field: remove it from the response interface and from the web in Task 3;
    - `voidTakeBack.takesDaysBack` is gone: `queueTakeBack` always queues and `voidedDayOnShipment` always takes the day back. Delete the "may need correcting" note path;
    - `shipmentOutbox` always takes back;
    - `container.service` drops its `switched` flag (also from its response interface).
  - **`shipmentFollow.service.ts`:** delete the carry-again pass (`carriesOver`, `carryAgain` and its helpers in `switchOver.ts`, `carriedAgainLabel`). The customs follow stays (my call 1 in the spec).
  - **Import wording:** in `warehouseImport.service.ts` and `switchOver.ts`, "carried over from the Warehouse" texts lose any cut-over clause.
  - Delete the switch files listed above and the `switch-state` endpoint.
  - `_internalSwitchedJobs` returns `warehouseTaskRepository.liveShipmentIdsAmong(companyId, shipmentIds)` directly.
  - **Tests:**
    - delete `carryAgain.test.ts` and the switch cases in `switchOver.test.ts` (both files);
    - in `operationsFactsSwitch.test.ts`, `exceptionsForShipmentsSwitch.test.ts` and `shipmentFollowCustomsMode.test.ts`, delete the "not switched" cases and keep the switched ones without the switch fake. Rename the files without `Switch` (e.g. `operationsFactsAlways.test.ts`);
    - in `chargesToBill.test.ts` and `voidTakeBack.test.ts`, the "not switched" cases are deleted.

- [ ] **Step 4: Generate the migration**

  Run: `pnpm --filter api db:generate:warehouseConcept`

  Expected: one new SQL file containing exactly `DROP TABLE "warehouse_switch"` (with CASCADE if drizzle adds it) and nothing else. Read it.

- [ ] **Step 5: Run the module's unit tests**

  Run: `node ~/.claude/bin/test-queue.mjs -- 'cd apps/api && npx vitest run services/warehouseConcept lib/tests'`

  Expected: PASS. Any remaining failure that names the switch is a missed site; fix it there.

- [ ] **Step 6: Commit** ("Warehouse Concept opens to every company: its switch, cut-over day and carry-again go").

### Task 2: Other services stop asking Warehouse Concept's switch

**Files:**
- Modify (shipments):
  - `apps/api/services/shipments/services/coLoadingWarehouseFacts.ts`: `warehouseShown` is always true and the facts are always read. Delete `seesConcepts` from it.
  - `services/pickupReadyOf.ts`
  - `services/managersCockpitHandover.service.ts`
  - `services/shipment.service.ts`: `pickupPlates` loses `seesConcepts`. `isSwitchedJob` is unchanged until Task 13.
- Modify (trucking):
  - `apps/api/services/trucking/lib/warehouseLink.ts`
  - `lib/ltlRules.ts`: delete `LTL_NOT_SWITCHED` and `LTL_SWITCH_UNKNOWN`. `assertLtlWarehouse` keeps only its non-switch checks, or is deleted if none remain.
  - its callers: `consignment.service.ts`, `ltl.service.ts`, `transportOrder.service.ts`
  - the OS&D exceptions reads in `consignment.service.ts`
- Modify (plain warehouse, until Task 14):
  - `apps/api/services/warehouse/services/warehouse.service.ts`: `mode()`, `modeForScreens()` and `switchedAmong()` are deleted. `assertNotSwitched` asks `_internalSwitchedJobs` only. `pickupPlates` always prefers Warehouse Concept's plate.
  - delete `controllers/warehouseMode.controller.ts` (`GET /warehouse-mode`)
  - `controllers/_internalPickupPlates.controller.ts`: drop `seesConcepts`
- Modify:
  - `apps/api/lib/warehouseRole.ts`: remove the `/warehouse-mode` allow-list line.
  - `apps/api/lib/rbac.ts`: delete `seesConcepts` and its comment.
- Tests:
  - `apps/api/lib/tests/warehouseRole.test.ts`
  - `services/shipments/tests/**` that pass `seesConcepts` or mock `_internalWarehouseSwitchState` (grep)
  - `services/trucking/tests/ltl.service.test.ts`, `consignment*.test.ts`
  - `services/warehouse/tests/warehouse.service.test.ts`
  - `services/shipments/tests/db/*coLoading*`

**Interfaces:**
- Consumes: Task 1's `_internalSwitchedJobs`.
- Produces: `rbac.ts` has no `seesConcepts`. `GET /warehouse-mode` is gone, so Task 3 removes `api.warehouse.warehouseMode` from `client.ts`.

- [ ] **Step 1: Write the failing tests**

  ```ts
  // services/trucking/tests/ltl.service.test.ts
  it("books an LTL leg for a company that never had a warehouse switch", ...) // warehouseConcept client fake has no switch method at all; expect no LTL_NOT_SWITCHED refusal
  // lib/tests/warehouseRole.test.ts
  it("does not let a warehouse account call GET /warehouse-mode (the endpoint is gone)", ...) // the allow-list has no /warehouse-mode entry
  // services/shipments/tests/db/coLoadingWarehouse*.db.test.ts (existing file that covers the column)
  it("shows the Warehouse column to a user of a company with no switch", ...)
  ```

- [ ] **Step 2: Run them to see them fail**

  Run the three files with `npx vitest run <file>`; the DB one runs later through the lead.

  Expected: FAIL.

- [ ] **Step 3: Implement as listed under Files**

  Delete each "not switched" branch together with its constant and message.

- [ ] **Step 4: Run the touched services' unit tests**

  Run: `node ~/.claude/bin/test-queue.mjs -- 'cd apps/api && npx vitest run services/shipments services/trucking services/warehouse lib/tests'`

  Expected: PASS.

- [ ] **Step 5: Commit** ("Shipments, Trucking and the Warehouse stop asking Warehouse Concept's switch; /warehouse-mode goes").

### Task 3: Web without Warehouse Concept's switch

**Files:**
- Delete:
  - `apps/web/src/hooks/useWarehouseMode.ts`
  - `apps/web/src/hooks/useWarehouseSwitch.ts`
  - `apps/web/src/app/warehouse-concept/settings/_components/SwitchOverCard.tsx`
  - `apps/web/src/app/warehouse-concept/_lib/conceptGate.ts`
  - `apps/web/src/app/warehouse/_lib/switchedBanner.ts` and its test
  - `apps/web/src/components/SuperadminOnly.tsx`
- Modify `apps/web/src/lib/concepts.ts`: keep only `canSeeConcepts` (used by `slimScope.ts`). Delete `SWITCHED_ROLES`, `canSeeWarehouseConcept`, the managers-page exception, `warehouseManagersView` and `CONCEPT_PATHS`.
- Modify `apps/web/src/lib/auth/AuthContext.tsx`: delete `useCanSeeConcepts`.
- Modify (each takes today's "switched" branch):
  - `apps/web/src/app/AppShell.tsx`: role `warehouse` always goes to `/warehouse-concept/floor`; delete the "not switched on yet" screen.
  - `app/warehouse-concept/_components/WarehouseConceptGate.tsx`: keeps only the floor routing, scanner listener and floor queue.
  - `app/warehouse-concept/layout.tsx`
  - `components/AppSidebar.tsx`: the Warehouse Concept item for superadmin, admin, manager and user; delete the "Warehouse Managers" item, `menuSwitched`, `switchedRoles` and `notWhenSwitched`.
  - `hooks/useNavUser.ts`
  - `app/shipments/[jobNumber]/tabs/NotificationsTab.tsx`
  - `app/shipments/[jobNumber]/tabs/warehouse/PickupSection.tsx` and `hooks/useJobPickupSection.ts`: the "can see the Concept" condition goes. A job with a position gets Concept's pick-up.
  - `components/finance/ChargesToBillCard.tsx`, `hooks/useChargesToBill.ts`: no amber "live" text, Add enabled.
  - `app/warehouse-concept/managers/_components/ManagersCockpit.tsx`: the full cockpit for admins and managers.
  - `components/globalSearch/useGlobalSearch.tsx`, `components/globalSearch/searchAccess.ts`: the Concept group for every role except `warehouse`.
  - `hooks/useWarehouseHandovers.ts`
  - `app/warehouse/_components/WarehouseShipmentsView.tsx` (banner gone)
  - `app/warehouse-concept/settings/_components/WarehouseSettingsView.tsx` (card gone)
- Wording:
  - `app/warehouse-concept/_components/tabs/ReadmeTab.tsx`: the prototype box and "Your company works in Warehouse Concept" go.
  - `app/warehouse-concept/gate-log/_lib/history.ts:~140`, `_lib/glossary.ts:~113`, `_components/container/ContainerDetail.tsx:~301`, `_components/container/StrippingTally.tsx:~390`, `app/settings/_components/UsersManager.tsx:~33`: reworded without the switch.
- `apps/web/src/lib/api/client.ts` (by hand), removing:
  - `warehouse.warehouseMode`;
  - `warehouseConcept` switch GET/PUT;
  - the `switched` fields removed in Task 1.
- Tests:
  - `components/AppSidebar.test.ts`
  - `lib/pickupHome.test.ts`
  - `lib/concepts.test.ts` (if present)
  - `components/globalSearch/*.test.ts`
  - `app/warehouse-concept/**/*.test.ts` that build a switched/unswitched state (grep `switched`)

**Interfaces:**
- Consumes: Tasks 1 and 2 (endpoints gone, `switched` fields gone).
- Produces: `lib/concepts.ts` exports only `canSeeConcepts(user)`.

- [ ] **Step 1: Write the failing tests**

  ```ts
  // components/AppSidebar.test.ts
  it("shows Warehouse Concept to admin, manager and user with no switch read", ...) // navItemVisible for each role → true; superadmin true; warehouse role → not in the office menu
  it("has no separate Warehouse Managers item", ...)
  // components/globalSearch/searchAccess.test.ts
  it("searches the warehouse group for every office role, never for the floor account", ...)
  ```

- [ ] **Step 2: Run them to see them fail**

  Run: `cd apps/web && npx vitest run src/components/AppSidebar.test.ts src/components/globalSearch`

  Expected: FAIL.

- [ ] **Step 3: Implement as listed under Files**

- [ ] **Step 4: Run the web checks**

  Run: `node ~/.claude/bin/test-queue.mjs -- 'pnpm --filter web typecheck && pnpm --filter web lint && pnpm --filter web test'`

  Expected: PASS. A grep of `apps/web/src` for `useWarehouseMode|warehouseSwitched|cutoverDay|canSeeWarehouseConcept` finds nothing.

- [ ] **Step 5: Commit** ("Web: Warehouse Concept for every company's people; the switch card, gate and banner go").

### Task 4: Trucking without switch, pilot list, finance list or cut-over (API)

**Files:**
- Delete:
  - `apps/api/services/trucking/schemas/truckingSwitch.schema.ts`
  - `repositories/truckingSwitch.repository.ts`
  - `services/truckingSwitch.service.ts`
  - `controllers/truckingSwitch.controller.ts` (`GET/PUT /trucking/switch`, `GET /trucking/access`)
  - `controllers/_internalTruckingSwitch.controller.ts`
  - `lib/switchOver.ts`
  - `apps/api/lib/switchOff.ts`, unless Warehouse still uses it after Task 1 (grep)
  - tests `tests/switchOver.test.ts` and `tests/db/conceptGuardCall.db.test.ts`
- Modify:
  - `apps/api/services/trucking/encore.service.ts`: delete `truckingConceptGuard`; `warehouseRoleGuard` and `badIdGuard` stay.
  - `db/db.ts`
  - `services/jobConsignments.service.ts` (`liveOf` always reads)
  - `lib/customerPods.ts` (always)
  - `services/vatRegister.service.ts` (every company)
  - `services/consignment.service.ts` (cut-over refusal gone)
  - `lib/goChecklist.ts` and `services/goChecklist.service.ts`: delete the items `switch`, `pilot`, `finance`, "Pilot hauliers", "sales owner not on the pilot list" and rehearsal. Reword ADR's "Fine for a pilot…". The rest stays.
  - `apps/api/services/quotes/services/salesQuote.service.ts`: delete the road-pricing `access.allowed` check and `TRUCKING_NOT_OPEN`.
  - `apps/api/services/invoicing/services/truckingOpen.ts` (delete) and `invoicing/lib/supplierCosts.ts` (`seesTruckingConcept` deleted); `supplierInvoice.service.ts` and `supplierCosts.service.ts` always include the Trucking rows.
- Migration: trucking `0003_*.sql` (or the next number), generated; drops `trucking_switch`.
- Tests:
  - `apps/api/lib/tests/conceptGuard.test.ts` (Trucking part → "the guard is gone, `warehouseRoleGuard` stays")
  - `services/trucking/tests/{goChecklist,goChecklistMinor,customerPods,jobFollow,vatRegister.service,consignment.service,consignmentMinorM1,consignmentMoney.service,internalBilling,ltl.service}.test.ts`
  - `tests/truckingFakes.ts`
  - `services/invoicing/tests/services/supplierInvoice.service.test.ts`
  - `services/invoicing/tests/supplierCosts.test.ts`
  - `services/quotes/tests/services/salesQuote.service.test.ts`

**Interfaces:**
- Produces: Trucking has no `/trucking/switch`, `/trucking/access` or `/internal/trucking/switch-state`. Task 5 removes them from `client.ts`.

- [ ] **Step 1: Write the failing tests**

  ```ts
  // services/trucking/tests/haulierInvoice*.test.ts (the file that covers approve; grep "requireManager")
  it("refuses approval by a user even though no pilot or finance list exists", ...) // role "user" → permissionDenied
  it("refuses a second approval by the same manager (four-eyes) with no switch", ...)
  it("needs a second person above 50 000 CZK with no switch", ...) // SECOND_PERSON_ABOVE_CZK = 50_000
  // services/quotes/tests/services/salesQuote.service.test.ts
  it("prices road for a company with no trucking switch row", ...) // no TRUCKING_NOT_OPEN
  // services/invoicing/tests/services/supplierInvoice.service.test.ts
  it("lists the Trucking Expected rows for a company never switched on", ...)
  // services/trucking/tests/goChecklist.test.ts
  it("has no switch, pilot, finance, pilot-hauliers, sales-owner or rehearsal item", ...) // keys absent: switch, pilot, finance
  ```

- [ ] **Step 2: Run them to see them fail**

  Run them with `npx vitest run <files>`.

  Expected: the quotes, invoicing and checklist tests FAIL. The money tests may already pass: keep them, since they pin the rules.

- [ ] **Step 3: Implement as listed under Files**

  `truckingFakes.ts` loses its switch fake. Remove from every test whatever set up a switch, pilot or finance list.

- [ ] **Step 4: Generate the migration**

  Run: `pnpm --filter api db:generate:trucking`

  Expected: a new SQL file with exactly `DROP TABLE "trucking_switch"`.

- [ ] **Step 5: Run the touched services' unit tests**

  Run: `node ~/.claude/bin/test-queue.mjs -- 'cd apps/api && npx vitest run services/trucking services/quotes services/invoicing services/shipments lib/tests'`

  Expected: PASS.

- [ ] **Step 6: Commit** ("Trucking opens to every company: switch, pilot and finance lists, cut-over and its guard go; money rules stay").

### Task 5: Trucking web without access gating

**Files:**
- Delete:
  - `apps/web/src/hooks/useTruckingAccess.ts`
  - `app/trucking/_components/TruckingGate.tsx` (and its use in `app/trucking/layout.tsx`)
  - `app/trucking/settings/_components/TruckingSwitchCard.tsx`
  - `app/trucking/_lib/switchText.ts` with `switchText.test.ts`
  - in `hooks/useTrucking.ts`, `truckingKeys.ts` and `truckingRefresh.ts`: the switch query and keys
- Modify, each showing its content unconditionally:
  - `app/trucking/_components/TruckingReadme.tsx`: delete "Going live: the switch, the checklist and the run sheet"; the setup checklist stays.
  - `app/trucking/settings/_components/TruckingSettingsView.tsx`, `GoChecklistCard.tsx`: titled "Setup checklist".
  - Accounts Payable: `AccountsPayableView.tsx`, `_lib/payables.ts`, `PayablesTable.tsx`; `haulierBlockHint` loses the "not switched" hint.
  - Customers:
    - `_lib/constants.ts`: `customerRoleOptions()` always includes haulier;
    - `RegistrationLinkModal.tsx`, `AddCustomerModal.tsx`, `CustomerCrmCard.tsx`, `CustomerDetailContent.tsx` ("trucking" and "sites" tabs always shown), `OverviewTab.tsx`, `CustomerAttentionCard.tsx`, `SupplierOwedCard.tsx`, `SupplierSnapshotTiles.tsx`, `CustomerHaulierCard.tsx`.
  - Sales: `SalesCompanyApprovals.tsx`, `QuoteWorkflow.tsx` (road price drawer).
  - Shipments: `tabs/CostsTab.tsx`.
  - Components: `TripMarker.tsx`, `NotificationBell.tsx`.
  - `components/AppSidebar.tsx`: Trucking for superadmin, admin, manager and user; `truckingPilot` goes.
- `client.ts` (by hand): remove the Trucking switch/access endpoints and types.
- Tests:
  - `app/trucking/_lib/partBStep3.test.ts`
  - `components/AppSidebar.test.ts`
  - `app/accounts-payable/_lib/{haulierBlockHint,payables}.test.ts`
  - `hooks/truckingRefresh.test.ts`

**Interfaces:**
- Consumes: Task 4 (endpoints gone).

- [ ] **Step 1: Write the failing test**

  ```ts
  // components/AppSidebar.test.ts
  it("shows Trucking to admin, manager and user with no pilot flag", ...)
  ```

- [ ] **Step 2: Run it to see it fail**

  Expected: FAIL.

- [ ] **Step 3: Implement as listed under Files**

  `customerRoleOptions` loses its parameter. Update its callers and tests.

- [ ] **Step 4: Run the web checks**

  Run: `node ~/.claude/bin/test-queue.mjs -- 'pnpm --filter web typecheck && pnpm --filter web lint && pnpm --filter web test'`

  Expected: PASS. A grep of `apps/web/src` for `useTruckingAccess|truckingPilot|TRUCKING_NOT_OPEN|isTruckingClosed` finds nothing.

- [ ] **Step 5: Commit** ("Web: Trucking for every company's people; the switch card, gate and pilot hints go").

### Task 6: Co-Loading trial notice, and the step-1 gate

**Files:**
- Modify:
  - `apps/web/src/app/co-loading/_components/CoLoadingOverview.tsx` (delete the notice block, `:~68-76`)
  - `apps/web/src/app/co-loading/_lib/services.ts` (delete `trialNotice` and its test cases)
- Modify docs:
  - `CLAUDE.md` "Proof-of-concept modules": rewrite it as "Warehouse Concept, Trucking and Co-Loading are product, for every company. Warehouse Concept is replacing the plain Warehouse (spec 2026-12-16), which is removed in this branch." Keep the guard sentence.
  - `docs/overview-and-production.md`: delete "will not go to production" and the go-live item "Keep Trucking and Warehouse Concept switched off".
  - `rules/encore-ts-standards.md`, `rules/frontend-web.md`: the concept/switch passages (Trucking `:103-109`, `:128-134`).
- Run `pnpm inventory`.

- [ ] **Step 1: Delete the notice; update `services.test.ts`**

  Assert that `services.ts` exports no `trialNotice`.

- [ ] **Step 2: Update the docs**

- [ ] **Step 3: Step gate, run by the lead**

  Everything in "Step gate" above passes. Walk §8 smoke items 1–2 and 8–11 (the plain Warehouse is still present).

- [ ] **Step 4: Commit** ("Co-Loading's trial notice goes; docs say the modules are product").

---

## Step 2: Move the plain Warehouse's connections (spec §6.2)

### Task 7: Plates and remeasured lines from Warehouse (C1, C3, C6)

**Files:**
- Create:
  - `apps/api/services/warehouseConcept/controllers/_internalJobSection.controller.ts`
  - test `apps/api/services/warehouseConcept/tests/internalJobSection.test.ts`
- Modify:
  - `apps/api/services/shipments/services/shipment.service.ts`:
    - `pickupPlates` (~409) calls `warehouseConcept._internalConceptPickupPlates({ companyId, shipmentIds })` and maps `jobs` (skip an empty plate);
    - `acceptRemeasurement` (~2243) calls `warehouseConcept._internalJobSection`.
  - `apps/api/services/shipments/tests/db/remeasureAccept.db.test.ts`: its mock moves from `warehouse.warehouseSectionGet` to `warehouseConcept._internalJobSection`.
  - every other `services/shipments/tests/**` mock of `warehouse: { _internalPickupPlates … }` moves to `warehouseConcept: { _internalConceptPickupPlates: async () => ({ jobs: [] }) }`. That is the 21 DB files listed in the spec §10 inventory, plus `tests/services/shipment.service.test.ts`.
  - `apps/api/services/warehouseConcept/services/warehouse.service.ts`: add `jobSectionFor(companyId, shipmentId)`.

**Interfaces:**
- Produces:

  ```ts
  // POST /internal/warehouse-concept/job-section  (expose: false, auth: false)
  interface JobSectionRequest { companyId: string; shipmentId: string }
  interface JobSectionResponse {
    /** The job section's remeasured lines as saved ("" when none): the JSON Cargo Details accepts. */
    remeasureRows: string;
    /** When Operations were informed ("" when never). */
    informOperationsSent: string;
  }
  export const _internalJobSection = api(..., async (req): Promise<JobSectionResponse> => ...)
  ```

  It reads `warehouseService.getSection(shipmentId, "job", companyId)`: the position's section, else the shipment's own row.

- [ ] **Step 1: Write the failing tests**

  ```ts
  // warehouseConcept/tests/internalJobSection.test.ts (repository faked as in sectionPatch.test.ts)
  it("answers the job section's remeasure_rows and inform_operations_sent", ...) // data {remeasure_rows:"[…]", inform_operations_sent:"2026-12-01T10:00:00Z"} → same strings
  it("answers empty strings when the shipment has no job section", ...)
  it("reads the section of the asked company only", ...) // getSection called with (shipmentId, "job", companyId)
  ```

  In `remeasureAccept.db.test.ts`, the existing cases stay green with the new mock. Add:

  ```ts
  it("refuses when Warehouse's lines changed since the page showed them", ...) // remeasureRows !== expected → aborted "The warehouse changed the remeasured lines meanwhile"
  ```

- [ ] **Step 2: Run the unit test to see it fail**

  Run: `cd apps/api && npx vitest run services/warehouseConcept/tests/internalJobSection.test.ts`

  Expected: FAIL (module missing).

- [ ] **Step 3: Implement the endpoint and switch shipments to it**

  - In `acceptRemeasurement`, `saved = (await warehouseConcept._internalJobSection({ companyId: actor.companyID, shipmentId: id })).remeasureRows`.
  - No catch: a Warehouse that can't answer fails the accept, as the plain read did.
  - `pickupPlates` keeps its warn-and-empty catch.

- [ ] **Step 4: Run the shipments and Warehouse unit tests**

  Run: `node ~/.claude/bin/test-queue.mjs -- 'cd apps/api && npx vitest run services/shipments services/warehouseConcept'`

  Expected: PASS. The DB tests run at the step gate.

- [ ] **Step 5: Commit** ("Shipments reads plates and remeasured lines from Warehouse Concept").

### Task 8: House B/L figures on the shipment (C4)

**Files:**
- Modify `apps/api/services/shipments/schemas/shipment.schema.ts`: add `houseBlFigures: text("house_bl_figures").notNull().default("")`.
- Migration: shipments `0002_*.sql`, generated; one `ADD COLUMN`.
- Create:
  - `apps/api/services/shipments/lib/houseBlFigures.ts`: `checkHouseBlFigures(value: string): void`, moved verbatim from `services/warehouse/services/warehouse.service.ts:126-159` with `HOUSE_BL_KEYS`. An empty value is allowed (clears).
  - `apps/api/services/shipments/controllers/shipmentHouseBlFigures.controller.ts`
  - tests `apps/api/services/shipments/tests/houseBlFigures.test.ts` (pure) and `tests/db/houseBlFigures.db.test.ts`
- Modify:
  - `services/shipment.service.ts`: `setHouseBlFigures(id, actor, value, expected)`.
  - `interfaces/interfaces.ts`: `ShipmentItem.houseBlFigures: string`.
  - the repository's select/map, if the item is built field by field.
- Web:
  - `apps/web/src/app/documents/_components/DocumentReadingWorkflow.tsx` `writeBlDetails` (~1037): read `expected` from the shipment (`api.shipments.shipmentGet` or the item already loaded) and call `api.shipments.shipmentHouseBlFiguresSet(shipmentId, { value, expected })`. Then invalidate the shipment's query key and drop the `warehouse-section` invalidation.
  - `app/shipments/[jobNumber]/tabs/CargoDetailsTab.tsx` (~547): `readHouseBlFigures(shipment.houseBlFigures, shipment.houseBol)`.
  - `client.ts`: the new endpoint and the `houseBlFigures` field.
  - `HOUSE_BL_KEY` stays in `houseBlFigures.ts` only as long as Task 10 needs it; delete it there once nothing uses it.

**Interfaces:**
- Produces:

  ```ts
  // PUT /shipments/:id/house-bl-figures  (expose: true, auth: true)
  interface HouseBlFiguresRequest { id: string; value: string; expected: string }
  interface HouseBlFiguresResponse { houseBlFigures: string }
  export const shipmentHouseBlFiguresSet = api(...)
  // service
  setHouseBlFigures(id: string, actor: { companyID: string; userID: string; role: string }, value: string, expected: string): Promise<string>
  ```

  - Rules: `isUuid` → notFound; `assertMayChangeDetails(existing, …)`; `checkHouseBlFigures(value)`.
  - Inside `shipmentRepository.writeTurn`, the current value `!== expected` → `APIError.aborted("Changed meanwhile: Bill Of Lading details — someone else saved this. Reload to see the latest and save again.")`.
  - Write, plus one audit line (field "House B/L figures").
  - Task 10 reads `ShipmentItem.houseBlFigures`.

- [ ] **Step 1: Write the failing tests**

  ```ts
  // tests/houseBlFigures.test.ts
  it("accepts exactly {houseBol, colli, weightKg, volumeCbm, readAt}", ...)
  it("refuses an extra key, a negative figure, an empty houseBol or a bad readAt", ...) // invalidArgument, message starts "Bill Of Lading details must be"
  it("accepts an empty value (clears)", ...)
  // tests/db/houseBlFigures.db.test.ts
  it("saves the figures when expected matches and returns them on the shipment", ...)
  it("refuses with 'Changed meanwhile' when expected is stale", ...)
  it("is scoped to the caller's company", ...) // another company's shipment id → notFound
  ```

- [ ] **Step 2: Run the pure test to see it fail**

  Expected: FAIL (module missing).

- [ ] **Step 3: Implement the schema, migration, lib, service, controller, client and web writers and readers**

  Generate the migration with `pnpm --filter api db:generate:shipments` and read the SQL: one `ALTER TABLE "shipment" ADD COLUMN "house_bl_figures" text DEFAULT '' NOT NULL`.

- [ ] **Step 4: Run the checks**

  Run: `cd apps/api && npx vitest run services/shipments/tests/houseBlFigures.test.ts`, then `node ~/.claude/bin/test-queue.mjs -- 'pnpm typecheck'`.

  Expected: PASS.

- [ ] **Step 5: Commit** ("House B/L figures are kept on the shipment").

### Task 9: "Due in" list inside Warehouse (C13, D5)

**Files:**
- Create:
  - `apps/api/services/shipments/controllers/_internalWarehouseDueIn.controller.ts`
  - `apps/api/services/warehouseConcept/controllers/warehouseDueIn.controller.ts`
  - `apps/api/services/warehouseConcept/services/dueIn.service.ts`
  - tests `apps/api/services/shipments/tests/db/warehouseDueIn.db.test.ts` and `apps/api/services/warehouseConcept/tests/dueIn.test.ts`
  - web `apps/web/src/hooks/useWarehouseDueIn.ts`, `apps/web/src/app/warehouse-concept/_components/DueInList.tsx`
- Modify:
  - `apps/api/services/shipments/repositories/shipment.repository.ts`: export a `dueInForCompany(companyId, limit)` reusing `WAREHOUSE_PREDICATES.in`, ordered by `etaWarehouse` then `jobNumber`.
  - `apps/web/src/app/warehouse-concept/_components/WarehouseView.tsx`: on the Positions tab, a "Due in" section above the positions table, with a count. It collapses when empty.
  - `client.ts`.

**Interfaces:**
- Produces:

  ```ts
  // shipments: POST /internal/shipments/warehouse-due-in  (expose: false, auth: false)
  interface WarehouseDueInRequest { companyId: string; limit?: number } // default and max 500
  interface WarehouseDueInShipment { shipmentId: string; jobNumber: string; customerName: string; etaWarehouse: string; status: string; dimensionsSummary: string }
  interface WarehouseDueInResponse { shipments: WarehouseDueInShipment[]; truncated: boolean }
  // warehouseConcept: GET /warehouse-concept/due-in  (expose: true, auth: true, requireRole of the roles that may import today: superadmin, admin, manager, user)
  interface DueInResponse { jobs: WarehouseDueInShipment[]; truncated: boolean }
  // dueIn.service.ts
  dueIn(companyId: string): Promise<DueInResponse> // shipments' list minus liveShipmentIdsAmong(companyId, ids)
  ```

- [ ] **Step 1: Write the failing tests**

  ```ts
  // shipments tests/db/warehouseDueIn.db.test.ts (today = Prague day)
  it("lists a job with ETA Warehouse within 7 days, not received", ...)
  it("lists a job whose ETA Warehouse has passed and is not received", ...)
  it("leaves out a job with ETA 7 or more days away, a received one, a released one, one with no ETA Warehouse, a deleted one, another company's", ...)
  it("caps at the limit and says truncated", ...)
  // warehouseConcept tests/dueIn.test.ts (shipments client faked)
  it("leaves out jobs that already have a live position", ...)
  it("keeps jobs whose position was deleted", ...) // liveShipmentIdsAmong excludes deleted
  ```

- [ ] **Step 2: Run the unit test to see it fail**

  Run: `cd apps/api && npx vitest run services/warehouseConcept/tests/dueIn.test.ts`

  Expected: FAIL.

- [ ] **Step 3: Implement the API, then the web**

  - `DueInList` shows Job, Customer, ETA Warehouse, Cargo and Status columns, with checkboxes and a **Bring in** button that calls the existing `importShipments` from `hooks/useWarehouse.ts`. It shows each result with the existing `ImportOutcomeTag`.
  - After the import, invalidate the due-in key and `warehouseTaskKeys`.
  - Empty state: "Nothing is due in the next 7 days."
  - Floor accounts never see it (Positions isn't a floor page).

- [ ] **Step 4: Run the checks**

  Run: `node ~/.claude/bin/test-queue.mjs -- 'pnpm typecheck && cd apps/api && npx vitest run services/warehouseConcept services/shipments'`

  Expected: PASS.

- [ ] **Step 5: Commit** ("Warehouse shows the jobs due in, to bring in ahead of the cargo"), then run `pnpm inventory`.

### Task 10: One shipment Warehouse tab on Warehouse's sections (C2, C5, C7, C8)

**Files:**
- Create `apps/web/src/components/warehouse/` (shared by the shipment page and Warehouse's Remeasurement tab), holding:
  - `ShipmentWarehouseTab.tsx`
  - `JobExtras.tsx` (notes, sent marks, Import Instructions row)
  - `PickupPart.tsx`
  - `RemeasureCompare.tsx`, `remeasuredLines.ts`, `houseBlFigures.ts`, `warehouseUi.ts`, `subTab.ts`, moved from `app/shipments/[jobNumber]/tabs/warehouse/` with their tests
- Merge into that one tab:
  - from `app/shipments/[jobNumber]/tabs/WarehouseTab.tsx`: shipment card, DimensionsEditor with remeasured lines, Inform Operations, the comparison with the B/L row (from `shipment.houseBlFigures`), the acceptance bar, notes, sent marks, Import Instructions row;
  - Warehouse's `app/warehouse-concept/_components/shipmentPart/{WarehouseTab,JobExtras,PickupSection}.tsx`.
- Delete the two old copies.
- Data:
  - `hooks/useWarehouseConceptSection.ts` (job section; `SectionConflictError`);
  - Inform Operations via `api.warehouseConcept.warehouseInformOperationsByShipment` (the existing Concept endpoint; grep its exact client name).
- Pick-up:
  - a job with a live position → Warehouse's pick-up (PIN, ready, payment);
  - no position → empty state "The pick-up is set up once the job is brought into the warehouse." with a **Bring in** button (`importShipments([shipmentId])`) for superadmin, admin, manager and user.
  - Delete `lib/pickupHome.ts` and its test. `hooks/useJobPickupSection.ts` reads Warehouse's only.
- Modify:
  - `app/shipments/[jobNumber]/ShipmentDetailContent.tsx` (render `ShipmentWarehouseTab`);
  - `tabs/RemeasuredCard.tsx` and `hooks/useRemeasureAcceptance.ts` (Concept section and key);
  - `tabs/NotificationsTab.tsx`: both sources open Cargo Details, plus a link "Open in Warehouse" (`remeasurementHref`);
  - `lib/paymentWarnings.ts`: delete `WAREHOUSE_RELEASE_HREF` and replace it with `warehouseReleaseHref(shipmentId)` = Warehouse's Remeasurement / Release for the shipment. Move `remeasurementHref` to `src/lib/warehouseLinks.ts` so both features may import it;
  - `ShipmentDetailContent.tsx` (~133, ~784);
  - `app/warehouse-concept/_components/tabs/RemeasurementTab.tsx` (uses the shared tab);
  - `app/co-loading/_lib/boxUtilization.ts` (import path).

**Interfaces:**
- Consumes:
  - Task 8 `ShipmentItem.houseBlFigures`;
  - `useWarehouseConceptSection(shipmentId, "job")`;
  - `importShipments` from `hooks/useWarehouse.ts`.
- Produces:
  - `<ShipmentWarehouseTab shipment={ShipmentItem} />`;
  - `warehouseReleaseHref(shipmentId: string): string`;
  - `remeasurementHref(shipmentId: string): string` in `src/lib/warehouseLinks.ts`.

- [ ] **Step 1: Move the pure helpers and their tests; write the new link test**

  ```ts
  // src/lib/warehouseLinks.test.ts
  it("sends Ask a manager to release to the shipment's Remeasurement / Release in Warehouse", () => {
    expect(warehouseReleaseHref("abc")).toBe("/warehouse-concept?tab=remeasurement&shipment=abc");
  });
  ```

- [ ] **Step 2: Run the tests**

  Run: `cd apps/web && npx vitest run src/components/warehouse src/lib/warehouseLinks.test.ts`

  Expected: the link test FAILs, and the moved tests pass once their imports are fixed.

- [ ] **Step 3: Build the shared tab; repoint every user; delete the two copies, `pickupHome` and `WAREHOUSE_RELEASE_HREF`**

- [ ] **Step 4: Run the web checks**

  Run: `node ~/.claude/bin/test-queue.mjs -- 'pnpm --filter web typecheck && pnpm --filter web lint && pnpm --filter web test'`

  Expected: PASS. A grep of `apps/web/src/app/shipments`, `apps/web/src/components` and `apps/web/src/hooks` (outside `useWarehouseSection.ts`) for `api.warehouse.` finds nothing.

- [ ] **Step 5: Commit** ("The shipment's Warehouse tab works on Warehouse Concept's sections; one tab for both pages").

### Task 11: Search and the last plain-Warehouse callers (C9)

**Files:**
- Modify `apps/web/src/components/globalSearch/useGlobalSearch.tsx`: delete the plain `warehouse` group (`searchWarehouse`, the links to `/warehouse/<page>/<id>`).
- Grep and remove every remaining web call of `api.warehouse.*` that is outside `app/warehouse/**` and `hooks/useWarehouseSection.ts`.
- Grep and remove every remaining API reference to the `warehouse` client outside `services/warehouse/**`.
- Tests: the global search tests.

- [ ] **Step 1: Write the failing test**

  ```ts
  it("asks the warehouse search once (Warehouse's own) and never the plain one", ...)
  ```

- [ ] **Step 2: Run it to see it fail**

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the check**

  A grep of `apps/api/services` (excluding `services/warehouse/`) for `\bwarehouse\.[a-zA-Z_]+\(` finds nothing. A grep of `apps/web/src` (excluding `app/warehouse/` and `hooks/useWarehouseSection.ts`) for `api\.warehouse\.` finds nothing.

- [ ] **Step 5: Commit** ("Global search reads Warehouse Concept only").

### Task 12: Step-2 gate (lead)

- [ ] **Step 1: Pass the step gate**

  Everything in "Step gate" passes, and the 21 shipments DB tests with the moved mocks are green. Walk §8 smoke items 1–7.

- [ ] **Step 2: Fix and commit any failure in the task that owns it**

---

## Step 3: Remove the plain Warehouse (spec §6.3)

### Task 13: Warehouse dates are written only by Warehouse (D6, C11)

**Files:**
- Modify:
  - `apps/api/services/shipments/lib/shipmentEditRule.ts`: `warehouseReceivedDate` and `warehouseReleasedDate` are refused from people. Add `WAREHOUSE_DATES_BY_WAREHOUSE = "Warehouse Received and Released are set by the warehouse at the gate"`.
  - `services/shipment.service.ts`: the update path refuses either key from a person when its value differs from the stored one (~639 `WAREHOUSE_DATES`, ~1157, ~1679). Delete `isSwitchedJob` and the fence's person path.
  - `services/masterJob.service.ts` (~109, ~123-131, ~394-409) and `lib/masterJobReceived.ts`: a person can no longer set a master job's Warehouse Received day. Delete the fence call.
  - `lib/warehouseFence.ts`: keep only what Warehouse's outbox delivery uses (`TAKE_BACK_FIELD` etc.); delete the person path.
  - Warehouse's outbox delivery into shipments, found by grepping the `warehouseConcept` outbox's shipments call (e.g. `_internalShipmentGateWrite`): still writes the dates, so assert it.
  - Web:
    - `apps/web/src/lib/shipmentEditRule.ts`, `lib/columnConfig.ts`: both dates are `readonly: true`;
    - the shipment detail fields and the master job card, read-only with a tooltip of the same message.
  - If nothing calls `_internalSwitchedJobs` after this, delete it (warehouseConcept) and its client entry.
- Tests:
  - `services/shipments/tests/db/warehouseDayTakeBack.db.test.ts`
  - `writeTurns.db.test.ts`
  - `tests/services/shipment.service.test.ts` (date cases)
  - the master job tests (grep `masterJobReceived`)
  - the web `shipmentEditRule` tests

**Interfaces:**
- Produces: `WAREHOUSE_DATES_BY_WAREHOUSE` (API `lib/shipmentEditRule.ts`). The web has the same string in `src/lib/shipmentEditRule.ts`.

- [ ] **Step 1: Write the failing tests**

  ```ts
  // tests/services/shipment.service.test.ts
  it("refuses a person's Warehouse Received on a job with no position", ...) // failedPrecondition WAREHOUSE_DATES_BY_WAREHOUSE
  it("refuses a person's Warehouse Released", ...)
  it("accepts an update that sends the dates unchanged", ...) // a full-form save echoing stored dates passes
  it("lets the warehouse's outbox delivery write both dates", ...)
  // master job test
  it("refuses a person setting a master job's Warehouse Received day", ...)
  // tests/db/warehouseDayTakeBack.db.test.ts: the take-back of a voided gate day still clears the day.
  ```

- [ ] **Step 2: Run them to see them fail**

  Expected: FAIL.

- [ ] **Step 3: Implement as listed under Files**

  ETA Warehouse/HUB stays editable.

- [ ] **Step 4: Run the checks**

  Run: `node ~/.claude/bin/test-queue.mjs -- 'pnpm typecheck && cd apps/api && npx vitest run services/shipments services/warehouseConcept && cd ../web && npx vitest run src/lib'`

  Expected: PASS.

- [ ] **Step 5: Commit** ("Only the warehouse writes a shipment's Warehouse Received and Released").

### Task 14: Delete the plain Warehouse service, its DB, and Truck Reference

**Files:**
- Delete: `apps/api/services/warehouse/**`, including its tests and migrations.
- Modify:
  - `apps/api/package.json`: delete `db:generate:warehouse`. The plain service has no test folder in `test:db`; confirm.
  - `apps/api/scripts/rebaseline-migrations.ts` (~39-40), the root `zaloha.sh` (~20-21), `engineering_basics/database_standards.md:31` (row), `engineering_basics/encore_db_monitoring_operations.md:22`.
  - Shipments:
    - delete `conceptPositions` / `inWarehouseConcept` (`shipment.service.ts` ~420-431, ~1025, ~1044) and the `filters.warehouse` list filter plus `WAREHOUSE_PREDICATES.stock/out` (keep `in` for Task 9). Grep for other users first;
    - delete `warehouseTruck`: the schema column, the edit-rule entry, `shipmentUpdate.controller.ts:~159`, `interfaces.ts:~297`, and the plate sync (`shipment.service.ts:~1776-1780`, `shipment.repository.ts:~1598-1620`).
  - Migration: shipments, generated; `DROP COLUMN "warehouse_truck"`.
  - `apps/api/lib/operationsNotice.ts` and `shipments/lib/remeasureNotice.ts`: the `RemeasureSource` value `"warehouse"` stays for old rows until Task 16 folds the two.
- Run `pnpm inventory`.

- [ ] **Step 1: Delete and edit as listed; generate the migration**

  Read the SQL: one `DROP COLUMN`.

- [ ] **Step 2: Run the checks**

  Run: `cd apps/api && encore gen wrappers`, then `node ~/.claude/bin/test-queue.mjs -- 'pnpm typecheck && pnpm --filter api test'`.

  Expected: PASS. A grep of `apps/api` for `warehouse_basic|warehouseTruck|_internalPickupPlates\b` finds nothing outside migrations history.

- [ ] **Step 3: Commit** ("The plain Warehouse service, its database and Truck Reference go").

### Task 15: Delete the plain Warehouse web, and the step-3 gate

**Files:**
- Delete:
  - `apps/web/src/app/warehouse/**` (In/Stock/Out, `[shipmentId]`, `_components`, `_lib` and their tests)
  - `hooks/useWarehouseSection.ts`
  - the now-unused files in `app/shipments/[jobNumber]/tabs/warehouse/` and `tabs/WarehouseTab.tsx`, if not already gone in Task 10
- Modify:
  - `components/AppSidebar.tsx`: the plain Warehouse item with In / Stock / Out goes. "Warehouse Concept" stays (renamed in Task 17).
  - `lib/columnConfig.ts`: the Truck Reference column.
  - `client.ts`: the whole `warehouse` namespace and the `warehouseTruck` field.
  - `docs/overview-and-production.md`, `engineering_basics/{naming_convention,folder_structure_and_naming,service_architecture_patterns}.md`, `rules/encore-ts-standards.md:~60-85`: the plain Warehouse lines.
- Run `pnpm --filter web lint:prune` if suppressions dropped.

- [ ] **Step 1: Delete and edit as listed**

- [ ] **Step 2: Run the web checks**

  Run: `node ~/.claude/bin/test-queue.mjs -- 'pnpm --filter web typecheck && pnpm --filter web lint && pnpm --filter web test'`

  Expected: PASS. A grep of `apps/web/src` for `api\.warehouse\.|/warehouse/(in|stock|out)|useWarehouseSection\b` finds nothing.

- [ ] **Step 3: Pass the step gate (lead)**

  Everything in "Step gate" passes. Walk §8 smoke items 1–11 in full, including item 6's date refusal.

- [ ] **Step 4: Commit** ("The plain Warehouse pages go: Warehouse Concept is the warehouse").

---

## Step 4: Rename (spec §6.4). No behaviour change in these tasks

### Task 16: Rename the API service `warehouseConcept` → `warehouse`

**Files:**
- `git mv apps/api/services/warehouseConcept apps/api/services/warehouse`, then:
  - `encore.service.ts`: `new Service("warehouse", …)`.
  - `db/db.ts`: still `new SQLDatabase("warehouse", …)`, unchanged. `db/drizzle.config.ts` gets the new paths.
  - `apps/api/package.json`: `db:generate:warehouseConcept` becomes `db:generate:warehouse`; in `test:db`, `services/warehouseConcept/tests services/warehouseConcept/services` becomes `services/warehouse/tests services/warehouse/services`.
  - `apps/api/scripts/rebaseline-migrations.ts`.
- Paths in every controller:
  - `/warehouse-concept/` → `/warehouse/`;
  - `/internal/warehouse-concept/` → `/internal/warehouse/` (check for duplicates against the existing `/internal/warehouse/expect-arrival` etc.);
  - `/search/warehouse-concept` → `/search/warehouse`;
  - `/warehouse-concept/cron/` → `/warehouse/cron/`.
- Names:
  - `searchWarehouseConcept` → `searchWarehouse`;
  - `_internalConceptPickupPlates` → `_internalPickupPlates`;
  - `conceptPlates.service.ts` → `pickupPlates.service.ts`;
  - `answerFor` comments, plus any other `Concept`/`concept` identifier in the service.
- Callers:
  - `~encore/clients` `warehouseConcept.` → `warehouse.` (shipments 6 files, trucking 2 files);
  - type imports `../../warehouseConcept/interfaces` → `../../warehouse/interfaces`;
  - `trucking/subscriptions/gateStamped.subscription.ts` topics import;
  - `apps/api/lib/warehouseFloor.ts` (names, comments), `lib/rbac.ts` comment, `lib/tests/conceptGuard.test.ts` → `warehouseGuard.test.ts`;
  - every test mock key `warehouseConcept:` → `warehouse:`.
- Stored identifiers:
  - grep the schemas and code for persisted values containing `warehouseConcept` / `concept` (at least `RemeasureSource "warehouseConcept"` in `lib/operationsNotice.ts` and `shipments/lib/remeasureNotice.ts`);
  - fold the source into one value `"warehouse"`;
  - add a shipments migration (custom SQL via `drizzle-kit generate --custom`, reviewed) that rewrites stored rows `'warehouseConcept'` → `'warehouse'` in the columns found;
  - free-text history lines stay.
- Messages and labels: API strings "Warehouse Concept" → "Warehouse", "Trucking Concept" → "Trucking".
- Run `pnpm inventory`.

- [ ] **Step 1: Do the move and the mechanical renames**

  `git mv` first, then the edits, so history follows the files.

- [ ] **Step 2: Check the DB keeps its data**

  1. Before the move, run `./run-local.sh` and create one position.
  2. Stop.
  3. Move.
  4. `encore gen wrappers` and run again.
  5. The position is still listed under `/warehouse/...`.

  Expected: the same row is there, and `encore db conn-uri warehouse` is unchanged.

- [ ] **Step 3: Run the API checks**

  Run: `node ~/.claude/bin/test-queue.mjs -- 'pnpm typecheck && pnpm --filter api test'`

  Expected: PASS. A grep of `apps/api` (case-insensitive, excluding `encore.gen` and migrations history) for `concept` returns only intended English prose, if any.

- [ ] **Step 4: Commit** ("Rename: the warehouseConcept service is the warehouse service").

### Task 17: Rename the web and labels; add the redirects

**Files:**
- `git mv apps/web/src/app/warehouse-concept apps/web/src/app/warehouse`.
- Every href builder: `/warehouse-concept` → `/warehouse` (`src/lib/warehouseLinks.ts`, `glossary.ts` `pickupHref` users, `cameFrom.ts`, `AppSidebar.tsx`, notification links).
- Names:
  - `useWarehouseConceptSection` → `useWarehouseSection`, `SectionConflictError` kept;
  - `WarehouseConceptGate` → `WarehouseGate`;
  - `canSeeConcepts` → `seesPreviewPages` (in `lib/concepts.ts`, renamed `lib/previewPages.ts`);
  - `useCoLoadingWarehouseStates` stays;
  - query keys and local-storage keys containing `concept` renamed.
- Labels:
  - "Warehouse Concept" → "Warehouse", "Trucking Concept" → "Trucking", "Co-Loading Concept" → "Co-Loading", at every site in the spec's three inventories (Trucking: `AppSidebar.tsx:~140`, `TruckingView.tsx:~58`, `cameFrom.ts:~50`, `payables.ts`; Co-Loading: `AppSidebar.tsx:~83`, `co-loading/page.tsx:~4`, `CoLoadingOverview.tsx`, `CoLoadingServicePage.tsx:~82`, `CoLoadingSailingPage.tsx:~119`, `SailingLogTab.tsx:~94`, `BoxUtilizationTab.tsx:~306`, `useGlobalSearch.tsx:~90`, `sales/_lib/nextSailings.ts:~63`; Warehouse: `WarehouseView.tsx`, `GateLogView.tsx`, `ManagersCockpit.tsx`, `useGlobalSearch.tsx:~158`, ReadmeTab, glossary).
  - The glossary's "replaces" column loses entries that refer to the old plain Warehouse.
- `client.ts` (by hand):
  - namespace `warehouseConcept` → `warehouse`;
  - all its paths;
  - renamed endpoint names and types;
  - compare with `pnpm --filter api gen:client:preview`.
- `apps/web/next.config.ts`: add `redirects()`, ordered before any page match:

  ```ts
  { source: "/warehouse-concept", destination: "/warehouse", permanent: true },
  { source: "/warehouse-concept/:path*", destination: "/warehouse/:path*", permanent: true },
  { source: "/warehouse/:old(in|stock|out)", destination: "/warehouse", permanent: true },
  ```

  Old `/warehouse/<shipmentId>` links:
  - `app/warehouse/[taskId]/page.tsx` looks the id up as a task;
  - when it isn't one but is a shipment id, it redirects to that shipment's position (`/warehouse/shipment/<shipmentId>`), else it shows not found.
- Test: `apps/web/src/next.config.test.ts` (new) imports the config and asserts the three redirects exist in that order.

- [ ] **Step 1: Write the failing redirect test**

  ```ts
  it("redirects every old warehouse address", async () => {
    const r = await (await import("../next.config")).default.redirects!();
    expect(r).toEqual(expect.arrayContaining([
      { source: "/warehouse-concept", destination: "/warehouse", permanent: true },
      { source: "/warehouse-concept/:path*", destination: "/warehouse/:path*", permanent: true },
      { source: "/warehouse/:old(in|stock|out)", destination: "/warehouse", permanent: true },
    ]));
  });
  ```

- [ ] **Step 2: Run it to see it fail**

  Run: `cd apps/web && npx vitest run src/next.config.test.ts`

  Expected: FAIL.

- [ ] **Step 3: Do the move, the renames, the labels, the redirects and the `[taskId]` fallback**

- [ ] **Step 4: Run the web checks**

  Run: `node ~/.claude/bin/test-queue.mjs -- 'pnpm --filter web typecheck && pnpm --filter web lint && pnpm --filter web test'`

  Expected: PASS. A grep of `apps/web/src` for `concept` (case-insensitive) returns only intended prose, if any.

- [ ] **Step 5: Commit** ("Rename: Warehouse, Trucking and Co-Loading lose 'Concept'; old addresses redirect").

### Task 18: Docs, final grep, step-4 gate

**Files:**
- `CLAUDE.md`: delete the "Proof-of-concept modules" section and replace it with two lines: Warehouse (`services/warehouse`, `app/warehouse`) has its own guard (floor-role limit, `answerFor`), and the rest register `warehouseRoleGuard`. Non-negotiable 2 is reworded accordingly.
- `AGENTS.md` (if it mirrors CLAUDE.md).
- `rules/encore-ts-standards.md`, `rules/frontend-web.md`, `engineering_basics/*.md`: every `warehouseConcept` / `warehouse-concept` / "Warehouse Concept" (counts in spec §10).
- `docs/overview-and-production.md`.
- `pnpm inventory`.
- The project memory note `project_concept_modules_poc.md`: say the work landed (lead only).

- [ ] **Step 1: Update the docs**

- [ ] **Step 2: Final grep**

  Run: `grep -rniI "concept" apps/api apps/web/src docs rules engineering_basics CLAUDE.md --exclude-dir=node_modules --exclude-dir=encore.gen --exclude-dir=.next -l`

  Expected: only migrations history, this spec and plan, and files whose hits are intended English prose, each one looked at.

- [ ] **Step 3: Pass the step gate (lead)**

  Everything in "Step gate" passes. Walk the full §8 smoke list, including item 12 (redirects).

- [ ] **Step 4: Verify on staging before relying on it** (owner's go needed to deploy)

  After deploy, a position created before the rename is still listed.

- [ ] **Step 5: Commit** ("Docs: one Warehouse; Trucking and Co-Loading are product").
