# Concept modules become the product: design

Date: 16 December 2026. Status: draft for the owner's approval.

## 1. Intent

Warehouse Concept, Trucking and Co-Loading were built as proofs of concept. A superadmin switched them on per company, for a named pilot group, from a cut-over day. The owner has decided they are now **the real product for every company**.

Three outcomes follow:

1. **Open to everyone.** Everyone who would normally use them can: no per-company switch, pilot list, finance list, cut-over day, or "prototype / trial / Concept" notice remains.
2. **One warehouse.** Warehouse Concept replaces the plain Warehouse (`services/warehouse`, DB `warehouse_basic`, `app/warehouse`):
   - every connection the plain Warehouse has with the rest of the app is carried over to Warehouse Concept;
   - the plain Warehouse is then deleted.
3. **No "concept" anywhere.** The service `warehouseConcept` becomes `warehouse`, the pages `/warehouse-concept/…` become `/warehouse/…`, and "Concept" leaves every label, name and stored identifier.

The owner asked for extra care: study the plain Warehouse's connections first, and lose none of them.

## 2. Decisions the owner made

| # | Decision |
|---|---|
| D1 | Becoming the real product, so the switches, pilot lists and prototype notes are **removed**, not just defaulted on. |
| D2 | Warehouse Concept replaces the plain Warehouse, and every connection the plain one had is rebuilt against Warehouse Concept. |
| D3 | The plain Warehouse's **In / Stock / Out pages are dropped** (option A). The gate job (receipt, release checks, hand-over) is the only way cargo goes in and out. The reason: a bulk release is the easiest way around the release checks. |
| D4 | **Full rename** (option C), done as its own final step once the behaviour has moved and been verified, so a big mechanical rename never mixes with a logic change. |
| D5 | **A "Due in" list inside Warehouse** replaces the In page's job. It shows jobs due at the warehouse within 7 days that are not in it yet, with a "Bring in" button using the existing import. Bringing a job in before it arrives creates an expected position, so the pick-up and PIN can be arranged in advance. Not chosen: positions created automatically from the ETA, or no list at all. |
| D6 | **Only the warehouse writes a shipment's Warehouse Received and Released dates, for every job.** People can't type them anywhere, so every receipt and release goes through the gate and its checks. Not chosen: keeping them typable for jobs not in the warehouse (cargo at an outside hub is not tracked this way). |

## 3. Goals, non-goals, anti-goals

**Goals**
- Every company has Warehouse (ex Concept), Trucking and Co-Loading, for every role that would normally use them. Role rules are unchanged; only the pilot/switch gating goes.
- Everything that today runs only for a "switched" company runs for every company.
- Every user-visible connection of the plain Warehouse keeps working against the one warehouse. §6.2 lists them, including the In page's due list (C13).
- Every receipt and release of cargo goes through Warehouse's gate and its checks (D6).
- The plain Warehouse service, its database, its pages and `/warehouse-mode` are gone.
- No "concept" in code names, paths, routes, labels or stored identifiers.

**Non-goals**
- New warehouse features beyond what is needed to replace a connection.
- Rebuilding the In / Stock / Out bulk moves (D3).
- Migrating data out of `warehouse_basic`. The app is not in production and dev data is disposable (CLAUDE.md, non-negotiable 6).
- Changing Trucking's real money rules: manager approvals (`requireManager`), four-eyes on haulier invoices, and the second person above 50,000 CZK (`SECOND_PERSON_ABOVE_CZK`).
- Changing the "slim scope" (§6.1.4). It is a product decision about what launches, not pilot gating.

**Anti-goals** (failure even if it "works")
- A step that leaves any company without a working warehouse.
- A connection silently lost. For example: the License Plate column goes empty, Cargo Details' Accept stops working, or the House B/L check disappears.
- The floor account (role `warehouse`) reaching office endpoints because a guard was simplified.
- Any path that skips Warehouse's release checks (prepayment, customs, PIN).
- The rename mixed with a behaviour change in the same commit.

## 4. Constraints

