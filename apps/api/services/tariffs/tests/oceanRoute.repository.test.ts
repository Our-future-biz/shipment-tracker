import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

// The ocean route's read, run against a stand-in for the database that records its condition.
const asked = vi.hoisted(() => ({ where: [] as unknown[], order: [] as unknown[][], limits: 0 }));
vi.mock("../db/db", () => {
  const chain: Record<string, unknown> = {};
  for (const step of ["select", "from", "leftJoin", "innerJoin", "offset"]) chain[step] = () => chain;
  chain.where = (where: unknown) => {
    asked.where.push(where);
    return chain;
  };
  // A query is read by awaiting its order (a page's count by awaiting its condition).
  chain.orderBy = (...order: unknown[]) => {
    asked.order.push(order);
    return chain;
  };
  chain.limit = () => {
    asked.limits += 1;
    return chain;
  };
  chain.then = (resolve: (rows: unknown[]) => unknown) => Promise.resolve([{ total: 0 }]).then(resolve);
  return { db: chain };
});

import { tariffRepository } from "../repositories/tariff.repository";
import { samePortCodes } from "../../../lib/geo/carrierPorts";

const dialect = new PgDialect();
const lastWhere = () => dialect.sqlToQuery(asked.where.at(-1) as SQL);
const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const VERSION = "22222222-2222-4222-8222-222222222222";

// Review of user council step 3, M2: the pickers name CNSHA "Shanghai", the tariffs match the
// port's name to CNSGH; a sea quote on either code finds the rates.
describe("tariffRepository.oceanRoute", () => {
  beforeEach(() => {
    asked.where = [];
    asked.limits = 0;
  });

  it("finds a carrier code's port of discharge and loading by its port's code too", async () => {
    await tariffRepository.oceanRoute(COMPANY, [VERSION], "CNSHA", "CNNGB");
    const { sql, params } = lastWhere();
    expect(sql).toMatch(/"pod_port"\."code" in \(\$\d+, \$\d+\)/);
    expect(sql).toMatch(/"pol_port"\."code" in \(\$\d+, \$\d+\)/);
    expect(params).toEqual(expect.arrayContaining(["CNSHA", "CNSGH", "CNNGB", "CNNBO"]));
  });

  it("finds a port's code by its carrier code too, the other way round", async () => {
    await tariffRepository.oceanRoute(COMPANY, [VERSION], "CNSGH", null);
    const { sql, params } = lastWhere();
    expect(params).toEqual(expect.arrayContaining(["CNSGH", "CNSHA"]));
    expect(sql).toContain(`"pol_port"."code" IS NOT NULL`);
  });

  it("asks any other port by its own code alone", async () => {
    await tariffRepository.oceanRoute(COMPANY, [VERSION], "DEHAM", "NLRTM");
    const { sql, params } = lastWhere();
    expect(sql).toMatch(/"pod_port"\."code" in \(\$\d+\)/);
    expect(params).not.toContain("CNSGH");
  });
});

describe("the offers' rows", () => {
  it("are all read: a limit would drop rows that may be the cheapest", async () => {
    asked.limits = 0;
    await tariffRepository.oceanRoute(COMPANY, [VERSION], "DEHAM", null);
    await tariffRepository.ratesOnRoute(COMPANY, { port: "DEHAM", direction: "import", date: "2026-12-24", country: "CZ", place: { postcode: "11000" } });
    expect(asked.limits).toBe(0);
  });
});

describe("searching a version's rows", () => {
  const search = async (text: string) => {
    asked.where = [];
    await tariffRepository.rates(COMPANY, VERSION, { search: text, offset: 0, limit: 50 });
    return lastWhere();
  };

  it("finds a rail row by any postcode of its range", async () => {
    const { sql, params } = await search("11000");
    expect(sql).toMatch(/LIKE \$\d+ OR \("rail_rate"\."postcode_from" <= \$\d+ and "rail_rate"\."postcode_to" >= \$\d+\)/);
    expect(params.filter((p) => p === "11000")).toHaveLength(2);
  });

  it("takes a postcode typed with its space as one word", async () => {
    const { params } = await search("100 00 Praha");
    expect(params).toEqual(expect.arrayContaining(["%10000%", "%praha%", "10000"]));
    expect(params).not.toContain("%100%");
    // Any other two numbers stay two words.
    expect((await search("1000 00")).params).toEqual(expect.arrayContaining(["%1000%", "%00%"]));
  });

  // One sheet row gives a rate per pair of ports: without an order among them, paging repeats some and skips others.
  it("orders an ocean version's rates fully, down to the id", async () => {
    await tariffRepository.oceanRates(COMPANY, VERSION, { offset: 0, limit: 50 });
    const order = asked.order.at(-1)!.map((o) => dialect.sqlToQuery(o as SQL).sql);
    expect(order).toEqual(["table_no", "row_no", "pol_name", "pod_name", "id"].map((c) => `"ocean_rate"."${c}" asc`));
  });

  it("finds an ocean rate by the code of its port of loading and of discharge", async () => {
    await tariffRepository.oceanRates(COMPANY, VERSION, { search: "CNSGH", offset: 0, limit: 50 });
    expect(lastWhere().sql).toContain(`coalesce("pol_port"."code", '')`);
    expect(lastWhere().sql).toContain(`coalesce("pod_port"."code", '')`);
  });
});

describe("samePortCodes", () => {
  it("pairs each carrier code with its port's code, both ways", () => {
    expect(samePortCodes("CNSHA")).toEqual(["CNSHA", "CNSGH"]);
    expect(samePortCodes("CNSGH")).toEqual(["CNSGH", "CNSHA"]);
    expect(samePortCodes("CNTAO")).toEqual(["CNTAO", "CNQIN"]);
    expect(samePortCodes("CNDAL")).toEqual(["CNDAL", "CNDLC"]);
    expect(samePortCodes("DEHAM")).toEqual(["DEHAM"]);
    // Shanghai Pt and Shanghai Pudong airport are other places.
    expect(samePortCodes("CNSHG")).toEqual(["CNSHG"]);
    expect(samePortCodes("CNPVG")).toEqual(["CNPVG"]);
  });
});
