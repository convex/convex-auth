#!/usr/bin/env tsx
// Checks the declarations that `@convex-dev/auth` publishes. Run it after
// `pnpm build`, because it reads `packages/core/dist/`.
//
// `stripInternal` removes the declarations tagged `@internal` from `dist/`,
// but it keeps the references to them. A public signature that uses an
// `@internal` type thus refers to a name that does not exist, and `tsc` does
// not report it. A consumer with `skipLibCheck` gets `any` and no error. This
// script typechecks the emitted declarations, and it finds these references.
//
// It also checks the `exports` map:
//
//   - No key and no target has a `*`. A wildcard publishes every file in a
//     directory, including the internal ones, thus each entry is explicit.
//   - Each target file exists.
//   - Each entry with a `types` target has the `convex-auth-internal-types`
//     condition first, pointing to the same file in `dist/internal-types/`.
//
// It also typechecks the `./test` and `./components/*/test` entrypoints that
// ship as raw TypeScript source under strict consumer options, because
// `skipLibCheck: true` does not skip `.ts` files in `node_modules`.
//
// Usage: pnpm check:declarations

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const coreDir = join(root, "packages", "core");
const distDir = join(coreDir, "dist");
const srcDir = join(coreDir, "src");
const internalCondition = "convex-auth-internal-types";

const errors: string[] = [];

type ExportTarget = string | null | { [condition: string]: ExportTarget };

const pkg = JSON.parse(readFileSync(join(coreDir, "package.json"), "utf8")) as {
  exports: Record<string, ExportTarget>;
};
function targetPaths(target: ExportTarget): string[] {
  if (target === null) return [];
  if (typeof target === "string") return [target];
  return Object.values(target).flatMap(targetPaths);
}

for (const [key, target] of Object.entries(pkg.exports)) {
  if (key.includes("*")) {
    errors.push(`exports["${key}"]: the key must not have a "*".`);
  }
  for (const path of targetPaths(target)) {
    if (path.includes("*")) {
      errors.push(
        `exports["${key}"]: the target "${path}" must not have a "*".`,
      );
    } else if (!existsSync(join(coreDir, path))) {
      errors.push(`exports["${key}"]: the target "${path}" does not exist.`);
    }
  }
  if (target === null || typeof target !== "object") continue;
  if (typeof target.types !== "string") continue;
  const expected = target.types.replace(
    /^\.\/dist\//,
    "./dist/internal-types/",
  );
  const internal = target[internalCondition];
  const internalTypes =
    internal !== null && typeof internal === "object" ? internal.types : null;
  if (Object.keys(target)[0] !== internalCondition) {
    // Conditions match in key order, thus `types` would win if it came first.
    errors.push(
      `exports["${key}"]: "${internalCondition}" must be the first condition.`,
    );
  } else if (internalTypes !== expected) {
    errors.push(
      `exports["${key}"]: "${internalCondition}" must be { "types": "${expected}" }.`,
    );
  }
}

function declarationFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".d.ts"))
    .map((entry) => join(entry.parentPath, entry.name));
}

// The options of a typical consumer. No `types`: the declarations must not
// need `@types/node` or `vite/client`.
const consumerOptions: ts.CompilerOptions = {
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  target: ts.ScriptTarget.ESNext,
  lib: ["lib.esnext.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
  jsx: ts.JsxEmit.ReactJSX,
  strict: true,
  noEmit: true,
  allowImportingTsExtensions: true,
  types: [],
};

// The declarations of some dependencies (for example `next`) do not
// typecheck on their own. Only files under `rootDir` are reported.
function checkFiles(
  files: string[],
  rootDir: string,
  extraOptions: ts.CompilerOptions,
) {
  const program = ts.createProgram(files, {
    ...consumerOptions,
    ...extraOptions,
  });
  const diagnostics = program
    .getSourceFiles()
    .filter((file) => resolve(file.fileName).startsWith(rootDir + sep))
    .flatMap((file) => [
      ...program.getSyntacticDiagnostics(file),
      ...program.getSemanticDiagnostics(file),
    ]);
  if (diagnostics.length > 0) {
    errors.push(
      ts.formatDiagnostics(diagnostics, {
        getCanonicalFileName: (fileName) => fileName,
        getCurrentDirectory: () => root,
        getNewLine: () => "\n",
      }),
    );
  }
}

checkFiles(declarationFiles(distDir), distDir, { skipLibCheck: false });

// The `./test` and `./components/*/test` exports ship as TypeScript source,
// so consumers' `tsc` checks them even with `skipLibCheck: true`. Typecheck
// them under strict consumer options so they don't break strict projects.
const exportedSourceFiles = [
  ...new Set(
    Object.values(pkg.exports)
      .flatMap(targetPaths)
      .filter((path) => path.endsWith(".ts") && !path.endsWith(".d.ts"))
      .map((path) => join(coreDir, path)),
  ),
];
checkFiles(exportedSourceFiles, srcDir, {
  verbatimModuleSyntax: true,
  noUncheckedIndexedAccess: true,
  exactOptionalPropertyTypes: true,
  skipLibCheck: true,
});

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("The declarations of @convex-dev/auth are correct.");