- **CLAUDE.md non-negotiables:**
  - company scoping from the signed-in request;
  - each service registers `warehouseRoleGuard` (Warehouse keeps its own guard);
  - controller → service → repository, and cross-service calls only through `~encore/clients`;
  - `apps/web/src/lib/api/client.ts` is edited by hand;
  - migrations via `db:generate:<service>` with the SQL reviewed;
  - `pnpm inventory` after any endpoint, table, subscription or cron change;
  - web features import nothing from another feature.
- **Encore names must be unique.** The plain Warehouse already owns the service name `warehouse` and the paths `/warehouse`, `/warehouse/:taskId`, `/warehouse/sections/…`, `/internal/warehouse/pickup-plates`, `/search/warehouse` and `/warehouse-mode`. The rename can only happen after the plain service is deleted.
- **Web routes.** `/warehouse-concept/[taskId]` is a dynamic segment. After the rename, `/warehouse/[taskId]` would catch the old `/warehouse/in`, `/warehouse/stock`, `/warehouse/out` and `/warehouse/<shipmentId>` links, so those need explicit redirects.
- **Database names.**
  - Warehouse Concept's database is already named `warehouse`; the plain one is `warehouse_basic`.
  - The rename therefore keeps the database name: no data moves.
  - The database's owning service changes, though. That must be verified locally, and on staging before it is relied on.
- **Every step leaves a working app**, passing:
  - `encore gen wrappers`;
  - typecheck and lint;
  - unit tests and the database tests (`pnpm --filter api test:db`);
  - `pnpm inventory:check`;
  - the browser smoke list (§8).
- Nothing is merged to `main` or pushed unless the owner asks.

## 5. Approaches (how the work is ordered)

1. **Four steps, each leaving a working app** (chosen). Open everything → move the connections → remove the plain Warehouse → rename. Each step is checked and committed on its own, so a mistake shows up in a small change.
2. **All at once.** One branch does everything. Quicker to write, but it makes one enormous change nobody can review properly, and a broken connection would be hard to trace.
3. **Remove the plain Warehouse first, then open.** Rejected: in between, companies not switched to Warehouse Concept would have no warehouse at all (anti-goal).

The rename is last in every ordering, because of the name collisions in §4.

## 6. The design

### 6.1 Step 1: open everything

At the end of step 1, every company behaves as a "switched" company does today, and Trucking is open to everyone. The plain Warehouse still exists and keeps working for jobs that have no warehouse position. That is exactly today's behaviour for a switched company.

#### 6.1.1 Warehouse Concept: switch, mode and cut-over removed

- **Delete:**
  - the `warehouse_switch` table (migration on the `warehouse` DB);
  - `warehouseSwitch.schema/repository/service/controller`;
  - `_internalWarehouseSwitch.controller.ts` (`switch-state`). Keep `switched-jobs`, rename it later, and drop its switch check so it returns the live positions among the ids;
  - `lib/switchOff.ts`, if nothing else uses it;
  - the parts of `services/switchOver.ts` about mode and cut-over: `warehouseSwitched`, `SWITCHED_ROLES`, `warehouseConceptCallRefusal`, `TRIP_NOT_SWITCHED`, and every "not switched" message.
- **Guard (`warehouseConcept/encore.service.ts`):**
  - remove the switch check (lines ~28-30);
  - **keep** the floor-role check (`warehouseFloorRefusal`, the 27 floor endpoints) and `answerFor` (money and override details hidden from role `warehouse`).
  - Today's switched companies already let every company role in, so this opens nothing a switched company didn't have.
