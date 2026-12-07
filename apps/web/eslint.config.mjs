import { readdirSync } from "fs";
import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

// The structure rules of rules/frontend-web.md ("Folder layout", "Data hooks"):
//   - a feature (src/app/<feature>) imports nothing from another feature; what two features share
//     moves to src/components, src/hooks or src/lib;
//   - src/components, src/hooks and src/lib import nothing from src/app;
//   - queries and mutations (useQuery, useMutation, …) are called only in src/hooks.
// They run in `pnpm lint` only (ESLINT_STRUCTURE=1). The violations that existed when they were added are
// recorded in eslint-suppressions.json, which only the ESLint command line applies: `next build` and editors
// lint through ESLint's API, would report those as errors and fail the build. A new violation fails
// `pnpm lint`; after fixing an old one, run `pnpm lint:prune` to drop it from the file.
const features = readdirSync(`${__dirname}/src/app`, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

const FEATURE_MESSAGE =
  "A feature imports nothing from another feature. Move what both need to src/components, src/hooks or src/lib (rules/frontend-web.md, Folder layout).";
const SHARED_MESSAGE =
  "src/components, src/hooks and src/lib import nothing from src/app. Move the code out of the feature first (rules/frontend-web.md, Folder layout).";
const QUERY_HOOKS = ["useQuery", "useMutation", "useInfiniteQuery", "useQueries", "useSuspenseQuery", "useSuspenseQueries", "useSuspenseInfiniteQuery"];

const structureRules =
  process.env.ESLINT_STRUCTURE === "1"
    ? [
        {
          files: ["src/**/*.{ts,tsx}"],
          rules: {
            "import/no-restricted-paths": [
              "error",
              {
                basePath: __dirname,
                zones: [
                  ...features.map((feature) => ({
                    target: `./src/app/${feature}`,
                    from: "./src/app",
                    except: [`./${feature}`],
                    message: FEATURE_MESSAGE,
                  })),
                  { target: ["./src/components", "./src/hooks", "./src/lib", "./src/styles"], from: "./src/app", message: SHARED_MESSAGE },
                ],
              },
            ],
          },
        },
        {
          files: ["src/app/**/*.{ts,tsx}", "src/components/**/*.{ts,tsx}", "src/lib/**/*.{ts,tsx}"],
          rules: {
            "no-restricted-imports": [
              "error",
              {
                paths: [
                  {
                    name: "@tanstack/react-query",
                    importNames: QUERY_HOOKS,
                    message: "Queries and mutations live in a hook in src/hooks (rules/frontend-web.md, Data hooks).",
                  },
                ],
              },
            ],
          },
        },
      ]
    : [];

const eslintConfig = [
  { ignores: [".next/**", "out/**", "next-env.d.ts", "public/**"] },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
    },
  },
  ...structureRules,
];

export default eslintConfig;
