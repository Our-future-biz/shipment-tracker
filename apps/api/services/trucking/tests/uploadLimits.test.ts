import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Encore refuses a request body over 2 MB unless the endpoint sets bodyLimit. Every Trucking
// endpoint that takes a file as base64 promises 10 MB in its dialog, so it needs room for 10 MB
// of bytes after base64 (~13.4 MB): 15 MB, as the document uploads have.
const CONTROLLERS = join(__dirname, "../controllers");

/** The endpoints whose request interface (declared in the same file) carries `fileBase64`. */
function fileEndpoints(): { file: string; options: string }[] {
  const found: { file: string; options: string }[] = [];
  for (const file of readdirSync(CONTROLLERS).filter((f) => f.endsWith(".controller.ts"))) {
    const src = readFileSync(join(CONTROLLERS, file), "utf8");
    const withFile = [...src.matchAll(/interface (\w+) \{([^}]*)\}/g)].filter((m) => /\bfileBase64\??:/.test(m[2]!)).map((m) => m[1]!);
    for (const name of withFile) {
      for (const m of src.matchAll(new RegExp(`api(?:\\.raw)?\\(\\s*(\\{[^}]*\\}),\\s*async \\([^)]*:\\s*${name}\\)`, "g"))) {
        found.push({ file, options: m[1]! });
      }
    }
  }
  return found;
}

describe("file uploads", () => {
  it("every endpoint that takes a file allows 15 MB of body", () => {
    const endpoints = fileEndpoints();
    expect(endpoints.map((e) => e.options)).toEqual(expect.arrayContaining([expect.stringContaining("/trucking/exceptions/:id/photos")]));
    for (const e of endpoints) {
      if (e.options.includes("/trucking/tariffs/")) continue; // a tariff workbook: 10 MB on purpose
      expect(`${e.file}: ${e.options}`).toMatch(/bodyLimit: 15 \* 1024 \* 1024/);
    }
  });
});