- **Every "off" branch is deleted and the "on" branch stays:**

  | Area | Change |
  |---|---|
  | warehouseConcept | `_internalOperationsFacts`; expect-arrival/departure (`TRIP_NOT_SWITCHED`); `exceptionsForShipments` |
  | warehouseConcept | `warehouseStates` (Invoicing's prepayment is always checked); `container.service` `switched` flag |
  | warehouseConcept | `chargesToBill` (`NOT_SWITCHED_YET` goes); `voidTakeBack` (`takesDaysBack` is always true) |
  | warehouseConcept | `shipmentOutbox` take-back; `shipmentFollow` `carriesOver` (see the carry-again note below) |
  | shipments | `isSwitchedJob` (the date fence: see the fail-closed note below) |
  | shipments | `masterJob` Warehouse Received fence; `coLoadingWarehouseFacts` (`warehouseShown`, roll/Departed facts, VGM line) |
  | shipments | `pickupReadyOf` (customer tracking page); `managersCockpitHandover` |
  | trucking | `warehouseLink`/`ltlRules` (`LTL_NOT_SWITCHED` and `LTL_SWITCH_UNKNOWN` go, LTL is always allowed); OS&D exceptions |
  | plain warehouse (until step 3) | `assertNotSwitched`/`switchedAmong`/`ensureForShipments` treat every company as switched; plates as switched; `/warehouse-mode` removed |

- **Web:**
  - delete `useWarehouseMode`, `useWarehouseSwitch`, `canSeeWarehouseConcept` and the `SWITCHED_ROLES` copy in `lib/concepts.ts`;
  - delete `WarehouseConceptGate`'s switch logic and `_lib/conceptGate.ts`. The gate keeps only the routing of the floor account;
  - delete `SwitchOverCard`, the plain Warehouse's switched banner (`switchedBanner.ts`) and `useNavUser`'s `warehouseSwitched`/`warehouseUnknown`;
  - every consumer takes today's "switched" branch:
    - AppShell: the floor account always goes to the floor, and "The warehouse is not switched on yet" goes;
    - NotificationsTab, PickupSection, `useJobPickupSection`, ChargesToBillCard and `useChargesToBill`, ManagersCockpit (the full cockpit for admins and managers);
    - global search (the Warehouse group for every role except floor), `useWarehouseHandovers` (the bell).
  - Menu: the Warehouse (ex Concept) item for admin, manager and user. The separate "Warehouse Managers" item goes; managers reach it inside Warehouse.
- **Wording that described the switch goes or is rewritten:**
  - ReadmeTab's "prototype" box and "Your company works in Warehouse Concept";
  - `gate-log/_lib/history.ts:140`, `_lib/glossary.ts:113`, `ContainerDetail.tsx:301`, `StrippingTally.tsx:390`, `settings/_components/UsersManager.tsx:33`.
- `lib/warehouseRole.ts`: remove `/warehouse-mode` from the floor account's allow-list.
- **Carry-again (my call).**
  - Today the 5-minute follow (`shipmentFollow.service.ts`) carries a Warehouse Received/Released day typed in Shipments into a position nobody has worked yet. It runs only while mode is "concept".
  - With one warehouse, people can't type those days on a job that has a position (the fence), and the gate's own days are already excluded. Its only job was the hand-over from the live Warehouse, so it is **removed**.
  - The customs follow in the same cron stays.
  - The **import** (`POST /warehouse-concept/import`, idempotent) stays: it is how a company brings cargo already in stock into the warehouse. Its "carried over" wording loses the cut-over text.
- **Date fence during steps 1 and 2.**
  - The fence (`isSwitchedJob`, `lib/warehouseFence.ts`) and the master job's Warehouse Received fence work as today, minus the switch condition: a job with a position has warehouse-only dates.
  - The plain In/Stock/Out pages still write dates for jobs without a position until step 3.
  - From step 3, people can't write these dates at all (D6, §6.3), so the fence's person check is no longer needed.

#### 6.1.2 Trucking: switch, pilot and finance lists, cut-over removed

- **Delete:**
  - the `trucking_switch` table (migration on the trucking DB);
  - `truckingSwitch.schema/repository/service/controller`, i.e. `GET/PUT /trucking/switch` and `GET /trucking/access`;
  - `_internalTruckingSwitch`;
  - `lib/switchOver.ts` (`truckingOpen`, `onPilot`, `PILOT_ROLES`, `everSwitchedOn`, `jobBeforeCutoverRefusal`, `NOT_OPEN`);
  - `truckingConceptGuard`. All it checks is switch and pilot membership; real permissions are per endpoint (`requireRole`, `requireManager`), and `warehouseRoleGuard` stays.
- **The finance list grants no permission anywhere**, so removing it leaves no action without an owner. Every money action is held by its role today: approve, mark paid/unpaid, the Pohoda export and reject are a manager's (`MANAGER_ROLES`).
- **Callers take the "open" branch:**

  | Service | Change |
  |---|---|
  | quotes | road pricing (`TRUCKING_NOT_OPEN` goes) |
  | invoicing | `truckingSight`/`seesTruckingConcept`: Accounts Payable "Expected" rows, the haulier invoice block and supplier "owed" are always shown; the "unavailable" state goes |
  | shipments | `truckingHold` → `liveOf`: a job's cancel or customer change is always held by live consignments; `customerPods` are always shown |
  | trucking | the VAT register cron runs for every company; `consignment.service` cut-over refusal goes |

- **Go-live checklist becomes a setup checklist:**
  - its real items stay: sell/buy prices, service levels, settings, carrier conditions, ADR adviser, e-mail, fuel index, insurance;
  - the switch, pilot desk, finance, pilot hauliers, "sales owner not on the pilot list" and rehearsal items go;
  - "Fine for a pilot without dangerous goods" is reworded.
- **Product rules that were born during the pilot stay** (for example, ADR goes FTL only, and haulier invoices are entered blind). Only wording that mentions "pilot", "trial" or "prototype" changes.
- **Web:**
  - delete `useTruckingAccess` (with `useCanUseTrucking`, `useTruckingInCompany`, `isTruckingClosed`), `TruckingGate`'s switch redirect, `TruckingSwitchCard`, `_lib/switchText.ts` and TruckingReadme's "Going live" section;
  - every hook user shows its content: Accounts Payable, Customers (the haulier role option, registration link, add customer, CRM card), the customer detail "trucking"/"sites" tabs, Sales approvals and the QuoteWorkflow road price, the shipment Costs tab, TripMarker and NotificationBell;
  - menu: Trucking for superadmin, admin, manager and user.

#### 6.1.3 Co-Loading

- Remove the trial notice (`CoLoadingOverview.tsx:68-76`, `_lib/services.ts` `trialNotice`).
- The "Concept" wording goes in step 4 with the rest.
- Its warehouse facts already follow §6.1.1.

#### 6.1.4 Superadmin-only preview pages (kept)

- `slimScope.ts` hides from everyone but a superadmin:
  - the labour/equipment page, the utilisation and library reports, the dock KPI and the Claims register;
  - Read me is shortened.
- This is the "launch with the minimum" scope decision, so it **stays**.
- `canSeeConcepts` keeps working for it and is renamed in step 4 (e.g. `seesPreviewPages`).
- Deleted:
  - `seesConcepts` (API), which has no use left after this step;
  - the unused `SuperadminOnly.tsx`, `useCanSeeConcepts` and `CONCEPT_PATHS`.

### 6.2 Step 2: move the plain Warehouse's connections

At the end of step 2, nothing in the app calls the plain Warehouse. Its pages still exist but nothing links to them.

| # | Connection (today, plain Warehouse) | After |
|---|---|---|
| C1 | **License Plate column** (shipment grids, detail): `warehouse._internalPickupPlates` from the plain pick-up rows | Shipments calls Warehouse's `_internalConceptPickupPlates` directly. A job without a warehouse position has no plate there. |
| C2 | **Pick-up** (shipment Warehouse tab → Pick-up; Customs card via `useJobPickupSection`) | Always Warehouse's pick-up (`PickupSection`, PIN, ready, payment). A job without a position shows an empty state saying the pick-up is set up once the job is brought into the warehouse. It offers "Bring in" (the same import as C13) to roles that may import. The read-only plain view and `pickupHome` go. |
| C3 | **Remeasured lines → Cargo Details' Accept** (`shipment.service.ts` `acceptRemeasurement` reads plain section `job.remeasure_rows`; web `RemeasuredCard`, `useRemeasureAcceptance`) | New internal endpoint on Warehouse, e.g. `_internalJobSection({ companyId, shipmentId })`, returning `remeasure_rows` and `inform_operations_sent` of the job section. `acceptRemeasurement` compares `expected` against it, exactly as now. The web reads the section through `useWarehouseConceptSection` and invalidates its key. The key names and the JSON format are the same in both services (`JOB_KEYS`). |
| C4 | **House B/L figures** (Document Reading writes `job.house_bl_figures` with `expected`; Cargo Details and the Warehouse tab's comparison read it) | **Stored on the shipment** (my call: they describe the shipment's document, and a job outside the warehouse has one too). Shipments migration: a text column `house_bl_figures` (default ''). A shipments endpoint sets it with `{ value, expected }` and the plain service's validation (`warehouse.service.ts:126-159`). Document Reading, Cargo Details and the comparison read it from the shipment. |
| C5 | **Shipment's Warehouse tab** (plain `tabs/WarehouseTab.tsx`: shipment card, remeasured lines, Inform Operations, comparison, notes, VGM/survey/remeasurement "sent" marks, Import Instructions row, Pick-up sub-tab) | One Warehouse tab that reads and writes Warehouse's job section (same keys), with the House B/L row from C4 and the Import Instructions row kept. Today there are two near-copies (the plain tab and Warehouse's `shipmentPart/WarehouseTab`, used by its Remeasurement tab). They become **one** implementation, placed where both the shipment page and Warehouse's Remeasurement tab may import it without one feature importing another (e.g. `src/components/warehouse/`). It works for a job with no position as it does today: Warehouse's `getSection`/`patchSection` fall back to the shipment's own row. |
| C6 | **Inform Operations** (plain `POST /warehouse/inform-operations`) | Warehouse's `informOperationsByShipment`, already there. |
| C7 | **Remeasure alert** (NotificationsTab: source "warehouse" → Cargo Details; "warehouseConcept" → Warehouse's Remeasurement) | Both lead to Cargo Details, where Accept now works for the warehouse's lines, plus a link to Warehouse's Remeasurement. |
| C8 | **"Ask a manager to release"** (`WAREHOUSE_RELEASE_HREF = "/warehouse/stock"`, `lib/paymentWarnings.ts`) | Points at that job's release in Warehouse (its position's Remeasurement / Release, `positionRemeasurementHref`). |
| C9 | **Global search** (plain `searchWarehouse`: WHCZ/TCZ, links to `/warehouse/<page>/<id>`) | The plain group goes. Warehouse's group (`searchWarehouseConcept`) is searched for every role except floor (§6.1.1). |
| C10 | **References** (WHCZ from In → Receive, TCZ trucks from Stock) | Warehouse's WCZ references, already written onto the shipment's `warehouseReference` by its outbox. No WHCZ or TCZ is issued again. |
| C11 | **Warehouse dates on the shipment** | Written only by Warehouse, through its outbox (D6). Steps 1 and 2 keep today's fence; step 3 removes every person's way to write them (§6.3). |
| C12 | **Floor account allow-list** (`/warehouse-mode`) | Removed in step 1. |
| C13 | **The In page's due list** (`WAREHOUSE_PREDICATES.in` in `shipment.repository.ts`: not received, not released, ETA Warehouse/HUB set and less than 7 days away or passed) | **A "Due in" list inside Warehouse** (D5): the same rule, minus jobs that already have a live position. It is answered by the server in one call: Warehouse asks Shipments for the due jobs through an internal endpoint and leaves out its own positions. The browser does not join two lists. "Bring in" sends the ticked jobs to the existing import (`POST /warehouse-concept/import`, up to 200, idempotent), which creates expected positions. It sits in Warehouse's positions area (where exactly is the builder's call), for the roles that may import today. |

Also in step 2:
- Shipments' tests that mock the `warehouse` client move to the Warehouse calls they now make (21 db test files and `shipment.service.test.ts`; see the inventory in §10).
- The `RemeasureSource` union keeps both values until step 4.

### 6.3 Step 3: remove the plain Warehouse

- **API:** delete `apps/api/services/warehouse/**`:
  - the 13 endpoints;
  - the `warehouse_task`/`warehouse_section` tables and the DB declaration `warehouse_basic`;
  - the subscription `warehouse-basic-shipment-deleted`;
  - its tests.
- **Shipments:**
  - delete `conceptPositions`/`inWarehouseConcept` and the `filters.warehouse` list filter (in/stock/out), if nothing else uses it;
  - the `in` rule lives on only behind C13's internal endpoint.
- **Warehouse dates become warehouse-only (D6):**
  - Shipments refuses `warehouseReceivedDate` and `warehouseReleasedDate` from any person's update: the shipment update, the master job's Warehouse Received day (`masterJob.service.ts`, `lib/masterJobReceived.ts`), and any other person-facing writer the builder finds;
  - only Warehouse's outbox delivery (its stamps and take-backs) writes them;
  - the web shows them read-only everywhere: detail, grid and master job (`lib/shipmentEditRule.ts` on both sides, `columnConfig`);
  - the fence's person check (`isSwitchedJob`, `lib/warehouseFence.ts`'s person path) and `_internalSwitchedJobs` go, if nothing else uses them;
  - ETA Warehouse/HUB stays editable: it is the plan, not the fact.
- **`warehouseTruck` (my call):**
  - Only the plain Stock/Out pages write the shipment column `warehouseTruck` (TCZ), so after this step nothing writes it.
  - Remove it: the column (migration), its "Truck Reference" grid column (`lib/columnConfig.ts`), the edit-rule entries, the update field and the truck-plate sync (`shipment.service.ts:1776-1780`, `shipment.repository.ts:1598-1620`).
- **Web:**
  - delete `app/warehouse/**`, `hooks/useWarehouseSection.ts` and `hooks/useWarehouseMode.ts` (if not gone in step 1), the plain `tabs/warehouse/*` that C5 replaced, and their tests;
  - menu: the plain Warehouse item with In / Stock / Out goes;
  - `client.ts`: the `warehouse` namespace goes.
- **Scripts and docs:** `apps/api/scripts/rebaseline-migrations.ts`, `zaloha.sh`, the `db:generate:warehouse` and `test:db` scripts, and `engineering_basics/database_standards.md`'s DB table.
- **Live data:** dropping `warehouse_basic` removes the notes, marks, pick-up rows and B/L figures stored there. Dev data is disposable. Cargo already in stock in dev is brought in with Warehouse's import (§6.1.1), which is idempotent. No new tool is built for it.

### 6.4 Step 4: rename (no behaviour change)

Rules:

- **API:**
  - `services/warehouseConcept` → `services/warehouse`, `new Service("warehouse")`;
  - the DB stays `warehouse`; the migrations folder and drizzle config move with the service;
  - `db:generate:warehouseConcept` becomes `db:generate:warehouse`, and the `test:db` folders are updated.
- **Paths:**
  - `/warehouse-concept/…` → `/warehouse/…` (139);
  - `/internal/warehouse-concept/…` → `/internal/warehouse/…`, checked against Warehouse's existing `/internal/warehouse/*` Trucking paths for duplicates;
  - `/search/warehouse-concept` → `/search/warehouse`;
  - the `/warehouse-concept/cron/*` paths.
- **Names:** every `Concept` in an endpoint, type, file or function name (e.g. `searchWarehouseConcept`, `_internalConceptPickupPlates`, `useWarehouseConceptSection`, `WarehouseConceptGate`, `canSeeConcepts`).
- **Callers:**
  - `~encore/clients` `warehouseConcept.` → `warehouse.`;
  - type imports `../../warehouseConcept/interfaces` → `../../warehouse/interfaces`;
  - Trucking's `topics.ts` import;
  - `lib/warehouseFloor.ts` endpoint names, `lib/rbac.ts` comments.
- **Web:**
  - `app/warehouse-concept` → `app/warehouse`;
  - redirects in `next.config`: `/warehouse-concept/:path*` → `/warehouse/:path*`, and the old plain links `/warehouse/in|stock|out` and `/warehouse/<shipmentId>` → `/warehouse` (before the `[taskId]` route catches them);
  - hrefs built in code (`remeasurementHref`, `positionRemeasurementHref`, labels and QR targets if any);
  - query keys and local-storage keys (saved UI preferences may reset: acceptable).
- **Stored identifiers:**
  - a migration rewrites stored values that carry "concept", e.g. `RemeasureSource "warehouseConcept"` → `"warehouse"` (one value from then on);
  - the builder lists every stored identifier first;
  - free-text history lines already written stay as they are.
- **Labels:**
  - "Warehouse Concept" → "Warehouse", "Trucking Concept" → "Trucking", "Co-Loading Concept" → "Co-Loading";
  - all sites in the three inventories, including the global search labels and `nextSailings.ts`.
- **Generated:** `encore gen wrappers`; `client.ts` edited by hand (namespace and paths), compared with `pnpm --filter api gen:client:preview`.
- **Unchanged names** (they carry no "concept"):
  - topic `warehouse-gate-stamped`;
  - subscriptions `warehouse-shipment-deleted`, `warehouse-shipment-parties-changed`, `trucking-gate-stamped`;
  - crons `warehouse-*`;
  - bucket `warehouse-gate-files`.
- **Verify the database continuity:**
  - locally, a position created before the rename is there after it;
  - on staging, the same check before anything depends on it.
- **Final check:** a case-insensitive grep for `concept` over `apps/`, `docs/`, `rules/`, `engineering_basics/` and `CLAUDE.md` shows nothing but intended words (e.g. the English word in prose, if any).

## 7. Security and attack surface

- **No new public endpoint.** Two new internal endpoints (C3, C13), company-scoped by the caller's actor, and one guarded Warehouse endpoint for the Due in list.
- **One new shipments endpoint** for House B/L figures (C4). It is `auth: true` and company-scoped, and it takes the role check that Document Reading's writes take today.
- **Guards:**
  - Warehouse loses its switch check but keeps the floor-role limit and `answerFor`;
  - Trucking loses `truckingConceptGuard` (pilot membership only);
  - `warehouseRoleGuard` stays everywhere;
  - the floor account's reach is unchanged: tests in `lib/tests/conceptGuard.test.ts` / `warehouseRole.test.ts` are rewritten to prove it.
- **Trucking's public haulier endpoints** (`/portal/*`, `/public/transport-orders/*`) are untouched.
- **More roles reach Trucking and Warehouse:** admin, manager and user in every company. The per-endpoint role checks (`requireRole`, `requireManager`, four-eyes) are what protect money actions, and they stay.

## 8. Verification for each step

- **Automated:** `cd apps/api && encore gen wrappers`; `pnpm typecheck`; `pnpm lint`; `pnpm test`; `pnpm --filter api test:db`; `pnpm inventory:check`.
  - Heavy commands go through the local test queue.
  - Revert the `encore.dev` bump that `gen wrappers` makes before committing.
- **Browser smoke**, as an admin, a user and the floor account of a company that was never switched, after steps 1, 2, 3 and 4:
  1. Warehouse opens. A job due within 7 days shows under "Due in"; "Bring in" makes it an expected position, and its pick-up can then be set up. The gate job: receive it, release it with the PIN and the hand-over. The release checks still refuse an unpaid or uncleared job.
  2. The floor account lands on the floor and cannot open an office page.
  3. Shipment detail → Warehouse tab: notes, sent marks, remeasured lines, Inform Operations, the comparison with the House B/L row, the Pick-up sub-tab.
  4. Cargo Details: the Remeasured card and Accept; the House B/L check on a sea consolidation.
  5. Document Reading saves House B/L figures, and Cargo Details shows them.
  6. The shipment grid's License Plate column shows a pick-up plate. From step 3, Warehouse Received/Released can't be typed on the shipment detail, the grid or the master job, and the server refuses them if sent.
  7. Global search finds a WCZ reference.
  8. Trucking opens for a user: book FTL and LTL, plan a trip, enter a haulier invoice, approve it as a second manager. The 50,000 CZK rule still holds.
  9. Sales: road pricing on a quote. Accounts Payable shows the Trucking rows.
  10. Co-Loading: the sailing's Warehouse column and VGM line; no trial notice.
  11. Customer tracking page: "ready for pick-up" and PODs.
  12. Step 4 only: the old `/warehouse-concept/...` and `/warehouse/in` links redirect.

## 9. Docs to update (with the step that changes them)

- **CLAUDE.md:**
  - "Proof-of-concept modules" is rewritten: there is one Warehouse, and Trucking and Co-Loading are product;
  - "Warehouse Concept has its own guard" becomes "Warehouse has its own guard".
- **`rules/encore-ts-standards.md`, `rules/frontend-web.md`:** guard and concept sections.
- **`engineering_basics/`:** `database_standards.md`, `naming_convention.md`, `folder_structure_and_naming.md`, `encore_db_monitoring_operations.md`, `service_architecture_patterns.md` and the regenerated `inventory.md`.
- **`docs/overview-and-production.md`:** the lines saying they won't go to production, and the go-live item "keep Trucking and Warehouse Concept switched off".
- **In-app Read me texts** (Warehouse, Trucking).
- **The project memory note**, already updated.

## 10. Inventory (where the builder starts)

Three read-only sweeps of 16 December 2026 list every site with `file:line`:
- the plain Warehouse's dependents (API, web, 21 shipments db tests, other tests, docs);
- every Warehouse Concept switch branch (API, web, guard, carry-over, rename surface and counts);
- every Trucking/Co-Loading switch site (API callers, web hook users, 22 test files, the `trucking_switch` DDL).

The plan should start from them and re-grep, since line numbers drift.

Rename scale, for sizing step 4:
- about 2,300 code occurrences of `warehouseConcept` / `warehouse-concept` / `WarehouseConcept` / `Warehouse Concept` outside generated code;
- 151 Warehouse endpoints;
- 12 web pages under `/warehouse-concept`.

## 11. My calls (for the owner to check)

1. Carry-again is removed; the import stays (§6.1.1).
2. A job without a warehouse position has no pick-up until it is brought in, and no plate from the warehouse (C1, C2).
3. House B/L figures move onto the shipment (C4).
4. The two near-copies of the shipment's Warehouse tab become one shared implementation (C5).
5. `warehouseTruck` (TCZ) is removed with its grid column (§6.3).
6. The Trucking go-live checklist stays as a setup checklist without its pilot items (§6.1.2).
7. Slim scope stays; `canSeeConcepts` is renamed, not removed (§6.1.4).
8. Stored identifiers are renamed by migration; free-text history is left as written (§6.4).
9. The Due in list is computed on the server (C13).

## 12. Left to the builder

- The exact cut between steps 1 and 2 where a file is touched by both, as long as each step ends with a working app.
- Names of the new internal endpoint, the House B/L endpoint and the shared tab's folder.
- Copy for the empty states and the reworded notices.
- Whether WHCZ-typed numbers are still accepted by Warehouse search (no WHCZ is issued again).
- The order of commits inside a step.

## 13. Risks

- **The service rename on Encore Cloud.** The DB `warehouse` changes owning service. Verify on staging; if it fails, the fallback is to accept the data loss (pre-production).
- **Behaviour newly on for every company:**
  - Co-Loading's roll and Departed refusals by warehouse facts;
  - LTL needing a warehouse position;
  - the cancel hold from live consignments;
  - Invoicing's prepayment check at release;
  - the VAT register cron for all companies.

  These were tested only for switched or pilot companies. The smoke list covers the main paths; the db tests that set "switched" up become the default.
- **Size.** Step 4 touches about 300 files mechanically. Keep it free of any behaviour change so its review is "does it still pass".
