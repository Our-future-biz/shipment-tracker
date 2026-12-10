// The inventory of what the backend declares, read from the code: services and their guards, databases (with
// the local backup's coverage), roles, Pub/Sub topics and subscriptions, cron jobs, outbox tables, buckets,
// secrets, environment variables and the public endpoints. It writes engineering_basics/inventory.md, so the
// docs never keep such lists by hand again - they drifted every time something was added.
//
//   pnpm inventory          (re)write engineering_basics/inventory.md
//   pnpm inventory:check    exit 1 when the file is not what the code says (for CI)
//
// It parses the source with the TypeScript compiler (no Encore runtime, no database), so it runs anywhere.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(apiRoot, "../..");
const outFile = path.join(repoRoot, "engineering_basics/inventory.md");

/** The app's own source: services/ and lib/, without tests, generated code or dependencies. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (["node_modules", "encore.gen", "tests"].includes(name)) continue;
      out.push(...sourceFiles(full));
    } else if (name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

const rel = (file: string) => path.relative(apiRoot, file).split(path.sep).join("/");
/** The service a file belongs to ("" for lib/). */
const serviceOf = (file: string) => rel(file).match(/^services\/([^/]+)\//)?.[1] ?? "";

const str = (n: ts.Node | undefined): string | undefined => (n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined);

/** The properties of an object literal, as their source text (strings without quotes). */
function props(n: ts.Node | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!n || !ts.isObjectLiteralExpression(n)) return out;
  for (const p of n.properties) {
    if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
      out[p.name.text] = str(p.initializer) ?? p.initializer.getText();
    }
  }
  return out;
}

/** The name of the variable a declaration is assigned to (`export const x = new Topic(...)` → "x"). */
function declaredName(n: ts.Node): string {
  let p: ts.Node | undefined = n.parent;
  while (p && !ts.isVariableDeclaration(p) && !ts.isSourceFile(p)) p = p.parent;
  return p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) ? p.name.text : "";
}

interface Endpoint { name: string; service: string; file: string; method: string; path: string; expose: boolean; auth: boolean }
interface Cron { name: string; service: string; file: string; title: string; when: string; endpoint: string }
interface Topic { name: string; varName: string; service: string; file: string; guarantee: string }
interface Subscription { name: string; service: string; file: string; topicVar: string }
interface Named { name: string; service: string; file: string; extra?: string }

const endpoints: Endpoint[] = [];
const crons: Cron[] = [];
const topics: Topic[] = [];
const subscriptions: Subscription[] = [];
const databases: Named[] = [];
const sharedDatabases: Named[] = [];
const buckets: Named[] = [];
const secrets: Named[] = [];
const tables: Named[] = [];
const outboxTables: Named[] = [];
const envVars: Named[] = [];
const services: { name: string; dir: string; guards: string[] }[] = [];

