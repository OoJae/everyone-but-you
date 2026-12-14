/**
 * Lets `node --test` resolve the two path aliases tsconfig.json declares, so unit tests import the
 * same modules the app does:
 *
 *   @rules   -> ../packages/rules/src/index.ts
 *   @/...    -> src/...
 *
 * Loaded with `node --import ./scripts/test-hooks.ts --test ...` (see the "test" script).
 */
import { registerHooks } from "node:module";

const RULES_URL = new URL("../../packages/rules/src/index.ts", import.meta.url).href;
const SRC_URL = new URL("../src/", import.meta.url);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@rules") return { url: RULES_URL, shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(specifier.slice(2), SRC_URL).href, context);
    return nextResolve(specifier, context);
  },
});