for (const file of [...sourceFiles(path.join(apiRoot, "services")), ...sourceFiles(path.join(apiRoot, "lib"))]) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ES2022, true);
  const service = serviceOf(file);
  const at = { service, file: rel(file) };

  const visit = (n: ts.Node): void => {
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression)) {
      const [first, second] = n.arguments ?? [];
      switch (n.expression.text) {
        case "Service": {
          const middlewares = second && ts.isObjectLiteralExpression(second) ? second.properties.find((p) => p.name?.getText() === "middlewares") : undefined;
          const list = middlewares && ts.isPropertyAssignment(middlewares) && ts.isArrayLiteralExpression(middlewares.initializer) ? middlewares.initializer.elements : [];
          const guards = list.map((e) => (ts.isIdentifier(e) ? e.text : ts.isCallExpression(e) && e.expression.getText() === "middleware" ? "own middleware (inline)" : e.getText()));
          services.push({ name: str(first) ?? "?", dir: service, guards });
          break;
        }
        case "SQLDatabase":
          databases.push({ name: str(first) ?? "?", ...at });
          break;
        case "Topic":
          topics.push({ name: str(first) ?? "?", varName: declaredName(n), guarantee: props(second).deliveryGuarantee ?? "", ...at });
          break;
        case "Subscription":
          subscriptions.push({ name: str(second) ?? "?", topicVar: first?.getText() ?? "", ...at });
          break;
        case "CronJob": {
          const o = props(second);
          crons.push({ name: str(first) ?? "?", title: o.title ?? "", when: o.schedule ?? `every ${o.every ?? "?"}`, endpoint: o.endpoint ?? "", ...at });
          break;
        }
        case "Bucket": {
          const o = props(second);
          buckets.push({ name: str(first) ?? "?", extra: o.public === "true" ? "public" : "private", ...at });
          break;
        }
      }
    }
    if (ts.isCallExpression(n)) {
      const callee = n.expression.getText();
      const [first, second] = n.arguments;
      if (callee === "secret" && str(first)) secrets.push({ name: str(first)!, ...at });
      if (callee === "SQLDatabase.named" && str(first)) sharedDatabases.push({ name: str(first)!, ...at });
      if ((callee === "api" || callee.startsWith("api.")) && first && ts.isObjectLiteralExpression(first)) {
        const o = props(first);
        endpoints.push({ name: declaredName(n), method: (o.method ?? "*").replace(/["'[\]\s]/g, ""), path: o.path ?? "", expose: o.expose === "true", auth: o.auth === "true", ...at });
      }
      if (callee === "pgTable" && str(first)) {
        tables.push({ name: str(first)!, ...at });
        if (second && ts.isObjectLiteralExpression(second) && second.properties.some((p) => ts.isSpreadAssignment(p) && p.expression.getText() === "outboxColumns")) {
          outboxTables.push({ name: str(first)!, ...at });
        }
      }
    }
    if (ts.isPropertyAccessExpression(n) && n.expression.getText() === "process.env") envVars.push({ name: n.name.text, ...at });
    ts.forEachChild(n, visit);
  };
  visit(source);
}

// Roles: the ROLES list in lib/rbac.ts.
const rbac = readFileSync(path.join(apiRoot, "lib/rbac.ts"), "utf8");
const roles = [...(rbac.match(/export const ROLES = \[([^\]]*)\]/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);

// Which databases the local backup (zaloha.sh) dumps.
const zaloha = existsSync(path.join(repoRoot, "zaloha.sh")) ? readFileSync(path.join(repoRoot, "zaloha.sh"), "utf8") : "";
const backedUp = new Set((zaloha.match(/^DBS="([^"]*)"/m)?.[1] ?? "").split(/\s+/).filter(Boolean));

const migrationsOf = (service: string) => {
  const dir = path.join(apiRoot, "services", service, "db/migrations");
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".sql")).length : 0;
};

// ---- the document ----

const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);
const cell = (s: string) => s.replace(/\|/g, "\\|");
const code = (s: string) => (s ? `\`${cell(s)}\`` : "");
function table(head: string[], rows: string[][]): string {
  if (!rows.length) return "_None._\n";
  return [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n") + "\n";
}

const exposed = endpoints.filter((e) => e.expose);
const publicEndpoints = exposed.filter((e) => !e.auth);
const endpointPath = new Map(endpoints.map((e) => [e.name, e]));
const topicByVar = new Map(topics.map((t) => [t.varName, t]));
const tablesOf = (service: string) => tables.filter((t) => t.service === service).length;
const dbOf = (service: string) => databases.filter((d) => d.service === service).map((d) => d.name);

const lines: string[] = [];
const out = (s = "") => lines.push(s);

out("# Backend Inventory");
out();
out("<!-- Generated by apps/api/scripts/inventory.ts. Do not edit by hand: run `pnpm inventory`. -->");
out();
out("Everything below is read from the code by `pnpm inventory` (`apps/api/scripts/inventory.ts`). Do not edit this file by hand: change the code and run the script again. `pnpm inventory:check` fails when the file is out of date.");
out();
out("| What | Count |");
out("|---|---|");
for (const [what, n] of [
  ["Services", services.length],
  ["Databases", databases.length],
  ["Tables", tables.length],
  ["Migrations", services.reduce((sum, s) => sum + migrationsOf(s.dir), 0)],
  ["Endpoints the web can call (`expose: true`)", exposed.length],
  ["…of which public (`auth` not `true`)", publicEndpoints.length],
  ["Internal endpoints (`expose: false`)", endpoints.length - exposed.length],
  ["Pub/Sub topics", topics.length],
  ["Pub/Sub subscriptions", subscriptions.length],
  ["Cron jobs", crons.length],
  ["Outbox tables", outboxTables.length],
  ["Buckets", buckets.length],
  ["Secrets", new Set(secrets.map((s) => s.name)).size],
] as const) out(`| ${what} | ${n} |`);
out();

out("## Services");
out();
out("Every service registers a guard that runs before each endpoint the web can call. See \"Service guards\" in `rules/encore-ts-standards.md`.");
out();
out(table(
  ["Service", "Database", "Guards (middlewares)", "Endpoints (exposed / internal)", "Tables", "Migrations"],
  [...services].sort((a, b) => a.dir.localeCompare(b.dir)).map((s) => {
    const own = endpoints.filter((e) => e.service === s.dir);
    const exp = own.filter((e) => e.expose).length;
    return [code(s.dir), dbOf(s.dir).map(code).join(", ") || "—", s.guards.map(code).join(", ") || "**none**", `${exp} / ${own.length - exp}`, String(tablesOf(s.dir)), String(migrationsOf(s.dir))];
  }),
));

out("## Roles");
out();
out(`From \`lib/rbac.ts\`: ${roles.map(code).join(", ")}.`);
out();

out("## Databases");
out();
out("One Postgres database per service, declared with `new SQLDatabase(...)`. \"Local backup\" says whether `zaloha.sh` dumps it.");
out();
out(table(
  ["Database", "Service", "Declared in", "Local backup"],
  [...databases].sort(byName).map((d) => [code(d.name), code(d.service), code(d.file), backedUp.has(d.name) ? "yes" : "**missing from zaloha.sh**"]),
));
if (sharedDatabases.length) {
  out("Databases used by another service through `SQLDatabase.named(...)`:");
  out();
  out(table(["Database", "Used by", "In"], [...sharedDatabases].sort(byName).map((d) => [code(d.name), code(d.service), code(d.file)])));
}

out("## Pub/Sub topics");
out();
out(table(
  ["Topic", "Published by", "Delivery", "Subscribers"],
  [...topics].sort(byName).map((t) => [
    code(t.name),
    code(t.service),
    t.guarantee,
    subscriptions.filter((s) => s.topicVar === t.varName).sort(byName).map((s) => `${code(s.service)} (${code(s.name)})`).join(", ") || "—",
  ]),
));

out("## Subscriptions");
out();
out(table(
  ["Subscription", "Service", "Topic", "File"],
  [...subscriptions].sort(byName).map((s) => [code(s.name), code(s.service), code(topicByVar.get(s.topicVar)?.name ?? s.topicVar), code(s.file)]),
));

out("## Cron jobs");
out();
out("Cron jobs do not fire under `encore run`. Locally, some services start a timer instead; see `engineering_basics/service_startup_handler_onstart.md`.");
out();
out(table(
  ["Cron job", "Service", "When", "What", "Endpoint"],
  [...crons].sort(byName).map((c) => {
    const e = endpointPath.get(c.endpoint);
    return [code(c.name), code(c.service), code(c.when), cell(c.title), e ? `${code(e.path)} (${code(c.endpoint)})` : code(c.endpoint)];
  }),
));

out("## Outbox tables");
out();
out("Tables that spread `outboxColumns` (`lib/outbox/outbox.columns.ts`): what a service still owes another service or a topic.");
out();
out(table(["Table", "Service", "Schema"], [...outboxTables].sort(byName).map((t) => [code(t.name), code(t.service), code(t.file)])));

out("## Buckets");
out();
out(table(["Bucket", "Service", "Access", "Declared in"], [...buckets].sort(byName).map((b) => [code(b.name), code(b.service), b.extra ?? "", code(b.file)])));

out("## Secrets");
out();
out("Encore refuses to deploy while a declared secret has no value in the environment. See `engineering_basics/secrets_environment_management.md`.");
out();
const secretNames = [...new Set(secrets.map((s) => s.name))].sort();
out(table(["Secret", "Declared in"], secretNames.map((n) => [code(n), secrets.filter((s) => s.name === n).map((s) => code(s.file)).sort().join(", ")])));

out("## Environment variables");
out();
out("Read with `process.env` in the services and `lib/` (scripts and tests not included). Encore Cloud sets none of them, so each needs a default that is safe in the cloud.");
out();
const envNames = [...new Set(envVars.map((e) => e.name))].sort();
out(table(["Variable", "Read in"], envNames.map((n) => [code(n), [...new Set(envVars.filter((e) => e.name === n).map((e) => e.file))].sort().map(code).join(", ")])));

out("## Public endpoints");
out();
out("`expose: true` without `auth: true`: anybody on the internet can call these. Each must check its own token, session or signed link.");
out();
out(table(
  ["Method", "Path", "Endpoint", "Service"],
  [...publicEndpoints].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method)).map((e) => [e.method, code(e.path), code(e.name), code(e.service)]),
));

const document = lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";

if (process.argv.includes("--check")) {
  const current = existsSync(outFile) ? readFileSync(outFile, "utf8") : "";
  if (current !== document) {
    console.error(`${path.relative(repoRoot, outFile)} is out of date. Run \`pnpm inventory\` and commit the result.`);
    process.exit(1);
  }
  console.log(`${path.relative(repoRoot, outFile)} is up to date.`);
} else {
  writeFileSync(outFile, document);
  console.log(`Wrote ${path.relative(repoRoot, outFile)}.`);
}
